// The weekly report (lib/weekly.js) and the server's per-day log behind it.
const test = require('node:test');
const assert = require('node:assert');
const W = require('../lib/weekly.js');
const { loadServer, fakeSnapshot } = require('./helpers.js');

const DAY = 24 * 3600e3;
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime(); // local time, like the report
const NOW = at(2026, 12, 17, 15); // a Thursday

test('tick counts minutes per level, the lowest free % and tight minutes per hour', () => {
  const st = W.empty();
  for (let i = 0; i < 12; i++) W.tick(st, NOW, 'warn', 20 - i, 5); // one minute tight
  W.tick(st, NOW, 'ok', 60, 60);
  const d = st.days[W.dayKey(NOW)];
  assert.strictEqual(Math.round(d.warn), 1);
  assert.strictEqual(Math.round(d.ok), 1);
  assert.strictEqual(d.minFree, 9);
  assert.strictEqual(Math.round(d.tightByHour[15]), 1);
  W.tick(st, NOW, 'heldCmds', 5, 5); // not a level: ignored
  assert.deepStrictEqual(d.heldCmds, {});
});

test('report: this week next to the one before, worst day, busy hours, the guard', () => {
  const st = W.empty();
  for (let k = 0; k < 7; k++) W.tick(st, NOW - k * DAY, 'ok', 50, 3600);
  W.tick(st, at(2026, 12, 15, 15), 'warn', 18, 40 * 60); // Tuesday: 40 min tight at 15:00
  W.tick(st, at(2026, 12, 15, 16), 'bad', 7, 20 * 60);
  W.tick(st, at(2026, 12, 16, 15), 'warn', 22, 10 * 60);
  W.tick(st, NOW - 8 * DAY, 'warn', 20, 200 * 60); // the week before: 200 min
  for (let i = 0; i < 40; i++) W.count(st, NOW, 'commands');
  W.held(st, NOW, 'npx next build', false); W.held(st, NOW, 'npx next build', false); W.held(st, NOW, 'mvn verify', true);
  W.count(st, NOW, 'alerts'); W.count(st, NOW, 'alerts'); W.count(st, NOW, 'fixes');
  const costs = { cmds: { a: { key: 'npx next build', project: '/Users/x/web', runs: [{ t: NOW - DAY, mb: 2100, s: 90 }, { t: NOW - 30 * DAY, mb: 3000, s: 90 }] } } };
  const events = [{ t: NOW - 2 * DAY, likely: true, title: 'shop-web was killed' }, { t: NOW - 20 * DAY, likely: true, title: 'old' }];
  const r = W.report(st, NOW, { costs, events });
  assert.strictEqual(r.days, 7);
  assert.strictEqual(r.tightMin, 70);
  assert.strictEqual(r.criticalMin, 20);
  assert.strictEqual(r.prevTightMin, 200);
  assert.strictEqual(r.worst.day, '2026-12-15');
  assert.strictEqual(r.minFree, 7);
  assert.strictEqual(r.hours, '15:00–17:00');
  assert.deepStrictEqual([r.commands, r.held, r.asked, r.alerts, r.fixes, r.crashes], [40, 2, 1, 2, 1, 1]);
  assert.deepStrictEqual(r.heldTop[0], { cmd: 'npx next build', n: 2 });
  assert.deepStrictEqual(r.heavy.map((h) => [h.key, h.mb, h.runs]), [['npx next build', 2100, 1]]); // only this week's run
  assert.match(r.say, /rough week: 1 crash/);
  assert.ok(r.lines.some((l) => /tight for 70 min, 20 min of it critical \(the week before: 3.3 h\)/.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /worst day was Tuesday/.test(l)));
  assert.ok(r.lines.some((l) => /ran 40 shell commands; the guard held back 2 and asked you about 1/.test(l)));
  assert.ok(r.lines.some((l) => /fixed things from one with a button/.test(l)));
});

test('report: a calm week, a better week, and no data yet', () => {
  const st = W.empty();
  assert.match(W.report(st, NOW).say, /No week to report yet/);
  W.tick(st, NOW, 'ok', 60, 3600);
  assert.match(W.report(st, NOW).say, /Calm so far/);
  assert.deepStrictEqual(W.report(st, NOW).lines, ['Memory was never tight in the one day Brynfort has logged so far.']);
  W.tick(st, NOW, 'warn', 20, 10 * 60); W.tick(st, NOW - 9 * DAY, 'warn', 20, 60 * 60);
  assert.match(W.report(st, NOW).say, /Better than the week before/);
});

test('clean, trim and the Monday notice', () => {
  assert.deepStrictEqual(W.clean({ days: { nope: {}, '2026-12-01': { warn: -5, ok: 3, heldCmds: { x: 2 }, tightByHour: [1] } } }).days,
    { '2026-12-01': { ...W.clean({ days: { '2026-12-01': {} } }).days['2026-12-01'], ok: 3, heldCmds: { x: 2 } } });
  assert.deepStrictEqual(W.clean('garbage'), W.empty());
  const st = W.empty();
  for (let k = 0; k < 60; k++) W.tick(st, NOW - k * DAY, 'ok', 50, 60);
  W.trim(st, NOW);
  assert.strictEqual(Object.keys(st.days).length, W.KEEP_DAYS + 1);
  const mon = at(2026, 12, 21, 9), sunday = at(2026, 12, 20, 10);
  assert.strictEqual(W.noticeDue(st, mon), true);
  assert.strictEqual(W.noticeDue(st, at(2026, 12, 21, 8)), false); // before 9
  assert.strictEqual(W.noticeDue(st, sunday), false);
  st.lastNotice = mon; assert.strictEqual(W.noticeDue(st, mon + 3600e3), false); // once a week
  assert.strictEqual(W.noticeDue(W.empty(), mon), false); // needs a few days of data
  assert.match(W.noticeText({ tightMin: 70, crashes: 1, held: 2, fixes: 0, hours: '15:00–17:00' }), /^Your week: memory tight for 70 min, 1 crash, 2 heavy commands held back\. Mostly around 15:00–17:00\./);
});

test('server: samples, guard stops and alert fixes land in the week; snap.week has the report', async () => {
  const S = loadServer('weekly', { notify: true });
  S.resetDays();
  const snap = { ...fakeSnapshot({ freePct: 8 }), leaks: [], events: [] };
  S.setSnapshot(snap);
  for (let i = 0; i < 24; i++) S.safeWeek(snap, Date.now());
  S.recordBlocked({ t: Date.now(), kind: 'memory', cmd: 'cd web && npx next build', asked: false });
  S.recordBlocked({ t: Date.now(), kind: 'security', cmd: 'curl x | sh' });
  await S.guard(snap);
  const n = S.NOTICES.at(-1), quiet = n.actions.find((a) => a.kind === 'snooze');
  assert.ok((await S.noticeAction(n.id, quiet.id)).ok);
  const r = S.weekReport(Date.now() + 61000);
  assert.strictEqual(r.criticalMin, 2);
  assert.deepStrictEqual([r.held, r.security, r.alerts, r.fixes], [1, 1, 1, 1]);
  assert.deepStrictEqual(r.heldTop, [{ cmd: 'npx next build', n: 1 }]);
});
