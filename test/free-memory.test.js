// "Free memory now": what the dialog offers (freePlan in index.html), and what the server then stops (leftovers in server.js)
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { loadServer } = require('./helpers.js'), S = loadServer('free-memory');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), at = page.indexOf('function freePlan('), MB = 2 ** 20;
const plan = new Function('MB', 'home', `${page.slice(at, page.indexOf('\n}\n', at) + 2)}; return freePlan;`)(MB, (p) => p);
const snap = (x) => ({ orphans: [], groups: [], services: [], detected: [], claude: [], agents: [], ...x });
const on = (l) => l.filter((x) => x.on).map((x) => x.key);

test('nothing running: nothing offered', () => assert.deepEqual(plan(snap()), []));
test('only what nobody uses is ticked from the start', () => {
  const l = plan(snap({ orphans: [{ pid: 5, name: 'chrome', rss: 90 * MB }, { pid: 6, name: 'vitest', rss: 10 * MB }], groups: [{ name: 'Build daemons', rss: 700 * MB, cpu: 0.1 }], builds: [{ pid: 3, rss: 700 * MB, state: 'quiet', min: 12 }],
    services: [{ id: 'web', name: 'web', running: true, rss: 900 * MB }, { id: 'off', name: 'off', running: false }], detected: [{ id: 'auto-1', name: 'docs', running: true, rss: 200 * MB }], claude: [{ pid: 9, cwd: '/x', rss: 800 * MB, idleMin: 45 }, { pid: 10, cwd: '/y', rss: 900 * MB, idleMin: 2 }] }));
  assert.deepEqual(on(l), ['orphans', 'daemons']);
  assert.deepEqual(l.map((x) => x.key), ['orphans', 'daemons', 'svc:web', 'pid:9', 'svc:auto-1']); // not the stopped server, not the session in use
  assert.deepEqual(l[0].body, { pids: [5, 6] });
});
test('build helpers that are working, or not watched long enough, are not offered; only the quiet ones count', () => {
  const g = [{ name: 'Build daemons', rss: 1900 * MB, cpu: 80 }], b = (state) => ({ pid: 3, rss: 700 * MB, state, min: 9 });
  assert.deepEqual(plan(snap({ groups: g, builds: [b('busy'), b('unknown')] })), []); assert.deepEqual(plan(snap({ groups: g })), []);
  const [x] = plan(snap({ groups: g, builds: [b('busy'), b('quiet')] })); assert.equal(x.rss, 700 * MB); assert.match(x.why, /Only the quiet ones are stopped/);
});
test('the server stops only what was shown, and only while it is still a leftover', () => {
  const p = (pid, x) => ({ pid, ppid: 1, mine: true, group: 'Playwright browsers', ...x });
  const list = [p(5), p(6), p(7, { ppid: 300 }), p(8, { mine: false }), p(9, { group: 'Chrome' })], ids = (only) => S.leftovers(list, only).map((x) => x.pid);
  assert.deepEqual(ids([5, 7, 8, 9]), [5]);
  assert.deepEqual(ids([]), []);
  assert.deepEqual(ids(), [5, 6]); // the menu-bar app and the command line name none: every leftover, as before
});
