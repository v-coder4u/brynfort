// Java: right numbers for every collector (11 real counter files), unknown never 0 or healthy, growth only when proved, and helpers left alone while they build.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const J = require('../lib/jvm.js'), K = require('../lib/java/kinds.js'), B = require('../lib/java/builds.js');
const { loadServer } = require('./helpers.js');
const S = loadServer('java', { notify: false, checkUpdates: false }), MB = 2 ** 20, GB = 2 ** 30, MIN = 6e4;
const real = (f) => J.parsePerfData(fs.readFileSync(path.join(__dirname, 'java', `${f}.hsperf`)));

test('11 real JVMs, started with -Xmx64m: the limit is 64 MB for all, and what a collector doesn\'t say is null', () => {
  const want = { 'jdk26-g1': ['G1', 74, 0, 14, 1], 'jdk26-parallel': ['Parallel', 52, 1, null, 1], 'jdk26-serial': ['Serial', 29, 2, null, 1], 'jdk26-zgc': ['ZGC', null, null, null, 1], 'jdk26-shenandoah': ['Shenandoah', null, null, null, 0], 'jdk26-shenandoah-generational': ['Shenandoah', null, null, null, 0],
    'jdk26-epsilon': ['Epsilon', null, null, null, 0], 'jdk8-g1': ['G1', 24, 0, null, 1], 'jdk8-parallel': ['Parallel', 30, 3, null, 1], 'jdk8-serial': ['Serial', 15, 2, null, 1], 'jdk8-cms': ['CMS', 15, null, 3, 1] };
  assert.equal(fs.readdirSync(path.join(__dirname, 'java')).length, Object.keys(want).length);
  for (const [f, w] of Object.entries(want)) { const r = J.reading(real(f), 1); assert.equal(Math.round(r.heap.max / MB), 64, f); assert.deepEqual([r.collector, r.gc.young, r.gc.full, r.gc.cycles, r.old ? 1 : 0], w, f); }
  assert.ok(J.reading(real('jdk26-shenandoah'), 1).gc.pauseMs < 40, 'only real stops, not the work beside the app'); assert.equal(J.reading(real('jdk26-g1'), 1).classes, 1123, 'with the shared ones');
});
test('numbers that aren\'t there are said as unknown', () => {
  const c = real('jdk26-g1'), without = (re) => Object.fromEntries(Object.entries(c).filter(([k]) => !re.test(k)));
  assert.equal(J.reading(without(/generation/), 1).unread, 'bad-counters'); assert.equal(J.reading(without(/threads\.live$/), 1).unread, 'bad-counters'); assert.equal(J.reading({ ...c, 'java.property.java.vm.name': 'Eclipse OpenJ9 VM' }, 1).unread, 'not-hotspot');
  const u = J.unread('no-counters', 640 * MB); assert.equal(u.say.slice(0, 24), 'Running and using 640 MB'); assert.match(u.say, /heap is unknown/); assert.notEqual(u.lv, 'ok');
  const odd = J.reading({ ...without(/collector|policy/) }, 1); assert.equal(odd.collector, ''); assert.equal(odd.gc.pauseMs, null); const j = J.judge(odd, { ...J.rates([odd]), span: 6e5 }, 0); assert.equal(j.state, 'partial'); assert.match(j.say, /pauses to clean up is unknown/); assert.doesNotMatch(JSON.stringify(j), /Healthy/);
});
test('from its options only yes or no is kept', () => {
  const c = { ...real('jdk26-g1'), 'java.rt.vmArgs': '-Xmx64m -Xrs -Dspring.datasource.password=synthetic-pw-88 -agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=*:5005 -XX:+DisableExplicitGC' }, r = J.reading(c, 1);
  assert.deepEqual([r.noQuit, r.noAttach, r.noAsk, r.debug], [true, false, true, '5005']); assert.doesNotMatch(JSON.stringify(r), /synthetic-pw/);
});

