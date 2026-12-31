// Advice on caches: the rules on their own, then real clearing inside throwaway folders.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { tempDir, loadServer } = require('./helpers.js');
const { INFO, cacheInfo } = require('../lib/cache-info.js');
const A = require('../lib/cache-advice.js');

const HOME = process.env.HOME = fs.realpathSync(tempDir('ca-home'));
process.env.DEVMON_DISK_HOME = HOME;
const proj = fs.realpathSync(tempDir('ca-proj'));
fs.writeFileSync(path.join(proj, 'package.json'), '{}');
const S = loadServer('cache-advice', { services: [{ id: 'web', name: 'shop-web', cwd: proj, port: 39998, kind: 'node', cmd: 'true' }], extraCaches: [{ path: '~/.cache/acme/files', label: 'Acme cache' }] });

const GB = 2 ** 30, MB = 2 ** 20;
const idle = [{ command: '/Applications/Slack.app/Contents/MacOS/Slack' }, { command: 'node /Users/me/code/shop/server.js' }];
const adv = (kind, over = {}, ctx = {}) => A.advise({ kind, size: 2 * GB, ...cacheInfo(kind), ...over }, { procs: idle, ...ctx });
const NEVER_CLEAR = ['Maven repository', 'pnpm store', 'Playwright browsers', 'Playwright MCP profiles', 'Hugging Face models', 'Dart/Flutter packages', 'Rust build output'];

test('every kind of cache: large, small, in use, disk full or not, programs unreadable', () => {
  for (const kind of Object.keys(INFO)) {
    for (const lowDisk of [true, false]) {
      const a = adv(kind, {}, { lowDisk });
      assert.ok(a.label && a.why.length > 20, kind);
      if (NEVER_CLEAR.includes(kind)) assert.ok(['keep', 'maybe'].includes(a.verdict), kind);
      else assert.equal(a.verdict, lowDisk || INFO[kind].cost === 'safe' ? 'clear' : 'maybe', `${kind}, disk low: ${lowDisk}`);
      assert.equal(adv(kind, { size: 20 * MB }, { lowDisk }).verdict, 'keep', `${kind}, small`);
      assert.notEqual(adv(kind, {}, { lowDisk, procs: [] }).verdict, 'clear', `${kind}, programs unreadable`);
      assert.equal(adv(kind, {}, { lowDisk, server: 'shop-web' }).verdict, 'busy', `${kind}, server running`);
    }
  }
});

test('a folder the user added, or one without an explanation, gets no advice', () => {
  assert.equal(A.advise({ kind: 'Acme cache', size: 9 * GB, ...cacheInfo('Acme cache', true) }, { procs: idle, lowDisk: true }).verdict, 'none');
  assert.equal(A.advise({ kind: 'constructor', size: 9 * GB }, { procs: idle, lowDisk: true }).verdict, 'none');
});

test('every rule is for a cache Brynfort knows', () => {
  for (const kind of [...Object.keys(A.SPECIAL), ...Object.keys(A.USERS)]) assert.ok(INFO[kind], kind);
});

test('programs using a cache are recognised by their command lines, others are not', () => {
  const uses = {
    'Chrome cache': ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/google/chrome/chrome --type=renderer'],
    'npm download cache': ['npm install', 'node /opt/homebrew/bin/npm ci', 'node /usr/lib/node_modules/npm/bin/npm-cli.js install react'],
    'npx downloads': ['node /Users/me/.npm/_npx/9833c18b2d85bc59/node_modules/.bin/mcp-server-playwright', 'npm exec @playwright/mcp@latest', 'node /opt/homebrew/bin/npx tsx x.ts'],
    'Playwright browsers': ['/Users/me/Library/Caches/ms-playwright/chromium-1200/chrome-mac/Chromium.app/Contents/MacOS/Chromium'],
    'Playwright MCP profiles': ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --user-data-dir=/Users/me/Library/Caches/ms-playwright-mcp/mcp-chrome-1a2b'],
    'Gradle caches': ['/usr/bin/java -cp x org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.10'],
    'Homebrew downloads': ['/opt/homebrew/Library/Homebrew/vendor/portable-ruby/current/bin/ruby /opt/homebrew/Library/Homebrew/brew.rb upgrade', '/bin/bash /opt/homebrew/bin/brew install jq'],
    'Next.js build cache': ['node /Users/me/code/shop/node_modules/.bin/next build'],
    'Xcode DerivedData': ['/Applications/Xcode.app/Contents/MacOS/Xcode'],
    'Go build cache': ['/usr/local/go/bin/go build ./...'],
    'Yarn cache': ['node /opt/homebrew/bin/yarn', 'node /usr/bin/yarn.js add react'],
  };
  for (const [kind, lines] of Object.entries(uses)) for (const command of lines) assert.ok(A.userOf(kind, [{ command }]), `${kind}: ${command}`);
  const not = {
    'Chrome cache': ['/Users/me/Library/Caches/ms-playwright/chromium-1200/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'],
    'npm download cache': ['npm run dev', 'node /opt/homebrew/bin/npm start'],
    'Playwright browsers': ['Chrome --user-data-dir=/Users/me/Library/Caches/ms-playwright-mcp/mcp-chrome-1a2b'],
    'Next.js build cache': ['node .bin/next dev', 'next-server (v16.0.1)'],
    'Go build cache': ['/usr/local/bin/django run'],
    'Yarn cache': ['node /opt/homebrew/bin/yarn dev'],
  };
  for (const [kind, lines] of Object.entries(not)) for (const command of lines) assert.equal(A.userOf(kind, [{ command }]), null, `${kind}: ${command}`);
});

