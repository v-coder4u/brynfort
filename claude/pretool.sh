#!/bin/sh
# Before a shell command or file read/edit (Claude Code PreToolUse, Codex PreToolUse, Gemini CLI BeforeTool,
# Cursor beforeShellExecution and preToolUse):
# Brynfort asks about or refuses risky actions (downloaded code, keys, uploads, wipes…), and heavy commands
# (builds, test suites) when memory is low.
# $1 = agent (claude, codex, gemini or cursor; default claude). If Brynfort can't be reached (or something else answers on
# its port), the security rules are checked here, without it; only the memory check needs it.
. "$(dirname "$0")/common.sh"
AGENT=${1:-claude}
IN=$(cat)
OUT=$(printf '%s' "$IN" | devmon_call POST "/api/claude/pretool?pid=$(claude_pid)&agent=$AGENT" -H 'X-DevMon: 1' -H 'Content-Type: application/json' --data-binary @-) || OUT=$(printf '%s' "$IN" | local_check "$AGENT")
# Gemini CLI wants JSON on stdout every time; "{}" means carry on
if [ -n "$OUT" ]; then printf '%s' "$OUT"; elif [ "$AGENT" = gemini ]; then printf '{}'; fi
exit 0
