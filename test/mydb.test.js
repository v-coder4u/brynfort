// MySQL, MariaDB and MongoDB from outside: which program, what is said, and what is said to be unknown; their logs without
// passwords, SQL or values; the tips; the page. Everything is made up: no database is started, asked or connected to.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, loadServer } = require('./helpers.js');
const home = tempDir('mydb-home'); process.env.HOME = home;
const S = loadServer('mydb', { postgres: false }), M = require('../lib/databases/mydb.js'), LOGS = require('../lib/databases/logs.js'), GM = require('../lib/guide/mydb.js'), G = require('../lib/guide/index.js');
const MB = 2 ** 20, GB = 2 ** 30, NOW = 1798700000000, BREW = '/opt/homebrew/opt/mysql/bin/mysqld --basedir=/opt/homebrew/opt/mysql --datadir=/opt/homebrew/var/mysql --log-error=mac.err --pid-file=mac.pid';
const P = (pid, command, o = {}) => ({ pid, ppid: 1, mine: true, name: 'x', command, rss: 400 * MB, born: [NOW - 1000, NOW], ...o });
const link = (to, made = NOW - 9e6) => () => ({ file: to, made });
// held: port → [[pid, host]]
const find = (list, held = {}, o = {}) => { const map = {}; for (const [port, l] of Object.entries(held)) for (const [pid] of l) (map[pid] ||= []).push(port); return M.find({ list, map, holders: (p) => (held[p] || []).map(([pid, host]) => ({ pid, host })), look: () => null, ...o }); };

