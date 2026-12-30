// Java: heap, garbage collection and threads for each JVM you run. Pure (test/jvm.test.js).
// Every HotSpot JVM (Java 8+, unless started with -XX:-UsePerfData) keeps its own counters in a small memory-mapped
// file, <tmp>/hsperfdata_<user>/<pid>: the file jstat and VisualVM read. Brynfort reads it too, so it starts no Java
// tool and doesn't touch the JVM: heap by generation, metaspace, GC counts and time, and live threads.
// On-demand tools (thread dump, class histogram, run GC) go through the JDK's own jcmd (server.js).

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
const num = (c, k) => (Number.isFinite(c[k]) ? c[k] : 0);
function reading(c, t) {
  if (!c || !Number.isFinite(c['sun.os.hrt.frequency'])) return null;
  const freq = c['sun.os.hrt.frequency'] || 1e9;
  const gens = [], heap = { used: 0, committed: 0, max: 0 };
  for (let g = 0; g < 4; g++) {
    const p = `sun.gc.generation.${g}.`;
    if (!(p + 'capacity' in c)) continue;
    let used = 0;
    for (let s = 0; s < 4; s++) used += num(c, `${p}space.${s}.used`);
    const gen = { name: c[p + 'name'] || (g ? 'old' : 'new'), used, committed: num(c, p + 'capacity'), max: num(c, p + 'maxCapacity') };
    gens.push(gen); heap.used += used; heap.committed += gen.committed; heap.max += gen.max;
  }
  // G1, ZGC and Shenandoah give every generation the whole heap as its limit: the heap's limit is that, not the sum
  if (gens.length > 1 && /garbage ?first|g1|z|shenandoah/i.test(String(c['sun.gc.policy.name'] || '')) ) heap.max = Math.max(...gens.map((g) => g.max));
  // collectors: young pauses, full (stop-the-world, whole heap) and concurrent (runs beside the app: not a pause)
  const gc = { young: 0, full: 0, pauseTicks: 0, fullTicks: 0 };
  for (let i = 0; i < 6; i++) {
    const p = `sun.gc.collector.${i}.`;
    if (!(p + 'invocations' in c)) continue;
    const name = String(c[p + 'name'] || ''), n = num(c, p + 'invocations'), ticks = num(c, p + 'time');
    // G1's "concurrent cycle pauses" (remark, cleanup) stop the app too: their time counts, they aren't collections
    if (/concurrent|cycle/i.test(name) && !/full/i.test(name)) { gc.pauseTicks += ticks; continue; }
    if (i > 0 && /full|old|marksweep|compact|serial old|PSParallelCompact|MSC/i.test(name)) { gc.full += n; gc.fullTicks += ticks; }
    else gc.young += n;
    gc.pauseTicks += ticks;
  }
  const old = gens.find((g) => /old|tenured/i.test(g.name)) || gens[1] || null;
  return {
    t, pid: null,
    vm: c['java.property.java.vm.name'] || c['java.vm.name'] || '', version: c['java.property.java.version'] || c['java.property.java.vm.specification.version'] || '',
    command: c['sun.rt.javaCommand'] || '', collector: c['sun.gc.policy.name'] || '', lastCause: c['sun.gc.lastCause'] || '',
    startedAt: num(c, 'sun.rt.createVmBeginTime') || null,
    heap, old: old ? { used: old.used, max: old.max } : null,
    meta: { used: num(c, 'sun.gc.metaspace.used'), committed: num(c, 'sun.gc.metaspace.capacity') },
    threads: { live: num(c, 'java.threads.live'), daemon: num(c, 'java.threads.daemon'), peak: num(c, 'java.threads.livePeak'), started: num(c, 'java.threads.started') },
    classes: num(c, 'java.cls.loadedClasses') - num(c, 'java.cls.unloadedClasses'),
    gc: { young: gc.young, full: gc.full, pauseMs: (gc.pauseTicks / freq) * 1000, fullMs: (gc.fullTicks / freq) * 1000 },
  };
}

