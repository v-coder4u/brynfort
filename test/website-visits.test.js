'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {} // not in Node 20
const visits = import('../worker/visits.mjs');
const worker = import('../worker/index.mjs');

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const visit = (query, headers, method) => new Request('https://brynfort.com/' + query, { method, headers: { 'User-Agent': SAFARI, ...headers } });

test('only labelled visits by a browser are counted, under a known name', async () => {
  const { sourceOf } = await visits;
  assert.strictEqual(sourceOf(visit('?utm_source=producthunt')), 'producthunt');
  assert.strictEqual(sourceOf(visit('?ref=producthunt&utm_source=ProductHunt')), 'producthunt');
  assert.strictEqual(sourceOf(visit('?ref=reddit')), 'reddit');
  assert.strictEqual(sourceOf(visit('?utm_source=someone@example.com')), 'other');
  for (const q of ['', '?demo=agents', '?utm_source=', '?ref=%20']) assert.strictEqual(sourceOf(visit(q)), null, q);
  assert.strictEqual(sourceOf(visit('?ref=reddit', { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' })), null);
  assert.strictEqual(sourceOf(visit('?ref=reddit', { 'User-Agent': '' })), null);
  assert.strictEqual(sourceOf(visit('?ref=reddit', { 'Sec-Purpose': 'prefetch;prerender' })), null);
  assert.strictEqual(sourceOf(visit('?ref=reddit', {}, 'HEAD')), null);
});

test('the counter saves a day, a name and a number', { skip: !DatabaseSync && 'needs node:sqlite' }, async () => {
  const { VisitCounter } = await visits;
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...args) => db.prepare(q).run(...args) };
  const counter = new VisitCounter({ storage: { sql } });
  for (const s of ['reddit', 'producthunt', 'reddit']) assert.strictEqual((await counter.fetch(new Request('https://visits/' + s, { method: 'POST' }))).status, 204);
  const rows = db.prepare('SELECT * FROM visits ORDER BY source').all().map((r) => ({ ...r }));
  assert.deepStrictEqual(rows.map((r) => [r.source, r.visits]), [['producthunt', 1], ['reddit', 2]]);
  assert.deepStrictEqual(Object.keys(rows[0]), ['day', 'source', 'visits']);
  assert.match(rows[0].day, /^\d{4}-\d\d-\d\d$/);
});

test('the home page still loads when counting fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { default: site } = await worker;
  const page = new Response('home');
  for (const VISITS of [undefined, { idFromName: () => 1, get: () => ({ fetch: async () => { throw new Error('over the limit'); } }) }]) {
    const waiting = [];
    const got = await site.fetch(visit('?utm_source=producthunt'), { VISITS, ASSETS: { fetch: async () => page } }, { waitUntil: (p) => waiting.push(p) });
    assert.strictEqual(got, page);
    assert.strictEqual(waiting.length, 1);
    await Promise.all(waiting);
  }
});
