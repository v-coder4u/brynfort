#!/bin/sh
# Installs Brynfort to start at login: the web server (port 7777, or "port" in config.json) + the menu-bar icon.
# Undo with: ./uninstall.sh
if [ "$(uname)" = "Linux" ]; then exec node "$(cd "$(dirname "$0")" && pwd)/bin/devmon.js" install; fi
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
AGENTS="$HOME/Library/LaunchAgents"
APP="$DIR/menubar/DevMonBar.app"
# same rule as server.js: DEVMON_HOME, else this folder if it already has a config.json, else ~/.devmon
if [ -n "$DEVMON_HOME" ]; then STATE="$DEVMON_HOME"; elif [ -f "$DIR/config.json" ]; then STATE="$DIR"; else STATE="$HOME/.devmon"; fi
LOGS="$STATE/logs"
PORT=$("$NODE" -e 'try{console.log(+JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port||7777)}catch{console.log(7777)}' "$STATE/config.json" 2>/dev/null || echo 7777)
[ -n "$NODE" ] || { echo "Node.js 20+ is needed: https://nodejs.org"; exit 1; }
mkdir -p "$AGENTS" "$APP/Contents/MacOS" "$LOGS"

BAR=1
if command -v swiftc >/dev/null 2>&1; then
  echo "Building menu-bar app…"
  swiftc -O "$DIR/menubar/DevMonBar.swift" -o "$APP/Contents/MacOS/DevMonBar" || BAR=0
else
  BAR=0; echo "Skipping the menu-bar icon: swiftc not found (install it with: xcode-select --install)"
fi
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>local.devmon.bar</string>
  <key>CFBundleName</key><string>DevMonBar</string>
  <key>CFBundleExecutable</key><string>DevMonBar</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF
# sign the bundle (ad hoc) so macOS lets it post notifications as DevMonBar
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

# stop a copy started by hand so the agent can take the port
PIDS=$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true); [ -n "$PIDS" ] && kill $PIDS && sleep 1

write_agent local.devmon.server "<string>$NODE</string><string>$DIR/server.js</string>"
# The menu-bar app is started through \`open\` (-W waits while it runs, so launchd keeps it alive):
# macOS only lets apps started that way post notifications. Stop an older copy first so the new build runs.
if [ "$BAR" = 1 ]; then
  launchctl bootout "gui/$(id -u)/local.devmon.bar" 2>/dev/null || true
  pkill -f "DevMonBar.app/Contents/MacOS/DevMonBar" 2>/dev/null || true; sleep 1
  write_agent local.devmon.bar "<string>/usr/bin/open</string><string>-W</string><string>-a</string><string>$APP</string><string>--stderr</string><string>$LOGS/local.devmon.bar.log</string><string>--args</string><string>$STATE</string>"
fi
if [ -d "$HOME/.claude" ] || [ -d "$HOME/.codex" ] || [ -d "$HOME/.gemini" ] || command -v claude >/dev/null 2>&1; then
  if [ -t 0 ]; then
    printf "Connect your coding agents (Claude Code / Codex / Gemini CLI: low-memory guard)? [Y/n] "; read -r ans || ans=n
    case "$ans" in [nN]*) ;; *) "$NODE" "$DIR/claude/install-hooks.js" all;; esac
  else
    echo "To connect your coding agents later: node \"$DIR/claude/install-hooks.js\" all"
  fi
fi
# The plain URL would open on the lock screen, so point at what signs the browser in instead, and open it now
# when someone is at this screen (not over ssh, and not when DEVMON_NO_OPEN is set).
# `devmon` only when it is this copy; otherwise the path to this copy (npx would fetch whatever npm has)
if [ "$(command -v devmon 2>/dev/null)" ] && [ "$(cd "$(dirname "$(readlink -f "$(command -v devmon)" 2>/dev/null || command -v devmon)")/.." 2>/dev/null && pwd)" = "$DIR" ]; then OPEN_CMD="devmon"; else OPEN_CMD="node \"$DIR/bin/devmon.js\""; fi
echo "Done. Brynfort starts at login$([ "$BAR" = 1 ] && echo ', with a memory % icon in the menu bar')."
echo "To open it, $([ "$BAR" = 1 ] && echo 'click Open Brynfort in the menu bar or ')run: $OPEN_CMD"
if [ -t 1 ] && [ -z "$SSH_CONNECTION" ] && [ -z "$DEVMON_NO_OPEN" ]; then
  i=0; until lsof -tiTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 || [ $i -ge 30 ]; do sleep 0.5; i=$((i+1)); done
  # only once the login item is listening: otherwise devmon.js would start a second server that fights it for the port
  if [ $i -lt 30 ]; then "$NODE" "$DIR/bin/devmon.js" || true; fi
fi
