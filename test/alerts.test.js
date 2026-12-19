// One-click fixes on Brynfort's alerts (lib/alerts.js) and the server's /api/notice-action runner.
const test = require('node:test');
const assert = require('node:assert');
const { loadServer, fakeSnapshot } = require('./helpers.js');
const A = require('../lib/alerts.js');

const MB = 2 ** 20, GB = 2 ** 30;
const server = (id, name, rss, extra = {}) => ({ id, name, rss, running: true, pids: [1000 + rss / MB], ...extra });

test('memoryFixes: the leaking server first, then the biggest, then quiet', () => {
  const s = {
    services: [server('api', 'api', 900 * MB)],
    detected: [server('auto-1', 'shop (Next.js)', 1.4 * GB, { detected: true }), server('auto-2', 'tiny', 120 * MB, { detected: true })],
    leaks: [{ pid: 1000 + 900, name: 'node' }],
    orphans: [],
  };
  const f = A.memoryFixes(s);
  assert.deepStrictEqual(f.map((x) => x.kind), ['restart-server', 'stop-server', 'snooze']);
  assert.strictEqual(f[0].server, 'api');
  assert.strictEqual(f[1].label, 'Stop shop (Next.js) (1.4 GB)');
});

test('memoryFixes: small servers are not offered; leftovers are', () => {
  const s = { services: [], detected: [server('auto-2', 'tiny', 120 * MB, { detected: true })], orphans: [{ rss: 200 * MB }, { rss: 100 * MB }] };
  const f = A.memoryFixes(s);
  assert.deepStrictEqual(f.map((x) => x.label), ['Stop 2 leftovers (300 MB)', 'Quiet for 1 hour']);
});

test('memoryFixes: nothing that is not a server (Claude, apps, databases) is offered', () => {
  const s = { services: [], detected: [], claude: [{ pid: 5, rss: 3 * GB }], groups: [{ name: 'Postgres', rss: 2 * GB }], leaks: [{ pid: 5 }], orphans: [] };
  assert.deepStrictEqual(A.memoryFixes(s).map((x) => x.kind), ['snooze']);
});

test('withIds and stale', () => {
  const acts = A.withIds([{ kind: 'stop-server', server: 'api', label: 'Stop api (1 GB)' }, { kind: 'snooze', label: 'Quiet' }]);
  assert.deepStrictEqual(acts.map((a) => a.id), ['a0', 'a1']);
  const n = { t: 0, actions: acts }, s = { services: [server('api', 'api', GB)] };
  assert.strictEqual(A.stale(n, acts[0], 60000, s), null);
  assert.match(A.stale(n, acts[0], 31 * 60000, s), /old/);
  assert.match(A.stale(n, acts[0], 60000, { services: [] }), /api isn't running/);
  assert.match(A.stale(null, null, 0, s), /gone/);
  assert.strictEqual(A.stale(n, { ...acts[0], done: true }, 0, s), 'Already done.');
});

test('server: a low-memory alert carries fixes, and the chosen one runs once', async () => {
  const S = loadServer('alerts', { notify: true });
  const snap = { ...fakeSnapshot({ freePct: 5 }), leaks: [], events: [] };
  snap.detected = [server('auto-1', 'shop (Next.js)', 1.4 * GB, { detected: true })];
  S.setSnapshot(snap);
  await S.guard(snap);
  const n = S.NOTICES.at(-1);
  assert.match(n.msg, /Memory critical/);
  assert.deepStrictEqual(n.actions.map((a) => a.label), ['Stop shop (Next.js) (1.4 GB)', 'Quiet for 1 hour']);

  const quiet = n.actions.find((a) => a.kind === 'snooze');
  const r = await S.noticeAction(n.id, quiet.id);
  assert.ok(r.ok);
  assert.match((await S.noticeAction(n.id, quiet.id)).msg, /Already done/);
  assert.match((await S.noticeAction(n.id, 'a9')).msg, /gone/);
  assert.match((await S.noticeAction(12345, 'a0')).msg, /gone/);
});
