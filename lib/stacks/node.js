// JavaScript & Node on the Stacks page: dev servers, the editor's helpers, tests, build tools, and what was left behind.
// Pure: judges what Brynfort already read. What each process is comes from lib/node/kinds.js.
'use strict';
const { fmt, plural, worst, MB, GB } = require('./common.js');
const K = require('../node/kinds.js');
const sum = (l) => l.reduce((a, p) => a + (p.rss || 0), 0), name1 = (s) => String(s.name || s.id || 'A server');
const tally = (l) => { const m = new Map(); for (const x of l) { const g = m.get(x.k.name) || m.set(x.k.name, []).get(x.k.name); g.push(x.p); } return [...m].sort((a, b) => sum(b[1]) - sum(a[1])); };

// servers: saved and found ones; procs: ps rows, or null when they couldn't be read
// more: { held: port → [{ pid, host }], total: this computer's memory, self: Brynfort's own pid, versions: items of lib/node/versions.js }
function look(servers, procs, { held, self } = {}) {
  const list = (procs || []).filter((p) => p.mine && p.pid !== self), byPid = new Map(list.map((p) => [p.pid, p])), js = (servers || []).filter((s) => s.running && K.isServer(s, byPid));
  const dark = js.filter((s) => s.unsure), run = js.filter((s) => !s.unsure).sort((a, b) => b.rss - a.rss), own = new Set(run.flatMap((s) => s.pids || [])), taken = new Set((servers || []).flatMap((s) => (s.running || s.starting ? s.pids || [] : [])));
  const rest = list.filter((p) => !taken.has(p.pid)).map((p) => ({ p, k: K.kindOf(p) })).filter((x) => x.k), of = (u) => rest.filter((x) => x.k.use === u);
  // each process once; a server whose processes aren't in this list keeps its own number
  const known = (s) => (s.pids || []).some((pid) => byPid.has(pid)), serverRss = sum([...own].map((pid) => byPid.get(pid)).filter(Boolean)) + sum(run.filter((s) => !known(s)));
  return { run, dark, byPid, serverRss, editor: of('editor'), test: of('test'), build: of('build'), other: of('other'), debug: K.openDebug(list, held) };
}
const heap = (mb) => fmt(mb * MB);
function limitSay(s, byPid) {
  const seen = Math.max(0, ...(s.pids || []).map((pid) => K.heapMb(byPid.get(pid)?.command) || 0));
  if (s.kind === 'node' && s.capMb && s.managed) return `Brynfort starts it with a heap limit of ${heap(s.capMb)} for each Node process. The heap is where JavaScript keeps its objects, so this is not a limit on all its memory.`;
  if (s.kind === 'node' && s.capMb) return `It was started outside Brynfort, so its heap limit of ${heap(s.capMb)} doesn't count now.${seen ? ` Its own command sets ${heap(seen)}.` : ''}`;
  if (seen) return `Its command sets a heap limit of ${heap(seen)}. Memory outside the JavaScript heap comes on top.`;
  return s.kind === 'node' ? 'No heap limit seen in its command, so Node picks one. Save it on Servers to choose one yourself.' : '';
}
// its parent is process 1: the program that started it has ended, or it was sent to the background
const ALONE = 'No terminal or app holds it any more: that one was closed, or it runs in the background.';
const alone = (s, byPid) => { if (s.managed) return false; const pids = new Set(s.pids || []), tops = [...pids].map((pid) => byPid.get(pid)).filter((p) => p && !pids.has(p.ppid)); return tops.length > 0 && tops.every((p) => p.ppid === 1); };

