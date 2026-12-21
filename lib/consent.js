// Connecting AI agents during an install, the same way on macOS and Linux: look without touching, say exactly what
// would change, and change nothing without a yes. Agents already connected are only refreshed (you said yes to those).
'use strict';
const readline = require('readline');

// status: install-hooks.js status() → { connected, offer }
function plan(status, files) {
  const connected = [], offer = [];
  for (const [id, a] of Object.entries(status)) { if (a.guard || a.prompt || a.statusLine) connected.push(id); else if (a.present) offer.push({ id, name: a.name, file: files[id] }); }
  return { connected, offer };
}
const explain = (offer) => `Brynfort can check what your AI agents are about to do. It found:
${offer.map((o) => `  ${o.name}: ${o.file}`).join('\n')}
Connecting adds Brynfort's hooks to ${offer.length > 1 ? 'those files' : 'that file'} (and a status line for Claude Code, if you have none):
before a command or a file read or edit, the agent asks Brynfort, on this computer. Your other settings stay as they
are, a copy is saved next to each file as .bak, and "brynfort hooks all --remove" takes it out again.`;
const LATER = 'No agent was connected. To connect them later, run: npx brynfort hooks all';

// h: { status(), files, connect(id), say(text), ask(question) → Promise<string>, tty }
async function connectAgents(h) {
  const { connected, offer } = plan(h.status(), h.files), done = [];
  for (const id of connected) { h.say(h.connect(id).msg); done.push(id); }
  if (!offer.length) return { done, offered: [] };
  h.say(explain(offer));
  const yes = h.tty && /^\s*y(es)?\s*$/i.test(String(await h.ask('Connect them? Type y for yes. [y/N] ') || ''));
  if (!yes) h.say(LATER); else for (const o of offer) { h.say(h.connect(o.id).msg); done.push(o.id); }
  return { done, offered: offer.map((o) => o.id) };
}
const ask = (q) => new Promise((res) => { const r = readline.createInterface({ input: process.stdin, output: process.stdout }); let a = ''; r.question(q, (x) => { a = x; r.close(); }); r.on('close', () => res(a)); });
function fromInstaller(hooks, port) {
  return connectAgents({ status: hooks.status, files: hooks.files(), connect: (id) => hooks(false, port, id), say: console.log, ask, tty: !!(process.stdin.isTTY && process.stdout.isTTY) });
}
module.exports = { plan, explain, connectAgents, fromInstaller, LATER };
if (require.main === module) fromInstaller(require('../claude/install-hooks.js'), +process.argv[2] || undefined).catch((e) => { console.error(e.message); process.exit(1); });
