// Java: heap, garbage collection and threads for each JVM you run. Pure (test/jvm.test.js).
// Every HotSpot JVM (Java 8+, unless started with -XX:-UsePerfData) keeps its own counters in a small memory-mapped
// file, <tmp>/hsperfdata_<user>/<pid>: the file jstat and VisualVM read. Brynfort reads it too, so it starts no Java
// tool and doesn't touch the JVM: heap by generation, metaspace, GC counts and time, and live threads.
// On-demand tools (thread dump, class histogram, run GC) go through the JDK's own jcmd (server.js).

const { kindOf, appName } = require('./java/kinds.js');
const MB = 2 ** 20;

// ---- the hsperfdata file (format 2.0) ----
// prologue: magic CAFEC0C0 (always big-endian), byte order (0 big, 1 little), major, minor, accessible, used,
// overflow, mod time (8), entry offset, entry count. Each entry: length, name offset, vector length, type char,
// flags, units, variability, data offset. 'J' = 64-bit number; a 'B' vector = a NUL-ended string.
function parsePerfData(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32 || buf.readUInt32BE(0) !== 0xcafec0c0) return null;
  const le = buf[4] === 1, major = buf[5];
  if (major !== 2) return null;
  const i32 = (o) => (le ? buf.readInt32LE(o) : buf.readInt32BE(o));
  const i64 = (o) => Number(le ? buf.readBigInt64LE(o) : buf.readBigInt64BE(o));
  const used = Math.min(i32(8), buf.length), n = i32(28);
  const out = {};
  let off = i32(24);
  for (let k = 0; k < n && off + 20 <= used; k++) {
    const len = i32(off);
    if (len < 20 || off + len > used) break;
    const nameAt = off + i32(off + 4), vec = i32(off + 8), type = String.fromCharCode(buf[off + 12]), dataAt = off + i32(off + 16);
    const nameEnd = buf.indexOf(0, nameAt);
    if (nameEnd > nameAt && nameEnd <= off + len) {
      const name = buf.toString('latin1', nameAt, nameEnd);
      if (type === 'J' && vec === 0 && dataAt + 8 <= off + len) out[name] = i64(dataAt);
      else if (type === 'B' && vec > 0 && dataAt + vec <= off + len) { const e = buf.indexOf(0, dataAt); out[name] = buf.toString('utf8', dataAt, e >= dataAt && e < dataAt + vec ? e : dataAt + vec); }
    }
    off += len;
  }
  return out;
}

