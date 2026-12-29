// Data used per app and day (lib/net-usage.js), and how the server feeds it
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const U = require('../lib/net-usage.js');
const N = require('../lib/network.js');
const { loadServer } = require('./helpers.js');

const at = (d, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime(); // local time, December 2026
const row = (pid, name, i, o) => ({ pid, name, in: i, out: o });
const name = (pid, n) => n;

test('today, yesterday and the last 7 days, biggest app first', () => {
  const s = U.empty();
  U.addApps(s, at(20), [{ name: 'Chrome', down: 500, up: 50 }]); U.addTotal(s, at(20), 600, 60);
  U.addApps(s, at(21, 0, 1), [{ name: 'Slack', down: 10, up: 5 }, { name: 'Chrome', down: 100, up: 1 }]); U.addTotal(s, at(21), 130, 10);
  U.addApps(s, at(14), [{ name: 'Old', down: 9999, up: 0 }]); // 8th day back: not in the week
  U.addApps(s, at(15), [{ name: 'Chrome', down: 1000, up: 0 }]); // 7th: is
  const v = U.view(s, at(21, 23, 59));
  assert.deepEqual(v.today.apps, [{ name: 'Chrome', down: 100, up: 1 }, { name: 'Slack', down: 10, up: 5 }]);
  assert.deepEqual([v.today.down, v.today.up, v.today.other], [130, 10, { down: 20, up: 4 }], 'what no app could be named for is shown, not spread out');
  assert.equal(v.yesterday.down, 600);
  assert.deepEqual(v.week.apps[0], { name: 'Chrome', down: 1600, up: 51 });
  assert.ok(!v.week.apps.some((a) => a.name === 'Old'));
  assert.deepEqual(v.days.map((d) => d.day.slice(-2)), ['15', '16', '17', '18', '19', '20', '21']);
  assert.deepEqual(v.days.map((d) => d.known), [true, false, false, false, false, true, true]);
});

test('brief: today in one line', () => {
  const s = U.empty();
  assert.deepEqual(U.brief(s, at(21)), { down: 0, up: 0, top: null });
  U.addTotal(s, at(20), 999, 9); U.addTotal(s, at(21), 130, 10); U.addApps(s, at(21), [{ name: 'Slack', down: 10, up: 5 }, { name: 'Chrome', down: 100, up: 1 }]);
  assert.deepEqual(U.brief(s, at(21)), { down: 130, up: 10, top: { name: 'Chrome', bytes: 101 } });
});

test('the app sum is never bigger than the total shown', () => {
  const s = U.empty();
  U.addTotal(s, at(21), 90, 0); U.addApps(s, at(21), [{ name: 'Chrome', down: 100, up: 7 }]);
  const t = U.view(s, at(21)).today;
  assert.deepEqual([t.down, t.up, t.other], [100, 7, { down: 0, up: 0 }]);
});

// real nettop output (macOS 26): one curl making four 5 MB downloads, each on a connection that then closed
const PROBE = `,bytes_in,bytes_out,
mDNSResponder.481,24875767,19164524,
Google Chrome H.27739,3509912,8371337,
,bytes_in,bytes_out,
mDNSResponder.481,24876083,19164690,
Google Chrome H.27739,3509986,8371424,
curl.53572,5013099,562,
,bytes_in,bytes_out,
mDNSResponder.481,24876083,19164690,
Google Chrome H.27739,3518679,8383173,
curl.53572,10025666,1128,
,bytes_in,bytes_out,
Google Chrome H.27739,3522286,8401597,
curl.53572,15073739,1694,
,bytes_in,bytes_out,
mDNSResponder.481,24876083,19164690,
Google Chrome H.27739,3522532,8401687,
curl.53572,20125588,2260,
`;
test('watched: connections that opened and closed are counted, what was there before is not', () => {
  const samples = N.parseNettopSamples(PROBE);
  assert.equal(samples.length, 5);
  assert.deepEqual(U.watched(samples, name), [{ name: 'mDNSResponder', down: 316, up: 166 }, { name: 'Google Chrome H', down: 12620, up: 30350 }, { name: 'curl', down: 20125588, up: 2260 }]);
  assert.deepEqual(U.watched(samples.slice(0, 1), name), [], 'one reading says nothing about now'); assert.deepEqual(U.watched([], name), []);
});
test('watched: never invents bytes, and one app is one row', () => {
  assert.deepEqual(U.watched([[row(1, 'a', 1000, 100)], [row(1, 'a', 400, 40)], [row(1, 'a', 450, 40)]], name), [{ name: 'a', down: 50, up: 0 }], 'a counter that fell adds nothing');
  assert.deepEqual(U.watched([[row(1, 'a', 1000, 100)], [], [row(1, 'a', 1000, 100)]], name), [], 'away and back with the same counter');
  assert.deepEqual(U.watched([[row(1, 'a', 9000, 0)], [row(1, 'git', 50, 1)]], name), [{ name: 'git', down: 50, up: 1 }], 'a reused pid');
  assert.deepEqual(U.watched([[row(1, 'a', 0, 0)], [row(1, 'a', 5, 1), row(2, 'b', 7, 2)]], () => 'Chrome'), [{ name: 'Chrome', down: 12, up: 3 }]);
});

test('the store is trimmed and capped, and a bad file is cleaned', () => {
  const s = U.empty();
  U.addTotal(s, at(1) - 40 * 86400e3, 5, 5); U.addTotal(s, at(21), 5, 5);
  assert.deepEqual(Object.keys(U.trim(s, at(21)).days), ['2026-12-21']);
  U.addApps(s, at(21), Array.from({ length: 500 }, (_, i) => ({ name: `app${i}`, down: 1, up: 0 })));
  assert.equal(Object.keys(s.days['2026-12-21'].apps).length, U.MAX_APPS);
  U.addTotal(s, at(21), -100, NaN); assert.equal(s.days['2026-12-21'].down, 5, 'a counter that was reset adds nothing');
  for (const bad of [null, [], 'x', { days: 5 }, { days: { nope: {}, '2026-99-99': { down: 1 }, '2026-12-21': null } }]) assert.deepEqual(U.clean(bad).days, {});
  const c = U.clean(JSON.parse('{"from":5,"days":{"2026-12-21":{"down":-1,"up":"9","apps":{"Chrome":[10,2],"Bad":"x","__proto__":[1,1],"N":[null,3]}}}}'));
  assert.equal(c.days['2026-12-21'].down, 0); assert.deepEqual(c.days['2026-12-21'].apps.Chrome, [10, 2]);
  assert.equal({}.down, undefined); assert.equal(U.view(c, at(21)).today.apps.length, 3);
  assert.deepEqual(U.clean(JSON.parse(JSON.stringify(c))), c, 'saving and loading keeps it');
});

test('server: each watch adds up by app, gives the speeds, and is saved privately', { skip: process.platform === 'linux' && 'per app is macOS only' }, async () => {
  const S = loadServer('net-usage', { notify: false });
  S.resetUsage();
  S._netHooks.nettop = async () => ({ ok: true, out: PROBE });
  assert.equal(await S.watchApps(), true); await S.watchApps();
  const v = await S.networkView();
  assert.deepEqual(v.usage.today.apps[0], { name: 'curl', down: 2 * 20125588, up: 2 * 2260 });
  const curl = v.apps.find((a) => a.name === 'curl');
  assert.deepEqual([curl.down, curl.totalIn, curl.measured], [2012559, 2 * 20125588, true], 'the speed is the last watch over its 10 seconds');
  const f = path.join(S.STATE_DIR, 'data', 'net-usage.json');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(fs.readFileSync(f, 'utf8')), 'no addresses are kept');
  for (const bad of [async () => { throw new Error('no nettop'); }, async () => ({ ok: false, out: '' }), async () => ({ ok: true, out: ',bytes_in,bytes_out,\nx.1,5,5,\n' })]) { S._netHooks.nettop = bad; assert.equal(await S.watchApps(), false); }
  assert.equal((await S.networkView()).usage.today.apps[0].down, 2 * 20125588, 'the page still works, with what was counted before');
});

test('days an older version counted far too high become what the apps used; normal days stay', () => {
  const raw = { v: 1, from: 1, days: { '2026-12-25': { down: 7.9e9, up: 6e8, apps: { Chrome: [7.2e9, 5e8] } }, '2026-12-26': { down: 306e9, up: 31e9, apps: { Chrome: [6e9, 1e9] } }, '2026-12-27': { down: 90e9, up: 1e9, apps: {} } } };
  const s = U.clean(raw);
  assert.deepEqual([s.days['2026-12-25'].down, s.days['2026-12-25'].est], [7.9e9, undefined]);
  assert.deepEqual([s.days['2026-12-26'].down, s.days['2026-12-26'].up, s.days['2026-12-26'].est], [6e9, 1e9, true]);
  assert.equal(s.days['2026-12-27'].down, 90e9, 'no apps to go by (Linux): left alone');
  assert.deepEqual(U.clean(JSON.parse(JSON.stringify(s))), s, 'saved and read again: the same');
  assert.equal(U.clean({ ...raw, v: 2 }).days['2026-12-26'].down, 306e9, 'only the old counting is corrected');
});
