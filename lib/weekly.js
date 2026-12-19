// The weekly report: how the last 7 days went, next to the 7 before. Pure: no I/O (test/weekly.test.js).
// The 24 h history is too short for a week, so the sampler keeps a small per-day log in data/days.json:
// minutes at each memory level, the lowest free %, tight minutes per hour of the day, the agents' shell
// commands, what the guard held back or asked about, alerts and the fixes used from them. Crashes come from
// data/events.jsonl and the heaviest commands from data/command-costs.json, which already keep their own times.

const KEEP_DAYS = 42;
const DAY = 24 * 3600e3;
const pad = (n) => String(n).padStart(2, '0');
// local date: a week is the person's week, not UTC's
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const empty = () => ({ v: 1, days: {}, lastNotice: 0 });
const blankDay = () => ({ ok: 0, warn: 0, bad: 0, minFree: null, tightByHour: Array(24).fill(0), commands: 0, held: 0, asked: 0, security: 0, heldCmds: {}, alerts: 0, fixes: 0 });
const dayOf = (store, t) => (store.days[dayKey(t)] ||= blankDay());

// one sample: secs at memory level lv ('ok' | 'warn' | 'bad'), freePct the available %
function tick(store, t, lv, freePct, secs = 5) {
  const d = dayOf(store, t);
  if (!(lv in d) || lv === 'heldCmds') return;
  d[lv] += secs / 60;
  if (freePct >= 0 && (d.minFree == null || freePct < d.minFree)) d.minFree = freePct;
  if (lv !== 'ok') d.tightByHour[new Date(t).getHours()] += secs / 60;
}
// counters: 'commands' | 'alerts' | 'fixes' | 'security'; held/asked go through held()
function count(store, t, what) { const d = dayOf(store, t); if (Number.isFinite(d[what])) d[what]++; }
function held(store, t, key, asked) {
  const d = dayOf(store, t);
  if (asked) d.asked++; else d.held++;
  if (key) { const k = String(key).slice(0, 60); d.heldCmds[k] = (d.heldCmds[k] || 0) + 1; }
}

function trim(store, now) {
  const keep = dayKey(now - KEEP_DAYS * DAY);
  for (const k of Object.keys(store.days)) if (k < keep) delete store.days[k];
  return store;
}
// a saved file, checked field by field: a bad one starts over instead of breaking the sampler
function clean(raw) {
  const out = empty();
  if (!raw || typeof raw.days !== 'object' || !raw.days) return out;
  const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
  for (const [k, d] of Object.entries(raw.days)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(k) || !d || typeof d !== 'object') continue;
    const b = blankDay();
    for (const f of ['ok', 'warn', 'bad', 'commands', 'held', 'asked', 'security', 'alerts', 'fixes']) b[f] = num(d[f]);
    b.minFree = Number.isFinite(d.minFree) ? d.minFree : null;
    if (Array.isArray(d.tightByHour) && d.tightByHour.length === 24) b.tightByHour = d.tightByHour.map(num);
    if (d.heldCmds && typeof d.heldCmds === 'object') for (const [c, n] of Object.entries(d.heldCmds)) if (num(n)) b.heldCmds[String(c).slice(0, 60)] = num(n);
    out.days[k] = b;
  }
  out.lastNotice = Number.isFinite(raw.lastNotice) ? raw.lastNotice : 0;
  return out;
}

// the 7 days ending today (from = 6 days before today's start), as one summary
function sumDays(store, fromT, toT) {
  const s = { days: 0, ok: 0, warn: 0, bad: 0, minFree: null, tightByHour: Array(24).fill(0), commands: 0, held: 0, asked: 0, security: 0, alerts: 0, fixes: 0, heldCmds: {}, worst: null };
  for (let t = fromT; t <= toT; t += DAY) {
    const k = dayKey(t), d = store.days[k];
    if (!d) continue;
    s.days++;
    for (const f of ['ok', 'warn', 'bad', 'commands', 'held', 'asked', 'security', 'alerts', 'fixes']) s[f] += d[f];
    if (d.minFree != null && (s.minFree == null || d.minFree < s.minFree)) s.minFree = d.minFree;
    d.tightByHour.forEach((m, h) => (s.tightByHour[h] += m));
    for (const [c, n] of Object.entries(d.heldCmds)) s.heldCmds[c] = (s.heldCmds[c] || 0) + n;
    const tight = d.warn + d.bad;
    if (tight >= 1 && (!s.worst || tight > s.worst.tight)) s.worst = { day: k, tight: Math.round(tight), minFree: d.minFree };
  }
  return s;
}

