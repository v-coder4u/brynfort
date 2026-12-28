// One-click update: what it decides, what it runs, and what it leaves alone. Nothing here installs anything.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { tempDir, loadServer } = require('./helpers.js');
const S = loadServer('updater', {});
const U = require('../lib/updater.js');

const pkg = (dir, version) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'brynfort', version })); return dir; };
const tools = (dir) => { const b = path.join(dir, 'tools'); fs.mkdirSync(b, { recursive: true }); for (const t of ['npm', 'npx']) fs.writeFileSync(path.join(b, t), '#!/bin/sh\n', { mode: 0o755 }); return b; };
function setup(where, disk = '1.0.0') {
  const root = tempDir('upd'), state = path.join(root, 'state'), home = path.join(root, 'home'); fs.mkdirSync(state); fs.mkdirSync(home);
  const app = pkg(path.join(root, where === 'copy' ? 'state/app' : where === 'global' ? 'lib/node_modules/brynfort' : 'src'), disk);
  if (where === 'git') fs.mkdirSync(path.join(app, '.git'));
  const git = (a) => (a[0] === 'symbolic-ref' ? { ok: true, out: 'main\n' } : { ok: true, out: '' });
  return { app, state, home, platform: 'darwin', running: '1.0.0', latest: '1.1.0', path: tools(root), git };
}

