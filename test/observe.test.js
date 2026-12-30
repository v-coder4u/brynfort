// What happened: starts, ends, sleep, levels and ports, and the files they are kept in. All of it with made-up programs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, loadServer } = require('./helpers');
const O = require('../lib/observe.js');
const I = require('../lib/identity.js');

const SEC = 1000, MIN = 60 * SEC, H = 60 * MIN, DAY = 24 * H;
const NOON = new Date(2026, 5, 15, 12).getTime(); // local noon: a test of a few hours stays inside one day
const ent = (id, keys, mb = 300) => [id, { id, kind: id.split(':')[0], name: id.split(':').slice(1).join(':'), keys, mb, cpu: 3 }];

// a made-up computer: its clock, how long it is up, how long it was awake
function rig(name, opts = {}) {
  const c = { now: opts.now || NOON, up: opts.up ?? 50 * H, ran: 40 * H, days: opts.days ?? 14, all: [], ports: [], level: 'ok', logs: [] };
  const dir = opts.dir || path.join(tempDir(name), 'observe');
  const boot = (more = {}) => O.open({ dir, version: '0.15.0', days: () => c.days, clock: () => ({ up: c.up, ran: c.ran }), log: (m) => c.logs.push(m), ...opts.open, ...more });
  let o = boot();
  const look = (more = {}) => o.step({ now: c.now, all: new Map(c.all), ports: c.ports, level: c.level, mem: 60, cpu: 20, swap: 1e9, disk: 8e10, ...more });
  const pass = (ms, step = 5 * SEC) => { for (let t = 0; t < ms; t += step) { c.now += step; c.up += step; c.ran += step; look(); } };
  const files = () => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
  const text = () => files().map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
  const said = (ms = DAY) => o.recent(ms, c.now).map((e) => `${e.k} ${e.id}`);
  return { c, dir, look, pass, files, text, said, get o() { return o; }, restart: (more) => { o = boot(more); } };
}

test('an app that starts and ends is noted once; what was there, and what came and went, is not', () => {
  const x = rig('starts'); x.c.all = [ent('app:Mail', ['1@1'])]; x.look(); x.pass(MIN);
  assert.deepEqual(x.said(), [], 'running before Brynfort looked: it did not start now');
  x.c.all.push(ent('app:Notes', ['2@1'], 90)); const began = x.c.now + 5 * SEC; x.pass(MIN);
  assert.deepEqual(x.o.recent(DAY, x.c.now), [{ t: began, k: 'start', id: 'app:Notes', name: 'Notes', mb: 90 }]);
  x.c.all.push(ent('app:Blink', ['3@1'])); x.pass(15 * SEC); x.c.all.pop(); x.pass(MIN);
  assert.deepEqual(x.said(), ['start app:Notes']);
  x.c.all.pop(); x.pass(5 * SEC); x.c.all.push(ent('app:Notes', ['2@1'])); x.pass(MIN);
  assert.deepEqual(x.said(), ['start app:Notes'], 'missing from one list is not an end');
  x.c.all.pop(); x.pass(MIN); assert.deepEqual(x.said(), ['start app:Notes', 'exit app:Notes']);
  x.look({ all: new Map(), unread: true }); x.pass(MIN); assert.equal(x.said().length, 2, 'a list that could not be read ends nothing');
});

test('restarted between two looks: the number may be the same, the process is not', () => {
  const x = rig('reuse'); x.c.all = [ent('svc:web', ['7@100'], 900)]; x.look(); x.pass(MIN);
  x.c.all = [ent('svc:web', ['7@160'], 200)]; x.pass(MIN);
  assert.deepEqual(x.o.recent(DAY, x.c.now).map((e) => [e.k, e.id, e.mb]), [['exit', 'svc:web', 900], ['start', 'svc:web', 200]]);
  x.c.all = [ent('svc:shop-web', ['7@160'])]; x.pass(MIN);
  assert.equal(x.said().length, 2, 'the same process under a new name: nothing started or ended');
});

