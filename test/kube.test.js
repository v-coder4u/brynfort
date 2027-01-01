'use strict';
// Kubernetes on this computer (lib/kube/, lib/stacks/kube.js, lib/guide/kube.js): is it really here, what its pods say, and what is
// copied. No cluster and no kubectl: everything is made up, in the form kubectl 1.37 prints it.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../lib/kube/where.js'), P = require('../lib/kube/pods.js'), L = require('../lib/kube/look.js'), K = require('../lib/stacks/kube.js'), { kube } = require('../lib/guide/kube.js');
const { loadServer } = require('./helpers.js');
const MB = 2 ** 20, GB = 2 ** 30, MIN = 6e4, NOW = Date.parse('2026-12-31T12:00:00Z'), iso = (min) => new Date(NOW - min * MIN).toISOString();

// ---------- is it on this computer? ----------
const view = ({ name = 'kind-shop', server = 'https://127.0.0.1:6443', proxy = '', tls = '', program = '' } = {}) => `n ${JSON.stringify(name)}\nc ${JSON.stringify(name)} "cl" "us"\nc "prod" "far" "aws"\nk "cl" ${JSON.stringify(server)} "${proxy}" "${tls}"\nk "far" "https://prod.example.com:443" "" ""\nu "us" "${program}"\nu "aws" "program"\n`;
const DOCKER = { pid: 9, mine: true, name: 'com.docker.backend', command: '/Applications/Docker.app/Contents/MacOS/com.docker.backend services' };
const IF = { lo0: [{ address: '127.0.0.1', netmask: '255.0.0.0' }], en0: [{ address: '192.168.1.20', netmask: '255.255.255.0' }], bridge100: [{ address: '192.168.64.1', netmask: '255.255.255.0' }], utun4: [{ address: '10.8.0.2', netmask: '255.255.255.0' }] };
const at = (o, { procs = [DOCKER], holders = [{ pid: 9, host: '127.0.0.1' }] } = {}) => W.decide(W.readView(view(o)), { ifaces: IF, held: () => holders, procs });

