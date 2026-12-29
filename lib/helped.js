// "What Brynfort did for you": what it really did, added up. Pure: no I/O (test/helped.test.js); saved in data/helped.json.
// Only things that happened are counted, never estimates:
//   disk      bytes of caches, packages and files deleted, and of a Trash that was emptied (moving to the Trash frees nothing)
//   mem       bytes held by programs stopped from Brynfort, counted once they have really ended (a restart isn't counted)
//   restarts  servers restarted by Brynfort because they kept growing past their limit
//   held      heavy commands held back, or asked about, because memory was short
//   security  risky commands stopped or asked about; an agent trying the same one again within 10 minutes counts once
const DAY = 24 * 3600e3, KEEP_DAYS = 42, RECENT = 40, AGAIN = 10 * 60000;
const FIELDS = ['disk', 'clears', 'mem', 'stops', 'restarts', 'held', 'security'];
const COUNT = { disk: 'clears', mem: 'stops' }; // kinds measured in bytes, and what counts how often
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysBack = (t, n) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime(); }; // noon: safe across clock changes
const blank = () => Object.fromEntries(FIELDS.map((f) => [f, 0]));
const empty = (now = 0) => ({ v: 1, since: now, total: blank(), days: {}, recent: [] });
const num = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
const text = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120);

// one thing done: kind, what it was in a few words, and its bytes when the kind has them. False when nothing was counted.
function add(store, t, kind, what, bytes) {
  if (!FIELDS.includes(kind) || Object.values(COUNT).includes(kind)) return false;
  const n = COUNT[kind] ? num(bytes) : 1; if (!n) return false;
  what = text(what);
  if ((kind === 'held' || kind === 'security') && store.recent.some((r) => r.kind === kind && r.what === what && t - r.t < AGAIN)) return false;
  if (!store.since) store.since = t;
  const day = (store.days[dayKey(t)] ||= blank());
  for (const s of [store.total, day]) { s[kind] += n; if (COUNT[kind]) s[COUNT[kind]]++; }
  store.recent.unshift({ t, kind, what, ...(COUNT[kind] ? { bytes: n } : {}) }); store.recent.length = Math.min(store.recent.length, RECENT);
  const keep = dayKey(daysBack(t, KEEP_DAYS)); for (const k of Object.keys(store.days)) if (k < keep) delete store.days[k];
  return true;
}
// a saved file, checked field by field
function clean(raw) {
  const out = empty(); if (!raw || typeof raw !== 'object') return out;
  const nums = (o) => Object.fromEntries(FIELDS.map((f) => [f, num(o?.[f])]));
  out.since = num(raw.since); out.total = nums(raw.total);
  for (const [k, d] of Object.entries(raw.days && typeof raw.days === 'object' ? raw.days : {})) if (/^\d{4}-\d\d-\d\d$/.test(k)) out.days[k] = nums(d);
  for (const r of Array.isArray(raw.recent) ? raw.recent.slice(0, RECENT) : []) if (r && num(r.t) && FIELDS.includes(r.kind)) out.recent.push({ t: r.t, kind: r.kind, what: text(r.what), ...(num(r.bytes) ? { bytes: r.bytes } : {}) });
  return out;
}
// what the page shows: everything since it began, the last 7 days, and the latest things
function view(store, now) {
  const week = blank();
  for (let i = 0; i < 7; i++) { const d = store.days[dayKey(daysBack(now, i))]; if (d) for (const f of FIELDS) week[f] += d[f]; }
  return { since: store.since || now, total: { ...store.total }, week, recent: store.recent.slice(0, 20) };
}
module.exports = { empty, add, clean, view, dayKey, FIELDS, RECENT, DAY };
