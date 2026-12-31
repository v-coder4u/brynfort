// The Stacks page (lib/stacks/): each CLI's real output format in, cards and fixes out. No Docker, kubectl,
// Xcode or Python needed: everything is text the way those tools print it.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../lib/stacks/common.js');
const D = require('../lib/stacks/docker.js');
const K = require('../lib/stacks/kube.js');
const PY = require('../lib/stacks/python.js');
const M = require('../lib/stacks/mobile.js');
const G = require('../lib/stacks/gorust.js');
const IX = require('../lib/stacks/index.js');
const { loadServer } = require('./helpers.js');

const MB = 2 ** 20, GB = 2 ** 30;
const P = (pid, command, rss, extra = {}) => ({ pid, ppid: 1, command, rss, cpu: 0, etime: '01:00:00', mine: true, group: '', ...extra });

test('sizes from Docker and Kubernetes', () => {
  assert.strictEqual(C.bytes('95.3MiB'), Math.round(95.3 * MB));
  assert.strictEqual(C.bytes('7.66GiB'), Math.round(7.66 * GB));
  assert.strictEqual(C.bytes('1.2GB'), 1.2e9);
  assert.strictEqual(C.bytes('512kB'), 512000);
  assert.strictEqual(C.bytes('0B'), 0);
  assert.strictEqual(C.bytes('256Mi'), 256 * MB);
  assert.strictEqual(C.bytes('128974848'), 128974848);
  assert.strictEqual(C.bytes('lots'), null);
  assert.strictEqual(C.progName('/opt/homebrew/bin/python3 -m pytest -n auto'), 'pytest');
  assert.strictEqual(C.progName('/Users/me/.venv/bin/python train.py --x'), 'train.py');
});

// what the docker program prints, in the forms lib/containers/engine.js asks for
const ENG = require('../lib/containers/engine.js'), cid = (n) => String(n).repeat(64).slice(0, 64);
const ONE = (n, name, more = {}) => JSON.stringify({ id: cid(n), name: `/${name}`, state: 'running', start: '2026-12-31T09:00:00Z', code: 0, image: name, limit: 0, ...more });
const LIST = [ONE('a', 'pg'), ONE('b', 'es', { limit: 512 * 2 ** 20, oom: true, state: 'restarting', code: 137 }), ONE('c', 'web'), '{"id":"bad id;rm","name":"x"}', ...[1, 2, 3].map((n) => ONE(n, `old-${n}`, { state: 'exited', end: '2026-12-01T09:00:00Z' }))].join('\n');
const STATS = [`{"id":"${cid('a')}","mem":"312MiB / 7.66GiB","cpu":"0.40%"}`, `{"id":"${cid('c')}","mem":"470MiB / 7.66GiB","cpu":"4.10%"}`].join('\n');
const DF = ['{"Type":"Images","TotalCount":"31","Active":"6","Size":"14.8GB","Reclaimable":"9.1GB (61%)"}', '{"Type":"Containers","TotalCount":"11","Active":"4","Size":"412MB","Reclaimable":"380MB (92%)"}',
  '{"Type":"Local Volumes","TotalCount":"9","Active":"3","Size":"6.2GB","Reclaimable":"2.4GB (38%)"}', '{"Type":"Build Cache","TotalCount":"212","Active":"0","Size":"7.3GB","Reclaimable":"7.3GB"}'].join('\n');

