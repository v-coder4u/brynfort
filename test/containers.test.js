// Docker: only on this computer, nothing it didn't say shown as 0 or fine, and a button that only acts on what was looked at.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-ct-')); process.env.DEVMON_HOME ||= STATE; process.env.DOCKER_HOST = ''; delete process.env.DOCKER_HOST;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const E = require('../lib/containers/engine.js'), D = require('../lib/containers/doctor.js'), C = require('../lib/stacks/docker.js'), S = require('../server.js');
const GB = 2 ** 30, MB = 2 ** 20, now = Date.parse('2026-12-31T10:00:00Z'), id = (n) => String(n).repeat(64).slice(0, 64), SECRET = 'synthetic-pw-77';
const one = (o = {}) => ({ id: id(1), name: 'shop-api', state: 'running', start: now - 36e5, end: null, code: 0, oom: false, health: null, streak: 0, restarts: 0, policy: 'no', limit: 0, rm: false, privileged: false, image: 'shop-api:dev', ports: [], wants: [], mounts: [], project: '', service: '', needs: '', dir: '', oneoff: false, ...o });
const view = (list, stats, more = {}) => ({ state: 'running', lv: 'ok', say: '', sock: '/x.sock', info: { id: 'ENGINE-1', version: '29.10.2', os: 'Docker Desktop', mem: 8 * GB }, list, stats, df: null, seen: new Map(), ...more });

