#!/bin/sh
# Removes Brynfort from login items (server + menu-bar icon) and its hooks from your AI agents. The app's own files stay.
# It turns protection off, so it asks for your password and refuses an AI agent (lib/security/authorize.js).
DIR="$(cd "$(dirname "$0")" && pwd)"
home_state() { if [ -e "$HOME/.brynfort/config.json" ] || [ -e "$HOME/.brynfort/token" ] || [ ! -e "$HOME/.devmon" ]; then echo "$HOME/.brynfort"; else echo "$HOME/.devmon"; fi; } # lib/state-dir.js
if [ -n "$DEVMON_HOME" ]; then STATE="$DEVMON_HOME"; elif [ -f "$DIR/config.json" ]; then STATE="$DIR"; else STATE=$(home_state); fi
NODE="$(command -v node || head -n 1 "$STATE/node-path" 2>/dev/null)"
[ -x "$NODE" ] || { echo "Node.js wasn't found, so Brynfort can't remove itself. The steps to do it by hand are in the README, under Install."; exit 1; }
if [ "$(uname)" = "Linux" ]; then exec "$NODE" "$DIR/bin/brynfort.js" uninstall; fi
"$NODE" "$DIR/lib/security/authorize.js" "uninstall Brynfort" "$STATE" || exit 1
launchctl bootout "gui/$(id -u)/local.devmon.server" 2>/dev/null
launchctl bootout "gui/$(id -u)/local.devmon.bar" 2>/dev/null
"$NODE" "$DIR/lib/instance.js" stop-bar "$DIR/menubar/DevMonBar.app" # started through open, so it outlives its login item; the item says which
rm -f "$HOME/Library/LaunchAgents/local.devmon.server.plist" "$HOME/Library/LaunchAgents/local.devmon.bar.plist"
"$NODE" -e 'console.log(require(process.argv[1]).all(true).msg)' "$DIR/claude/install-hooks.js"
echo "Brynfort will no longer start at login. Your settings and quarantine are still in $STATE."
