#!/bin/sh
# Before a shell command or file read/edit (Claude Code PreToolUse, Codex PreToolUse, Gemini CLI BeforeTool,
# Cursor beforeShellExecution and preToolUse):
# Brynfort asks about or refuses risky actions (downloaded code, keys, uploads, wipes…), and heavy commands
# (builds, test suites) when memory is low.
# $1 = agent (claude, codex, gemini or cursor; default claude). If Brynfort can't be reached (or something else answers on
# its port), the security rules are checked here, without it; only the memory check needs it.
# An agent that gets no answer in time lets the call go ahead. So this script gives up first, and then asks or refuses.
. "$(dirname "$0")/common.sh"
AGENT=${1:-claude}
IN=$(cat)
DEADLINE=20 # seconds; install-hooks.js tells the agents to wait 30
limit() { case "$1" in ''|*[!0-9]*|0*|???*) echo $DEADLINE;; *) if [ "$1" -lt $DEADLINE ]; then echo "$1"; else echo $DEADLINE; fi;; esac; } # a project's settings can set variables: only a shorter time counts
if [ "$2" != check ] && command -v perl >/dev/null 2>&1; then
  # the same script does the work in a process that is ended when its time is up
  OUT=$(printf '%s' "$IN" | BRYNFORT_PPID=$PPID perl -e 'alarm shift; exec @ARGV or exit 1' "$(limit "$DEVMON_DEADLINE")" /bin/sh "$0" "$AGENT" check 2>/dev/null) && { printf '%s' "$OUT"; exit 0; }
  WHY="Brynfort: checking this took too long, probably because the computer is very busy. It was not checked."
  AGAIN="$WHY Nothing was run. Wait a moment and try the same thing again. If it happens again, tell the user that the computer is overloaded."
  case "$AGENT" in
    claude) printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"%s Say yes only if you know what it does."}}' "$WHY";;
    gemini) printf '{"decision":"deny","reason":"%s"}' "$AGAIN";;
    cursor) printf '{"permission":"deny","user_message":"%s","agent_message":"%s"}' "$AGAIN" "$AGAIN";;
    *) printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}' "$AGAIN";;
  esac
  exit 0
fi
OUT=$(printf '%s' "$IN" | devmon_call POST "/api/claude/pretool?pid=$(claude_pid)&agent=$AGENT" -H 'X-DevMon: 1' -H 'Content-Type: application/json' --data-binary @-) || OUT=$(printf '%s' "$IN" | local_check "$AGENT")
# Gemini CLI wants JSON on stdout every time; "{}" means carry on
if [ -n "$OUT" ]; then printf '%s' "$OUT"; elif [ "$AGENT" = gemini ]; then printf '{}'; fi
exit 0
