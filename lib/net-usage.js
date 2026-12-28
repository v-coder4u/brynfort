// How much each app downloaded and uploaded, per day. Pure: no I/O (test/net-usage.test.js).
// Two sources, kept apart: the network interfaces' own counters give the day's true total (every sample), and nettop
// gives bytes per process while it watches. What nettop can't tie to an app (a program that came and went between two
// readings, the packets' own overhead) is shown as such, never guessed or shared out.

const KEEP_DAYS = 35;
const MAX_APPS = 200; // per day
const pad = (n) => String(n).padStart(2, '0');
// local date: "today" is the person's day, not UTC's
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// n days before t, at noon, so a day of 23 or 25 hours (clock changes) is never skipped or counted twice
const daysBack = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime(); };
const empty = () => ({ v: 2, from: 0, days: {} });
const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
const nameOf = (s) => String(s || 'Unknown').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 60) || 'Unknown';
function dayOf(store, t) {
  if (!store.from) store.from = t;
  return (store.days[dayKey(t)] ||= { down: 0, up: 0, apps: {} });
}

// bytes the interfaces moved since the last sample
function addTotal(store, t, down, up) { const d = dayOf(store, t); d.down += num(down); d.up += num(up); }
// [{ name, down, up }] bytes since the last reading
function addApps(store, t, list) {
  const d = dayOf(store, t);
  for (const x of list) {
    if (!(num(x.down) + num(x.up) > 0)) continue;
    const k = nameOf(x.name);
    if (!Object.hasOwn(d.apps, k)) { if (Object.keys(d.apps).length >= MAX_APPS) continue; Object.defineProperty(d.apps, k, { value: [0, 0], enumerable: true, configurable: true, writable: true }); }
    d.apps[k][0] += num(x.down); d.apps[k][1] += num(x.up);
  }
}

// the readings of one nettop that kept watching, oldest first → bytes per app during the watch.
// The first is only a starting point: its counts are from before. Whatever shows up later is new, closed connections
// included, because nettop was there when they opened. A counter that went down adds nothing: it can miss bytes, never
// invent them.
function watched(samples, nameFor) {
  const seen = new Map(), by = new Map();
  samples.forEach((rows, i) => {
    for (const r of rows) {
      let p = seen.get(r.pid); if (p && p.name !== r.name) p = null; // the pid belongs to another program now
      seen.set(r.pid, r);
      if (!i) continue;
      const down = Math.max(0, r.in - (p ? p.in : 0)), up = Math.max(0, r.out - (p ? p.out : 0));
      if (!(down + up > 0)) continue;
      const k = nameFor(r.pid, r.name), a = by.get(k) || { name: k, down: 0, up: 0 };
      a.down += down; a.up += up; by.set(k, a);
    }
  });
  return [...by.values()];
}

function trim(store, now) {
  const keep = dayKey(daysBack(now, KEEP_DAYS));
  for (const k of Object.keys(store.days)) if (k < keep) delete store.days[k];
  return store;
}
// Version 1 could count an interface's whole lifetime again (see moved() in lib/network.js). The apps were measured apart
// and are right, so a day whose total is far beyond them becomes what the apps used, marked as such. A normal day is ~7% over.
const GB = 1e9;
function repair(day) {
  let down = 0, up = 0; for (const [x, y] of Object.values(day.apps)) { down += x; up += y; }
  const named = down + up, total = day.down + day.up;
  if (named > 0 && total > 5 * named && total - named > 20 * GB) Object.assign(day, { down, up, est: true });
}
// a saved file, checked field by field: a bad one starts over instead of breaking the sampler
function clean(raw) {
  const out = empty();
  if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return out;
  out.from = num(raw.from);
  for (const [k, d] of Object.entries(raw.days)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(k) || !d || typeof d !== 'object') continue;
    const t = new Date(`${k}T12:00:00`).getTime(); if (!Number.isFinite(t)) continue;
    const day = (out.days[k] = { down: num(d.down), up: num(d.up), apps: {} });
    const tmp = { from: 1, days: { [k]: day } };
    if (d.est === true) day.est = true;
    addApps(tmp, t, Object.entries(d.apps && typeof d.apps === 'object' ? d.apps : {}).filter(([, v]) => Array.isArray(v)).map(([name, v]) => ({ name, down: v[0], up: v[1] })));
    if (!(raw.v >= 2)) repair(day);
  }
  return out;
}

// some days added up: the total, each app (biggest first), and what no app could be named for
function sum(store, keys) {
  let down = 0, up = 0; const by = new Map();
  for (const k of keys) {
    const d = store.days[k]; if (!d) continue;
    let ad = 0, au = 0;
    for (const [name, [x, y]] of Object.entries(d.apps)) { const a = by.get(name) || { name, down: 0, up: 0 }; a.down += x; a.up += y; by.set(name, a); ad += x; au += y; }
    down += Math.max(d.down, ad); up += Math.max(d.up, au); // the two are read at slightly different moments
  }
  const apps = [...by.values()].sort((a, b) => b.down + b.up - (a.down + a.up));
  const named = apps.reduce((s, a) => [s[0] + a.down, s[1] + a.up], [0, 0]);
  return { down, up, apps: apps.slice(0, 40), more: Math.max(0, apps.length - 40), other: { down: Math.max(0, down - named[0]), up: Math.max(0, up - named[1]) } };
}
// what the page shows: today, yesterday, the last 7 days (today included), and a bar per day
function view(store, now) {
  const keys = Array.from({ length: 7 }, (_, i) => dayKey(daysBack(now, 6 - i)));
  const days = keys.map((k) => { const s = sum(store, [k]); return { day: k, down: s.down, up: s.up, known: !!store.days[k], est: !!store.days[k]?.est }; });
  return { from: store.from || now, today: sum(store, [keys[6]]), yesterday: sum(store, [keys[5]]), week: sum(store, keys), days };
}

// today in one line, for the Overview: the total and the app that used the most
function brief(store, now) {
  const t = sum(store, [dayKey(now)]), a = t.apps[0];
  return { down: t.down, up: t.up, top: a ? { name: a.name, bytes: a.down + a.up } : null };
}

module.exports = { brief, empty, addTotal, addApps, watched, trim, clean, sum, view, dayKey, KEEP_DAYS, MAX_APPS };
