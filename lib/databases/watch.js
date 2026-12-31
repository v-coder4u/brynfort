// What is normal for a database here, what is worth a notification, and the likely cause of a problem in its log. Pure.
// Words: "likely" when two facts point the same way, nothing at all when they don't.
'use strict';
const DAY = 864e5, MIN = 60e3, EVERY = 5 * MIN;
const NEED = 200, NEED_DAYS = 3; // looks, and different days, before anything is called usual
const clean = (s) => (Array.isArray(s) ? s.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isSafeInteger(x[1]) && x[1] >= 0).map((x) => [x[0], x[1]]) : []);
// one look more: [when, connections]
const add = (s, t, conns, days) => (conns == null || !days ? clean(days ? s : []) : [...clean(s), [t, conns]]).filter((x) => x[0] > t - Math.min(14, days) * DAY && x[0] <= t).slice(-14 * 288);
// what it stays under 19 times out of 20. Null: not known yet. The last hour doesn't count, so a jump can't make itself normal at once
function usual(s, now) {
  const old = clean(s).filter((x) => x[0] < now - 60 * MIN); if (old.length < NEED || new Set(old.map((x) => Math.floor(x[0] / DAY))).size < NEED_DAYS) return null;
  const v = old.map((x) => x[1]).sort((a, b) => a - b); return v[Math.floor((v.length - 1) * 0.95)];
}
// whole days in which no look saw an app connected. Null: too few looks to say so, or one was connected
function unused(s, now) {
  const all = clean(s), i = all.findLastIndex((x) => x[1] > 0), l = all.slice(i + 1); if (!l.length || now - l.at(-1)[0] > 60 * MIN) return null;
  const n = Math.floor((now - l[0][0]) / DAY); return n >= NEED_DAYS && l.length >= Math.max(NEED, n * 100) && new Set(l.map((x) => Math.floor(x[0] / DAY))).size >= n ? n : null; // a computer that sleeps at night still has 100 looks a day
}
const idleSay = (view, days) => (view?.state === 'ok' && view.conns === 0 && days ? `Brynfort saw no app connected in the last ${days} days.${view.keys === 0 ? ' It also holds no keys, so you probably don\'t need it running.' : view.keys ? ` It still holds ${view.keys.toLocaleString('en-US')} key${view.keys === 1 ? '' : 's'}, so look before you stop it.` : ' Its data may still matter, so look before you stop it.'}` : '');
function unusual(view, s, now) {
  const u = view?.state === 'ok' && view.conns != null ? usual(s, now) : null; if (u == null) return { usual: null, say: '' };
  if (view.conns < u * 2 || view.conns < u + 10) return { usual: u, say: '' };
  const top = [...(view.users?.list || [])].sort((a, b) => b.conns - a.conns)[0];
  return { usual: u, say: `${view.conns} connections are open, and it is usually ${u} or fewer.${top && top.conns >= view.conns / 2 ? ` Most are from ${top.name}.` : ''}` };
}
// → [[key, sentence]]: only what someone would want to stop for
function events(kind, view) {
  if (!view) return []; const out = [];
  if (kind === 'redis' && view.saveFailed) out.push(view.lv === 'bad' ? ['redis:refuses', 'Redis refuses new data, because it couldn\'t save to disk.'] : ['redis:save', 'Redis couldn\'t save to disk. Its newest data is only in memory.']);
  if (kind === 'postgres' && view.state === 'full') out.push(['postgres:conns', 'Every Postgres connection is taken, so it turns new ones away.']);
  if (kind === 'postgres' && view.near) out.push(['postgres:conns', `Postgres is running out of connections: ${view.used} are in use.`]);
  if (view.odd && !view.near) out.push([`${kind}:odd`, `${kind === 'redis' ? 'Redis' : 'Postgres'}: ${view.odd}`]);
  return out;
}
// told: Map key → { t, gone }. A problem is told once; again only after it was away for two looks, and not within 6 hours
function news(told, now, seen, t) {
  const keys = new Set(seen.map((x) => x[0])), out = [];
  for (const [k, v] of told) if (now.has(k.split(':')[0])) v.gone = keys.has(k) ? 0 : v.gone + 1;
  for (const [k, say] of seen) { const v = told.get(k), open = told.get('redis:save'); if (v && (v.open || t - v.t < 6 * 60 * MIN)) { v.open = true; continue; } if (k === 'redis:refuses' && open) open.open = true; told.set(k, { t, gone: 0, open: true }); out.push(say); }
  for (const v of told.values()) if (v.gone >= 2) v.open = false;
  return out;
}

// ---------- the likely cause of a problem in the log ----------
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
// the time in a log line → ms. It has no zone of its own, or UTC: a file here is in this computer's time, a container's is UTC
function timeOf(t, utc = false) {
  const a = String(t).match(/^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(.*)$/), b = a ? null : String(t).match(/^(\d{1,2}) (\w{3}) (\d{4}) (\d\d):(\d\d):(\d\d)$/); if (!a && !b) return null;
  const m = b ? MONTHS.indexOf(b[2]) / 3 : +a[2] - 1; if (!Number.isInteger(m) || m < 0) return null;
  const v = a ? [+a[1], m, +a[3], +a[4], +a[5], +a[6]] : [+b[3], m, +b[1], +b[4], +b[5], +b[6]];
  return utc || /\b(UTC|GMT)\b/.test(a?.[7] || '') ? Date.UTC(...v) : new Date(...v).getTime();
}
const SAVE = /temp RDB file|Can't save in background|Background saving error|Write error|could not (write|extend|create|open) file|No space left/i;
const size = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`);
// x: a problem from the log. near(ms) → { disk: MB free, mem: % at most } of about that moment, or null. → a sentence or ''
function cause(x, near, utc) {
  if (SAVE.test(x.say)) {
    if (/No space left/i.test(x.say)) return 'Cause: the disk was full.';
    if (/No such file or directory/i.test(x.say)) return 'Cause: the folder it writes to wasn\'t there.';
    if (/Permission denied|Read-only file system|Operation not permitted/i.test(x.say)) return 'Cause: it wasn\'t allowed to write there.';
  }
  const memory = /Cannot allocate memory|out of memory/i.test(x.say); if (!memory && !SAVE.test(x.say)) return '';
  const t = timeOf(x.t, utc), p = t == null ? null : near(t); if (!p) return '';
  if (memory) return p.mem >= 90 ? `Likely cause: this computer's memory was ${Math.round(p.mem)}% full around then.` : '';
  return p.disk > 0 && p.disk < 1024 ? `Likely cause: only about ${size(p.disk)} of disk was free around then.` : p.disk >= 5120 ? `About ${size(p.disk)} of disk was free around then, so space was probably not the reason.` : '';
}
// "Background saving error" only says that the line just before it was serious: one problem, not two
function joinSaves(faults, utc) {
  const real = faults.filter((f) => SAVE.test(f.say) && !/^Background saving error$/.test(f.say));
  return faults.filter((f) => !/^Background saving error$/.test(f.say) || !real.some((r) => r.times >= f.times && Math.abs((timeOf(r.t, utc) ?? 0) - (timeOf(f.t, utc) ?? 1e15)) <= 5000));
}
module.exports = { EVERY, add, usual, unused, idleSay, unusual, events, news, timeOf, cause, joinSaves };
