#!/bin/bash
set -euo pipefail

for ifc in docker0 br-+; do
  for cmd in iptables ip6tables; do
    rule=(INPUT -i "$ifc" -p tcp -m multiport --dports 4100,4101 -j DROP)
    "$cmd" -C "${rule[@]}" 2>/dev/null || "$cmd" -I "${rule[@]}"
  done
done