// ---------- made-up runs: readings every 5 s, G1 or Parallel ----------
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
// live(min) → MB that really stay. Rubbish piles up on it until a clean-up, every `every` minutes
function run({ mins = 90, live, every = 5, max = 4096, collector = 'Parallel', each = () => {} }) {
  let st = null, full = 0, cycles = 0, rub = 0; const step = 10, start = -5 * MIN;
  for (let t = 0; t <= mins * MIN; t += step * 1000) {
    const m = t / MIN; rub += (60 / every) * (step / 60) * (0.5 + rnd()); let clean = false;
    if (rub > 60 * (0.8 + 0.4 * rnd())) { clean = true; rub = collector === 'G1' ? 25 * rnd() : 0; if (collector === 'G1') cycles++; else full++; }
    const old = Math.min(max, live(m) * (0.98 + 0.04 * rnd()) + (clean && collector === 'G1' ? 30 : 0) + rub) * MB;
    st = J.track(st, { t, startedAt: start, collector, heap: { used: old + 40 * MB, committed: old + 200 * MB, max: max * MB }, old: { used: old, max: max * MB }, meta: { used: 9 * MB, committed: 9 * MB }, threads: { live: 40, daemon: 1, peak: 41 }, classes: 9, gc: { young: Math.floor(t / 1e4), full, cycles: collector === 'G1' ? cycles : null, pauseMs: t / 1000, fullMs: 0 } });
    const j = J.judge(st.hist.at(-1), J.rates(st.hist, st.points), 0); each(j, m); if (j.lv !== 'ok') return { min: m, say: j.say };
  }
  return null;
}
test('1,000 healthy runs: warming up, caches that fill, waves of work. None is called growth', () => {
  const shapes = [() => { const a = 150 + 300 * rnd(); return () => a; }, () => { const a = 100 + 200 * rnd(), b = 200 + 600 * rnd(), k = 3 + 12 * rnd(); return (m) => a + b * (1 - Math.exp(-(m + 5) / k)); }, () => { const a = 200 + 200 * rnd(), b = 60 + 200 * rnd(), k = 20 + 60 * rnd(), s = 7 * rnd(); return (m) => a + b * (1 + Math.sin(m / k * 6.28 + s)); }, () => { const a = 150, b = 100 + 500 * rnd(), at = 5 + 60 * rnd(); return (m) => (m < at ? a : a + b); }];
  const wrong = []; for (let i = 0; i < 1000; i++) { const r = run({ live: shapes[i % 4](), every: 2 + 8 * rnd(), collector: i % 8 < 4 ? 'G1' : 'Parallel', mins: 90 }); if (r) wrong.push([i % 4, Math.round(r.min), r.say]); }
  assert.equal(wrong.length, 0, `${wrong.length} wrong: ${JSON.stringify(wrong.slice(0, 5))}`);
});
test('a very long command doesn\'t hold up the guard', () => {
  for (const c of ['mvn '.repeat(4e4), './gradlew -q '.repeat(2e4), 'npm run '.repeat(3e4), '/'.repeat(2e5)]) { const t = Date.now(); S.heavyOf(c); assert.ok(Date.now() - t < 200, `${c.slice(0, 12)}: ${Date.now() - t} ms`); }
});
test('a leak of 25 MB and of 8 MB a minute is found, and called possible', () => {
  for (const collector of ['G1', 'Parallel']) for (const speed of [25, 8]) { let j; const r = run({ live: (m) => 200 + speed * m, max: 8192, collector, mins: 120, each: (x) => { j = x; } }); assert.ok(r && r.min >= 45 && r.min < 90, `${collector} ${speed}: ${JSON.stringify(r)}`); assert.match(r.say, /More stays after each clean-up/); assert.match(j.tips[0], /filling cache or a possible leak/); assert.doesNotMatch(JSON.stringify(j), /is a leak|how a heap leak looks/); }
});
test('growth needs proof: nothing before a clean-up, after a sleep, for Shenandoah, a helper or an IDE', () => {
  const pts = [0, 15, 30, 45, 60].map((m, i) => ({ t: m * MIN, used: (200 + i * 80) * MB })); assert.equal(J.growth(pts).n, 5); assert.equal(J.growth(pts.slice(0, 3)), null); assert.equal(J.growth(pts.map((p) => ({ ...p, warm: true }))), null); assert.equal(J.growth(pts.map((p) => ({ ...p, t: p.t / 3 }))), null);
  const r = J.reading(real('jdk26-g1'), 1), x = { span: 6e5, growth: J.growth(pts) }; assert.equal(J.judge(r, x, 0, {}).lv, 'warn'); assert.equal(J.judge(r, x, 0, { ide: true }).lv, 'ok'); assert.equal(J.judge(r, x, 0, { build: true }).lv, 'ok');
  let st = J.track(null, { ...r, t: 0 }); st.points = pts.slice(); st = J.track(st, { ...r, t: 5000 }); assert.equal(st.points.length, 5); st = J.track(st, { ...r, t: 9e5 }); assert.equal(st.points.length, 0, 'it slept'); st = J.track(st, { ...r, t: 905e3, startedAt: 9 }); assert.equal(st.hist.length, 1, 'another JVM');
});
test('out of heap: three looks in a row, and an IDE isn\'t told to restart', () => {
  const r = J.reading(real('jdk26-parallel'), 1), at = (i, used) => ({ ...r, startedAt: -9e5, t: i * 5000, heap: { ...r.heap, used: used * MB }, gc: { ...r.gc, pauseMs: i * 1500 } }), j = (l, k) => J.judge(l.at(-1), J.rates(l), 0, k), full = [...Array(14)].map((_, i) => at(i, 62));
  assert.equal(j(full).lv, 'bad'); assert.match(j(full).say, /paused 30% of the last minute to clean up, and its heap is 97% full/); assert.notEqual(j([...full, at(14, 20), at(15, 62)]).lv, 'bad'); assert.equal(j(full, { ide: true }).lv, 'warn'); assert.doesNotMatch(JSON.stringify(j(full, { ide: true })), /Restart it/); assert.doesNotMatch(JSON.stringify(j(full.slice(0, 3))), /"bad"/);
});

