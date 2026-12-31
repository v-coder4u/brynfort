// "Do this now" on the Overview (doList in index.html): one row per thing, plain text from outside never becomes HTML
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), at = page.indexOf('function doList(d, lv) {');
const src = page.slice(at, page.indexOf('\n}\n', at) + 2), MB = 2 ** 20, GB = 2 ** 30, ran = [];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), note = (n) => (...a) => ran.push([n, ...a]);
const near = new Function('home', `${/^const near = .*$/m.exec(page)[0]}\n return near;`)((p) => p || '');
const doList = new Function('esc', 'home', 'near', 'fmt', 'MB', 'GB', 'copy', 'svc', 'kill', 'killGroup', 'freeMem', 'go', `${src}; return doList;`)(esc, (p) => p || '', near, (n) => `${Math.round(n / MB)} MB`, MB, GB, note('copy'), note('svc'), note('kill'), note('killGroup'), note('freeMem'), note('go'));
const snap = (x) => ({ claude: [], services: [], leaks: [], orphans: [], groups: [], platform: 'darwin', ...x });
const server = (id, mb, x) => ({ id, name: `${id} (Next.js)`, managed: true, running: true, rss: mb * MB, pids: [], ...x });

test('nothing to do says nothing', () => assert.deepEqual(doList(snap(), 'ok'), []));
test('a leaking server is one row, Restart, however many reasons there are', () => {
  const leak = { kind: 'leak', slope: 29.4, span: 30, toCapMin: 25 }, web = server('web', 1300, { pids: [7, 8], trend: leak });
  const l = doList(snap({ services: [web], leaks: [{ pid: 7, name: 'node', rss: 900 * MB, trend: leak }, { pid: 8, name: 'node', rss: 300 * MB, trend: leak }], patterns: { unusual: [{ id: 'web', rss: 1300 * MB, normal: 500 * MB, days: 9 }] } }), 'warn');
  assert.equal(l.length, 1); assert.equal(l[0].btn, 'Restart'); assert.match(l[0].why, /30 min \(\+29 MB a minute\), most likely a memory leak\. At its limit in about 25 min\./);
  l[0].run(); assert.deepEqual(ran.pop(), ['svc', 'restart', 'web', 'web (Next.js)']);
});
test('every suggestion is returned, so "and N more" is the real number', () => {
  const l = doList(snap({ services: [server('a', 900), server('b', 800), server('c', 700)], orphans: [{ rss: 200 * MB }], groups: [{ name: 'Build daemons', rss: 700 * MB }, { name: 'Chrome', rss: 3 * GB }], builds: [{ pid: 7, rss: 700 * MB, state: 'quiet', min: 12 }],
    claude: [{ pid: 1, cwd: '/x', rss: 800 * MB, idleMin: 40 }, { pid: 2, cwd: '/y', rss: 900 * MB, idleMin: 1 }] }), 'warn');
  assert.deepEqual(l.map((t) => t.key).sort(), ['browser', 'daemons', 'orphans', 'pid:1', 'pid:2', 'svc:a', 'svc:b']); // the two biggest servers
  assert.ok(l.every((t) => t.do && t.why && t.rss > 0));
});
test('when memory is fine, servers and small things are left alone', () => {
  assert.deepEqual(doList(snap({ services: [server('a', 900)], groups: [{ name: 'Build daemons', rss: 500 * MB }, { name: 'Chrome', rss: 2 * GB }], claude: [{ pid: 2, cwd: '/y', rss: 900 * MB, idleMin: 1 }] }), 'ok'), []);
});
test('names and folders are text, not markup', () => {
  const x = '<img src=x onerror=alert(1)>';
  const l = doList(snap({ services: [server('a', 900, { name: x })], detected: [server('b', 800, { name: x, managed: false })], claude: [{ pid: 1, cwd: x, rss: 900 * MB, idleMin: 30 }], agents: [{ pid: 3, agent: x, cwd: x, rss: 900 * MB, idleMin: 30 }],
    leaks: [{ pid: 9, name: x, rss: GB, growth: 50 }, { pid: 3, name: 'x', rss: GB, growth: 50 }], jvms: [{ lv: 'bad', pid: 5, name: x, rss: GB, gc: { pct: 50 }, tips: [] }] }), 'bad');
  assert.ok(l.length >= 5); for (const t of l) assert.doesNotMatch(t.do + t.why, /<img/);
});

test('a long folder is shown by its end, a short one as it is', () => {
  assert.equal(near('~/code/shop'), '~/code/shop'); assert.equal(near(null), '');
  assert.equal(near('/private/tmp/some-daemon/spare/a-project-with-a-long-name/packages/dashboard'), '…/packages/dashboard');
});
