// Java: the hsperfdata reader and what Brynfort makes of it (lib/jvm.js), plus the server's jcmd guard rails.
const test = require('node:test');
const assert = require('node:assert');
const J = require('../lib/jvm.js');
const { loadServer } = require('./helpers.js');

const MB = 2 ** 20;
// a hsperfdata file (format 2.0) in memory: numbers ('J') and strings ('B' vectors)
function perfFile(counters, { le = true, major = 2 } = {}) {
  const entries = Object.entries(counters).map(([name, v]) => {
    const nameB = Buffer.from(name + '\0', 'latin1');
    const data = typeof v === 'string' ? Buffer.concat([Buffer.from(v, 'utf8'), Buffer.alloc(1)]) : Buffer.alloc(8);
    if (typeof v !== 'string') le ? data.writeBigInt64LE(BigInt(v)) : data.writeBigInt64BE(BigInt(v));
    const dataOff = 20 + nameB.length + ((8 - ((20 + nameB.length) % 8)) % 8);
    const e = Buffer.alloc(dataOff + data.length + ((8 - (data.length % 8)) % 8));
    const w = (o, x) => (le ? e.writeInt32LE(x, o) : e.writeInt32BE(x, o));
    w(0, e.length); w(4, 20); w(8, typeof v === 'string' ? data.length : 0); e[12] = (typeof v === 'string' ? 'B' : 'J').charCodeAt(0); w(16, dataOff);
    nameB.copy(e, 20); data.copy(e, dataOff);
    return e;
  });
  const body = Buffer.concat(entries), head = Buffer.alloc(32);
  head.writeUInt32BE(0xcafec0c0, 0); head[4] = le ? 1 : 0; head[5] = major; head[7] = 1;
  const w = (o, x) => (le ? head.writeInt32LE(x, o) : head.writeInt32BE(x, o));
  w(8, 32 + body.length); w(24, 32); w(28, entries.length);
  return Buffer.concat([head, body]);
}
const G1 = (o = {}) => ({
  'sun.os.hrt.frequency': 1e9, 'sun.gc.policy.name': 'GarbageFirst', 'sun.rt.javaCommand': 'org.springframework.boot.loader.launch.JarLauncher --server.port=8080',
  'java.property.java.version': '21.0.5', 'sun.gc.generation.0.name': 'young', 'sun.gc.generation.0.capacity': 200 * MB, 'sun.gc.generation.0.maxCapacity': 512 * MB,
  'sun.gc.generation.0.space.0.used': 60 * MB, 'sun.gc.generation.0.space.1.used': 0, 'sun.gc.generation.0.space.2.used': 10 * MB,
  'sun.gc.generation.1.name': 'old', 'sun.gc.generation.1.capacity': 200 * MB, 'sun.gc.generation.1.maxCapacity': 512 * MB, 'sun.gc.generation.1.space.0.used': 150 * MB,
  'sun.gc.metaspace.used': 80 * MB, 'sun.gc.metaspace.capacity': 90 * MB, 'java.threads.live': 50, 'java.threads.daemon': 40, 'java.threads.livePeak': 55,
  'java.cls.loadedClasses': 12000, 'java.cls.unloadedClasses': 0,
  'sun.gc.collector.0.name': 'G1 young collection pauses', 'sun.gc.collector.0.invocations': 100, 'sun.gc.collector.0.time': 2e9,
  'sun.gc.collector.1.name': 'G1 full collection pauses', 'sun.gc.collector.1.invocations': 1, 'sun.gc.collector.1.time': 3e8,
  'sun.gc.collector.2.name': 'G1 concurrent cycle pauses', 'sun.gc.collector.2.invocations': 7, 'sun.gc.collector.2.time': 1e8, ...o,
});

