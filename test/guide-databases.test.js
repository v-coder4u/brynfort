// Good settings for Postgres and Redis: every tip keeps the contract, sizes fit the computer, and nothing to copy can do harm.
// Pure functions only. No database is contacted here.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../lib/guide/databases.js');
const { guide, ANGLES } = require('../lib/guide/index.js');

const MB = 2 ** 20, GB = 2 ** 30, SIZES = [8, 16, 32, 64];
const base = (gb, o = {}) => ({ total: gb * GB, cpus: 8, linux: false, gb, ...o });
const PG = { shared: '128MB', workMem: '4MB', max: 100, conns: 7, container: false, open: false };
const RD = { max: 0, policy: 'noeviction', used: 5 * MB, container: false, open: false };
const nulls = (o) => Object.fromEntries(Object.keys(o).map((k) => [k, null]));
const ODD = {
  postgres: [{ shared: '', workMem: 'lots', max: 0, conns: 0 }, { shared: 128, workMem: NaN, max: NaN, conns: -1, open: 'yes' }, { shared: '16384kB', workMem: '64kB', max: 100, conns: 100 }, { shared: '40GB', workMem: '2GB', max: 5000, conns: 4999 }],
  redis: [{ max: NaN, policy: '', used: NaN }, { max: '0', policy: 7, used: -1 }, { max: 1, policy: '<b>x</b>', used: 0 }, { max: 900 * GB, policy: 'volatile-ttl', used: 30 * GB }, { max: Infinity, used: Infinity, policy: 'allkeys-lru' }],
};
const all = [];
for (const [id, full] of [['postgres', PG], ['redis', RD]]) for (const gb of SIZES) for (const linux of [true, false]) for (const place of [{}, { container: true }, { container: true, open: true }, { container: false, open: true }])
  for (const o of [{}, full, nulls(full), ...ODD[id]]) { const ctx = base(gb, { linux, ...o, ...place }); all.push({ id, ctx, tips: D[id](ctx) }); }
const find = (tips, re) => { const t = tips.find((x) => re.test(x.text)); assert.ok(t, `no tip ${re}`); return t; };
const pg = (gb, o, re) => find(D.postgres(base(gb, o)), re), rd = (gb, o, re) => find(D.redis(base(gb, o)), re);

