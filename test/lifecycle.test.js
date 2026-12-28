// The macOS install and uninstall scripts from start to finish, in a throwaway home. The system commands they call
// (launchctl, swiftc, codesign, open) are stand-ins that write down what they were asked, so nothing on this Mac changes.
// The password check is a stand-in too: the real one is tried by hand (docs/qa/INSTALLATION_LIFECYCLE_REPORT.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { tempDir, ROOT } = require('./helpers');

const FILES = ['server.js', 'index.html', 'install.sh', 'uninstall.sh', 'start.sh', 'package.json', 'LICENSE', 'bin', 'lib', 'claude', 'menubar'];
const mac = { skip: process.platform !== 'darwin' && 'the macOS scripts' };
function mac0(name, port = 18000 + Math.floor(Math.random() * 4000), folder = '.devmon') {
  const home = tempDir(name), bin = path.join(home, 'stubs'), calls = path.join(home, 'calls'), state = path.join(home, folder);
  fs.mkdirSync(bin); fs.writeFileSync(calls, '');
  for (const [n, body] of [['launchctl', '[ "$1" = print ] && exit 1; exit 0'], ['swiftc', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && { echo x > "$2"; }; shift; done; exit 0'], ['codesign', 'exit 0'], ['open', 'exit 0']])
    fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $*" >> "${calls}"\n${body}\n`, { mode: 0o755 });
  for (const d of ['.claude', '.codex']) fs.mkdirSync(path.join(home, d));
  const mine = '{\n  "model": "opus",\n  "permissions": { "deny": ["Read(./.env)"] }\n}\n'; fs.writeFileSync(path.join(home, '.claude/settings.json'), mine);
  fs.mkdirSync(state, { mode: 0o700 }); fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ port, notify: false, checkUpdates: false, services: [], mine: 'kept' })); fs.mkdirSync(path.join(state, 'quarantine')); fs.writeFileSync(path.join(state, 'quarantine/x'), 'kept');
  // the package as npx unpacks it
  const put = (dir, from = ROOT) => { fs.mkdirSync(dir, { recursive: true }); for (const f of FILES) if (fs.existsSync(path.join(from, f))) fs.cpSync(path.join(from, f), path.join(dir, f), { recursive: true, filter: (p) => !/(Brynfort|DevMonBar)\.app/.test(p) }); return dir; };
  const env = { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, TMPDIR: process.env.TMPDIR || '/tmp', DEVMON_NO_OPEN: '1' };
  const cli = (pkg, ...a) => spawnSync(process.execPath, [path.join(pkg, 'bin/devmon.js'), ...a], { env, encoding: 'utf8', timeout: 60_000 });
  return { home, state, port, mine, env, put, cli, settings: () => fs.readFileSync(path.join(home, '.claude/settings.json'), 'utf8'), calls: () => fs.readFileSync(calls, 'utf8'), agents: () => { try { return fs.readdirSync(path.join(home, 'Library/LaunchAgents')).sort(); } catch { return []; } }, app: path.join(state, 'app') };
}
const kept = (m) => { assert.equal(JSON.parse(fs.readFileSync(path.join(m.state, 'config.json'), 'utf8')).mine, 'kept'); assert.equal(fs.readFileSync(path.join(m.state, 'quarantine/x'), 'utf8'), 'kept'); };

