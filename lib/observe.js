// What happened: a short note each time an app, server or agent starts or ends, memory changes level, a port opens, the
// computer sleeps, or Brynfort was off or updated; and a summary every 10 minutes. The History page and "Why is it slow?"
// read it. Called once at the end of each sample, with what the sampler already has: it starts no command.
//   observer(io)  the rules. Pure: numbers and names in, lines out through io.write
//   store(opts)   the thin file layer: data/observe/YYYY-MM-DD.jsonl, only added to, yours only (0600)
//   open(opts)    both together, for server.js
// One line per note: { t, k, id, name, mb? }, where k is start | exit | gap | level | port | update. Also in the file:
//   { k: 'on', v }                                    Brynfort started, and which version
//   { k: '10m', mem: [avg, max], cpu: [avg, max], swap, disk, apps: [[id, avg MB, max MB, cpu %]] }
// Never written: command lines, window titles, web addresses, folders. Only names (lib/identity.js), sizes and times.
'use strict';
const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const { plain } = require('./identity.js');

const SEC = 1000, MIN = 60 * SEC, DAY = 24 * 60 * MIN, MB = 2 ** 20;
const LIVED = 30 * SEC;    // shorter than this isn't worth a note
const GONE = 8 * SEC;      // missing from one list alone can be a list that couldn't be read
const GAP = 60 * SEC;      // no sample for longer than this: something held Brynfort up
const AWAKE = 3 * MIN;     // a sleeping Mac wakes for a moment now and then: that is still one sleep
const PORT_BACK = 2 * MIN; // a server that restarts takes its port again: nothing new
const ROLL = 10 * MIN, TOP = 10;
const KINDS = ['start', 'exit', 'gap', 'level', 'port', 'update'];
const LEVELS = { ok: 'Memory fine again', warn: 'Memory tight', bad: 'Memory critical' };
const GAPS = { sleep: 'Computer asleep', off: "Brynfort wasn't running", restart: 'Computer restarted', unknown: "Brynfort couldn't measure" };
const r = Math.round;

// Two clocks nobody can set, in ms. up: since the computer started, sleep included. ran: how long the processor has been
// awake: its busy and idle time added up stand still while the computer sleeps. No command needed for either.
function clocks(cpus = os.cpus()) {
  let up = Number(process.hrtime.bigint() / 1000000n);
  if (process.platform === 'linux') try { up = os.uptime() * 1000; } catch {} // there, hrtime stops during sleep
  const ran = Math.max(0, ...cpus.map((c) => Object.values(c.times).reduce((a, b) => a + b, 0)));
  return { up, ran: ran || null };
}

