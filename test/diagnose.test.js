// "Why is it slow?" (lib/diagnose.js): every rule when it should and shouldn't fire, the words it may use, what it may
// offer, and whether a fix helped. The readings are made up, so the rates below test the rules, not real computers.
const test = require('node:test');
const assert = require('node:assert');
const { diagnose, check, SWAP_BUSY, RULES } = require('../lib/diagnose.js');
const { trend } = require('../lib/trend.js');

const MB = 2 ** 20, GB = 2 ** 30, MIN = 60000, NOW = 1_800_000_000_000, TOTAL = 16 * GB;
const etime = (min) => { const s = Math.round(min * 60), p = (n) => String(n).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
// readings every 5 s, oldest first; f(minutes ago) → { free, cpu, io }
const hist = (f, { mins = 10, now = NOW } = {}) => Array.from({ length: mins * 12 }, (_, i) => { const a = (mins * 12 - 1 - i) / 12, x = { free: 50, cpu: 25, io: 0, ...f(a) };
  return { t: now - a * MIN, mem: 100 - x.free, cpu: x.cpu, press: 100 - x.free, avail: TOTAL * x.free / 100, io: x.io }; });
// a snapshot that says the same as the newest reading
function input(f = () => ({}), over = {}, opts = {}) {
  const h = hist(f, opts), last = h[h.length - 1];
  return { hist: h, events: opts.events, snap: {
    t: NOW, platform: 'darwin', mem: { total: TOTAL, used: TOTAL * last.mem / 100, freePct: 100 - last.press, swapUsed: GB, swapIO: { perSec: last.io, secs: 60 } },
    cpu: { avg: last.cpu, cores: Array(8).fill(last.cpu), load: [2, 2, 2] }, disk: { avail: 84 * GB, total: 494 * GB }, thresholds: { warnFreePct: 25, criticalFreePct: 12 },
    groups: [{ name: 'macOS + other apps', rss: 3 * GB, cpu: 9 }, { name: 'Chrome', rss: 2.1 * GB, cpu: 12 }], top: [], services: [], detected: [], claude: [], agents: [], leaks: [], orphans: [], jvms: [], forecast: {}, ...over } };
}
const api = (over = {}) => ({ id: 'api', name: 'shop-api', running: true, managed: true, rss: 1.4 * GB, cpu: 5, pids: [77], etime: etime(9), kind: 'java', ...over });
const tight = (a) => (a < 6 ? { free: 9, io: 9 * MB } : { free: 40 });
const text = (r) => JSON.stringify(r);
const kinds = (r) => r.acts.map((a) => a.act.do);

// ---------- the rules ----------
test('at most ten rules, and the disk rate is the same number everywhere', () => {
  assert.ok(RULES.length <= 10); assert.equal(SWAP_BUSY, require('../lib/ask.js').SWAP_BUSY);
});

test('memory: little free and moving to the disk; names what started just before, with up to how much it gives back', () => {
  const r = diagnose(input(tight, { services: [api()] }));
  assert.equal(r.rule, 'memory'); assert.equal(r.tone, 'bad'); assert.equal(r.cause.word, 'likely');
  assert.match(r.say, /^Your Mac is short of memory\. It started about /); assert.ok(Math.abs(r.since - (NOW - 6 * MIN)) <= 10000);
  assert.match(r.measured.join(), /9% of memory is free.*9 MB a second is being moved to and from the disk, for 6 minutes/);
  assert.match(r.cause.text, /^shop-api started at .*\(\+1\.4 GB\)/);
  assert.match(r.notCause.join(), /the processor \(25%\).*disk space \(84 GB free\)/); assert.doesNotMatch(r.notCause.join(), /memory/);
  assert.deepEqual([r.acts[0].label, r.acts[0].act.do, r.acts[0].danger], ['Stop shop-api', 'stop', true]);
  assert.match(r.acts[0].note, /up to about 1\.4 GB/); assert.doesNotMatch(text(r), /all of its memory/);
  assert.match(diagnose(input(tight, { platform: 'linux' })).say, /^Your computer is/);
});

test('memory: the free number alone never makes it the cause', () => {
  for (const free of [1, 5, 9, 20]) {
    const r = diagnose(input(() => ({ free }), { services: [api()] }));
    assert.equal(r.rule, 'low'); assert.equal(r.cause.word, 'unknown'); assert.match(r.say, /nothing shows that it is slowing/);
    const blind = input(() => ({ free, io: null }), { services: [api()] }); blind.snap.mem.swapIO = null;
    assert.equal(diagnose(blind).cause.word, 'unknown'); assert.match(diagnose(blind).cause.text, /can't tell yet/);
  }
});

test('memory: nothing started or grew, or only something small or old: possible, never likely', () => {
  for (const services of [[], [api({ etime: etime(120) })], [api({ rss: 200 * MB })], [api({ etime: etime(2) })]]) { // the last one started after it began
    const r = diagnose(input(tight, { services })); assert.equal(r.cause.word, 'possible'); assert.match(r.cause.text, /Chrome \(2\.1 GB\)/); assert.doesNotMatch(r.cause.text, /started at/);
  }
  const small = input((a) => ({ ...tight(a), free: a < 6 ? 3 : 40 }), { services: [api({ rss: 400 * MB })] });
  assert.equal(diagnose(small).cause.word, 'possible', 'it started, but is too small for what is missing');
});

test('memory: growth counts too, and a growing server is restarted, not stopped', () => {
  const t = { kind: 'leak', span: 30, grew: 900 * MB };
  const r = diagnose(input(tight, { services: [api({ etime: etime(300), trend: t }), api({ id: 'web', name: 'shop-web', etime: etime(9), pids: [78] })] }));
  assert.match(r.cause.text, /shop-web started at .* and shop-api grew by 900 MB in 30 min/);
  assert.equal(r.acts.find((a) => a.act.id === 'api').act.do, 'restart'); assert.equal(r.acts.find((a) => a.act.id === 'web').act.do, 'stop');
  assert.doesNotMatch(diagnose(input(tight, { services: [api({ etime: etime(300), trend: { ...t, kind: 'bursty' } })] })).cause.text, /shop-api/);
});

test('a start is also known from the events, unless it has ended again; no events is fine', () => {
  const e = { t: NOW - 8 * MIN, k: 'start', id: 'app:figma', name: 'Figma', mb: 1500 };
  assert.match(diagnose(input(tight, {}, { events: [e] })).cause.text, /^Figma started at/);
  assert.doesNotMatch(diagnose(input(tight, {}, { events: [e, { ...e, k: 'exit', t: NOW - 7 * MIN }] })).cause.text, /Figma/);
  assert.doesNotMatch(diagnose(input(tight, {}, { events: [{ ...e, t: NOW + 60 * MIN }, { ...e, t: NOW - 60 * MIN }, null, { k: 'start' }] })).cause.text, /Figma/);
  for (const events of [undefined, null, [], 'x']) assert.equal(diagnose(input(tight, {}, { events })).rule, 'memory');
  // one server, two sources: named once
  assert.equal(diagnose(input(tight, { services: [api()] }, { events: [{ ...e, id: 'api', name: 'shop-api' }] })).cause.text.split('shop-api').length, 2);
});

test('cpu: busy for two minutes, with the app that uses it; a moment, or in between, is not', () => {
  const busy = { groups: [{ name: 'Rust', rss: GB, cpu: 610 }, { name: 'Chrome', rss: GB, cpu: 40 }] };
  const r = diagnose(input((a) => ({ cpu: a < 4 ? 92 : 20 }), busy));
  assert.equal(r.rule, 'cpu'); assert.equal(r.cause.word, 'likely'); assert.match(r.cause.text, /Rust is using about 6 processor cores/); assert.match(r.measured[0], /92% busy, for 4 minutes/);
  assert.match(r.notCause.join(), /memory \(50% free/); assert.doesNotMatch(r.notCause.join(), /processor/);
  assert.equal(diagnose(input((a) => ({ cpu: a < 1.4 ? 98 : 20 }), busy)).rule, 'none', 'a short build');
  assert.equal(diagnose(input(() => ({ cpu: 60 }), busy)).rule, 'none');
  assert.doesNotMatch(diagnose(input(() => ({ cpu: 60 }), busy)).notCause.join(), /processor/, 'in between: not ruled out either');
  const many = diagnose(input(() => ({ cpu: 90 }), { groups: Array.from({ length: 9 }, (_, i) => ({ name: `App ${i}`, rss: GB, cpu: 80 })) }));
  assert.equal(many.cause.word, 'possible'); assert.match(many.cause.text, /no single one/);
  assert.match(diagnose(input(() => ({ cpu: 90 }), { groups: [{ name: 'Rust', cpu: 310 }, { name: 'Go', cpu: 300 }] })).cause.text, /Rust .* and Go /, 'two as big: both');
});

test('swap: moving with enough free is possible, not likely; a burst under two minutes is nothing', () => {
  const r = diagnose(input((a) => ({ io: a < 3 ? 6 * MB : 0 })));
  assert.equal(r.rule, 'swap'); assert.equal(r.cause.word, 'possible'); assert.match(r.measured.join(), /50% of memory is free/);
  assert.equal(diagnose(input((a) => ({ io: a < 1.2 ? 20 * MB : 0 }))).rule, 'none');
  assert.equal(diagnose(input(() => ({ io: 0.4 * MB }))).rule, 'none');
});

test('java, disk and one busy core: true and false', () => {
  const j = { name: 'shop-api', lv: 'bad', say: 'Out of heap: it spends 31% of its time collecting garbage, and the heap is 97% full.', saved: true, server: 'api' };
  const rj = diagnose(input(undefined, { jvms: [j] })); assert.equal(rj.rule, 'java'); assert.match(rj.cause.text, /not your whole Mac/); assert.equal(rj.acts[0].act.do, 'restart');
  assert.equal(diagnose(input(undefined, { jvms: [{ ...j, lv: 'warn' }] })).rule, 'none');
  const rd = diagnose(input(undefined, { disk: { avail: 4 * GB, total: 494 * GB } })); assert.equal(rd.rule, 'disk'); assert.equal(rd.cause.word, 'possible'); assert.match(rd.measured[0], /4 GB of 494 GB/);
  assert.equal(diagnose(input(undefined, { disk: { avail: 12 * GB, total: 494 * GB } })).rule, 'none');
  for (const disk of [null, { avail: NaN, total: NaN }, { avail: 0, total: 0 }]) assert.equal(diagnose(input(undefined, { disk })).rule, 'none', 'not measured is not full');
  const p = (over) => ({ top: [{ pid: 5, name: 'node', group: 'Node (other)', cpu: 99, rss: GB, etime: etime(40), mine: true, ...over }] });
  const rc = diagnose(input(undefined, p())); assert.equal(rc.rule, 'core'); assert.equal(rc.cause.word, 'possible'); assert.ok(!kinds(rc).includes('kill')); assert.doesNotMatch(rc.notCause.join(), /processor/);
  for (const [f, o] of [[undefined, { etime: etime(3) }], [undefined, { cpu: 60 }], [() => ({ cpu: 6 }), {}]]) assert.equal(diagnose(input(f, p(o))).rule, 'none');
});

test('two things at once: the more direct one leads, and the other is still said', () => {
  const r = diagnose(input((a) => ({ ...tight(a), cpu: 91 }))); assert.equal(r.rule, 'memory'); assert.match(r.measured.join(), /processor is 91% busy/);
});

test('nothing fits: says so, says what it can\'t see, and rules out only what it measured', () => {
  const r = diagnose(input());
  assert.equal(r.say, 'Nothing I can measure explains it.'); assert.equal(r.cause.word, 'unknown'); assert.equal(r.tone, 'ok'); assert.equal(r.since, undefined);
  assert.match(r.cause.text, /heat.*network.*waiting/); assert.equal(r.notCause.length, 3);
  const blind = diagnose({ snap: { t: NOW, mem: { freePct: -1 } } }); assert.equal(blind.cause.word, 'unknown'); assert.deepEqual(blind.notCause, []);
  assert.deepEqual(diagnose({ snap: { t: NOW } }).acts, []); assert.equal(diagnose().cause.word, 'unknown');
});

// ---------- what it may offer ----------
test('agents, databases and Docker are never offered to be stopped', () => {
  const mk = (over) => diagnose(input((a) => ({ ...tight(a), cpu: 95 }), over));
  const agent = mk({ claude: [{ pid: 9, name: 'claude', group: 'Claude Code', cwd: '/x', rss: 3 * GB, etime: etime(9), mine: true }], top: [{ pid: 9, ppid: 1, name: 'claude', group: 'Claude Code', rss: 3 * GB, cpu: 90, etime: etime(9), mine: true }] });
  assert.match(agent.cause.text, /a Claude session started/); assert.equal(agent.acts[0].act.do, 'copy');
  const results = [agent, mk({ agents: [{ pid: 9, agent: 'Codex', group: 'Other AI agents', rss: 3 * GB, etime: etime(9), mine: true }] })];
  for (const o of [{ name: 'shop-postgres' }, { name: 'db', cmd: 'docker compose up' }, { name: 'cache', memGroup: 'Redis' }, { name: 'maybe', unsure: true }]) results.push(mk({ services: [api({ cpu: 700, ...o })], groups: [{ name: 'Docker / VMs', cpu: 700, rss: 3 * GB }] }));
  for (const [name, group] of [['postgres', 'Postgres'], ['com.apple.Virtualization.VirtualMachine', 'Docker / VMs'], ['Google Chrome', 'Chrome']]) results.push(mk({ top: [{ pid: 8, ppid: 1, name, group, rss: 3 * GB, cpu: 5, etime: etime(9), mine: true }] }));
  results.push(mk({ top: [{ pid: 8, ppid: 1, name: 'rootd', group: 'x', rss: 3 * GB, etime: etime(9), mine: false }] }));
  for (const r of results) assert.ok(!kinds(r).some((k) => ['kill', 'stop', 'restart'].includes(k)), text(r.acts));
});

test('a program of your own that just started can be stopped by number; every action is a kind the page has', () => {
  const r = diagnose(input(tight, { top: [{ pid: 8, ppid: 1, name: 'Figma', group: 'macOS + other apps', rss: 2 * GB, cpu: 5, etime: etime(9), mine: true }], orphans: [{ pid: 3, rss: 400 * MB }] }));
  assert.deepEqual(r.acts[0].act, { do: 'kill', pid: 8, name: 'Figma' });
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8'), run = html.slice(html.indexOf('function askRun'), html.indexOf("$('askQ').addEventListener"));
  for (const k of new Set([...kinds(r), 'restart', 'stop', 'copy', 'ask', 'tabs'])) assert.ok(run.includes(`case '${k}'`), k);
});

test('names from other programs are cut short and lose control characters', () => {
  const r = diagnose(input(tight, { services: [api({ name: `a\u0000\n\u202e${'x'.repeat(500)}` })] }));
  assert.ok(r.acts[0].label.length < 70); assert.doesNotMatch(text(r), /\\u0000|\\n|\u202e/);
});

// ---------- made-up runs: 1,000 of each shape ----------
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
// each shape: level(minutes ago) between 0 and 1. It drives free memory, the processor, and a server's own memory.
const SHAPES = {
  steady: () => () => 0.4,
  warmup: (r) => { const at = 3 + 25 * r(), tau = 1 + 4 * r(); return (a) => (a > at ? 0.1 : 0.1 + 0.7 * (1 - Math.exp(-(at - a) / tau))); },
  'sawtooth, fast': (r) => { const p = 1 + 6 * r(), o = p * r(); return (a) => 0.2 + 0.6 * (((60 - a + o) % p) / p); },
  'sawtooth, slow': (r) => { const p = 35 + 40 * r(), o = p * r(); return (a) => 0.2 + 0.7 * (((90 - a + o) % p) / p); },
  walk: (r) => { const w = [0.3 + 0.4 * r()]; for (let i = 1; i <= 400; i++) w.push(Math.min(1, Math.max(0, w[i - 1] + 0.05 * (r() - 0.5)))); return (a) => w[Math.max(0, Math.round(400 - a * 12))] ?? w[0]; },
  step: (r) => { const at = 1 + 20 * r(), to = 0.5 + 0.5 * r(); return (a) => (a > at ? 0.2 : to); },
  'sleep gap': () => () => 0.4, 'clock back': () => () => 0.4, missing: () => () => 0.4,
};
function madeUp(shape, r) {
  const f = SHAPES[shape](r), n = () => r() - 0.5, burstAt = 10 * r(), burst = 0.2 + 1.1 * r(), big = 1 + 20 * r();
  const at = (a) => ({ free: 62 - 45 * f(a) + 2 * n(), cpu: Math.round(Math.max(1, 10 + 48 * f(a) + 14 * n() + (a < burstAt && a > burstAt - burst ? 45 : 0))), io: (a < burstAt && a > burstAt - burst ? big : 0.3 * r()) * MB }); // a short burst of work is normal
  const i = input(at), s = []; for (let a = 30; a >= 0; a -= 0.5) s.push([NOW - a * MIN, (400 + 900 * f(a) + 20 * n()) * MB]);
  i.snap.services = [api({ rss: s.at(-1)[1], etime: etime(4 + 200 * r()), trend: trend(s, { now: NOW }) })];
  if (shape === 'sleep gap') { // asleep for an hour, back for a while: busy at first
    const back = Math.floor(6 + 100 * r()); i.hist.forEach((p, k) => { const since = k - (120 - back); if (since < 0) p.t -= 60 * MIN; else if (since < 20) { p.cpu = 95; p.io = 20 * MB; } });
    i.snap.cpu.avg = i.hist.at(-1).cpu; i.snap.mem.swapIO.perSec = i.hist.at(-1).io;
  }
  if (shape === 'clock back') { const k = Math.floor(10 + 100 * r()); i.hist.forEach((p, x) => { if (x < k) { p.t += 60 * MIN; p.cpu = 95; p.io = 20 * MB; } }); }
  if (shape === 'missing') { // some or all readings of one kind are gone
    const which = ['press', 'cpu', 'io', 'avail'][Math.floor(4 * r())], share = r(); for (const p of i.hist) if (r() < share) p[which] = r() < 0.5 ? null : undefined;
    if (r() < 0.3) i.snap.mem.swapIO = null; if (r() < 0.3) i.snap.mem.freePct = -1; if (r() < 0.2) i.snap.disk = null; if (r() < 0.2) i.snap.cpu = {}; if (r() < 0.1) i.hist = [];
  }
  return i;
}
test('nothing wrong: under 1% of made-up runs get a cause (a random walk under 5%)', () => {
  const rates = {};
  for (const shape of Object.keys(SHAPES)) { let wrong = 0; for (let k = 0; k < 1000; k++) if (diagnose(madeUp(shape, rng(k + 1))).cause.word !== 'unknown') wrong++; rates[shape] = wrong / 1000; }
  for (const [s, x] of Object.entries(rates)) assert.ok(x < (s === 'walk' ? 0.05 : 0.01), `${s}: ${JSON.stringify(rates)}`);
});

test('something wrong: over 95% of made-up runs name it, under other work and noise', () => {
  const TRUE = {
    memory: (i, r, began) => { i.hist.forEach((p) => { if (NOW - p.t <= began) { const f = 6 + 12 * r(); p.press = 100 - f; p.avail = TOTAL * f / 100; p.io = (2 + 30 * r()) * MB; } }); i.snap.services.push(api({ id: 'new', name: 'culprit', pids: [5], rss: (1.3 + 2 * r()) * GB, etime: etime(began / MIN + 0.5 + 10 * r()) })); },
    cpu: (i, r, began) => { i.hist.forEach((p) => { if (NOW - p.t <= began) p.cpu = Math.round(80 + 20 * r()); }); i.snap.groups.push({ name: 'culprit', rss: GB, cpu: 450 + 200 * r() }); },
    swap: (i, r, began) => { i.hist.forEach((p) => { p.press = 40 + 5 * r(); if (NOW - p.t <= began) p.io = (2 + 30 * r()) * MB; }); },
    disk: (i, r) => { i.snap.disk = { avail: 9.5 * r() * GB, total: 494 * GB }; },
    java: (i) => { i.snap.jvms = [{ name: 'culprit', lv: 'bad', say: 'Out of heap.' }]; },
    core: (i, r) => { i.hist.forEach((p) => { p.cpu = Math.round(15 + 30 * r()); }); i.snap.top = [{ pid: 4, name: 'culprit', group: 'x', cpu: 92 + 8 * r(), rss: GB, etime: etime(11 + 90 * r()) }]; },
  };
  assert.deepEqual(Object.keys(TRUE).sort(), [...RULES].sort());
  for (const [rule, make] of Object.entries(TRUE)) {
    let right = 0;
    for (let k = 0; k < 1000; k++) {
      const r = rng(k + 7), i = madeUp('steady', r); make(i, r, (2.2 + 7 * r()) * MIN);
      const last = i.hist.at(-1); i.snap.mem.freePct = Math.round(100 - last.press); i.snap.mem.swapIO.perSec = last.io; i.snap.cpu.avg = last.cpu;
      const d = diagnose(i); if (d.rule === rule && (['swap', 'disk'].includes(rule) || (d.cause.text.startsWith('culprit') && (rule === 'core' || d.cause.word === 'likely')))) right++;
    }
    assert.ok(right / 1000 > 0.95, `${rule}: ${right} of 1000`);
  }
});

test('memory really is short, but nobody is to blame: an innocent server is called likely in under 5% of runs', () => {
  for (const shape of ['steady', 'sawtooth, fast', 'walk']) {
    let wrong = 0;
    for (let k = 0; k < 1000; k++) { const r = rng(k + 3), i = madeUp(shape, r); i.snap.services[0].etime = etime(200); i.hist.forEach((p) => { p.press = 90; p.io = 9 * MB; }); i.snap.mem.freePct = 10; i.snap.mem.swapIO.perSec = 9 * MB; const d = diagnose(i); assert.equal(d.rule, 'memory'); if (d.cause.word === 'likely') wrong++; }
    assert.ok(wrong < 50, `${shape}: ${wrong} of 1000`);
  }
});

// ---------- did it help? ----------
const act = { act: { do: 'stop', id: 'api', name: 'shop-api' }, gives: 2.9 * GB, cpu: 500, about: 'memory' };
// one minute after pressing the button: f is before, g after
function pair(f, g, { groups, over = {} } = {}) {
  const before = input(f, { services: [api({ memGroup: 'Java / Spring', rss: act.gives })] }), later = NOW + 62000;
  const after = input(g, { t: later, services: [api({ running: false, rss: 0 })], ...(groups ? { groups } : {}), ...over }, { now: later, mins: 1 });
  return { before: { ...before.snap, hist: before.hist }, after: { ...after.snap, t: later, hist: after.hist }, at: NOW + 2000, act };
}
const low = () => ({ free: 9, io: 9 * MB });
test('it helped: the numbers before and after, and that the disk went quiet', () => {
  const r = check(pair(low, () => ({ free: 27 }))); assert.equal(r.word, 'helped'); assert.equal(r.say, 'That helped: 9% to 27% free, and memory stopped moving to and from the disk.');
  assert.match(check(pair(low, () => ({ free: 27, io: 5 * MB }))).say, /still moving/);
});
test("it didn't help: said plainly, also when the change is only the usual wobble", () => {
  const r = check(pair(low, low)); assert.equal(r.word, 'no'); assert.match(r.say, /^It didn't help: 9% was free before, and 9% is now/);
  let i = 0; assert.equal(check(pair(() => ({ free: 20 + 6 * (i++ % 3) }), () => ({ free: 26 }))).word, 'no');
});
test("can't tell: something else moved, more came free than it held, it still runs, or readings are missing", () => {
  const g = (chrome) => [{ name: 'macOS + other apps', rss: 3 * GB }, { name: 'Chrome', rss: chrome * GB }];
  assert.match(check(pair(low, () => ({ free: 27 }), { groups: g(0.4) })).say, /^Can't tell: something else changed\..*Chrome also gave back 1\.7 GB/);
  assert.match(check(pair(low, low, { groups: g(4.8) })).say, /Chrome took 2\.7 GB meanwhile/);
  assert.equal(check(pair(low, () => ({ free: 27 }), { groups: g(2.9) })).word, 'helped', 'the other one grew: that only makes the gain smaller');
  assert.match(check(pair(low, () => ({ free: 60 }))).say, /more than shop-api was using/);
  assert.match(check(pair(low, () => ({ free: 9 }))).say, /may be a coincidence/);
  assert.match(check(pair(low, () => ({ free: 27 }), { over: { services: [api()] } })).say, /still running/);
  const p = pair(low, () => ({ free: 27 }));
  assert.equal(check({ ...p, after: null }).word, 'unsure'); assert.equal(check().word, 'unsure'); assert.equal(check({ ...p, after: p.before }).word, 'unsure');
  assert.equal(check({ ...p, after: { ...p.after, t: p.after.t + 60 * MIN, hist: p.after.hist.map((x) => ({ ...x, t: x.t + 60 * MIN })) } }).word, 'unsure', 'slept in between');
});
test('a fix for a busy processor is judged by the processor', () => {
  const c = (a, b, cpu = 500) => { const p = pair(() => ({ cpu: a }), () => ({ cpu: b })); return check({ ...p, act: { ...act, about: 'cpu', cpu } }); };
  assert.match(c(92, 35).say, /^That helped: the processor went from 92% to 35% busy/); assert.equal(c(92, 90).word, 'no'); assert.equal(c(92, 30, 50).word, 'unsure');
});

test('a server or an agent that history knows under a slightly different name is blamed once', () => {
  const t = NOW, start = (id, name, mb) => ({ t: t - 6 * MIN, k: 'start', id, name, mb });
  const hist = Array.from({ length: 120 }, (_, i) => ({ t: t - (119 - i) * 5000, cpu: 20, press: i > 70 ? 91 : 50, io: i > 70 ? 9 * MB : 0, mem: 80 }));
  const snap = { t, platform: 'darwin', mem: { total: 16 * GB, used: 15 * GB, freePct: 9, swapIO: { perSec: 9 * MB, secs: 60 } }, cpu: { avg: 20, cores: Array(8).fill(20) }, disk: { total: 500 * GB, avail: 90 * GB }, groups: [],
    detected: [{ id: 'auto-5', name: 'shop (Next.js)', label: 'shop', running: true, rss: 1.4 * GB, etime: '06:00', pids: [5] }], claude: [{ pid: 7, rss: 1.2 * GB, etime: '06:00' }] };
  const r = diagnose({ snap, hist, events: [start('det:shop#ab12cd', 'shop', 1400), start('agent:claude-code:shop#ab12cd', 'Claude Code in shop', 1200)] });
  assert.equal(r.rule, 'memory'); assert.equal((r.cause.text.match(/shop/g) || []).length, 1, r.cause.text); assert.doesNotMatch(r.cause.text, /Claude Code in/);
});

test('memory that got tight only just now is said, without calling it the cause', () => {
  const now = (a) => (a < 1 ? { free: 21 } : { free: 45 }), r = diagnose(input(now, { services: [api()] }));
  assert.equal(r.rule, 'new'); assert.equal(r.tone, 'warn'); assert.match(r.say, /only just/); assert.equal(r.cause.word, 'unknown'); assert.doesNotMatch(text(r), /Nothing I can measure/);
  assert.ok(r.acts.length > 1); assert.doesNotMatch(r.notCause.join(), /memory/);
  assert.equal(diagnose(input(() => ({ free: 45 }))).rule, 'none');
  assert.equal(diagnose(input(() => ({ free: 21 }))).rule, 'low');
});