test('install, install again, and what is left alone', mac, () => {
  const m = mac0('life'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort'));
  for (const round of ['fresh', 'again']) {
    const r = m.cli(pkg, 'install'); assert.equal(r.status, 0, round + r.stderr + r.stdout);
    assert.match(r.stdout, /No agent was connected/); assert.equal(m.settings(), m.mine, 'no yes, no change');
    assert.deepEqual(m.agents(), ['local.devmon.bar.plist', 'local.devmon.server.plist']); assert.ok(fs.existsSync(path.join(m.app, 'lib/instance.js'))); kept(m);
    assert.ok(!fs.existsSync(path.join(m.state, 'install.lock'))); assert.deepEqual(fs.readdirSync(m.state).filter((f) => /^app\./.test(f)), []);
  }
  assert.match(fs.readFileSync(path.join(m.home, 'Library/LaunchAgents/local.devmon.server.plist'), 'utf8'), /\.devmon\/app\/server\.js/);
});
test('a new install lives in ~/.brynfort, and never makes ~/.devmon', mac, () => {
  const m = mac0('new-home', undefined, '.brynfort'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort'));
  const r = m.cli(pkg, 'install'); assert.equal(r.status, 0, r.stderr + r.stdout); kept(m);
  assert.match(fs.readFileSync(path.join(m.home, 'Library/LaunchAgents/local.devmon.server.plist'), 'utf8'), /\.brynfort\/app\/server\.js/);
  assert.ok(!fs.existsSync(path.join(m.home, '.devmon')));
});
test('the menu-bar app of an older version is replaced by Brynfort.app', mac, () => {
  const m = mac0('old-icon'), clone = m.put(path.join(m.home, 'code/brynfort')), old = path.join(clone, 'menubar/DevMonBar.app'), la = path.join(m.home, 'Library/LaunchAgents'), item = path.join(la, 'local.devmon.bar.plist');
  fs.mkdirSync(path.join(old, 'Contents/MacOS'), { recursive: true }); fs.writeFileSync(path.join(old, 'Contents/MacOS/DevMonBar'), 'x'); fs.mkdirSync(la, { recursive: true }); fs.writeFileSync(item, `<string>${old}</string>`);
  const r = spawnSync('/bin/sh', [path.join(clone, 'install.sh')], { env: m.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!fs.existsSync(old)); assert.ok(fs.existsSync(path.join(clone, 'menubar/Brynfort.app/Contents/MacOS/Brynfort')));
  const t = fs.readFileSync(item, 'utf8'); assert.match(t, /menubar\/Brynfort\.app</); assert.doesNotMatch(t, /DevMonBar/);
});
test('another program on the port: install stops before changing anything, and the program lives', mac, async () => {
  const m = mac0('busy'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort'));
  const other = spawn(process.execPath, ['-e', `require('http').createServer((q,r)=>r.end('mine')).listen(${m.port},'127.0.0.1',()=>console.log(1))`], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => other.stdout.once('data', r));
  try {
    const before = fs.readdirSync(m.state).sort(), r = m.cli(pkg, 'install');
    assert.notEqual(r.status, 0); assert.match(r.stderr, new RegExp(`Port ${m.port} is in use, so nothing was installed or stopped`));
    const direct = spawnSync('/bin/sh', [path.join(pkg, 'install.sh')], { env: m.env, encoding: 'utf8' }); assert.notEqual(direct.status, 0, 'the script by itself too');
    assert.equal(await (await fetch(`http://127.0.0.1:${m.port}/`)).text(), 'mine'); assert.deepEqual(m.agents(), []); assert.equal(m.calls(), '', 'no system command was run');
    assert.ok(!fs.existsSync(m.app)); assert.deepEqual(fs.readdirSync(m.state).filter((f) => !['token', 'hook-key'].includes(f)).sort(), before); assert.equal(m.settings(), m.mine);
  } finally { other.kill(); }
});
test('an install that is cut short leaves the old copy working, and the next one finishes', mac, () => {
  const m = mac0('cut'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort')); assert.equal(m.cli(pkg, 'install').status, 0);
  const mark = path.join(m.app, 'old-copy'); fs.writeFileSync(mark, ''); fs.mkdirSync(path.join(m.state, 'app.new-1')); fs.writeFileSync(path.join(m.state, 'app.new-1/server.js'), 'half'); // died while copying
  fs.writeFileSync(path.join(m.state, 'install.lock'), '999999'); assert.ok(fs.existsSync(mark));
  assert.equal(m.cli(pkg, 'install').status, 0); assert.ok(!fs.existsSync(mark)); assert.ok(!fs.existsSync(path.join(m.state, 'app.new-1')));
});
test('two installs at once: one waits its turn by stopping, and says so', mac, () => {
  const m = mac0('twice'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort')); fs.writeFileSync(path.join(m.state, 'install.lock'), String(process.pid));
  const r = m.cli(pkg, 'install'); assert.notEqual(r.status, 0); assert.match(r.stderr, /Another Brynfort install is running/); assert.deepEqual(m.agents(), []); assert.equal(fs.readFileSync(path.join(m.state, 'install.lock'), 'utf8'), String(process.pid));
});
test('uninstall: refused without you; with you it removes only Brynfort, keeps your data, and install works again', mac, () => {
  const m = mac0('gone'), pkg = m.put(path.join(m.home, '_npx/a/node_modules/brynfort')); assert.equal(m.cli(pkg, 'install').status, 0); assert.equal(m.cli(pkg, 'hooks', 'claude').status, 0); assert.match(m.settings(), /pretool\.sh/);
  fs.writeFileSync(path.join(m.home, 'Library/LaunchAgents/com.other.plist'), 'other');
  const no = m.cli(pkg, 'uninstall'); assert.notEqual(no.status, 0); assert.match(no.stderr, /not done/); assert.match(m.settings(), /pretool\.sh/); assert.equal(m.agents().length, 3);
  fs.writeFileSync(path.join(pkg, 'lib/security/authorize.js'), 'exports.authorize=()=>({ok:true});exports.entries=()=>[];exports.BY_HAND="";if(require.main===module)process.exit(0);'); // the person said yes
  const r = m.cli(pkg, 'uninstall'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /no longer start at login/);
  assert.deepEqual(JSON.parse(m.settings()), JSON.parse(m.mine)); assert.deepEqual(m.agents(), ['com.other.plist']); kept(m);
  assert.equal(m.cli(m.put(path.join(m.home, '_npx/b/node_modules/brynfort')), 'install').status, 0); assert.equal(m.agents().length, 3);
});
test('a second copy elsewhere takes over the login item instead of adding another', mac, () => {
  const m = mac0('two'), a = m.put(path.join(m.home, '_npx/a/node_modules/brynfort')), b = m.put(path.join(m.home, 'devmon-clone'));
  assert.equal(m.cli(a, 'install').status, 0); assert.equal(m.cli(b, 'install').status, 0);
  assert.equal(m.agents().length, 2); assert.match(fs.readFileSync(path.join(m.home, 'Library/LaunchAgents/local.devmon.server.plist'), 'utf8'), /devmon-clone\/server\.js/); kept(m);
});
test('the uninstall steps by hand are printed even when nothing else works', mac, () => {
  const m = mac0('hand'), pkg = m.put(path.join(m.home, 'x')); const r = m.cli(pkg, 'uninstall', '--manual');
  assert.equal(r.status, 0); for (const x of ['settings.json', 'launchctl bootout', 'local.devmon.server.plist']) assert.ok(r.stdout.includes(x), x);
});