test('which program: the main class or jar, as a whole word', () => {
  const k = (w, l) => K.kindOf(w, l).kind, L = (c) => K.kindOfLine(c), java = '/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home/bin/java';
  assert.equal(k('org.springframework.boot.loader.launch.JarLauncher'), 'spring'); assert.equal(k('com.acme.JarLauncher'), ''); assert.equal(k('kafka.Kafka'), 'kafka'); assert.equal(k('com.acme.KafkaApp'), ''); assert.equal(k('/opt/jenkins.war'), 'jenkins'); assert.equal(k('/opt/jenkins-cli.jar'), '');
  assert.equal(k('org.codehaus.plexus.classworlds.launcher.Launcher', '-Dmaven.home=/x'), 'maven'); assert.equal(k('org.codehaus.plexus.classworlds.launcher.Launcher', ''), '');
  assert.equal(L(`${java} -Xmx2g -cp /g/gradle-launcher-8.7.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.7`).helper, true); assert.equal(L(`${java} -jar /work/gradle-daemon-ui/app.jar`).kind, ''); assert.equal(L(`${java} -jar /p/kotlin-daemon-ui/app.jar`).helper, false); assert.equal(L(`${java} -cp /g/lib/gradle-launcher-8.7.jar com.acme.Shop`).kind, '');
  assert.equal(L('/Applications/IntelliJ IDEA CE.app/Contents/MacOS/idea').name, 'IntelliJ IDEA'); assert.equal(L('/Applications/Android Studio.app/Contents/MacOS/studio').ide, true); assert.equal(L('/Applications/PyCharm.app/Contents/MacOS/pycharm').name, 'PyCharm');
  for (const c of [`${java} -jar a.jar`, 'java -cp . Main', '/My Apps/jdk/bin/java -jar x.jar']) assert.equal(K.isJavaLine(c), true, c); for (const c of ['vim /Library/x.jdk/release', 'grep java', 'node server.js --java', '/usr/bin/jcmd 1 Thread.print', '/usr/bin/less /usr/bin/java']) assert.equal(K.isJavaLine(c), false, c);
  assert.equal(K.appName('/My Apps/shop api.jar --x'), 'shop api.jar'); assert.equal(S.classify(`${java} -jar /work/gradle-daemon-ui/app.jar`), 'Java / Spring'); assert.equal(S.classify(`${java} -cp x org.jetbrains.kotlin.daemon.KotlinCompileDaemon`), 'Build daemons');
});