// ---- counters → one reading ----
const num = (c, k) => (Number.isFinite(c[k]) ? c[k] : 0), has = (c, k) => Number.isFinite(c[k]);
// Which collector: from the names it gives its own counters. ZGC, Shenandoah and Epsilon publish no policy name
function collectorOf(c) {
  const names = [0, 1, 2, 3, 4, 5].map((i) => String(c[`sun.gc.collector.${i}.name`] || '')).join('|'), policy = String(c['sun.gc.policy.name'] || '');
  return /shenandoah/i.test(names + policy) ? 'Shenandoah' : /ZGC|(^|\|)Z /.test(names) || /^z$/i.test(policy) ? 'ZGC' : /garbage ?first|^g1/i.test(policy) || /G1 /.test(names) ? 'G1' : /CMS/.test(policy + names) ? 'CMS'
    : /MSC|MarkSweepCompact|PSParallelCompact/i.test(policy) ? (/^(Par|PS)/i.test(policy) ? 'Parallel' : 'Serial') : !names.replace(/\|/g, '') && c['sun.gc.generation.1.name'] === 'Heap' ? 'Epsilon' : '';
}
// → a reading, or { unread: 'bad-counters' | 'not-hotspot' }: numbers that aren't there are never taken for 0
function reading(c, t) {
  if (!c || !has(c, 'sun.os.hrt.frequency')) return null;
  const vm = String(c['java.property.java.vm.name'] || c['java.vm.name'] || ''), startedAt = num(c, 'sun.rt.createVmBeginTime') || null; if (/OpenJ9|\bJ9\b/i.test(vm)) return { unread: 'not-hotspot', startedAt };
  const freq = c['sun.os.hrt.frequency'] || 1e9, collector = collectorOf(c), gens = [], heap = { used: 0, committed: 0, max: 0 };
  for (let g = 0; g < 4; g++) {
    const p = `sun.gc.generation.${g}.`; if (!(p + 'capacity' in c)) continue;
    let used = 0; for (let s = 0; s < 4; s++) used += num(c, `${p}space.${s}.used`);
    const gen = { name: String(c[p + 'name'] || (g ? 'old' : 'new')), used, committed: num(c, p + 'capacity'), max: num(c, p + 'maxCapacity') };
    gens.push(gen); heap.used += used; heap.committed += gen.committed; heap.max += gen.max;
  }
  if (!gens.length || !(heap.max > 0) || !has(c, 'java.threads.live')) return { unread: 'bad-counters', startedAt };
  // G1 and ZGC give every generation the whole heap as its limit: the heap's limit is that, not the sum
  if (collector === 'G1' || collector === 'ZGC') heap.max = Math.max(...gens.map((g) => g.max));
  // Full = the whole heap while the app waits. Only Serial, Parallel and G1 count those. cycles = finished clean-ups beside the app
  const inv = (i) => (has(c, `sun.gc.collector.${i}.invocations`) ? c[`sun.gc.collector.${i}.invocations`] : null), ticks = [0, 1, 2, 3, 4, 5].map((i) => num(c, `sun.gc.collector.${i}.time`)), ms = (x) => (x / freq) * 1000;
  const gc = { young: null, full: null, cycles: null, pauseMs: ms(ticks.reduce((a, x) => a + x, 0)), fullMs: null };
  if (/^(Serial|Parallel|G1)$/.test(collector)) { gc.young = inv(0); gc.full = inv(1); gc.fullMs = ms(ticks[1]); }
  if (collector === 'G1' && inv(2) != null) gc.cycles = Math.floor(inv(2) / 2); // two short stops in each: remark and cleanup
  if (collector === 'CMS') { gc.young = inv(0); gc.cycles = inv(1) == null ? null : Math.floor(inv(1) / 2); }
  // Shenandoah counts work done beside the app too: the JVM's own sum of stops is the honest one
  if (collector === 'Shenandoah') gc.pauseMs = has(c, 'sun.rt.safepointTime') ? ms(c['sun.rt.safepointTime']) : null;
  if (!collector || collector === 'Epsilon') gc.pauseMs = null;
  const two = gens.filter((g) => g.max > 0).length > 1, old = /^(Serial|Parallel|G1|CMS)$/.test(collector) || (collector === 'ZGC' && two) ? gens.find((g) => /old|tenured/i.test(g.name)) || null : null; // else it is the whole heap, rubbish included
  return {
    t, vm, version: String(c['java.property.java.version'] || c['java.property.java.vm.specification.version'] || ''), command: String(c['sun.rt.javaCommand'] || ''), collector, lastCause: String(c['sun.gc.lastCause'] || ''), startedAt,
    heap, old: old ? { used: old.used, max: old.max } : null,
    meta: { used: num(c, 'sun.gc.metaspace.used'), committed: num(c, 'sun.gc.metaspace.capacity') },
    threads: { live: c['java.threads.live'], daemon: num(c, 'java.threads.daemon'), peak: num(c, 'java.threads.livePeak'), started: num(c, 'java.threads.started') },
    classes: num(c, 'java.cls.loadedClasses') + num(c, 'java.cls.sharedLoadedClasses') - num(c, 'java.cls.unloadedClasses') - num(c, 'java.cls.sharedUnloadedClasses'),
    gc, ...optionsOf(c),
  };
}
// from its options only these yes-or-no facts: the options themselves can hold passwords and aren't kept
function optionsOf(c) {
  const a = ` ${c['java.rt.vmArgs'] || ''} ${c['java.rt.vmFlags'] || ''} `, home = String(c['java.property.java.home'] || '');
  return { home: /^\/[^\0\n]{1,400}$/.test(home) ? home : '', noQuit: /\s-Xrs\s/.test(a) || /\s-XX:\+ReduceSignalUsage\s/.test(a), noAttach: /\s-XX:\+DisableAttachMechanism\s/.test(a), noAsk: /\s-XX:\+DisableExplicitGC\s/.test(a),
    debug: (a.match(/\s-(?:agentlib:jdwp=|Xrunjdwp:)(?=\S*server=y)\S*?address=(?:[^\s,]*:)?(\d{2,5})(?=[\s,])/) || [])[1] || null, kind: kindOf(String(c['sun.rt.javaCommand'] || '').split(/\s/)[0], a) };
}