test('sleep is called sleep only when the processor stood still; short wake-ups do not cut it in pieces', () => {
  const x = rig('sleep'); x.c.all = [ent('app:Mail', ['1@1'])]; x.look(); x.pass(MIN);
  const from = x.c.now, nap = (ms) => { x.c.now += ms; x.c.up += ms; x.c.ran += 2 * SEC; x.look(); };
  nap(2 * H); x.pass(20 * SEC); nap(3 * H);
  let [g, ...rest] = x.o.view(DAY, x.c.now).items; assert.equal(rest.length, 0);
  assert.deepEqual({ ...g, from: null }, { t: x.c.now, k: 'gap', id: 'gap:sleep', name: 'Computer asleep', from: null }); assert.equal(g.from, from);
  assert.deepEqual(Object.keys(x.o.recent(DAY, x.c.now)[0]), ['t', 'k', 'id', 'name']);
  x.pass(5 * MIN); assert.deepEqual(x.said(), ['gap:sleep'].map((s) => `gap ${s}`)); assert.equal(x.text().match(/gap:sleep/g).length, 1);
  // awake all along, but nothing was measured: not called sleep
  x.c.now += 10 * MIN; x.c.up += 10 * MIN; x.c.ran += 10 * MIN; x.look(); assert.equal(x.said().at(-1), 'gap gap:unknown');
  x.pass(5 * MIN); x.c.ran = null; x.look(); x.c.now += 10 * MIN; x.c.up += 10 * MIN; x.look({}); x.pass(5 * MIN);
  assert.equal(x.said().at(-1), 'gap gap:unknown', 'and not when it cannot be told');
});

test('Brynfort was off, the computer was restarted, Brynfort was updated', () => {
  const x = rig('off'); x.look(); x.pass(12 * MIN); const last = x.c.now;
  x.c.now += H; x.c.up += H; x.c.ran += H; x.restart({ lastSeen: last }); x.look();
  assert.deepEqual(x.o.view(DAY, x.c.now).items, [{ t: x.c.now, k: 'gap', id: 'gap:off', name: "Brynfort wasn't running", from: last }]);
  x.pass(MIN); const l2 = x.c.now; x.c.now += 10 * MIN; x.c.up = 2 * MIN; x.restart({ lastSeen: l2, version: '0.15.1' }); x.look();
  assert.deepEqual(x.said(), ['gap gap:off', 'gap gap:restart', 'update brynfort']);
  assert.equal(x.o.recent(DAY, x.c.now).at(-1).name, 'Brynfort 0.15.1');
  x.pass(MIN); x.restart({ lastSeen: x.c.now, version: '0.15.1' }); x.c.now += 10 * SEC; x.c.up += 10 * SEC; x.look();
  assert.equal(x.said().length, 3, 'a quick restart of the same version is nothing to tell');
});

test('the clock is set back an hour: no gap, nothing starts or ends, and notes from later are not shown yet', () => {
  const x = rig('clock'); x.c.all = [ent('app:Mail', ['1@1'])]; x.look(); x.pass(MIN);
  x.c.all.push(ent('app:Notes', ['2@1'])); x.pass(MIN); assert.deepEqual(x.said(), ['start app:Notes']);
  x.c.now -= H; x.pass(2 * MIN); assert.deepEqual(x.said(), []);
  x.c.all.pop(); x.pass(MIN); assert.deepEqual(x.said(), ['exit app:Notes']);
  x.c.now += H; x.pass(MIN); assert.deepEqual(x.said(), ['exit app:Notes', 'start app:Notes']);
});

test('memory levels and ports: only what lasts, and a server that takes its port again is nothing new', () => {
  const x = rig('level'); x.look(); x.c.level = 'warn'; x.pass(10 * SEC); x.c.level = 'ok'; x.pass(MIN); assert.deepEqual(x.said(), []);
  x.c.level = 'bad'; x.pass(MIN); x.c.level = 'ok'; x.pass(MIN); assert.deepEqual(x.said(), ['level memory:bad', 'level memory:ok']);
  x.c.ports = [{ port: 3000, id: 'svc:web', name: 'web' }]; x.pass(MIN); x.c.ports = []; x.pass(30 * SEC); x.c.ports = [{ port: 3000, id: 'svc:web', name: 'web' }]; x.pass(MIN);
  assert.deepEqual(x.o.recent(DAY, x.c.now).slice(2).map((e) => [e.k, e.id, e.name]), [['port', 'port:3000', 'web']]);
});

