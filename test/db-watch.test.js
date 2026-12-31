// What is usual, what is told and when, and the likely cause of a problem in the log.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-dbwatch-')); process.env.DEVMON_HOME ||= STATE;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const W = require('../lib/databases/watch.js'), DAY = 864e5, MIN = 6e4, now = 1798700000000;
const days = (n, conns = 8) => Array.from({ length: n * 288 }, (_, i) => [now - n * DAY + i * 5 * MIN, conns]);

test('usual needs three days, and a jump is said with who it is from', () => {
  const v = (conns, list = []) => ({ state: 'ok', conns, users: { list } });
  assert.equal(W.usual(days(1), now), null); assert.equal(W.usual([], now), null); assert.equal(W.usual('x', now), null); assert.equal(W.usual(days(4), now), 8);
  assert.equal(W.unusual(v(60, [{ name: 'blog', conns: 5 }, { name: 'shop', conns: 50 }]), days(4), now).say, '60 connections are open, and it is usually 8 or fewer. Most are from shop.');
  assert.equal(W.unusual(v(15), days(4), now).say, ''); assert.equal(W.unusual(v(9), days(4, 1), now).say, '', 'few connections are never a jump'); assert.equal(W.unusual({ state: 'timeout' }, days(4), now).say, '');
  assert.equal(W.unusual(v(60), [...days(4), ...Array.from({ length: 11 }, (_, i) => [now - i * 5 * MIN, 60])], now).usual, 8, 'the last hour is not yet usual');
});
test('looks are kept for as many days as the history, and none when it is off', () => {
  const s = W.add(days(20), now, 9, 14); assert.ok(s.length <= 14 * 288); assert.deepEqual(s.at(-1), [now, 9]); assert.ok(s[0][0] > now - 14 * DAY);
  assert.deepEqual(W.add(days(4), now, 9, 0), []); assert.equal(W.add(days(4), now, null, 14).length, 4 * 288); assert.deepEqual(W.add([['a', 1], [now - 1, -4], null], now, 3, 14), [[now, 3]]);
});
test('a problem is told once, and again only after it was away', () => {
  const told = new Map(), both = new Set(['postgres', 'redis']), bad = W.events('redis', { state: 'ok', saveFailed: true, lv: 'warn' }), at = (h, seen) => W.news(told, both, seen, now + h * 60 * MIN);
  assert.equal(at(0, bad).length, 1); assert.equal(at(1, bad).length, 0); assert.equal(at(9, bad).length, 0, 'still the same one'); at(10, []); assert.equal(at(10.1, bad).length, 0, 'away for one look only');
  at(11, []); at(11.1, []); assert.equal(at(20, bad).length, 1);
  assert.match(W.events('redis', { state: 'ok', saveFailed: true, lv: 'bad' })[0][1], /refuses new data/); assert.match(W.events('postgres', { state: 'ok', near: true, used: '90 of 97', odd: 'x' })[0][1], /90 of 97/);
  assert.equal(W.events('postgres', { state: 'ok', near: true, used: '90 of 97', odd: 'x' }).length, 1); assert.deepEqual(W.events('redis', { state: 'needs-password' }), []); assert.deepEqual(W.events('redis', null), []);
});
test('the cause: from the line itself, else "likely" from what was noted then, else nothing', () => {
  const c = (say, p = null, t = '31 Dec 2026 01:01:16') => W.cause({ say, t }, () => p);
  assert.match(c('Failed opening the temp RDB file temp-1.rdb for saving: No such file or directory'), /^Cause: the folder/); assert.match(c('could not write to file "base/1": No space left on device'), /^Cause: the disk was full/);
  assert.match(c('Background saving error', { disk: 210, mem: 50 }), /^Likely cause: only about 210 MB/); assert.match(c('Background saving error', { disk: 40960, mem: 50 }), /probably not the reason/);
  assert.equal(c('Background saving error', { disk: 3000, mem: 50 }), ''); assert.equal(c('Background saving error'), ''); assert.equal(c('duplicate key value', { disk: 10, mem: 99 }), '');
  assert.match(c("Can't save in background: fork: Cannot allocate memory", { disk: 9e4, mem: 97 }), /memory was 97% full/); assert.equal(c("Can't save in background: fork: Cannot allocate memory", { disk: 9e4, mem: 60 }), '');
  assert.equal(W.timeOf('31 Dec 2026 01:01:16', true), Date.UTC(2026, 11, 31, 1, 1, 16)); assert.equal(W.timeOf('2026-12-31 01:01:16 UTC'), Date.UTC(2026, 11, 31, 1, 1, 16)); assert.equal(W.timeOf('2026-12-31 01:01:16 IST'), new Date(2026, 11, 31, 1, 1, 16).getTime()); assert.equal(W.timeOf('soon'), null);
});
test('a failed save is one problem, not two', () => {
  const f = (say, t, times) => ({ say, t, times, lv: 'warn' }), open = 'Failed opening the temp RDB file temp-1.rdb for saving: No such file or directory';
  assert.equal(W.joinSaves([f('Background saving error', '31 Dec 2026 01:01:16', 7), f(open, '31 Dec 2026 01:01:16', 7)]).length, 1);
  assert.equal(W.joinSaves([f('Background saving error', '31 Dec 2026 01:01:16', 9), f(open, '31 Dec 2026 01:01:16', 7)]).length, 2, 'more often than its reason: some had another one');
  assert.equal(W.joinSaves([f('Background saving error', '31 Dec 2026 01:01:16', 1)]).length, 1);
});
test('the background look: off by default, tells once, keeps only numbers, and measures no sizes', async (t) => {
  const S = require('../server.js'), H = S._dbHooks, was = { ...H }, cfg = S.getConfig(), had = { ...cfg }; t.after(() => { Object.assign(H, was); Object.assign(cfg, had); S._dbReset(); S.DB_TOLD.clear(); fs.rmSync(S.DB_SEEN, { force: true }); }); S._dbReset();
  let looks = 0; Object.assign(H, { list: async () => [], ports: async () => ({}), holders: () => [], sockets: () => false, conns: async () => [], others: async () => { throw new Error('containers are not asked'); }, redis: async () => { looks++; return { state: 'ok', lv: 'warn', conns: 5, saveFailed: true, name: 'Redis' }; } });
  assert.notEqual(cfg.watchDatabases, true); assert.equal(await S.watchDatabases(), null); assert.equal(looks, 0);
  cfg.watchDatabases = true; cfg.notify = true; const n = S.NOTICES.length; assert.equal((await S.watchDatabases()).told.length, 1); assert.equal((await S.watchDatabases()).told.length, 0); assert.equal(S.NOTICES.length, n + 1);
  const kept = JSON.parse(fs.readFileSync(S.DB_SEEN, 'utf8')); assert.equal(kept.redis.length, 2); assert.ok(kept.redis.every((x) => x.length === 2 && x.every(Number.isFinite))); assert.deepEqual(kept.postgres, []);
});

test('unused is said only after days of looks without anyone', () => {
  assert.equal(W.unused(days(5, 0), now), 5); assert.equal(W.unused(days(2, 0), now), null); assert.equal(W.unused(days(5, 1), now), null); assert.equal(W.unused([], now), null);
  assert.equal(W.unused([...days(5, 0).slice(0, -2), [now - 5 * MIN, 1]], now), null, 'someone just used it'); assert.equal(W.unused(days(5, 0).filter((_, i) => i % 24 === 0), now), null, 'too few looks'); assert.equal(W.unused(days(9, 0).filter((x) => x[0] < now - 2 * DAY), now), null, 'not looked at lately');
  const v = (o) => W.idleSay({ state: 'ok', conns: 0, ...o }, 5); assert.match(v({ keys: 0 }), /last 5 days\. It also holds no keys, so you probably/); assert.match(v({ keys: 12 }), /still holds 12 keys, so look before/); assert.match(v({}), /data may still matter/); assert.equal(v({ conns: 1 }), ''); assert.equal(W.idleSay({ state: 'ok', conns: 0 }, null), '');
});
