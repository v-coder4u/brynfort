// How much each app downloaded and uploaded, per day. Pure: no I/O (test/net-usage.test.js).
// Two sources, kept apart: the network interfaces' own counters give the day's true total (every sample), and nettop
// gives bytes per process (every half minute). What nettop can't tie to an app (a program that came and went between two
// readings, a connection that closed, the packets' own overhead) is shown as such, never guessed or shared out.

const KEEP_DAYS = 35;
const MAX_APPS = 200; // per day
const GONE_MS = 3600e3; // how long a process without connections is remembered
const pad = (n) => String(n).padStart(2, '0');
// local date: "today" is the person's day, not UTC's
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// n days before t, at noon, so a day of 23 or 25 hours (clock changes) is never skipped or counted twice
const daysBack = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime(); };
const empty = () => ({ v: 1, from: 0, days: {} });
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

// one nettop reading → bytes per app since the last one. `st` ({ seen: Map, ready }) is kept between calls.
// The first reading is only a starting point: its counts are from before Brynfort was looking. A counter that went down
// (connections closed) or belongs to another program now (a reused pid) starts over. It can miss bytes, never invent them.
function tally(st, rows, nameFor, now) {
  if (!rows.length) return [];
  const by = new Map();
  for (const r of rows) {
    let p = st.seen.get(r.pid);
    if (p && p.name !== r.name) p = null;
    let down = 0, up = 0;
    if (p) {
      if (r.in >= p.in && r.out >= p.out) { down = r.in - p.in; up = r.out - p.out; }
      else if (p.t < st.last) { down = r.in; up = r.out; } // it had no connections last time, so these are all new
    } else if (st.ready) { down = r.in; up = r.out; }
    st.seen.set(r.pid, { name: r.name, in: r.in, out: r.out, t: now });
    if (down + up > 0) { const k = nameFor(r.pid, r.name), a = by.get(k) || { name: k, down: 0, up: 0 }; a.down += down; a.up += up; by.set(k, a); }
  }
  for (const [pid, p] of st.seen) if (now - p.t > GONE_MS) st.seen.delete(pid);
  st.ready = true; st.last = now;
  return [...by.values()];
}
const newTally = () => ({ seen: new Map(), ready: false, last: 0 });

function trim(store, now) {
  const keep = dayKey(daysBack(now, KEEP_DAYS));
  for (const k of Object.keys(store.days)) if (k < keep) delete store.days[k];
  return store;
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
    addApps(tmp, t, Object.entries(d.apps && typeof d.apps === 'object' ? d.apps : {}).filter(([, v]) => Array.isArray(v)).map(([name, v]) => ({ name, down: v[0], up: v[1] })));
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
  const days = keys.map((k) => { const s = sum(store, [k]); return { day: k, down: s.down, up: s.up, known: !!store.days[k] }; });
  return { from: store.from || now, today: sum(store, [keys[6]]), yesterday: sum(store, [keys[5]]), week: sum(store, keys), days };
}

module.exports = { empty, addTotal, addApps, tally, newTally, trim, clean, sum, view, dayKey, KEEP_DAYS, MAX_APPS };
