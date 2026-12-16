#!/bin/bash
# Turns a fresh Ubuntu 26.04 LTS Server box into a Meadow wall: it starts straight into Meadow, full screen,
# turned to portrait, and comes back by itself after a crash or a power cut.
#
#   sudo ./platforms/linux/setup.sh                    run from a copy of the Meadow folder
#   sudo ./platforms/linux/setup.sh --hostname kitchen phones then find it at kitchen.local (default: meadow)
#   sudo ./platforms/linux/setup.sh --no-reboot        don't restart at the end
#   sudo ./platforms/linux/setup.sh --timezone America/Chicago   the wall's clock (default: what Ubuntu's installer set)
#
# Safe to run again (that's also how to update: copy the new Meadow folder over and run it again).
# Provisional choices (December 8, 2026): Ubuntu 26.04 LTS Server; Cage shows the browser full screen on tty1;
# the browser is Ubuntu's Chromium snap. See platforms/linux/README.md.
set -euo pipefail

HOSTNAME_WANTED=meadow
REBOOT=yes
TZ_WANTED=""
while [ $# -gt 0 ]; do
  case "$1" in
    --hostname) HOSTNAME_WANTED="$2"; shift 2 ;;
    --timezone) TZ_WANTED="$2"; shift 2 ;;
    --no-reboot) REBOOT=no; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\n[meadow] %s\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo." >&2; exit 1; }

SRC="$(cd "$(dirname "$0")/../.." && pwd)"
DEST=/opt/meadow
DATA=/var/lib/meadow
USER_NAME=meadow
export DEBIAN_FRONTEND=noninteractive

say "Installing what Meadow needs from Ubuntu"
apt-get update -q
apt-get install -y -q cage wlr-randr grim avahi-daemon libnss-mdns rsync curl ca-certificates xz-utils \
  fonts-noto-core fonts-dejavu-core

say "Checking Node.js (Meadow needs 22.18 or newer, able to run TypeScript files)"
# Ubuntu 26.04's own nodejs (22.22) is new enough but built without TypeScript support
# (process.features.typescript is false), so Meadow's core can't start with it. Use nodejs.org's build.
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit((a>22||(a===22&&b>=18))&&process.features.typescript?0:1)' 2>/dev/null; }
if ! node_ok; then
  say "Installing Node.js 24 from nodejs.org"
  arch="$(uname -m)"; case "$arch" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac
  base=https://nodejs.org/dist/latest-v24.x
  sums="$(curl -fsSL "$base/SHASUMS256.txt")"
  file="$(printf '%s\n' "$sums" | awk -v a="linux-$arch.tar.xz" '$2 ~ a"$" {print $2; exit}')"
  [ -n "$file" ] || { echo "Couldn't find Node.js 24 for linux-$arch" >&2; exit 1; }
  tmp="$(mktemp -d)"
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && printf '%s\n' "$sums" | grep " $file\$" | sha256sum -c -)
  rm -rf /opt/node && mkdir -p /opt/node
  tar -xJf "$tmp/$file" -C /opt/node --strip-components=1
  rm -rf "$tmp"
  ln -sf /opt/node/bin/node /usr/local/bin/node
  ln -sf /opt/node/bin/npm /usr/local/bin/npm
  ln -sf /opt/node/bin/npx /usr/local/bin/npx
  hash -r
fi
NODE="$(command -v node)"
echo "Node.js $("$NODE" --version) at $NODE"

say "Installing the browser (Chromium)"
if ! command -v snap >/dev/null; then apt-get install -y -q snapd; fi
snap list chromium >/dev/null 2>&1 || snap install chromium

say "Making the account Meadow runs as ($USER_NAME)"
if ! id "$USER_NAME" >/dev/null 2>&1; then
  # A normal account with its home in /home (the Chromium snap only writes inside /home), no password, no login.
  useradd --create-home --shell /bin/bash "$USER_NAME"
  passwd -l "$USER_NAME" >/dev/null
fi
for g in video render input audio; do getent group "$g" >/dev/null && usermod -aG "$g" "$USER_NAME"; done

