#!/bin/bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
tf="$here/terraform"
src=${1:-${OPENABS_DATA:-$HOME/.openabs}}
host=${OPENABS_TAILNET_HOST:-openabs}
port=4199

output() { terraform -chdir="$tf" output -raw "$1"; }
AWS_DEFAULT_REGION=$(output region)
export AWS_DEFAULT_REGION
instance=$(output instance_id)
document=$(output deploy_document)
key_param=$(output tailscale_key_parameter)
sha=$(git -C "$here/.." ls-remote origin HEAD | cut -f1)

if [[ ! $sha =~ ^[0-9a-f]{40}$ ]]; then
  echo "bootstrap: no commit on the deploy branch of origin"
  exit 1
fi
if [ ! -d "$src/abstractions" ]; then
  echo "bootstrap: no openabs data in $src"
  exit 1
fi

run() {
  local doc=$1 parameters=$2 id status
  id=$(aws ssm send-command --document-name "$doc" --instance-ids "$instance" --parameters "$parameters" --query Command.CommandId --output text)
  while :; do
    status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)
    case $status in
      Pending | InProgress | Delayed) sleep 5 ;;
      *) break ;;
    esac
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query StandardOutputContent --output text
  aws ssm get-command-invocation --command-id "$id" --instance-id "$instance" --query StandardErrorContent --output text >&2
  [ "$status" = Success ]
}

echo "bootstrap: waiting for the instance in ssm"
for _ in $(seq 60); do
  ping=$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$instance" --query "InstanceInformationList[0].PingStatus" --output text 2>/dev/null || true)
  [ "$ping" = Online ] && break
  sleep 10
done
if [ "$ping" != Online ]; then
  echo "bootstrap: the instance is not online in ssm"
  exit 1
fi

installed=$(run AWS-RunShellScript '{"commands":["test -f /etc/openabs/installed && echo yes || echo no"]}')
if [ "$installed" = yes ]; then
  echo "bootstrap: the first deploy is already done"
else
  key_file=$(mktemp)
  chmod 600 "$key_file"
  cleanup() {
    rm -f "$key_file"
    aws ssm delete-parameter --name "$key_param" >/dev/null 2>&1 || true
  }
  trap cleanup EXIT

  if [ -n "${TS_AUTHKEY:-}" ]; then
    printf %s "$TS_AUTHKEY" >"$key_file"
    unset TS_AUTHKEY
  else
    read -rsp "Tailscale auth key (one-time, pre-approved, tag:openabs): " key
    echo
    printf %s "$key" >"$key_file"
    unset key
  fi

  aws ssm put-parameter --name "$key_param" --type SecureString --overwrite --value "file://$key_file" >/dev/null
  rm -f "$key_file"

  echo "bootstrap: first deploy of $sha"
  run "$document" "{\"sha\":[\"$sha\"]}"
  aws ssm delete-parameter --name "$key_param" >/dev/null
fi

receive=$(cat <<REMOTE
#!/bin/bash
set -euo pipefail
if [ -f /etc/openabs/data-copied ]; then echo "openabs data is already on the instance"; exit 0; fi
data=\$(sed -n 's/^OPENABS_DATA="\(.*\)"\$/\1/p' /etc/openabs/openabs.env)
data=\${data:-/var/lib/openabs}
ip=\$(tailscale ip -4)
systemctl stop openabs-mcp.service openabs.service
timeout 600 nc -l "\$ip" $port | tar -xz -C "\$data"
chown -R openabs:openabs "\$data"
touch /etc/openabs/data-copied
systemctl start openabs.service openabs-mcp.service
echo "openabs data copied to \$data"
REMOTE
)

entries=()
for e in abstractions projects.json ports.json; do
  [ -e "$src/$e" ] && entries+=("$e")
done

echo "bootstrap: copying ${entries[*]} from $src"
parameters=$(jq -n --arg s "$receive" '{commands: [$s]}')
run AWS-RunShellScript "$parameters" &
remote=$!
sent=no
for _ in $(seq 60); do
  if tar -cz -C "$src" "${entries[@]}" | nc -N -w 10 "$host" "$port" 2>/dev/null; then
    sent=yes
    break
  fi
  if ! kill -0 "$remote" 2>/dev/null; then break; fi
  sleep 2
done
wait "$remote"
if [ "$sent" != yes ]; then
  echo "bootstrap: the data was not sent"
fi

echo "bootstrap: openabs is at http://$host:4100"
