#!/bin/bash
set -euo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

repo=/opt/openabs
params=${OPENABS_PARAMETERS:?}
bun_version=1.3.14
key_file=/run/openabs-ts-key
trap 'rm -f "$key_file"' EXIT

export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q docker.io git curl unzip jq iptables ca-certificates
systemctl enable --now docker

command -v aws >/dev/null || snap install aws-cli --classic

if [ "$(/usr/local/bin/bun --version 2>/dev/null || true)" != "$bun_version" ]; then
  curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s "bun-v$bun_version"
fi

command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh

if ! tailscale status --json 2>/dev/null | jq -e '.BackendState == "Running"' >/dev/null; then
  umask 077
  key=$(aws ssm get-parameter --name "$params/bootstrap/TS_AUTHKEY" --with-decryption --query Parameter.Value --output text 2>/dev/null || true)
  printf %s "$key" >"$key_file"
  unset key
  umask 022
  if [ ! -s "$key_file" ]; then
    echo "first deploy: no tailscale auth key in $params/bootstrap/TS_AUTHKEY. Run infra/bootstrap.sh on your machine."
    exit 1
  fi
  tailscale up --auth-key="file:$key_file" --hostname=openabs --advertise-tags=tag:openabs --timeout=120s
  rm -f "$key_file"
fi

if ! dpkg -s amazon-cloudwatch-agent >/dev/null 2>&1; then
  deb=$(mktemp --suffix=.deb)
  curl -fsSL -o "$deb" https://amazoncloudwatch-agent.s3.amazonaws.com/ubuntu/arm64/latest/amazon-cloudwatch-agent.deb
  dpkg -i "$deb"
  rm -f "$deb"
fi

id openabs >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/openabs --shell /usr/sbin/nologin openabs
usermod -aG docker openabs
install -d -m 755 /etc/openabs

bash "$repo/infra/host-files.sh"

docker build -t openabs-runtime "$repo/src/runtime"

touch /etc/openabs/installed
echo "first deploy: done"
