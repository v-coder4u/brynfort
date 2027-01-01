// Smart settings for this computer (lib/guide/): the size, the wiring, and that it only advises.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), G = require('../lib/guide/index.js'), Ask = require('../lib/ask.js');
const { loadServer } = require('./helpers.js'), S = loadServer('guide'), GB = 2 ** 30, MB = 2 ** 20, C = (total, x = {}) => ({ total: total * GB, cpus: 8, linux: false, ...x });
test('the size class: what is sold as 16 GB counts as 16, unknown memory gives nothing', () => {
  for (const [g, t] of [[4, 8], [8, 8], [15.5, 16], [16, 16], [18, 32], [24, 32], [36, 64], [64, 64], [128, 64]]) assert.equal(G.tier(g * GB), t, String(g));
  for (const x of [0, null, undefined, NaN]) assert.equal(G.guide('docker', { total: x }), null); assert.equal(G.guide('toString', C(8)), null); assert.equal(G.guide('cobol', C(8)), null);
  assert.equal(G.guide('java', C(8)).title, 'Smart settings for an 8 GB computer'); assert.equal(G.guide('java', C(16)).title, 'Smart settings for a 16 GB computer'); assert.equal(G.guide('java', C(18)).title, 'Smart settings for an 18 GB computer');
});
test('every one, on every size: tips with their page, and nothing made up when nothing is known', () => {
  for (const id of ['postgres', 'redis', 'docker', 'java', 'kube', 'gorust', 'mobile', 'python', 'localai', 'node', 'mysql', 'mariadb', 'mongodb']) for (const g of [8, 16, 32, 64]) for (const linux of [false, true]) {
    const v = G.guide(id, C(g, { linux })); assert.ok(v.tips.length >= 4, id); assert.match(v.say, /^\d+ tips$/); assert.doesNotMatch(JSON.stringify(v), /undefined|NaN|null|—/);
    for (const t of v.tips) { assert.match(t.from, /^https:\/\//); assert.ok(t.text && t.sub); assert.equal(t.now, undefined); assert.equal(t.ok, undefined); }
  }
});
test('the server adds what it read, and only that', () => {
  const pg = S.withGuides({ postgres: { state: 'ok', shared_buffers: '128MB', work_mem: '4MB', max_connections: 100, conns: 5 }, redis: require('../lib/databases/redis.js').judge({ name: 'Redis', version: '8', run: 'x', clients: 1, used: MB, max: 0, policy: 'noeviction', refusedWrites: 0 }).view }); // the view as it really is, not one made for this test
  assert.deepEqual(pg.redis.guide.tips.filter((t) => ['No limit', 'noeviction'].includes(t.now)).map((t) => t.now), ['No limit', 'noeviction']);
  assert.ok(pg.postgres.guide.tips.some((t) => /128 ?MB/.test(t.now || ''))); assert.ok(pg.redis.guide.tips.some((t) => t.now)); assert.equal(pg.postgres.conns, 5); assert.match(pg.redis.guide.say, /^6 tips.*worth a look/);
  const off = S.withGuides({ postgres: { state: 'hidden' }, redis: null }); assert.equal(off.postgres.guide, undefined); assert.equal(off.redis, null); assert.ok(S.withGuides({ postgres: { state: 'not-running' }, redis: null }).postgres.guide.tips.every((t) => t.now === undefined));
  const d = S.dockerGuide({ state: 'running', info: { mem: 4 * GB, os: 'Docker Desktop', version: '29' }, list: [{ name: 'a', state: 'running', limit: 0, health: null, ports: [] }, { name: 'b', state: 'exited', limit: 0, health: null, ports: [] }] }, []); assert.ok(d.tips.some((t) => t.now)); assert.ok(S.dockerGuide({ state: 'stopped' }, []).tips.every((t) => t.now === undefined));
  const j = S.javaGuide([{ name: 'shop', kind: 'spring', heap: { max: GB } }, { name: 'Gradle', kind: 'gradle', heap: { max: 777 * GB } }, { name: 'x', unread: true }], []); assert.doesNotMatch(JSON.stringify(j), /777/); // a size no computer here has: the tips also name the real memory
});
test('asking for advice gives it; asking how something is doing doesn\'t', () => {
  const ctx = { d: { mem: { total: 8 * GB, freePct: 40, used: 4 * GB }, services: [], detected: [] }, stacks: { cards: [{ id: 'docker', name: 'Docker', found: true, say: 'Fine.', items: [], guide: G.guide('docker', C(8)) }] }, dbs: { postgres: { guide: G.guide('postgres', C(8, { shared: '128MB' })) } } };
  for (const q of ['How much memory should Docker get?', 'best practices for docker on 8gb', 'good settings for docker', 'smart settings for docker']) { const r = Ask.answer(q, ctx); assert.match(r.say, /Smart settings for an 8 GB computer: Docker/, q); assert.ok(r.lines.length > 2); }
  assert.match(Ask.answer('What are smart settings for Postgres?', ctx).say, /Postgres/); for (const q of ['How is Docker doing?', 'why is docker using 8 GB']) assert.equal(Ask.answer(q, ctx).say, 'Fine.', q); assert.match(Ask.answer('best settings for redis', ctx).say, /in its row on Stacks/);
});

test('Docker with a kind cluster in it: the same number as in the Kubernetes row', () => {
  for (const g of [16, 32, 64]) { const n = (id, x) => G.guide(id, C(g, x)).tips[0].text.match(/about (\d+) GB/)[1]; assert.equal(n('docker', { kind: true }), n('kube', { kind: 'kind' }), `${g} GB`); }
  assert.match(G.guide('docker', C(16)).tips[0].text, /about 4 GB/); assert.match(G.guide('docker', C(8, { kind: true })).tips[0].text, /about 2 GB/, 'on 8 GB the Kubernetes row advises a lighter one');
});

test('Ask knows the smart settings of every row', () => {
  const card = (id) => ({ id, name: id, found: true, say: 'Fine.', items: [], guide: G.guide(id, C(16)) });
  const ctx = { d: { mem: { total: 16 * GB, freePct: 40, used: 4 * GB }, services: [], detected: [] }, stacks: { cards: ['kube', 'node', 'python', 'localai', 'mobile', 'gorust'].map(card) }, dbs: { more: Object.fromEntries(['mysql', 'mariadb', 'mongodb'].map((id) => [id, { guide: G.guide(id, C(16)) }])) } };
  for (const w of ['Kubernetes', 'Node', 'Python', 'Ollama', 'Android', 'Rust', 'MySQL', 'MariaDB', 'MongoDB']) { const r = Ask.answer(`smart settings for ${w}`, ctx); assert.match(r.say, /Smart settings for a 16 GB computer/, w); assert.ok(r.lines.length > 2, w); }
});

test('two rows never judge the same thing differently', () => {
  const vm = 7.66 * GB, d = G.guide('docker', C(16, { kind: true, vm, app: 'Docker Desktop' })).tips[0], k = G.guide('kube', C(16, { kind: 'kind', room: vm })).tips[0]; assert.equal(d.ok, true); assert.equal(k.ok, true);
  const known = require('../lib/guide/mydb.js').known, two = { servers: [{ open: false }, { open: true, box: 'shop-mysql' }] }, tip = G.guide('mysql', C(16, known(two))).tips.find((t) => t.angle === 'safety'); assert.equal(tip.ok, false, 'one of the two can be reached by other devices'); assert.doesNotMatch(tip.now, /Only this/);
});
