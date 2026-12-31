// Which programs on this computer are connected to a database right now, by project. Pure.
// It comes from the list of open connections, so it needs no login. It says who is connected, never who "owns" a
// database: a stopped app isn't in the list and may still need its data.
'use strict';
const { scopeOf } = require('../network.js');
const { plain } = require('../identity.js');
const MOST = 6;
const joined = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
// conns: [{ pid, local, remote }] · server: the pids on the database's side · who(pid) → { name, project, program } or null
// total: how many connections the database itself counted, or null
function users(conns, { port, server = [], who, total = null }) {
  const by = new Map(), skip = new Set(server); let tied = 0;
  for (const c of conns) {
    if (skip.has(c.pid) || c.remote[1] !== +port || scopeOf(c.remote[0]) !== 'local') continue;
    const w = who(c.pid); if (!w) continue;
    const key = `${w.project ? 'p' : 'a'}:${w.project || w.name}`, u = by.get(key) || { name: plain(w.name, 60), project: !!w.project, conns: 0, programs: new Set() };
    u.conns++; tied++; if (w.program && w.program !== w.name) u.programs.add(plain(w.program, 40)); by.set(key, u);
  }
  const all = [...by.values()].sort((a, b) => b.project - a.project || b.conns - a.conns || a.name.localeCompare(b.name)).map((u) => ({ ...u, programs: [...u.programs].slice(0, 3) }));
  // two folders can share a name: said once in a sentence, but both are in the list
  const names = [...new Set(all.filter((u) => u.project).map((u) => u.name))];
  return { list: all.slice(0, MOST), more: Math.max(0, all.length - MOST), others: total == null ? null : Math.max(0, total - tied), projects: names.length,
    say: !names.length ? '' : `Used by ${names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : joined(names)}.`, both: names.length > 1 ? joined(names.slice(0, 4)) + (names.length > 4 ? ' and others' : '') : '' };
}
module.exports = { users };
