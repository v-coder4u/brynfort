// What dev servers really hold: ps says 2 MB for an idle one whose memory macOS squeezed (realMemory in server.js)
const test = require('node:test'), assert = require('node:assert'), { execFileSync, spawn } = require('node:child_process');
const { loadServer } = require('./helpers.js'), S = loadServer('real-memory'), MB = 2 ** 20, Brands = require('../lib/brands.js'), TREND = require('../lib/trend.js');
const bar = '='.repeat(70), part = (name, pid, foot, phys) => `${bar}\n${name} [${pid}]: 64-bit    Footprint: ${foot} (16384 bytes per page)\n${bar}\n\n  Dirty      Clean\n   ---        ---\n\nAuxiliary data:\n    phys_footprint: ${phys}\n    phys_footprint_peak: 900 MB\n\n`;

test('one answer for several processes, each with its own number', () => {
  assert.deepEqual([...S.parseFootprints(part('Python', 12, '4817 KB', '4817 KB') + part('node [x]', 34, '59 MB', '61 MB'))], [[12, 4817 * 1024], [34, 61 * MB]]);
  assert.equal(S.parseFootprints('').size, 0);
});
test('asks about dev servers with their children and about VMs, never about others', () => {
  const p = (pid, x) => ({ pid, ppid: 1, mine: true, group: 'Node (other)', command: 'node', ...x });
  const list = [p(10), p(11, { ppid: 10 }), p(20, { group: 'Postgres' }), p(30, { mine: false }), p(40, { command: 'com.apple.Virtualization.VirtualMachine' }), p(50), p(60, { command: 'node' })];
  assert.deepEqual(S.footprintPids(list, { 10: ['3000'], 20: ['5432'], 30: ['4000'], 50: ['80'] }).sort(), [10, 11, 40]);
});
test('the real tool, on a process of our own', { skip: process.platform !== 'darwin' }, async () => {
  const c = spawn(process.execPath, ['-e', 'globalThis.b = Buffer.alloc(8e7, 1); console.log(1); setTimeout(() => {}, 20000)']);
  try { await new Promise((ok) => c.stdout.once('data', ok)); const got = S.parseFootprints(execFileSync('/usr/bin/footprint', ['-p', String(c.pid)], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()).get(c.pid); assert.ok(got > 60 * MB && got < 500 * MB, String(got)); } finally { c.kill(); }
});
test("a saved server's icon follows its command when its name doesn't say", () => {
  const fw = S.frameworkIn('./mvnw -q spring-boot:run -Dspring-boot.run.profiles=local'); assert.equal(fw, 'Spring Boot');
  assert.equal(Brands.ofServer('Spring backend', 'java', fw), Brands.of('Spring Boot')); assert.equal(Brands.ofServer('shop (Next.js)', 'node', 'Vite'), Brands.of('Next.js'));
});
test('a tiny program that halves is not taken for a restart; a real drop is', () => {
  const h = new Map(); TREND.record(h, 'a', 0, 4 * MB); TREND.record(h, 'a', 60000, 1.5 * MB); assert.equal(h.get('a').length, 2);
  TREND.record(h, 'b', 0, 400 * MB); TREND.record(h, 'b', 60000, 100 * MB); assert.equal(h.get('b').length, 1);
});

test('footprint is asked in rounds: about every 30 s for all together, not for each short-lived helper', () => {
  const S = require('./helpers.js').loadServer('footprint-rounds'), T0 = 1_800_000_000_000, foot = new Map(); let runs = 0;
  // a dev server (from the start), a worker that joins later, and a new little helper at every look
  for (let i = 0; i < 60; i++) {
    const now = T0 + i * 5000, p = (pid, born, rss = 50 * 2 ** 20) => ({ pid, rss, born: [born, born + 1000] });
    const list = [p(1, T0 - 60000), ...(i > 3 ? [p(2, T0 + 15000)] : []), p(100 + i, now - 1000)];
    const due = S.footprintDue(list, foot, now); if (due.length) runs++;
    for (const pid of due) foot.set(pid, { t: now, bytes: 1 });
    assert.ok(!due.some((pid) => pid >= 100), 'a helper that just started');
  }
  assert.ok(foot.has(1) && foot.has(2)); assert.ok(runs >= 9 && runs <= 13, `${runs} runs in 5 minutes`);
  assert.deepEqual(S.footprintDue([{ pid: 7, rss: 900 * 2 ** 20, born: [T0, T0] }], new Map(), T0 + 1000), [7]); // a big one straight away
  assert.deepEqual(S.footprintDue([{ pid: 8, rss: 1, born: null }], new Map(), T0), [8]); // no start time: as before
});
test('free memory and swap come from one sysctl; memory_pressure only when that gives nothing', () => {
  const S = require('./helpers.js').loadServer('one-sysctl');
  assert.deepEqual(S.parseSysctl('vm.swapusage: total = 2048.00M  used = 512.50M  free = 1535.50M  (encrypted)\nkern.memorystatus_level: 41\n'), { swapTotal: 2048 * 2 ** 20, swapUsed: 512.5 * 2 ** 20, freePct: 41 });
  assert.equal(S.parseSysctl('vm.swapusage: total = 0.00M  used = 0.00M  free = 0.00M').freePct, null);
  assert.equal(S.parseSysctl('').freePct, null); assert.equal(S.parseSysctl('kern.memorystatus_level: 400').freePct, null);
});
