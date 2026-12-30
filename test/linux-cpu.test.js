// "Idle" on Linux: from the time used since the last look, not from ps's average over the whole life
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib/linux.js');
const { loadServer } = require('./helpers.js');
const S = loadServer('linux-cpu');
const T = 1_700_000_000_000, H = 3600e3;
// looks: [ms since start, 1/100 s used so far, what ps says (life average)] for one process → what was known at each look
function watch(looks, start = () => '100') {
  let was = new Map(); return looks.map(([t, used, ps], i) => { const p = { pid: 900000 + looks.length, cpu: ps, mine: true }; was = L.recentCpu([p], was, T + t, () => ({ start: start(i), used })); S.noteActivity(p, T + t); return { cpu: p.cpu, recent: p.recent, idle: T + t - S.idleSince(p.pid) }; });
}
test('quiet for ten hours, then at work: active at the next look', () => {
  const r = watch([[0, 100, 0], [10 * H, 110, 0], [10 * H + 5000, 510, 0.1]]);
  assert.ok(r[1].idle >= 10 * H, 'idle while quiet'); assert.equal(r[2].cpu, 80); assert.equal(r[2].idle, 0, 'ps still says 0.1%');
});
test('busy this morning, quiet since: idle, whatever the life average says', () => {
  const r = watch([[0, 360000, 60], [5000, 360000, 60], [30 * 60e3, 360002, 40], [31 * 60e3, 360002, 40]]);
  assert.equal(r[3].cpu, 0); assert.equal(r[3].idle, 31 * 60e3); assert.equal(r[0].recent, false, 'the first look says nothing about now');
});
test('a reused number starts over; two looks within a second keep the last answer; unreadable is never idle', () => {
  assert.deepEqual(watch([[0, 9000, 5], [5000, 10, 50]], (i) => String(i)).map((x) => x.recent), [false, false]);
  const r = watch([[0, 0, 0], [5000, 250, 0], [5200, 250, 0]]); assert.deepEqual([r[1].cpu, r[2].cpu, r[2].recent], [50, 50, true]);
  const p = { pid: 900100, cpu: 0 }; L.recentCpu([p], new Map(), T, () => null); assert.equal(p.recent, null); S.noteActivity(p, T); S.noteActivity(p, T + H); assert.equal(T + H - S.idleSince(p.pid), 0);
});
test('macOS: ps already reports recent use, so it is taken as it is', () => {
  const p = { pid: 900200, cpu: 30 }; S.noteActivity(p, T); p.cpu = 0; S.noteActivity(p, T + H); assert.equal(T + H - S.idleSince(p.pid), H);
});
test('the real /proc of this process can be read', { skip: process.platform !== 'linux' }, async () => {
  const me = { pid: process.pid, cpu: 0 }; let was = L.recentCpu([me], new Map(), Date.now());
  const end = Date.now() + 1500; while (Date.now() < end); // busy
  L.recentCpu([me], was, Date.now()); assert.equal(me.recent, true); assert.ok(me.cpu > 40 && me.cpu < 400, String(me.cpu));
});
