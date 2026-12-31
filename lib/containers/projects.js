// Which project a container belongs to, who waits for whom, and what a command would take away. Pure.
// Compose writes the project, the service and what it needs on each container; nothing is read from Compose files.
'use strict';
const { fmt, plural } = require('../stacks/common.js');
const DOC = require('./doctor.js');
const HOUR = 36e5, live = (c) => c.state === 'running' || c.state === 'paused', short = (c) => c.service || c.name;

// "db:service_healthy:false,cache:service_started:true" → [{ on, how }]
const needsOf = (s) => String(s || '').split(',').map((x) => x.trim().split(':')).filter((x) => /^[\w.-]{1,80}$/.test(x[0])).map(([on, how]) => ({ on, how: how || 'service_started' }));
const isFine = (c, how) => (how === 'service_healthy' ? live(c) && c.health === 'healthy' : how === 'service_completed_successfully' ? c.state === 'exited' && c.code === 0 : live(c));

// The service at the bottom that others wait for. A circle, a service that isn't there, or anything unclear: null
function holdUp(list) {
  const of = (s) => { const l = list.filter((c) => c.service === s && !c.oneoff); return l.length === 1 ? l[0] : null; };
  for (const a of list) {
    if (a.state !== 'created' || a.oneoff) continue; // one that ended had its turn: it isn't waiting
    let at = a, how = ''; const been = new Set([a.id]);
    for (;;) { const next = needsOf(at.needs).map((n) => ({ c: of(n.on), how: n.how })).find((n) => n.c && !isFine(n.c, n.how)); if (!next) break; if (been.has(next.c.id)) return null; been.add(next.c.id); at = next.c; how = next.how; }
    if (at === a) continue;
    const why = at.health === 'unhealthy' ? 'whose health check fails' : live(at) && how === 'service_healthy' && at.health === 'starting' ? 'whose health check hasn\'t finished' : live(at) && how === 'service_healthy' ? 'which has no health check that passed' : how === 'service_completed_successfully' && live(at) ? 'which hasn\'t finished' : 'which isn\'t running';
    return { who: short(a), on: short(at), say: `${short(a)} likely waits for ${short(at)}, ${why}.` };
  }
  return null;
}

// → [{ key, name, dir, list, run, say }], the ones with trouble first. key '' = not from Compose. Two folders can use one name: the folder counts too
function group(list, stats, bad = new Set()) {
  const by = new Map(); for (const c of list) { const key = c.project ? `${c.project}\0${c.dir}` : ''; if (!by.has(key)) by.set(key, []); by.get(key).push(c); }
  const names = [...by.values()].filter((l) => l[0].project).map((l) => l[0].project);
  const out = [...by].map(([key, l]) => {
    const own = l.filter((c) => !c.oneoff), run = own.filter(live), mems = run.map((c) => stats?.get(c.id)?.mem ?? null), mem = mems.length && mems.every((m) => m != null) ? mems.reduce((a, m) => a + m, 0) : null, wait = key ? holdUp(l) : null, { project, dir } = l[0];
    return { key, name: !key ? 'Not from Compose' : names.filter((n) => n === project).length > 1 && dir ? `${project} (${dir.split('/').slice(-2).join('/')})` : project, dir, list: l, run, mem: mem ?? 0, trouble: l.some((c) => bad.has(c.id)) || !!wait, wait,
      say: [`${run.length} of ${own.length} running`, ...(!run.length ? [] : [mem == null ? 'memory unknown' : fmt(mem)]), ...(wait ? [wait.say.replace(/\.$/, '')] : [])].join(' · ') };
  });
  return out.sort((a, b) => !a.key - !b.key || b.trouble - a.trouble || b.mem - a.mem);
}