test('parsePerfData reads numbers and strings, either byte order; refuses other files', () => {
  for (const le of [true, false]) {
    const c = J.parsePerfData(perfFile({ 'java.threads.live': 42, 'sun.rt.javaCommand': 'demo.Main arg' }, { le }));
    assert.deepStrictEqual(c, { 'java.threads.live': 42, 'sun.rt.javaCommand': 'demo.Main arg' });
  }
  assert.strictEqual(J.parsePerfData(Buffer.from('not a perf file at all, really not it')), null);
  assert.strictEqual(J.parsePerfData(perfFile({ a: 1 }, { major: 1 })), null);
  const cut = perfFile({ 'java.threads.live': 42, 'java.threads.daemon': 9 }); // a torn read: stops, doesn't throw
  assert.doesNotThrow(() => J.parsePerfData(cut.subarray(0, cut.length - 10)));
});

test('reading: G1 heap limit is the heap, not the sum; concurrent pauses count as time', () => {
  const r = J.reading(J.parsePerfData(perfFile(G1())), 1000);
  assert.deepStrictEqual(r.heap, { used: 220 * MB, committed: 400 * MB, max: 512 * MB });
  assert.deepStrictEqual(r.old, { used: 150 * MB, max: 512 * MB });
  assert.deepStrictEqual(r.gc, { young: 100, full: 1, pauseMs: 2400, fullMs: 300 });
  assert.deepStrictEqual(r.threads, { live: 50, daemon: 40, peak: 55, started: 0 });
  assert.strictEqual(r.classes, 12000);
  // Parallel GC: young + old limits add up
  const p = J.reading(J.parsePerfData(perfFile(G1({ 'sun.gc.policy.name': 'ParNew:PSParallelCompact' }))), 1000);
  assert.strictEqual(p.heap.max, 1024 * MB);
  assert.strictEqual(J.reading({}, 0), null);
});

test('appName: main class, jar, source file, Spring launcher', () => {
  assert.strictEqual(J.appName('com.acme.shop.ShopApiApplication --x'), 'ShopApiApplication');
  assert.strictEqual(J.appName('/Users/me/app/build/libs/shop-api-0.1.jar'), 'shop-api-0.1.jar');
  assert.strictEqual(J.appName('jdk.compiler/com.sun.tools.javac.launcher.Main Busy.java'), 'Busy.java');
  assert.strictEqual(J.appName('org.springframework.boot.loader.launch.JarLauncher'), 'launch.JarLauncher');
  assert.strictEqual(J.appName(''), 'Java');
});

// readings every 5 s for `mins` minutes, with the heap and GC moving as asked
function series(mins, f) {
  const out = [];
  for (let i = 0; i <= mins * 12; i++) out.push({ t: i * 5000, ...f(i) });
  return out;
}
const R = (heapUsed, max, pauseMs, opt = {}) => ({ heap: { used: heapUsed, committed: max * 0.9, max }, old: { used: opt.old ?? heapUsed * 0.8, max }, meta: { used: 50 * MB, committed: 60 * MB },
  threads: { live: opt.threads ?? 40, daemon: 30, peak: 60 }, classes: 9000, gc: { young: opt.young ?? 0, full: opt.full ?? 0, pauseMs } });

