// "What Brynfort did for you" (lib/helped.js) and where the server counts it: only what really happened
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const H = require('../lib/helped.js'), { loadServer, tempDir } = require('./helpers.js');
process.env.DEVMON_DISK_HOME = fs.realpathSync(tempDir('helped-home')); // not inside the state folder, which Brynfort never removes from
const S = loadServer('helped'), GB = 2 ** 30, MIN = 60000;
const NOW = new Date(2026, 11, 28, 15).getTime(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('adds up bytes and how often, since it began and for the last 7 days', () => {
  const s = H.empty(NOW - 20 * H.DAY);
  H.add(s, NOW - 9 * H.DAY, 'disk', 'Cleared a', 2 * GB); H.add(s, NOW, 'disk', 'Cleared b', GB); H.add(s, NOW, 'mem', 'Stopped c', GB); H.add(s, NOW, 'restarts', 'r');
  const v = H.view(s, NOW);
  assert.deepEqual([v.total.disk, v.total.clears, v.week.disk, v.week.clears, v.total.mem, v.total.stops, v.total.restarts], [3 * GB, 2, GB, 1, GB, 1, 1]);
  assert.deepEqual(v.recent.map((x) => x.what), ['r', 'Stopped c', 'Cleared b', 'Cleared a']);
});
test('nothing freed is not counted, and neither is an agent trying the same thing again', () => {
  const s = H.empty(NOW);
  for (const b of [0, -5, NaN, undefined]) assert.equal(H.add(s, NOW, 'mem', 'x', b), false);
  assert.equal(H.add(s, NOW, 'clears', 'x', 5), false);
  assert.deepEqual([0, 3, 9, 25].map((m) => H.add(s, NOW + m * MIN, 'security', 'Claude: same')), [true, false, false, true]);
  assert.equal(H.view(s, NOW).total.security, 2); assert.equal(s.recent.length, 2);
});
test('old days go, the total stays; a bad file starts over; saving and loading keeps it', () => {
  const s = H.empty(NOW - 90 * H.DAY); H.add(s, NOW - 60 * H.DAY, 'disk', 'old', GB); for (let i = 0; i < 60; i++) H.add(s, NOW, 'disk', `n${i}`, 1);
  assert.deepEqual(Object.keys(s.days), ['2026-12-28']); assert.equal(s.total.disk, GB + 60); assert.equal(s.recent.length, H.RECENT);
  assert.deepEqual(H.clean(JSON.parse(JSON.stringify(s))), s);
  for (const bad of [null, 5, [], { total: 'x', days: 7, recent: 'no' }, { recent: [null, { t: 'x' }, { t: 1, kind: 'nope' }] }]) assert.deepEqual(H.clean(bad), H.empty());
});
test('server: memory counts only for processes that have really ended', async () => {
  S.resetHelped(); S._helpedHooks.wait = 400;
  const run = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' }), a = run(), b = run();
  try {
    S._setLastPs([{ pid: a.pid, rss: 3 * GB, mine: true, name: 'node', group: 'Node (other)' }, { pid: b.pid, rss: 5 * GB, mine: true, name: 'node', group: 'Node (other)' }]);
    S.helpedStop('Stopped both', [a.pid, a.pid, b.pid, 2 ** 30]); S.helpedStop('pressed again', [a.pid]); a.kill('SIGKILL'); await sleep(900);
    assert.deepEqual([S.loadHelped().total.mem, S.loadHelped().total.stops], [3 * GB, 1], 'b is still running');
    S._stopHooks.list = async () => [{ pid: b.pid, mine: true, name: 'node', group: 'Node (other)', command: 'node', born: [Date.now() - 5000, Date.now() - 3000] }]; // ps may be off limits where tests run
    assert.equal((await S.kill(b.pid, true, Date.now())).ok, true); await sleep(900);
    assert.equal(S.loadHelped().total.mem, 8 * GB); assert.equal(S.loadHelped().recent[0].what, 'Stopped Node (other)');
  } finally { a.kill('SIGKILL'); b.kill('SIGKILL'); }
  const f = path.join(S.STATE_DIR, 'data', 'helped.json'); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});
test('server: a deleted folder counts, one moved to the Trash does not, the guard counts once and keeps no command', async () => {
  S.resetHelped(); const home = process.env.DEVMON_DISK_HOME, mk = (d) => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'f'), Buffer.alloc(300000, 1)); };
  const nm = path.join(home, 'code', 'app', 'node_modules'), own = path.join(home, 'Documents', 'old'); fs.mkdirSync(path.dirname(nm), { recursive: true }); fs.writeFileSync(path.join(path.dirname(nm), 'package.json'), '{}'); mk(nm); mk(own);
  { const r = await S.removeDiskItem(nm, 'delete'); assert.equal(r.ok, true, r.msg); } const n = S.loadHelped().total.disk; assert.ok(n >= 290000 && n < 2e6, String(n));
  const t = await S.removeDiskItem(own, 'trash'); assert.equal(t.ok, true, t.msg); assert.equal(S.loadHelped().total.disk, n);
  for (let i = 0; i < 3; i++) S.recordBlocked({ t: Date.now(), kind: 'security', reason: 'reads keys', cmd: 'cat ~/.ssh/SECRETNAME', agent: 'Claude' });
  assert.equal(S.loadHelped().total.security, 1); assert.ok(!fs.readFileSync(path.join(S.STATE_DIR, 'data', 'helped.json'), 'utf8').includes('SECRETNAME'));
});

test('server: the day it started counting is kept, also before anything is counted', () => {
  S.resetHelped(); const since = S.loadHelped().since, f = path.join(S.STATE_DIR, 'data', 'helped.json');
  assert.ok(since > 0); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).since, since);
});

test('server: a stop the system refuses says why; one that worked, or a process that just ended, does not', async () => {
  const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']), ended = new Promise((r) => p.once('exit', r)); await new Promise((r) => p.once('spawn', r));
  assert.equal(S.signalAll([p.pid]), null); await ended;
  assert.equal(S.signalAll([p.pid]), null); // already gone
  const real = process.kill, refuse = new Set([111]);
  process.kill = (pid) => { if (refuse.has(pid)) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' }); return true; };
  try { assert.match(S.signalAll([111]), /refused/); assert.equal(S.signalAll([111, 222]), null); } finally { process.kill = real; }
});