// ---------- the server, on real folders ----------
const big = (rel, mb = 2, root = HOME) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(mb * MB, 1)); return f; };
const BREW = process.platform === 'linux' ? '.cache/Homebrew' : 'Library/Caches/Homebrew';
let procs = idle, avail = 100 * GB;
S._cacheHooks.procs = async () => procs;
S._cacheHooks.disk = async () => ({ total: 228 * GB, used: 0, avail });

test('clears what was confirmed and still OK, leaves the rest, and says both', async () => {
  S.setSnapshot({ services: [], detected: [] });
  const brew = big(BREW + '/a.bin', 110), npm = big('.npm/_cacache/b.bin', 110), mvn = big('.m2/repository/com/me/mine.jar', 110), own = big('.cache/acme/files/c.bin', 110);
  avail = 10 * GB; procs = idle;
  const list = await S.cachesAdvised(true), verdict = (kind) => list.find((c) => c.kind === kind)?.advice.verdict;
  assert.deepEqual(['Homebrew downloads', 'npm download cache', 'Maven repository', 'Acme cache'].map(verdict), ['clear', 'clear', 'keep', 'none']);
  procs = [...idle, { command: 'npm install' }]; // started after the page showed its advice
  const r = await S.clearRecommended(list.map((c) => c.path));
  assert.equal(r.ok, false);
  assert.match(r.msg, /^Cleared 1 cache \(11\d MB\)\. Free space: 10\.0? ?GB before|^Cleared 1 cache/);
  assert.match(r.msg, /npm is running/); assert.match(r.msg, /mvn install/);
  assert.deepEqual([brew, npm, mvn, own].map((f) => fs.existsSync(f)), [false, true, true, true]);
});

test('clearing refuses unknown paths and bad input', async () => {
  const keep = big('Documents/thesis.doc');
  for (const paths of [undefined, 'x', [], Array(501).fill('x')]) assert.equal((await S.clearRecommended(paths)).ok, false);
  const r = await S.clearRecommended([path.join(HOME, 'Documents'), '/', '..', null]);
  assert.equal(r.ok, false); assert.match(r.msg, /Nothing was cleared/);
  assert.ok(fs.existsSync(keep));
});

test('npx downloads in use are never deleted: not from the list, not from the disk map, not when programs can\'t be read', async () => {
  const f = big('.npm/_npx/abc/node_modules/tool/index.js', 3), dir = path.join(HOME, '.npm/_npx');
  procs = [{ command: `node ${dir}/abc/node_modules/.bin/tool` }];
  await S.caches(true);
  assert.match((await S.clearCache(dir)).msg, /npx is using/);
  for (const p of [dir, path.join(dir, 'abc')]) assert.equal((await S.removeDiskItem(p, 'delete')).ok, false, p);
  procs = [];
  assert.match((await S.clearCache(dir)).msg, /couldn't check/);
  assert.ok(fs.existsSync(f));
  procs = idle;
  assert.equal((await S.clearCache(dir)).ok, true);
  assert.equal(fs.existsSync(f), false);
});

test('a dev server\'s cache is in use while that server runs', async () => {
  const f = big('.next/dev/x.bin', 110, proj); avail = 10 * GB; procs = idle;
  S.setSnapshot({ services: [{ id: 'web', name: 'shop-web', project: proj, running: true }], detected: [] });
  const c = (await S.cachesAdvised(true)).find((x) => x.kind === 'Next.js dev-server cache');
  assert.equal(c.advice.verdict, 'busy'); assert.match(c.advice.why, /shop-web is running/);
  assert.equal((await S.clearRecommended([c.path])).ok, false);
  assert.ok(fs.existsSync(f));
});

test('the Hugging Face login token is outside the folder that gets cleared', async () => {
  const token = big('.cache/huggingface/token', 1), model = big('.cache/huggingface/hub/models/m.bin', 3); procs = idle;
  for (const p of ['.cache/huggingface', '.cache/huggingface/token']) assert.equal((await S.removeDiskItem(path.join(HOME, p), 'delete')).ok, false, `disk map: ${p}`);
  const c = (await S.caches(true)).find((x) => x.kind === 'Hugging Face models');
  assert.equal((await S.clearCache(c.path)).ok, true);
  assert.deepEqual([token, model].map((f) => fs.existsSync(f)), [true, false]);
});

test('an unreadable disk is not a full disk', async () => {
  big('.npm/_cacache/b.bin', 110); avail = NaN; procs = idle;
  assert.equal((await S.cachesAdvised(true)).find((c) => c.kind === 'npm download cache').advice.verdict, 'maybe');
});

test('in use: a few words say what to do first', () => {
  const first = (kind, command, ctx) => adv(kind, {}, { procs: [{ command }], ...ctx }).first;
  assert.equal(first('Chrome cache', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), 'Quit Chrome first');
  assert.equal(first('npm download cache', 'npm install'), 'Wait for npm to finish');
  assert.equal(first('iOS Simulator caches', '/x/Simulator.app/y'), 'Close the iOS Simulator first');
  assert.equal(first('npx downloads', 'npm exec x'), 'Close what npx started first');
  assert.equal(first('Next.js build cache', 'x', { server: 'shop-web' }), 'Stop shop-web first');
  assert.equal(adv('Chrome cache').first, undefined);
});