// ---- over time ----
const WINDOW_MS = 60e3, HIST_MS = 10 * 60e3, WARM_MS = 10 * 60e3, GAP_MS = 60e3, POINTS = 60;
// One JVM followed look by look: { hist: the last 10 minutes, points: what was left right after each clean-up that can be proved }
function track(st, r) {
  const prev = st?.hist.at(-1), fell = (k) => r.gc[k] != null && prev.gc[k] != null && r.gc[k] < prev.gc[k];
  if (!prev || prev.startedAt !== r.startedAt || fell('young') || fell('full') || r.t < prev.t) st = { hist: [], points: [], low: null, hold: 0 };
  else if (r.t - prev.t > GAP_MS || prev.heap.max !== r.heap.max) { st.hist = []; st.points = []; st.low = null; } // it slept, or its limit changed: the old numbers don't compare
  const p = st.hist.at(-1);
  if (p && r.old && r.collector !== 'ZGC') {
    const add = (used) => { if (r.t >= st.hold) { st.points.push({ t: r.t, used, warm: r.startedAt != null && r.t - r.startedAt < WARM_MS }); if (st.points.length > POINTS) st.points.shift(); } };
    if (r.gc.full != null && r.gc.full > p.gc.full) { add(r.old.used); st.low = null; }
    // beside the app: rubbish found in one cycle goes in the clean-ups after it, so the lowest until the next cycle counts
    else if (r.gc.cycles != null && r.gc.cycles > p.gc.cycles) { if (st.low != null) add(st.low); st.low = r.old.used; } else if (st.low != null) st.low = Math.min(st.low, r.old.used);
  }
  st.hist.push(r); while (r.t - st.hist[0].t > HIST_MS) st.hist.shift();
  return st;
}
// Does more stay after each clean-up? Only when it climbs all the time: over 45 minutes or more, the lowest level of every quarter
// lies clearly above the one before. A cache that fills levels off, one big job is one jump, and waves of work go down again.
// → { from, to, n, min } or null. Even then it is only possible: a big cache can fill for hours
function growth(points) {
  const p = (points || []).filter((x) => !x.warm); if (p.length < 4) return null;
  const a = p[0], z = p.at(-1), span = z.t - a.t; if (span < 45 * 60e3) return null;
  const q = [0, 1, 2, 3].map((i) => p.filter((x) => Math.min(3, Math.floor((4 * (x.t - a.t)) / span)) === i).map((x) => x.used)); if (q.some((l) => !l.length)) return null;
  const low = q.map((l) => Math.min(...l)), up = low[3] - low[0]; if (up < 64 * MB || up < low[0] * 0.2) return null;
  return [1, 2, 3].every((i) => low[i] - low[i - 1] >= up * 0.25) ? { from: low[0], to: z.used, n: p.length, min: Math.round(span / 60e3) } : null;
}
function rates(hist, points = []) {
  const cur = hist[hist.length - 1]; if (!cur) return null;
  const base = hist.find((h) => cur.t - h.t <= WINDOW_MS) || cur, secs = (cur.t - base.t) / 1000, first = hist[0], long = cur.t - first.t;
  const per = (k) => (secs >= 20 && cur.gc[k] != null && base.gc[k] != null ? ((cur.gc[k] - base.gc[k]) * 60) / secs : null), full = (h) => (100 * h.heap.used) / h.heap.max;
  const old = hist.filter((h) => cur.t - h.t <= 120e3 && h.old).map((h) => h.old.used), then = hist.filter((h) => h.old && cur.t - h.t >= 8 * 60e3).map((h) => h.old.used);
  return {
    secs, span: long, gcPct: secs >= 20 && cur.gc.pauseMs != null && base.gc.pauseMs != null ? Math.min(100, (100 * (cur.gc.pauseMs - base.gc.pauseMs)) / (secs * 1000)) : null, youngPerMin: per('young'), fullPerMin: per('full'),
    tight: hist.length >= 3 && hist.slice(-3).every((h) => full(h) >= 85) && (cur.startedAt == null || cur.t - cur.startedAt >= 120e3),
    threadsThen: long >= 9.5 * 60e3 ? first.threads.live : null, threadsLow: Math.min(...hist.slice(-24).map((h) => h.threads.live)), threadsMin: Math.min(...hist.map((h) => h.threads.live)),
    oldFloor: old.length ? Math.min(...old) : null, oldFloorThen: then.length ? Math.min(...then) : null, last: points.at(-1) || null, growth: growth(points), heapPeak: Math.max(...hist.map((h) => h.heap.used)),
  };
}

