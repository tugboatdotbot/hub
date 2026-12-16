#!/bin/sh
# Runs inside Cage as the meadow account (meadow-screen.service): turns the picture, waits for Meadow's core,
# then shows the wall in the browser, full screen. When the browser ends, Cage ends and systemd starts it again.
set -u
[ -r /etc/meadow/meadow.env ] && . /etc/meadow/meadow.env
ROTATE="${MEADOW_ROTATE:-auto}"
URL="${MEADOW_URL:-http://127.0.0.1:8480/}"
log() { echo "meadow-screen: $*" >&2; }

# Turn the picture. A wall screen hung portrait usually still reports a landscape picture (1920x1080).
if command -v wlr-randr >/dev/null 2>&1; then
  out="$(wlr-randr | awk '/^[^ ]/ {print $1; exit}')"
  mode="$(wlr-randr | awk '/current/ {print $1; exit}')"
  if [ "$ROTATE" = auto ]; then
    w="${mode%x*}"; h="${mode#*x}"
    if [ -n "$w" ] && [ -n "$h" ] && [ "$w" -gt "$h" ] 2>/dev/null; then ROTATE=90; else ROTATE=normal; fi
  fi
  case "$ROTATE" in 0|none) ROTATE=normal ;; esac
  if [ -n "$out" ]; then
    wlr-randr --output "$out" --transform "$ROTATE" && log "output $out ($mode) turned: $ROTATE" || log "couldn't turn $out"
  fi
fi

# Wait up to two minutes for the core (it may still be starting after a power cut).
i=0
until curl -fs -o /dev/null --max-time 2 "${URL%/}/api/registry"; do
  i=$((i + 1)); [ "$i" -ge 120 ] && { log "the core isn't answering; showing the browser anyway"; break; }
  sleep 1
done

# The browser: Ubuntu's Chromium snap, or a .deb Chromium or Chrome if the box has one instead.
BROWSER=""
for b in /snap/bin/chromium chromium chromium-browser google-chrome-stable google-chrome; do
  if command -v "$b" >/dev/null 2>&1; then BROWSER="$b"; break; fi
done
[ -n "$BROWSER" ] || { log "no browser installed"; sleep 30; exit 1; }

set -- --kiosk "$URL" \
  --ozone-platform=wayland \
  --autoplay-policy=no-user-gesture-required \
  --noerrdialogs --no-first-run --disable-session-crashed-bubble --hide-crash-restore-bubble \
  --password-store=basic --disable-features=Translate,MediaRouter --check-for-update-interval=31536000 \
  --enable-gpu-rasterization --ignore-gpu-blocklist
# The snap keeps its profile in the account's home; a .deb browser keeps it with Meadow's data.
case "$BROWSER" in
  /snap/*) ;;
  *) set -- "$@" --user-data-dir=/var/lib/meadow/browser ;;
esac
# No graphics chip (a virtual machine): let the browser draw 3D in software. Slow, but it shows.
if ! ls /dev/dri/renderD* >/dev/null 2>&1; then
  log "no graphics chip found; drawing in software"
  set -- "$@" --enable-unsafe-swiftshader
fi
# Extra browser flags from /etc/meadow/meadow.env, e.g. MEADOW_BROWSER_FLAGS="--remote-debugging-port=9222"
# while checking speed (it listens on this box only). Split on spaces on purpose.
# shellcheck disable=SC2086
[ -n "${MEADOW_BROWSER_FLAGS:-}" ] && set -- "$@" $MEADOW_BROWSER_FLAGS
log "starting $BROWSER"
exec "$BROWSER" "$@"
