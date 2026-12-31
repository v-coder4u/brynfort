// The Redis row: which program is asked, what goes with the question, and what is said when it can't be read.
// The servers are fakes, or a temporary Redis made here in its own folder. No test talks to a Redis of this computer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { tempDir, loadServer } = require('./helpers.js');

const home = tempDir('redis-home');
process.env.HOME = home; process.env.REDISCLI_AUTH = 'canary-7c1';
const S = loadServer('redis', { postgres: false });
const RD = require('../lib/databases/redis.js');
const PG = require('../lib/databases/postgres.js');
const { redact } = require('../lib/security/secrets.js');
const realCli = S._dbHooks.redisCli;

const INFO = (o = {}) => Object.entries({ redis_version: '8.4.0', run_id: 'a'.repeat(40), uptime_in_seconds: 600, server_time_usec: '1798700000000000', connected_clients: 4, used_memory: 5 << 20, used_memory_peak: 6 << 20, maxmemory: 0, maxmemory_policy: 'noeviction',
  loading: 0, rdb_last_bgsave_status: 'ok', rdb_last_save_time: 1798699900, rdb_changes_since_last_save: 3, aof_enabled: 0, aof_last_write_status: 'ok', ...o }).map(([k, v]) => `${k}:${v}`).join('\r\n');
// a stand-in redis-cli: writes down what it was given, then prints the answer
const bin = tempDir('redis-bin'), cli = path.join(bin, 'redis-cli'), seen = path.join(bin, 'seen');
const answer = (out, err = '', code = 0) => { fs.writeFileSync(path.join(bin, 'out'), out); fs.writeFileSync(path.join(bin, 'err'), err); fs.rmSync(seen, { force: true });
  fs.writeFileSync(cli, `#!/bin/sh\n{ echo "args $*"; /usr/bin/env; } > '${seen}'\ncat '${bin}/out'; cat '${bin}/err' >&2; exit ${code}\n`, { mode: 0o755 }); };
const proc = (o) => ({ pid: 601, ppid: 1, mine: true, name: 'redis-server', command: '/opt/homebrew/opt/redis/bin/redis-server 127.0.0.1:6379', ...o });
const hooks = (holder, more = {}) => { S._dbReset(); Object.assign(S._dbHooks, { redisPort: 6379, redisCli: () => cli, list: () => (holder ? [holder] : []), ports: async () => (holder ? { [holder.pid]: ['6379'] } : {}), holders: () => (holder ? [{ pid: holder.pid, host: '127.0.0.1' }] : []), ...more }); };
const ask = (holder = proc(), more) => { hooks(holder, more); return S.redisView(); };
const asked = () => fs.existsSync(seen);