say "Copying Meadow to $DEST"
mkdir -p "$DEST" "$DATA" /etc/meadow
if [ "$SRC" != "$DEST" ]; then
  # Keep what the box fetched or built itself (art, build tools, the built scene) between updates.
  rsync -a --delete \
    --exclude '/graphics/node_modules/' --exclude '/build/' --exclude '/assets/source/' \
    --exclude 'node_modules/' --exclude '/.git/' \
    "$SRC"/ "$DEST"/
fi
chown -R "$USER_NAME:$USER_NAME" "$DEST" "$DATA"
chmod +x "$DEST/platforms/linux/"*.sh

say "Fetching the painting's art and building the scene (the first time downloads about 220 MB)"
runuser -u "$USER_NAME" -- env HOME="/home/$USER_NAME" PATH="$(dirname "$NODE"):$PATH" "$NODE" "$DEST/tools/prepare.mjs"

say "Settings"
if [ ! -f /etc/meadow/meadow.env ]; then
  cat > /etc/meadow/meadow.env <<'EOF'
# Meadow's box settings. Restart the screen after a change: sudo systemctl restart meadow-screen
# How to turn the picture: auto (a landscape screen turns to portrait), normal, 90, 180, 270
MEADOW_ROTATE=auto
EOF
fi

if [ "$HOSTNAME_WANTED" != "$(hostname)" ]; then
  hostnamectl set-hostname "$HOSTNAME_WANTED"
  sed -i "/^127\.0\.1\.1/d" /etc/hosts && echo "127.0.1.1 $HOSTNAME_WANTED" >> /etc/hosts
fi
# The wall's clock shows the box's time zone. Ubuntu's installer sets it; a cloud image is on UTC.
if [ -n "$TZ_WANTED" ]; then
  timedatectl set-timezone "$TZ_WANTED"
elif [ "$(timedatectl show -p Timezone --value 2>/dev/null)" = "Etc/UTC" ]; then
  echo "Note: this box's time zone is UTC, so the wall's clock will show UTC. Run again with --timezone Area/City."
fi
# A cloud image's first-start tool would otherwise put its own name back at every start.
[ -d /etc/cloud/cloud.cfg.d ] && echo "preserve_hostname: true" > /etc/cloud/cloud.cfg.d/99-meadow.cfg

say "Starting Meadow by itself at every start"
cat > /etc/pam.d/meadow-screen <<'EOF'
# The screen's session (Cage on tty1), as in Cage's own guide. No password: it's started by systemd, not typed in.
auth      required  pam_unix.so nullok
account   required  pam_unix.so
session   required  pam_unix.so
session   required  pam_systemd.so
EOF

cat > /etc/systemd/system/meadow-core.service <<EOF
[Unit]
Description=Meadow core (time, notes, timers, the chooser; serves the wall)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER_NAME
WorkingDirectory=$DEST
Environment=HOME=/home/$USER_NAME
ExecStart=$NODE $DEST/src/core/run.ts --lan --db $DATA/meadow.sqlite3
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/meadow-screen.service <<EOF
[Unit]
Description=Meadow screen (Cage showing the browser full screen on tty1)
After=systemd-user-sessions.service plymouth-quit-wait.service meadow-core.service
Wants=meadow-core.service
Conflicts=getty@tty1.service
ConditionPathExists=/dev/tty1

[Service]
Type=simple
User=$USER_NAME
PAMName=meadow-screen
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
EnvironmentFile=-/etc/meadow/meadow.env
ExecStart=/usr/bin/cage -d -s -- $DEST/platforms/linux/screen.sh
Restart=always
RestartSec=2
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
EOF

systemctl mask getty@tty1.service >/dev/null 2>&1 || true
systemctl daemon-reload
systemctl enable avahi-daemon meadow-core.service meadow-screen.service

say "Done. Meadow starts by itself from now on."
ip4="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo "  The wall:            http://127.0.0.1:8480/ (on this box)"
echo "  Settings by phone:   http://$HOSTNAME_WANTED.local:8481/  or  http://$ip4:8481/"
echo "  What it's doing:     journalctl -u meadow-core -u meadow-screen -f"
if [ "$REBOOT" = yes ]; then
  say "Restarting into Meadow in 5 seconds (Ctrl+C to stay)"
  sleep 5
  systemctl reboot
else
  systemctl restart meadow-core.service meadow-screen.service
fi