// ---------- build helpers ----------
const T0 = Date.now(), DAEMON = '/j/bin/java -Xmx2g -cp /g/gradle-8.10/lib/gradle-launcher-8.10.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.10', row = (pid, command, o = {}) => ({ pid, ppid: 1, mine: true, name: 'java', rss: 900 * MB, cpu: 0, etime: '10:00', born: [T0 - 6e5, T0 - 6e5], group: 'Build daemons', command, ...o });
test('a helper is quiet only after 5 minutes without a sign of work', () => {
  const seen = new Map(), at = (min, ...l) => { for (let t = (at.t ?? -1) + 1; t <= min * 6; t++) { B.follow(seen, l, T0 + t * 1e4); at.t = t; } return B.view(seen, T0 + min * MIN)[0]?.state; };
  assert.equal(at(1, row(9, DAEMON)), 'unknown'); assert.equal(at(4, row(9, DAEMON)), 'unknown'); assert.equal(at(5, row(9, DAEMON)), 'quiet'); assert.equal(at(6, row(9, DAEMON, { cpu: 40 })), 'busy'); assert.equal(at(9, row(9, DAEMON)), 'unknown'); assert.equal(at(12, row(9, DAEMON)), 'quiet');
  assert.equal(at(13, row(9, DAEMON), row(10, '/j/bin/java -cp w.jar worker.org.gradle.process.internal.worker.GradleWorkerMain', { ppid: 9 })), 'busy'); assert.equal(at(20, row(9, DAEMON)), 'quiet'); assert.equal(at(21, row(9, DAEMON), row(11, '/j/bin/java -cp gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain build', { ppid: 5 })), 'busy');
  B.follow(seen, [row(9, DAEMON)], T0 + 60 * MIN); assert.equal(B.view(seen, T0 + 60 * MIN)[0].state, 'unknown', 'the computer slept: nobody watched'); assert.equal(B.view(seen, T0)[0].name, 'Gradle 8.10 build helper');
  assert.match(B.whySeveral([{ kind: 'gradle', version: '8.7' }, { kind: 'gradle', version: '8.10' }]), /different Gradle versions/); assert.match(B.whySeveral([{ kind: 'gradle' }, { kind: 'gradle' }]), /can't be seen from here/); assert.equal(B.whySeveral([{ kind: 'gradle' }]), '');
});
test('Stop looks again: a helper that builds now is left alone, by its own button and by "stop all"', async (t) => {
  const H = S._stopHooks, was = { ...H }, now = Date.now(), quiet = (p) => S.BUILD_SEEN.set(p.pid, { p, k: K.kindOfLine(p.command), since: now - 9 * MIN, busyAt: null, last: now }); t.after(() => { Object.assign(H, was); S.BUILD_SEEN.clear(); });
  const p = row(2 ** 31 - 3, DAEMON); let l = [p]; H.list = async () => l; quiet(p); l = [{ ...p, cpu: 60 }]; assert.match((await S.stopHelper(p.pid)).msg, /working now, so it was left alone/); quiet(p); l = [{ ...p, cpu: 60 }]; const g = await S.killGroup('Build daemons'); assert.equal(g.ok, false); assert.match(g.msg, /No build helper was stopped. 1 was left alone/);
  quiet(p); l = [{ ...p, born: [now, now] }]; assert.match((await S.stopHelper(p.pid)).msg, /isn't running any more/); S.BUILD_SEEN.clear(); assert.equal((await S.stopHelper(p.pid)).ok, false);
});

// ---------- jcmd ----------
test('jcmd: never from a project, and only from where JDKs are installed', () => {
  const D = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-jcmd-'))), put = (d, mode = 0o755) => { fs.mkdirSync(path.join(D, d, 'bin'), { recursive: true }); fs.writeFileSync(path.join(D, d, 'bin/jcmd'), '#!/bin/sh\n', { mode }); fs.chmodSync(path.join(D, d, 'bin/jcmd'), mode); return path.join(D, d); }, home = process.env.JAVA_HOME; delete process.env.JAVA_HOME;
  try { const proj = put('proj/jdk'), good = put('jdks/21'), loose = put('jdks/loose', 0o777), at = [path.join(D, 'jdks') + '/']; assert.equal(S.jcmdFor(proj), null); assert.equal(S.jcmdFor(proj, at), null); assert.equal(S.jcmdFor(good, at), path.join(good, 'bin/jcmd')); assert.equal(S.jcmdFor(path.join(good, 'jre'), at), path.join(good, 'bin/jcmd'), 'Java 8 runs from jre'); assert.equal(S.jcmdFor(loose, at), null);
    fs.symlinkSync(proj, path.join(D, 'jdks/link')); assert.equal(S.jcmdFor(path.join(D, 'jdks/link'), at), null, 'a link out of there'); assert.equal(S.jcmdFor('', at), null); } finally { if (home) process.env.JAVA_HOME = home; fs.rmSync(D, { recursive: true, force: true }); }
});
test('the tools ask only the same JVM, and not one that would end or ignores it', async (t) => {
  const H = S._stopHooks, V = S._jvmHooks, was = [{ ...H }, { ...V }], p = row(2 ** 31 - 4, '/j/bin/java -jar shop.jar'), r = { ...J.reading(real('jdk26-g1'), 1), startedAt: 5 }; t.after(() => { Object.assign(H, was[0]); Object.assign(V, was[1]); S.JVM_HIST.clear(); S.setSnapshot({ jvms: [] }); });
  S.setSnapshot({ jvms: [{ pid: p.pid, name: 'shop', startedAt: 5 }] }); S.JVM_HIST.set(p.pid, { p, hist: [r], points: [], low: null, hold: 0 }); let list = [p], now = r, ran = [], out = { ok: true, out: 'Command executed successfully', err: '' }; H.list = async () => list; V.read = async () => now; V.jcmd = () => '/jdk/bin/jcmd'; V.run = async (f, a) => { ran.push(a); return out; };
  assert.match((await S.jvmTool(p.pid, 'gc')).msg, /shop cleaned up: heap (\d+ MB) → \1/); assert.deepEqual(ran, [[String(p.pid), 'GC.run']]); assert.ok(S.JVM_HIST.get(p.pid).hold > Date.now());
  const no = async (re, tool = 'gc') => { const x = await S.jvmTool(p.pid, tool); assert.equal(x.ok, false); assert.match(x.msg, re); assert.equal(ran.length, 1); };
  now = { ...r, noQuit: true }; await no(/-Xrs, and asking could end it/, 'threads'); now = { ...r, noAsk: true }; await no(/ignores this/); now = { ...r, startedAt: 6 }; await no(/isn't running any more/); now = r; list = [{ ...p, born: [T0, T0] }]; await no(/isn't running any more/); list = [p]; await no(/Unknown tool/, 'constructor');
  out = { ok: false, out: '', err: 'Picked up JAVA_TOOL_OPTIONS: -Dx.password=synthetic-pw-1\ncom.sun.tools.attach.AttachNotSupportedException: no' }; const f = await S.jvmTool(p.pid, 'threads'); assert.match(f.msg, /^jcmd failed: com\.sun/); assert.doesNotMatch(f.msg, /synthetic/); out = { ok: true, out: '1:\n', err: '' }; assert.match((await S.jvmTool(p.pid, 'gc')).msg, /didn't confirm/);
});

test('the card: Java that can\'t be read is counted, not called healthy; only quiet helpers get a button', () => {
  const card = require('../lib/stacks/index.js').javaCard, un = { pid: 1, name: 'Java program', rss: 640 * MB, ...J.unread('no-counters', 640 * MB) };
  const c = card([un], true); assert.equal(c.unread, true); assert.match(c.say, /1 Java program running, 1 not readable/); assert.doesNotMatch(JSON.stringify(c), /healthy|"0 MB/i); assert.match(card([], true).say, /No Java program was found/);
  const h = (pid, state) => ({ pid, kind: 'gradle', name: 'Gradle 8.7 build helper', rss: GB, state, min: 9, say: 'x' }), d = card([], true, [h(2, 'quiet'), h(3, 'busy'), h(4, 'unknown')], 'They can\'t be shared.'); assert.deepEqual(d.items.filter((i) => i.fix).map((i) => i.fix.id), ['helper:2']); assert.match(JSON.stringify(d), /3 build helpers hold 3 GB/);
});
test('Gradle counts as heavy when it builds, not when it is only asked or stopped', () => {
  const heavy = (c) => S.HEAVY.find(([re]) => re.test(c))?.[1] || null;
  for (const c of ['./gradlew build', 'gradle', 'cd app && ./gradlew test --info', 'JAVA_HOME=/x ./gradlew assemble', "bash -c './gradlew build'", '/w/shop/gradlew -q bootJar', './gradlew --offline build']) assert.equal(heavy(c), 'a Gradle build', c);
  for (const c of ['./gradlew --stop', './gradlew --version', 'gradle tasks', './gradlew -q projects', 'cat gradlew', 'git add gradlew', 'chmod +x ./gradlew', 'ls gradle', './gradlew --status 2>&1']) assert.equal(heavy(c), null, c);
  assert.equal(heavy('mvnd verify'), 'a Maven build'); assert.equal(heavy('mvnd --stop'), null); assert.equal(heavy('mvn -B deploy'), 'a Maven build'); assert.equal(heavy('mvn quarkus:dev'), 'a Quarkus app');
});
test('a dead JVM\'s file is not taken for a new process', async () => {
  const dir = path.join(os.tmpdir(), `hsperfdata_${os.userInfo().username}`); let made = false; try { fs.mkdirSync(dir, { mode: 0o700 }); made = true; } catch {} const pid = 2 ** 31 - 5, f = path.join(dir, String(pid)); fs.copyFileSync(path.join(__dirname, 'java/jdk26-g1.hsperf'), f); const began = J.reading(real('jdk26-g1'), 1).startedAt;
  try { const p = (born) => [{ ...row(pid, '/j/bin/java -jar shop.jar'), born: [born, born] }], now = Date.now(); S.JVM_HIST.clear(); const old = await S.jvmSample(p(began + 9e5), [], now); assert.equal(old[0].unread, true); assert.equal(old[0].state, 'no-counters'); const ok = await S.jvmSample(p(began - 500), [], now); assert.equal(ok[0].heap.max, 64 * MB); assert.equal(ok[0].state, 'starting'); } finally { fs.rmSync(f, { force: true }); if (made) try { fs.rmdirSync(dir); } catch {} }
});

// ---------- which Java, and what a project asks for ----------
const JD = require('../lib/java/jdks.js');
test('the Java versions here: read from their own file, each once, by any name', (t) => {
  const D = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-jdk-'))); t.after(() => fs.rmSync(D, { recursive: true, force: true }));
  const put = (d, text) => { fs.mkdirSync(path.join(D, d), { recursive: true }); fs.writeFileSync(path.join(D, d, 'release'), text); };
  put('.sdkman/candidates/java/21.0.9-tem', 'IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="21.0.9"\nJAVA_VERSION_DATE="2025-10-21"\nOS_ARCH="aarch64"\n'); fs.symlinkSync(path.join(D, '.sdkman/candidates/java/21.0.9-tem'), path.join(D, '.sdkman/candidates/java/current')); put('.gradle/jdks/temurin-8/jdk8/Contents/Home', 'JAVA_VERSION="1.8.0_292"\n'); put('.jdks/odd', 'nothing');
  const l = JD.installed(JD.places(D, true).filter(([, d]) => d.startsWith(D))); assert.deepEqual(l.map((j) => [j.major, j.from]), [[21, 'SDKMAN'], [8, 'Gradle']]); for (const [v, m] of [['1.8.0_292', 8], ['21.0.9+10-LTS', 21], ['26', 26], ['', null], ['latest', null], ['210', null]]) assert.equal(JD.major(v), m, v);
});
test('what a project asks for, and what it was compiled for', (t) => {
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-jp-')); t.after(() => fs.rmSync(D, { recursive: true, force: true })); const w = (f, text) => { fs.mkdirSync(path.dirname(path.join(D, f)), { recursive: true }); fs.writeFileSync(path.join(D, f), text); return JD.wanted(D); };
  assert.equal(JD.wanted(D), null); assert.equal(JD.isJavaProject(D), false); assert.deepEqual(w('pom.xml', '<properties><java.version>17</java.version></properties>'), { major: 17, file: 'pom.xml' }); assert.equal(w('pom.xml', '<java.version>${jv}</java.version>'), null, 'a variable is unknown'); assert.equal(JD.isJavaProject(D), true);
  assert.equal(w('build.gradle.kts', 'java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }').major, 21); assert.equal(w('.tool-versions', 'nodejs 22\njava temurin-25.0.1+8\n').major, 25); assert.equal(w('.sdkmanrc', '# x\njava=17.0.9-tem\n').major, 17); assert.equal(w('.java-version', '1.8\n').major, 8);
  const cls = (m) => Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, m]); assert.equal(JD.classVersion(cls(65)), 21); assert.equal(JD.classVersion(Buffer.from('not a class')), null); assert.equal(JD.compiled(D), null); w('target/classes/META-INF/versions/25/A.class', cls(69)); w('target/classes/com/acme/App.class', cls(65)); assert.equal(JD.compiled(D), 21, 'not the ones made for newer Javas');
});
test('compiled for a newer Java than it runs on is a fault; the other way round is normal', () => {
  const j = [{ version: '17.0.9', major: 17, vendor: '', from: 'Homebrew', arch: '' }], say = (p) => JD.judge(j, [{ name: 'shop', dumps: [], ...p }], (b) => `${b} B`);
  assert.match(say({ compiled: 21, runs: 17 })[0].text, /compiled for Java 21, but runs on Java 17/); assert.equal(say({ compiled: 21, runs: 17 })[0].lv, 'warn'); assert.equal(say({ compiled: 17, runs: 21 }).length, 1); assert.match(say({ wants: { major: 21, file: 'pom.xml' } })[0].text, /asks for Java 21, which wasn't found/); assert.equal(say({ wants: { major: 21, file: 'pom.xml' } })[0].lv, '');
  assert.deepEqual(JD.judge([], [{ name: 'shop', wants: { major: 21, file: 'x' }, dumps: [] }], String), [], 'no list: nothing is said to be missing'); const d = say({ dumps: [{ name: 'java_pid9.hprof', size: 5, open: true }, { name: 'b.hprof', size: 6, open: false }] }).filter((i) => /heap dump/.test(i.text)); assert.equal(d.length, 1); assert.match(d[0].sub, /passwords too/);
});
test('a debug port counts only when this JVM really listens for other devices there', (t) => {
  const H = S._dbHooks, was = H.holders; t.after(() => { H.holders = was; }); const v = { lv: 'ok', say: 'Heap 1 MB.', notes: [], tips: [] }, at = (host, pid = 7) => { H.holders = () => [{ pid, host }]; return S.withDebug(v, 7, '5005'); };
  assert.equal(at('*').lv, 'warn'); assert.match(at('*').say, /debug port 5005 takes connections from other devices/); assert.match(at('0.0.0.0').tips[0], /127\.0\.0\.1:5005/); assert.equal(at('127.0.0.1').lv, 'ok'); assert.equal(at('*', 8).lv, 'ok'); assert.equal(S.withDebug(v, 7, null), v);
});
test('a heap dump that git ignores isn\'t mentioned; another one is', async (t) => {
  const { execFileSync } = require('child_process'), D = fs.mkdtempSync(path.join(process.env.HOME && fs.existsSync(process.env.HOME) ? os.tmpdir() : os.tmpdir(), 'bf-hp-')); t.after(() => fs.rmSync(D, { recursive: true, force: true }));
  try { execFileSync('git', ['init', '-q', D], { stdio: 'ignore' }); } catch { return t.skip('git isn\'t here'); } fs.writeFileSync(path.join(D, '.gitignore'), 'old.hprof\n'); for (const f of ['old.hprof', 'java_pid4.hprof']) fs.writeFileSync(path.join(D, f), 'x');
  assert.deepEqual(JD.dumps(D).map((x) => x.name).sort(), ['java_pid4.hprof', 'old.hprof']); const ok = async (n) => (await S.repoGit(D, ['check-ignore', '-q', '--', n], 5000)).ok; assert.equal(await ok('old.hprof'), true); assert.equal(await ok('java_pid4.hprof'), false);
});
test('would another app fit: from what it uses and what is available now', () => {
  const s = (freePct) => { S.setSnapshot({ mem: { total: 8 * GB, freePct }, jvms: [{ server: 'a', name: 'shop', rss: GB }] }); return S.roomFor()?.text; }; assert.match(s(60), /would likely fit/); assert.match(s(15), /would likely not fit/); S.setSnapshot({ mem: { total: 8 * GB, freePct: -1 }, jvms: [{ server: 'a', name: 'shop', rss: GB }] }); assert.equal(S.roomFor(), null); S.setSnapshot({ jvms: [] }); assert.equal(S.roomFor(), null);
});

test('a Java server is never restarted by itself; another one well over its limit is', () => {
  const s = { id: 'a', running: true, rss: 2 * GB, capMb: 1024, growth: 30 }; assert.equal(S.restartWorthy({ ...s, top: 0.6 * GB }, { kind: 'node' }, []), false, 'the limit is for each process: four small ones are not over it'); assert.equal(S.restartWorthy({ ...s, top: 1.5 * GB }, { kind: 'node' }, []), true); assert.equal(S.restartWorthy(s, { kind: 'node' }, []), true); assert.equal(S.restartWorthy(s, { kind: 'java' }, []), false); assert.equal(S.restartWorthy(s, { kind: 'other' }, [{ server: 'a' }]), false, 'started another way, but Java'); assert.equal(S.restartWorthy({ ...s, growth: null }, { kind: 'node' }), false);
});
test('a build that only waits is busy: the gradle command is known in each of its forms', () => {
  const j = '/j/bin/java -Xmx64m -Xms64m -javaagent:/g/lib/agents/gradle-instrumentation-agent-9.9.4.jar', kind = (rest) => K.kindOfLine(`${j} ${rest}`).kind;
  assert.equal(kind('-jar /g/lib/gradle-gradle-cli-main-9.9.4.jar build'), 'gradle-run'); assert.equal(kind('-classpath  -jar /g/lib/gradle-gradle-cli-main-8.14.3.jar build'), 'gradle-run', '8.14 gives an empty class path');
  assert.equal(kind('-classpath /g/lib/gradle-launcher-8.5.jar org.gradle.launcher.GradleMain build'), 'gradle-run'); assert.equal(kind('-jar /p/gradle/wrapper/gradle-wrapper.jar build'), 'gradle-run'); assert.equal(kind('-jar /p/my-gradle-cli-main.jar'), '');
});

test('Gradle\'s helper: in a project\'s folder it is building, in its own a short wake-up isn\'t work', () => {
  const run = (cpu, dir, rowOf = {}) => { const seen = new Map(), out = []; for (let t = 0; t <= 60; t++) { const now = T0 + t * 1e4, look = B.toLook(seen, now); B.follow(seen, [row(9, DAEMON, { cpu: cpu(t), ...rowOf })], now, new Map(look.map((p) => [p, dir(t)]))); out.push(B.view(seen, now)[0].state); } return out; };
  const HOMED = '/u/.gradle/daemon/9.9.4', blip = (t) => (t % 3 ? 0.4 : 6);
  assert.equal(run(blip, () => HOMED).at(-1), 'quiet', 'an idle one that wakes up now and then'); assert.equal(run(blip, () => '').at(-1), 'busy', 'folder unknown: each sign counts, as before');
  assert.ok(run(() => 0.1, () => '/work/shop').slice(2).every((s) => s === 'busy'), 'a build that only waits, started by an IDE'); assert.equal(run(() => 30, () => HOMED).at(-1), 'busy', 'it couldn\'t change its folder, but works');
  assert.equal(run(() => 0.1, (t) => (t < 20 ? '/work/shop' : HOMED))[35], 'unknown', 'right after a build'); assert.equal(run(() => 0.1, (t) => (t < 20 ? '/work/shop' : HOMED)).at(-1), 'quiet');
});
test('a stop looks at the folder again: a build that began a moment ago is left alone', async (t) => {
  const H = S._stopHooks, J = S._jvmHooks, was = [H.list, J.folders]; t.after(() => { [H.list, J.folders] = was; S.BUILD_SEEN.clear(); }); const p = row(99999991, DAEMON, { cpu: 0.1 }), now = Date.now(); let dir = '/u/.gradle/daemon/8.10';
  H.list = async () => [p]; J.folders = async (l) => new Map(l.map((x) => [x, dir])); S.BUILD_SEEN.clear(); for (let i = 40; i >= 0; i--) await S.followBuilds([p], now - i * 1e4); assert.equal(B.view(S.BUILD_SEEN, now)[0].state, 'quiet'); dir = '/work/shop'; const r = await S.stopHelper(p.pid); assert.equal(r.ok, false); assert.match(r.msg, /working now/);
});

test('reading about Gradle isn\'t a Gradle build', () => {
  for (const c of ['X=/opt/gradle ls', 'B=https://raw.githubusercontent.com/gradle/gradle; curl -sSL $B/v9/x.java | grep -v "^import"', 'git clone https://github.com/gradle/gradle', 'ls /opt/gradle; pwd']) assert.equal(S.heavyOf(c), undefined, c);
  for (const c of ['X=1 gradle build', './gradlew build', '/opt/gradle/bin/gradle build', 'cd a && JAVA_HOME=/j ./gradlew test']) assert.ok(S.heavyOf(c), c);
});
