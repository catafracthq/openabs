#!/bin/bash
set -euo pipefail
umask 022
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

sha=${1:-}
if [[ ! $sha =~ ^[0-9a-f]{40}$ ]]; then
  echo "deploy: the commit sha is not valid"
  exit 1
fi

repo=/opt/openabs
export OPENABS_PARAMETERS=${OPENABS_PARAMETERS:-/openabs}
env_file=/etc/openabs/openabs.env
image=openabs-runtime

exec 9>/run/openabs-deploy.lock
flock 9

token=$(curl -fsS -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
AWS_DEFAULT_REGION=$(curl -fsS -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/placement/region)
export AWS_DEFAULT_REGION

setting_names() {
  if [ -f "$env_file" ]; then
    echo "settings: $(cut -d= -f1 "$env_file" | tr '\n' ' ')"
  else
    echo "settings: none"
  fi
}

on_exit() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    echo "deploy failed: $sha"
    setting_names
  fi
}
trap on_exit EXIT

checkout() {
  git -C "$repo" checkout --quiet --detach --force "$1"
  git -C "$repo" clean -fdq
}

write_env() {
  local json tmp
  json=$(aws ssm get-parameters-by-path --path "$OPENABS_PARAMETERS/settings" --recursive --with-decryption --output json)
  install -d -m 755 /etc/openabs
  tmp=$(mktemp /etc/openabs/.openabs.env.XXXXXX)
  chmod 600 "$tmp"
  jq -r '.Parameters[] | (.Name | split("/") | last) as $k | select($k | test("^[A-Z_][A-Z0-9_]*$")) | "\($k)=\(.Value | @json)"' <<<"$json" >"$tmp"
  mv -f "$tmp" "$env_file"
  data_dir=$(jq -r '[.Parameters[] | select(.Name | endswith("/OPENABS_DATA")) | .Value][0] // ""' <<<"$json")
  data_dir=${data_dir:-/var/lib/openabs}
}

build() {
  local runtime_changed=$1
  (cd "$repo" && bun install --frozen-lockfile && bun run build:web)
  if [ "$runtime_changed" = yes ] || ! docker image inspect "$image" >/dev/null 2>&1; then
    docker build -t "$image" "$repo/src/runtime"
  fi
}

restart() {
  install -d -o openabs -g openabs -m 750 "$data_dir"
  systemctl restart openabs.service openabs-mcp.service
}

answers() {
  for _ in $(seq 30); do
    if curl -fsS -o /dev/null --max-time 1 http://127.0.0.1:4100/; then
      return 0
    fi
    sleep 1
  done
  return 1
}

runtime_changed() {
  if git -C "$repo" diff --quiet "$1" "$2" -- src/runtime; then echo no; else echo yes; fi
}

prev=$(git -C "$repo" rev-parse HEAD)
echo "deploy: $prev -> $sha"
checkout "$sha"

if [ ! -f /etc/openabs/installed ]; then
  bash "$repo/infra/first-deploy.sh"
fi

write_env
bash "$repo/infra/host-files.sh"
build "$(runtime_changed "$prev" "$sha")"
restart

if answers; then
  echo "deploy: openabs answers at $sha"
  exit 0
fi

echo "deploy: openabs did not answer in 30 seconds, going back to $prev"
setting_names
checkout "$prev"
bash "$repo/infra/host-files.sh"
build "$(runtime_changed "$sha" "$prev")"
restart
if answers; then
  echo "deploy: openabs answers at $prev"
else
  echo "deploy: openabs does not answer at $prev"
fi
exit 1
