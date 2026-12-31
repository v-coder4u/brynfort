// The Postgres panel: which program gets asked, what is sent to it, and what is said when something can't be read.
// The servers are fakes made here. No test looks for, or talks to, a Postgres that belongs to this computer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempDir, loadServer } = require('./helpers.js');

const home = tempDir('pg-home');
process.env.HOME = home;
for (const k of Object.keys(process.env)) if (/^PG[A-Z]/.test(k)) delete process.env[k];
const S = loadServer('postgres', { postgres: {} });
const PG = require('../lib/databases/postgres.js');
const realPsql = S._dbHooks.psql;
const PSQL = PG.psqlPlaces({}, process.env.PATH).find((f) => fs.existsSync(f));
const needs = { skip: PSQL ? false : 'psql isn\'t installed here' };
const SECRET = 'pg-pw-9q4z';

// ---------- a small fake Postgres ----------
const msg = (type, body) => { const b = Buffer.alloc(4); b.writeInt32BE(body.length + 4); return Buffer.concat([Buffer.from(type), b, body]); };
const int32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const cstr = (s) => Buffer.from(s + '\0');
const problem = (code, text) => msg('E', Buffer.concat([cstr('SFATAL'), cstr('VFATAL'), cstr('C' + code), cstr('M' + text), Buffer.from('\0')]));
const GOOD = JSON.stringify({ conns: 14, max: 100, reserved: 3, shared_buffers: '128MB', work_mem: '4MB', version: '16.14' });
const J = (o) => JSON.stringify(o), CONN = { app: null, user: null, db: null };
const M = { part: 'more', up: 1798600000, active: 2, idle: 11, open: 1, hidden: 0, other: 0, waiting: 0, count: 1, longest: null, tx: null, waits: [], dbs: [{ name: 'shop', conns: 14, deadlocks: 2, temp_files: 3, temp_bytes: 48e6, since: null }] };
const WAITS = { app: 'wait-a', user: 'shop', db: 'shop', for: 125, ran: 130, by_app: 'idle-app', by_user: 'me', by_type: 'client backend', by_state: 'idle in transaction', by_for: 740 };
const SIZED = J({ part: 'sizes', of: [{ name: 'shop', bytes: 10779671 }] });
// mode: trust | clear | md5 | hang | error. seen: what the client sent
async function fake(mode, { row = GOOD, more = J(M), sizes = SIZED, code = '53300', text = 'sorry, too many clients already', refuseOptions = false } = {}) {
  const seen = { startups: [], passwords: [], queries: [] }, sockets = new Set();
  const srv = net.createServer((c) => {
    sockets.add(c); c.on('error', () => {}); c.on('close', () => sockets.delete(c));
    let buf = Buffer.alloc(0), started = false;
    const ready = () => c.write(Buffer.concat([msg('R', int32(0)), msg('S', Buffer.concat([cstr('server_version'), cstr('16.14')])), msg('S', Buffer.concat([cstr('client_encoding'), cstr('UTF8')])), msg('Z', Buffer.from('I'))]));
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (!started) {
          if (buf.length < 8 || buf.length < buf.readInt32BE(0)) return;
          const len = buf.readInt32BE(0), kind = buf.readInt32BE(4), body = buf.subarray(8, len); buf = buf.subarray(len);
          if (kind === 80877103 || kind === 80877104) { c.write('N'); continue; } // no TLS here
          started = true; const p = body.toString().split('\0'), o = {}; for (let i = 0; i + 1 < p.length && p[i]; i += 2) o[p[i]] = p[i + 1];
          seen.startups.push(o);
          if (refuseOptions && o.options) { c.end(problem('08P01', 'unsupported startup parameter: options')); return; }
          if (mode === 'clear') c.write(msg('R', int32(3)));
          else if (mode === 'md5') c.write(msg('R', Buffer.concat([int32(5), Buffer.from('salt')])));
          else if (mode === 'error') { c.end(problem(code, text)); return; } else if (mode === 'trust') ready();
          continue;
        }
        if (buf.length < 5 || buf.length < buf.readInt32BE(1) + 1) return;
        const type = String.fromCharCode(buf[0]), len = buf.readInt32BE(1), body = buf.subarray(5, len + 1).toString().replace(/\0$/, ''); buf = buf.subarray(len + 1);
        if (type === 'p') { seen.passwords.push(body); ready(); }
        if (type === 'Q') {
          seen.queries.push(body);
          const col = Buffer.concat([Buffer.from([0, 1]), cstr('j'), int32(0), Buffer.from([0, 0]), int32(25), Buffer.from([255, 255]), int32(-1), Buffer.from([0, 0])]);
          const line = /'part', 'more'/.test(body) ? more : /'part', 'sizes'/.test(body) ? sizes : row, v = Buffer.from(line);
          if (line === 'fail') { c.write(Buffer.concat([msg('E', Buffer.concat([cstr('SERROR'), cstr('VERROR'), cstr('C57014'), cstr('Mcanceling statement due to statement timeout'), Buffer.from('\0')])), msg('Z', Buffer.from('I'))])); continue; }
          c.write(Buffer.concat([msg('T', col), ...(line ? [msg('D', Buffer.concat([Buffer.from([0, 1]), int32(v.length), v]))] : []), msg('C', cstr('SELECT 1')), msg('Z', Buffer.from('I'))]));
        }
      }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { port: srv.address().port, seen, close: () => { for (const c of sockets) c.destroy(); return new Promise((r) => srv.close(r)); } };
}
const proc = (o) => ({ pid: 501, ppid: 1, mine: true, name: 'postgres', command: '/opt/homebrew/opt/postgresql@16/bin/postgres -D /opt/homebrew/var/postgresql@16', ...o });
// ask the panel about a fake: holder = the program the process list says has the port
async function ask(f, pg, holder = proc(), more = {}) {
  S.getConfig().postgres = { port: f.port, ...pg };
  Object.assign(S._dbHooks, { psql: realPsql, list: () => (holder ? [holder] : []), ports: async () => ({ ...(holder ? { [holder.pid]: [String(f.port)] } : {}) }), holders: () => (holder ? [{ pid: holder.pid, host: '127.0.0.1' }] : []), sockets: () => false, others: async () => ({ redis: null, docker: null }), ...more });
  S._dbReset();
  return (await S.databases()).postgres;
}

test('a normal Postgres: the numbers, as numbers', needs, async () => {
  const f = await fake('trust');
  try {
    const r = await ask(f, {});
    assert.equal(r.state, 'ok', JSON.stringify(r)); assert.equal(r.conns, 14); assert.equal(r.max_connections, 100); assert.equal(r.shared_buffers, '128MB');
    assert.match(f.seen.startups[0].options, /default_transaction_read_only=on/); assert.match(f.seen.startups[0].options, /statement_timeout/);
    assert.equal(f.seen.startups[0].application_name, 'brynfort'); assert.deepEqual(f.seen.queries, [PG.SIZES, PG.MORE, PG.SQL], 'nothing else is run, and the numbers come last');
  } finally { await f.close(); }
});

test('D1: a server that asks for the password in clear text never gets it', needs, async () => {
  const f = await fake('clear');
  try { const r = await ask(f, { password: SECRET }); assert.deepEqual(f.seen.passwords, []); assert.equal(r.state, 'weak-login', JSON.stringify(r)); assert.doesNotMatch(JSON.stringify(r), new RegExp(SECRET)); } finally { await f.close(); }
});
test('D1: a program that isn\'t Postgres isn\'t even called', needs, async () => {
  const f = await fake('md5');
  try {
    const r = await ask(f, { password: SECRET }, proc({ name: 'node', command: '/usr/local/bin/node server.js' }));
    assert.equal(f.seen.startups.length, 0); assert.equal(r.state, 'not-postgres'); assert.match(r.say, /node/);
  } finally { await f.close(); }
});
test('D1: a tunnel gets no weak answer either; Postgres itself and Docker may still use MD5', () => {
  assert.equal(PG.login('tunnel', 16).methods, 'scram-sha-256,none');
  for (const k of ['postgres', 'container', 'pooler']) assert.equal(PG.login(k, 16).methods, 'scram-sha-256,md5,none');
  assert.equal(PG.login('tunnel', 15).password, false, 'an older psql can\'t be told to refuse, so it gets no password');
  assert.equal(PG.login('postgres', 15).password, true);
});

test('D2: a connection string as the database name goes nowhere', needs, async () => {
  const real = await fake('trust'), other = await fake('clear');
  try {
    for (const db of [`host=127.0.0.1 port=${other.port} dbname=x`, `postgresql://127.0.0.1:${other.port}/x`, `port=${other.port}`]) {
      const r = await ask(real, { db, password: SECRET });
      assert.equal(r.state, 'bad-name', db); assert.equal(other.seen.startups.length, 0, db);
      assert.equal(S.saveSettings({ postgres: { db } }).ok, false, `Settings refuses ${db}`);
    }
    const odd = await ask(real, { db: "it's \\ odd" }); assert.equal(odd.state, 'ok'); assert.equal(real.seen.startups.at(-1).database, "it's \\ odd");
  } finally { await real.close(); await other.close(); }
});
test('D2: PG variables around Brynfort don\'t move the connection', needs, async () => {
  const real = await fake('trust'), other = await fake('trust');
  Object.assign(process.env, { PGHOSTADDR: '127.0.0.2', PGPORT: String(other.port), PGSERVICE: 'x', PGOPTIONS: '-c statement_timeout=0' });
  try { const r = await ask(real, {}); assert.equal(r.state, 'ok', JSON.stringify(r)); assert.equal(other.seen.startups.length, 0); assert.doesNotMatch(real.seen.startups[0].options, /statement_timeout=0/); }
  finally { for (const k of ['PGHOSTADDR', 'PGPORT', 'PGSERVICE', 'PGOPTIONS']) delete process.env[k]; await real.close(); await other.close(); }
});

test('D3: no password and no command line in any answer', needs, async () => {
  const f = await fake('hang');
  try {
    const t = Date.now(), r = await ask(f, { password: SECRET, db: 'shop' }); assert.equal(r.state, 'timeout', JSON.stringify(r)); assert.ok(Date.now() - t < 9000);
    const all = JSON.stringify(r); assert.doesNotMatch(all, new RegExp(SECRET)); assert.doesNotMatch(all, /Command failed|-X|bin\/psql/);
    assert.ok(!PG.args({ port: 1, user: 'u', db: 'd' }).some((a) => a.includes(SECRET)));
  } finally { await f.close(); }
});

test('D4: ~/.psqlrc is not read', needs, async () => {
  const f = await fake('trust'), mark = path.join(home, 'psqlrc-ran');
  fs.writeFileSync(path.join(home, '.psqlrc'), `\\timing on\n\\x on\n\\echo hello\n\\! touch ${mark}\n`);
  try { const r = await ask(f, {}); assert.equal(r.state, 'ok', JSON.stringify(r)); assert.equal(r.conns, 14); assert.equal(fs.existsSync(mark), false); }
  finally { fs.rmSync(path.join(home, '.psqlrc')); await f.close(); }
});

test('D5: an answer that is empty, cut off or odd is never 0 and never fine', needs, async () => {
  for (const row of ['', '{"conns": 1', '{}', '{"conns":"14","max":100}', '{"conns":-1,"max":100}', 'null', `${GOOD}\n${GOOD}`]) {
    const f = await fake('trust', { row });
    try { const r = await ask(f, {}); assert.equal(r.state, 'bad-reply', row); assert.equal(r.conns, undefined, row); assert.notEqual(r.lv, 'ok', row); } finally { await f.close(); }
  }
});

test('D6: each reason has its own words', needs, async () => {
  const f = await fake('trust'), says = new Set();
  try {
    const add = (r, state) => { assert.equal(r.state, state, JSON.stringify(r)); assert.ok(r.say); says.add(r.say); };
    add(await ask(f, {}, null), 'not-running');
    add(await ask(f, {}, null, { sockets: () => true }), 'other-account');
    add(await ask(f, {}, null, { list: () => [proc()], ports: async () => ({ 501: ['5433'] }) }), 'other-port');
    add(await ask(f, {}, proc(), { psql: async () => null }), 'no-psql');
    assert.equal(says.size, 4);
    const r = await ask(f, {}, null, { list: () => [proc()], ports: async () => ({ 501: ['5433'] }) }); assert.match(r.say, /5433/);
    S.getConfig().postgres = false; S._dbReset(); assert.equal((await S.databases()).postgres.state, 'hidden');
  } finally { await f.close(); }
});
test('D7: Postgres under another account is asked only when its login was filled in', needs, async () => {
  const f = await fake('trust');
  try {
    await ask(f, {}, null, { sockets: () => true }); assert.equal(f.seen.startups.length, 0);
    const r = await ask(f, { user: 'me' }, null, { sockets: () => true }); assert.equal(r.state, 'ok', JSON.stringify(r)); assert.equal(f.seen.startups[0].user, 'me');
  } finally { await f.close(); }
});
test('D7: a listening port whose program Linux hides is kept, as hidden', () => {
  const held = require('../lib/linux.js').portHolders('LISTEN 0 244 127.0.0.1:5432 0.0.0.0:*\nLISTEN 0 511 *:3000 *:* users:(("node",pid=41,fd=20))\nLISTEN 0 244 [::1]:5433 [::]:*');
  assert.deepEqual(held['5432'], [{ pid: 0, host: '127.0.0.1' }]); assert.deepEqual(held['3000'], [{ pid: 41, host: '*' }]); assert.deepEqual(held['5433'], [{ pid: 0, host: '::1' }]);
});

test('D8, D9: "nearly full" depends on the limit, and nothing is called fine unread', () => {
  assert.equal(PG.judge({ conns: 60, max: 500, reserved: 3 }).lv, 'ok');
  const full = PG.judge({ conns: 80, max: 100, reserved: 3 }); assert.equal(full.lv, 'warn'); assert.match(full.say, /80 of 97/);
  assert.doesNotMatch(full.say, /leak/i);
  assert.match(PG.SQL, /client backend/); assert.match(PG.SQL, /pg_backend_pid\(\)/);
});
test('a full server says so, and isn\'t asked again at once', needs, async () => {
  const f = await fake('error');
  try {
    const r = await ask(f, {}); assert.equal(r.state, 'full', JSON.stringify(r)); assert.equal(r.lv, 'bad');
    S._dbStale(); await S.databases(); assert.equal(f.seen.startups.length, 1, 'it waits before it takes a connection again');
  } finally { await f.close(); }
});
test('hostile words from a server are cleaned and short', needs, async () => {
  const f = await fake('error', { code: 'XX000', text: `\u001b[31mbad\u202e ${'x'.repeat(900)}` });
  try { const r = await ask(f, {}); assert.equal(r.state, 'refused', JSON.stringify(r)); assert.ok(r.detail.length <= 200); assert.doesNotMatch(r.detail, /[\u001b\u202e]/); } finally { await f.close(); }
});
test('a pooler that refuses start-up options is asked once more without them', needs, async () => {
  const f = await fake('trust', { refuseOptions: true });
  try { const r = await ask(f, {}, proc({ name: 'pgbouncer', command: '/usr/sbin/pgbouncer -d /etc/pgbouncer.ini' })); assert.equal(r.state, 'ok', JSON.stringify(r)); assert.equal(f.seen.startups.length, 2); } finally { await f.close(); }
});
test('two pages asking at the same time start one psql', needs, async () => {
  const f = await fake('trust');
  try { await ask(f, {}); S._dbReset(); await Promise.all([S.databases(), S.databases(), S.databases()]); await S.databases(); assert.equal(f.seen.startups.length, 2); } finally { await f.close(); }
});

test('which program has the port', () => {
  const k = (command) => PG.holderKind(proc({ command }));
  assert.equal(k('/Applications/Postgres.app/Contents/Versions/17/bin/postgres -D /Users/me/Library/Application Support/Postgres/var-17'), 'postgres');
  assert.equal(k('/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main'), 'postgres');
  for (const c of ['/Applications/Docker.app/Contents/MacOS/com.docker.backend services', '/Applications/OrbStack.app/Contents/Frameworks/OrbStack Helper.app/Contents/MacOS/OrbStack Helper vmgr', 'ssh: /Users/me/.colima/_lima/colima/ssh.sock [mux]', '/usr/bin/docker-proxy -proto tcp']) assert.equal(k(c), 'container', c);
  for (const c of ['/usr/bin/ssh -L 5432:db:5432 host', 'kubectl port-forward svc/db 5432', '/opt/homebrew/bin/cloud-sql-proxy x:y:z']) assert.equal(k(c), 'tunnel', c);
  for (const c of ['/usr/bin/python3 /tmp/postgres.py', 'node /Users/me/postgres/server.js', '/Users/me/docker/fake --listen']) assert.equal(k(c), 'other', c);
  // the address decides when two programs share the number
  const held = [{ pid: 1, host: '*' }, { pid: 2, host: '127.0.0.1' }]; assert.equal(PG.holderOf(held).pid, 2);
  assert.deepEqual(PG.holderOf([{ pid: 3, host: '::1' }]), { pid: 3, host: '::1' });
});

test('D13: psql comes from known places first, and only a safe file is used', () => {
  const dir = tempDir('pg-bin'), f = path.join(dir, 'psql'); fs.writeFileSync(f, '#!/bin/sh\n'); fs.chmodSync(f, 0o755);
  assert.equal(PG.fileProblem(f), null);
  fs.chmodSync(f, 0o777); assert.ok(PG.fileProblem(f), 'anyone may change it');
  const other = path.join(dir, 'runme'); fs.writeFileSync(other, ''); fs.chmodSync(other, 0o755); assert.ok(PG.fileProblem(other), 'not psql');
  assert.ok(PG.fileProblem('psql')); assert.ok(PG.fileProblem(path.join(dir, 'gone', 'psql')));
  const places = PG.psqlPlaces({}, `${dir}:.:relative/bin`);
  assert.equal(places.at(-1), f, 'PATH comes last'); assert.ok(places.every((p) => path.isAbsolute(p)));
  assert.equal(S.saveSettings({ postgres: { psql: other } }).ok, false); assert.equal(S.saveSettings({ postgres: { psql: '/bin/sh' } }).ok, false);
});

test('D10: one connection of Postgres can\'t be stopped or forced from the page', async () => {
  const child = require('child_process').spawn('sleep', ['30']);
  try {
    const now = Date.now(), p = { pid: child.pid, ppid: 1, mine: true, name: 'postgres:', command: 'postgres: me shop [local] idle in transaction', born: [now - 5000, now - 4000] };
    S._stopHooks.list = async () => [p];
    for (const force of [true, false]) { const r = await S.kill(child.pid, force, now); assert.equal(r.ok, false); assert.match(r.msg, /Postgres/); }
    assert.equal(child.exitCode, null); assert.equal(child.signalCode, null);
  } finally { child.kill('SIGKILL'); }
  assert.equal(PG.isPart('/opt/homebrew/bin/postgres -D x'), false); assert.equal(PG.isPart('postgres: checkpointer'), true); assert.equal(PG.isPart('node postgres: x'), false);
});

test('D11: on Linux, memory that Postgres shares is counted once', () => {
  const list = [proc({ pid: 1, rss: 160e6 }), proc({ pid: 2, ppid: 1, rss: 150e6, command: 'postgres: me shop idle' }), proc({ pid: 3, ppid: 1, rss: 140e6, command: 'postgres: checkpointer' }), proc({ pid: 9, rss: 50e6, command: 'node x' })];
  const kb = (a, f, s) => `Name:\tpostgres\nRssAnon:\t${a} kB\nRssFile:\t${f} kB\nRssShmem:\t${s} kB\n`;
  PG.ownMemory(list, (pid) => ({ 1: kb(2000, 20000, 130000), 2: kb(5000, 15000, 128000), 3: kb(1000, 9000, 120000) })[pid]);
  assert.equal(list.slice(0, 3).reduce((a, p) => a + p.rss, 0), (2000 + 5000 + 1000 + 20000 + 130000) * 1024); assert.equal(list[3].rss, 50e6);
  const same = [proc({ pid: 1, rss: 7 }), proc({ pid: 2, rss: 8, command: 'postgres: x' })]; PG.ownMemory(same, () => ''); assert.deepEqual(same.map((p) => p.rss), [7, 8], 'unreadable: left as it was');
});

test('D12: a settings file kept because of a typo is private too', () => {
  const dir = tempDir('pg-badcfg'); fs.writeFileSync(path.join(dir, 'config.json'), `{"postgres":{"password":"${SECRET}",}}`, { mode: 0o644 });
  fs.writeFileSync(path.join(dir, 'config.json.broken-1'), 'x', { mode: 0o644 }); // kept by an older version
  const r = spawnSync(process.execPath, ['-e', 'require(process.argv[1])', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, DEVMON_HOME: dir }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const kept = fs.readdirSync(dir).filter((f) => f.startsWith('config.json.broken')); assert.equal(kept.length, 2);
  for (const f of kept) assert.equal((fs.statSync(path.join(dir, f)).mode & 0o777).toString(8), '600', f);
});

test('D14: an agent that reads the settings sees names, not values, of a server\'s environment', () => {
  S.getConfig().services = [{ id: 'web', name: 'web', cwd: '/x', port: 3000, cmd: 'x', env: { DATABASE_URL: `postgres://me:${SECRET}@h/x`, EMPTY: '' } }];
  assert.match(JSON.stringify(S.settingsView()), new RegExp(SECRET), 'the page needs them to edit them');
  const v = S.settingsView(true); assert.doesNotMatch(JSON.stringify(v), new RegExp(SECRET)); assert.deepEqual(Object.keys(v.services[0].env), ['DATABASE_URL', 'EMPTY']);
  S.getConfig().services = [];
});

// ---------- the details ----------
test('details: states, the longest query, sizes and counters', needs, async () => {
  const f = await fake('trust', { more: J({ ...M, longest: { app: 'shop-api', user: 'shop', db: 'shop', for: 244, lock: false } }) });
  try {
    const r = await ask(f, {}); assert.equal(r.lv, 'ok'); assert.equal(r.say, 'Running, 14 connections open.'); assert.equal(r.used, '14 of 97');
    assert.deepEqual([r.more.active, r.more.idle, r.more.open, r.more.hidden], [2, 11, 1, 0]); assert.deepEqual(r.more.look, []);
    assert.deepEqual(r.more.longest, { who: '"shop-api"', db: 'shop', lasts: '4 min', lock: false });
    assert.equal(r.more.dbs[0].bytes, 10779671); assert.equal(r.more.dbs[0].deadlocks, 2);
  } finally { await f.close(); }
});
test('details that fail cost only themselves, and are never 0', needs, async () => {
  for (const more of ['fail', '', '{"part":"more"', J({ ...M, idle: -1 }), J({ ...M, idle: null }), J({ ...M, dbs: null })]) {
    const f = await fake('trust', { more, sizes: 'fail' });
    try { const r = await ask(f, {}); assert.equal(r.state, 'ok', more + J(r)); assert.equal(r.conns, 14); assert.equal(r.more, null, more); } finally { await f.close(); }
  }
  const f = await fake('trust', { sizes: 'fail' });
  try { const r = await ask(f, {}); assert.equal(r.more.dbs[0].bytes, null); assert.equal(r.more.dbs[0].conns, 14); } finally { await f.close(); }
});
test('sizes are measured now and then, not at every look, and not again at once after a failure', needs, async () => {
  for (const sizes of [SIZED, 'fail']) {
    const f = await fake('trust', { sizes });
    try {
      const a = await ask(f, {}); S._dbStale(); const b = (await S.databases()).postgres;
      assert.equal(f.seen.startups.length, 2); assert.equal(f.seen.queries.filter((q) => q === PG.SIZES).length, 1); assert.equal(b.more.dbs[0].bytes, a.more.dbs[0].bytes);
    } finally { await f.close(); }
  }
});
test('who waits for whom, in plain words', () => {
  const say = (w, m = {}) => PG.judge({ conns: 14, max: 100, reserved: 3 }, PG.split(`${J({ ...M, waiting: 1, waits: [{ ...WAITS, ...w }], ...m })}\n${GOOD}`).more);
  const r = say({}); assert.equal(r.lv, 'warn'); assert.equal(r.say, 'Running, 14 connections open. 1 is waiting for another.');
  assert.deepEqual(r.more.look, ['"wait-a" has waited 2 min for "idle-app", which left a transaction open that began 12 min ago. Finish or close it in that app.']);
  assert.equal(say({ for: 2 }).lv, 'ok', 'a short wait is everyday work');
  assert.match(say({ for: null }).more.look[0], /is waiting for/, 'an older Postgres doesn\'t say since when, so nothing is claimed');
  assert.match(say({ by_app: 'wait-a', by_state: 'active' }).more.look[0], /for another "wait-a" connection, which is still working\.$/);
  assert.match(say({ by_app: null, by_user: null, by_type: null, by_state: null }).more.look[0], /for a connection this user may not see\.$/);
  assert.match(say({ by_app: '', by_user: null, by_type: 'autovacuum worker', by_state: 'active' }).more.look[0], /Postgres's own autovacuum worker/);
  assert.match(say({ app: '', user: 'shop' }).more.look[0], /^A connection of user "shop" has waited/);
  const many = say({}, { waiting: 3 }); assert.match(many.say, /3 are waiting for others/); assert.match(many.more.look[0], /Waiting in all: 3\.$/);
});
test('a transaction left open is said after 5 minutes, and once', () => {
  const at = (tx, waits = []) => PG.look(PG.split(J({ ...M, tx: { ...CONN, app: 'idle-app', user: 'me', ...tx }, waits, waiting: waits.length })).more).lines;
  assert.equal(at({ for: 299, quiet: 299 }).length, 0); assert.equal(at({ for: 900, quiet: 5 }).length, 0, 'it is still being used');
  assert.match(at({ for: 740, quiet: 700 })[0], /^"idle-app" left a transaction open that began 12 min ago/);
  assert.equal(at({ for: 740, quiet: 700 }, [WAITS]).length, 1, 'the waiting line named it already');
});
test('hidden connections are counted as hidden, and the row and its details agree', () => {
  const r = PG.judge({ conns: 9, max: 13, reserved: 3 }, PG.split(J({ ...M, active: 1, idle: 0, open: 0, hidden: 3 })).more); assert.equal(r.conns, 4); assert.equal(r.more.hidden, 3);
  assert.match(PG.judge({ conns: 12, max: 13, reserved: 3 }).say, /^12 of 13 /, 'never "12 of 10"');
});
test('names from a server are cleaned and short, and no SQL text is asked for', () => {
  const bad = `\u001b[31mx\u202e\n${'y'.repeat(300)}`, r = PG.judge({ conns: 1, max: 100, reserved: 3 }, PG.split(J({ ...M, waiting: 1, waits: [{ ...WAITS, app: bad, by_app: bad }], dbs: [{ name: bad, conns: 1 }] })).more);
  assert.doesNotMatch(J(r), /\\u001b|\u202e|\\n/); assert.ok(r.more.look[0].length < 400); assert.ok(r.more.dbs[0].name.length <= 63); assert.equal(r.more.dbs[0].deadlocks, null);
  for (const q of [PG.MORE, PG.SIZES, PG.SQL]) { assert.doesNotMatch(q, /\bquery\s*(,|\)| from)|pg_stat_statements|pg_terminate|pg_cancel/); assert.match(q, /^(select|with) /); assert.doesNotMatch(q, /materialized/, 'Postgres 10 and 11 don\'t know that word'); }
});

test('the opened row: four numbers, the connections as a bar, and unknown stays unknown', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), MB = 2 ** 20;
  const line = (n) => page.match(new RegExp(`^const ${n} = .*$`, 'm'))[0], a = page.indexOf('function pgBody('), b = page.indexOf('// a small Redis uses');
  const body = new Function('MB', 'GB', 'IS_MAC', `${['trim0', 'fmt', 'esc', 'dbMem', 'moreBox', 'dbTile', 'dbWhen', 'dbHelp', 'pgUnit'].map(line).join('\n')}\nconst STK_OPEN = {};\n${page.slice(a, b)}\nreturn pgBody;`)(MB, 2 ** 30, () => true);
  const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const d = { conns: 14, max: 100, reserved: 3, shared_buffers: '128MB', work_mem: '4MB', version: '16.14' };
  const m = { up: 1798700000, active: 2, idle: 11, open: 1, hidden: 0, other: 0, waiting: 0, count: 2, longest: null, tx: null, waits: [], dbs: [{ name: 'shop', conns: 14, deadlocks: 0, temp_files: 3, temp_bytes: 48 * MB, since: null }, { name: '<img src=x>', conns: 0, deadlocks: null, temp_files: 0, temp_bytes: 0, since: null }] };
  const show = (o = {}, more = {}, sizes = { shop: 412 * MB, '<img src=x>': 8 * MB }) => body(PG.judge({ ...d, ...o }, more && { ...m, ...more }, sizes));
  const fine = show();
  for (const t of ['Connections 14 of 97', 'Working now 2 none waiting', 'Longest query None', 'Data on disk 420 MB in 2 databases', '1 with a transaction left open', '3 more kept for the administrator', 'Postgres 16.14']) assert.ok(text(fine).includes(t), t);
  assert.doesNotMatch(fine, /db-tile (warn|bad)|db-note|<img/); assert.ok(fine.indexOf('db-tiles') < fine.indexOf('More details') && fine.indexOf('More details') < fine.indexOf('db-list'), 'only the numbers are open'); const waits = show({}, { look: undefined, waiting: 1, waits: [{ app: 'a', user: 'u', db: 'd', for: 128, ran: 130, by: { app: 'b', user: 'u', type: 'client backend', state: 'active', for: 200 } }] }); if (/db-note warn/.test(waits)) assert.ok(waits.indexOf('db-note warn') < waits.indexOf('More details'), 'a problem never waits behind a click');
  const widths = [...fine.matchAll(/class="k-\w+" style="left:[\d.]+%;width:([\d.]+)%/g)].map((x) => +x[1]);
  assert.equal(widths.length, 3); assert.ok(Math.abs(widths.reduce((x, y) => x + y) - 14 / 97 * 100) < 0.1);
  assert.match(text(show({}, null)), /Working now unknown .*Longest query unknown .*Data on disk unknown/);
  assert.match(text(show({}, {}, null)), /Data on disk unknown/);
  assert.match(text(show({}, {}, { shop: 412 * MB, '<img src=x>': null })), /412 MB in the 1 of 2 databases it could measure/);
  assert.match(text(show({}, { hidden: 4 })), /4 can&#39;t be seen Longest query None seen/);
  assert.match(show({}, { idle: 80 }), /db-tile warn/);
  const over = show({}, { active: 2, idle: 97, open: 0 }); assert.match(text(over), /Connections 99 of 100/); assert.match(text(over), /the last 3 are kept/);
  assert.match(body(PG.state('no-psql')), /brew install libpq/); assert.doesNotMatch(body(PG.state('no-psql')), /openSettings/);
  assert.match(body(PG.state('wrong-password', { detail: '<b>no</b>' })), /openSettings\('\w+'\).*Postgres said: &lt;b&gt;/);
  assert.equal(body(PG.state('not-running')), '');
});

test('a connection from this computer is tied to its project; others keep their own name', () => {
  const now = { up: 1, active: 1, idle: 0, open: 1, hidden: 0, other: 0, waiting: 1, count: 1, longest: null, tx: { app: 'psql', user: 'me', db: 'shop', for: 700, quiet: 600, cport: 50002 }, dbs: [],
    waits: [{ app: '', user: 'shop', db: 'shop', for: 128, ran: 130, cport: 50001, by_app: 'psql', by_user: 'me', by_type: 'client backend', by_state: 'idle in transaction', by_for: 700, by_cport: 50002 }] };
  const m = PG.split(`{"part": "more", ${JSON.stringify(now).slice(1)}\n`).more; assert.equal(m.waits[0].cport, 50001); assert.equal(m.waits[0].by.cport, 50002);
  assert.match(PG.look(PG.tagged(m, (p) => ({ 50001: 'shop', 50002: 'blog' }[p] || ''))).lines[0], /^Project "shop" has waited 2 min for "psql" from project "blog", which left a transaction open/);
  assert.match(PG.look(PG.tagged(m, () => '')).lines[0], /^A connection of user "shop" has waited 2 min for "psql", which/);
  assert.equal(PG.split(`{"part": "more", ${JSON.stringify({ ...now, tx: { ...now.tx, cport: -1 } }).slice(1)}\n`).more.tx.cport, undefined, 'a socket file has no port');
});