test('a local name with an address elsewhere is not asked', () => {
  assert.equal(at().ok, true);
  for (const server of ['https://prod.example.com:6443', 'https://10.0.0.5:6443', 'https://192.168.1.50:6443', 'https://127.0.0.1.evil.com:6443', 'https://localhost.evil.com:6443', 'https://127.0.0.1@evil.com:6443', 'https://evil.com:6443/127.0.0.1', 'https://2130706433:6443', 'https://127.1:6443', 'http://127.0.0.1:6443', 'https://127.0.0.1:6443/k8s/clusters/c-1', 'https://[2001:db8::1]:6443', 'https://10.8.0.9:6443', '', 'x'])
    for (const name of ['kind-prod', 'minikube', 'docker-desktop']) assert.equal(at({ name, server }).ok, false, `${name} ${server}`);
  assert.match(at({ name: 'minikube', server: 'https://prod.example.com:443' }).say, /isn't known to be this computer/); assert.doesNotMatch(JSON.stringify(at({ name: 'minikube', server: 'https://prod.example.com:443' })), /example/);
  assert.equal(at({ name: 'arn:aws:eks:us-east-1:123:cluster/prod' }).state, 'remote'); assert.equal(at({ name: 'default' }).state, 'remote'); assert.equal(at({ name: 'kind-$(touch x)' }).state, 'remote'); assert.equal(at({ name: 'kind-x --server=y' }).state, 'remote');
});
test('names that mean this computer are asked at 127.0.0.1, so no name server can send them elsewhere', () => {
  assert.deepEqual(at({ name: 'docker-desktop', server: 'https://kubernetes.docker.internal:6443' }).args, ['--context', 'docker-desktop', '--server', 'https://127.0.0.1:6443', '--tls-server-name', 'kubernetes.docker.internal']);
  assert.deepEqual(at({ name: 'k3d-shop', server: 'https://0.0.0.0:6443' }).args.slice(2), ['--server', 'https://127.0.0.1:6443', '--tls-server-name', '0.0.0.0']);
  assert.deepEqual(at().args, ['--context', 'kind-shop', '--server', 'https://127.0.0.1:6443']);
});
test('a virtual machine\'s own network counts for minikube only; Wi-Fi and VPN never', () => {
  assert.equal(at({ name: 'minikube', server: 'https://192.168.64.7:8443' }, { holders: [] }).ok, true); assert.equal(at({ name: 'kind-x', server: 'https://192.168.64.7:8443' }).ok, false); assert.equal(at({ name: 'minikube', server: 'https://192.168.65.7:8443' }).ok, false);
  const own = at({ name: 'microk8s', server: 'https://192.168.1.20:16443' }, { procs: [{ pid: 9, name: 'kubelite', command: '/snap/microk8s/1/kubelite --x' }], holders: [{ pid: 9, host: '*' }] }); assert.equal(own.ok, true);
});
test('a forward on this computer can lead anywhere: not asked', () => {
  const by = (command, name = command.split(' ')[0]) => at({}, { procs: [{ pid: 9, mine: true, name, command }] });
  for (const c of ['ssh -N -L 6443:prod:6443 bastion', 'kubectl port-forward svc/x 6443', '/usr/bin/socat TCP-LISTEN:6443 TCP:prod:6443', 'node proxy.js']) assert.equal(by(c).state, 'tunnel', c);
  assert.match(by('ssh -N -L 6443:prod:6443 bastion').say, /goes through ssh, which may lead to another computer/); assert.doesNotMatch(JSON.stringify(by('ssh -N -L 6443:prod:6443 bastion')), /bastion/);
  assert.equal(by('ssh: /Users/me/.colima/_lima/colima/ssh.sock [mux]').ok, true); // Colima forwards its own ports with ssh
  assert.equal(at({}, { procs: [DOCKER, { pid: 8, name: 'ssh', command: 'ssh -L 6443:x:6443 y' }], holders: [{ pid: 9, host: '127.0.0.1' }, { pid: 8, host: '*' }] }).ok, false);
});
test('who listens can\'t be seen (Linux, another account): only with a sign of Docker\'s forwarder', () => {
  const dark = (procs) => at({}, { procs, holders: [{ pid: 0, host: '127.0.0.1' }] }); assert.equal(dark([]).state, 'unsure');
  assert.equal(dark([{ pid: 4, mine: false, command: '/usr/bin/docker-proxy -proto tcp -host-ip 127.0.0.1 -host-port 6443 -container-ip 172.18.0.2 -container-port 6443' }]).ok, true); assert.equal(dark([{ pid: 4, mine: false, command: '/usr/bin/docker-proxy -host-port 64430 -container-port 6443' }]).ok, false);
});
test('a proxy, a sign-in program, another name or anything unreadable: not asked', () => {
  assert.equal(at({ proxy: 'proxy' }).state, 'proxy'); assert.equal(at({ program: 'program' }).state, 'program'); assert.equal(at({ tls: 'name' }).ok, false);
  for (const t of ['', 'garbage', 'n "kind-shop"', 'n "kind-shop"\nc "kind-shop" "cl" "us"', view().replace('"https://127.0.0.1:6443"', '%!q(<nil>)'), view() + 'k "cl" "https://127.0.0.1:1" "" ""\n', view().replace(/^u .*$/gm, ''), 'error: x\n' + view()]) assert.equal(W.decide(W.readView(t), { ifaces: IF, held: () => [{ pid: 9, host: '127.0.0.1' }], procs: [DOCKER] }).ok, false, t);
  assert.equal(W.decide(W.readView('n ""\n'), {}).state, 'none');
});

// ---------- the server's part, with a stand-in for kubectl ----------
const pod = (name, o = {}) => ({ metadata: { namespace: o.ns || 'shop', name, labels: o.hash ? { 'pod-template-hash': o.hash } : {}, ownerReferences: o.owner ? [{ kind: o.owner[0], name: o.owner[1], controller: true }] : undefined },
  spec: { containers: [{ name: 'app', env: [{ name: 'PW', value: 'ENVSECRET' }], resources: o.limit ? { limits: { memory: o.limit } } : {} }], ...o.spec }, status: { phase: o.phase || 'Running', containerStatuses: o.cs || [{ name: 'app', restartCount: o.restarts || 0, state: o.state || { running: {} }, lastState: o.last || {} }], ...o.status } });
const oom = (min) => ({ terminated: { reason: 'OOMKilled', exitCode: 137, finishedAt: iso(min) } }), WAIT = { waiting: { reason: 'CrashLoopBackOff' } }, DEP = { hash: '7c9d8f6b5', owner: ['ReplicaSet', 'api-7c9d8f6b5'], limit: '256Mi' };
const line = (p) => [p.metadata.namespace, p.metadata.name, p.metadata.labels['pod-template-hash'] || '', p.metadata.ownerReferences ? JSON.stringify(p.metadata.ownerReferences) : '', JSON.stringify(p.status), '', ...p.spec.containers.flatMap((c) => ['c', c.name, '', JSON.stringify(c.resources)]), ...(p.spec.initContainers || []).flatMap((c) => ['i', c.name, c.restartPolicy || '', JSON.stringify(c.resources || {})])].join('\t') + '\n';
const look = async (t, o = {}) => {
  const was = { ...L.hooks }, calls = []; t.after(() => Object.assign(L.hooks, was)); L.reset(); const ok = (out) => ({ ok: true, out, err: '' });
  Object.assign(L.hooks, { find: () => ({ file: '/x/kubectl', bad: !!o.bad }), ifaces: () => IF, probe: async () => o.probe || 'nobody', run: async (f, a, env) => { calls.push({ a, env }); return a[0] === 'config' ? ok(view(o)) : a.includes('top') ? o.top || ok('shop api app 1m 100Mi\n') : a.includes('nodes') ? ok('n1\t8039936Ki\t[{"type":"Ready","status":"True"}]\n') : o.pods || ok(line(pod('api'))); } });
  return { calls, go: () => L.look({ home: '/h', vars: { PATH: '', HTTPS_PROXY: 'http://p', KUBECTL_EXTERNAL_DIFF: 'x', ...o.vars }, procs: [DOCKER], held: () => o.holders || [{ pid: 9, host: '127.0.0.1' }] }) };
};
test('a cluster that isn\'t surely here gets no question at all', async (t) => {
  for (const o of [{ server: 'https://prod.example.com:6443' }, { program: 'program' }, { name: 'prod' }, { holders: [{ pid: 7, host: '*' }] }, { holders: [], probe: 'open' }]) { const f = await look(t, o), d = await f.go(); assert.equal(d.at.ok, false); assert.equal(f.calls.length, 1); assert.deepEqual(f.calls[0].a.slice(0, 2), ['config', 'view']); const c = K.judge(d); assert.equal(c.on, null); assert.equal(c.unread, true); assert.equal(c.use, null); }
  const off = K.judge(await (await look(t, { holders: [] })).go()); assert.equal(off.on, false); assert.match(off.say, /isn't running/);
  const bad = await look(t, { bad: true }); assert.equal((await bad.go()).at.state, 'unsafe'); assert.equal(bad.calls.length, 0);
});
test('every question names the checked cluster and address, and nothing around Brynfort goes along', async (t) => {
  const f = await look(t, { vars: { KUBECONFIG: '/k/one' } }), d = await f.go(); await f.go(); assert.equal(d.pods.length, 1); assert.equal(f.calls.length, 7, 'nodes at most once a minute');
  for (const c of f.calls) { assert.deepEqual(Object.keys(c.env).sort(), ['HOME', 'KUBECONFIG', 'KUBECTL_KUBERC', 'KUBERC', 'LC_ALL', 'PATH']); assert.equal(c.env.KUBECONFIG, '/k/one'); if (c.a[0] !== 'config') { assert.deepEqual(c.a.slice(0, 4), ['--context', 'kind-shop', '--server', 'https://127.0.0.1:6443']); assert.ok(['get', 'top'].includes(c.a[4])); } }
  assert.doesNotMatch(JSON.stringify([W.VIEW, P.PODS, P.NODES]), /--raw|token|password|certificate|\.env\b|\.command|\.args/);
});
test('a failed answer is unknown, never zero or fine', async (t) => {
  const c = K.judge(await (await look(t, { pods: { ok: false, out: '', err: 'dial tcp SECRET' } })).go()); assert.equal(c.on, null); assert.equal(c.unread, true); assert.match(c.say, /unknown/); assert.doesNotMatch(JSON.stringify(c), /SECRET/);
  const no = K.judge(await (await look(t, { top: { ok: false, out: '', err: 'error: Metrics API not available' } })).go()); assert.equal(no.use, null); assert.ok(no.tiles.some((x) => x[1] === 'unknown')); assert.match(no.items.find((i) => i.copy).copy.text, /^kubectl --context kind-shop apply .* && kubectl --context kind-shop patch .*insecure-tls/);
  const once = K.judge(await (await look(t, { top: { ok: false, out: '', err: 'timeout' } })).go()); assert.ok(once.items.some((i) => /couldn't be read this time/.test(i.text) && !i.copy));
});

// ---------- the pods ----------
const HERE = { ok: true, kind: 'kind', context: 'kind-shop' };
const card = (pods, o = {}) => K.judge({ installed: true, at: HERE, pods: P.parsePods(JSON.stringify({ items: pods })), top: null, ...o }, NOW);
test('both forms read the same, and what isn\'t that form is unknown', () => {
  const l = [pod('api-7c9d8f6b5-x', { ...DEP, last: oom(5) }), pod('b', { spec: { initContainers: [{ name: 'm', restartPolicy: 'Always' }] } })];
  assert.deepEqual(P.readPods(l.map(line).join('')), P.parsePods(JSON.stringify({ items: l }))); assert.deepEqual(P.readPods(''), []); assert.equal(P.readPods('nope'), null); assert.equal(P.parsePods('{}'), null); assert.doesNotMatch(JSON.stringify(P.parsePods(JSON.stringify({ items: l }))), /ENVSECRET/);
});
test('out of memory: now, today and long ago are not the same', () => {
  const c = (min, o = {}) => card([pod('api-7c9d8f6b5-x', { ...DEP, restarts: 4, last: oom(min), ...o })]);
  assert.equal(c(5).lv, 'bad'); assert.match(c(5).say, /shop\/api-7c9d8f6b5-x ran out of memory 5 min ago/); assert.equal(c(300).lv, 'ok'); assert.ok(c(300).items.some((i) => /5 h ago/.test(i.text))); assert.doesNotMatch(JSON.stringify(c(60 * 24 * 40)), /out of memory/);
  assert.match(c(60 * 24 * 40, { state: WAIT }).say, /can't stay up/); const none = card([pod('a', { last: { terminated: { reason: 'OOMKilled' } } })]); assert.equal(none.lv, 'ok'); assert.ok(none.items.some((i) => /unknown time/.test(i.text)));
  const start = card([pod('hog', { limit: '32Mi', state: { waiting: { reason: 'RunContainerError', message: 'container init was OOM-killed (memory limit too low?)' } } })]); assert.equal(start.lv, 'bad'); // seen on kind
  assert.equal(card([pod('g', { limit: '1Gi', last: { terminated: { reason: 'StartError', message: 'x', finishedAt: iso(9999) } } })]).lv, 'ok', 'it runs again');
});
test('commands name the cluster, change only what can be changed, and take no odd names', () => {
  const copy = (o, extra) => card([pod(o.name || 'api-7c9d8f6b5-x', { ...DEP, state: WAIT, last: oom(5), ...o })], extra).items[0].copy?.text;
  assert.equal(copy({}), 'kubectl --context kind-shop set resources deployment/api -n shop -c app --limits=memory=512Mi'); assert.equal(copy({ hash: '', owner: ['StatefulSet', 'db'], ns: 'default' }), 'kubectl --context kind-shop set resources statefulset/db -c app --limits=memory=512Mi');
  for (const owner of [['Job', 'migrate'], ['ReplicaSet', 'cache-server1'], ['StatefulSet', 'a;b'], undefined]) assert.match(copy({ hash: '', owner }), /describe pod/);
  assert.equal(copy({ name: 'x;touch y' }), undefined); assert.equal(copy({ ns: '--server=evil' }), undefined); assert.equal(copy({ name: '-x' }), undefined); assert.match(copy({}, { nodes: [{ name: 'n', mem: 400 * MB, ready: true }] }), /describe pod/, 'not more than the cluster has'); assert.match(copy({ limit: undefined }), /describe pod/);
  assert.match(card([pod('db-0', { state: WAIT, restarts: 9 })]).items[0].copy.text, /^kubectl --context kind-shop logs db-0 -n shop -c app --previous$/);
});
test('first steps, helpers and debug containers count too', () => {
  const init = card([pod('b', { phase: 'Pending', cs: [], spec: { initContainers: [{ name: 'migrate', resources: { limits: { memory: '64Mi' } } }] }, status: { initContainerStatuses: [{ name: 'migrate', restartCount: 3, state: WAIT, lastState: oom(1) }] } })]); assert.equal(init.lv, 'bad'); assert.match(init.say, /its first step migrate/); assert.match(init.items[0].copy.text, /describe/); assert.match(init.tiles[0][1], /0 of 1/);
  assert.match(card([pod('b', { limit: '1Gi', status: { ephemeralContainerStatuses: [{ name: 'dbg', state: oom(2) }] } })]).say, /its debug container dbg/);
});
test('waiting for memory, ended for memory, a short node, near a limit', () => {
  const stuck = (min) => card([pod('c', { phase: 'Pending', cs: [], status: { conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/1 nodes are available: 1 Insufficient memory.', lastTransitionTime: iso(min) }] } })]); assert.match(stuck(5).say, /shop\/c waits: the cluster has too little memory/); assert.equal(stuck(0.2).lv, 'ok');
  const gone = (min) => pod('h', { phase: 'Failed', cs: [], status: { reason: 'Evicted', message: 'The node was low on resource: memory. x', conditions: [{ type: 'DisruptionTarget', lastTransitionTime: iso(min) }] } }); assert.match(card([gone(5), gone(9)]).say, /2 pods were ended because/); assert.equal(card([gone(300)]).lv, 'ok');
  assert.match(card([], { nodes: [{ name: 'n1', mem: GB, tight: true, ready: true }] }).say, /short of memory \(n1\)/);
  const two = pod('w', { spec: { containers: [{ name: 'app', resources: { limits: { memory: '100Mi' } } }, { name: 'side', resources: { limits: { memory: '1Gi' } } }] } }); assert.match(card([two], { top: P.parseTop('shop w app 1m 95Mi\nshop w side 1m 5Mi') }).say, /uses 95 MB of its 100 MB limit/); assert.equal(card([pod('a', { limit: '256Mi', last: oom(300) })], { top: P.parseTop('shop a app 1m 250Mi') }).lv, 'warn', 'killed today and close to it again');
});
test('counts say what they count; a pod\'s memory isn\'t added to Docker\'s', () => {
  const c = card([pod('a', { limit: '1Gi' }), pod('b'), pod('done', { phase: 'Succeeded', state: { terminated: { reason: 'Completed' } } }), pod('dns', { ns: 'kube-system' })], { top: P.parseTop('shop a app 1m 100Mi\nkube-system dns app 1m 20Mi') });
  assert.equal(c.say, '2 pods running in "kind-shop". No trouble was seen.'); assert.equal(c.use, 120 * MB); assert.deepEqual(c.tiles[1], ['All pods use', '120 MB', "without 1 pod that couldn't be read"]); assert.deepEqual(c.tiles[2].slice(0, 2), ['Without a limit', '1 of 2']);
  assert.equal(card([pod('a')], { top: P.parseTop('shop a app 1m 100Mi') }).tiles[1][2], 'part of what Docker holds'); assert.equal(card([pod('a')], { top: P.parseTop('') }).use, null); assert.ok(!c.items.some((i) => i.fix), 'nothing is ever changed');
  assert.equal(P.parsePods(JSON.stringify({ items: [pod('a', { spec: { resources: { limits: { memory: '1Gi' } } } })] }))[0].limit, GB);
});

// ---------- Smart settings ----------
test('Smart settings: the contract, for every size and tool', () => {
  const HARM = /\b(prune|rm|down|stop|kill|restart|delete|remove|reset|drop)\b/i, hosts = ['kubernetes.io', 'kind.sigs.k8s.io', 'minikube.sigs.k8s.io', 'k3d.io', 'docs.k3s.io'];
  for (const gb of [8, 16, 32, 64]) for (const linux of [false, true]) for (const kind of ['', 'kind', 'k3d', 'minikube', 'orbstack']) for (const x of [{}, { room: 7.6 * GB, nodes: 3, running: 4, bare: 2, open: true, context: 'kind-x' }, { room: NaN, nodes: 'x', running: -1, bare: 9, open: 'no', context: 'a;b' }]) {
    const tips = kube({ total: gb * GB, gb, cpus: 8, linux, kind, ...x }); assert.equal(tips[0].angle, 'memory'); assert.deepEqual([...new Set(tips.map((t) => t.angle))].sort(), ['data', 'memory', 'safety', 'speed']);
    for (const t of tips) { assert.ok(t.text.length <= 70 && t.sub.length > 20 && t.sub.length <= 220, `${t.sub.length} ${t.text}`); assert.ok(hosts.includes(new URL(t.from).hostname)); if ('ok' in t) assert.ok(t.now); if (!Object.keys(x).length || Number.isNaN(x.room)) assert.ok(!('now' in t), t.now); assert.doesNotMatch(t.copy?.text || '', HARM); assert.doesNotMatch(JSON.stringify(t), /undefined|NaN|null|—|a;b/); }
  }
  const kind = (o) => kube({ total: 16 * GB, gb: 16, kind: 'kind', running: 3, ...o }), by = (l, re) => l.find((t) => re.test(t.text)); assert.equal(by(kind({ room: 4 * GB }), /give Docker/).ok, false); assert.equal(by(kind({ room: 6 * GB }), /give Docker/).ok, true); assert.equal(by(kind({ open: false }), /port/).ok, true); assert.equal(by(kind({ nodes: 3 }), /One node/).ok, false);
});
test('the server puts it together; without kubectl there is no question', async (t) => {
  const f = await look(t), S = loadServer('kube'), H = S._dbHooks, was = { ...H }; t.after(() => Object.assign(H, was)); Object.assign(H, { ports: async () => ({}), holders: () => [{ pid: 9, host: '127.0.0.1' }] });
  const c = await S.kubeCard([DOCKER]); assert.equal(c.on, true); assert.equal(c.known, undefined); assert.ok(c.guide.tips.some((x) => x.now === 'Only this computer can reach it')); assert.ok(f.calls.length);
  const n = f.calls.length; L.hooks.find = () => null; const none = await S.kubeCard([]); assert.equal(none.found, false); assert.equal(f.calls.length, n);
});
