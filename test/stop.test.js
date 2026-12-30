// Stopping: a pid is a number the system gives out again, so a stop must reach the process that was picked and no
// other. Real processes started here; the process list is made up, so no test needs ps.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const { loadServer } = require('./helpers.js');
const S = loadServer();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kids = [];
// deaf: it ignores a polite "please quit"
const run = async (deaf, detached) => { const c = spawn(process.execPath, ['-e', `${deaf ? "process.on('SIGTERM', () => {});" : ''} console.log('up'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'ignore'], detached: !!detached }); kids.push(c); await new Promise((r) => c.stdout.once('data', r)); return c; };
const lives = (c) => c.exitCode === null && c.signalCode === null;
const row = (c, startedAgo, o = {}) => ({ pid: c.pid, ppid: 1, pgid: c.pid, rss: 1, cpu: 0, mine: true, name: 'node', group: 'Node (other)', command: 'node x', born: [Date.now() - startedAgo - 1000, Date.now() - startedAgo], ...o });
const lists = (...ls) => { let i = 0; S._stopHooks.list = async () => ls[Math.min(i++, ls.length - 1)]; };
S._stopHooks.wait = 150;
test.after(() => { for (const c of kids) c.kill('SIGKILL'); });

test('ps: a process gets the moments between which it can have started; without a running time, none', () => {
  const T = 1_000_000_000, [a, b] = S.parsePs(' 10 1 10 5 0.0 01:05 me node a\n 11 1 11 5 0.0 - me node b\n', 'me', T, T + 400);
  assert.deepEqual(a.born, [T - 66000, T + 400 - 65000]); assert.equal(b.born, null);
  assert.equal(S.parsePs('', 'me', T, T + 400).at, T + 400);
});
test('Stop: the process that was picked is stopped', async () => {
  const c = await run(); lists([row(c, 60000)]);
  assert.equal((await S.kill(c.pid, false, Date.now() - 5000)).ok, true); await sleep(300); assert.equal(lives(c), false);
});
test('Stop: a program that got the number after the list was read is left alone, also by a forced stop', async () => {
  const c = await run(); lists([row(c, 10000, { name: 'postgres' })]);
  for (const force of [false, true]) { const r = await S.kill(c.pid, force, Date.now() - 60000); assert.equal(r.ok, false); assert.match(r.msg, /Nothing was stopped.*postgres/); }
  await sleep(200); assert.equal(lives(c), true);
});
test('Stop: nothing is signalled when the check can\'t be made', async () => {
  const c = await run(), now = Date.now();
  lists([row(c, 60000)]); assert.match((await S.kill(c.pid, false)).msg, /Reload/);
  lists([]); assert.match((await S.kill(c.pid, false, now)).msg, /nothing was stopped/);
  lists([row(c, 60000, { born: null })]); assert.equal((await S.kill(c.pid, false, now)).ok, false);
  lists([row(c, 60000, { mine: false })]); assert.match((await S.kill(c.pid, false, now)).msg, /Not your process/);
  lists([{ ...row(c, 60000), pid: c.pid + 1 }]); assert.match((await S.kill(c.pid, false, now)).msg, /isn't running/);
  await sleep(200); assert.equal(lives(c), true);
});
test('the forced end after a polite stop: the same process ends; one that took its number does not', async () => {
  const a = await run(true), b = await run(true), was = [row(a, 60000), row(b, 60000)];
  lists([row(a, 60200, { command: 'renamed itself while closing' }), row(b, 100)]); S.forceLater(was); await sleep(600);
  assert.equal(lives(a), false, 'the same process'); assert.equal(lives(b), true, 'a new program with the old number');
});
test('the forced end: a group only while one of its own processes lives; a list that fails is read once more', async () => {
  const a = await run(true, true), b = await run(true, true);
  lists([], [row(a, 60000), row(b, 100)]); S.forceLater([row(a, 60000), row(b, 60000)], [a.pid, b.pid]); await sleep(700);
  assert.equal(lives(a), false); assert.equal(lives(b), true);
});
test('a detected server: only what already ran when the page showed it', async () => {
  const a = await run(), b = await run(), t = Date.now() - 20000;
  S.setSnapshot({ t, psAt: t, services: [], detected: [{ id: 'auto-1', name: 'shop', pids: [a.pid, b.pid] }] });
  lists([row(a, 60000), row(b, 5000)]); assert.equal((await S.stopService('auto-1')).ok, true); await sleep(500);
  assert.equal(lives(a), false); assert.equal(lives(b), true);
  lists([row(b, 5000)]); assert.match((await S.stopService('auto-1')).msg, /isn't running/);
});
test('a server Brynfort started is known by its number and its start', async () => {
  const c = await run(); S._spawned('web', c.pid, Date.now() - 60000);
  assert.equal(S.ourSpawn('web', [row(c, 59500)]), c.pid); assert.equal(S.ourSpawn('web', []), c.pid, 'only just started');
  assert.equal(S.ourSpawn('web', [row(c, 10000)]), null, 'another program has the number');
});
test('seen in a list before the page was: still the same, even if the clock was set since', async () => {
  const c = await run(), t = Date.now() - 60000, was = row(c, 3600e3, { tick: '77' }); S.FIRST.set(c.pid, { p: was, at: t - 5000 });
  lists([row(c, 1000, { tick: '78' })]); assert.equal((await S.kill(c.pid, false, t)).ok, false, 'another start: another process'); assert.equal(lives(c), true);
  lists([row(c, 1000, { tick: '77' })]); assert.equal((await S.kill(c.pid, false, t)).ok, true);
});
test('Restart does not start a second copy when it can\'t tell what runs', async () => {
  const n = []; const was = { ...S._startHooks }; Object.assign(S._startHooks, { ports: async () => ({}), spawn: (...a) => { n.push(a); return { pid: 2 ** 22, unref() {} }; } });
  S.getConfig().services = [{ id: 'w', name: 'W', cwd: process.cwd(), port: 45872, cmd: 'x', capMb: 100, kind: 'node' }]; lists([]);
  try { const r = await S.restartService('w'); assert.equal(r.ok, false); assert.match(r.msg, /Couldn't check/); assert.equal(n.length, 0); } finally { Object.assign(S._startHooks, was); }
});
test('every Stop on the page says when its list was read', () => {
  const page = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  const uses = [...page.matchAll(/'\/api\/kill'[^\n]{0,60}/g)].map((m) => m[0]); assert.equal(uses.length, 2); for (const u of uses) assert.match(u, /seen/, u);
});
test('a stack\'s Stop: same command and same start', async () => {
  const c = await run(), was = row(c, 60000);
  lists([row(c, 5000)]); assert.equal(await S.stopIfSame(was), false); lists([row(c, 60000, { command: 'other' })]); assert.equal(await S.stopIfSame(was), false);
  assert.equal(lives(c), true); lists([row(c, 60000)]); assert.equal(await S.stopIfSame(was), true);
});
