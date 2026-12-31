// The end of a database's log: found from the running server, and shown without SQL, row values or passwords.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-dblog-')); process.env.DEVMON_HOME ||= STATE;
const LOGS = require('../lib/databases/logs.js');
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const says = (v) => v.lines.map((l) => l.say).join('\n');

test('Postgres: SQL and values of rows are left out and counted, problems are marked', () => {
  const v = LOGS.read('postgres', [
    '2026-12-31 09:00:00.120 IST [81] LOG:  database system is ready to accept connections',
    '2026-12-31 09:01:00.120 IST [82] ERROR:  duplicate key value violates unique constraint "users_email_key"',
    '2026-12-31 09:01:00.120 IST [82] DETAIL:  Key (email)=(secret-ana@example.com) already exists.',
    '2026-12-31 09:01:00.120 IST [82] STATEMENT:  insert into users values (\'secret-ana@example.com\')', '\tERROR:  secret-second line of the SQL',
    '2026-12-31 09:02:00.120 IST [83] LOG:  duration: 1840.112 ms  statement: select secret-a from t',
    '2026-12-31 09:02:01.120 IST [83] LOG:  statement: alter role me password \'secret-b\'', '2026-12-31 09:02:02 IST [83] LOG:  execute <unnamed>: select secret-c',
    '2026-12-31 09:03:00.120 IST [84] ERROR:  invalid input syntax for type integer: "secret-d"', '2026-12-31 09:03:01 IST [84] LOG:  AUDIT: SESSION,1,1,READ,SELECT,,,select secret-e',
    '2026-12-31 09:04:00.120 IST [85] FATAL:  sorry, too many clients already', 'secret-f: a line of an unknown form'].join('\n'));
  assert.doesNotMatch(JSON.stringify(v), /secret-/);
  assert.equal(v.lines[0].t, '2026-12-31 09:04:00 IST'); assert.equal(v.lines[0].lv, 'bad'); assert.equal(v.lines[0].say, 'sorry, too many clients already'); assert.match(v.lines[0].means, /Every connection was in use/);
  assert.match(says(v), /duration: 1840\.112 ms \(its SQL isn't shown\)/); assert.match(says(v), /type integer: "…"/);
  assert.deepEqual(v.faults.map((x) => x.lv), ['bad', 'warn', 'warn']); assert.equal(v.hidden, 4);
});
test('Redis: only its own lines, a crash report stays out, and a password is hidden', () => {
  const v = LOGS.read('redis', ['1:M 31 Dec 2026 09:00:00.120 * Ready to accept connections tcp', '1:M 31 Dec 2026 09:01:00.120 # Can\'t save in background: fork: Cannot allocate memory',
    '1:M 31 Dec 2026 09:02:00.120 # User requested shutdown...', '1:M 31 Dec 2026 09:02:01.120 * Connecting to redis://me:secret-pw-93kd8@10.0.0.4:6379', 'argv[2]: \'secret-value\''].join('\r\n'));
  assert.doesNotMatch(JSON.stringify(v), /secret-/); assert.equal(v.hidden, 1);
  assert.equal(v.faults.length, 1); assert.equal(v.faults[0].say, 'Can\'t save in background: fork: Cannot allocate memory'); assert.match(v.faults[0].means, /couldn't save/);
  const many = LOGS.read('redis', Array.from({ length: 900 }, (_, i) => `1:M 31 Dec 2026 09:00:00.120 * line ${i}`).join('\n')); assert.equal(many.lines.length, LOGS.SHOW); assert.equal(many.lines[0].say, 'line 899');
});
test('routine lines fold into one, and the same problem is shown once with how often', () => {
  const save = (h) => ['* 100 changes in 300 seconds. Saving...', '* Background saving started by pid 7', '* DB saved on disk', '* Background saving terminated with success'].map((l) => `1:M 31 Dec 2026 ${h}:00:00.120 ${l}`);
  const fail = (h) => `1:M 31 Dec 2026 ${h}:30:00.120 # Failed opening the temp RDB file temp-${h}.rdb for saving: No such file or directory`;
  const v = LOGS.read('redis', [...Array.from({ length: 400 }, () => save('01')).flat(), fail('02'), ...save('03'), fail('04'), '1:M 31 Dec 2026 05:00:00.120 # WARNING: The TCP backlog setting of 511 cannot be enforced'].join('\n'));
  assert.deepEqual(v.lines.map((x) => x.fold || x.say.slice(0, 14)), ['WARNING: The T', 'Failed opening', 4, 'Failed opening', 1600]);
  assert.equal(v.faults.length, 1); assert.equal(v.faults[0].times, 2); assert.equal(v.faults[0].t, '31 Dec 2026 04:30:00'); assert.equal(v.faults[0].first, '31 Dec 2026 02:30:00');
  assert.equal(v.routine, 1604); assert.equal(v.read, 1607); assert.equal(v.lines[0].lv, '');
  assert.equal(LOGS.read('postgres', '2026-12-31 09:00:00 IST [8] LOG:  checkpoint starting: time\n2026-12-31 09:00:09 IST [8] LOG:  checkpoint complete: wrote 4 buffers').lines[0].fold, 2);
});
test('which file: the log writer first, then the output; a terminal or nothing is said', () => {
  const f = LOGS.openFiles('p7\nfcwd\ntDIR\nn/data\nf1\ntREG\nn/logs/out.log\nf2\ntCHR\nn/dev/ttys003\np9\nf5\ntREG\nn/data/log/postgresql-Thu.log\n');
  assert.deepEqual(LOGS.fileOf(f, { pid: 7, logger: 9 }), { file: '/data/log/postgresql-Thu.log' }); assert.deepEqual(LOGS.fileOf(f, { pid: 7 }), { file: '/logs/out.log' });
  const start = ['1', '2'].map((fd) => ({ pid: 9, fd, type: 'REG', name: '/logs/start.log' })); // Postgres' log writer keeps the start-up log open as its own output: that one is old
  assert.deepEqual(LOGS.fileOf([...start, ...f], { pid: 7, logger: 9 }), { file: '/data/log/postgresql-Thu.log' });
  assert.deepEqual(LOGS.fileOf(f, { pid: 7, named: 'r.log' }), { file: '/data/r.log' });
  const only = (name) => LOGS.fileOf([{ pid: 7, fd: '2', type: 'CHR', name }], { pid: 7 }).why;
  assert.equal(only('/dev/ttys003'), 'terminal'); assert.equal(only('/dev/null'), 'off'); assert.equal(only('pipe'), 'unknown');
});
test('tail: only the end, only a plain file, and never one that would wait', () => {
  const f = path.join(STATE, 'big.log'); fs.writeFileSync(f, `${'x'.repeat(50)}\n`.repeat(100)); assert.ok(LOGS.tail(f, 120).text.length <= 102);
  const pipe = path.join(STATE, 'pipe.log'); execFileSync('mkfifo', [pipe]); assert.equal(LOGS.tail(pipe).why, 'unknown'); assert.equal(LOGS.tail(path.join(STATE, 'none')).why, 'gone');
});
const which = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map((d) => path.join(d, 'redis-server')).find((f) => fs.existsSync(f));
test('with a real, temporary Redis: its log file, its output, and a stopped one', { skip: !which && 'redis-server is not installed' }, async (t) => {
  const S = require('../server.js'), H = S._dbHooks, was = { ...H }, dir = fs.mkdtempSync(path.join(STATE, 'r-')); let child; t.after(() => { child?.kill('SIGKILL'); Object.assign(H, was); });
  const port = await new Promise((r) => { const s = require('net').createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  const start = async (args, out) => {
    const fd = fs.openSync(path.join(dir, out), 'a'); child = spawn(which, ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--dir', dir, ...args], { stdio: ['ignore', fd, fd] }); fs.closeSync(fd);
    H.redisPort = port; H.list = async () => [{ pid: child.pid, ppid: 1, mine: true, name: 'redis-server', command: `${which} 127.0.0.1:${port}` }]; H.ports = async () => ({ [child.pid]: [port] }); H.holders = () => [{ pid: child.pid, host: '127.0.0.1' }];
    for (let i = 0; i < 60 && !fs.readdirSync(dir).some((f) => /Ready to accept/.test(fs.readFileSync(path.join(dir, f), 'utf8'))); i++) await new Promise((r) => setTimeout(r, 50));
  };
  const stop = async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await gone; };
  await start(['--logfile', 'own.log'], 'out.txt'); let v = await S.databaseLog('redis');
  assert.equal(v.ok, true, v.say); assert.equal(fs.realpathSync(v.where), fs.realpathSync(path.join(dir, 'own.log'))); assert.match(says(v), /Ready to accept connections/); await stop(); fs.rmSync(path.join(dir, 'own.log'));
  await start([], 'out2.txt'); v = await S.databaseLog('redis'); assert.equal(v.ok, true, v.say); assert.equal(path.basename(v.where), 'out2.txt'); await stop();
  H.list = async () => []; H.holders = () => []; H.logPlaces = () => [path.join(dir, 'out2.txt')]; v = await S.databaseLog('redis'); assert.equal(v.last, true); assert.match(says(v), /bye bye|shutdown/i);
  H.logPlaces = () => []; assert.equal((await S.databaseLog('redis')).say, LOGS.WHY.none);
  H.holders = () => [{ pid: 5, host: '127.0.0.1' }]; H.list = async () => [{ pid: 5, mine: true, command: '/usr/bin/ssh -L 6379:x:6379 host', name: 'ssh' }]; assert.equal((await S.databaseLog('redis')).say, LOGS.WHY.foreign);
});
test('the panel: problems first, days as headings, markup as text, and nothing found is not "fine"', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), a = page.indexOf('const DBLOG = {};'), b = page.indexOf('// hides what doesn\'t match');
  const { DBLOG, dbLog } = new Function(`${page.match(/^const esc = .*$/m)[0]}\n${page.slice(a, b)}\nreturn { DBLOG, dbLog };`)();
  assert.match(dbLog('redis'), /Reading the log/);
  const view = (text) => ({ ok: true, where: '/x/<b>.log', file: true, ...LOGS.read('redis', text) }), text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  DBLOG.redis = { view: view(['1:M 30 Dec 2026 09:00:00.120 * Ready <img src=x>', '1:M 31 Dec 2026 09:00:00.120 # Background saving error', '1:M 31 Dec 2026 09:05:00.120 # Background saving error'].join('\n')) };
  let h = dbLog('redis'); assert.match(text(h), /1 kind of problem in the last 3 lines/); assert.match(text(h), /31 Dec 2026 09:05:00 Problem Background saving error 2 times It couldn&#39;t save/); assert.doesNotMatch(h, /Ready/);
  DBLOG.redis.only = false; h = dbLog('redis'); assert.equal(h.match(/<h4>/g).length, 2); assert.match(h, /Ready &lt;img/); assert.doesNotMatch(h, /<img|<b>\.log/);
  DBLOG.redis = { view: { ok: false, say: LOGS.WHY.none } }; h = dbLog('redis'); assert.match(h, /No log was found/); assert.doesNotMatch(h, /No problems/);
});