// A container that can't have its port because a program on this computer has it now. held: port → { name } or null (nobody, Docker itself, or unknown)
function clashes(list, held, now) {
  return list.filter((c) => c.state === 'created' || (c.state === 'exited' && c.end && now - c.end < 24 * HOUR)).flatMap((c) => c.wants.map((w) => [c, w.port, held(w.port)])).filter(([, , h]) => h)
    .map(([c, port, h]) => ({ id: c.id, text: `${c.name} wants port ${port}, which ${h.name} on this computer has now.`, sub: `It can't start on that port while ${h.name} uses it.` }));
}
// databases other devices can ask. open(port): true only when this computer really listens for others there
const exposed = (list, open) => list.filter((c) => c.state === 'running' && DOC.isDatabase(c)).flatMap((c) => c.ports.filter((p) => open(p.port, p)).slice(0, 1)
  .map((p) => ({ id: c.id, text: `${c.name} takes connections from other devices, on port ${p.port}.`, sub: `Unless a firewall stops them. For this computer only, write its port as "127.0.0.1:${p.port}:${p.inside}" in Compose.` })));

// what a container may do outside itself: facts, no alarm. kind, Traefik and Portainer need these
function rights(c, home = '') {
  const from = (re) => c.mounts.some((m) => m.type === 'bind' && re.test(m.from)), out = [];
  if (from(/(^|\/)(docker|podman)\.sock$/)) out.push('It can control Docker: it has Docker\'s socket.');
  if (c.privileged) out.push(`It has full rights over ${/kindest\/node|k3s/.test(c.image) ? 'Docker\'s machine, which this program needs' : 'the machine Docker runs on'}.`);
  if (from(/^\/$/)) out.push('It can reach every file of the machine Docker runs on.'); else if (home && c.mounts.some((m) => m.type === 'bind' && m.from.replace(/^\/host_mnt/, '').replace(/\/+$/, '') === home)) out.push('It can reach your whole home folder.');
  return out;
}

// the container behind a database's port, for its row on the page: running, or the one that had it and ended
function behind(list, port, kind, now) {
  const on = list.filter((c) => c.state === 'running' && c.ports.some((p) => p.port === port)); if (on.length === 1) return { name: on[0].name, say: `It runs in the container ${on[0].name}. ${DOC.stateOf(on[0], now)[2]}` }; if (on.length) return null;
  const re = kind === 'redis' ? /redis|valkey/i : /postg|timescale|pgvector/i, off = list.filter((c) => c.state !== 'running' && re.test(c.image) && c.wants.some((p) => p.port === port)).sort((a, b) => (b.end || 0) - (a.end || 0))[0];
  return off ? { name: off.name, off: true, say: `The container ${off.name} uses this port when it runs. ${DOC.stateOf(off, now)[2]}` } : null;
}

// What a command that deletes would take, for the person who is asked. box: { what: 'project' | 'volumes' | 'containers', names, project, cwd } from lib/security/work.js
const noName = (m) => m.type === 'volume' && /^[0-9a-f]{64}$/.test(m.name), told = (c) => `${c.name}${c.image ? ` (${c.image.split('@')[0].split('/').pop()})` : ''}`;
const list3 = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`);
function lossOf(box, list) {
  if (!box || !list) return '';
  if (box.what === 'project') {
    const l = list.filter((c) => c.project && (box.project ? c.project === box.project : box.cwd && c.dir === box.cwd)); if (!l.length) return '';
    const vols = new Set(l.flatMap((c) => c.mounts.filter((m) => m.type === 'volume' && m.name).map((m) => m.name))), dbs = l.filter((c) => DOC.isDatabase(c) && c.mounts.some((m) => m.type === 'volume')); if (!vols.size) return `No container of ${l[0].project} uses a volume now.`;
    return `The containers of ${l[0].project} use ${plural(vols.size, 'volume')}${dbs.length ? `, with the data of ${list3(dbs.map(told))}` : ''}.`;
  }
  if (box.what === 'volumes') return (box.names || []).slice(0, 3).map((v) => [v, list.filter((c) => c.mounts.some((m) => m.type === 'volume' && m.name === v))]).filter(([, l]) => l.length).map(([v, l]) => `The volume ${v} is used by ${list3(l.map(told))}.`).join(' ');
  if (box.what === 'containers') return (box.names || []).slice(0, 3).map((n) => list.find((c) => c.name === n || (n.length >= 6 && c.id.startsWith(n)))).filter(Boolean).map((c) => { const k = c.mounts.filter(noName).length; return k ? `${told(c)} has ${plural(k, 'volume')} without a name.` : `${told(c)} has no volume without a name.`; }).join(' ');
  return '';
}
module.exports = { needsOf, holdUp, group, clashes, exposed, rights, behind, lossOf };
