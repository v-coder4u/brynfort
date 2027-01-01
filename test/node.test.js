// JavaScript & Node (lib/stacks/node.js, lib/node/): made-up processes and folders, no real program is started or asked.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const I = require('../lib/stacks/index.js'), { loadServer, tempDir } = require('./helpers.js'), MB = 2 ** 20, GB = 2 ** 30;
const P = (pid, command, mb = 100, x = {}) => ({ pid, ppid: 50, command, rss: mb * MB, mine: true, group: '', cpu: 0, ...x });
const srv = (x) => ({ id: 'a', name: 'shop (Next.js)', kind: 'node', fw: 'Next.js', running: true, managed: true, rss: 500 * MB, pids: [], port: 3000, ...x });
const all = (c) => JSON.stringify([c.say, c.tiles, c.items, c.foot]);
const TS = (n) => `/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin) --max-old-space-size=3072 /Applications/Visual Studio Code.app/Contents/Resources/app/extensions/node_modules/typescript/lib/tsserver.js --useInferredProjectPerProjectRoot --cancellationPipeName ${n}`;

test('a name says nothing about the language: Java, Python and Rust servers are not JavaScript', () => {
  const c = I.nodeCard([srv({ id: 'j', name: 'nest-egg (Spring Boot)', kind: 'java', fw: 'Spring Boot', pids: [1] }), srv({ id: 'p', name: 'next-invoice (FastAPI)', kind: 'other', fw: 'FastAPI', pids: [2] }), srv({ id: 'r', name: 'node-exporter (Rust)', kind: 'other', fw: 'Rust', pids: [3] })],
    [P(1, 'java -jar a.jar'), P(2, 'python3 -m uvicorn app:app'), P(3, '/w/node-exporter/target/debug/node-exporter')], false);
  assert.deepEqual([c.on, c.use, c.found], [false, 0, false]);
});
test('Bun and Deno servers are JavaScript, whatever they are called', () => {
  const c = I.nodeCard([srv({ id: 'b', name: 'shop (Bun)', kind: 'other', fw: 'Bun', pids: [1] }), srv({ id: 'd', name: 'blog (Deno)', kind: 'other', fw: 'Deno', pids: [2] })], [P(1, '/opt/homebrew/bin/bun run dev', 200), P(2, 'deno run -A main.ts', 100)], true);
  assert.equal(c.use, 300 * MB); assert.match(c.say, /^2 JavaScript servers running/);
});
test('one process is counted once, also when two saved servers share it', () => {
  const c = I.nodeCard([srv({ id: 'a', pids: [1, 2], rss: 700 * MB }), srv({ id: 'b', name: 'admin', pids: [2], rss: 300 * MB })], [P(1, 'node turbo', 400), P(2, 'next-server (v16.1.0)', 300)], true);
  assert.equal(c.use, 700 * MB); assert.match(c.say, /700 MB in all/);
});
test('test workers and build tools are seen without a dev server, each kind by its own line', () => {
  const nm = '/w/shop/node_modules', c = I.nodeCard([], [P(1, 'node (vitest 1)', 600), P(2, 'node (vitest 2)', 600), P(3, `node ${nm}/jest-worker/build/workers/processChild.js`, 300), P(4, `/usr/local/bin/node ${nm}/playwright/lib/worker/workerProcessEntry.js`, 200), P(5, `${nm}/@esbuild/darwin-arm64/bin/esbuild --service=0.25.0 --ping`, 50), P(6, `/Users/you/My Code/node_modules/turbo-darwin-arm64/bin/turbo run build`, 40), P(7, `node ${nm}/.bin/tsc --watch`, 210)], true);
  assert.equal(c.on, true); assert.equal(c.use, 2000 * MB); assert.match(all(c), /Vitest: 1\.2 GB/); assert.match(all(c), /Jest: 300 MB/); assert.match(all(c), /Playwright tests: 200 MB/); assert.match(all(c), /esbuild/); assert.match(all(c), /Turborepo/);
});
test('only real language servers count, and VS Code\'s two servers are one window', () => {
  const c = I.nodeCard([], [P(1, TS(1), 900, { ppid: 40 }), P(2, TS(2), 300, { ppid: 40 }), P(3, TS(3), 500, { ppid: 41 }), P(4, 'vim /w/typescript/lib/tsserver.js', 999), P(5, 'grep -r tsserver .', 999)], true);
  assert.equal(c.use, 1700 * MB); assert.match(all(c), /3 processes, for 2 editor windows/); assert.doesNotMatch(all(c), /One per editor window/); assert.match(all(c), /js\/ts\.tsserver\.maxMemory/);
});
test('a heap limit is never called the limit of the whole server', () => {
  const kept = I.nodeCard([srv({ pids: [1], capMb: 2048 })], [P(1, 'next-server (v16.1.0)', 1500)], true); assert.doesNotMatch(all(kept), /\(limit 2048 MB\)/); assert.match(all(kept), /heap limit of 2 GB for each Node process/); assert.match(all(kept), /not a limit on all its memory/);
  const own = I.nodeCard([srv({ pids: [1], capMb: 2048, managed: false })], [P(1, 'node server.js')], true); assert.match(all(own), /started outside Brynfort/); assert.doesNotMatch(all(own), /with a heap limit/);
  const found = I.nodeCard([srv({ detected: true, managed: false, capMb: null, pids: [1] })], [P(1, 'node --max-old-space-size=4096 server.js')], true); assert.doesNotMatch(all(found), /No memory limit/); assert.match(all(found), /heap limit of 4 GB/);
  assert.doesNotMatch(all(I.nodeCard([srv({ detected: true, managed: false, capMb: null, pids: [1] })], [P(1, 'node server.js')], true)), /No memory limit/);
});
test('more than four servers: the biggest first, and the others are not kept back in silence', () => {
  const c = I.nodeCard([1, 2, 3, 4, 5, 6].map((n) => srv({ id: `s${n}`, name: `app${n}`, pids: [n], rss: n * 100 * MB })), [1, 2, 3, 4, 5, 6].map((n) => P(n, 'node x.js', n * 100)), true);
  assert.match(c.items[0].text, /^app6/); assert.match(all(c), /2 more/);
});
test('unknown is not zero: a port nobody can place, and a list that could not be read', () => {
  const c = I.nodeCard([srv({ unsure: true, managed: false, rss: 0, pids: [] })], [P(9, 'zsh')], true); assert.deepEqual([c.on, c.use], [null, null]); assert.doesNotMatch(all(c), /0 MB/); assert.match(all(c), /can't tell/);
  const d = I.nodeCard([], null, true); assert.deepEqual([d.on, d.use], [null, null]); assert.match(d.say, /couldn't/i);
});

// ---- debug ports, leftovers, versions, crashes, settings ----
const K = require('../lib/node/kinds.js'), V = require('../lib/node/versions.js'), C = require('../lib/node/crash.js'), G = require('../lib/guide/index.js');
test('a debug port is only called open when a JavaScript program of yours listens there for others', () => {
  const at = (cmd, port, host, pid = 1) => K.openDebug([P(1, cmd)], { [port]: [{ pid, host }] }).map((x) => x.port);
  assert.deepEqual(at('node --inspect=0.0.0.0:9230 a.js', 9230, '*'), [9230]); assert.deepEqual(at('next-server (v16)', 9229, '0.0.0.0'), [9229]); assert.deepEqual(at('node --inspect a.js', 9229, '192.168.1.4'), [9229]); assert.deepEqual(at('bun --inspect=0.0.0.0:6499 a.ts', 6499, '::'), [6499]);
  for (const h of ['127.0.0.1', '::1', '[::1]', 'localhost']) assert.deepEqual(at('node --inspect a.js', 9229, h), [], h);
  assert.deepEqual(at('node a.js', 3000, '*'), []); assert.deepEqual(at('python3 a.py', 9229, '*'), []); assert.deepEqual(at('node a.js', 9229, '*', 7), []);
  const c = I.nodeCard([srv({ pids: [1] })], [P(1, 'node --inspect=0.0.0.0:9229 a.js')], true, { held: { 9229: [{ pid: 1, host: '*' }] } }); assert.equal(c.lv, 'warn'); assert.match(c.say, /shop \(Next\.js\) lets other devices reach its debug port 9229/);
});
test('what is left running can be stopped, by its own number; background services and attached ones are not offered', () => {
  const c = I.nodeCard([], [P(1, 'node (vitest 1)', 300, { ppid: 1 }), P(2, 'node (vitest 2)', 300), P(3, '/w/node_modules/turbo-darwin-arm64/bin/turbo --skip-infer daemon', 90, { ppid: 1 }), P(4, 'node /w/server.js', 90, { ppid: 1 })], true);
  assert.deepEqual(c.items.filter((i) => i.fix).map((i) => i.fix.id), ['kill:1']); assert.match(c.items.find((i) => i.fix).fix.confirm, /on purpose/);
});
test('agents, MCP servers, other accounts and Brynfort itself are not counted', () => assert.equal(I.nodeCard([], [P(1, 'node mcp.js', 9, { group: 'MCP servers' }), P(2, 'node x', 9, { mine: false }), P(3, 'node server.js', 9)], true, { self: 3 }).on, false));
test('a folder\'s name is no tool, and a long command line is judged at once', () => {
  for (const c of ['node /w/jest/server.js', 'node /w/vite-notes/app.js', 'node app.js --test']) assert.equal(K.kindOf(P(1, c)).use, 'other', c); assert.equal(K.kindOf(P(1, 'node --test')).use, 'test');
  const t = process.cpuUsage(); K.kindOf(P(1, `node ${'--a-b-c-d '.repeat(3000)}x`)); assert.ok(process.cpuUsage(t).user < 1e6);
});
test('version ranges: plain ones are understood, the others are unknown', () => {
  for (const [r, v, want] of [['20', '20.11.0', true], ['20', '24.1.0', false], ['v20.11', '20.11.3', true], ['>=20.9', '20.8.1', false], ['>= 20.9.0', '24.0.0', true], ['^20.1 || >=22', '21.0.0', false], ['^20.1 || >=22', '22.0.0', true], ['18.x', '18.2.0', true], ['>=18 <21', '22.1.0', false], ['18 - 22', '22.9.0', true], ['18 - 22', '23.0.0', false], ['~20.3', '20.4.0', false], ['*', '9.0.0', true], ['>22', '22.5.0', false], ['<=22', '22.5.0', true],
    ['latest', '20.1.0', null], ['>=20 <banana', '22.0.0', null], ['', '20.1.0', null], ['20', '20', null]]) assert.equal(V.fits(r, v), want, `${r} / ${v}`);
});
test('what a project asks for: its own files, up to the top of its repository', () => {
  const home = tempDir('nodever'), repo = path.join(home, 'shop'), web = path.join(repo, 'apps/web'), put = (d, f, t) => fs.writeFileSync(path.join(d, f), t); fs.mkdirSync(web, { recursive: true }); fs.mkdirSync(path.join(repo, '.git'));
  put(home, '.nvmrc', '12'); assert.equal(V.wanted(web, home), null, 'not from outside the repository'); put(web, 'package.json', '{"engines":{"node":">=20.9"}}'); assert.deepEqual(V.wanted(web, home), { range: '>=20.9', file: 'package.json' });
  put(repo, '.nvmrc', 'lts/iron\n'); assert.deepEqual(V.wanted(web, home), { range: '20', file: '.nvmrc' }); put(repo, '.nvmrc', 'lts/*'); assert.equal(V.wanted(web, home).file, 'package.json'); put(web, 'package.json', '{broken'); assert.equal(V.wanted(web, home), null);
});
test('which Node runs: from its folder, or from its header when that is older than the process', () => {
  for (const [f, v] of [['/Users/you/.nvm/versions/node/v20.11.0/bin/node', '20.11.0'], ['/opt/homebrew/Cellar/node@22/22.12.0_1/bin/node', '22.12.0'], ['/Users/you/.local/share/fnm/node-versions/v18.20.4/installation/bin/node', '18.20.4'], ['/usr/local/bin/other', null]]) assert.equal(V.running(f, 0), v, f);
  const d = tempDir('nodehdr'); for (const x of ['bin', 'include/node']) fs.mkdirSync(path.join(d, x), { recursive: true }); fs.writeFileSync(path.join(d, 'bin/node'), ''); fs.writeFileSync(path.join(d, 'include/node/node_version.h'), '#define NODE_MAJOR_VERSION 24\n#define NODE_MINOR_VERSION 12\n#define NODE_PATCH_VERSION 0\n');
  assert.equal(V.running(path.join(d, 'bin/node'), Date.now() + 5000), '24.12.0'); assert.equal(V.running(path.join(d, 'bin/node'), Date.now() - 60e3), null, 'updated since it started'); assert.equal(V.running(path.join(d, 'bin/node'), undefined), null);
  assert.deepEqual([...V.exesOf('p12\nftxt\nn/a/bin/node\nn/usr/lib/dyld\np13\nn/bin/zsh\n')], [[12, '/a/bin/node']]);
});
test('versions are only spoken of when they are known, and only an end that has passed', () => {
  const say = (runs, wants) => V.judge([{ name: 'shop', runs, wants }]).map((i) => i.text); assert.deepEqual(say(null, { range: '20', file: '.nvmrc' }), []); assert.deepEqual(say('24.1.0', { range: '>=20', file: 'package.json' }), []);
  assert.match(say('24.1.0', { range: '22', file: '.nvmrc' })[0], /asks for Node 22, but runs on 24\.1\.0/); assert.match(say('20.1.0', null)[0], /gets no more updates/); for (const m of [22, 24, 26, 27, 40]) assert.deepEqual(say(`${m}.1.0`, null), []);
  for (const d of Object.values(V.ENDED)) assert.ok(Date.parse(d) < Date.parse('2026-12-31'), d);
});
test('a crash is put down to the heap only when the log says so', () => {
  const s = { kind: 'node', capMb: 2048, rss: 3 * GB, managed: true }, o = { tight: false, freePct: 40, size: () => '3 GB' }; assert.deepEqual(C.why(s, o), { likely: false, reason: 'see its log' });
  assert.match(C.why(s, { ...o, text: 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n----- Native stack trace -----' }).reason, /JavaScript heap was full/); assert.equal(C.why({ ...s, managed: false }, { ...o, text: 'JavaScript heap out of memory' }).likely, false, 'an old log');
  assert.match(C.why({ ...s, kind: 'other' }, o).reason, /over its 2048 MB limit \(3 GB\)/); assert.match(C.why(s, { ...o, tight: true, freePct: 4 }).reason, /memory was tight/);
});
test('the Servers page doesn\'t call a Node server over its limit when only the sum is', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), a = page.indexOf('function serverSay('), f = new Function('MB', 'upFor', `${page.slice(a, page.indexOf('\nfunction drawServers(', a))}; return [serverSay, serverShort];`)(MB, (e) => e), s = { kind: 'node', running: true, exists: true, capMb: 1024, rss: 1500 * MB, trend: { kind: 'flat' } };
  assert.match(f[0](s)[0], /each one/); assert.equal(f[0](s)[1], 'ok'); assert.equal(f[1](s), 'Steady'); assert.equal(f[0]({ ...s, kind: 'java' })[1], 'warn');
});
test('smart settings: a page for each, values only when read', () => {
  for (const g of [8, 16, 32, 64]) for (const cpus of [1, 2, 8, undefined]) { const v = G.guide('node', { total: g * GB, cpus }); assert.equal(v.tips.length, 6); assert.doesNotMatch(JSON.stringify(v), /undefined|NaN|null|—/); for (const t of v.tips) { assert.match(t.from, /^https:\/\//); assert.equal(t.now, undefined); assert.equal(t.ok, undefined); } }
  const v = G.guide('node', { total: 8 * GB, cpus: 8, limits: [{ name: 'shop', mb: 1024 }], tsMb: [3072, 3072], open: ['shop'], debugOpen: [] }), by = (re) => v.tips.find((t) => re.test(t.text));
  assert.deepEqual([by(/heap/).ok, by(/dev servers/).ok, by(/debug/).ok, by(/VS Code/).ok], [true, false, true, undefined]); assert.match(by(/VS Code/).now, /3 GB/); assert.match(by(/test workers/).copy.text, /--maxWorkers=2/);
});
test('open servers: unknown until every one is found on its port', () => {
  const N = require('../lib/stacks/node.js'), l = [srv({ pids: [1] })], ps = [P(1, 'node x')], f = (held) => N.guideFacts(l, ps, { held }).open;
  assert.equal(f({}), null); assert.equal(f(undefined), null); assert.deepEqual(f({ 3000: [{ pid: 1, host: '127.0.0.1' }] }), []); assert.deepEqual(f({ 3000: [{ pid: 1, host: '*' }] }), ['shop (Next.js)']);
});
test('the server: a leftover is offered, versions are looked up once, and no Node server means no lookup', async () => {
  const S = loadServer('node-stack'); let asked = 0; S._nodeHooks.exes = async (pids) => { asked++; return new Map(pids.map((p) => [p, '/x/v20.11.0/bin/node'])); };
  const c = await S.nodeStack([P(1, 'node (vitest 1)', 300, { ppid: 1 })], true); assert.equal(asked, 0); assert.ok(c.guide.tips.length); assert.equal(c.items.filter((i) => i.fix).length, 1);
});
test('the server: an ended version reaches the card, one lookup for the same processes, and a failed lookup says nothing', async () => {
  const S = require('../server.js'), d = tempDir('nodeproj'); let asked = 0, dir = '/x/v20.11.0/bin/node';
  S._nodeHooks.exes = async (pids) => { asked++; return new Map(dir ? pids.map((p) => [p, dir]) : []); };
  const on = (pid) => [srv({ pids: [pid], project: d, cwd: d })], look = (pid) => S.nodeVersions(on(pid), [P(pid, 'next-server (v16)', 9, { born: [1, 2] })]);
  const l = await look(1); await look(1); assert.equal(asked, 1); assert.ok(l.some((i) => /no more updates/.test(i.text)));
  dir = null; assert.deepEqual(await look(2), []);
});