test('each kind of install gets its own way to update', () => {
  for (const k of ['copy', 'global', 'git']) { const p = U.plan(setup(k)); assert.deepStrictEqual([p.ok, p.how, p.version], [true, k, '1.1.0'], k); }
  const other = U.plan(setup('other')); assert.strictEqual(other.ok, false); assert.match(other.command, /npx brynfort@1\.1\.0/);
});
test('a newer version already in the folder only needs the restart, unless there is a newer one still', () => {
  assert.deepStrictEqual(U.plan(setup('git', '1.1.0')).how, 'restart');
  assert.strictEqual(U.plan({ ...setup('other', '1.2.0'), latest: '1.1.0' }).version, '1.2.0');
  assert.strictEqual(U.plan({ ...setup('other', '1.2.0'), latest: null }).how, 'restart');
  assert.deepStrictEqual([U.plan(setup('copy', '1.0.5')).how, U.plan(setup('copy', '1.0.5')).version], ['copy', '1.1.0']);
});
test('nothing newer, or something that is not a version, is never installed', () => {
  for (const latest of [null, '1.0.0', '0.9.9', '1.1.0; rm -rf ~', 'latest', '--help']) assert.strictEqual(U.plan({ ...setup('copy'), latest }).ok, false, String(latest));
});
test('a git folder with changes, or on another branch, is left alone', () => {
  const g = setup('git');
  assert.match(U.plan({ ...g, git: (a) => (a[0] === 'status' ? { ok: true, out: ' M server.js\n' } : { ok: true, out: 'main' }) }).why, /aren't committed/);
  assert.match(U.plan({ ...g, git: () => ({ ok: true, out: 'my-work\n' }) }).why, /my-work/);
  assert.strictEqual(U.plan({ ...g, git: () => ({ ok: false, out: '' }) }).ok, false);
});
test("npm's folder that needs an administrator gives the command instead", { skip: process.getuid() === 0 }, () => {
  const g = setup('global'), dir = path.dirname(g.app); fs.chmodSync(dir, 0o555);
  try { const p = U.plan(g); assert.strictEqual(p.ok, false); assert.match(p.command, /^sudo npm install -g brynfort@1\.1\.0/); } finally { fs.chmodSync(dir, 0o755); }
});
test('only the copy that starts at login is finished by its installer', () => {
  const g = setup('global'); assert.strictEqual(U.plan(g).login, false);
  const la = path.join(g.home, 'Library/LaunchAgents'); fs.mkdirSync(la, { recursive: true });
  fs.writeFileSync(path.join(la, 'local.devmon.server.plist'), '<string>/somewhere/else/server.js</string>'); assert.strictEqual(U.plan(g).login, false);
  fs.writeFileSync(path.join(la, 'local.devmon.server.plist'), `<string>${g.app}/server.js</string>`); assert.strictEqual(U.plan(g).login, true);
});

// a machine that writes down the commands; `at` is the version found in the folder afterwards
function machine({ at = '1.1.0', fail = null, out = '' } = {}) {
  const ran = [], h = { ran, revived: 0, steps: [], run: (c, a) => { ran.push([path.basename(c), ...a].join(' ')); return fail && fail.test(ran.at(-1)) ? { ok: false, out } : { ok: true, out: '' }; }, versionIn: () => at, step: (s) => h.steps.push(s), revive: () => { h.revived++; } };
  return h;
}
const job = (how, login) => ({ how, login, version: '1.1.0', app: '/p/lib/node_modules/brynfort', repo: 'v-coder4u/brynfort' });
test('it runs the exact version, without package scripts or git hooks', () => {
  let h = machine(); assert.deepStrictEqual(U.perform(job('copy', true), h), { ok: true, restart: false });
  assert.deepStrictEqual(h.ran, ['npx --yes --prefer-online --ignore-scripts brynfort@1.1.0 install']);
  h = machine(); assert.deepStrictEqual(U.perform(job('global', false), h), { ok: true, restart: true });
  assert.strictEqual(h.ran.length, 1); assert.match(h.ran[0], /^npm install -g --ignore-scripts .*--prefix \/p brynfort@1\.1\.0$/);
  h = machine(); U.perform(job('git', true), h);
  assert.match(h.ran[0], /core\.hooksPath=\/dev\/null .* fetch --no-tags https:\/\/github\.com\/v-coder4u\/brynfort\.git refs\/tags\/v1\.1\.0$/); assert.match(h.ran[1], /merge --ff-only FETCH_HEAD$/); assert.match(h.ran[2], /brynfort\.js install$/);
  h = machine(); U.perform(job('restart', false), h); assert.deepStrictEqual(h.ran, []);
});
test('a failed download changes nothing and never restarts', () => {
  for (const [how, bad] of [['copy', /npx/], ['global', /npm/], ['git', /fetch/], ['git', /merge/]]) {
    const h = machine({ at: '1.0.0', fail: bad, out: 'npm error code E404' }), r = U.perform(job(how, true), h);
    assert.deepStrictEqual([r.ok, r.changed, h.revived], [false, false, 0], how); assert.match(r.why, /doesn't have 1\.1\.0 yet/);
  }
  assert.strictEqual(U.perform(job('global', false), machine({ at: '1.0.0' })).ok, false); // npm said yes, but the old one is still there
});
test('an installer that stops halfway: Brynfort is started again', () => {
  const h = machine({ fail: /brynfort\.js install/ }), r = U.perform(job('global', true), h);
  assert.deepStrictEqual([r.ok, r.changed, h.revived], [false, true, 1]);
});
test('an update whose process is gone counts as cut short', () => {
  const d = tempDir('upd-run'), now = Date.now(); assert.strictEqual(U.lastRun(d), null);
  U.save(d, { state: 'running', step: 'get', version: '1.1.0', pid: 42, at: now });
  assert.strictEqual(U.lastRun(d, now, () => true).state, 'running'); assert.strictEqual(U.lastRun(d, now, () => false).state, 'failed');
  U.save(d, { state: 'done', version: '1.1.0', at: now - 25 * 3600e3 }); assert.strictEqual(U.lastRun(d, now), null);
});

test('the server: one update at a time, its own version only, and it restarts itself when asked to', () => {
  const calls = [], old = { ...S._updateHooks }; let restarts = 0;
  const H = require('../lib/updater.js'), here = H.versionIn(path.resolve(__dirname, '..'));
  assert.strictEqual(S.updateView(), null); assert.strictEqual(S.startUpdate().ok, false);
  S._setUpdate({ version: '99.1.0', url: 'https://github.com/x' }); assert.strictEqual(S.updateView().version, '99.1.0');
  const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {} });
  Object.assign(S._updateHooks, { spawn: (...a) => { calls.push(a); return child; }, restart: () => { restarts++; }, git: (a) => ({ ok: true, out: a[0] === 'symbolic-ref' ? 'main' : '' }) });
  try {
    const r = S.startUpdate();
    if (!r.ok) { assert.match(r.command, /99\.1\.0/); return; } // tests run from an unpacked package: nothing to replace
    assert.match(r.msg, /99\.1\.0/); assert.strictEqual(S.startUpdate().msg, 'Already updating…'); assert.strictEqual(calls.length, 1);
    const j = JSON.parse(calls[0][1][1]); assert.strictEqual(j.version, '99.1.0'); assert.strictEqual(calls[0][2].detached, true); assert.ok(!('XPC_SERVICE_NAME' in calls[0][2].env));
    child.emit('exit', 1); assert.strictEqual(restarts, 0); child.emit('exit', 10); assert.strictEqual(restarts, 1);
  } finally { Object.assign(S._updateHooks, old); S._setUpdate(null); assert.ok(here); }
});
test('a coding agent cannot start an update', () => {
  const t = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').match(/const NOT_FOR_AGENTS = new Set\(\[([\s\S]*?)\]\)/)[1];
  assert.ok(t.includes("'/api/update'"));
});
