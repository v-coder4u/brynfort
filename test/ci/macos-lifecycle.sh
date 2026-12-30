#!/usr/bin/env bash
# Real launchd, real packages, a real password prompt: install, update, refuse, uninstall. For CI only: it makes an
# account, installs login items and replaces ~/.devmon.
set -euo pipefail
[ "${CI:-}" = true ] && [ "${GITHUB_ACTIONS:-}" = true ] && [ "$(uname)" = Darwin ] || { echo "This changes the machine it runs on. CI on macOS only."; exit 1; }
LA="$HOME/Library/LaunchAgents"
[ ! -e "$HOME/.devmon" ] && [ ! -e "$HOME/.brynfort" ] && ! ls "$LA"/local.devmon.* >/dev/null 2>&1 || { echo "Brynfort is already here: not touching it."; exit 1; }
W=$(mktemp -d); ROOT=$(cd "$(dirname "$0")/../.." && pwd); PORT=7777; STATE="$HOME/.brynfort"; ME=$(id -un); NEW=$(node -p "require('$ROOT/package.json').version")
export DEVMON_NO_OPEN=1; unset DEVMON_HOME
fail() { echo "FAIL: $*"; for l in $(ls -t "$W"/*.log 2>/dev/null | head -2); do echo "--- $(basename "$l")"; tail -25 "$l"; done; exit 1; }
ok() { echo "ok   $*"; }
now() { echo "...  $* ($(date +%H:%M:%S))"; } # so a log that stops says where
on_exit() { code=$?; if [ $code -ne 0 ]; then echo "::group::state"; launchctl print "gui/$(id -u)/local.devmon.server" 2>&1 | head -30 || true; lsof -nP -iTCP:$PORT -sTCP:LISTEN || true; tail -30 "$STATE"/logs/*.log "$W"/*.log 2>/dev/null || true; echo "::endgroup::"; fi; }
trap on_exit EXIT
echo "commit $(git -C "$ROOT" rev-parse HEAD) | macOS $(sw_vers -productVersion) $(uname -m) | node $(node -v)"

listener() { lsof -nP -tiTCP:$PORT -sTCP:LISTEN 2>/dev/null | head -1; }
job() { launchctl print "gui/$(id -u)/local.devmon.server" 2>/dev/null | sed -n 's/^[[:space:]]*pid = //p' | head -1; }
version() { node -e 'require(process.argv[1]+"/lib/auth.js").client(process.argv[2],7777)("/api/stats").then((r)=>r.json()).then((j)=>console.log(j.version||"")).catch(()=>console.log(""))' "$ROOT" "$STATE"; }
wait_version() { for _ in $(seq 80); do [ "$(version)" = "$1" ] && return 0; sleep 0.5; done; fail "expected $1 to answer, got '$(version)'"; }
free() { for _ in $(seq 60); do [ -z "$(listener)" ] && return 0; sleep 0.25; done; fail "the port stayed busy"; }
icons() { ps -axww -o comm= | grep -cE "/menubar/$1\.app/Contents/MacOS/" || true; }
wait_icons() { for _ in $(seq 40); do [ "$(icons "$1")" = "$2" ] && return 0; sleep 0.5; done; fail "expected $2 running $1 icon(s), found $(icons "$1")"; }
person() { python3 "$ROOT/test/ci/as-person.py" "$@"; }
prints() { (cd "$HOME" && find .ssh .aws .gitconfig .zshrc .zprofile .bash_profile -type f 2>/dev/null | sort | xargs shasum -a 256 2>/dev/null || true); }

for v in 0.9.0 0.9.1 0.9.2 0.10.2 0.11.0 0.11.1; do (cd "$W" && npm pack "brynfort@$v" --silent >/dev/null && mkdir "$v" && tar xzf "brynfort-$v.tgz" -C "$v" && mv "$v/package" "$v/brynfort"); done
(cd "$ROOT" && npm pack --silent --pack-destination "$W" >/dev/null); mkdir "$W/new"; tar xzf "$W/brynfort-$NEW.tgz" -C "$W/new"; mv "$W/new/package" "$W/new/brynfort"; echo "package under test: $(shasum -a 256 "$W/brynfort-$NEW.tgz")"
run() { local v=$1; shift; node "$W/$v/brynfort/bin/devmon.js" "$@"; }
# GitHub doesn't tell us this account's password, so the real prompt is tried in an account made here (part 1), and where
# this account has to say yes (part 2) a copy of the package is used whose password check answers yes. Nothing else differs.
mkdir "$W/yes"; cp -R "$W/new/brynfort" "$W/yes/brynfort"
printf 'exports.authorize=()=>({ok:true});exports.entries=()=>[];exports.covers=()=>false;exports.BY_HAND="";if(require.main===module)process.exit(0);\n' > "$W/yes/brynfort/lib/security/authorize.js"

echo "== 1. the real password prompt, in an account made for this"
PASS="ci-$RANDOM-$RANDOM-x"; U=bfci; T=/tmp/bfci; now "making the account"; sudo sysadminctl -addUser $U -password "$PASS" -home $T/home >/dev/null 2>&1; dscl /Search -authonly $U "$PASS" || fail "the test account wasn't made"
sudo mkdir -p $T/home/.claude $T/home/.devmon $T/home/Library/LaunchAgents; sudo cp "$(command -v node)" $T/node; sudo cp -R "$W/new/brynfort" $T/brynfort; sudo cp "$ROOT/test/ci/as-person.py" $T/
echo '{"model":"theirs"}' | sudo tee $T/home/.claude/settings.json >/dev/null; for l in server bar; do echo x | sudo tee $T/home/Library/LaunchAgents/local.devmon.$l.plist >/dev/null; done; sudo chown -R $U $T/home; sudo chmod -R a+rX $T
as() { sudo -u $U -H env -i HOME=$T/home PATH=$T:/usr/bin:/bin:/usr/sbin:/sbin TMPDIR=/tmp PORT=7999 LIMIT=40 "$@"; }; cd /tmp # that account can't read this one's folders
B="$T/brynfort/bin/devmon.js"; typed() { as /usr/bin/python3 $T/as-person.py "$@"; }; theirs() { sudo cat "$T/home/$1"; }
now "connecting"; as $T/node "$B" hooks claude < /dev/null >/dev/null; theirs .claude/settings.json | grep -q pretool.sh || fail "couldn't connect"
now "the first real prompt"; ! typed wrong $T/node "$B" protection off > "$W/a1.log" 2>&1 || fail "a wrong password was accepted"; grep -qi "password" "$W/a1.log" && grep -q "wasn't accepted" "$W/a1.log" || fail "no real prompt"; tr -d "\r" < "$W/a1.log" | sed "s/^/     | /" | head -8
! theirs .devmon/config.json 2>/dev/null | grep -q '"guardSecurity": false' || fail "off after a wrong password"; ok "a wrong password is refused"
! typed wrong $T/node "$B" hooks claude --remove > "$W/a2.log" 2>&1 || fail "disconnected with a wrong password"; ! typed "" $T/node "$B" uninstall > "$W/a3.log" 2>&1 || fail "uninstalled with no password"
theirs .claude/settings.json | grep -q pretool.sh || fail "the guard was disconnected"; ok "and so is an empty one"
typed "$PASS" $T/node "$B" protection off > "$W/a4.log" 2>&1 || fail "the right password was refused"; theirs .devmon/config.json | grep -q '"guardSecurity": false' || fail "not off"; ok "the right password turns the check off"
as $T/node "$B" protection on < /dev/null >/dev/null; theirs .devmon/config.json | grep -q '"guardSecurity": true' || fail "not on"; ok "turning it on needs none"
! typed "$PASS" /usr/bin/env CLAUDECODE=1 $T/node "$B" uninstall > "$W/a5.log" 2>&1 || fail "an agent's environment was accepted"
! typed "$PASS" /bin/bash -c "exec -a claude /bin/bash -c '$T/node $B uninstall; exit \$?'" > "$W/a6.log" 2>&1 || fail "a program named claude was accepted"; grep -q "Claude Code started it" "$W/a6.log" || fail "refused for another reason"; ok "an agent is refused even with the right password"
typed "$PASS" $T/node "$B" hooks claude --remove > "$W/a7.log" 2>&1 || fail "couldn't disconnect"; ! theirs .claude/settings.json | grep -q pretool.sh || fail "still connected"; theirs .claude/settings.json | grep -q theirs || fail "their settings are gone"; ok "a person can disconnect"
typed "$PASS" $T/node "$B" uninstall > "$W/a8.log" 2>&1 || fail "couldn't uninstall"; [ -z "$(sudo ls $T/home/Library/LaunchAgents)" ] || fail "login items are left"; ok "a person can uninstall"
! sudo grep -rqF "$PASS" $T/home && ! grep -qF "$PASS" "$W"/*.log || fail "the password was written somewhere"; ok "the password is in no log and no file"
theirs .devmon/protection.jsonl | grep -c '"key":"allowed"' | grep -qx 3 || fail "the record doesn't show three yeses"; ok "every yes and no is on record"

echo "== 2. real login items"
sudo pkill -u $U 2>/dev/null || true; now "building and installing"
mkdir -p "$HOME/.claude"; [ -e "$HOME/.claude/settings.json" ] || printf '{\n  "model": "mine"\n}\n' > "$HOME/.claude/settings.json"; MINE=$(cat "$HOME/.claude/settings.json"); BEFORE=$(prints)

echo "== clean install"
run new install < /dev/null > "$W/i1.log" 2>&1 || fail "install"
wait_version "$NEW"; [ "$(listener)" = "$(job)" ] || fail "launchd's process isn't what answers"; [ ! -e "$HOME/.devmon" ] || fail "a new install made ~/.devmon"; ok "installed in ~/.brynfort, and it is launchd's process that answers"
[ "$(cat "$HOME/.claude/settings.json")" = "$MINE" ] || fail "an agent was connected without a yes"; ok "no agent connected without a yes"
ANSWER=n person x node "$W/new/brynfort/bin/brynfort.js" install > "$W/i2.log" 2>&1 || fail "install again"
grep -q "Connect them?" "$W/i2.log" || fail "it didn't ask"; [ "$(cat "$HOME/.claude/settings.json")" = "$MINE" ] || fail "no was taken as yes"; wait_version "$NEW"; ok "asked at a terminal, and a no is a no"

echo "== uninstall needs a person"
ANSWER=y person x node "$W/new/brynfort/bin/brynfort.js" install > "$W/i3.log" 2>&1 || fail "install with a yes"; grep -q pretool.sh "$HOME/.claude/settings.json" || fail "a yes didn't connect"; ok "a yes connects"; wait_version "$NEW"
! run new uninstall < /dev/null > "$W/u1.log" 2>&1 || fail "uninstalled without a terminal"
! person wrong node "$W/new/brynfort/bin/brynfort.js" uninstall > "$W/u2.log" 2>&1 || fail "uninstalled with a wrong password"
! CLAUDECODE=1 person wrong node "$W/new/brynfort/bin/brynfort.js" uninstall > "$W/u3.log" 2>&1 || fail "uninstalled for an agent"
grep -q pretool.sh "$HOME/.claude/settings.json" && [ "$(version)" = "$NEW" ] || fail "a refused request changed something"; ok "refused: no terminal, wrong password, an agent's environment"
run yes uninstall < /dev/null > "$W/u6.log" 2>&1 || fail "uninstall"; free
! ls "$LA"/local.devmon.* >/dev/null 2>&1 || fail "a login item is left"; ! grep -q pretool.sh "$HOME/.claude/settings.json" || fail "the guard is left behind"; [ -s "$STATE/token" ] || fail "your data is gone"; ok "uninstalled; your data stays"

# from here on: installs from before 0.11 live in ~/.devmon and must stay there
mv "$HOME/.brynfort" "$W/first"; STATE="$HOME/.devmon"
for OLD in 0.9.0 0.9.1 0.9.2 0.10.2 0.11.0 0.11.1; do
  echo "== update from $OLD"; now "$OLD"
  run "$OLD" install < /dev/null > "$W/o-$OLD.log" 2>&1 || fail "$OLD install"; wait_version "$OLD"
  run "$OLD" hooks claude >/dev/null; mkdir -p "$STATE/quarantine"; echo kept > "$STATE/quarantine/x"; KEY=$(cat "$STATE/token")
  for _ in $(seq 20); do [ "$(icons DevMonBar)" -gt 0 ] && break; sleep 0.5; done; HAD=$(icons DevMonBar)
  run new install < /dev/null > "$W/n-$OLD.log" 2>&1 || fail "update"; wait_version "$NEW"
  wait_icons DevMonBar 0; grep -q "/menubar/Brynfort.app<" "$LA/local.devmon.bar.plist" || fail "the icon login item has the old name"; [ "$HAD" = 0 ] || wait_icons Brynfort 1; ok "icon: $HAD old before, now $(icons Brynfort) new and no old one"
  [ "$(cat "$STATE/token")" = "$KEY" ] && [ "$(cat "$STATE/quarantine/x")" = kept ] || fail "data lost"; [ "$(grep -c pretool.sh "$HOME/.claude/settings.json")" = 1 ] || fail "the guard isn't connected exactly once"; [ "$(listener)" = "$(job)" ] || fail "not launchd's process"
  [ ! -e "$HOME/.brynfort" ] || fail "a second settings folder was made"
  ok "$OLD to $NEW: key, data and the guard kept"
  run yes uninstall < /dev/null >/dev/null 2>&1; free; wait_icons "(Brynfort|DevMonBar)" 0
done

echo "== a copy started by hand is replaced"
node "$W/0.9.1/brynfort/bin/devmon.js" run > "$W/hand.log" 2>&1 & HAND=$!; wait_version 0.9.1; run new install < /dev/null >/dev/null 2>&1; wait_version "$NEW"; for _ in $(seq 40); do kill -0 $HAND 2>/dev/null || break; sleep 0.25; done; ! kill -0 $HAND 2>/dev/null || fail "the old copy still runs"; ok "replaced"
echo "== cut short, then again"
node "$W/new/brynfort/bin/brynfort.js" install < /dev/null > "$W/cut.log" 2>&1 & CUT=$!; sleep 1.2; kill -9 $CUT 2>/dev/null || true; pkill -9 -f "$W/new/brynfort/install.sh" 2>/dev/null || true; wait $CUT 2>/dev/null || true; sleep 1
run new install < /dev/null > "$W/cut2.log" 2>&1 || fail "install after an interrupted one"; wait_version "$NEW"; ok "recovers"
echo "== another program on the port"
run yes uninstall < /dev/null >/dev/null 2>&1; free
python3 -m http.server $PORT --bind 127.0.0.1 > "$W/other.log" 2>&1 & OTHER=$!; for _ in $(seq 40); do [ -n "$(listener)" ] && break; sleep 0.25; done
! run new install < /dev/null > "$W/busy.log" 2>&1 || fail "install said it worked"; grep -q "is in use, so nothing was installed or stopped" "$W/busy.log" || fail "it didn't say why"
kill -0 $OTHER || fail "install stopped another program"; ! ls "$LA"/local.devmon.* >/dev/null 2>&1 || fail "it changed something anyway"; kill $OTHER; ok "it says so, changes nothing, and that program lives"
[ "$(prints)" = "$BEFORE" ] || fail "a key, login or shell file changed"; ok "ssh, aws, git and shell files are as they were"
echo "All good."