// a readable name: the main class or jar, without a package ("ShopApiApplication", "shop-api-0.1.jar")
function appName(command) {
  const words = String(command || '').trim().split(/\s+/), first = words[0] || '';
  if (!first) return 'Java';
  if (/launcher\.Main$/.test(first) && words[1]) return words[1].split('/').pop(); // java File.java (source launcher)
  if (/\.jar$/i.test(first)) return first.split('/').pop();
  if (/\.java$/i.test(first)) return first.split('/').pop();
  const cls = first.split('/').pop().split('.').pop(); // module/pkg.Class → Class
  if (/^(JarLauncher|WarLauncher|PropertiesLauncher|Launcher|Main)$/.test(cls)) return first.split('.').slice(-2).join('.');
  return cls;
}

// ---- over time: rates and trends from the last readings of one JVM (oldest first, ~5 s apart) ----
const WINDOW_MS = 60e3, HIST_MS = 10 * 60e3;
function rates(hist) {
  const cur = hist[hist.length - 1];
  if (!cur) return null;
  const base = hist.find((h) => cur.t - h.t <= WINDOW_MS) || cur, secs = (cur.t - base.t) / 1000;
  const first = hist[0];
  // the old generation's floor: what stays after collections. Its low point in the last 2 minutes vs. 8–10 min ago.
  const lowIn = (a, b) => { const xs = hist.filter((h) => cur.t - h.t >= a && cur.t - h.t <= b && h.old).map((h) => h.old.used); return xs.length ? Math.min(...xs) : null; };
  const floorNow = lowIn(0, 120e3), floorThen = cur.t - first.t >= 8 * 60e3 ? lowIn(8 * 60e3, HIST_MS) : null;
  // what was left right after each clean-up of the old generation (a full collection, or one that emptied part of it):
  // the only readings that say what really stays. Between clean-ups it holds rubbish too, so it always climbs.
  const left = []; for (let i = 1; i < hist.length; i++) { const a = hist[i - 1], b = hist[i]; if (a.old && b.old && (b.gc.full > a.gc.full || b.old.used < 0.95 * a.old.used)) left.push(b.old.used); }
  return {
    secs, survived: left.length >= 2 ? { from: left[0], to: left[left.length - 1], n: left.length } : null,
    gcPct: secs >= 20 ? Math.min(100, (100 * (cur.gc.pauseMs - base.gc.pauseMs)) / (secs * 1000)) : null,
    youngPerMin: secs >= 20 ? ((cur.gc.young - base.gc.young) * 60) / secs : null,
    fullPerMin: secs >= 20 ? ((cur.gc.full - base.gc.full) * 60) / secs : null,
    threadsThen: cur.t - first.t >= 5 * 60e3 ? first.threads.live : null,
    oldFloor: floorNow, oldFloorThen: floorThen,
    heapPeak: Math.max(...hist.map((h) => h.heap.used)), span: cur.t - first.t,
  };
}

