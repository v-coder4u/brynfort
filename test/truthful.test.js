// 0.15.0: answers that were wrong, or advice that couldn't work. One test per fault, written before its fix.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { loadServer, fakeSnapshot, ROOT } = require('./helpers.js');
const S = loadServer('truthful', { notify: false });
const { trend } = require('../lib/trend.js');
const JVM = require('../lib/jvm.js');
const { answer } = require('../lib/ask.js');
const MB = 2 ** 20, GB = 2 ** 30, MIN = 60000, NOW = 1_800_000_000_000;

// ---- F4: what agents are told to do must be something they can do ----
const lowMemory = () => ({ ...fakeSnapshot({ freePct: 6 }),
  services: [{ id: 'web', name: 'shop-web', running: true, rss: 1.4 * GB }], orphans: [{ pid: 9, rss: 400 * MB }] });
test('memory tips for agents hold no command the server would refuse, and leave stopping to the person', () => {
  S.setSnapshot(lowMemory());
  const says = [S.promptContext(1).hookSpecificOutput.additionalContext,
    S.preToolDecision({ tool_name: 'Bash', tool_input: { command: 'npm run build' }, cwd: '/tmp' }, 1, 'claude').hookSpecificOutput.permissionDecisionReason];
  for (const t of says) {
    assert.doesNotMatch(t, /curl|X-DevMon|\/api\//);
    assert.match(t, /ask the user to stop shop-web \(1\.4 GB\)/); assert.match(t, /ask the user to stop 1 leftover/);
  }
});

// ---- F6: Java's memory climbs until it cleans up; on a slow cycle the way up looks like a leak ----
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
test('a slow Java clean-up cycle, seen on its way up, is never called a leak (1,000 made-up runs)', () => {
  const kinds = {};
  for (let i = 0; i < 1000; i++) {
    const r = rng(i + 1), rate = 8 + 30 * r(), start = r() * 14, s = [];
    for (let m = 0; m <= 30; m += 0.5) s.push([NOW - (30 - m) * MIN, (700 + rate * (start + m) + 8 * (r() - 0.5)) * MB]);
    const t = trend(s, { now: NOW, java: true }); kinds[t.kind] = (kinds[t.kind] || 0) + 1;
    assert.doesNotMatch(t.say, /most likely|leaking/); assert.match(t.say, /possible leak/);
  }
  assert.equal(kinds.leak, undefined, JSON.stringify(kinds));
  // the same climb in a program that isn't Java still is one
  const s = []; for (let m = 0; m <= 30; m += 0.5) s.push([NOW - (30 - m) * MIN, (700 + 29 * m) * MB]);
  assert.equal(trend(s, { now: NOW }).kind, 'leak');
});
test("a Java heap that hasn't been cleaned yet isn't said to survive the clean-up", () => {
  const R = (i, full, used) => ({ t: NOW + i * 5000, heap: { used, committed: 2 * GB, max: 4 * GB }, old: { used, max: 4 * GB }, meta: { used: 0, committed: 0 }, threads: { live: 40 }, classes: 1000, gc: { young: i, full, pauseMs: 0, fullMs: 0 } });
  const run = (full) => { const h = []; for (let i = 0; i <= 120; i++) h.push(R(i, full(i), (100 + 2 * i) * MB)); return JVM.judge(h.at(-1), JVM.rates(h), 2 * GB); };
  const waiting = run(() => 0); assert.equal(waiting.lv, 'ok'); assert.doesNotMatch(waiting.say, /stays|survives/); assert.match(waiting.notes.join(' '), /hasn't been cleaned up in that time, so whether it stays is unknown/);
  assert.equal(run((i) => Math.floor(i / 20)).lv, 'ok', 'ten minutes and a few clean-ups are too little to call it growth (test/java.test.js)');
});

// ---- F7: swap that just sits there isn't why it is slow ----
const slow = (mem) => answer('why is my Mac slow?', { mac: true, caches: [], secTotal: null, d: { ...fakeSnapshot(), cpu: { avg: 20 }, leaks: [], mem: { total: 16 * GB, used: 8 * GB, freePct: 50, swapUsed: 5 * GB, ...mem } } });
const text = (r) => r.lines.map((l) => `${l.text} ${l.sub || ''}`).join(' | ');
test('swap is named as a cause only while it is being used', () => {
  const idle = text(slow({ swapIO: { perSec: 0, secs: 60 } }));
  assert.doesNotMatch(idle, /often why|can make/); assert.match(idle, /isn't being used now/); assert.match(idle, /Not the cause: memory/);
  const busy = text(slow({ swapIO: { perSec: 12 * MB, secs: 60 } }));
  assert.match(busy, /12 MB a second/); assert.match(busy, /can make/); assert.doesNotMatch(busy, /Not the cause: memory/);
  // small swap, but busy: size doesn't decide
  assert.match(text(slow({ swapUsed: 0.5 * GB, swapIO: { perSec: 12 * MB, secs: 60 } })), /12 MB a second/);
  const unknown = text(slow({})); assert.match(unknown, /can't tell yet/); assert.doesNotMatch(unknown, /often why/);
});
test('swap use is worked out from the counters, over up to a minute; a restart or a missing counter gives no number', () => {
  const h = []; for (let i = 0; i <= 14; i++) h.push([NOW + i * 5000, i * 50 * MB]);
  assert.deepEqual(S.swapActivity(h), { perSec: 10 * MB, secs: 60 });
  assert.equal(S.swapActivity(h.slice(0, 2)), null); // 5 s is too short
  assert.equal(S.swapActivity([[NOW, 900 * MB], [NOW + 30000, 10 * MB]]), null);
  assert.equal(S.swapActivity([]), null);
  assert.equal(S.swapActivity([[NOW, 0], [NOW + 3600e3, 900 * MB], [NOW + 3605e3, 900 * MB]]), null); // asleep in between
});

// ---- F8: a crash or a full disk in the middle of writing keeps what was there ----
test('history and crash reports survive a write that stops half-way', () => {
  const dir = path.join(S.STATE_DIR, 'data'), ev = path.join(dir, 'events.jsonl'), hist = path.join(dir, 'history.jsonl');
  S.addEvent({ t: Date.now(), kind: 'server', title: 'first' });
  fs.writeFileSync(hist, '{"t":1}\n');
  const before = [fs.readFileSync(ev, 'utf8'), fs.readFileSync(hist, 'utf8')], real = fs.writeFileSync, err = console.error;
  fs.writeFileSync = (f, t, o) => { real(f, String(t).slice(0, 5), o); throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); };
  console.error = () => {};
  try { S.addEvent({ t: Date.now(), kind: 'server', title: 'second' }); S.rewriteHistory(); } finally { fs.writeFileSync = real; console.error = err; }
  assert.deepEqual([fs.readFileSync(ev, 'utf8'), fs.readFileSync(hist, 'utf8')], before);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => /tmp/.test(n)), []);
  S.addEvent({ t: Date.now(), kind: 'server', title: 'third' }); // and the next one is saved, with the one that couldn't be
  assert.match(fs.readFileSync(ev, 'utf8'), /second[^]*third/); assert.equal(fs.statSync(ev).mode & 0o777, 0o600);
});

// ---- a tab nobody is looking at doesn't measure ----
test('a hidden tab measures nothing; coming back measures once if it is due', () => {
  const src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), fn = src.match(/function whileSeen\([^]*?\n\}/);
  assert.ok(fn, 'whileSeen is in the page');
  for (const f of ['loadCaches', 'loadDbs', 'loadSessions']) assert.doesNotMatch(src, new RegExp(`setInterval\\(${f}`), f);
  let timer, back, now = 0, ran = 0; const doc = { hidden: false };
  new Function('document', 'setInterval', 'addEventListener', 'Date', `${fn[0]}; return whileSeen`)(
    doc, (f) => { timer = f; }, (_, f) => { back = f; }, { now: () => now })(() => { ran++; }, 60000);
  assert.equal(ran, 1); now = 60000; timer(); assert.equal(ran, 2);
  doc.hidden = true; for (let i = 0; i < 9; i++) { now += 60000; timer(); } assert.equal(ran, 2);
  doc.hidden = false; back(); assert.equal(ran, 3); back(); assert.equal(ran, 3);
});