test('judge: healthy, out of heap, old generation full, a heap leak, a thread leak', () => {
  let h = series(2, (i) => R(200 * MB, 512 * MB, i * 10)), x = J.rates(h);
  let j = J.judge(h.at(-1), x, 400 * MB);
  assert.strictEqual(j.lv, 'ok'); assert.match(j.say, /^Healthy: heap 200 MB of 512 MB, garbage collection under 1% of the time/);

  h = series(2, (i) => R(500 * MB, 512 * MB, i * 1500, { full: i })); x = J.rates(h); // 30% of the time in GC, full heap
  j = J.judge(h.at(-1), x, 700 * MB);
  assert.strictEqual(j.lv, 'bad'); assert.match(j.say, /Out of heap: it spends 30% of its time/); assert.match(j.tips[0], /-Xmx768m/);
  assert.ok(j.notes.some((n) => /12 full garbage collections a minute/.test(n)));

  h = series(2, (i) => R(470 * MB, 512 * MB, i * 10, { old: 460 * MB })); x = J.rates(h);
  assert.match(J.judge(h.at(-1), x, 700 * MB).say, /old generation stays 90% full/);

  h = series(10, (i) => R(150 * MB + i * MB, 2048 * MB, i * 10, { old: 100 * MB + i * MB })); x = J.rates(h); // +120 MB survives GC in 10 min
  assert.match(J.judge(h.at(-1), x, 900 * MB).say, /keeps growing: \+\d+ MB in 10 minutes/);

  h = series(6, (i) => R(200 * MB, 512 * MB, i * 10, { threads: 40 + i * 3 })); x = J.rates(h);
  assert.match(J.judge(h.at(-1), x, 600 * MB).say, /thread count keeps climbing: 40 → 256/);
});

test('judge: memory outside the heap, and a heap limit far bigger than needed', () => {
  const h = series(10, () => R(300 * MB, 4096 * MB, 0)), x = J.rates(h);
  h.at(-1).heap.committed = 600 * MB;
  const j = J.judge(h.at(-1), x, 1.5 * 1024 * MB);
  assert.ok(j.notes.some((n) => /^Only 600 MB of its 1.5 GB is heap/.test(n)), j.notes.join('\n'));
  assert.ok(j.tips.some((t) => /never went above 300 MB .* -Xmx640m/.test(t)), j.tips.join('\n'));
});

test('summarizeThreads and parseHistogram read jcmd output', () => {
  const dump = ['"main" #1 prio=5', '   java.lang.Thread.State: RUNNABLE', '', '"http-nio-8080-exec-1" #30 daemon', '   java.lang.Thread.State: WAITING (parking)', '',
    '"http-nio-8080-exec-2" #31 daemon', '   java.lang.Thread.State: WAITING (parking)', '', '"GC Thread#0" os_prio=31', '', 'Found one Java-level deadlock:'].join('\n');
  const t = J.summarizeThreads(dump);
  assert.strictEqual(t.total, 4);
  assert.deepStrictEqual(t.states, { RUNNABLE: 1, WAITING: 2 });
  assert.deepStrictEqual(t.groups[0], { name: 'http-nio-N-exec-N', n: 2 });
  assert.strictEqual(t.deadlock, true);
  const hist = ' num     #instances         #bytes  class name (module)\n-------------------------------------------------------\n   1:         18095      174900648  [B (java.base@21.0.9)\n   2:          3315         398896  java.lang.Class (java.base@21.0.9)\n   3:            12            960  [Lcom.acme.Order;\n';
  assert.deepStrictEqual(J.parseHistogram(hist), [{ instances: 18095, bytes: 174900648, cls: 'byte[]' }, { instances: 3315, bytes: 398896, cls: 'java.lang.Class' }, { instances: 12, bytes: 960, cls: 'com.acme.Order[]' }]);
});

test('server: jcmd only for a JVM Brynfort found; jcmd from the JVM\'s own JDK', async () => {
  const S = loadServer('jvm');
  S.setSnapshot({ jvms: [] });
  assert.match((await S.jvmTool(process.pid, 'threads')).msg, /isn't running any more/);
  assert.strictEqual(S.isJava({ command: '/Library/Java/JavaVirtualMachines/x.jdk/Contents/Home/bin/java -jar app.jar' }), true);
  assert.strictEqual(S.isJava({ command: 'java -cp . Main' }), true);
  assert.strictEqual(S.isJava({ command: '/usr/bin/jcmd 123 Thread.print' }), false);
  assert.strictEqual(S.isJava({ command: 'node server.js --javascript' }), false);
  assert.strictEqual(S.jcmdFor('/nonexistent/jdk/bin/java -jar x.jar') === '/nonexistent/jdk/bin/jcmd', false);
});
