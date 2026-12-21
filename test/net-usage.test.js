// Data used per app and day (lib/net-usage.js), and how the server feeds it
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const U = require('../lib/net-usage.js');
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

test('the app sum is never bigger than the total shown', () => {
  const s = U.empty();
  U.addTotal(s, at(21), 90, 0); U.addApps(s, at(21), [{ name: 'Chrome', down: 100, up: 7 }]);
  const t = U.view(s, at(21)).today;
  assert.deepEqual([t.down, t.up, t.other], [100, 7, { down: 0, up: 0 }]);
});

test('tally: the first reading is only a starting point, then what was added counts', () => {
  const st = U.newTally(), go = (rows, t) => U.tally(st, rows, name, t);
  assert.deepEqual(go([row(1, 'Chrome', 1e9, 1e6)], 1000), [], 'bytes from before Brynfort started are not today');
  assert.deepEqual(go([row(1, 'Chrome', 1e9 + 500, 1e6 + 5), row(2, 'curl', 300, 20)], 2000), [{ name: 'Chrome', down: 500, up: 5 }, { name: 'curl', down: 300, up: 20 }]);
  assert.deepEqual(go([row(1, 'Chrome', 1e9 + 500, 1e6 + 5)], 3000), []);
});

test('tally never counts the same bytes twice', () => {
  const st = U.newTally(), go = (rows, t) => U.tally(st, rows, name, t);
  go([row(1, 'Chrome', 1000, 100), row(9, 'x', 1, 1)], 1000);
  assert.deepEqual(go([row(1, 'Chrome', 400, 40), row(9, 'x', 1, 1)], 2000), [], 'connections closed: the counter fell, and what is left was counted before');
  assert.deepEqual(go([row(1, 'Chrome', 450, 40), row(9, 'x', 1, 1)], 3000), [{ name: 'Chrome', down: 50, up: 0 }]);
  go([row(9, 'x', 1, 1)], 4000); // no connections at all for a while
  assert.deepEqual(go([row(1, 'Chrome', 450, 40), row(9, 'x', 1, 1)], 5000), [], 'back with the same counter: nothing new');
  go([row(9, 'x', 1, 1)], 6000);
  assert.deepEqual(go([row(1, 'Chrome', 70, 7), row(9, 'x', 1, 1)], 7000), [{ name: 'Chrome', down: 70, up: 7 }], 'back with a smaller one: new connections');
  assert.deepEqual(go([row(1, 'git', 5000, 10), row(9, 'x', 1, 1)], 8000), [{ name: 'git', down: 5000, up: 10 }], 'the pid belongs to another program now');
  assert.deepEqual(go([], 9000), [], 'a reading that failed changes nothing');
  assert.deepEqual(go([row(1, 'git', 5001, 10), row(9, 'x', 1, 1)], 10000), [{ name: 'git', down: 1, up: 0 }]);
});

test('several processes of one app are one row', () => {
  const st = U.newTally(), app = (pid, n) => (pid < 10 ? 'Chrome' : n);
  U.tally(st, [row(1, 'a', 0, 0)], app, 1);
  assert.deepEqual(U.tally(st, [row(1, 'a', 5, 1), row(2, 'b', 7, 2)], app, 2), [{ name: 'Chrome', down: 12, up: 3 }]);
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

test('server: readings add up by app, are shared, and are saved privately', { skip: process.platform === 'linux' && 'per app is macOS only' }, async () => {
  const S = loadServer('net-usage', { notify: false });
  S.resetUsage();
  let calls = 0, out = 'Google Chrome H.897,1000,100,\n';
  S._netHooks.nettop = async () => { calls++; return { ok: true, out }; };
  await S.readApps();
  out = 'Google Chrome H.897,51000,2100,\ncurl.1200,700,30,\n';
  await Promise.all([S.readApps(), S.readApps()]);
  assert.equal(calls, 2, 'two callers at once share one nettop');
  const v = (await S.networkView()).usage;
  assert.deepEqual(v.today.apps, [{ name: 'Google Chrome H', down: 50000, up: 2000 }, { name: 'curl', down: 700, up: 30 }]);
  const f = path.join(S.STATE_DIR, 'data', 'net-usage.json');
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(fs.readFileSync(f, 'utf8')), 'no addresses are kept');
  S._netHooks.nettop = async () => { throw new Error('no nettop'); };
  assert.deepEqual(await S.readApps(), []);
  assert.equal((await S.networkView()).usage.today.apps.length, 2, 'the page still works, with what was counted before');
});