// ---- what it means ----
const fmt = (b) => (b >= 1024 * MB ? `${(b / (1024 * MB)).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.round(b / MB)} MB`);
const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : 0);
// Java that runs, but whose numbers can't be read. Said as it is: never 0, never healthy
const UNREAD = {
  'no-counters': 'It doesn\'t share its heap numbers, so the heap is unknown. Nothing is wrong with the app: it was perhaps started with -XX:-UsePerfData.',
  'bad-counters': 'Its numbers are in a form Brynfort doesn\'t know, so the heap is unknown.',
  'not-hotspot': 'It runs on OpenJ9. Brynfort reads only HotSpot\'s numbers, so the heap is unknown.',
  container: 'It runs in a container, so its heap can\'t be seen from here.',
};
const unread = (why, rss) => ({ state: why, unread: true, lv: '', say: `Running and using ${fmt(rss)}. ${UNREAD[why]}`, notes: [], tips: [] });
// One JVM: { state, lv: ok|warn|bad, say, notes[], tips[], offHeap }. rss: the process's memory (from ps). kind: lib/java/kinds.js
function judge(r, x, rss, kind = {}) {
  const notes = [], tips = [], own = !(kind.build || kind.ide), max = r.heap.max, usedPct = pct(r.heap.used, max), z = x?.last, oldPct = z && r.old?.max ? pct(z.used, r.old.max) : null;
  let lv = 'ok', say, state = 'ok';
  const offHeap = rss > 0 ? Math.max(0, rss - r.heap.committed) : null; // what the process holds beyond the heap it has reserved (-Xmx limits only the heap)
  if (x && x.gcPct != null && x.gcPct >= 15 && x.tight) {
    lv = own ? 'bad' : 'warn'; say = `It was paused ${Math.round(x.gcPct)}% of the last minute to clean up, and its heap is ${usedPct}% full.`;
    tips.push(own ? `It likely needs more heap, or holds on to too much. Restart it, or give it a bigger heap (-Xmx${Math.ceil((max * 1.5) / (256 * MB)) * 256}m).` : kind.ide ? 'It likely needs a bigger heap: in the IDE, Help → Change Memory Settings.' : 'It likely needs a bigger heap: org.gradle.jvmargs in gradle.properties sets it for Gradle.');
  } else if (own && x?.growth) {
    const g = x.growth; lv = 'warn'; say = `More stays after each clean-up: ${fmt(g.from)} → ${fmt(g.to)} over ${g.n} clean-ups in ${g.min} minutes.`;
    tips.push('That can be a filling cache or a possible leak. If it doesn\'t level off, take two class histograms some minutes apart and see which class grows.');
  } else if (own && oldPct != null && oldPct >= 85 && r.old.max >= 64 * MB && r.t - z.t < 30 * 60e3) {
    lv = 'warn'; say = `After its last clean-up, long-lived objects still filled ${oldPct}% of ${r.old.max === max ? 'the heap' : 'their part of the heap'}.`;
    tips.push('There is little room left. A bigger heap helps if the app needs all of it; a class histogram shows what fills it.');
  } else if (x && x.threadsThen != null && ((x.threadsMin > 1000) || (x.threadsLow - x.threadsThen > 100 && x.threadsLow > x.threadsThen * 1.5))) {
    lv = 'warn'; say = x.threadsLow > x.threadsThen * 1.5 ? `Its threads went from ${x.threadsThen} to ${r.threads.live} in 10 minutes.` : `It has run more than 1,000 threads for 10 minutes: ${r.threads.live.toLocaleString('en-US')} now.`;
    tips.push('Possible: a thread pool or client that is made again and again and never closed. A thread dump groups them by name.');
  } else if (!x || x.span < 55e3) { state = 'starting'; say = `Heap ${fmt(r.heap.used)} of ${fmt(max)}. Brynfort is still measuring.`; } else {
    say = `Heap ${fmt(r.heap.used)} of ${fmt(max)}.${x.gcPct == null ? (r.collector === 'Epsilon' ? ' It never cleans up.' : ' How long it pauses to clean up is unknown.') : ` Paused for clean-up ${x.gcPct < 1 ? 'under 1' : Math.round(x.gcPct)}% of the last minute.`}`;
    if (!r.collector) { state = 'partial'; notes.push('Its garbage collector is new to Brynfort, so clean-ups aren\'t judged.'); }
  }
  if (own && lv === 'ok' && x && !z && x.oldFloor != null && x.oldFloorThen != null && x.oldFloor - x.oldFloorThen > 64 * MB) notes.push(`Its long-lived memory grew by ${fmt(x.oldFloor - x.oldFloorThen)} in 10 minutes. It hasn't been cleaned up in that time, so whether it stays is unknown.`);
  if (x && x.fullPerMin >= 1) notes.push(`${Math.round(x.fullPerMin)} full garbage collection${x.fullPerMin >= 1.5 ? 's' : ''} a minute: each one pauses the whole app.`);
  if (offHeap != null && offHeap > 300 * MB && offHeap > rss * 0.4)
    notes.push(`Only ${fmt(r.heap.committed)} of its ${fmt(rss)} is heap. The rest is outside it (metaspace ${fmt(r.meta.committed)} for ${r.classes.toLocaleString('en-US')} classes, stacks for ${r.threads.live} threads, compiled code and buffers), and -Xmx doesn't limit it.`);
  // a limit much bigger than it ever needs: the JVM grows into it, and a smaller one is cheaper for everything else
  if (own && lv === 'ok' && x && x.span >= 8 * 60e3 && max >= 1024 * MB && x.heapPeak < max * 0.3) {
    const fit = Math.max(256, Math.ceil((x.heapPeak * 2) / (128 * MB)) * 128);
    tips.push(`Its heap never went above ${fmt(x.heapPeak)} in 10 minutes, but it may grow to ${fmt(max)}. If that is its usual work, -Xmx${fit}m would leave the rest for other apps.`);
  }
  return { state, lv, say, notes, tips, offHeap, usedPct, oldPct };
}

