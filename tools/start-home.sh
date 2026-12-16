#!/bin/sh
# This launches a household on the tablet itself. Keep files in private storage.
set -eu
cd "$(dirname "$0")"
# The standalone package puts this launcher at its root. A source copy keeps it in tools.
if [ -f ./host.mjs ] && [ -f ../src/version.json ]; then cd ..; fi
if [ -n "${TERMUX_VERSION:-}" ] || [ "${PREFIX:-}" = "/data/data/com.termux/files/usr" ]; then
  case "$(pwd -P)/" in
    "$HOME/"*) ;;
    *) echo "Extract the ZIP inside your private Termux home folder first."; exit 1 ;;
  esac
fi
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number);if(major<24||(major===24&&minor<21)||!require("node:sqlite").DatabaseSync)process.exit(1)' 2>/dev/null; then
  echo "Use Node.js 24.21+ with SQLite. In Termux run pkg update, pkg upgrade, then pkg install nodejs-lts unzip."
  exit 1
fi
export HUB_VOICE=off
if [ "$#" -gt 1 ]; then echo "Use one action at a time."; exit 1; fi
case "${1:-start}" in
  start) exec node tools/host.mjs run --offline ;;
  weather) exec node tools/host.mjs run ;;
  status|stop) exec node tools/host.mjs "$1" ;;
  export|import) exec node tools/tablet-transfer.mjs "$1" ;;
  *) echo "Use start, weather, status, stop, export or import."; exit 1 ;;
esac