test('docker: VM too big, a container out of memory, disk to give back, volumes and stopped containers never removed', () => {
  const list = ENG.readList(LIST), view = (o = {}) => ({ state: 'running', lv: 'ok', say: '', info: { id: 'E', version: '27.3.1', mem: 8 * GB, os: 'Docker Desktop' }, list, stats: ENG.readStats(STATS), df: ENG.readDf(DF, '27.3.1'), seen: new Map(), ...o });
  assert.deepStrictEqual(list.map((c) => c.name), ['pg', 'es', 'web', 'old-1', 'old-2', 'old-3']); // an ID that isn't one is dropped
  const card = D.judge(view(), { vmRss: 7 * GB }), text = card.items.map((i) => i.text).join('\n');
  assert.match(text, /Docker Desktop's VM may use up to 8 GB; your containers use 782 MB/);
  assert.match(text, /es runs out of memory and starts again/);
  assert.match(text, /Build cache: up to 7.3 GB/);
  assert.deepStrictEqual(card.items.filter((i) => i.fix).map((i) => i.fix.id), [`stop:${cid('c')}`, `stop:${cid('a')}`, 'prune-builder', 'prune-images']);
  assert.strictEqual(card.lv, 'bad');
  // OrbStack's VM gets its own command, sized to what runs, and says what it costs
  const orb = D.judge(view({ info: { id: 'E', version: '27', mem: 16 * GB, os: 'OrbStack' } }), { vmRss: 1 * GB }).items.find((i) => /VM may use/.test(i.text));
  assert.strictEqual(orb.copy.text, 'orb config set memory_mib 2048'); assert.match(orb.sub, /stops every container/);
  // not running
  assert.match(D.judge(ENG.state('stopped'), { vmRss: 0 }).say, /isn't running/);
});

const PODS = JSON.stringify({ items: [
  { metadata: { namespace: 'shop', name: 'api-7c9d8f6b5-x2kq9', ownerReferences: [{ kind: 'ReplicaSet', name: 'api-7c9d8f6b5' }] }, spec: { containers: [{ name: 'api', resources: { limits: { memory: '256Mi' } } }] },
    status: { containerStatuses: [{ name: 'api', restartCount: 4, lastState: { terminated: { reason: 'OOMKilled' } } }] } },
  { metadata: { namespace: 'shop', name: 'db-0', ownerReferences: [{ kind: 'StatefulSet', name: 'db' }] }, spec: { containers: [{ name: 'pg', resources: {} }] },
    status: { containerStatuses: [{ name: 'pg', restartCount: 9, state: { waiting: { reason: 'CrashLoopBackOff' } } }] } },
  { metadata: { namespace: 'kube-system', name: 'coredns-1', ownerReferences: [] }, spec: { containers: [{ name: 'coredns', resources: { limits: { memory: '170Mi' } } }] }, status: { containerStatuses: [{ name: 'coredns', restartCount: 0 }] } },
] });

test('kubernetes: local only; OOMKilled and crash loops with commands to copy', () => {
  assert.strictEqual(K.isLocal('kind-shop'), true);
  assert.strictEqual(K.isLocal('docker-desktop'), true);
  assert.strictEqual(K.isLocal('arn:aws:eks:us-east-1:123:cluster/prod'), false);
  assert.strictEqual(K.isLocal('default'), false);
  const remote = K.judge({ installed: true, context: 'gke_prod_europe' });
  assert.match(remote.say, /isn't on this computer, so Brynfort doesn't look at it/);
  const card = K.judge({ installed: true, context: 'kind-shop', pods: K.parsePods(PODS), top: K.parseTop('shop api-7c9d8f6b5-x2kq9 120m 241Mi\nshop db-0 5m 80Mi') });
  assert.strictEqual(card.lv, 'bad');
  assert.match(card.say, /shop\/api-7c9d8f6b5-x2kq9 was killed for running out of memory \(restarted 4 times\)/);
  const oom = card.items.find((i) => /killed/.test(i.text));
  assert.strictEqual(oom.copy.text, 'kubectl set resources deployment/api -n shop -c api --limits=memory=512Mi');
  assert.strictEqual(card.items.find((i) => /crashing/.test(i.text)).copy.text, 'kubectl logs db-0 -n shop -c pg --previous');
  assert.ok(card.items.some((i) => /241 MB of its 256 MB limit/.test(i.text)));
  assert.ok(card.items.some((i) => /1 pod has no memory limit/.test(i.text)), 'kube-system pods are not counted');
  assert.ok(!card.items.some((i) => i.fix), 'a cluster is never changed: commands to copy only');
  assert.strictEqual(K.ownerOf({ metadata: { ownerReferences: [{ kind: 'ReplicaSet', name: 'web-6b7c8d9f0' }] } }), 'deployment/web');
  // seen live on kind: a container killed for memory while starting is RunContainerError, not OOMKilled
  const start = JSON.stringify({ items: [{ metadata: { namespace: 'shop', name: 'hog-5cdb7b9d57-q6jzs', ownerReferences: [{ kind: 'ReplicaSet', name: 'hog-5cdb7b9d57' }] }, spec: { containers: [{ name: 'hog', resources: { limits: { memory: '32Mi' } } }] },
    status: { containerStatuses: [{ name: 'hog', restartCount: 6, state: { waiting: { reason: 'RunContainerError', message: 'failed to create containerd task: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: container init was OOM-killed (memory limit too low?)' } }, lastState: { terminated: { reason: 'StartError' } } }] } }] });
  const s = K.judge({ installed: true, context: 'kind-devmon-test', pods: K.parsePods(start), top: null });
  assert.strictEqual(s.lv, 'bad');
  assert.match(s.say, /hog-5cdb7b9d57-q6jzs was killed for running out of memory \(restarted 6 times\)/);
  assert.strictEqual(s.items[0].copy.text, 'kubectl set resources deployment/hog -n shop -c hog --limits=memory=64Mi');
  const pull = K.judge({ installed: true, context: 'kind-x', pods: K.parsePods(JSON.stringify({ items: [{ metadata: { namespace: 'default', name: 'web-1' }, spec: { containers: [{ name: 'web', resources: { limits: { memory: '64Mi' } } }] }, status: { containerStatuses: [{ name: 'web', state: { waiting: { reason: 'ImagePullBackOff', message: 'Back-off pulling image "nope:1"' } } }] } }] })), top: null });
  assert.match(pull.say, /default\/web-1 can't start: its image can't be pulled/);
});

test('python: kernels, pytest-xdist workers, a big training script, caches', () => {
  const procs = [P(101, '/opt/homebrew/bin/python3 -m ipykernel_launcher -f /x/kernel-1.json', 2.3 * GB), P(102, 'python3 -m ipykernel_launcher -f /x/kernel-2.json', 600 * MB, { cpu: 50 }),
    P(10, '/u/.venv/bin/python -m pytest -n auto', 200 * MB), ...[11, 12, 13, 14].map((pid) => P(pid, '/u/.venv/bin/python -c import sys;exec(eval(sys.stdin.readline()))', 400 * MB, { ppid: 10 })),
    P(20, '/u/.venv/bin/python train.py --model llama', 6 * GB), P(30, 'node server.js', GB)];
  const card = PY.judge({ procs, caches: [{ kind: 'Hugging Face models', size: 21 * GB }, { kind: 'pip cache', size: 2 * GB }], installed: true, quiet: (pids) => (pids[0] === 101 ? { min: 43, worked: true } : { min: 0, worked: true }) });
  const text = card.items.map((i) => i.text).join('\n');
  assert.match(text, /2 Jupyter kernels hold 2.9 GB/);
  assert.match(text, /Kernel 101: 2.3 GB/);
  assert.ok(!card.items.find((i) => /Kernel 102:/.test(i.text)).fix, 'a busy kernel is not offered for stopping');
  assert.match(text, /pytest is running 4 workers using 1.8 GB/);
  assert.strictEqual(card.items.find((i) => /pytest/.test(i.text)).copy.text, 'pytest -n 2');
  assert.match(text, /train.py: 6 GB/);
  assert.match(text, /Python caches take 23 GB/);
  assert.deepStrictEqual(card.items.filter((i) => i.fix).map((i) => i.fix.id), ['kill:101']);
  assert.strictEqual(PY.judge({ procs: [], caches: [] }).found, false);
});

test('mobile: booted simulators, emulators and their RAM, Gradle daemons, old runtimes', () => {
  const udid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
  const booted = M.parseBooted(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-17-5': [{ name: 'iPhone 15 Pro', udid, state: 'Booted' }, { name: 'iPad', udid: 'X', state: 'Booted' }] } }));
  assert.deepStrictEqual(booted, [{ udid, name: 'iPhone 15 Pro', runtime: 'iOS 17.5' }]); // a udid that isn't one is dropped
  const procs = [P(1, `/u/Library/Developer/CoreSimulator/Devices/${udid}/data/Containers/Bundle/Application/x/Shop.app/Shop`, GB),
    P(2, '/u/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64 -avd Pixel_8_API_34 -netdelay none', 3.4 * GB),
    P(3, 'java -cp /u/.gradle/wrapper/dists/gradle-8.7-bin/x/gradle-8.7/lib/gradle-launcher-8.7.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.7', GB),
    P(4, 'java -cp /u/.gradle/wrapper/dists/gradle-8.10-bin/y/gradle-8.10/lib/x.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.10', GB)];
  const runtimes = M.parseRuntimes(JSON.stringify({ a: { identifier: '0E8A6C1B-1111-4A3B-9C1D-2E3F4A5B6C7D', version: '16.4', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 7 * GB, lastUsedAt: '2025-01-01T00:00:00Z' } }));
  const card = M.judge({ procs, booted, runtimes, avdRam: { Pixel_8_API_34: 4 * GB }, xcode: true, android: true, now: Date.parse('2026-12-17'), unavailable: 2 });
  const text = card.items.map((i) => i.text + ' / ' + (i.sub || '')).join('\n');
  assert.match(text, /iPhone 15 Pro \(iOS 17.5\) is booted: 1 GB/);
  assert.match(text, /Android emulator Pixel_8_API_34: 3.4 GB.*set to 4 GB of RAM/);
  assert.doesNotMatch(text, /Gradle/, 'build helpers are in the Java row');
  assert.match(text, /1 simulator runtime not used for 90 days take 7 GB: iOS 16.4/);
  assert.match(text, /2 simulators for iOS versions that are no longer installed/);
  assert.deepStrictEqual(card.items.filter((i) => i.fix).map((i) => i.fix.id), [`sim-shutdown:${udid}`, 'kill:2', 'sim-delete-unavailable']);
  assert.ok(!M.judge({ procs: [], booted: [], runtimes: [], xcode: true, unavailable: 0 }).items.length, 'nothing to remove: no button');
  assert.strictEqual(M.countUnavailable(JSON.stringify({ devices: { gone: [{}, {}], other: [{}] } })), 3);
});

test('go & rust: language servers per window, target/ folders, the read-only module cache', () => {
  const procs = [P(1, '/u/.rustup/toolchains/stable/bin/rust-analyzer', 2 * GB), P(2, '/u/.rustup/toolchains/stable/bin/rust-analyzer', 1.7 * GB), P(3, '/u/go/bin/gopls', 400 * MB)];
  const card = G.judge({ procs, caches: [{ kind: 'Rust build output', project: 'ledger', size: 14 * GB }], gopath: true, installed: true });
  const text = card.items.map((i) => i.text).join('\n');
  assert.match(text, /2 rust-analyzer instances use 3.7 GB/);
  assert.match(text, /1 gopls instance use 400 MB/);
  assert.match(text, /Rust build output \(target\/\) in 1 project: 14 GB/);
  assert.deepStrictEqual(card.items.filter((i) => i.fix).map((i) => i.fix.id), ['kill:1', 'kill:2']);
  assert.strictEqual(card.items.find((i) => i.copy).copy.text, 'go clean -modcache');
  assert.strictEqual(card.lv, 'warn');
});

test('which cards show: found, or picked, never hidden', () => {
  assert.strictEqual(IX.shown({ id: 'docker', found: true }, {}), true);
  assert.strictEqual(IX.shown({ id: 'docker', found: true }, { docker: 'hide' }), false);
  assert.strictEqual(IX.shown({ id: 'kube', found: false }, { kube: 'show' }), true);
  assert.strictEqual(IX.shown({ id: 'kube', found: false }, {}), false);
  assert.match(IX.javaCard([], true).say, /No Java program was found/);
});

test('server: only fixes it offered run; Settings keeps valid stack choices only', async () => {
  const S = loadServer('stacks');
  S.STACK_FIXES.clear();
  assert.match((await S.stackFix('docker', 'prune-builder')).msg, /no longer offered/);
  let ran = 0; S.STACK_FIXES.set('docker:prune-builder', async () => { ran++; return { ok: true, msg: 'done' }; });
  assert.ok((await S.stackFix('docker', 'prune-builder')).ok);
  assert.match((await S.stackFix('docker', 'prune-builder')).msg, /no longer offered/, 'each offer runs once');
  assert.strictEqual(ran, 1);
  const r = S.saveSettings({ stacks: { docker: 'hide', kube: 'show', python: 'maybe', evil: 'show' } });
  assert.ok(r.ok, r.msg);
  assert.deepStrictEqual(S.getConfig().stacks, { docker: 'hide', kube: 'show' });
  assert.strictEqual(S.saveSettings({ stacks: ['docker'] }).ok, false);
});

test('server: a VM\'s real memory comes from footprint, not ps (seen live: 72 MB in ps, 2 GB real)', () => {
  const S = loadServer('vmfoot');
  const out = 'com.apple.Virtualization.VirtualMachine [69605]: 64-bit    Footprint: 2055 MB (16384 bytes per page)\n    phys_footprint: 2056 MB\n    phys_footprint_peak: 2056 MB\n';
  assert.strictEqual(S.parseFootprint(out), 2056 * MB);
  assert.strictEqual(S.parseFootprint('nothing here'), null);
  assert.strictEqual(S.isVmProcess('/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine'), true);
  assert.strictEqual(S.isVmProcess('/opt/homebrew/bin/limactl hostagent'), false);
});