// ---- what it means ----
const fmt = (b) => (b >= 1024 * MB ? `${(b / (1024 * MB)).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.round(b / MB)} MB`);
const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : 0);
// One JVM: { lv: ok|warn|bad, say, notes[], offHeap, tips[] }. rss: the process's memory (from ps).
function judge(r, x, rss) {
  const notes = [], tips = [];
  let lv = 'ok', say;
  const max = r.heap.max, usedPct = pct(r.heap.used, max);
  const oldPct = r.old && r.old.max ? pct(x && x.oldFloor != null ? x.oldFloor : r.old.used, r.old.max) : null;
  // off-heap: what the process holds beyond the heap it has reserved (-Xmx limits only the heap)
  const offHeap = rss > 0 ? Math.max(0, rss - r.heap.committed) : null;
  if (x && x.gcPct != null && x.gcPct >= 15 && usedPct >= 85) {
    lv = 'bad';
    say = `Out of heap: it spends ${Math.round(x.gcPct)}% of its time collecting garbage, and the heap is ${usedPct}% full.`;
    tips.push(`It will soon slow to a crawl or fail with OutOfMemoryError. Restart it, or give it a bigger heap (-Xmx${Math.ceil((max * 1.5) / (256 * MB)) * 256}m).`);
  } else if (oldPct != null && oldPct >= 85 && r.old.max >= 64 * MB) {
    lv = 'warn';
    say = `Even after garbage collection its old generation stays ${oldPct}% full.`;
    tips.push('Long-lived objects fill the heap. If this keeps rising, it is a leak: a class histogram shows what they are.');
  } else if (x && x.survived && x.survived.to - x.survived.from > 64 * MB && x.survived.to > x.survived.from * 1.3) {
    lv = 'warn';
    say = `What survives garbage collection keeps growing: +${fmt(x.survived.to - x.survived.from)} over ${x.survived.n} clean-ups in the last ${Math.max(1, Math.round(x.span / 60e3))} minutes.`;
    tips.push('That is how a heap leak looks. Take a class histogram twice, a few minutes apart, and see which class grows.');
  } else if (r.threads.live > 1000 || (x && x.threadsThen != null && r.threads.live - x.threadsThen > 100 && r.threads.live > x.threadsThen * 1.5)) {
    lv = 'warn';
    say = x && x.threadsThen != null && r.threads.live > x.threadsThen * 1.5 ? `Its thread count keeps climbing: ${x.threadsThen} → ${r.threads.live} in a few minutes.` : `It runs ${r.threads.live} threads.`;
    tips.push('Often a thread pool or client that is created again and again and never shut down. A thread dump groups them by name.');
  } else if (x && !x.survived && x.oldFloor != null && x.oldFloorThen != null && x.oldFloor - x.oldFloorThen > 64 * MB && x.oldFloor > x.oldFloorThen * 1.3) {
    say = `Its long-lived memory keeps growing: +${fmt(x.oldFloor - x.oldFloorThen)} in 10 minutes. It hasn't been cleaned up in that time, so this is usually normal.`;
    tips.push('It may be a leak or only rubbish not collected yet. Run GC on this page cleans it now: if most of it stays, take a class histogram twice and see which class grows.');
  } else {
    say = `Healthy: heap ${fmt(r.heap.used)} of ${fmt(max)}${x && x.gcPct != null ? `, garbage collection ${x.gcPct < 1 ? 'under 1' : Math.round(x.gcPct)}% of the time` : ''}.`;
  }
  if (x && x.fullPerMin >= 1) notes.push(`${Math.round(x.fullPerMin)} full garbage collection${x.fullPerMin >= 1.5 ? 's' : ''} a minute: each one pauses the whole app.`);
  if (offHeap != null && offHeap > 300 * MB && offHeap > rss * 0.4)
    notes.push(`Only ${fmt(r.heap.committed)} of its ${fmt(rss)} is heap. The rest is outside it (metaspace ${fmt(r.meta.committed)} for ${r.classes.toLocaleString('en-US')} classes, stacks for ${r.threads.live} threads, compiled code and buffers), and -Xmx doesn't limit it.`);
  // a limit much bigger than it ever needs: the JVM grows into it, and a smaller one is cheaper for everything else
  if (lv === 'ok' && x && x.span >= 8 * 60e3 && max >= 1024 * MB && x.heapPeak < max * 0.3) {
    const fit = Math.max(256, Math.ceil((x.heapPeak * 2) / (128 * MB)) * 128);
    tips.push(`Its heap never went above ${fmt(x.heapPeak)} in 10 minutes, but it may grow to ${fmt(max)}. -Xmx${fit}m would leave the rest for other apps.`);
  }
  return { lv, say, notes, tips, offHeap, usedPct, oldPct };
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

module.exports = { parsePerfData, reading, appName, rates, judge, summarizeThreads, parseHistogram, fmt, HIST_MS };
