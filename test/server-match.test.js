// A saved server is known by its folder, not by its port alone. Made-up process lists; nothing real is looked at or stopped.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { loadServer, tempDir } = require('./helpers.js');
const S = loadServer('match'), T = fs.realpathSync(tempDir('match-code'));
const dir = (d) => { const p = path.join(T, d); fs.mkdirSync(p, { recursive: true }); return p; };
const shop = dir('shop'), other = dir('other'), near = dir('shop-old');
const svc = { id: 'web', name: 'Shop', cwd: shop, port: 45871, cmd: 'npm run dev', capMb: 512, kind: 'node' };
S.getConfig().services = [svc];
const NOW = Date.now(), row = (pid, o = {}) => ({ pid, ppid: 1, pgid: pid, rss: 7, cpu: 1, mine: true, name: 'node', group: 'Node (other)', command: 'node x', born: [NOW - 9000, NOW - 8000], ...o });
const at = (cwd, o) => { for (const k in S._cwdMap) delete S._cwdMap[k]; S._cwdMap[501] = cwd; return S.serviceStatus([row(501, o)], { 501: ['45871'] })[0]; };

test('its own folder, or one inside it: this server', () => {
  for (const c of [shop, dir('shop/apps/web')]) { const s = at(c); assert.equal(s.running, true); assert.deepEqual(s.pids, [501]); assert.equal(s.rss, 7); }
  fs.symlinkSync(shop, path.join(T, 'link')); assert.deepEqual(at(path.join(T, 'link')).pids, [501], 'through a link');
});
test('another project on the same port: not this server, never in what Stop uses, and named', () => {
  for (const c of [other, near]) { const s = at(c); assert.equal(s.running, false); assert.deepEqual(s.pids, []); assert.equal(s.rss, 0); assert.equal(s.taken.pid, 501); assert.match(s.taken.by, /^node in /); }
});
test('who holds the port can\'t be told: said so, and nothing to stop or measure', () => {
  for (const [c, o] of [['', {}], ['/', {}], [shop, { group: 'Docker / VMs', name: 'com.docker.backend' }], [shop, { mine: false }]]) { const s = at(c, o); assert.equal(s.unsure, true); assert.equal(s.running, true); assert.deepEqual(s.pids, []); assert.equal(s.rss, 0); }
});
test('a folder above it: this server only when that is its project\'s top folder, else it can\'t be told', () => {
  svc.cwd = dir('mono/apps/web'); assert.equal(at(dir('mono')).unsure, true); svc.cwd = shop;
  svc.cwd = require('os').homedir(); assert.equal(at(shop).unsure, true, 'saved with the home folder'); svc.cwd = shop;
});
test('a folder called docker is no container, and a Mac\'s folder may be typed in other letters', () => {
  const d = dir('docker-ui'); svc.cwd = d; assert.deepEqual(at(d, { group: 'Docker / VMs', name: 'server' }).pids, [501]); assert.equal(at(d, { group: 'Docker / VMs', name: 'com.docker.backend' }).unsure, true); svc.cwd = shop;
  if (fs.existsSync(path.join(T, 'SHOP'))) { svc.cwd = path.join(T, 'SHOP'); assert.deepEqual(at(shop).pids, [501]); svc.cwd = shop; }
});
test('what Brynfort started is still known after it restarts', () => {
  S._spawned('api', 4321, NOW); S.keepSpawned(); assert.equal(fs.statSync(S.SPAWNED_FILE).mode & 0o777, 0o600); const kept = JSON.parse(fs.readFileSync(S.SPAWNED_FILE, 'utf8')).find((x) => x[0] === 'api'); assert.deepEqual(kept.slice(0, 3), ['api', 4321, NOW]);
  for (const bad of ['{}', 'x', '[["a",-1,5],["__proto__",9,9],[1,2,3]]']) { fs.writeFileSync(S.SPAWNED_FILE, bad); S.loadSpawned(); } assert.equal(S.ourSpawn('a', []), null);
  S._spawned('api', undefined, 0);
});
test('one Brynfort started counts wherever it runs, unless its number went to another program', () => {
  S._spawned('web', process.pid, NOW - 8500); // a live pid; only looked at
  for (const k in S._cwdMap) delete S._cwdMap[k]; S._cwdMap[501] = other;
  const list = [row(process.pid), row(501, { ppid: process.pid })];
  assert.deepEqual(S.serviceStatus(list, { 501: ['45871'] })[0].pids.sort(), [501, process.pid].sort());
  assert.deepEqual(S.serviceStatus([row(process.pid, { born: [NOW - 900, NOW] }), row(501)], { 501: ['45871'] })[0].pids, []);
  S._spawned('web', undefined, 0);
});
test('Start says who has the port instead of "already running"', async () => {
  const was = S._startHooks.ports; // this test process stands in for what holds the port: it runs in the repository's folder
  S._startHooks.ports = async () => ({ [process.pid]: ['45871'] }); S._stopHooks.list = async () => [row(process.pid)];
  try {
    let r = await S.startService('web'); assert.equal(r.ok, false); assert.match(r.msg, /Port 45871 is used by node in .*can't start/); assert.doesNotMatch(r.msg, /already running/);
    svc.cwd = process.cwd(); r = await S.startService('web'); assert.match(r.msg, /^Shop is already running/);
    S._stopHooks.list = async () => []; r = await S.startService('web'); assert.match(r.msg, /probably already running.*can't see/);
  } finally { S._startHooks.ports = was; svc.cwd = shop; }
});
