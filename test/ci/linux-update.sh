#!/usr/bin/env bash
# Real systemd, real packages: does `brynfort install` move a Linux machine to the new version, and do the dev servers
# Brynfort started survive it? For CI only: it installs a user service and replaces ~/.devmon.
set -euo pipefail
[ "${CI:-}" = true ] && [ "$(uname)" = Linux ] || { echo "This changes the machine it runs on. CI on Linux only."; exit 1; }
[ ! -e "$HOME/.devmon" ] || { echo "$HOME/.devmon already exists: not touching it."; exit 1; }

OLD=${OLD:-0.10.2} NEW=99.0.0 PORT=7777 WEB=4555
W=$(mktemp -d); ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export DEVMON_HOME="$HOME/.devmon"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"

on_exit() {
  code=$?
  if [ $code -ne 0 ]; then
    echo "::group::what was running"; systemctl --user status devmon.service --no-pager || true; systemctl --user cat devmon.service || true
    ss -Htlnp || true; tail -40 "$DEVMON_HOME/logs/server.log" "$DEVMON_HOME/logs/web.log" "$W"/*.log 2>/dev/null || true; echo "::endgroup::"
  fi
}
trap on_exit EXIT
fail() { echo "FAIL: $*"; exit 1; }
listener() { ss -Htlnp "sport = :$1" | grep -oE 'pid=[0-9]+' | head -1 | cut -d= -f2; }
service_pid() { systemctl --user show -p MainPID --value devmon.service; }
# signed with Brynfort's key, so only a real Brynfort can answer: api GET /path | api POST /path '{json}'
api() {
  node -e '
    const [root, dir, port, method, p, body] = process.argv.slice(1);
    require(root + "/lib/auth.js").client(dir, +port)(p, { method, headers: { "Content-Type": "application/json", "X-DevMon": "1" }, ...(body ? { body } : {}) })
      .then((r) => r.text()).then((t) => console.log(t)).catch((e) => { console.error(e.message); process.exit(1); });
  ' "$ROOT" "$DEVMON_HOME" "$PORT" "$@"
}
version() { api GET /api/stats 2>/dev/null | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).version||"")}catch{console.log("")}})'; }
wait_version() { for _ in $(seq 60); do [ "$(version || true)" = "$1" ] && return 0; sleep 0.5; done; fail "expected version $1, got '$(version || true)'"; }

echo "== the two versions"
(cd "$W" && npm pack "brynfort@$OLD" --silent && mkdir old && tar xzf "brynfort-$OLD.tgz" -C old --strip-components=1)
mkdir "$W/new"; git -C "$ROOT" archive HEAD | tar xf - -C "$W/new"
(cd "$W/new" && npm version "$NEW" --no-git-tag-version --silent >/dev/null)
mkdir "$W/web"; echo hello > "$W/web/index.html"
mkdir -p "$DEVMON_HOME"
node -e '
  const [file, cwd, port] = process.argv.slice(1);
  require("fs").writeFileSync(file, JSON.stringify({ notify: false, checkUpdates: false, services: [{ id: "web", name: "web", cwd, port: +port, capMb: 256, kind: "other", cmd: `python3 -m http.server ${port}` }] }));
' "$DEVMON_HOME/config.json" "$W/web" "$WEB"

PASS="ci-$RANDOM-$RANDOM"; echo "$(id -un):$PASS" | sudo chpasswd
uninstall() { python3 "$ROOT/test/ci/as-person.py" "$PASS" node "$W/new/bin/brynfort.js" uninstall; }

echo "== 1. update an installed $OLD while it runs a dev server"
node "$W/old/bin/devmon.js" install; wait_version "$OLD"
api POST /api/service/start '{"id":"web","force":true}'
for _ in $(seq 40); do [ -n "$(listener $WEB)" ] && break; sleep 0.25; done
BEFORE=$(listener $WEB); [ -n "$BEFORE" ] || fail "the dev server didn't start"
grep -q devmon.service "/proc/$BEFORE/cgroup" || fail "the dev server isn't part of the service, so this proves nothing"
node "$W/new/bin/brynfort.js" install; wait_version "$NEW"
[ "$(listener $PORT)" = "$(service_pid)" ] || fail "the service isn't what answers on $PORT"
[ "$(listener $WEB)" = "$BEFORE" ] || fail "the update stopped the dev server"
curl -fsS "http://127.0.0.1:$WEB/" | grep -q hello || fail "the dev server doesn't answer any more"

echo "== 2. a plain restart leaves the dev server alone too"
systemctl --user restart devmon.service; wait_version "$NEW"
[ "$(listener $WEB)" = "$BEFORE" ] || fail "a restart stopped the dev server"

echo "== 2b. the Update button finishes an update whose files are already here"
NEW=99.0.1; (cd "$W/new" && npm version "$NEW" --no-git-tag-version --silent >/dev/null)
api POST /api/update '{}' | grep -q '"ok":true' || fail "the update didn't start"
wait_version "$NEW"
for _ in $(seq 60); do grep -q '"state":"done"' "$DEVMON_HOME/update.json" && break; sleep 0.5; done
grep -q '"state":"done"' "$DEVMON_HOME/update.json" || { cat "$DEVMON_HOME/logs/update.log"; fail "the update didn't finish"; }
[ "$(listener $PORT)" = "$(service_pid)" ] || fail "the service isn't what answers on $PORT"
[ "$(listener $WEB)" = "$BEFORE" ] || fail "the update stopped the dev server"

echo "== 3. dev servers start on a machine without zsh"
api POST /api/service/stop '{"id":"web"}'
for _ in $(seq 60); do [ -z "$(listener $WEB)" ] && break; sleep 0.25; done
[ -z "$(listener $WEB)" ] || fail "Stop didn't stop the dev server"
sudo apt-get remove -y -qq zsh >/dev/null; [ ! -e /bin/zsh ] || fail "zsh is still here, so this proves nothing"
api POST /api/service/start '{"id":"web","force":true}'
for _ in $(seq 40); do [ -n "$(listener $WEB)" ] && break; sleep 0.25; done
BEFORE=$(listener $WEB) || fail "the dev server didn't start without zsh"
[ "$(version)" = "$NEW" ] || fail "Brynfort stopped answering"

echo "== 4. install while a copy started by hand has the port"
! node "$W/new/bin/brynfort.js" uninstall < /dev/null || fail "uninstalled without a person"
! python3 "$ROOT/test/ci/as-person.py" wrong node "$W/new/bin/brynfort.js" uninstall || fail "uninstalled with a wrong password"
! CLAUDECODE=1 python3 "$ROOT/test/ci/as-person.py" "$PASS" node "$W/new/bin/brynfort.js" uninstall || fail "uninstalled for an agent"
[ "$(version)" = "$NEW" ] || fail "a refused uninstall stopped Brynfort"
uninstall
mkdir -p "$HOME/.claude"; [ -e "$HOME/.claude/settings.json" ] || echo '{"model":"mine"}' > "$HOME/.claude/settings.json"; AGENT=$(cat "$HOME/.claude/settings.json")
node "$W/old/bin/devmon.js" run > "$W/hand.log" 2>&1 & HAND=$!
wait_version "$OLD"
node "$W/new/bin/brynfort.js" install; wait_version "$NEW"
[ "$(listener $PORT)" = "$(service_pid)" ] || fail "the service isn't what answers on $PORT"
! kill -0 "$HAND" 2>/dev/null || fail "the copy started by hand is still running"
[ "$(cat "$HOME/.claude/settings.json")" = "$AGENT" ] || fail "install changed an AI agent without asking"
node "$W/new/bin/brynfort.js" hooks claude; grep -q pretool.sh "$HOME/.claude/settings.json" || fail "the guard wasn't connected"

echo "== 5. another program on the port is reported, and left running"
uninstall
! grep -q pretool.sh "$HOME/.claude/settings.json" || fail "uninstall left the guard behind"
for _ in $(seq 40); do [ -z "$(listener $PORT)" ] && break; sleep 0.25; done
python3 -m http.server "$PORT" --bind 127.0.0.1 > "$W/other.log" 2>&1 & OTHER=$!
for _ in $(seq 40); do [ -n "$(listener $PORT)" ] && break; sleep 0.25; done
if node "$W/new/bin/brynfort.js" install > "$W/install.log" 2>&1; then cat "$W/install.log"; fail "install said it worked"; fi
grep -q "another program is using port" "$W/install.log" || { cat "$W/install.log"; fail "install didn't say why"; }
kill -0 "$OTHER" || fail "install stopped another program"

uninstall; kill "$OTHER" "$BEFORE" 2>/dev/null || true
echo "All good."
