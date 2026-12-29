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