test('only a socket file is this computer', () => {
  assert.deepEqual(E.place('unix:///var/run/docker.sock\n'), { local: true, sock: '/var/run/docker.sock' });
  assert.deepEqual(E.place(`ssh://me:${SECRET}@build-1.example.com:22`), { local: false, name: 'build-1.example.com' });
  for (const h of ['tcp://127.0.0.1:2375', 'tcp://10.0.0.4:2376', 'npipe:////./pipe/docker', '', '<no value>', 'unix://relative']) assert.equal(E.place(h).local, false, h);
  assert.deepEqual(E.args('/a.sock', 'ps').slice(0, 2), ['--host', 'unix:///a.sock']); assert.equal(E.env().DOCKER_HOST, undefined); assert.equal(E.env().HOME, '/nonexistent');
  assert.match(E.state('remote', { name: 'build-1' }).say, /another computer \(build-1\)/); assert.doesNotMatch(JSON.stringify(E.DO), /volume|system|rm/);
});
test('each state of a container has its own words, and 137 alone is not called memory', () => {
  const s = (o) => D.stateOf(one({ state: 'exited', end: now - 3e5, ...o }), now);
  assert.match(s({ code: 137 })[2], /which one is unknown/); assert.equal(s({ code: 137 })[1], ''); assert.match(s({ code: 137, oom: true })[2], /marked it as out of memory/); assert.equal(s({ oom: true, code: 137 })[1], 'bad');
  assert.equal(s({ code: 0 })[1], ''); assert.equal(s({ code: 1 })[1], 'warn'); assert.equal(s({ code: 1, end: now - 9e6 })[1], '', 'an old one is no problem of today'); assert.equal(s({ code: 143 })[0], 'asked');
  assert.match(D.stateOf(one(), now)[2], /no health check, so whether the app works is unknown/); assert.equal(D.stateOf(one({ health: 'healthy' }), now)[1], 'ok'); assert.equal(D.stateOf(one({ health: 'unhealthy', streak: 4 }), now)[1], 'warn'); assert.match(D.stateOf(one({ state: '' }), now)[2], /unknown/);
});
test('a restart loop is one we saw, not an old counter', () => {
  const seen = new Map(), look = (min, restarts, mem = 100 * MB, limit = 0) => D.remember(seen, [one({ restarts, limit })], new Map([[id(1), { mem, cpu: 1 }]]), now + min * 6e4), t = (min, restarts, o) => D.troubles([one({ restarts, ...o })], seen, null, now + min * 6e4);
  look(0, 40); look(5, 40); assert.deepEqual(t(5, 40), []); look(6, 41); look(7, 43); assert.match(t(7, 43)[0].text, /started 3 times in the last 7 minutes/); assert.equal(t(7, 43, { oom: true })[0].lv, 'bad'); assert.match(t(7, 43, { oom: true })[0].text, /runs out of memory/);
  look(30, 43); assert.deepEqual(t(30, 43), []); D.remember(seen, [], null, now); assert.equal(seen.size, 0);
  look(40, 0, 950 * MB, GB); look(40.5, 0, 950 * MB, GB); assert.deepEqual(t(40.5, 0, { limit: GB }), []); look(41, 0, 950 * MB, GB); assert.match(t(41, 0, { limit: GB })[0].text, /close to its memory limit/); look(41.5, 0, 200 * MB, GB); assert.deepEqual(t(41.5, 0, { limit: GB }), []);
});
test('what couldn\'t be read is unknown: no 0, no "no containers", no advice from it', () => {
  const lost = C.judge(view([one(), one({ id: id(2), name: 'shop-db' })], null), { vmRss: 5 * GB }, now), text = JSON.stringify(lost);
  assert.match(lost.say, /2 containers running\. Their memory couldn't be read/); assert.deepEqual(lost.ro[1], ['unknown', 'containers use']); assert.doesNotMatch(text, /"0 MB"|colima|may use up to/);
  const half = C.judge(view([one(), one({ id: id(2), name: 'shop-db' })], E.readStats(`{"id":"${id(1)}","mem":"-- / --","cpu":"--"}\n{"id":"${id(2)}","mem":"300MiB / 7GiB","cpu":"1.5%"}`)), { vmRss: 5 * GB }, now);
  assert.deepEqual(half.ro[1], ['unknown', 'containers use']); assert.match(JSON.stringify(half), /shop-db: 300 MB/); assert.deepEqual(half.ro.at(-1), ['unknown', 'on disk']);
  for (const k of ['no-answer', 'no-permission', 'bad-reply', 'remote', 'unsure', 'no-cli', 'unsafe']) { const c = C.judge(E.state(k), {}, now); assert.equal(c.unread, true, k); assert.notEqual(c.lv, 'ok', k); assert.equal(c.items.length, 0); }
  const idle = C.judge(view([], new Map()), { vmRss: 5 * GB }, now); assert.match(idle.say, /no containers running/); assert.doesNotMatch(JSON.stringify(idle), /colima stop|--memory/);
});
test('on Linux there is no virtual machine to talk about', () => {
  const v = view([one()], new Map([[id(1), { mem: 200 * MB, cpu: 1 }]])); v.info = { ...v.info, os: 'Ubuntu 24.04.3 LTS', mem: 32 * GB };
  const c = C.judge(v, { linux: true }, now); assert.doesNotMatch(JSON.stringify(c), /VM|virtual machine|Docker Desktop/); assert.match(JSON.stringify(C.judge(v, { vms: 2, vmRss: 9 * GB }, now)), /all virtual machines hold/);
});
test('the words before a stop say what is lost', () => {
  assert.match(D.stopText(one({ rm: true })), /deleted when it stops/); assert.doesNotMatch(D.stopText(one({ rm: true })), /is kept/); assert.match(D.stopText(one()), /data is kept/); assert.match(D.stopText(one({ image: 'docker.io/library/postgres:16' })), /looks like a database/);
  const c = C.judge(view([one(), ...[2, 3, 4].map((n) => one({ id: id(n), name: `old-${n}`, state: 'exited', end: now - 9e7 }))], null), {}, now); assert.ok(!c.items.some((i) => /prune-containers|volume/.test(i.fix?.id || ''))); assert.match(JSON.stringify(c), /3 stopped containers/);
});
test('images: no number from the versions that count used ones as unused', () => {
  const row = '{"Type":"Images","TotalCount":"9","Active":"6","Size":"14.8GB","Reclaimable":"9.1GB (61%)"}'; assert.equal(E.readDf(row, '29.2.1').images.free, null); assert.equal(E.readDf(row, '29.4.0').images.free, 9.1e9); assert.equal(E.readDf(row, '28.5.2').images.free, 9.1e9); assert.equal(E.readDf('', '29.4.0').images, null);
});
test('a forced end is never sent to what runs the containers', () => {
  for (const c of ['/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine', '/Applications/Docker.app/Contents/MacOS/com.docker.backend services', '/usr/bin/dockerd -H fd://', '/opt/homebrew/bin/limactl hostagent', 'qemu-system-aarch64 -m 4096']) assert.equal(E.isMachine(c), true, c);
  for (const c of ['docker compose logs -f', 'node /Users/me/docker/server.js', '/usr/bin/vim dockerd.md']) assert.equal(E.isMachine(c), false, c);
});

// ---------- the server, with a stand-in for the docker program ----------
function fake(t, o = {}) {
  const calls = [], H = S._ctHooks, was = { ...H }, st = { host: 'unix:///run/me.sock', engine: 'ENGINE-1', probe: 'open', list: [{ id: id(1), name: '/shop-db', state: 'running', start: '2026-12-31T09:00:00Z', image: 'postgres:16', ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] } }], ...o };
  Object.assign(H, { find: () => (st.none ? null : { file: '/usr/bin/docker', bad: !!st.bad }), app: () => false, probe: async () => st.probe, run: async (file, a, env) => {
    calls.push({ a, env }); const out = (x) => ({ ok: true, out: x, err: '' }), k = a[0] === '--host' ? a[2] : a[0];
    if (k === 'context') return out(st.host + '\n'); if (st.fail?.includes(k)) return { ok: false, late: !!st.late, out: '', err: 'no' };
    if (k === 'info') return out(JSON.stringify({ id: typeof st.engine === 'function' ? st.engine() : st.engine, version: '29.10.2', os: 'Docker Desktop', mem: 8 * GB, name: 'x' }));
    if (k === 'ps') return out(st.list.map((c) => c.id).join('\n')); if (k === 'inspect') return out(st.list.filter((c) => a.includes(c.id)).map((c) => JSON.stringify(c)).join('\n'));
    return out(k === 'stats' ? st.list.map((c) => `{"id":"${c.id}","mem":"300MiB / 7GiB","cpu":"1%"}`).join('\n') : k === 'builder' ? 'Total: 1.2GB' : '');
  } });
  S._ctReset(); t.after(() => { Object.assign(H, was); S._ctReset(); }); return { st, calls, did: () => calls.filter((c) => /^(stop|builder|image)$/.test(c.a[2])).length };
}
const offer = async (k) => { S.NEXT_FIXES.clear(); await S.dockerCard([]); return S.NEXT_FIXES.get(`docker:${k}`); };