// ---- a thread dump (jcmd Thread.print) in a few lines: by state, and threads grouped by name ----
function summarizeThreads(text) {
  const states = {}, groups = {};
  let total = 0;
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^"(.+?)"(?: #\d+)?/);
    if (!m) continue;
    total++;
    const name = m[1].replace(/\d+/g, 'N');
    groups[name] = (groups[name] || 0) + 1;
    const s = (lines[i + 1] || '').match(/java\.lang\.Thread\.State: (\w+)/);
    if (s) states[s[1]] = (states[s[1]] || 0) + 1;
  }
  return {
    total, states,
    groups: Object.entries(groups).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, n]) => ({ name, n })),
    deadlock: /Found \d+ deadlock|Found one Java-level deadlock/.test(text),
  };
}
// ---- a class histogram (jcmd GC.class_histogram): the top classes by bytes ----
function parseHistogram(text, n = 15) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*\d+:\s+(\d+)\s+(\d+)\s+(\S+)/);
    if (m) out.push({ instances: +m[1], bytes: +m[2], cls: m[3].replace(/^\[B$/, 'byte[]').replace(/^\[C$/, 'char[]').replace(/^\[I$/, 'int[]').replace(/^\[J$/, 'long[]').replace(/^\[L(.+);$/, '$1[]') });
    if (out.length >= n) break;
  }
  return out;
}

module.exports = { parsePerfData, reading, collectorOf, appName, track, growth, rates, unread, judge, summarizeThreads, parseHistogram, fmt, HIST_MS };
