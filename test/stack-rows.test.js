// The order of the Stacks page: what runs first, the most memory on top.
const { test } = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), GB = 2 ** 30, MB = 2 ** 20;
const a = page.indexOf('const PARTS = ['), b = page.indexOf('function toRow('), lv = page.match(/^const stackLv = .*$/m)[0];
const order = new Function(`${lv}\n${page.slice(a, b)}\nreturn (rows, last = [], keep) => orderRows(rows, last, keep).map((l) => l.map((x) => x.id).join());`)();

test('running first and biggest on top; not running and not known apart', () => {
  const rows = [{ id: 'kube', on: null }, { id: 'go', on: false, use: 0 }, { id: 'redis', on: true, use: 3 * MB }, { id: 'docker', on: true, use: 7 * GB }, { id: 'java', on: true, use: 2 * GB, lv: 'bad' }, { id: 'pg', on: true, use: null }, { id: 'odd' }];
  assert.deepEqual(order(rows), ['docker,java,redis,pg', 'kube,odd', 'go']);
});
test('what doesn\'t run is grey, a warning stays one, and Containers never stands beside Docker', () => {
  const c = page.indexOf('const shownRows = '), d = page.indexOf('function drawRows('), shown = new Function('ROWS', `${lv}\n${page.slice(c, d)}\nreturn shownRows({ hidden: [] }).map((x) => x.id + ':' + x.lv).join();`);
  const dbs = [{ id: 'db-docker', on: null, lv: 'off' }, { id: 'db-redis', on: true, lv: 'ok' }];
  assert.equal(shown({ stacks: [{ id: 'docker', on: false, lv: 'ok' }, { id: 'go', on: false, lv: 'warn' }], dbs }), 'docker:off,go:warn,db-redis:ok'); assert.equal(shown({ stacks: [], dbs }), 'db-docker:off,db-redis:ok');
});
test('rows stay where they are while someone reads, but a new one still finds its place', () => {
  const rows = [{ id: 'a', on: true, use: 1 }, { id: 'b', on: true, use: 2 }];
  assert.equal(order(rows, ['a', 'b'], true)[0], 'a,b'); assert.equal(order(rows, ['a', 'b'], false)[0], 'b,a'); assert.equal(order([...rows, { id: 'c', on: true, use: 3 }], ['a', 'b'], true)[0], 'c,b,a');
});
test('each stack says if it runs and what it holds; unknown is never 0', () => {
  const I = require('../lib/stacks/index.js'), K = require('../lib/stacks/kube.js'), D = require('../lib/stacks/docker.js'), P = require('../lib/stacks/python.js'), M = require('../lib/stacks/mobile.js'), R = require('../lib/stacks/gorust.js');
  const at = (c) => [c.on, c.use];
  assert.deepEqual(at(I.nodeCard([], [], true)), [false, 0]); assert.deepEqual(at(I.nodeCard([{ name: 'web', kind: 'node', running: true, rss: GB }], [], true)), [true, GB]);
  const j = { pid: 5, name: 'Gradle', unread: true, rss: GB, say: '' }; assert.deepEqual(at(I.javaCard([j], true, [{ pid: 5, name: 'Gradle', rss: GB, state: 'quiet', say: '' }, { pid: 6, name: 'Kotlin', rss: GB, state: 'quiet', say: '' }])), [true, 2 * GB], 'a helper in both lists counts once');
  assert.deepEqual(at(P.judge({ procs: [], installed: true })), [false, 0]); assert.deepEqual(at(M.judge({ procs: [], xcode: true })), [false, 0]); assert.deepEqual(at(R.judge({ procs: [], installed: true })), [false, 0]);
  const here = { ok: true, kind: 'kind', context: 'kind-x' }; assert.deepEqual(at(K.judge({ installed: false })), [false, null]); assert.deepEqual(at(K.judge({ installed: true, at: { ok: false, on: null, say: '' } })), [null, null]); assert.deepEqual(at(K.judge({ installed: true, at: here, pods: null })), [null, null]); assert.deepEqual(at(K.judge({ installed: true, at: here, pods: [], top: null })), [true, null]);
  assert.deepEqual(at(D.judge({ state: 'stopped', lv: '', say: '' })), [false, null]); assert.equal(D.judge({ state: 'timeout', lv: '', say: '' }).on, null); assert.deepEqual(at(D.judge({ state: 'stopped', lv: '', say: '' }, { vmRss: 2 * GB })), [true, 2 * GB]);
});

test('the line at the top names what matters most', () => {
  const c = page.indexOf('function stackLead('), d = page.indexOf('// the rows this person wants to see.'), lead = new Function(`${lv}\n${page.slice(c, d)}\nreturn stackLead;`)();
  const mem = { total: 16 * GB, freePct: 40 }, say = (rows, m = mem) => { const r = lead(rows, m, 15); return [r.lv, r.say, r.links.map((x) => x.name || x).join('').trim()]; };
  const redis = { id: 'r', name: 'Redis', on: true, use: MB, real: true, mem: ['1 MB', 'in use'], lv: 'ok', say: 'Running.' }, docker = { id: 'd', name: 'Docker', on: true, use: 8 * GB, real: true, mem: ['8 GB', 'in use'], lv: 'ok', say: 'Running.' }, pg = { id: 'p', name: 'Postgres', on: null, lv: 'off', say: '' };
  assert.deepEqual(say([redis]), ['', 'Redis is running, and nothing needs a look.', 'It takes very little memory.']);
  assert.deepEqual(say([redis, docker, pg]), ['', 'Redis and Docker are running, and nothing needs a look.', "Docker holds the most: 8 GB, 50% of this computer's memory. Postgres couldn't be checked."]);
  assert.deepEqual(say([redis, docker], { ...mem, freePct: 8 }), ['warn', 'Memory is tight, and Docker holds the most here: 8 GB.', "Close what you don't need in Docker first."]); assert.equal(say([redis], { ...mem, freePct: 8 })[0], '', 'a small one is not to blame');
  assert.deepEqual(say([{ ...redis, lv: 'bad', say: 'Refusing new data.' }, { ...docker, lv: 'warn' }]), ['bad', 'Start with Redis: Refusing new data.', 'Open Redis. After that: Docker.']);
  assert.equal(say([pg])[1], 'Nothing was seen running.'); assert.equal(say([{ ...redis, on: false }])[1], 'None of your stacks is running.'); assert.equal(say([{ ...redis, real: undefined }])[2], 'What runs is on top.');
});
