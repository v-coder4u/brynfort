// Go, Rust and C++ (lib/stacks/gorust.js, lib/gorust/, lib/guide/gorust.js): made-up process lists in, true statements out.
// The command lines follow the tools' own sources; no compiler, editor or language server is started here.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const G = require('../lib/stacks/gorust.js'), A = require('../lib/cache-advice.js'), { INFO } = require('../lib/cache-info.js'), C = require('../lib/costs.js');
const { loadServer } = require('./helpers.js'), S = loadServer('gorust');
const MB = 2 ** 20, GB = 2 ** 30, P = (pid, ppid, command, rss, x = {}) => ({ pid, ppid, command, rss, cpu: 0, etime: '01:00:00', mine: true, group: '', ...x });
const RA = '/u/.vscode/extensions/rust-lang.rust-analyzer-0.3.1/server/rust-analyzer', CARGO = '/u/.rustup/toolchains/stable-aarch64-apple-darwin/bin/cargo', RUSTC = CARGO.replace(/cargo$/, 'rustc'), TOOL = '/opt/homebrew/Cellar/go/1.26.0/libexec/pkg/tool/darwin_arm64';
const J = (procs, x = {}) => G.judge({ procs, caches: [], installed: true, measured: true, ...x }), texts = (c) => c.items.map((i) => `${i.text} | ${i.sub || ''}`).join('\n');