function nodeCard(servers, procs, installed, more = {}) {
  const v = look(servers, procs, more), { run, dark, byPid, editor, test, build, other } = v, items = [], lone = [...test, ...build, ...editor].filter((x) => x.p.ppid === 1 && !x.k.stays && !x.k.part), left = new Set(lone.map((x) => x.p.pid));
  const edRss = sum(editor.map((x) => x.p)), toolRss = sum([...test, ...build].map((x) => x.p)), otherRss = sum(other.map((x) => x.p)), use = v.serverRss + edRss + toolRss + otherRss, any = run.length + editor.length + test.length + build.length + other.length > 0;
  for (const d of v.debug.slice(0, 3)) { const s = run.find((x) => (x.pids || []).includes(d.pid)), who = s ? name1(s) : `A JavaScript program (process ${d.pid})`; items.push({ lv: 'warn', text: `${who} lets other devices reach its debug port ${d.port}.`, sub: `${d.asked ? '' : `${d.port} is the port Node's debugger takes by default. `}Whoever reaches a debug port can run any code as you. Start it with --inspect=127.0.0.1:${d.port} instead. A firewall may still block it.` }); }
  for (const s of run.slice(0, 4)) items.push({ text: `${name1(s)}: ${fmt(s.rss)}`, sub: [limitSay(s, byPid), alone(s, byPid) ? `${ALONE} If you don't need it, stop it on Servers.` : ''].filter(Boolean).join(' '), mb: s.rss });
  if (run.length > 4) items.push({ text: `${run.length - 4} more`, sub: 'All of them are on the Servers page.' });
  for (const s of dark.slice(0, 3)) items.push({ text: `The port of ${name1(s)} is in use.`, sub: 'Brynfort can\'t tell by which program, so its memory isn\'t counted here.' });
  const attached = editor.filter((x) => !left.has(x.p.pid)), windows = new Set(attached.filter((x) => !x.k.part && x.p.ppid > 1).map((x) => x.p.ppid)).size;
  if (edRss >= 800 * MB) items.push({ text: `TypeScript and ESLint in your editor: ${fmt(edRss)}`, lv: edRss > (more.total ? more.total / 4 : 3 * GB) ? 'warn' : '', mb: edRss,
    sub: `${plural(editor.length, 'process', 'processes')}${windows ? `, for ${plural(windows, 'editor window')}` : ''}. Close windows you don't need. In VS Code, "TypeScript: Restart TS Server" starts it fresh, and js/ts.tsserver.maxMemory (typescript.tsserver.maxTsServerMemory in older versions) limits its heap.` });
  for (const [n, l] of tally(test)) items.push({ text: `${n}: ${fmt(sum(l))}`, sub: `${plural(l.length, 'process', 'processes')}. Fewer test workers take less memory: see Smart settings.`, mb: sum(l) });
  if (build.length) items.push({ text: `Build and watch tools: ${fmt(sum(build.map((x) => x.p)))}`, sub: `${tally(build).map(([n, l]) => `${n}${l.length > 1 ? ` (${l.length})` : ''}`).join(', ')}.`, mb: sum(build.map((x) => x.p)) });
  for (const { p, k } of lone.sort((a, b) => b.p.rss - a.p.rss).slice(0, 4)) items.push({ text: `${k.name}, left running: ${fmt(p.rss)}`, sub: `Process ${p.pid}. ${ALONE}`, mb: p.rss, fix: { id: `kill:${p.pid}`, label: 'Stop', confirm: `Stop ${k.name} (process ${p.pid})? If you started it in the background on purpose, it is still working for you.` } });
  items.push(...(more.versions || []));
  if (other.length) items.push({ text: `Other JavaScript programs: ${fmt(otherRss)}`, sub: `${plural(other.length, 'process', 'processes')}, such as npm itself, scripts and small tools. They are under Apps & processes.`, mb: otherRss });
  const dead = !procs, warn = items.find((i) => i.lv === 'warn');
  return { id: 'node', name: 'JavaScript & Node', on: any ? true : dead || dark.length ? null : false, use: any ? use : dead || dark.length ? null : 0, found: !!installed || any || dark.length > 0, lv: worst(items), link: run.length ? { page: 'servers', label: 'Dev servers' } : undefined,
    say: warn ? warn.text : run.length ? `${plural(run.length, 'JavaScript server')} running, ${fmt(v.serverRss)} in all.` : dead ? 'Brynfort couldn\'t read which programs are running.' : dark.length ? `The port of ${name1(dark[0])} is in use, but Brynfort can't tell by which program.` : test.length ? 'Tests are running, no dev server.' : any ? 'No dev server, but other JavaScript programs run.' : 'No JavaScript dev server was found running.',
    ro: any ? [[run.length, 'servers'], [fmt(use), 'they use'], [fmt(edRss), 'editor helpers']] : [],
    ...(any ? { tiles: [['Dev servers', String(run.length), run.length ? fmt(v.serverRss) : 'none running'], ['Editor helpers', editor.length ? fmt(edRss) : 'None', editor.length ? 'TypeScript and ESLint' : 'running now'], ['Tests and tools', test.length + build.length ? fmt(toolRss) : 'None', test.length + build.length ? plural(test.length + build.length, 'process', 'processes') : 'running now'], ['All together', fmt(use), 'without AI agents']] } : {}),
    items };
}
// what the smart settings may know (lib/guide/node.js). null: couldn't be told
function guideFacts(servers, procs, more = {}) {
  const { run, editor, debug } = look(servers, procs, more), held = more.held || {}, at = run.map((s) => [name1(s), (s.ports || [s.port]).flatMap((p) => (held[p] || []).filter((h) => (s.pids || []).includes(h.pid)))]);
  const sure = run.length > 0 && at.every(([, h]) => h.length > 0);
  return { limits: run.filter((s) => s.kind === 'node' && s.capMb).map((s) => ({ name: name1(s), mb: s.capMb })), tsMb: editor.map((x) => K.heapMb(x.p.command)).filter(Boolean),
    open: sure ? at.filter(([, h]) => h.some((x) => !K.local(x.host))).map(([n]) => n) : null, debugOpen: debug.length || sure ? debug.map((d) => `port ${d.port}`) : null };
}
module.exports = { nodeCard, look, guideFacts };