test('files: private, one a day, a summary every 10 minutes, damaged and half-written lines skipped', () => {
  const x = rig('files'); x.c.all = [ent('app:Mail', ['1@1'], 200)]; x.look(); x.pass(31 * MIN);
  assert.equal(x.files().length, 1); const f = path.join(x.dir, x.files()[0]);
  assert.match(x.files()[0], /^2026-06-15\.jsonl$/); assert.equal(fs.statSync(f).mode & 0o777, 0o600); assert.equal(fs.statSync(x.dir).mode & 0o777, 0o700);
  const rolls = x.text().trim().split('\n').map(JSON.parse).filter((e) => e.k === '10m'); assert.equal(rolls.length, 3);
  assert.deepEqual({ ...rolls[0], t: 0 }, { t: 0, k: '10m', mem: [60, 60], cpu: [20, 20], swap: 954, disk: 76294, apps: [['app:Mail', 200, 200, 3]] });
  fs.appendFileSync(f, 'not json\n{"t":"x","k":"start"}\n[1]\nnull\n{"t":1,"k":"evil","id":"a","name":"b"}\n{"t":' + x.c.now + ',"k":"star'); fs.chmodSync(f, 0o644);
  x.restart({ lastSeen: x.c.now }); x.look(); x.c.all.push(ent('app:Notes', ['2@1'])); x.pass(MIN);
  assert.deepEqual(x.said(), ['start app:Notes']); x.restart(); x.look(); assert.deepEqual(x.said(), ['start app:Notes'], 'the line after a half-written one can be read');
  assert.equal(x.o.points(DAY, x.c.now).length, 3); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('a full disk never stops the sampler, leaves no half line, and what waited is written later', () => {
  let left = Infinity; const real = fs, full = Object.assign(Object.create(real), {
    writeFileSync: (fd, t) => { if (t.length > left) { real.writeSync(fd, t.slice(0, 7)); throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } real.writeFileSync(fd, t); } });
  const x = rig('full', { open: { fs: full } }); x.look(); x.pass(MIN); const before = x.text();
  left = 0; x.c.all = [ent('app:Notes', ['2@1'])]; x.pass(10 * MIN);
  assert.equal(x.text(), before); assert.equal(x.c.logs.length, 1, 'said once'); assert.deepEqual(x.said(), ['start app:Notes'], 'still known while it runs');
  left = Infinity; x.pass(2 * MIN); assert.equal(x.text().match(/"start"/g).length, 1); for (const l of x.text().trim().split('\n')) JSON.parse(l);
});

test('14 very busy days stay under 3 MB, with every summary, and old days go', () => {
  const x = rig('size'); let id = 0; const long = 'A program with quite a long name number ';
  for (let day = 0; day < 17; day++) { // 144 summaries of 12 apps and about 1,900 starts and ends a day
    for (let i = 0; i < 144; i++) {
      x.c.all = Array.from({ length: 12 }, (_, k) => ent(`app:${long}${k}`, [`${k}@1`], 1000 - k));
      for (let k = 0; k < 7; k++) x.c.all.push(ent(`app:${long}${++id}`, [`${id}@2`], 50));
      x.pass(10 * MIN, 50 * SEC);
    }
  }
  const files = x.files(), size = files.reduce((n, f) => n + fs.statSync(path.join(x.dir, f)).size, 0);
  assert.equal(files.length, 14); assert.ok(size < 3e6, `${size}`); assert.ok(size > 1e6, 'the test really was busy');
  assert.ok(x.o.view(DAY, x.c.now).full, 'the page can say that not everything was kept');
  const whole = fs.readFileSync(path.join(x.dir, files[5]), 'utf8').trim().split('\n').map(JSON.parse); assert.ok(whole.filter((e) => e.k === '10m').length >= 130, 'the summaries have their own room (looks are 50 s apart here, so there are fewer)');
  assert.ok(x.o.view(14 * DAY, x.c.now).items.length <= 500 && x.o.view(14 * DAY, x.c.now).more > 0);
  x.c.days = 3; x.pass(5 * SEC); assert.deepEqual(x.files(), files.slice(-3));
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(x.dir, `2026-07-0${i + 1}.jsonl`), 'x'.repeat(1.4e6)); // whatever put it there
  x.restart(); x.look(); assert.ok(x.files().reduce((n, f) => n + fs.statSync(path.join(x.dir, f)).size, 0) <= O.MAX + 1000);
});

test('clear, and off: nothing is kept, and switching it on again does not make everything "start"', () => {
  const x = rig('clear'); x.look(); x.c.all = [ent('app:Notes', ['2@1'])]; x.pass(15 * MIN); assert.equal(x.said().length, 1);
  fs.writeFileSync(path.join(x.dir, 'mine.txt'), 'not ours');
  assert.equal(x.o.clear(), true); assert.deepEqual(x.said(), []); assert.doesNotMatch(x.text(), /Notes/); assert.ok(x.files().includes('mine.txt'));
  x.pass(MIN); assert.deepEqual(x.said(), []);
  x.c.days = 0; x.pass(15 * MIN); assert.deepEqual(x.files(), ['mine.txt']); assert.deepEqual(x.o.view(DAY, x.c.now), { days: 0, items: [], more: 0, full: false });
  x.c.days = 14; x.pass(2 * MIN); assert.deepEqual(x.said(), []);
  assert.deepEqual([undefined, null, '5', -1, 31, 2.5, 0, 30].map(O.daysOf), [14, 14, 14, 14, 14, 14, 0, 30]);
});

// ---------- in the server ----------
const m = loadServer('observe', { notify: false });
const SECRET = 'hunter2-SECRET-9f8e7d', dirOf = path.join(m.STATE_DIR, 'data', 'observe');
const proc = (pid, command, extra = {}) => ({ pid, ppid: 1, command, name: `${SECRET}.example`, group: 'x', rss: 2e8, cpu: 2, mine: true, born: [1e12, 1e12 + 1000], ...extra });
const snapOf = (now, more) => ({ t: now, mem: { total: 8e9, used: 5e9, freePct: 40, swapUsed: 0 }, cpu: { avg: 10 }, disk: { avail: 5e10 }, forecast: {}, claude: [], agents: [], services: [], detected: [], ports: [], ...more });

test('no command line, address, title or folder is ever stored', () => {
  const now = Date.now(), url = `https://user:${SECRET}@${SECRET}.example/?q=${SECRET}`, home = `/Users/${SECRET}/clients/${SECRET}/shop`;
  const list = Object.assign([proc(11, `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --app=${url} --title=${SECRET}`), proc(12, `node ${home}/server.js --token=${SECRET}`), proc(13, `claude --key ${SECRET}`), proc(14, url), proc(15, `/Users/me/run --key ${SECRET} Foo.app/Contents/MacOS/x`)], { at: now });
  const s = () => ({ claude: [{ pid: 13, cwd: home }], detected: [{ detected: true, running: true, label: 'shop', name: 'shop', project: home, cwd: home, cmd: list[1].command, pids: [12], rss: 2e8, cpu: 1 }],
    ports: [{ port: 3000, pid: 12, mine: true, name: SECRET }, { port: 4000, pid: 14, mine: true, name: SECRET }, { port: 55555, pid: 14, mine: true, name: SECRET }] });
  m.safeObserve(Object.assign([proc(1, 'x')], { at: now }), { 1: ['1'] }, snapOf(now, {}));
  const wait = process.hrtime.bigint; let ahead = 0n; process.hrtime.bigint = () => wait.call(process.hrtime) + ahead; const uptime = require('os').uptime; require('os').uptime = () => 1e6 + Number(ahead) / 1e9;
  try {
    for (let i = 1; i <= 260; i++) { ahead += 5_000_000_000n; list.at = now + i * 5000; m.safeObserve(list, { 12: ['3000'] }, snapOf(now + i * 5000, s())); }
  } finally { process.hrtime.bigint = wait; require('os').uptime = uptime; }
  const text = fs.readdirSync(dirOf).map((f) => f + fs.readFileSync(path.join(dirOf, f), 'utf8')).join('\n');
  assert.match(text, /"k":"start","id":"det:shop#[0-9a-f]{6}","name":"shop"/); assert.match(text, /"id":"port:3000","name":"shop"/); assert.match(text, /"id":"port:4000","name":"Another program"/); assert.match(text, /"k":"10m"/);
  if (process.platform === 'darwin') assert.match(text, /"id":"app:Google Chrome"/);
  assert.doesNotMatch(text, /hunter2|SECRET|https?:|example|55555|\/Users|token|--/i);
});

test('settings: days of history from 0 to 30, and an empty field is not 0', () => {
  assert.equal(m.settingsView().historyDays, 14);
  for (const bad of ['', ' ', 31, -1, 2.5, 'x', [], {}, true]) { const r = m.saveSettings({ historyDays: bad }); assert.equal(r.ok, false, JSON.stringify(bad)); assert.match(r.msg, /^Days of history/); }
  assert.equal(m.saveSettings({ historyDays: 7 }).ok, true); assert.equal(m.settingsView().historyDays, 7);
});

test('the routes ask for the same sign-in and header as the others', async () => {
  await new Promise((r) => m.server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${m.server.address().port}`, own = { 'X-DevMon-Token': m.KEYS.token };
  try {
    const st = async (u, o) => (await fetch(base + u, o)).status;
    assert.equal(await st('/api/observe'), 401);
    assert.equal(await st('/api/observe/clear', { method: 'POST', headers: { 'X-DevMon': '1' } }), 401);
    assert.equal(await st('/api/observe/clear', { method: 'POST', headers: own, body: '{}' }), 403, 'no X-DevMon header');
    assert.equal(await st('/api/observe/clear', { method: 'POST', headers: { ...own, 'X-DevMon': '1', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' }), 403, 'another website');
    assert.equal(await st('/api/observe/clear', { headers: own }), 404, 'not by a plain link');
    assert.match(fs.readdirSync(dirOf).map((f) => fs.readFileSync(path.join(dirOf, f), 'utf8')).join(''), /shop/, 'still there');
    const v = await (await fetch(base + '/api/observe?r=all', { headers: own })).json(); assert.equal(v.days, 7); assert.ok(Array.isArray(v.items));
    const r = await (await fetch(base + '/api/observe/clear', { method: 'POST', headers: { ...own, 'X-DevMon': '1' }, body: '{}' })).json(); assert.equal(r.ok, true, r.msg);
    assert.doesNotMatch(fs.readdirSync(dirOf).map((f) => fs.readFileSync(path.join(dirOf, f), 'utf8')).join(''), /shop/);
  } finally { m.server.closeAllConnections?.(); await new Promise((r) => m.server.close(r)); }
});

// ---------- the page ----------
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function page() { // the timeline's own code, with a made-up document
  const el = {}, $ = (id) => (el[id] ||= { hidden: false, textContent: 'Last 24 hours', children: id === 'evKinds' ? ['', 'tight', 'crash', 'guard', 'note', 'app', 'server', 'update', 'gap'].map((k) => ({ dataset: { k } })) : [] });
  const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b)), one = (s) => html.split('\n').find((l) => l.startsWith(s));
  const src = `${one('const esc = ')}\nconst GB=2**30,MB=2**20;${one('const trim0')}\n${one('const fmt = ')}\nlet range2='24h',TL_KIND='',TL_EP=[],TL_ITEMS=[],last=null;const AG_ALL=new Set(['tl']);const drawMarks=()=>{};const putHtml=(e,h)=>{e.html=h};\n${one('const agCut')}\n${one('const agMoreBtn')}\n${cut('let OBS = {', '// ---------- History: usual sizes')}\nreturn { draw: (d, obs, kind='') => { OBS = { days: 14, ...obs }; TL_KIND = kind; renderTimeline(d); return $('timelineList').html; } };`;
  return { ...new Function('$', src)($), el };
}
test('page: the new notes sit in the one timeline, crashes stay as they were, and names are only text', () => {
  const p = page(), t = Date.now(), evil = '<img src=x onerror=alert(1)>"\'', d = { t, events: [{ t: t - MIN, likely: true, title: 'web crashed', reason: 'memory' }], blocked: [], notices: [] };
  const N = (ago, k, id, name, more) => ({ t: t - ago, k, id, name, ...more });
  const items = [N(9 * MIN, 'start', 'app:x', evil, { mb: 300 }), N(8 * MIN, 'exit', 'app:Notes', 'Notes'), N(7 * MIN, 'exit', 'svc:web', 'web', { mb: 1400 }), N(6 * MIN, 'gap', 'gap:sleep', 'Computer asleep', { from: t - H }), N(5 * MIN, 'update', 'brynfort', 'Brynfort 0.15.0'), N(4 * MIN, 'port', `port:${evil}`, evil), N(3 * MIN, 'level', 'memory:bad', 'Memory critical')];
  const all = p.draw(d, { items });
  assert.doesNotMatch(all, /<img/); assert.match(all, /web crashed/); assert.match(all, /Computer asleep/); assert.match(all, /Updated to Brynfort 0\.15\.0/); assert.match(all, /web ended/);
  assert.match(all, /2 times an app or agent opened or closed/); assert.doesNotMatch(all, /Memory critical/, 'today that is told with its causes');
  const crash = p.draw(d, { items }, 'crash'); assert.match(crash, /web crashed/); assert.equal(crash.match(/class="tl-item/g).length, 1);
  const apps = p.draw(d, { items }, 'app'); // a row's kind must not share a class with the page's own layout (.app is a full screen high)
  assert.doesNotMatch(apps, /class="tl-item app[ "]/); assert.equal(apps.match(/class="tl-item/g).length, 2); assert.match(apps, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39; opened/); assert.doesNotMatch(apps, /<img/);
  assert.match(p.draw(d, { items }, 'gap'), /Nothing measured from/); assert.match(p.draw(d, { items: [], days: 0 }), /web crashed/);
});
