'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const site = path.join(root, 'site');
const worker = import('../worker/index.mjs');

test('the video script knows every video file and its exact size', async () => {
  const { SIZES } = await worker;
  const files = fs.readdirSync(path.join(site, 'video')).filter((f) => f.endsWith('.mp4')).map((f) => '/video/' + f).sort();
  assert.deepStrictEqual(Object.keys(SIZES).sort(), files);
  for (const f of files) {
    const size = fs.statSync(path.join(site, f)).size;
    assert.strictEqual(SIZES[f], size, f);
    assert.ok(size < 25 * 1024 * 1024, `${f} is over Cloudflare's 25 MiB limit per file`);
  }
});

test('the home page only points at video files that exist', () => {
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href|poster)="(video\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4);
  for (const r of refs) assert.ok(fs.existsSync(path.join(site, r)), r);
});

test('byte ranges', async () => {
  const { parseRange } = await worker;
  assert.deepStrictEqual(parseRange('bytes=0-1', 100), [0, 1]);
  assert.deepStrictEqual(parseRange('bytes=90-', 100), [90, 99]);
  assert.deepStrictEqual(parseRange('bytes=90-500', 100), [90, 99]);
  assert.deepStrictEqual(parseRange('bytes=-10', 100), [90, 99]);
  assert.strictEqual(parseRange('bytes=100-', 100), false);
  assert.strictEqual(parseRange('bytes=5-2', 100), null);
  assert.strictEqual(parseRange('bytes=0-1,4-5', 100), null);
  assert.strictEqual(parseRange(null, 100), null);
});

test('copyRange sends exactly the bytes asked for, across chunk edges', async () => {
  const { copyRange } = await worker;
  const data = Uint8Array.from({ length: 100 }, (_, i) => i);
  for (const [start, end] of [[0, 0], [0, 99], [9, 10], [15, 64], [99, 99]]) {
    const source = new ReadableStream({ start(c) { for (let i = 0; i < 100; i += 10) c.enqueue(data.slice(i, i + 10)); c.close(); } });
    const { readable, writable } = new TransformStream();
    const [got] = await Promise.all([new Response(readable).arrayBuffer(), copyRange(source, writable, start, end)]);
    assert.deepStrictEqual(new Uint8Array(got), data.slice(start, end + 1));
  }
});
