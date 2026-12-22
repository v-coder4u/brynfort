// A signed request must work once, ever: not again on the same server, not after a restart, not in parallel.
// Starts real servers in throwaway folders; needs nothing but Node (no ps, lsof or real settings).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { tempDir, ROOT } = require('./helpers');
const A = require('../lib/auth.js');

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = { 'X-DevMon': '1', 'Content-Type': 'application/json' };
async function machine(name) {
  const dir = tempDir(name), port = await freePort(); let child, log = '';
  const env = { ...process.env, DEVMON_HOME: dir, HOME: dir, PORT: String(port), CLAUDE_SETTINGS: path.join(dir, 's.json'), CODEX_HOOKS: path.join(dir, 'c.json'), GEMINI_SETTINGS: path.join(dir, 'g.json'), CLAUDE_PROJECTS: dir, DEVMON_SEC_HOME: dir, DEVMON_DISK_HOME: dir };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ notify: false, checkUpdates: false }));
  const m = {
    dir, port, log: () => log, get key() { return A.readKey(path.join(dir, 'token')); }, get hook() { return A.readKey(path.join(dir, 'hook-key')); },
    async up() {
      child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
      for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/favicon.ico`); return; } catch { await sleep(50); } }
      throw new Error('did not start: ' + log);
    },
    down: () => new Promise((r) => { if (!child || child.exitCode != null) return r(); child.on('exit', r); child.kill(); }),
    post: (p, headers, body = {}) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { ...J, ...headers }, body: JSON.stringify(body) }),
    // a fresh signature a live client would make: right after a start, wait for the first second that counts
    async signed(p, key = m.key) { for (let i = 0; i < 4; i++) { const h = A.sign(key, 'POST', p), r = await m.post(p, { 'X-DevMon-Auth': h }); if (r.status !== 401) return { h, r }; await sleep(600); } throw new Error('never accepted'); },
  };
  test.after(() => m.down());
  return m;
}

test('a used signature is refused, also after a restart', async () => {
  const m = await machine('replay'); await m.up();
  const { h, r } = await m.signed('/api/login-code'); assert.equal(r.status, 200);
  assert.equal((await m.post('/api/login-code', { 'X-DevMon-Auth': h })).status, 401, 'used once on this server');
  await m.down(); await m.up();
  assert.equal((await m.post('/api/login-code', { 'X-DevMon-Auth': h })).status, 401, 'the restarted server refuses it too');
  await sleep(1200); assert.equal((await m.post('/api/login-code', { 'X-DevMon-Auth': h })).status, 401, 'and keeps refusing it');
  assert.equal((await m.signed('/api/login-code')).r.status, 200, 'a new one works');
});

test('a signature made while something else held the port is refused by the server that starts later', async () => {
  const m = await machine('captured'); A.ensureKeys(m.dir);
  const h = A.sign(m.key, 'POST', '/api/login-code'); // never reached a server: an impostor kept it
  await m.up();
  assert.equal((await m.post('/api/login-code', { 'X-DevMon-Auth': h })).status, 401);
});

test('the same signature sent many times at once counts once; a login code opens one session', async () => {
  const m = await machine('parallel'); await m.up(); await m.signed('/api/login-code');
  const h = A.sign(m.key, 'POST', '/api/login-code');
  const all = await Promise.all(Array.from({ length: 25 }, () => m.post('/api/login-code', { 'X-DevMon-Auth': h })));
  const ok = all.filter((r) => r.status === 200); assert.equal(ok.length, 1);
  const { code } = await ok[0].json();
  const s = await Promise.all(Array.from({ length: 12 }, () => m.post('/api/session', {}, { code })));
  assert.equal(s.filter((r) => r.status === 200).length, 1);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(m.dir, 'sessions.json'), 'utf8'))).length, 1);
});

test('expired, future, wrong-route, wrong-method and forged signatures make no session', async () => {
  const m = await machine('invalid'); await m.up(); await m.signed('/api/login-code');
  const now = Date.now(), at = (t, meth = 'POST', p = '/api/login-code', k = m.key) => ({ 'X-DevMon-Auth': A.sign(k, meth, p, t) });
  for (const [why, h] of [['old', at(now - 180_000)], ['from the future', at(now + 60_000)], ['another route', at(now, 'POST', '/api/settings')], ['another method', at(now, 'GET')], ['another key', at(now, 'POST', '/api/login-code', 'b'.repeat(64))], ['the hook key', at(now, 'POST', '/api/login-code', m.hook)], ['nonsense', { 'X-DevMon-Auth': 'v1.x.y.z' }]])
    assert.equal((await m.post('/api/login-code', h)).status, 401, why);
  for (const b of [{ code: '0'.repeat(32) }, { token: 'c'.repeat(64) }, { code: '' }, {}]) assert.equal((await m.post('/api/session', {}, b)).status, 401);
  assert.equal(fs.existsSync(path.join(m.dir, 'sessions.json')), false, 'nothing was stored');
});

test('login codes do not outlive the server that made them; keys, codes and sessions are not logged', async () => {
  const m = await machine('codes'); await m.up();
  const { r } = await m.signed('/api/login-code'); const { code } = await r.json();
  const { r: r2 } = await m.signed('/api/login-code'); const ses = await (await m.post('/api/session', {}, { code: (await r2.json()).code })).json();
  await m.down(); await m.up();
  assert.equal((await m.post('/api/session', {}, { code })).status, 401, 'an unused code dies with the server');
  assert.equal((await fetch(`http://127.0.0.1:${m.port}/api/config`, { headers: { 'X-DevMon-Session': ses.session } })).status, 200, 'a signed-in browser stays signed in');
  for (const secret of [m.key, m.hook, code, ses.session]) assert.ok(!m.log().includes(secret), 'not in the log');
  assert.ok(!fs.readFileSync(path.join(m.dir, 'sessions.json'), 'utf8').includes(ses.session), 'only a hash is stored');
});

test('Brynfort\'s own client gets through in the second it starts', async () => {
  const m = await machine('client'); await m.up();
  const r = await A.client(m.dir, m.port)('/api/login-code', { method: 'POST', headers: J, body: '{}' });
  assert.equal(r.status, 200);
});