const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const mins = (m) => (m < 1 ? 'no time' : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1).replace(/\.0$/, '')} h`);
const weekday = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' }); };
// the hours most often tight, as a readable span ("15:00–17:00"), or null
function busyHours(byHour) {
  const total = byHour.reduce((a, b) => a + b, 0);
  if (total < 5) return null;
  let best = 0, at = 0;
  for (let h = 0; h < 24; h++) { const w = byHour[h] + (byHour[(h + 1) % 24] || 0); if (w > best) { best = w; at = h; } }
  return best / total >= 0.4 ? `${pad(at)}:00–${pad((at + 2) % 24)}:00` : null;
}

// The report. costs: COSTS store ({cmds:{id:{key,project,runs:[{t,mb,s}]}}}), events: crash list ({t, likely, title}).
function report(store, now, { costs, events } = {}) {
  const today = startOfDay(now), from = today - 6 * DAY, prevFrom = from - 7 * DAY;
  const w = sumDays(store, from, today), p = sumDays(store, prevFrom, from - DAY);
  const inWeek = (t) => t >= from && t <= now, inPrev = (t) => t >= prevFrom && t < from;
  const crashes = (events || []).filter((e) => e.likely && inWeek(e.t));
  const prevCrashes = (events || []).filter((e) => e.likely && inPrev(e.t)).length;
  // the heaviest commands agents ran this week, by their peak this week
  const heavy = Object.values(costs?.cmds || {}).map((c) => {
    const runs = (c.runs || []).filter((r) => inWeek(r.t));
    return runs.length ? { key: c.key, project: c.project, runs: runs.length, mb: Math.max(...runs.map((r) => r.mb)) } : null;
  }).filter(Boolean).sort((a, b) => b.mb - a.mb).slice(0, 5);
  const heldTop = Object.entries(w.heldCmds).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([cmd, n]) => ({ cmd, n }));
  const tight = w.warn + w.bad, prevTight = p.warn + p.bad;
  const hours = busyHours(w.tightByHour);

  // one sentence, no numbers that change by the minute
  let say;
  if (!w.days) say = 'No week to report yet: Brynfort starts counting from today.';
  else if (tight < 1 && !crashes.length) say = w.days < 7 ? 'Calm so far: memory hasn\'t got tight.' : 'A calm week: memory never got tight.';
  else if (crashes.length) say = `A rough week: ${crashes.length} crash${crashes.length > 1 ? 'es' : ''} from running out of memory.`;
  else if (prevTight >= 1 && tight < prevTight * 0.7) say = 'Better than the week before: less time with memory tight.';
  else if (prevTight >= 1 && tight > prevTight * 1.3) say = 'Tighter than the week before.';
  else say = 'Memory got tight now and then, with no crashes.';

  const lines = [];
  if (w.days) {
    const sofar = w.days < 7 ? ` in the ${w.days === 1 ? 'one day' : `${w.days} days`} Brynfort has logged so far` : '';
    lines.push(tight < 1 ? `Memory was never tight${sofar}.` : `Memory was tight for ${mins(tight)}${sofar}${w.bad >= 1 ? `, ${mins(w.bad)} of it critical` : ''}${prevTight >= 1 || p.days ? ` (the week before: ${mins(prevTight)})` : ''}.`);
    if (w.worst) lines.push(`The worst day was ${weekday(w.worst.day)}: ${mins(w.worst.tight)} tight${w.worst.minFree != null ? `, down to ${w.worst.minFree}% available` : ''}.`);
    if (hours) lines.push(`It was mostly tight around ${hours}. That's the time to close what you don't need, or to switch to a smaller work profile.`);
    if (w.commands) lines.push(`Your coding agents ran ${w.commands} shell command${w.commands === 1 ? '' : 's'}; the guard held back ${w.held}${w.asked ? ` and asked you about ${w.asked}` : ''}.`);
    else if (w.held || w.asked) lines.push(`The guard held back ${w.held} command${w.held === 1 ? '' : 's'}${w.asked ? ` and asked you about ${w.asked}` : ''}.`);
    if (heldTop.length) lines.push(`Held back most: ${heldTop.map((x) => `${x.cmd} (${x.n}×)`).join(', ')}.`);
    if (w.security) lines.push(`The security guard stopped ${w.security} risky action${w.security === 1 ? '' : 's'} by an agent.`);
    if (w.alerts) lines.push(`Brynfort sent ${w.alerts} alert${w.alerts === 1 ? '' : 's'}; you fixed things from ${w.fixes === 0 ? 'none of them' : w.fixes === 1 ? 'one' : w.fixes} with a button.`);
  }
  if (crashes.length) lines.push(`Crashed: ${[...new Set(crashes.map((e) => e.title))].slice(0, 3).join('; ')}.`);
  return {
    from: dayKey(from), to: dayKey(now), days: w.days, say, lines,
    tightMin: Math.round(tight), criticalMin: Math.round(w.bad), prevTightMin: Math.round(prevTight), prevDays: p.days,
    minFree: w.minFree, worst: w.worst, hours, commands: w.commands, held: w.held, asked: w.asked, security: w.security,
    alerts: w.alerts, fixes: w.fixes, crashes: crashes.length, prevCrashes, heldTop, heavy,
    byHour: w.tightByHour.map((m) => Math.round(m)),
  };
}

// Monday morning, once a week, after at least 3 days of data: the short version for a notification
function noticeDue(store, now) {
  const d = new Date(now);
  if (d.getDay() !== 1 || d.getHours() < 9) return false;
  if (now - (store.lastNotice || 0) < 6 * DAY) return false;
  return Object.keys(store.days).filter((k) => k < dayKey(now)).length >= 3;
}
function noticeText(r) {
  const bits = [r.tightMin ? `memory tight for ${mins(r.tightMin)}` : 'memory never tight'];
  if (r.crashes) bits.push(`${r.crashes} crash${r.crashes > 1 ? 'es' : ''}`);
  if (r.held) bits.push(`${r.held} heavy command${r.held > 1 ? 's' : ''} held back`);
  if (r.fixes) bits.push(`${r.fixes} fixed from an alert`);
  return `Your week: ${bits.join(', ')}.${r.hours ? ` Mostly around ${r.hours}.` : ''} Open Brynfort → History for the rest.`;
}

module.exports = { empty, clean, trim, tick, count, held, report, sumDays, noticeDue, noticeText, dayKey, busyHours, mins, KEEP_DAYS };
