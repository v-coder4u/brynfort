// Who is asking? A request to lower the protection is judged by the process it came from, not by its wording: an AI
// agent can spell a command a thousand ways, but what it starts is still its child.
// It is not a wall. An agent runs as you, so a program it detaches loses its parent. That is why turning protection
// off also needs your password (authorize.js), and why losing the guard any other way is noticed (watch.js).
'use strict';

// a program name or command line → the agent's name, or null
function agentOf(command) {
  const cmd = String(command || ''), exe = (cmd.split(/\s+/)[0] || '').split('/').pop().toLowerCase();
  if (exe === 'claude' || /@anthropic-ai\/claude-code/i.test(cmd) || /\/claude\/versions\/[\d.]+(\s|$)/i.test(cmd)) return 'Claude Code';
  if (exe === 'codex' || exe.startsWith('codex-') || /@openai\/codex/i.test(cmd)) return 'Codex';
  if (exe === 'gemini' || /@google\/gemini-cli/i.test(cmd) || /^\S*node\S*\s+(-\S+\s+)*\S*\/bin\/gemini(\s|$)/.test(cmd)) return 'Gemini CLI';
  if (/^(aider|opencode|cursor-agent|goose|amp)$/.test(exe) || /\/bin\/aider\b|opencode-ai/i.test(cmd)) return 'an AI agent';
  return null;
}
// what agents set for everything they start; it survives a program detaching itself from them
function agentInEnv(env) {
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return 'Claude Code';
  if (env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED || env.CODEX_THREAD_ID) return 'Codex';
  if (env.GEMINI_CLI) return 'Gemini CLI';
  if (env.CURSOR_AGENT) return 'Cursor'; // set in the terminal Cursor's agent uses, not in yours (cursor.com/docs/agent/tools/terminal)
  return null;
}
// `ps -axww -o pid=,ppid=,command=` → Map pid → { ppid, command }
function parseTree(text) {
  const out = new Map();
  for (const l of String(text || '').split('\n')) { const m = l.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/); if (m) out.set(+m[1], { ppid: +m[2], command: m[3] }); }
  return out;
}
// { agent } when pid or anything above it is an agent; { agent: null } when the whole chain was read; { unknown } when it wasn't
function whoStarted(tree, pid) {
  const seen = new Set();
  for (let p = +pid; ;) {
    const x = tree.get(p); if (!x) return { unknown: true };
    const agent = agentOf(x.command); if (agent) return { agent, pid: p };
    if (x.ppid <= 1) return { agent: null };
    if (seen.has(p)) return { unknown: true }; seen.add(p); p = x.ppid;
  }
}
// the process at the other end of a connection to us: lsof -Fpn (macOS) or ss -Htnp (Linux), for the client's port
function peerFromLsof(text, clientPort, serverPort) {
  let pid = null;
  for (const l of String(text || '').split('\n')) {
    if (l[0] === 'p') pid = +l.slice(1);
    else if (l[0] === 'n' && new RegExp(`:${clientPort}->\\S*:${serverPort}$`).test(l)) return pid;
  }
  return null;
}
function peerFromSs(text, clientPort, serverPort) {
  for (const l of String(text || '').split('\n')) if (new RegExp(`:${clientPort}\\s+\\S*:${serverPort}\\s`).test(l + ' ')) { const m = l.match(/pid=(\d+)/); if (m) return +m[1]; }
  return null;
}
module.exports = { agentOf, agentInEnv, parseTree, whoStarted, peerFromLsof, peerFromSs };
