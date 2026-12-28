// Product marks (lib/brands.js): which name gets which mark, and which must get none.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const B = require('../lib/brands.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('marks: plain SVG paths and colours only', () => {
  for (const [id, m] of Object.entries(B.MARKS)) { assert.match(m[0], /^(#[0-9a-f]{6})?$/, id); assert.match(m[1], /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/, id); }
});
test('logos in several colours: known products, plain paths, a colour for every part', () => {
  assert.equal(B.COLOURS.googlechrome.length, 5);
  for (const [id, parts] of Object.entries(B.COLOURS)) { assert.ok(B.MARKS[id], id); for (const [c, d] of parts) { assert.match(c, /^#[0-9a-f]{6}$/); assert.match(d, /^M[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/); } }
});
test('names: products get their mark, look-alikes get none', () => {
  const want = { 'Claude Code': 'claudecode', 'Gemini CLI': 'googlegemini', 'Google Chrome Helper (Renderer)': 'googlechrome', 'Chrome cache': 'googlechrome', 'Next.js build cache': 'nextdotjs', 'next-server (v15.1.0)': 'nextdotjs',
    'Java / Spring': 'openjdk', 'Spring Boot': 'spring', 'Node (other)': 'nodedotjs', 'Go & Rust': 'go', '.NET': 'dotnet', Postgres: 'postgresql', 'redis-server': 'redis', 'python3.12': 'python', 'npm download cache': 'npm', 'pnpm store': 'pnpm' };
  for (const [n, id] of Object.entries(want)) assert.equal(B.of(n), id, n);
  for (const n of ['Codex', 'webpack', 'CocoaPods cache', 'go-shop', 'google-thing', 'arcade', 'rusty', 'springfield', 'my chrome', 'Other databases', 'Playwright browsers', 'constructor', '__proto__', '', null, undefined, 7]) assert.equal(B.of(n), null, String(n));
});
test('a server is known by what it runs, not by what its project is called', () => {
  assert.equal(B.ofServer('shop-web (Next.js)'), 'nextdotjs'); assert.equal(B.ofServer('docker (Vite)'), 'vite');
  assert.equal(B.ofServer('redis notes', 'node'), 'nodedotjs'); assert.equal(B.ofServer('chrome'), null);
});
test('a process called just "node" shows what it runs for', () => {
  assert.equal(B.ofProcess('node', 'Next.js'), 'nextdotjs'); assert.equal(B.ofProcess('node', 'My group'), 'nodedotjs'); assert.equal(B.ofProcess('tab', 'Chrome'), 'googlechrome'); assert.equal(B.ofProcess('thing', 'Shells'), null);
});
test('the page loads the marks, and security rows never use them', () => {
  const html = read('index.html');
  assert.match(html, /<script src="\/brands.js"><\/script>/); assert.match(read('server.js'), /'GET \/brands\.js'/);
  assert.match(html, /tile\(o\.ic, o\.lv\)/);
});
