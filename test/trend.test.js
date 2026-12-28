const test = require('node:test');
const assert = require('node:assert');
const { trend, record, line } = require('../lib/trend.js');

const MB = 2 ** 20, MIN = 60000, NOW = 1_800_000_000_000;
// a reading every 30 s for `mins` minutes, ending now; f(minute) → MB
const series = (mins, f) => { const out = []; for (let i = 0; i <= mins * 2; i++) { const m = i / 2; out.push([NOW - (mins - m) * MIN, f(m) * MB]); } return out; };
// small, repeatable wobble, as real memory readings have
const wob = (m) => Math.sin(m * 7.3) * 6;

test('a steady climb for 25 minutes is a leak, with the time to its limit', () => {
  const t = trend(series(25, (m) => 600 + 40 * m + wob(m)), { now: NOW, capBytes: 2048 * MB });
  assert.equal(t.kind, 'leak');
  assert.ok(Math.abs(t.slope - 40) < 2, `slope ${t.slope}`);
  // at 1600 MB, 448 MB to go at 40 MB/min
  assert.ok(t.toCapMin >= 10 && t.toCapMin <= 13, `toCapMin ${t.toCapMin}`);
  assert.match(t.say, /leak/); assert.match(t.say, /limit in about 1\d min/);
});

test('growing while starting, then levelling off, is not a leak', () => {
  const t = trend(series(25, (m) => (m < 10 ? 300 + 80 * m : 1100) + wob(m)), { now: NOW });
  assert.equal(t.kind, 'settled');
  assert.match(t.say, /levelled off/);
});

test('up and down with builds is bursty, not a leak', () => {
  const t = trend(series(30, (m) => 800 + (Math.floor(m / 3) % 2 ? 900 : 0) + wob(m)), { now: NOW });
  assert.equal(t.kind, 'bursty');
});

test('a flat line is steady', () => {
  const t = trend(series(30, (m) => 700 + wob(m)), { now: NOW });
  assert.equal(t.kind, 'flat'); assert.equal(t.say, 'Steady.');
});

test('a few minutes of readings is too soon to tell, even when it grows fast', () => {
  const t = trend(series(5, (m) => 400 + 60 * m), { now: NOW });
  assert.equal(t.kind, 'new'); assert.match(t.say, /too soon/);
  assert.equal(trend(series(1, () => 400), { now: NOW }), null); // fewer than 6 readings
});

test('a noisy climb that has not settled is rising, not yet a leak', () => {
  // climbs 6 MB/min under ±150 MB of noise: the line explains too little to call it
  const noisy = (m) => 500 + 6 * m + Math.sin(m * 3.1) * 150;
  const t = trend(series(20, noisy), { now: NOW });
  assert.equal(t.kind, 'rising');
});

test('already over its limit says so', () => {
  const t = trend(series(20, (m) => 1500 + 30 * m), { now: NOW, capBytes: 1024 * MB });
  assert.equal(t.kind, 'leak'); assert.equal(t.toCapMin, 0); assert.match(t.say, /already past its limit/);
});

test('record keeps one point per 30 s for 30 min and starts again after a restart', () => {
  const h = new Map();
  for (let s = 0; s <= 40 * 60; s += 5) record(h, 'a', NOW + s * 1000, 500 * MB);
  const pts = h.get('a');
  assert.ok(pts.length >= 59 && pts.length <= 61, `points ${pts.length}`);
  assert.ok(pts[pts.length - 1][0] - pts[0][0] <= 30 * MIN);
  record(h, 'a', NOW + 41 * MIN, 100 * MB); // dropped by more than half: a restart
  assert.equal(h.get('a').length, 1);
  record(h, 'a', NOW + 42 * MIN, 0, false); // stopped
  assert.equal(h.has('a'), false);
});

test('a leak hidden under bursts is caught by its low point creeping up', () => {
  const t = trend(series(30, (m) => 800 + 12 * m + (Math.floor(m / 3) % 2 ? 900 : 0) + wob(m)), { now: NOW, capBytes: 3072 * MB });
  assert.equal(t.kind, 'rising');
  assert.ok(t.slope >= 9 && t.slope <= 15, `creep ${t.slope}`);
  assert.match(t.say, /low point is creeping up/);
});

test('the server lists a process as growing for a leak, not for one that levelled off or goes up and down', () => {
  const { loadServer } = require('./helpers.js');
  const { isGrowing } = loadServer();
  assert.equal(isGrowing({ growth: 20, trend: { kind: 'leak', slope: 20 } }), true);
  assert.equal(isGrowing({ growth: 20, trend: { kind: 'settled', slope: 1 } }), false); // fast 10-min slope, but it levelled off
  assert.equal(isGrowing({ growth: 40, trend: { kind: 'bursty', slope: 0 } }), false);
  assert.equal(isGrowing({ growth: 20, trend: { kind: 'new' } }), true); // too new to judge: the 10-min slope decides, as before
  assert.equal(isGrowing({ growth: 20, trend: null }), true);
  assert.equal(isGrowing({ growth: 4, trend: { kind: 'rising', slope: 3 } }), false);
});

test('the small line: at most 30 points, oldest first, ending at the newest reading', () => {
  assert.strictEqual(line(null, NOW), null); assert.strictEqual(line(series(1, () => 100), NOW), null); // three readings: too short
  const l = line(series(30, (m) => 100 + m), NOW);
  assert.ok(l.length <= 30 && l.length > 20); assert.deepStrictEqual(l[0], [30, 100]); assert.deepStrictEqual(l.at(-1), [0, 130]);
  assert.ok(l.every((p, i) => !i || p[0] < l[i - 1][0]));
  assert.deepStrictEqual(line(series(2, () => 50), NOW).map((p) => p[0]), [2, 1.5, 1, 0.5, 0]);
});
