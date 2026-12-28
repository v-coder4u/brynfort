'use strict';
// The sentence each dev server gets on the Servers page (serverSay in index.html)
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const from = page.indexOf('function serverSay('), src = page.slice(from, page.indexOf('\nfunction drawServers(', from));
const MB = 1048576, say = new Function('MB', 'upFor', `${src}; return serverSay;`)(MB, (e) => e);
const srv = (o) => ({ exists: true, running: true, rss: 500 * MB, capMb: 1024, trend: { kind: 'flat' }, ...o });

test('a calm server is called steady', () => assert.deepStrictEqual(say(srv()), ['Steady.', 'ok']));
test('a leak says how fast, and when it reaches its limit', () => {
  const [t, lv] = say(srv({ trend: { kind: 'leak', slope: 28.6, span: 30, toCapMin: 25 } }));
  assert.strictEqual(lv, 'bad'); assert.match(t, /Growing for 30 min \(\+29 MB a minute\), most likely a memory leak\. At its limit in about 25 min\./);
});
test('over the limit is said even while it leaks, and no time to the limit is given then', () => {
  const [t] = say(srv({ rss: 1500 * MB, trend: { kind: 'leak', slope: 20, span: 30, toCapMin: 3 } }));
  assert.match(t, /It is over its limit\./); assert.doesNotMatch(t, /At its limit in/);
});
test('over the limit but calm is a warning, not a leak', () => assert.deepStrictEqual(say(srv({ rss: 1500 * MB })), ['Over its limit, but not growing.', 'warn']));
test('a found server has no limit to be over', () => assert.strictEqual(say({ running: true, rss: 9000 * MB, trend: { kind: 'flat' } })[1], 'ok'));
test('stopped, starting, a missing folder and no history yet', () => {
  assert.strictEqual(say(srv({ running: false }))[0], 'Not running.');
  assert.strictEqual(say(srv({ running: false, starting: true }))[0], 'Starting…');
  assert.strictEqual(say(srv({ running: false, exists: false }))[1], 'warn');
  assert.match(say(srv({ trend: null, etime: '7 d' }))[0], /^Running for 7 d\. Still learning/);
});
