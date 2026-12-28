#!/bin/sh
# Installs Brynfort to start at login: the web server (port 7777, or "port" in config.json) + the menu-bar icon.
# Undo with: ./uninstall.sh
if [ "$(uname)" = "Linux" ]; then exec node "$(cd "$(dirname "$0")" && pwd)/bin/brynfort.js" install; fi
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
AGENTS="$HOME/Library/LaunchAgents"
APP="$DIR/menubar/Brynfort.app"
# same rule as server.js: DEVMON_HOME, else this folder if it already has a config.json, else ~/.brynfort (~/.devmon for installs from before 0.11)
home_state() { if [ -e "$HOME/.brynfort/config.json" ] || [ -e "$HOME/.brynfort/token" ] || [ ! -e "$HOME/.devmon" ]; then echo "$HOME/.brynfort"; else echo "$HOME/.devmon"; fi; } # lib/state-dir.js
if [ -n "$DEVMON_HOME" ]; then STATE="$DEVMON_HOME"; elif [ -f "$DIR/config.json" ]; then STATE="$DIR"; else STATE=$(home_state); fi
LOGS="$STATE/logs"
PORT=$("$NODE" -e 'try{console.log(+JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port||7777)}catch{console.log(7777)}' "$STATE/config.json" 2>/dev/null || echo 7777)
[ -n "$NODE" ] || { echo "Node.js 20+ is needed: https://nodejs.org"; exit 1; }
OWNER="${DEVMON_INSTALL_PID:-$$}" # `brynfort install` holds the lock already, from before it copied the app
"$NODE" "$DIR/lib/instance.js" lock "$STATE" "$OWNER" || exit 1
trap '"$NODE" "$DIR/lib/instance.js" unlock "$STATE" "$OWNER"' EXIT
# before anything is changed: is the port free, or held by a Brynfort of yours? Another program is never stopped.
"$NODE" "$DIR/lib/instance.js" check "$PORT" "$STATE" || exit 1
mkdir -p "$AGENTS" "$APP/Contents/MacOS" "$LOGS"

BAR=1
if command -v swiftc >/dev/null 2>&1; then
  echo "Building menu-bar app…"
  swiftc -O "$DIR/menubar/Brynfort.swift" -o "$APP/Contents/MacOS/Brynfort" || BAR=0
else
  BAR=0; echo "Skipping the menu-bar icon: swiftc not found (install it with: xcode-select --install)"
fi
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.devmon.bar</string>
  <key>CFBundleName</key><string>Brynfort</string>
  <key>CFBundleExecutable</key><string>Brynfort</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
# sign the bundle (ad hoc) so macOS lets it post notifications as Brynfort (the identifier stays local.devmon.bar, so permissions carry over)
[ "$BAR" = 1 ] && codesign --force --sign - "$APP" >/dev/null 2>&1

write_agent() { # label, program args (xml)
  cat > "$AGENTS/$1.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key><array>$2</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$NODE"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>StandardOutPath</key><string>$LOGS/$1.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$1.log</string>
</dict></plist>
EOF
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$AGENTS/$1.plist"
}

# make room for the new version: first our own login item, then a copy started by hand, if it proves to be Brynfort
# (lib/instance.js: a signed answer, checked again right before it is stopped)
launchctl bootout "gui/$(id -u)/local.devmon.server" 2>/dev/null || true
i=0; while [ $i -lt 20 ] && launchctl print "gui/$(id -u)/local.devmon.server" >/dev/null 2>&1; do sleep 0.25; i=$((i+1)); done
"$NODE" "$DIR/lib/instance.js" stop "$PORT" "$STATE" || exit 1

write_agent local.devmon.server "<string>$NODE</string><string>$DIR/server.js</string>"
# The menu-bar app is started through \`open\` (-W waits while it runs, so launchd keeps it alive):
# macOS only lets apps started that way post notifications. Stop an older copy first so the new build runs.
if [ "$BAR" = 1 ]; then
  launchctl bootout "gui/$(id -u)/local.devmon.bar" 2>/dev/null || true
  "$NODE" "$DIR/lib/instance.js" stop-bar "$APP" || true; sleep 1
  write_agent local.devmon.bar "<string>/usr/bin/open</string><string>-W</string><string>-a</string><string>$APP</string><string>--stderr</string><string>$LOGS/local.devmon.bar.log</string><string>--args</string><string>$STATE</string>"
  rm -rf "$DIR/menubar/DevMonBar.app" # what this script built before 0.11, in a clone
fi
# AI agents: looks, explains, and connects only with a yes (lib/consent.js; the same on Linux)
"$NODE" "$DIR/lib/consent.js" "$PORT" || true
# The plain URL would open on the lock screen, so point at what signs the browser in instead, and open it now
# when someone is at this screen (not over ssh, and not when DEVMON_NO_OPEN is set).
# `brynfort` only when it is this copy; otherwise the path to this copy (npx would fetch whatever npm has)
if [ "$(command -v brynfort 2>/dev/null)" ] && [ "$(cd "$(dirname "$(readlink -f "$(command -v brynfort)" 2>/dev/null || command -v brynfort)")/.." 2>/dev/null && pwd)" = "$DIR" ]; then OPEN_CMD="brynfort"; else OPEN_CMD="node \"$DIR/bin/brynfort.js\""; fi
echo "Done. Brynfort starts at login$([ "$BAR" = 1 ] && echo ', with a memory % icon in the menu bar')."
echo "To open it, $([ "$BAR" = 1 ] && echo 'click Open Brynfort in the menu bar or ')run: $OPEN_CMD"
if [ -t 1 ] && [ -z "$SSH_CONNECTION" ] && [ -z "$DEVMON_NO_OPEN" ]; then
  i=0; until lsof -tiTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || [ $i -ge 30 ]; do sleep 0.5; i=$((i+1)); done
  # only once the login item is listening: otherwise brynfort.js would start a second server that fights it for the port
  if [ $i -lt 30 ]; then "$NODE" "$DIR/bin/brynfort.js" || true; fi
fi
