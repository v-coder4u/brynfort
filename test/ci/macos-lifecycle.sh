#!/usr/bin/env bash
# Real launchd, real packages, a real password prompt: install, update, refuse, uninstall. For CI only: it sets this
# account's password, installs login items and replaces ~/.devmon.
set -euo pipefail
[ "${CI:-}" = true ] && [ "${GITHUB_ACTIONS:-}" = true ] && [ "$(uname)" = Darwin ] || { echo "This changes the machine it runs on. CI on macOS only."; exit 1; }
LA="$HOME/Library/LaunchAgents"
[ ! -e "$HOME/.devmon" ] && ! ls "$LA"/local.devmon.* >/dev/null 2>&1 || { echo "Brynfort is already here: not touching it."; exit 1; }
W=$(mktemp -d); ROOT=$(cd "$(dirname "$0")/../.." && pwd); PORT=7777; STATE="$HOME/.devmon"; ME=$(id -un); NEW=$(node -p "require('$ROOT/package.json').version")
export DEVMON_NO_OPEN=1; unset DEVMON_HOME
fail() { echo "FAIL: $*"; exit 1; }
ok() { echo "ok   $*"; }
on_exit() { code=$?; if [ $code -ne 0 ]; then echo "::group::state"; launchctl print "gui/$(id -u)/local.devmon.server" 2>&1 | head -30 || true; lsof -nP -iTCP:$PORT -sTCP:LISTEN || true; tail -30 "$STATE"/logs/*.log "$W"/*.log 2>/dev/null || true; echo "::endgroup::"; fi; }
trap on_exit EXIT
echo "commit $(git -C "$ROOT" rev-parse HEAD) | macOS $(sw_vers -productVersion) $(uname -m) | node $(node -v)"

listener() { lsof -nP -tiTCP:$PORT -sTCP:LISTEN 2>/dev/null | head -1; }
job() { launchctl print "gui/$(id -u)/local.devmon.server" 2>/dev/null | sed -n 's/^[[:space:]]*pid = //p' | head -1; }
version() { node -e 'require(process.argv[1]+"/lib/auth.js").client(process.argv[2],7777)("/api/stats").then((r)=>r.json()).then((j)=>console.log(j.version||"")).catch(()=>console.log(""))' "$ROOT" "$STATE"; }
wait_version() { for _ in $(seq 80); do [ "$(version)" = "$1" ] && return 0; sleep 0.5; done; fail "expected $1 to answer, got '$(version)'"; }
free() { for _ in $(seq 60); do [ -z "$(listener)" ] && return 0; sleep 0.25; done; fail "the port stayed busy"; }
person() { python3 "$ROOT/test/ci/as-person.py" "$@"; }
prints() { (cd "$HOME" && find .ssh .aws .gitconfig .zshrc .zprofile .bash_profile -type f 2>/dev/null | sort | xargs shasum -a 256 2>/dev/null || true); }

PASS="ci-$RANDOM-$RANDOM-x"; sudo dscl . -passwd "/Users/$ME" "$PASS"
for v in 0.9.0 0.9.1; do (cd "$W" && npm pack "brynfort@$v" --silent >/dev/null && mkdir "$v" && tar xzf "brynfort-$v.tgz" -C "$v"); done
(cd "$ROOT" && npm pack --silent --pack-destination "$W" >/dev/null); mkdir "$W/new"; tar xzf "$W/brynfort-$NEW.tgz" -C "$W/new"; echo "package under test: $(shasum -a 256 "$W/brynfort-$NEW.tgz")"
run() { local v=$1; shift; node "$W/$v/package/bin/devmon.js" "$@"; }
mkdir -p "$HOME/.claude"; [ -e "$HOME/.claude/settings.json" ] || printf '{\n  "model": "mine"\n}\n' > "$HOME/.claude/settings.json"; MINE=$(cat "$HOME/.claude/settings.json"); BEFORE=$(prints)

echo "== clean install"
run new install < /dev/null > "$W/i1.log" 2>&1 || { cat "$W/i1.log"; fail "install"; }
wait_version "$NEW"; [ "$(listener)" = "$(job)" ] || fail "launchd's process isn't what answers"; ok "installed, and it is launchd's process that answers"
[ "$(cat "$HOME/.claude/settings.json")" = "$MINE" ] || fail "an agent was connected without a yes"; ok "no agent connected without a yes"
ANSWER=n person x node "$W/new/package/bin/devmon.js" install > "$W/i2.log" 2>&1 || { cat "$W/i2.log"; fail "install again"; }
grep -q "Connect them?" "$W/i2.log" || fail "it didn't ask"; [ "$(cat "$HOME/.claude/settings.json")" = "$MINE" ] || fail "no was taken as yes"; wait_version "$NEW"; ok "asked at a terminal, and a no is a no"

echo "== uninstall needs a person"
ANSWER=y person x node "$W/new/package/bin/devmon.js" install > "$W/i3.log" 2>&1; grep -q pretool.sh "$HOME/.claude/settings.json" || fail "a yes didn't connect"; ok "a yes connects"; wait_version "$NEW"
! run new uninstall < /dev/null > "$W/u1.log" 2>&1 || fail "uninstalled without a terminal"
! person wrong node "$W/new/package/bin/devmon.js" uninstall > "$W/u2.log" 2>&1 || fail "uninstalled with a wrong password"
! CLAUDECODE=1 person "$PASS" node "$W/new/package/bin/devmon.js" uninstall > "$W/u3.log" 2>&1 || fail "uninstalled for an agent"
! person "$PASS" bash -c "exec -a claude bash -c 'node \"$W/new/package/bin/devmon.js\" uninstall; exit \$?'" > "$W/u4.log" 2>&1 || fail "uninstalled for a program named claude"
! person wrong node "$W/new/package/bin/devmon.js" protection off > "$W/u5.log" 2>&1 || fail "protection off with a wrong password"
grep -q pretool.sh "$HOME/.claude/settings.json" && [ "$(version)" = "$NEW" ] || fail "a refused request changed something"; ok "refused: no terminal, wrong password, an agent's environment, an agent's process"
person "$PASS" node "$W/new/package/bin/devmon.js" protection off > "$W/p.log" 2>&1 || { cat "$W/p.log"; fail "protection off"; }; grep -q '"guardSecurity": false' "$STATE/config.json" || fail "not off"
run new protection on < /dev/null; grep -q '"guardSecurity": true' "$STATE/config.json" || fail "not on"; ok "the right password turns the check off; on needs none"
! grep -rqF "$PASS" "$STATE" "$W"/*.log || fail "the password was written somewhere"; ok "the password is in no log and no file"
person "$PASS" node "$W/new/package/bin/devmon.js" uninstall > "$W/u6.log" 2>&1 || { cat "$W/u6.log"; fail "uninstall"; }; free
! ls "$LA"/local.devmon.* >/dev/null 2>&1 || fail "a login item is left"; ! grep -q pretool.sh "$HOME/.claude/settings.json" || fail "the guard is left behind"; [ -s "$STATE/token" ] || fail "your data is gone"; ok "uninstalled; your data stays"

for OLD in 0.9.0 0.9.1; do
  echo "== update from $OLD"
  run "$OLD" install < /dev/null > "$W/o-$OLD.log" 2>&1 || { cat "$W/o-$OLD.log"; fail "$OLD install"; }; wait_version "$OLD"
  run "$OLD" hooks claude >/dev/null; mkdir -p "$STATE/quarantine"; echo kept > "$STATE/quarantine/x"; KEY=$(cat "$STATE/token")
  run new install < /dev/null > "$W/n-$OLD.log" 2>&1 || { cat "$W/n-$OLD.log"; fail "update"; }; wait_version "$NEW"
  [ "$(cat "$STATE/token")" = "$KEY" ] && [ "$(cat "$STATE/quarantine/x")" = kept ] || fail "data lost"; [ "$(grep -c pretool.sh "$HOME/.claude/settings.json")" = 1 ] || fail "the guard isn't connected exactly once"; [ "$(listener)" = "$(job)" ] || fail "not launchd's process"
  ok "$OLD to $NEW: key, data and the guard kept"
  person "$PASS" node "$W/new/package/bin/devmon.js" uninstall >/dev/null 2>&1; free
done

echo "== a copy started by hand is replaced"
run 0.9.1 run > "$W/hand.log" 2>&1 & HAND=$!; wait_version 0.9.1; run new install < /dev/null >/dev/null 2>&1; wait_version "$NEW"; ! kill -0 $HAND 2>/dev/null || fail "the old copy still runs"; ok "replaced"
echo "== cut short, then again"
run new install < /dev/null > "$W/cut.log" 2>&1 & CUT=$!; sleep 1.2; pkill -9 -P $CUT 2>/dev/null || true; kill -9 $CUT 2>/dev/null || true; wait $CUT 2>/dev/null || true; sleep 1
run new install < /dev/null > "$W/cut2.log" 2>&1 || { cat "$W/cut2.log"; fail "install after an interrupted one"; }; wait_version "$NEW"; ok "recovers"
echo "== another program on the port"
person "$PASS" node "$W/new/package/bin/devmon.js" uninstall >/dev/null 2>&1; free
python3 -m http.server $PORT --bind 127.0.0.1 > "$W/other.log" 2>&1 & OTHER=$!; for _ in $(seq 40); do [ -n "$(listener)" ] && break; sleep 0.25; done
! run new install < /dev/null > "$W/busy.log" 2>&1 || fail "install said it worked"; grep -q "is in use, so nothing was installed or stopped" "$W/busy.log" || { cat "$W/busy.log"; fail "it didn't say why"; }
kill -0 $OTHER || fail "install stopped another program"; ! ls "$LA"/local.devmon.* >/dev/null 2>&1 || fail "it changed something anyway"; kill $OTHER; ok "it says so, changes nothing, and that program lives"
[ "$(prints)" = "$BEFORE" ] || fail "a key, login or shell file changed"; ok "ssh, aws, git and shell files are as they were"
echo "All good."