test('an engine on another computer is not contacted at all', async (t) => {
  const f = fake(t, { host: 'ssh://me@build-1' }), v = await S.containers(); assert.equal(v.state, 'remote'); assert.match(v.say, /build-1/); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].a[0], 'context');
  f.st.host = 'unix:///run/me.sock'; f.st.probe = 'no-permission'; S._ctReset(); assert.equal((await S.containers()).state, 'no-permission'); assert.ok(f.calls.every((c) => c.a[0] === 'context'));
});
test('every question names the socket, and nothing around Brynfort goes along', async (t) => {
  process.env.DOCKER_CONTEXT = 'prod'; t.after(() => { delete process.env.DOCKER_CONTEXT; }); const f = fake(t); await S.dockerCard([]);
  const asked = f.calls.filter((c) => c.a[0] !== 'context'); assert.ok(asked.length >= 5); for (const c of asked) { assert.deepEqual(c.a.slice(0, 2), ['--host', 'unix:///run/me.sock']); assert.deepEqual(Object.keys(c.env).sort(), ['DOCKER_CLI_HINTS', 'HOME', 'LC_ALL', 'PATH']); }
  const n = f.calls.length; await S.containers(); await S.containers({}); assert.equal(f.calls.length, n, 'one look serves everything for 30 seconds');
});
test('a failed answer is said', async (t) => {
  const f = fake(t, { fail: ['ps'] }); assert.equal((await S.containers()).state, 'no-answer'); f.st.fail = ['stats']; S._ctReset(); const v = await S.containers(); assert.equal(v.state, 'running'); assert.equal(v.stats, null); f.st.fail = ['info']; S._ctReset(); assert.equal((await S.containers()).state, 'no-answer');
});
test('a stop acts only on the same container, in the same run, on the same engine', async (t) => {
  const f = fake(t); let go = await offer(`stop:${id(1)}`); assert.equal((await go()).msg, 'Stopped shop-db.'); assert.deepEqual(f.calls.findLast((c) => c.a[2] === 'stop').a, ['--host', 'unix:///run/me.sock', 'stop', id(1)]); assert.equal(f.did(), 1);
  const refused = async (change, re) => { S._ctReset(); go = await offer(`stop:${id(1)}`); const keep = { ...f.st, list: structuredClone(f.st.list) }; change(); const r = await go(); Object.assign(f.st, keep); assert.equal(r.ok, false); assert.match(r.msg, re); assert.equal(f.did(), 1); };
  await refused(() => { f.st.list[0].start = '2026-12-31T09:30:00Z'; }, /stopped or started again/); await refused(() => { f.st.list = []; }, /isn't there/); await refused(() => { f.st.engine = 'ENGINE-2'; }, /another engine/);
  await refused(() => { f.st.host = 'ssh://prod'; }, /another computer/); await refused(() => { f.st.host = 'unix:///run/other.sock'; }, /another engine/); await refused(() => { f.st.fail = ['info']; }, /didn't answer/);
  const v = await S.containers(); assert.match((await S.doDocker('stop', v, v.list[0], Date.now() - 11 * 6e4)).msg, /older than 10 minutes/); assert.equal(f.did(), 1);
});
test('Podman names itself anew each time: a stop is still sure, clearing isn\'t', async (t) => {
  let n = 0; const f = fake(t, { engine: () => `ENGINE-${++n}` }); const v = await S.containers(); assert.equal((await S.doDocker('stop', v, v.list[0], Date.now())).ok, true); assert.equal((await S.doDocker('prune-builder', v, null, Date.now())).ok, false); assert.equal(f.did(), 1);
});
test('clearing the build cache says what came back', async (t) => { fake(t); const v = await S.containers(); assert.deepEqual(await S.doDocker('prune-builder', v, null, Date.now()), { ok: true, msg: 'Cleared the unused build cache: 1.2GB freed.' }); });
test('building and starting count as heavy; stopping and looking don\'t', () => {
  for (const c of ['docker build -t x .', 'docker buildx build .', 'docker compose up -d', 'docker compose -f a.yml up', 'docker-compose --profile dev up', 'docker --context x build .', 'docker compose build']) assert.ok(S.HEAVY_DOCKER.test(c), c);
  for (const c of ['docker compose down', 'docker compose -f build.yml ps', 'docker compose stop', 'docker compose logs -f', 'docker ps', 'docker stop build', 'docker logs build']) assert.ok(!S.HEAVY_DOCKER.test(c), c);
  const t0 = Date.now(); S.HEAVY_DOCKER.test('docker' + ' -a b'.repeat(20000)); assert.ok(Date.now() - t0 < 300);
});

test('a small measured client doesn\'t make a Docker build look small', () => {
  const store = S.loadCosts(), cwd = STATE, body = { cwd }, key = (cmd) => S.COSTS.keyOf(cmd).key, add = (cmd, mb) => { for (let i = 0; i < 3; i++) S.COSTS.record(store, { project: S.COSTS_projectOf(body, cmd), key: key(cmd), mb, secs: 60, heavy: true, code: 0 }, Date.now()); };
  add('docker build .', 60); add('docker compose up', 5000); add('npm run build', 60);
  assert.equal(S.costOf(body, 'docker build .'), null, 'then the list decides'); assert.equal(S.costOf(body, 'docker compose up')?.mb, 5000); assert.equal(S.costOf(body, 'npm run build')?.mb, 60);
});
test('Docker\'s virtual machine is not ended by force', async (t) => {
  const H = S._stopHooks, was = { ...H }; t.after(() => Object.assign(H, was)); const vm = { pid: 2 ** 31 - 2, ppid: 1, mine: true, name: 'VM', rss: GB, etime: '05:00', born: [Date.now() - 3e5, Date.now() - 3e5], command: '/System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine' };
  H.list = async () => [vm]; const r = await S.kill(vm.pid, true, Date.now()); assert.equal(r.ok, false); assert.match(r.msg, /Nothing was stopped.*pulling the plug/);
});

// ---------- the real docker program, against a small stand-in for an engine ----------
const DOCKER = ['/opt/homebrew/bin/docker', '/usr/local/bin/docker', '/usr/bin/docker'].find((f) => fs.existsSync(f));
test('the real docker program: the fields arrive, and no password does', { skip: !DOCKER && 'docker isn\'t installed' }, async (t) => {
  const labels = { 'com.docker.compose.project': 'shop', 'com.docker.compose.service': 'db', 'com.docker.compose.depends_on': 'cache:service_healthy:false', 'my.secret': SECRET };
  const full = (n, more = {}, state = {}) => ({ Id: id(n), Name: `/shop-${n}`, RestartCount: 2, Path: 'sh', Args: ['-c', SECRET], State: { Status: 'running', Running: true, StartedAt: '2026-12-31T09:00:00Z', FinishedAt: '0001-01-01T00:00:00Z', ExitCode: 0, OOMKilled: false, Error: SECRET, ...state },
    Config: { Image: 'postgres:16', Env: [`POSTGRES_PASSWORD=${SECRET}`], Cmd: [SECRET], Labels: labels }, HostConfig: { Memory: 512 * MB, AutoRemove: true, Privileged: false, RestartPolicy: { Name: 'always' }, PortBindings: { '5432/tcp': [{ HostIp: '', HostPort: '5432' }] } }, NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '0.0.0.0', HostPort: '5432' }] } },
    Mounts: [{ Type: 'volume', Name: 'shop_db', Source: '/var/lib/docker/volumes/shop_db/_data', Destination: '/data', RW: true }, { Type: 'bind', Source: '/tmp/x', Destination: '/x' }], ...more });
  const box = { [id(1)]: full(1, {}, { Health: { Status: 'unhealthy', FailingStreak: 3, Log: [{ Output: SECRET }] } }), [id(2)]: full(2, { Config: { Image: 'busybox' }, Mounts: [], HostConfig: {}, NetworkSettings: {} }, { Status: 'exited', ExitCode: 137 }) };
  const srv = http.createServer((q, r) => { const p = q.url.replace(/^\/v[\d.]+/, '').split('?')[0], m = p.match(/^\/containers\/(\w+)\/json$/), put = (c, b) => { r.writeHead(c, { 'Content-Type': 'application/json', 'Api-Version': '1.47', 'Ostype': 'linux' }); r.end(q.method === 'HEAD' ? '' : JSON.stringify(b)); };
    if (p === '/_ping') return put(200, 'OK'); if (p === '/info') return put(200, { ID: 'ABCD:EFGH:1234', ServerVersion: '27.3.1', OperatingSystem: 'Docker Desktop', MemTotal: 8 * GB, Name: 'x', HttpProxy: `http://u:${SECRET}@p` });
    if (p === '/containers/json') return put(200, Object.values(box).map((c) => ({ Id: c.Id, Names: [c.Name], Image: 'x', Command: 'x', Created: 1, State: 'running', Status: 'Up', Ports: [], Labels: {} }))); if (m) return box[m[1]] ? put(200, box[m[1]]) : put(404, { message: 'No such container' }); return put(404, { message: 'no' }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const ask = (a) => new Promise((res) => execFile(DOCKER, ['--host', `tcp://127.0.0.1:${srv.address().port}`, ...a], { env: E.env(), timeout: 10000 }, (e, out, err) => res({ ok: !e, out, err })));
  const info = await ask(E.INFO); assert.equal(E.readInfo(info.out)?.id, 'ABCD:EFGH:1234', info.err); const ids = (await ask(E.LIST)).out.trim().split('\n'); assert.deepEqual(ids, [id(1), id(2)]);
  const got = await ask(E.inspect([...ids, id(9)])), l = E.readList(got.out); assert.equal(got.ok, false, 'one is gone'); assert.equal(l.length, 2, got.err + got.out); assert.doesNotMatch(info.out + got.out, new RegExp(SECRET));
  assert.deepEqual([l[0].name, l[0].health, l[0].streak, l[0].limit, l[0].rm, l[0].restarts, l[0].policy, l[0].project, l[0].service, l[0].needs, l[0].ports, l[0].mounts[0].name], ['shop-1', 'unhealthy', 3, 512 * MB, true, 2, 'always', 'shop', 'db', 'cache:service_healthy:false', [{ port: 5432, inside: 5432, host: '0.0.0.0' }], 'shop_db']);
  assert.deepEqual([l[1].state, l[1].code, l[1].health, l[1].project, l[1].ports, l[1].end], ['exited', 137, null, '', [], null]);
});