test('a language server\'s own helpers are not more windows', () => {
  const c = J([P(1, 9, RA, GB), P(2, 1, '/u/.rustup/toolchains/stable/libexec/rust-analyzer-proc-macro-srv', 200 * MB), P(3, 1, `${RA} proc-macro`, 100 * MB), P(4, 9, '/u/go/bin/gopls -mode=stdio', 300 * MB), P(5, 4, '/u/go/bin/gopls ** telemetry **', 20 * MB)]), t = texts(c);
  assert.match(t, /^rust-analyzer: 1\.3 GB/m); assert.match(t, /^gopls: 320 MB/m); assert.doesNotMatch(t, /copies/); assert.equal(c.use, GB + 620 * MB);
});
test('a file or folder with that name is not a language server', () => {
  const c = J([P(1, 9, 'vim /u/code/gopls', 50 * MB), P(2, 9, 'grep -r x /u/src/rust-analyzer ', 50 * MB), P(3, 9, '/usr/bin/tail -f src/gopls', MB)]); assert.equal(c.on, false); assert.equal(c.use, 0);
  assert.match(texts(J([P(1, 9, '/u/Library/Application Support/Zed/languages/rust-analyzer/rust-analyzer-2026-12-01', GB)])), /^rust-analyzer: 1 GB/m); // the way Zed names its own
});
test('editors that share one gopls are not told to close windows', () => {
  const c = J([P(1, 1, '/u/go/bin/gopls serve -listen unix;/tmp/x -listen.timeout 1m', 900 * MB), P(2, 8, 'gopls -remote=auto', 20 * MB), P(3, 9, 'gopls -remote=auto', 20 * MB)]);
  assert.match(texts(c), /^gopls: 940 MB \| .*share/m); assert.doesNotMatch(texts(c), /copies|Close/);
});
test('stopping a language server is called that, and says what comes after', () => {
  const c = J([P(1, 9, RA, 2 * GB)], { dirs: { 1: '/u/code/ledger' } }), i = c.items.find((x) => x.fix);
  assert.equal(i.text, 'rust-analyzer in ledger: 2 GB'); assert.equal(i.fix.id, 'kill:1'); assert.equal(i.fix.label, 'Stop'); assert.match(i.fix.confirm, /only a few times/); assert.doesNotMatch(texts(c) + i.fix.confirm, /often gives memory back/);
});
test('the compiler and linker that go and cargo start are part of the build, once', () => {
  let c = J([P(1, 9, 'go build ./...', 60 * MB), P(2, 1, `${TOOL}/compile -o x`, 400 * MB), P(3, 1, `${TOOL}/link -o app`, 900 * MB), P(4, 1, 'go ** telemetry **', 10 * MB)]);
  assert.match(texts(c), /^Go build running: 1\.3 GB/m); assert.equal(c.use, 1370 * MB);
  c = J([P(1, 9, `${CARGO} build`, 50 * MB), P(2, 1, `${RUSTC} --crate-name api`, 900 * MB), P(3, 2, 'cc -m64 x.o', 5 * MB), P(4, 3, '/usr/bin/ld -o api', 1.5 * GB), P(5, 1, '/u/code/api/target/debug/build/ring-1a2b/build-script-build', 30 * MB)]);
  assert.match(texts(c), /^Rust build running: 2\.5 GB/m); assert.equal(c.use, 985 * MB + 1.5 * GB);
});
test('other programs called link or go are no build, and neither is a small question to cargo', () => {
  for (const cmd of ['/usr/bin/link a b', 'link x', 'go env GOPATH', 'cargo tree', 'vim /x/go build', 'node build/rustc.js']) assert.equal(J([P(1, 9, cmd, 900 * MB)]).on, false, cmd);
});
test('a program that go run started is your program, not a build', () => {
  const c = J([P(1, 9, 'go run ./cmd/api', 40 * MB), P(2, 1, '/u/Library/Caches/go-build/ab/go-build123/b001/exe/api -port 8080', 700 * MB), P(3, 9, 'target/debug/shop-server', 200 * MB), P(4, 9, '/u/go/bin/air', 20 * MB), P(5, 4, '/u/code/web/tmp/main', 90 * MB)]), t = texts(c);
  assert.doesNotMatch(t, /build running/); assert.match(t, /^3 programs run from a build folder.*\| api 700 MB, shop-server 200 MB, main 90 MB \(air\)/m); assert.equal(c.on, true); assert.equal(c.use, 1050 * MB);
});
test('rust-analyzer\'s own check is named, and that it can hold up yours', () => {
  const ra = [P(1, 9, RA, GB), P(2, 1, `${CARGO} check --workspace --message-format=json`, 40 * MB), P(3, 2, `${RUSTC} --crate-name a`, 800 * MB)], c = J(ra), t = texts(c);
  assert.match(t, /^rust-analyzer is checking your code: 840 MB/m); assert.match(t, /^rust-analyzer: 1 GB/m); assert.doesNotMatch(t, /Rust build running/); assert.equal(c.use, GB + 840 * MB);
  assert.match(texts(J([...ra, P(4, 9, `${CARGO} build`, 40 * MB)])), /Yours may be waiting for it/);
});
test('C and C++: clangd and a ninja or make build; Xcode\'s own compilers are not claimed', () => {
  const t = texts(J([P(1, 9, '/usr/bin/clangd --background-index', 1.2 * GB), P(2, 9, 'ninja -C out', 20 * MB), P(3, 2, '/usr/bin/clang++ -c a.cc', 600 * MB), P(4, 2, '/usr/bin/clang++ -c b.cc', 500 * MB)]));
  assert.match(t, /^clangd: 1\.2 GB/m); assert.match(t, /^C or C\+\+ build running: 1\.1 GB/m);
  assert.equal(J([P(1, 9, '/Applications/Xcode.app/Contents/MacOS/Xcode', GB), P(2, 1, '/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clang -c a.m', 800 * MB)]).on, false);
  assert.equal(J([P(1, 9, 'make dev', 5 * MB), P(2, 1, 'node server.js', GB)]).on, false);
});
test('unknown is said as unknown: processes not read, folders not measured', () => {
  const c = J(null, { measured: false }); assert.equal(c.on, null); assert.equal(c.use, null); assert.match(c.say, /couldn't/i); assert.ok(c.ro.length && c.ro.every(([v]) => v === 'unknown'));
});
test('Go\'s module cache: only when it is big, and what it costs', () => {
  for (const x of [{ mods: 200 * MB, go: true }, { mods: null, go: true }, { mods: 6 * GB, go: false }]) assert.doesNotMatch(texts(J([], { ...x, gopath: true })), /module/);
  const i = J([], { mods: 6 * GB, go: true }).items.find((x) => /module/.test(x.text)); assert.ok(i); assert.equal(i.copy.text, 'go clean -modcache'); assert.match(i.sub, /internet/); assert.match(i.sub, /private/);
});
test('target/ can hold a program someone still uses: never "nothing is lost"', () => {
  const v = A.advise({ kind: 'Rust build output', size: 9 * GB, cost: 'rebuild' }, { procs: [{ command: 'x' }], lowDisk: true });
  assert.equal(v.verdict, 'maybe'); assert.match(v.why, /target\/release/); assert.match(INFO['Rust build output'].after, /target\/release/);
  assert.match(texts(J([], { caches: [{ kind: 'Rust build output', project: 'a', size: 9 * GB }] })), /target\/release/);
});
test('a Delve debugger that other devices can reach is a warning; one on this computer isn\'t', () => {
  const at = (line, opens = {}) => J([P(5, 9, `/u/go/bin/dlv ${line}`, 30 * MB)], { opens }), c = at('debug --headless --listen=:2345', { 5: ['2345'] });
  assert.equal(c.lv, 'warn'); assert.match(texts(c), /port 2345 .*other devices/); assert.match(c.items.find((i) => i.copy).copy.text, /127\.0\.0\.1:2345/);
  for (const l of ['--listen=:2345', '-l 0.0.0.0:2345', '--listen [::]:2345']) assert.equal(at(`dap ${l}`).lv, 'warn', l); // where it listens can't be read: its own line
  for (const l of ['dap --listen=127.0.0.1:2345', 'debug', 'connect 10.0.0.5:2345', 'dap --listen=localhost:99']) assert.equal(at(l).lv, 'ok', l);
  assert.equal(at('dap --listen=:2345', { 5: [] }).lv, 'ok', 'what was really seen counts');
});
test('a build with --release is remembered apart, and test names and packages are not', () => {
  const k = (c) => C.keyOf(c).key, want = { 'cargo build --release': 'cargo build --release', 'cargo +nightly build -r': 'cargo build --release', 'cargo b': 'cargo build', 'cargo build -j 2 -p shop': 'cargo build', 'cargo test cart -- --release': 'cargo test', 'go test -run TestCart ./...': 'go test', 'go build -o app ./cmd/api': 'go build', 'go mod tidy': 'go mod tidy' };
  for (const [c, w] of Object.entries(want)) assert.equal(k(c), w, c);
  for (const c of ['cargo +nightly build -r', 'cargo t', 'go run ./x', 'cargo', 'go']) assert.equal(k(k(c)), k(c), c); // names in the file are checked by naming them again
});
test('the guard knows these builds by the program that runs, not by words in a text', () => {
  const what = (c) => S.heavyOf(c)?.[1];
  for (const c of ['cargo build', 'cargo +nightly build', 'cd api && cargo b -r', 'RUSTFLAGS=-g cargo nextest run', 'cargo bench', 'cargo install --path .', '/u/.cargo/bin/cargo test', 'bash -c "cargo build"']) assert.equal(what(c), 'a Rust build', c);
  for (const c of ['go build ./...', 'CGO_ENABLED=0 go test ./...', 'go run ./cmd/api', 'time go install ./...']) assert.equal(what(c), 'a Go build/test run', c);
  assert.equal(what('cargo c'), 'a Rust check'); assert.equal(what('cargo clippy --all'), 'a Rust check');
  for (const c of ['grep -r "how cargo build works" docs', 'git commit -m "fix: go build works"', 'cargo build --help', 'cargo fmt', 'go env', 'go version', 'echo cargo test']) assert.equal(what(c), undefined, c);
});
test('Go\'s compiler is counted as Go; a folder called "MacBook Air" is not', () => {
  assert.equal(S.classify(`${TOOL}/compile -o x`), 'Go'); assert.equal(S.classify('/u/go/bin/air'), 'Go'); assert.equal(S.classify('air -c .air.toml'), 'Go'); assert.notEqual(S.classify('/Volumes/MacBook Air/tool'), 'Go');
});
test('names from folders stay text', () => {
  const c = J([P(1, 9, RA, 2 * GB)], { dirs: { 1: '/u/code/shop\u202e\u0007' } }); assert.match(texts(c), /in shop/); assert.doesNotMatch(texts(c), /[\u202e\u0007]/);
});
test('rust-analyzer with a build folder of its own holds nobody up', () => {
  const t = texts(J([P(1, 9, RA, GB), P(2, 1, `${CARGO} check --target-dir /u/x/target/rust-analyzer`, 200 * MB), P(3, 9, `${CARGO} build`, 200 * MB)])); assert.match(t, /doesn't wait for it/); assert.doesNotMatch(t, /may be waiting/);
});
test('Smart settings: fits the size, says what is lost, and shows only what was read', () => {
  const I = require('../lib/guide/index.js'), g = (gb, x = {}) => I.guide('gorust', { total: gb * GB, cpus: 8, linux: false, ...x }), all = (v) => v.tips.map((t) => t.copy.text).join('\n');
  for (const gb of [8, 16, 32, 64]) for (const cpus of [2, 8, 16]) { const v = g(gb, { cpus }); assert.doesNotMatch(JSON.stringify(v), /undefined|NaN|null|—/); for (const t of v.tips) { assert.match(t.from, /^https:\/\//); assert.equal(t.now, undefined); assert.equal(t.ok, undefined); } }
  assert.match(all(g(8)), /jobs = 2/); assert.match(all(g(16)), /jobs = 4/); assert.doesNotMatch(all(g(64)), /jobs = /, 'no fewer jobs when there is room'); assert.doesNotMatch(all(g(8)), /CMAKE/); assert.match(all(g(8, { cpp: true })), /CMAKE_BUILD_PARALLEL_LEVEL=2/);
  assert.ok(g(8, { debugOpen: ['2345'] }).tips.some((t) => t.ok === false && /2345/.test(t.now))); assert.ok(g(8, { debugOpen: [] }).tips.some((t) => t.ok === true)); assert.ok(g(8, { gopls: 2 }).tips.some((t) => t.now === '2 run now'));
});
test('the server puts it together: a port read as open, the folder, and unknown when nothing could be read', async () => {
  const list = [P(71, 9, RA, 2 * GB), P(72, 9, '/u/go/bin/dlv debug --headless --listen=:2345', MB)], was = { ...S._dbHooks }, none = () => false; S._cwdMap[71] = '/u/code/ledger';
  Object.assign(S._dbHooks, { ports: async () => ({ 72: ['2345'] }), holders: () => [{ pid: 72, host: '*' }] });
  try {
    const c = await S.gorustCard(list, [], none); assert.match(texts(c), /port 2345/); assert.match(texts(c), /rust-analyzer in ledger/); assert.ok(c.guide.tips.some((t) => t.ok === false));
    Object.assign(S._dbHooks, { holders: () => [{ pid: 72, host: '127.0.0.1' }] }); assert.doesNotMatch(texts(await S.gorustCard(list, [], none)), /port 2345/); assert.equal((await S.gorustCard([], [], none)).on, null);
  } finally { Object.assign(S._dbHooks, was); }
});
test('a very long line doesn\'t hold up the guard', () => {
  const H = require('../lib/gorust/heavy.js'); for (const s of ['A=b '.repeat(1000), 'cargo -x '.repeat(450), 'a/'.repeat(2000), `cargo build ${'x '.repeat(1900)}`, ';'.repeat(4000), 'timeout '.repeat(500)]) for (const re of Object.values(H)) { const t = process.hrtime.bigint(); re.test(s.slice(0, 4000)); assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 200, s.slice(0, 12)); }
});