// ---------- the rules ----------
// io.write(line) keeps a line. v: { now, up, ran, unread, all, level, mem, cpu, swap, disk, ports } at each sample:
//   all = identity.entities().all · mem, cpu in % · swap, disk in bytes · ports = [{ port, id, name }], only the ones worth a note
function observer(io) {
  let S = null;
  const fresh = () => ({ up: 0, now: 0, ran: null, here: new Map(), level: null, ports: new Map(), gap: null, roll: null });
  const note = (t, k, id, name, more) => io.write({ t, k, id, name, ...more });
  const size = (mb) => (mb > 0 ? { mb: r(mb) } : {});

  function roll(v) {
    const R = (S.roll ||= { up: v.up, n: 0, mem: 0, memMax: 0, cpu: 0, cpuMax: 0, by: new Map() });
    R.n++; R.mem += v.mem; R.memMax = Math.max(R.memMax, v.mem); R.cpu += v.cpu; R.cpuMax = Math.max(R.cpuMax, v.cpu); R.swap = v.swap; R.disk = v.disk; R.t = v.now;
    for (const e of v.all.values()) { const x = R.by.get(e.id) || { sum: 0, max: 0, cpu: 0 }; x.sum += e.mb; x.max = Math.max(x.max, e.mb); x.cpu += e.cpu; R.by.set(e.id, x); }
    if (v.up - R.up >= ROLL) endRoll();
  }
  function endRoll() {
    const R = S.roll; S.roll = null; if (!R || R.n < 5) return;
    const apps = [...R.by].map(([id, x]) => [id, r(x.sum / R.n), r(x.max), r(x.cpu / R.n)]).filter((a) => a[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, TOP);
    io.write({ t: R.t, k: '10m', mem: [r(R.mem / R.n), r(R.memMax)], cpu: [r(R.cpu / R.n), r(R.cpuMax)], swap: r((R.swap || 0) / MB), disk: r((R.disk || 0) / MB), apps });
  }

  // how long nothing was measured, and why, when that is known
  function lookForGap(v) {
    const away = v.up - S.up;
    if (away > GAP) {
      const awake = v.ran != null && S.ran != null ? v.ran - S.ran : null;
      const why = awake != null && awake >= 0 && away - awake > away / 2 ? 'sleep' : 'unknown';
      endRoll();
      if (S.gap && (S.gap.why !== why || v.up - S.gap.up - away > AWAKE)) endGap();
      S.gap = { why, from: S.gap ? S.gap.from : v.now - away, t: v.now, up: v.up }; // counted back, so a clock that was set doesn't stretch it
    } else if (S.gap && v.up - S.gap.up > AWAKE) endGap();
  }
  const gapLine = () => S && S.gap && { t: S.gap.t, k: 'gap', id: `gap:${S.gap.why}`, name: GAPS[S.gap.why], from: S.gap.from };
  function endGap() { const l = gapLine(); S.gap = null; if (l) io.write(l); }

  function programs(v, first) {
    for (const e of v.all.values()) {
      let x = S.here.get(e.id);
      // the same name, but none of the processes it had: it ended and started again between two looks
      if (x && x.keys.size && e.keys.length && !e.keys.some((k) => x.keys.has(k))) { if (x.told) note(v.now, 'exit', x.id, x.name, size(x.mb)); S.here.delete(e.id); x = null; }
      if (!x) {
        // a server you just saved or renamed has a new name and the same processes: nothing started
        const was = !first && [...S.here.values()].find((o) => !v.all.has(o.id) && e.keys.some((k) => o.keys.has(k)));
        if (was) S.here.delete(was.id);
        x = { id: e.id, up: was ? was.up : v.up, t: was ? was.t : v.now, told: first || !!(was && was.told) };
        S.here.set(e.id, x);
      }
      Object.assign(x, { name: e.name, mb: e.mb, keys: new Set(e.keys), gone: null });
      if (!x.told && v.up - x.up >= LIVED) { x.told = true; note(x.t, 'start', x.id, x.name, size(x.mb)); }
    }
    for (const x of S.here.values()) {
      if (v.all.has(x.id)) continue;
      x.gone ||= { up: v.up, t: v.now };
      if (v.up - x.gone.up < GONE) continue;
      S.here.delete(x.id); if (x.told) note(x.gone.t, 'exit', x.id, x.name, size(x.mb));
    }
  }

  function level(v) {
    const L = (S.level ||= { is: v.level, next: null });
    if (v.level === L.is) L.next = null;
    else if (!L.next || L.next.v !== v.level) L.next = { v: v.level, up: v.up, t: v.now };
    else if (v.up - L.next.up >= LIVED) { L.is = v.level; note(L.next.t, 'level', `memory:${v.level}`, LEVELS[v.level]); L.next = null; }
  }

  function ports(v, first) {
    for (const p of v.ports) {
      let x = S.ports.get(p.port);
      if (!x || x.id !== p.id) S.ports.set(p.port, (x = { id: p.id, up: v.up, t: v.now, told: first }));
      x.seen = v.up;
      if (!x.told && v.up - x.up >= LIVED) { x.told = true; note(x.t, 'port', `port:${p.port}`, p.name); }
    }
    for (const [n, x] of S.ports) if (v.up - x.seen > PORT_BACK) S.ports.delete(n);
  }

  return {
    step(v) {
      if (v.unread) return; // the programs or ports couldn't be read: that is not everything ending at once
      const first = !S;
      if (first) S = fresh(); else lookForGap(v);
      programs(v, first); level(v); ports(v, first);
      S.up = v.up; S.ran = v.ran; S.now = v.now; roll(v);
    },
    waiting: () => gapLine() || null, // a sleep that may not be over yet
    forget: () => { if (S) { S.gap = null; S.roll = null; } },
    reset: () => { S = null; },
  };
}

// ---------- the files ----------
const MAX = 3e6, DAY_MAX = 210e3, LINE = 450, FOR_ROLLS = (DAY / ROLL) * LINE; // room the day's summaries always have
const NAME = /^(\d{4})-(\d\d)-(\d\d)\.jsonl$/;
const two = (n) => String(n).padStart(2, '0');
const fileOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.jsonl`; };
const daysOf = (n) => (Number.isInteger(n) && n >= 0 && n <= 30 ? n : 14); // the setting, or 14 when it makes no sense
const num = (x) => typeof x === 'number' && Number.isFinite(x);

// one line back from a file: only what we know, whatever is in there
function parse(line) {
  let e; try { e = JSON.parse(line); } catch { return null; }
  if (!e || typeof e !== 'object' || !num(e.t)) return null;
  if (KINDS.includes(e.k)) return typeof e.id === 'string' && typeof e.name === 'string' ? { t: e.t, k: e.k, id: plain(e.id, 120), name: plain(e.name), ...(num(e.mb) ? { mb: e.mb } : {}), ...(num(e.from) ? { from: e.from } : {}) } : null;
  if (e.k === 'on') return typeof e.v === 'string' && /^[\w.+-]{1,30}$/.test(e.v) ? { t: e.t, k: 'on', v: e.v } : null;
  const pair = (a) => Array.isArray(a) && num(a[0]) && num(a[1]);
  return e.k === '10m' && pair(e.mem) && pair(e.cpu) ? { t: e.t, k: '10m', mem: e.mem.slice(0, 2), cpu: e.cpu.slice(0, 2), swap: num(e.swap) ? e.swap : 0, disk: num(e.disk) ? e.disk : 0, apps: (Array.isArray(e.apps) ? e.apps : []).filter((a) => Array.isArray(a) && typeof a[0] === 'string' && num(a[1])).slice(0, TOP) } : null;
}

function store({ dir, days, fs = nodeFs, log = () => {} }) {
  const full = () => Math.min(DAY_MAX, Math.floor(MAX / Math.max(1, days())));
  const F = { name: null, size: 0, torn: false }; let queue = [], wait = 0;
  const names = () => { try { return fs.readdirSync(dir).filter((n) => NAME.test(n)).sort(); } catch { return []; } };
  const drop = (n) => { try { fs.rmSync(path.join(dir, n), { force: true }); return true; } catch { return false; } };
  // older days go as whole files, so nothing is ever rewritten. And never more than MAX in all, whatever put it there.
  function prune(now) {
    const keep = days(), oldest = new Date(now); oldest.setDate(oldest.getDate() - (keep - 1));
    const from = fileOf(oldest.getTime()); let total = 0;
    for (const n of names().reverse()) {
      let size = 0; try { size = fs.statSync(path.join(dir, n)).size; } catch {}
      if (!keep || n < from || (total += size) > MAX) drop(n);
    }
  }
  function openDay(name) {
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch {}
    Object.assign(F, { name, size: 0, torn: false });
    let fd; try {
      fd = fs.openSync(path.join(dir, name), 'r'); const st = fs.fstatSync(fd); F.size = st.size;
      if (st.mode & 0o077) fs.chmodSync(path.join(dir, name), 0o600);
      const b = Buffer.alloc(1); if (st.size) { fs.readSync(fd, b, 0, 1, st.size - 1); F.torn = b[0] !== 10; } // the last line was cut off: the next one starts on its own line
    } catch {} finally { if (fd != null) fs.closeSync(fd); }
  }
  // Never throws, and never holds the sampler up: a line that can't be written waits (at most 200), and is tried again after a minute.
  function flush(now, up = now) {
    if (!queue.length || (wait && up < wait && wait - up <= MIN)) return;
    const name = fileOf(now); if (name !== F.name) { prune(now); openDay(name); }
    let text = F.torn ? '\n' : '';
    const room = full();
    for (const l of queue) { const size = F.size + Buffer.byteLength(text) + l.bytes; if (size <= (l.roll ? room : room - FOR_ROLLS)) text += l.text; } // a day with too much in it: the rest isn't kept
    let fd; try {
      if (text.length > 1) { fd = fs.openSync(path.join(dir, name), 'a', 0o600); fs.writeFileSync(fd, text); F.size += Buffer.byteLength(text); F.torn = false; }
      queue = []; wait = 0;
    } catch (e) {
      if (fd != null) try { fs.ftruncateSync(fd, F.size); } catch { F.torn = true; } // half of it got in: take it out again
      if (!wait) log(`what happened: couldn't save it (${e.code || e.message}); trying again every minute`);
      wait = up + MIN; queue = queue.slice(-200);
    } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
  }
  function add(line, now, up) {
    let text = JSON.stringify(line) + '\n';
    while (line.apps && line.apps.length && Buffer.byteLength(text) > LINE) { line = { ...line, apps: line.apps.slice(0, -1) }; text = JSON.stringify(line) + '\n'; }
    queue.push({ text, bytes: Buffer.byteLength(text), roll: line.k === '10m' }); flush(now, up);
  }
  function read(from = 0) { // the lines from the day of `from` on, damaged ones skipped, oldest first
    const out = [], first = from > 0 ? fileOf(from) : '';
    for (const n of names()) {
      if (n < first) continue;
      try { if (fs.statSync(path.join(dir, n)).size > MAX) continue; for (const l of fs.readFileSync(path.join(dir, n), 'utf8').split('\n')) { const e = l && parse(l); if (e && e.t >= from) out.push(e); } } catch {}
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const clear = () => { queue = []; wait = 0; F.name = null; const all = names(); return all.map(drop).every(Boolean); };
  const isFull = () => F.size + 200 > full() - FOR_ROLLS;
  return { add, flush, read, clear, prune, isFull, waiting: () => queue.map((l) => parse(l.text)).filter(Boolean) };
}

// ---------- both together ----------
// dir · version: Brynfort's own · days(): the setting · lastSeen: when Brynfort last measured something, before this start
const KEEP = 3000; // notes of the last day held in memory, for "Why is it slow?"
function open({ dir, version = '', days = () => 14, lastSeen = 0, fs, log, clock = clocks }) {
  const keep = () => daysOf(days()), files = store({ dir, days: keep, fs, log });
  let notes = [], on = false, was = null, now = 0, up = 0;
  const write = (e) => { if (KINDS.includes(e.k)) { notes.push(e); if (notes.length > KEEP) notes.shift(); } files.add(e, now, up); };
  const O = observer({ write });
  function begin() {
    files.prune(now);
    const all = files.read(), before = all.filter((e) => e.t <= now), ver = before.findLast((e) => e.k === 'on')?.v;
    notes = all.filter((e) => KINDS.includes(e.k) && now - e.t < DAY).slice(-KEEP);
    // Where Brynfort was between its last sign of life and now. That it wasn't running is certain. Whether the computer
    // slept meanwhile isn't, so only a restart is named.
    const start = was == null, last = Math.max(0, before.at(-1)?.t || 0, lastSeen <= now ? lastSeen : 0), booted = now - up;
    if (last && start) {
      const why = booted > last + 5 * SEC ? 'restart' : now - last > 90 * SEC ? 'off' : null;
      if (why) write({ t: now, k: 'gap', id: `gap:${why}`, name: GAPS[why], from: last });
    }
    if (ver && ver !== version && start) write({ t: now, k: 'update', id: 'brynfort', name: `Brynfort ${version}` });
    write({ t: now, k: 'on', v: version });
    on = true; was = keep();
  }
  function step(v) {
    const c = clock(v.cpus); now = v.now; up = c.up;
    const d = keep();
    if (!d) { if (on || was == null) { files.clear(); O.reset(); notes = []; } on = false; was = 0; return; } // off: nothing is kept, also not what was there
    if (!on) begin();
    if (d !== was) { was = d; files.prune(now); }
    O.step({ ...v, ...c }); files.flush(now, up);
  }
  const inTime = (list, ms, at) => list.filter((e) => e.t >= at - ms && e.t <= at + 5 * SEC).sort((a, b) => a.t - b.t); // later than now: written before the clock was set back
  const withGap = (list) => { const g = on && O.waiting(); return g ? [...list, g] : list; };
  return {
    step,
    // [{ t, k: 'start'|'exit'|'gap'|'level'|'port'|'update', id, name, mb? }], oldest first; up to a day back
    recent: (ms, at = Date.now()) => (keep() ? inTime(withGap(notes), ms, at).map(({ t, k, id, name, mb }) => ({ t, k, id, name, ...(mb ? { mb } : {}) })) : []),
    // for the History page: the newest 500, and whether there were more
    view(ms, at = Date.now()) {
      const d = keep(); if (!d) return { days: 0, items: [], more: 0, full: false };
      const all = ms <= DAY ? notes : [...files.read(at - ms), ...files.waiting()].filter((e) => KINDS.includes(e.k)), list = inTime(withGap(all), ms, at);
      return { days: d, items: list.slice(-500), more: Math.max(0, list.length - 500), full: files.isFull() };
    },
    // the 10-minute summaries as points for the chart
    points: (ms, at = Date.now()) => (keep() ? inTime(files.read(at - ms).filter((e) => e.k === '10m'), ms, at).map((e) => ({ t: e.t, mem: e.mem[0], cpu: e.cpu[0] })) : []),
    // free disk (MB) and memory at most (%) around a moment: the summary that ends within 20 minutes after it, else before it
    around(t) {
      if (!keep()) return null; const l = files.read(t - 20 * 60000).filter((e) => e.k === '10m' && Math.abs(e.t - t) <= 20 * 60000), e = l.find((x) => x.t >= t) || l.at(-1);
      return e ? { disk: e.disk, mem: e.mem[1] } : null;
    },
    clear() {
      const ok = files.clear(); notes = []; O.forget();
      if (ok && on) write({ t: Date.now(), k: 'on', v: version }); // so the next update is still noticed
      return ok;
    },
  };
}

module.exports = { open, observer, store, clocks, daysOf, GAPS, LEVELS, KINDS, MAX };