test('R1: what couldn\'t be read is never fine', async () => {
  for (const [out, err, state] of [['NOAUTH Authentication required.\n', '', 'needs-password'], ['', '(error) NOAUTH Authentication required.', 'needs-password'], ['NOPERM User default has no permissions to run the \'info\' command\n', '', 'not-allowed'], ['DENIED Redis is running in protected mode', '', 'not-allowed'],
    ['LOADING Redis is loading the dataset in memory\n', '', 'starting'], [INFO({ loading: 1, loading_loaded_perc: '40.21' }), '', 'starting'], ['BUSY Redis is busy running a script.', '', 'busy'], ['', '', 'bad-reply'], ['used_memory:5\r\n', '', 'bad-reply'], [INFO({ used_memory: 'x' }), '', 'bad-reply'], ['HTTP/1.1 400 Bad Request', '', 'bad-reply']]) {
    answer(out, err); const r = await ask(); assert.equal(r.state, state, `${out}${err}`); assert.notEqual(r.lv, 'ok'); assert.equal(r.unread, true); assert.equal(r.used, undefined); assert.ok(r.say);
  }
  answer(INFO({ loading: 1, loading_loaded_perc: '40.21' })); assert.match((await ask()).say, /40% of its data/);
});
test('a normal Redis is fine, also without a memory limit (R4, R5)', async () => {
  answer(INFO()); const r = await ask(); assert.equal(r.lv, 'ok'); assert.equal(r.say, 'Running, 3 connections open.', 'the look itself isn\'t counted'); assert.equal(r.limit, 0); assert.equal(r.look, '');
  assert.equal(r.since, 1798699400); assert.equal(r.saved, 1798699900); assert.doesNotMatch(JSON.stringify(r), /256/);
  answer(INFO({ rdb_last_save_time: 1798699400 })); assert.equal((await ask()).saved, null, 'Redis sets this time when it starts: that is no save');
  answer(INFO({ uptime_in_seconds: '' })); assert.equal((await ask()).saved, 'unknown');
  answer(INFO({ maxmemory: 1 << 20 })); assert.match((await ask()).whenFull, /refuses new data/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'), /Set one, e\.g\. 256mb|Running, with a memory limit/);
});
test('R2: nothing around Brynfort goes with the question', async () => {
  answer(INFO()); await ask(); const got = fs.readFileSync(seen, 'utf8'); assert.match(got, /^args -h 127\.0\.0\.1 -p 6379 INFO\n/); assert.doesNotMatch(got, /canary|AUTH|DEVMON/);
});
test('R3, R6: each case has its own words, and a stranger isn\'t asked', async () => {
  answer(INFO()); const says = new Set();
  const see = async (state, holder, more) => { fs.rmSync(seen, { force: true }); const r = await ask(holder, more); assert.equal(r.state, state, JSON.stringify(r)); says.add(r.say); return asked(); };
  assert.equal(await see('not-running', null), false);
  assert.equal(await see('no-cli', proc(), { redisCli: () => null }), false);
  assert.equal(await see('not-redis', proc({ name: 'node', command: 'node server.js' })), false);
  assert.equal(await see('tunnel', proc({ name: 'ssh', command: 'ssh -L 6379:prod-cache:6379 bastion' })), false);
  assert.equal(await see('other-port', null, { list: () => [proc()], ports: async () => ({ 601: ['6380'] }) }), false);
  assert.equal(await see('other-account', null, { holders: () => [{ pid: 0, host: '127.0.0.1' }] }), false);
  assert.equal(says.size, 6);
  assert.equal(await see('ok', proc({ name: 'com.docker.backend', command: '/Applications/Docker.app/Contents/MacOS/com.docker.backend' })), true);
  assert.equal(await see('ok', null, { list: () => [proc({ mine: false })], holders: () => [{ pid: 0, host: '127.0.0.1' }] }), true, 'a system Redis on Linux');
  answer('', 'Could not connect to Redis at 127.0.0.1:6379: Connection refused', 1); assert.equal(await see('elsewhere', null, { list: () => [proc()], ports: async () => ({}) }), true);
});
test('a redis-cli that hangs is ended, and isn\'t asked again at once', async () => {
  answer(''); fs.writeFileSync(cli, `#!/bin/sh\necho x >> '${seen}'\nexec sleep 30\n`, { mode: 0o755 }); const t = Date.now();
  const r = await ask(); assert.equal(r.state, 'timeout'); assert.ok(Date.now() - t < 6000); await S.redisView(); assert.equal(fs.readFileSync(seen, 'utf8'), 'x\n');
});
test('R7 to R9: known places first, only a safe file, Valkey by its own name', async () => {
  const p = RD.places('/tmp/project/bin:relative:/usr/bin'); assert.equal(p[0], '/opt/homebrew/bin/redis-cli'); assert.ok(p.indexOf('/tmp/project/bin/redis-cli') > p.indexOf('/usr/bin/valkey-cli')); assert.ok(!p.some((x) => x.startsWith('relative')));
  answer(INFO()); assert.equal(PG.fileProblem(cli, undefined, RD.CLI), null); fs.chmodSync(cli, 0o777); assert.match(PG.fileProblem(cli, undefined, RD.CLI), /Other people/); assert.ok(PG.fileProblem(cli), 'still no psql');
  answer(INFO({ redis_version: '7.2.4', server_name: 'valkey', valkey_version: '9.0.1' })); const r = await ask(proc({ command: '/usr/bin/valkey-server *:6379' })); assert.equal(r.name, 'Valkey'); assert.equal(r.version, '9.0.1');
});
test('R10: words from a server are cleaned and short', async () => {
  answer(INFO({ redis_version: `8.4\u001b[31m\u202e${'x'.repeat(5000)}`, run_id: '\u001b[2J' })); const r = await ask(); assert.ok(r.version.length <= 20); assert.doesNotMatch(JSON.stringify(r), /\\u001b|\u202e/);
});
test('a failed save, and "refusing" only when the counter was seen to rise', () => {
  const at = (o, before) => RD.judge(RD.parse(INFO(o)), before), bad = { rdb_last_bgsave_status: 'err' };
  const a = at({ ...bad, errorstat_MISCONF: 'count=5' }); assert.equal(a.view.lv, 'warn'); assert.match(a.view.look, /may be refusing/, 'an old count proves nothing');
  const b = at({ ...bad, errorstat_MISCONF: 'count=9' }, a.keep); assert.equal(b.view.lv, 'bad'); assert.match(b.view.say, /Refusing new data/);
  assert.equal(at({ ...bad, errorstat_MISCONF: 'count=9' }, b.keep).view.lv, 'bad', 'still so while the save keeps failing');
  assert.equal(at({ errorstat_MISCONF: 'count=9' }, b.keep).view.lv, 'ok', 'a good save ends it');
  assert.equal(at({ ...bad, run_id: 'b'.repeat(40), errorstat_MISCONF: 'count=7' }, a.keep).view.lv, 'warn', 'after a restart it counts anew');
  assert.equal(at({ ...bad, errorstat_MISCONF: 'count=1' }, b.keep && a.keep).view.lv, 'warn', 'counters that were reset fall');
  assert.equal(at({ aof_enabled: 1, aof_last_write_status: 'err' }).view.lv, 'warn'); assert.equal(at({ aof_last_write_status: 'err' }).view.lv, 'ok', 'the log is off');
});
test('R12, R13: Redis isn\'t force-stopped, and its save helper isn\'t stopped', async () => {
  const stops = S._stopHooks, old = stops.list, born = [Date.now() - 61e3, Date.now() - 60e3];
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' });
  try {
    const as = (command) => { stops.list = async () => [{ pid: child.pid, ppid: 1, pgid: child.pid, mine: true, name: 'x', group: 'Redis', command, rss: 1, born }]; };
    as('/opt/homebrew/bin/redis-server *:6379'); const r = await S.kill(child.pid, true, Date.now()); assert.equal(r.ok, false); assert.match(r.msg, /Use Stop/);
    for (const h of ['redis-rdb-bgsave *:6379', 'valkey-aof-rewrite *:6379']) for (const force of [true, false]) { as(h); const x = await S.kill(child.pid, force, Date.now()); assert.equal(x.ok, false); assert.match(x.msg, /saving its data/); }
    assert.equal(child.exitCode, null); assert.equal(child.signalCode, null);
  } finally { stops.list = old; child.kill('SIGKILL'); }
});
test('R14: a server\'s forced end leaves its Redis time to save', async () => {
  const stops = S._stopHooks, old = { ...stops }, stay = ['-e', 'process.on("SIGTERM",()=>{});setInterval(()=>{},1e3);console.log(1)'], kids = [spawn(process.execPath, stay), spawn(process.execPath, stay)];
  await Promise.all(kids.map((k) => new Promise((r) => k.stdout.once('data', r))));
  try {
    const born = [Date.now() - 61e3, Date.now() - 60e3], rows = kids.map((k, i) => ({ pid: k.pid, ppid: 1, pgid: k.pid, mine: true, name: 'x', group: 'x', born, rss: 1, command: i ? 'redis-server *:6379' : 'node dev.js' }));
    stops.list = async () => rows; stops.wait = 20; S._forceLater(rows, []); await new Promise((r) => kids[0].once('exit', r)); await new Promise((r) => setTimeout(r, 150));
    assert.equal(kids[0].signalCode, 'SIGKILL'); assert.equal(kids[1].exitCode ?? kids[1].signalCode, null);
  } finally { Object.assign(stops, old); for (const k of kids) k.kill('SIGKILL'); }
});
test('R15: Redis passwords in shown commands are hidden', () => {
  for (const c of ['valkey-cli -a FAKEpw1 ping', 'redis-cli -a FAKEpw1', 'redis-server --requirepass FAKEpw1 --port 1', 'docker run redis --masterauth FAKEpw1', 'redis-cli CONFIG SET requirepass FAKEpw1', 'redis-cli AUTH FAKEpw1', 'redis-cli -p 1 auth me FAKEpw1']) assert.doesNotMatch(redact(c), /FAKE/, c);
  for (const c of ['redis-cli get author', 'redis-server --port 6380', 'redis-cli -n 1 ping']) assert.equal(redact(c), c);
});

const SRV = ['/opt/homebrew/bin/redis-server', '/usr/local/bin/redis-server', '/usr/bin/redis-server'].find((f) => fs.existsSync(f)), CLI = realCli();
test('with a real, temporary Redis: fine, a failed save, refused data, stopped, a password', { skip: SRV && CLI ? false : 'Redis isn\'t installed here' }, async () => {
  const dir = tempDir('redis-real'), port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  let kid; const env = { PATH: '/usr/bin:/bin', HOME: dir }, tell = (...a) => spawnSync(CLI, ['-h', '127.0.0.1', '-p', String(port), ...a], { env, encoding: 'utf8', timeout: 3000 }).stdout;
  const start = async (...more) => { kid = spawn(SRV, ['--bind', '127.0.0.1', '--port', String(port), '--dir', dir, '--save', '900 1', '--appendonly', 'no', ...more], { env, stdio: 'ignore' }); for (let i = 0; i < 50 && !tell('PING'); i++) await new Promise((r) => setTimeout(r, 100)); };
  const end = () => new Promise((r) => { if (kid.exitCode != null || kid.signalCode) return r(); kid.once('exit', r); kid.kill('SIGKILL'); }), until = async (f) => { for (let i = 0; i < 40 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); };
  const look = () => S.redisView();
  try {
    await start(); assert.match(tell('INFO', 'server'), new RegExp(`process_id:${kid.pid}\\b`), 'only the one made here');
    hooks(proc(), { redisPort: port, redisCli: realCli });
    let r = await look(); assert.equal(r.lv, 'ok', JSON.stringify(r)); assert.equal(r.conns, 0); assert.equal(r.saved, null);
    tell('SET', 'demo', '1'); fs.chmodSync(dir, 0o500); tell('BGSAVE'); await until(() => /bgsave_status:err/.test(tell('INFO')));
    if (process.getuid() !== 0) { r = await look(); assert.equal(r.lv, 'warn', JSON.stringify(r)); tell('SET', 'demo', '2'); r = await look(); assert.equal(r.lv, 'bad', JSON.stringify(r)); }
    await until(() => +(/uptime_in_seconds:(\d+)/.exec(tell('INFO')) || [])[1] >= 3); // a save in the first second can't be told from the start
    fs.chmodSync(dir, 0o700); tell('BGSAVE'); await until(() => /bgsave_status:ok/.test(tell('INFO')) && !/bgsave_in_progress:1/.test(tell('INFO'))); r = await look(); assert.equal(r.lv, 'ok', JSON.stringify(r)); assert.ok(r.saved);
    await end(); S._dbHooks.list = () => []; S._dbHooks.ports = async () => ({}); S._dbHooks.holders = () => []; assert.equal((await look()).state, 'not-running');
    await start('--requirepass', 'demo-1'); hooks(proc(), { redisPort: port, redisCli: realCli }); assert.equal((await look()).state, 'needs-password');
  } finally { fs.chmodSync(dir, 0o700); await end(); }
});

test('the opened row: keys and speed from INFO, unknown stays unknown, and only a failed save is coloured', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), MB = 2 ** 20, GB = 2 ** 30;
  const line = (n) => page.match(new RegExp(`^const ${n} = .*$`, 'm'))[0], a = page.indexOf('function redisBody('), b = page.indexOf('async function loadDbs()');
  const body = new Function('MB', 'GB', 'IS_MAC', `${['trim0', 'fmt', 'esc', 'dbMem', 'dbTile', 'dbWhen', 'dbHelp'].map(line).join('\n')}\n${page.slice(a, b)}\nconst plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's'); return (...x) => redisBody(...x).join('');`)(MB, GB, () => true);
  const info = (keyspace) => `redis_version:8.4.0\r\nrun_id:a\r\ninstantaneous_ops_per_sec:18\r\n${keyspace}`;
  const k = (t) => { const p = RD.parse(info(t)); return [p.keys, p.expires, p.ops]; };
  assert.deepEqual(k('# Keyspace\r\ndb0:keys=12,expires=3,avg_ttl=0,subexpiry=0\r\ndb2:keys=5,expires=0\r\n'), [17, 3, 18]);
  assert.deepEqual(k('# Keyspace\r\n'), [0, 0, 18]);
  assert.deepEqual(k(''), [null, null, 18], 'no heading: not known, not 0');
  assert.deepEqual(k('# Keyspace\r\ndb0:something else\r\n').slice(0, 2), [null, null]);
  const now = 1798700000, d = { name: 'Redis', version: '8.4.0', run: 'a', keys: 1284, expires: 1190, ops: 18, up: 86400, now, clients: 7, used: 3.21 * MB, peak: 5 * MB, max: 0, policy: 'noeviction', saveFailed: false, saved: now - 1800, unsaved: 12, aof: false, refusedWrites: 0 };
  const show = (o) => body(RD.judge({ ...d, ...o }).view), text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const fine = show({});
  for (const t of ['3.2 MB', '1,284', '1,190 with an end date', '18 commands a second', '30 min ago', '12 changes since then', 'no memory limit']) assert.ok(text(fine).includes(t), t);
  assert.doesNotMatch(fine, /db-tile bad|db-note|db-limit/);
  assert.match(text(show({ keys: null, expires: null })), /Keys unknown/);
  const bad = show({ saveFailed: true, max: 256 * MB });
  assert.match(bad, /db-tile bad/); assert.match(text(bad), /Last save Failed last good one 30 min ago/); assert.match(text(bad), /3\.2 MB of 256 MB/);
  assert.match(body({ state: 'no-cli', help: 'x' }), /brew install redis/);
  assert.equal(body({ state: 'other-account' }), '');
  assert.doesNotMatch(show({ version: '<img src=x>' }), /<img/);
});

test('the plain sentence says what the numbers mean, and nothing when a save failed or keys are unknown', () => {
  const R = require('../lib/databases/redis.js'), b = (o) => R.judge({ name: 'Redis', clients: 1, used: 2 ** 20, max: 0, policy: 'noeviction', keys: 0, ...o }).view.brief;
  assert.match(b({}), /^No app uses it right now, and it holds no keys\. You can leave it on/); assert.equal(b({ keys: 1284 }), 'No app uses it right now, and it holds 1,284 keys.'); assert.equal(b({ keys: null }), 'No app uses it right now.');
  assert.doesNotMatch(b({ used: 2 ** 30 }), /little/); assert.equal(b({ clients: 2, keys: 1 }), 'Working normally. 1 connection is open, and it holds 1 key.'); assert.equal(b({ saveFailed: true }), '');
});
