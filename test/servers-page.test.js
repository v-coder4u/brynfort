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

test('the closed row says the same in a few words, short enough for a laptop', () => {
  const short = new Function('MB', 'upFor', `${src}; return serverShort;`)(MB, (e) => e);
  const said = [{ kind: 'leak', slope: 28.6, span: 30, toCapMin: 25 }, { kind: 'rising', slope: 9 }, { kind: 'settled' }, { kind: 'bursty' }, { kind: 'flat' }].map((trend) => short(srv({ trend })));
  assert.deepStrictEqual(said, ['Likely a leak, at its limit in 25 min', 'Growing, may level off', 'Normal, grew while starting', 'Normal, goes up and down', 'Steady']);
  assert.strictEqual(short(srv({ rss: 1500 * MB, trend: { kind: 'leak', slope: 9, span: 9, toCapMin: 0 } })), 'Likely a leak, over its limit');
  assert.strictEqual(short(srv({ running: false })), 'Not running'); assert.ok(said.every((x) => x.length < 40));
});

test('started by hand and up for a day or more is pointed out; a fresh, saved or stopped one is not', () => {
  const old = new Function(`${/^const oldServers = .*$/m.exec(page)[0]}\n return oldServers;`)();
  const d = { services: [{ id: 'web', running: true, etime: '9-01:00:00' }], detected: [{ id: 'a', running: true, etime: '7-15:02:03' }, { id: 'b', running: true, etime: '23:59:59' }, { id: 'c', running: false, etime: '3-00:00:00' }, { id: 'd', running: true }] };
  assert.deepStrictEqual(old(d).map((s) => s.id), ['a']); assert.deepStrictEqual(old({}), []);
});
