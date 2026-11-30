#!/bin/bash
set -euo pipefail

repo=/opt/openabs

install -m 755 "$repo/infra/firewall.sh" /usr/local/sbin/openabs-firewall
install -m 644 "$repo"/infra/systemd/*.service /etc/systemd/system/
install -m 644 "$repo/infra/logrotate.conf" /etc/logrotate.d/openabs
install -d -o openabs -g openabs -m 750 /var/log/openabs
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c "file:$repo/infra/cloudwatch-agent.json" >/dev/null
systemctl daemon-reload
systemctl enable --quiet openabs-firewall.service openabs.service openabs-mcp.service
systemctl restart openabs-firewall.service
