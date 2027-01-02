# Finds the pid of the agent process (Claude Code or Codex) that ran this script (walks up the parent chain); 0 if not found.
claude_pid() {
  p=${BRYNFORT_PPID:-$PPID}; i=0 # pretool.sh starts itself again and passes on who started it
  while [ $i -lt 6 ] && [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null; do
    case "$(ps -o comm= -p "$p" 2>/dev/null)" in *claude*|*codex*) echo "$p"; return;; esac
    p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' '); i=$((i+1))
  done
  echo 0
}
DEVMON=${DEVMON:-http://127.0.0.1:7777}

# ---------- talking to Brynfort: signed, and only believed when it proves it is Brynfort ----------
# Requests are signed with Brynfort's hook key (good only for these hooks' three routes); the answer must carry
# Brynfort's proof, so a program that took the port while Brynfort was down can't refuse commands, approve them or put
# words in the agent's prompt. The key is read by perl from its file and never passed on a command line (other
# accounts can list those). No key, no perl, no proof: the hook acts as if Brynfort were off, and checks the security
# rules by itself (local_check).
HOOK_DIR=$(cd "$(dirname "$0")" 2>/dev/null && pwd)
# the same places the server keeps its settings (DEVMON_HOME, next to the app for older installs, else ~/.brynfort, or ~/.devmon from before 0.11)
home_state() { if [ -e "$HOME/.brynfort/config.json" ] || [ -e "$HOME/.brynfort/token" ] || [ ! -e "$HOME/.devmon" ]; then echo "$HOME/.brynfort"; else echo "$HOME/.devmon"; fi; } # lib/state-dir.js
devmon_key_file() {
  if [ -n "$DEVMON_HOOK_KEY_FILE" ]; then echo "$DEVMON_HOOK_KEY_FILE"
  elif [ -n "$DEVMON_HOME" ]; then echo "$DEVMON_HOME/hook-key"
  elif [ -f "$HOOK_DIR/../config.json" ]; then echo "$HOOK_DIR/../hook-key"
  else echo "$(home_state)/hook-key"; fi
}
# HMAC-SHA256 of $2 with the key in file $1, as hex
devmon_hmac() {
  perl -MDigest::SHA=hmac_sha256_hex -e 'open(my $f, "<", $ARGV[0]) or exit 1; my $k = <$f>; defined $k or exit 1; $k =~ s/\s+//g; length $k or exit 1; print hmac_sha256_hex($ARGV[1], $k)' "$1" "$2" 2>/dev/null
}
# devmon_call METHOD PATH [curl options...]: prints Brynfort's answer, or nothing and fails
devmon_call() {
  m=$1; p=$2; shift 2
  kf=$(devmon_key_file); [ -r "$kf" ] || return 1
  command -v perl >/dev/null 2>&1 || return 1
  ts=$(date +%s); n=$(od -An -tx1 -N16 /dev/urandom 2>/dev/null | tr -d ' \n')
  [ ${#n} -eq 32 ] || return 1
  sig=$(devmon_hmac "$kf" "$ts.$n.$m.$p"); [ -n "$sig" ] || return 1
  hdr=$(mktemp "${TMPDIR:-/tmp}/brynfort.XXXXXX" 2>/dev/null) || return 1 # TMPDIR: the only place a sandboxed agent may write
  out=$(curl -s --max-time "${DEVMON_TIMEOUT:-2}" -D "$hdr" -X "$m" -H "X-DevMon-Auth: v1.$ts.$n.$sig" "$@" "$DEVMON$p" 2>/dev/null)
  got=$(tr -d '\r' < "$hdr" | sed -n 's/^[Xx]-[Dd][Ee][Vv][Mm][Oo][Nn]-[Pp][Rr][Oo][Oo][Ff]: *//p' | tail -n 1); rm -f "$hdr"
  [ -n "$got" ] && [ "$got" = "$(devmon_hmac "$kf" "proof.$n")" ] || return 1
  printf '%s' "$out"
}

# a Node to run the local check with: the one Brynfort itself runs on, else PATH, else the usual places (an agent
# started from the Dock has a short PATH)
find_node() {
  n=$(head -n 1 "$1/node-path" 2>/dev/null)
  case "$n" in /*/node) [ -x "$n" ] && { echo "$n"; return 0; };; esac
  command -v node 2>/dev/null && return 0
  for n in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node "$HOME"/.volta/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node; do
    [ -x "$n" ] && { echo "$n"; return 0; }
  done
  return 1
}
# local_check AGENT: the tool call on stdin → the answer of the security rules, without the server
local_check() {
  state=$(dirname "$(devmon_key_file)")
  if node=$(find_node "$state"); then
    "$node" "$HOOK_DIR/local-check.js" "$1" "$state" "${DEVMON##*:}" 2>/dev/null && return 0
  fi
  # nothing can check: say so rather than look protected (at most once an hour)
  [ "$1" = claude ] || return 1
  [ -n "$(find "$state/data/offline-notice" -mmin -60 2>/dev/null)" ] && return 0
  { : > "$state/data/offline-notice"; } 2>/dev/null || return 0
  printf '%s' "{\"systemMessage\":\"Brynfort isn't running and Node wasn't found, so nothing is being checked. Run: npx brynfort doctor\"}"
}