test('which program: the server only, whatever its folder is called', () => {
  for (const [c, k] of [[BREW, 'mysql'], ['mysqld', 'mysql'], ['/usr/sbin/mariadbd', 'mariadb'], ['/opt/homebrew/Cellar/mariadb/10.4.1/bin/mysqld --x', 'mariadb'], ['/opt/homebrew/opt/mongodb-community/bin/mongod --config /x', 'mongodb'], ['/Applications/MAMP PRO.app/Contents/bin/mysqld --port=8889', 'mysql'], ['/Users/me/Library/Application Support/Herd/services/mysql/8.0.36/bin/mysqld', 'mysql']]) assert.equal(M.kindOf(c), k, c);
  for (const c of ['/bin/sh /opt/homebrew/opt/mysql/bin/mysqld_safe --datadir=/x', 'tail -f /var/log/mongod', '/usr/bin/mysql -u root', 'mysqld_exporter', 'vim /etc/mysqld', 'mongodump', '', null]) assert.equal(M.kindOf(c), null, String(c));
  for (const [i, k] of [['mysql:8.4', 'mysql'], ['docker.io/library/mariadb:11', 'mariadb'], ['mongo', 'mongodb'], ['localhost:5000/mongo:7@sha256:abc', 'mongodb'], ['mongo-express', null], ['phpmyadmin', null], ['prom/mysqld-exporter', null]]) assert.equal(M.imageKind(i), k, i);
});
test('port and reach: only what was seen', () => {
  const v = find([P(7, BREW)], { 3306: [[7, '127.0.0.1']], 33060: [[7, '*']] }).mysql;
  assert.equal(v.say, 'Running on port 3306, for this computer only.'); assert.deepEqual(v.servers[0].second, { port: 33060, open: true }); assert.equal(v.used, 400 * MB); assert.equal(v.servers[0].since, NOW - 500);
  for (const host of ['*', '0.0.0.0', '::', '192.168.1.4']) assert.match(find([P(7, BREW)], { 3306: [[7, host]] }).mysql.say, /other devices can reach it/, host);
  const dark = find([P(7, '/usr/sbin/mysqld', { mine: false, rss: null })]).mysql; assert.equal(dark.say, 'Running under another account, so its port can\'t be seen.'); assert.equal(dark.open, null); assert.equal(dark.port, null); assert.equal(dark.used, null); assert.equal(dark.servers[0].version, null);
  assert.equal(find([P(7, BREW.replace('--pid', '--port=3310 --pid'))], { 3310: [[7, '::1']], 33060: [[7, '::1']] }).mysql.port, 3310);
  assert.equal(find([P(7, BREW)], { 3306: [[8, '*']] }).mysql.port, null, 'another program\'s port isn\'t its port');
});
test('the version comes from the folder, and an update after the start isn\'t the running version', () => {
  const at = (cmd, look, born) => find([P(7, cmd, born === undefined ? {} : { born })], {}, { look }).mysql.servers[0], real = '/opt/homebrew/Cellar/mysql/9.0.1_4/bin/mysqld';
  assert.equal(at(BREW, link(real)).version, '9.0.1');
  assert.equal(at(BREW.replaceAll('opt/mysql/', 'opt/mysql@8.0/'), link(real)).version, '9.0.1', 'a folder named mysql@8.0 can lead to 9.0');
  const old = at(BREW, link(real, NOW + 5000)); assert.equal(old.version, null); assert.equal(old.newer, '9.0.1');
  assert.equal(at(BREW, link(real), null).version, null, 'no start time: not known'); assert.equal(at(BREW, () => null).version, null);
  assert.equal(at('/opt/homebrew/Cellar/mysql/9.0.1_4/bin/mysqld', () => null).version, '9.0.1'); assert.equal(at('/usr/local/mysql/bin/mysqld', link('/usr/local/mysql-8.0.33-macos13-arm64/bin/mysqld')).version, '8.0.33');
  const dir = fs.realpathSync(tempDir('mydb-link')); fs.mkdirSync(path.join(dir, 'Cellar/mysql/9.1.0/bin'), { recursive: true }); fs.writeFileSync(path.join(dir, 'Cellar/mysql/9.1.0/bin/mysqld'), ''); fs.symlinkSync('Cellar/mysql/9.1.0', path.join(dir, 'mysql'));
  assert.equal(M.version(path.join(dir, 'mysql/bin/mysqld'), Date.now() + 5000).version, '9.1.0'); assert.equal(M.version(path.join(dir, 'mysql/bin/mysqld'), Date.now() - 60e3).newer, '9.1.0');
});
test('how it was started', () => {
  const how = (list, agents = []) => find(list, {}, { agents }).mysql.servers[0], safe = P(6, '/bin/sh /opt/homebrew/opt/mysql/bin/mysqld_safe --datadir=/x');
  const brew = how([P(7, BREW, { ppid: 6 }), safe], ['homebrew.mxcl.mysql.plist']); assert.equal(brew.how, 'Homebrew, starts at login'); assert.equal(brew.stop, 'brew services stop mysql');
  assert.equal(how([P(7, BREW, { ppid: 6 }), safe]).how, 'Homebrew'); assert.equal(how([P(7, BREW, { ppid: 6 }), { ...safe, ppid: 5 }, P(5, '-zsh')]).how, 'Homebrew, started in a terminal');
  assert.equal(how([P(7, '/Applications/MAMP/Library/bin/mysql80/bin/mysqld')]).how, 'Part of MAMP'); assert.equal(how([P(7, '/x/mysqld')]).how, '');
  assert.equal(find([P(7, '/usr/sbin/mysqld')], {}, { place: () => ({ unit: 'mysql.service' }) }).mysql.servers[0].how, 'System service mysql.service');
});
const box = (o = {}) => ({ id: 'a'.repeat(64), name: 'shop-mysql', image: 'mysql:8.4', state: 'running', start: NOW, ports: [{ port: 3307, inside: 3306, host: '0.0.0.0' }], ...o });
test('two at once is said, with what they hold; a replica set is meant to be more than one', () => {
  const v = find([P(7, BREW), P(9, '/usr/sbin/mongod')], { 3306: [[7, '127.0.0.1']], 3307: [[99, '*']] }, { boxes: [box()], mem: () => 500 * MB, agents: ['homebrew.mxcl.mysql.plist'] });
  assert.equal(v.mysql.say, '2 MySQL servers are running.'); assert.match(v.mysql.twice, /MySQL on port 3306 and MySQL in the container shop-mysql\. Together they hold 900 MB\..*Look first which one holds your data/); assert.equal(v.mysql.stop, 'brew services stop mysql'); assert.equal(v.mysql.lv, 'ok'); assert.equal(v.mongodb.twice, '');
  assert.doesNotMatch(find([P(7, BREW)], {}, { boxes: [box()] }).mysql.twice, /Together/); assert.equal(find([P(7, BREW)], {}, { boxes: [box()] }).mysql.used, null, 'one unknown: no total');
  assert.match(find([P(7, BREW), P(8, '/usr/sbin/mariadbd')]).mariadb.twice, /MySQL .* and MariaDB/);
  assert.equal(find([1, 2, 3].map((n) => P(n, `mongod --replSet rs0 --port 2701${n}`))).mongodb.twice, '');
});
test('in Docker, stopped, installed, or not here at all', () => {
  const inner = find([], {}, { boxes: [box({ ports: [] })] }).mysql; assert.equal(inner.say, 'Running in the container shop-mysql, for other containers only.');
  assert.equal(find([P(7, 'mysqld')], {}, { boxes: [box()], place: () => ({ box: true }) }).mysql.servers.length, 1, 'on Linux a container\'s program is also in the list: once');
  assert.deepEqual(find([]), {}); assert.match(find([], {}, { boxes: [box({ state: 'exited' })] }).mysql.help, /shop-mysql is stopped/);
  const off = (o) => find([], {}, { installed: (k) => k === 'mysql', ...o }).mysql; assert.equal(off().say, 'Not running.'); assert.match(off({ dark: true }).help, /Docker couldn't be read/);
});
const SECRET = 'iTag*Afr:H5ej';
test('MySQL and MariaDB logs: no password, no SQL, no values', () => {
  const v = LOGS.read('mysql', [`2026-12-31T09:00:00.120000Z 6 [Note] [MY-010454] [Server] A temporary password is generated for root@localhost: ${SECRET}`, `2026-12-31 09:00:01+00:00 [Note] [Entrypoint]: GENERATED ROOT PASSWORD: ${SECRET}`,
    '2026-12-31T09:00:02.1Z 0 [ERROR] [MY-010262] [Server] Can\'t start server: Bind on TCP/IP port: Address already in use', '2026-12-31T09:00:03.1Z 9 [Warning] [MY-010909] [Server] Unsafe statement written to the binary log. Statement: INSERT INTO t VALUES (\'secret-a\')',
    '2026-12-31T09:00:04.1Z 9 [ERROR] [MY-010584] [Repl] Error \'Duplicate entry \'secret-b\' for key \'u\'\' on query. Default database: \'shop\'. Query: \'INSERT secret-c\'', '*** (1) TRANSACTION: UPDATE users SET pw = \'secret-d\'', '2026-12-31T09:00:05.1Z 0 [System] [MY-010931] [Server] ready for connections. Version: \'9.0.1\'  port: 3306',
    '2026-12-31T09:00:06.1Z 0 [Warning] [MY-010068] [Server] CA certificate ca.pem is self signed.'].join('\n'));
  const all = JSON.stringify(v); assert.doesNotMatch(all, /secret-|iTag|H5ej/); assert.equal(v.hidden, 1); assert.equal(v.read, 7); assert.match(all, /temporary password \(not shown here\)/);
  assert.equal(v.faults.length, 3); assert.match(v.faults.at(-1).means, /Something else had its port/); assert.match(v.lines[1].say, /^ready for connections/); assert.match(v.lines[0].t, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/); assert.equal(v.lines[0].lv, '');
  const a = LOGS.read('mariadb', ['2026-12-31  9:12:01 0 [ERROR] InnoDB: Unable to lock ./ibdata1 error: 35', '2026-12-31  9:12:02 5 [Warning] Access denied for user \'app\'@\'localhost\' (using password: YES)', '2026-12-31T09:12:03.5NZ odd', 'odd'].join('\n'));
  assert.equal(a.lines[1].t, '2026-12-31 09:12:01'); assert.match(a.lines[1].means, /Another server already uses this data folder/); assert.equal(a.lines[0].say, 'Access denied for user \'app\'@\'localhost\''); assert.equal(a.hidden, 2);
  const [t] = LOGS.read('mariadb', '2026-12-31 09:12:01 0 [Note] x', true).lines; assert.equal(new Date(t.t.replace(' ', 'T')).getTime(), Date.UTC(2026, 11, 31, 9, 12, 1), 'a container writes UTC');
});
test('MongoDB log: the words, never the query or a value', () => {
  const L = (s, msg, attr = {}, c = 'X') => JSON.stringify({ t: { $date: '2026-12-31T09:00:00.120+00:00' }, s, c, id: 1, ctx: 'main', msg, attr });
  const v = LOGS.read('mongodb', [L('I', 'Connection accepted', { remote: '127.0.0.1:5' }), L('I', 'Connection ended', { user: 'secret-a' }), L('I', 'Slow query', { durationMillis: 132, command: { find: 'users', filter: { email: 'secret-b' } } }), L('E', 'Error setting up listener', { error: { codeName: 'SocketException', errmsg: 'Address already in use' } }),
    L('E', 'Write failed', { error: { errmsg: 'E11000 duplicate key { email: "secret-c" }' } }), L('W', 'Access control is not enabled for the database. Read and write access to data and configuration is unrestricted'), L('F', 'DBException in initAndListen, terminating', { error: 'secret-d' }), L('I', 'Waiting for connections', { port: 27017, ssl: 'off' }), '{"t":{"$date":"2026', 'old style text secret-e'].join('\n'));
  assert.doesNotMatch(JSON.stringify(v), /secret-/); assert.equal(v.hidden, 2); assert.equal(v.lines.at(-1).fold, 2); const say = v.lines.map((x) => x.say).join('\n');
  assert.match(say, /Slow query: 132 ms \(the query isn't shown\)/); assert.match(say, /listener: Address already in use/); assert.match(say, /Waiting for connections: port 27017/); assert.match(say, /^Write failed$/m); assert.deepEqual(v.faults.map((f) => f.lv), ['bad', 'warn', 'warn']);
  for (const x of ['{}', '[]', 'null', '{"msg":1}', '{"t":null,"s":"I","msg":"x"}']) assert.equal(LOGS.read('mongodb', x).hidden, 1);
});
test('which log file', () => {
  assert.equal(M.namedLog('mysql', BREW), '/opt/homebrew/var/mysql/mac.err'); assert.equal(M.namedLog('mysql', 'mysqld --log-error=/var/log/mysql/error'), '/var/log/mysql/error.err'); assert.equal(M.namedLog('mysql', 'mysqld --log-error=a.err'), ''); assert.equal(M.namedLog('mysql', 'mysqld --log_error /x/a.log'), '/x/a.log'); assert.equal(M.namedLog('mongodb', 'mongod --logpath /x/m.log'), '/x/m.log'); assert.equal(M.namedLog('mongodb', 'mongod --config /x'), '');
  const f = LOGS.openFiles('p7\nf2\ntREG\nn/opt/homebrew/var/log/mongodb/output.log\nf5\ntREG\nn/opt/homebrew/var/log/mongodb/mongo.log\n'); assert.equal(M.openLog('mongodb', f, 7), '/opt/homebrew/var/log/mongodb/mongo.log'); assert.equal(M.openLog('mysql', f, 7), '');
});
test('the tips: the contract, sizes that fit, and nothing claimed that wasn\'t read', () => {
  for (const id of ['mysql', 'mariadb', 'mongodb']) for (const gb of [8, 16, 32, 64]) for (const x of [{}, { container: true }, { container: true, open: true, cache: 128 * MB }, { container: false, open: true, cache: 60 * GB }, { container: false, open: false, cache: 128 * MB, secondOpen: true }, { cache: NaN, open: null }]) {
    const { tips } = G.guide(id, { total: gb * GB, cpus: 8, linux: false, ...x }), why = `${id} ${gb} ${JSON.stringify(x)}`; assert.ok(tips.length >= 5 && tips.length <= 6, why); assert.deepEqual([...new Set(tips.map((t) => t.angle))].sort(), ['data', 'memory', 'safety', 'speed'], why);
    for (const t of tips) { assert.ok(t.text.length <= 70 && t.sub.length > 40 && t.sub.length <= 280, `${t.sub.length} ${t.sub}`); assert.match(t.from, /^https:\/\/(dev\.mysql\.com|mariadb\.com|www\.mongodb\.com|docs\.docker\.com)\//); if ('ok' in t) assert.ok(t.now, why); assert.doesNotMatch(JSON.stringify(t), /NaN|undefined|null|Infinity|—|–/); assert.doesNotMatch(t.copy?.text || '', /drop|delete|rm |truncate/i); }
    if (!Object.keys(x).length) assert.ok(tips.every((t) => t.now === undefined && t.ok === undefined), why);
  }
  const first = (id, gb, x) => GM[id]({ gb, total: gb * GB, ...x })[0]; assert.match(first('mongodb', 8, {}).sub, /about 3\.5 GB here/); assert.match(first('mongodb', 8, {}).copy.text, /cacheSizeGB: 0\.5/); assert.equal(first('mongodb', 8, { cache: 3 * GB }).ok, false); assert.equal(first('mysql', 8, {}).copy, undefined); assert.equal(first('mysql', 16, {}).copy.text, '[mysqld]\ninnodb_buffer_pool_size = 256M'); assert.equal(first('mysql', 8, { cache: 4 * GB }).ok, false);
  const door = GM.mysql({ gb: 8, total: 8 * GB, container: false, open: false, secondOpen: true }).find((t) => /private/.test(t.text)); assert.equal(door.ok, false); assert.match(door.now, /33060/);
});
test('the server: one look at the connections, who uses it, and a log from a file', async (t) => {
  const H = S._dbHooks, was = { ...H }, C = S._ctHooks, ct = { ...C }; t.after(() => { Object.assign(H, was); Object.assign(C, ct); S._ctReset(); }); S._ctReset(); C.find = () => null; C.app = () => false; let looks = 0; const dir = tempDir('mydb-data'); fs.writeFileSync(path.join(dir, 'mac.err'), `2026-12-31T09:00:00.120000Z 6 [Note] [MY-010454] [Server] A temporary password is generated for root@localhost: ${SECRET}\n`);
  const cmd = `/usr/sbin/mysqld --datadir=${dir} --log-error=mac.err`, list = [P(7001, cmd), P(7002, '/usr/local/bin/tableplus', { name: 'tableplus' })];
  Object.assign(H, { list: async () => list, ports: async () => ({ 7001: ['3306'] }), holders: (p) => (+p === 3306 ? [{ pid: 7001, host: '127.0.0.1' }] : []), mydbHere: () => false, mydbAgents: () => [], conns: async () => { looks++; return [{ pid: 7002, local: ['127.0.0.1', 50000], remote: ['127.0.0.1', 3306] }, { pid: 7001, local: ['127.0.0.1', 3306], remote: ['127.0.0.1', 50000] }]; } });
  const v = await S.mydbView(null); assert.deepEqual(Object.keys(v), ['mysql']); assert.equal(v.mysql.users.list[0].conns, 1); assert.equal(looks, 1); assert.ok(v.mysql.guide.tips.length); assert.equal(v.mysql.guide.tips.find((x) => /private/.test(x.text)).ok, true);
  const log = await S.mydbLog('mysql'); assert.equal(log.ok, true, log.say); assert.equal(log.where, path.join(dir, 'mac.err')); assert.equal(log.last, false); assert.doesNotMatch(JSON.stringify(log), /iTag|H5ej/);
  H.list = async () => []; H.holders = () => []; assert.deepEqual(await S.mydbView(null), {}); assert.equal(looks, 1, 'nothing runs: no look');
  H.logPlaces = () => []; assert.equal((await S.mydbLog('mysql')).say, LOGS.WHY.none); H.logPlaces = () => [path.join(dir, 'mac.err')]; assert.equal((await S.mydbLog('mysql')).last, true);
});
test('the page: names are text, unknown is said, two servers are both shown', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), line = (n) => page.match(new RegExp(`^const ${n} = .*$`, 'm'))[0], a = page.indexOf('function mydbBody('), b = page.indexOf('// which programs here are connected right now');
  const body = new Function('fmt', 'trim0', 'MB', 'IS_MAC', `${['esc', 'nq', 'dbTile', 'dbWhen', 'dbHelp', 'dbMem'].map(line).join('\n')}\n${page.slice(a, b)}\nreturn mydbBody;`)((n) => `${Math.round(n / MB)} MB`, String, MB, () => true);
  const x = '<img src=x onerror=1>', v = find([P(7, BREW), P(8, '/x/mysqld', { rss: null, mine: false, born: null })], { 3306: [[7, '*']] }, { boxes: [box({ name: x, image: `mysql:${x}` })], agents: ['homebrew.mxcl.mysql.plist'] }).mysql; v.servers[0].users = { list: [], say: '' };
  const h = body(v).join(''); assert.doesNotMatch(h, /<img|undefined|null|NaN/); assert.match(h, /More than one/); assert.match(h, /unknown/); assert.equal(h.match(/who can reach it/g).length, 3);
  const one = find([P(7, BREW)], { 3306: [[7, '127.0.0.1']] }).mysql; one.servers[0].users = { list: [], say: '' }; assert.match(body(one)[0], /No program was seen connected over this port\. Apps that use its socket file can't be seen/); assert.match(body(one)[1], /version unknown/); assert.match(body(one)[0], /Only this computer/);
});
