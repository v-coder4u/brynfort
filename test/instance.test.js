// Installing never stops a program that isn't proved to be your Brynfort, and an interrupted install leaves the old one working.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { tempDir, ROOT } = require('./helpers');
const I = require('../lib/instance.js');

// a made-up machine: who holds the port, and what it answers
function box(o = {}) {
  const procs = new Map(Object.entries({ 100: { uid: 501, started: 'Mon Dec 21 10:00:00 2026', command: 'node /Users/me/.devmon/app/server.js' }, ...o.procs })), killed = [];
  const h = { uid: 501, busy: async () => o.busy !== false, listeners: () => (typeof o.listeners === 'function' ? o.listeners() : o.listeners || [100]), who: (pid) => (procs.has(String(pid)) ? { pid, ...procs.get(String(pid)) } : null),
    proves: async () => { o.during?.(procs); return !!o.proves; }, jobPid: () => o.job || null, kill: (pid) => { killed.push(pid); if (!o.stubborn) procs.delete(String(pid)); }, sleep: async () => {} };
  return { h, killed, procs };
}
test('stops only a process that proves to be your Brynfort', async () => {
  let b = box({ proves: true }); assert.deepEqual(await I.stopOwn(b.h), { ok: true, stopped: 100 }); assert.deepEqual(b.killed, [100]);
  b = box({ job: 100 }); assert.equal((await I.stopOwn(b.h)).ok, true, "launchd's process for our own login item"); assert.deepEqual(b.killed, [100]);
  b = box({ busy: false }); assert.deepEqual(await I.stopOwn(b.h), { ok: true, stopped: null });
  b = box({ proves: true }); assert.equal((await I.stopOwn(b.h, { check: true })).found, 100); assert.deepEqual(b.killed, [], 'a check stops nothing');
});
test('anything unsure fails safely, and nothing is stopped', async () => {
  for (const [why, o] of [['other', {}], ['other', { procs: { 100: { uid: 501, started: 'x', command: 'node server.js' } } }], ['hidden', { listeners: [] }], ['hidden', { listeners: [77], proves: true }], ['several', { listeners: [100, 101], proves: true }],
    ['other-user', { proves: true, procs: { 100: { uid: 502, started: 'x', command: 'node server.js' } } }],
    ['changed', { proves: true, during: (p) => p.set('100', { uid: 501, started: 'Mon Dec 21 10:05:00 2026', command: 'python3 app.py' }) }], // the number went to another program
    ['changed', (() => { let n = 0; return { proves: true, listeners: () => (n++ ? [200] : [100]) }; })()]]) {
    const b = box(o), r = await I.stopOwn(b.h); assert.equal(r.ok, false, why); assert.equal(r.why, why); assert.deepEqual(b.killed, [], why);
    assert.match(I.explain(r, 7777), /nothing was installed or stopped/);
  }
  const b = box({ proves: true, stubborn: true }); assert.equal((await I.stopOwn(b.h)).why, 'stubborn'); assert.deepEqual(b.killed, [100], 'asked once, never forced');
});
test('a real unrelated program on the port survives the installer\'s own check and stop', async () => {
  const other = spawn(process.execPath, ['-e', "const s=require('http').createServer((q,r)=>r.end('mine')).listen(0,'127.0.0.1',()=>console.log(String(s.address().port)))"], { stdio: ['ignore', 'pipe', 'ignore'] });
  const port = await new Promise((r) => other.stdout.once('data', (d) => r(+d))), home = tempDir('other'); require('../lib/auth.js').ensureKeys(home);
  try {
    for (const cmd of ['check', 'stop']) {
      const r = spawnSync(process.execPath, [path.join(ROOT, 'lib/instance.js'), cmd, String(port), home], { encoding: 'utf8' });
      assert.equal(r.status, 3, cmd); assert.match(r.stderr, new RegExp(`Port ${port} is in use, so nothing was installed or stopped`));
    }
    assert.equal(other.exitCode, null); assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'mine');
  } finally { other.kill(); }
});
test('a real Brynfort of yours is stopped, and only it (needs ps and lsof or ss)', async () => {
  const home = tempDir('own'), port = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  fs.writeFileSync(path.join(home, 'config.json'), '{"notify":false,"checkUpdates":false}');
  const own = spawn(process.execPath, [path.join(ROOT, 'server.js')], { stdio: 'ignore', env: { ...process.env, DEVMON_HOME: home, HOME: home, PORT: String(port), CLAUDE_SETTINGS: path.join(home, 's'), CODEX_HOOKS: path.join(home, 'c'), GEMINI_SETTINGS: path.join(home, 'g'), CLAUDE_PROJECTS: home, DEVMON_SEC_HOME: home, DEVMON_DISK_HOME: home } });
  const bystander = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e3)'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/favicon.ico`); break; } catch { await new Promise((r) => setTimeout(r, 50)); } }
    const r = spawnSync(process.execPath, [path.join(ROOT, 'lib/instance.js'), 'stop', String(port), home], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    // spawnSync held this process up, so Node hasn't been told yet that the server ended
    await new Promise((res, no) => { if (own.exitCode != null || own.signalCode) return res(); own.on('exit', res); setTimeout(() => no(new Error('Brynfort is still running')), 5000).unref(); });
    process.kill(bystander.pid, 0); assert.equal(bystander.exitCode ?? bystander.signalCode, null);
  } finally { own.kill('SIGKILL'); bystander.kill(); }
});
test('asking a program that is not Brynfort does not keep the command waiting', async () => {
  const s = require('http').createServer((q, res) => res.end('hi')); await new Promise((r) => s.listen(0, '127.0.0.1', r)); const home = tempDir('quick'); require('../lib/auth.js').ensureKeys(home);
  const t = Date.now(), c = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(ROOT, 'lib/instance.js'))}).system(${s.address().port}, ${JSON.stringify(home)}).proves().then((r) => process.stdout.write(String(r)))`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; c.stdout.on('data', (d) => (out += d)); await new Promise((r) => c.on('exit', r)); s.close(); s.closeAllConnections();
  assert.equal(out, 'false'); assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`);
});
test('the menu-bar icon is found by the exact program it runs, and only yours', () => {
  const ps = '  10   501 /Users/me/.devmon/app/menubar/DevMonBar.app/Contents/MacOS/DevMonBar\n  11   502 /Users/you/.devmon/app/menubar/DevMonBar.app/Contents/MacOS/DevMonBar\n  12   501 vim\n  13   501 /usr/bin/tail\n  14   501 /tmp/DevMonBar\n';
  const home = tempDir('bar'), la = path.join(home, 'Library/LaunchAgents'); fs.mkdirSync(la, { recursive: true });
  assert.deepEqual(I.barPids(ps, 501, I.barApps(home, null)), [], 'another home: a real icon on this Mac is not this one');
  fs.writeFileSync(path.join(la, 'local.devmon.bar.plist'), '<string>/usr/bin/open</string><string>-W</string><string>-a</string><string>/Users/me/.devmon/app/menubar/DevMonBar.app</string>');
  assert.deepEqual(I.barPids(ps, 501, I.barApps(home, '/x/menubar/Brynfort.app')), [10], 'an update stops the icon from before 0.11');
  const now = ps.replace(/DevMonBar/g, 'Brynfort'); assert.deepEqual(I.barPids(now, 501, I.barApps(home, null)), [], 'only the program the login item names');
  fs.writeFileSync(path.join(la, 'local.devmon.bar.plist'), '<string>/Users/me/.devmon/app/menubar/Brynfort.app</string>'); assert.deepEqual(I.barPids(now, 501, I.barApps(home, null)), [10]);
  assert.deepEqual(I.barPids(ps, 501, I.barApps(tempDir('bar2'), '/Users/me/.devmon/app/menubar/Brynfort.app')), [10], 'also without a login item');
});
test('process details are read with their start time', () => {
  assert.deepEqual(I.parseWho(7, '  501 Mon Dec 21 10:00:00 2026     node /x/server.js --a b\n'), { pid: 7, uid: 501, started: 'Mon Dec 21 10:00:00 2026', command: 'node /x/server.js --a b' });
  assert.equal(I.parseWho(7, ''), null);
});
test('one install at a time; a lock left by an interrupted one is taken over', () => {
  const d = tempDir('lock'), f = path.join(d, 'install.lock');
  assert.equal(I.lock(d, 1, () => true), true); assert.equal(I.lock(d, 2, () => true), false, 'busy'); assert.equal(I.lock(d, 1, () => true), true, 'its own');
  I.unlock(d, 2); assert.ok(fs.existsSync(f), "someone else's lock stays"); I.unlock(d, 1); assert.ok(!fs.existsSync(f));
  fs.writeFileSync(f, '999'); assert.equal(I.lock(d, 3, () => false), true, 'that install is gone');
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old); assert.equal(I.lock(d, 4, () => true), true, 'its number may belong to another program by now');
});
test('a new copy goes in whole or not at all', () => {
  const d = tempDir('swap'), dest = path.join(d, 'app'), v = () => fs.readFileSync(path.join(dest, 'v'), 'utf8'), put = (x) => (to) => fs.writeFileSync(path.join(to, 'v'), x);
  I.swapIn(dest, put('1')); assert.equal(v(), '1'); I.swapIn(dest, put('2')); assert.equal(v(), '2'); assert.deepEqual(fs.readdirSync(d), ['app']);
  assert.throws(() => I.swapIn(dest, (to) => { fs.writeFileSync(path.join(to, 'v'), 'half'); throw new Error('disk full'); }), /disk full/);
  assert.equal(v(), '2', 'the old copy still works'); assert.deepEqual(fs.readdirSync(d), ['app']);
  fs.renameSync(dest, path.join(d, 'app.old-1')); fs.mkdirSync(path.join(d, 'app.new-1')); // stopped between the two renames
  I.swapIn(dest, put('3')); assert.equal(v(), '3'); assert.deepEqual(fs.readdirSync(d), ['app']);
});
test('the install scripts stop nothing by port or by a loose name', () => {
  for (const f of ['install.sh', 'uninstall.sh']) { const s = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\s*#.*$/gm, ''); assert.doesNotMatch(s, /\bpkill\b|\bkillall\b|\bkill\s+(-\w+\s+)?["$]/, f); }
  const s = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  assert.ok(s.indexOf('instance.js" check') < s.indexOf('mkdir -p "$AGENTS"') && s.indexOf('instance.js" check') < s.indexOf('launchctl bootout'), 'the port is checked before anything changes');
});