test('every tip keeps the contract, whatever is known', () => {
  for (const { id, ctx, tips } of all) {
    const why = JSON.stringify(ctx);
    assert.ok(tips.length >= 5 && tips.length <= 6, why);
    assert.deepEqual([...new Set(tips.map((t) => t.angle))].sort(), Object.keys(ANGLES).sort(), why);
    assert.equal(tips[0].angle, 'memory');
    for (const t of tips) {
      for (const k of Object.keys(t)) assert.ok(['angle', 'text', 'sub', 'from', 'now', 'ok', 'copy'].includes(k), k);
      assert.ok(t.text.length > 10 && t.text.length <= 70, `${t.text.length}: ${t.text}`);
      assert.ok(t.sub.length > 40 && t.sub.length <= 230, `${t.sub.length}: ${t.sub}`);
      assert.match(t.from, id === 'postgres' ? /^https:\/\/(www\.postgresql\.org|docs\.docker\.com)\// : /^https:\/\/(redis\.io|docs\.docker\.com|docs\.bullmq\.io)\//);
      if ('ok' in t) { assert.equal(typeof t.ok, 'boolean'); assert.ok(t.now, 'ok needs a now'); }
      if ('now' in t) assert.ok(typeof t.now === 'string' && t.now, why);
      if ('copy' in t) assert.ok(t.copy.label && t.copy.text);
      assert.doesNotMatch(JSON.stringify(t), /NaN|undefined|null|Infinity|\[object|—|–|<b>/, why);
    }
  }
});

test('nothing to copy deletes, empties, restarts or stops something, or holds a password', () => {
  let n = 0;
  for (const { tips } of all) for (const t of tips) if (t.copy) { n++; assert.doesNotMatch(t.copy.text, /\b(drop|delete|truncate|flush\w*|rm|restart|stop|kill|shutdown|terminate\w*|down|prune|del|unlink|password|sudo)\b/i); }
  assert.ok(n > 100);
});

test('nothing known: no now and no ok', () => {
  for (const [id, full] of [['postgres', PG], ['redis', RD]]) for (const gb of SIZES) for (const o of [{}, nulls(full)]) for (const t of D[id](base(gb, o))) assert.ok(!('now' in t) && !('ok' in t), t.text);
});

test('sizes grow with the computer', () => {
  const nums = (f) => SIZES.map(f), grows = (a) => a.every((x, i) => x > 0 && (!i || x > a[i - 1]));
  const val = (s) => { const m = s.match(/(\d+)\s?(MB|GB)/i); return m[1] * (/gb/i.test(m[2]) ? 1024 : 1); };
  assert.deepEqual(nums((g) => val(pg(g, {}, /shared memory/).copy.text)), [128, 256, 512, 1024]);
  assert.deepEqual(nums((g) => val(rd(g, RD, /memory limit/).copy.text)), [128, 256, 512, 1024]);
  assert.deepEqual(nums((g) => val(pg(g, {}, /shared memory/).text)), [128, 256, 512, 1024]);
  assert.ok(grows(nums((g) => val(pg(g, {}, /work_mem/).text))));
});

test('Postgres memory: true, false and not said', () => {
  const s = (gb, shared) => pg(gb, { shared }, /shared memory/);
  assert.equal(s(8, '128MB').ok, true); assert.equal(s(8, '128MB').now, '128 MB'); assert.ok(!s(8, '128MB').copy);
  assert.equal(s(16, '16384kB').now, '16 MB'); assert.ok(!('ok' in s(16, '16384kB')));
  assert.ok(!('ok' in s(64, '128MB')), 'less than suggested is not a fault'); assert.ok(s(64, '128MB').copy);
  assert.equal(s(16, '2GB').ok, true, 'more than suggested can be a choice'); assert.ok(!s(16, '2GB').copy);
  assert.equal(s(16, '8GB').ok, false); assert.match(s(16, '8GB').copy.text, /'256MB'/);
  const w = (gb, workMem, max) => pg(gb, { workMem, max }, /work_mem/);
  assert.equal(w(8, '4MB', 100).ok, true); assert.equal(w(8, '64MB', 100).ok, false); assert.ok(w(8, '64MB', 100).copy);
  assert.ok(!('ok' in w(32, '64MB', 100))); assert.ok(!('ok' in w(8, '64MB')), 'without max_connections it is not known');
});

test('connections are mentioned only when they are nearly used up', () => {
  assert.ok(!('now' in pg(16, PG, /small pool/)));
  const t = pg(16, { ...PG, container: true, conns: 85 }, /small pool/); assert.equal(t.ok, false); assert.equal(t.now, '85 of 100 connections open');
});

test('Postgres without Docker is suggested only on a Mac where it runs in a container', () => {
  const has = (o) => D.postgres(base(16, o)).some((t) => /without Docker/.test(t.text));
  assert.ok(has({ container: true })); assert.ok(!has({ container: true, linux: true })); assert.ok(!has({ container: false })); assert.ok(!has({}));
});

test('open to other devices: said only when known, and a container gets the port line', () => {
  for (const [f, word] of [[pg, /'localhost'/], [rd, /^bind 127\.0\.0\.1$/]]) {
    const t = (o) => f(16, o, /only this computer/);
    assert.equal(t({ open: true, container: false }).ok, false); assert.match(t({ open: true, container: false }).copy.text, word);
    assert.equal(t({ open: false, container: false }).ok, true); assert.ok(!t({ open: false, container: false }).copy);
    assert.ok(!('ok' in t({ container: false }))); assert.ok(!t({ open: true }).copy, 'not known where it runs: no command');
    assert.match(t({ open: true, container: true }).copy.text, /^"127\.0\.0\.1:(\d+):\1"$/); assert.match(t({ open: true, container: true }).from, /docs\.docker\.com/);
  }
});

test('Redis limit: the command is given only when no key can be lost by it', () => {
  const t = (o) => rd(16, o, /memory limit/);
  assert.equal(t(RD).ok, false); assert.equal(t(RD).now, 'No limit'); assert.equal(t(RD).copy.text, 'redis-cli CONFIG SET maxmemory 256mb');
  assert.equal(t({ ...RD, max: 512 * MB }).ok, true); assert.ok(!t({ ...RD, max: 512 * MB }).copy);
  assert.equal(t({ ...RD, max: 32 * GB }).ok, false, 'a limit above all memory is no limit');
  assert.ok(!t({ max: 0 }).copy, 'use not known'); const busy = t({ ...RD, used: 400 * MB }); assert.ok(!busy.copy); assert.match(busy.text + busy.sub, /above what it uses.*400 MB/);
  const s = (used) => rd(16, { used }, /saving to disk/); assert.ok(!('ok' in s(5 * MB))); assert.equal(s(5 * GB).ok, false); assert.equal(s(0).now, 'Uses 0 KB');
});

test('when Redis is full: no verdict, and only the setting that removes nothing can be copied', () => {
  const t = (policy) => D.redis(base(16, { policy })).find((x) => /noeviction/.test(x.sub));
  for (const p of ['noeviction', 'allkeys-lru', 'volatile-lru']) { assert.equal(t(p).now, p); assert.ok(!('ok' in t(p))); }
  assert.match(t('allkeys-lru').copy.text, /noeviction$/); assert.ok(!t('noeviction').copy); assert.ok(!('now' in t('<b>x</b>')));
});

test('the guide takes both parts', () => {
  for (const id of ['postgres', 'redis']) { const g = guide(id, { total: 16 * GB, cpus: 8, linux: false }); assert.match(g.title, /16 GB/); assert.match(g.say, /tips$/); }
});
