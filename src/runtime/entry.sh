#!/bin/sh
uid="${OPENABS_UID:-1000}"
gid="${OPENABS_GID:-1000}"
export HOME="${HOME:-/tmp/home}"
[ "$HOME" = "/" ] && export HOME=/tmp/home
mkdir -p "$HOME" /abs/node_modules
chmod 1777 /tmp 2>/dev/null
if [ "$(stat -c %u "$HOME" 2>/dev/null)" != "$uid" ]; then
  chown -R "$uid:$gid" "$HOME"
fi
if [ "$(stat -c %u /abs/node_modules 2>/dev/null)" != "$uid" ]; then
  chown -R "$uid:$gid" /abs/node_modules
fi
export PATH="$HOME/.local/bin:$PATH"
node /openabs/forward.mjs &
cd /abs || exit 1
if [ ! -f run.sh ]; then
  echo "openabs: no run.sh in /abs" >&2
  exit 1
fi
if [ "$(id -u)" = "0" ] && [ "$uid" != "0" ]; then
  if command -v setpriv >/dev/null 2>&1 && setpriv --reuid="$uid" --regid="$gid" --clear-groups true >/dev/null 2>&1; then
    exec setpriv --reuid="$uid" --regid="$gid" --clear-groups sh run.sh
  fi
  if command -v gosu >/dev/null 2>&1 && gosu "$uid:$gid" true >/dev/null 2>&1; then
    exec gosu "$uid:$gid" sh run.sh
  fi
  if command -v su-exec >/dev/null 2>&1 && su-exec "$uid:$gid" true >/dev/null 2>&1; then
    exec su-exec "$uid:$gid" sh run.sh
  fi
  if command -v node >/dev/null 2>&1; then
    exec env OPENABS_U="$uid" OPENABS_G="$gid" node -e '
const { spawn } = require("node:child_process");
process.setgroups([]);
process.setgid(Number(process.env.OPENABS_G));
process.setuid(Number(process.env.OPENABS_U));
delete process.env.OPENABS_U;
delete process.env.OPENABS_G;
const child = spawn("sh", ["run.sh"], { stdio: "inherit" });
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
'
  fi
  if chroot --userspec="$uid:$gid" / true >/dev/null 2>&1; then
    exec chroot --userspec="$uid:$gid" / sh -c 'cd /abs && exec sh run.sh'
  fi
  echo "openabs: no way to drop to uid $uid, run.sh runs as root" >&2
fi
exec sh run.sh
