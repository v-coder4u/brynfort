'use strict';
// One free-space number on the Disk page (dmDisk in index.html): the live reading wins over the map's older one
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), at = page.indexOf('function dmDisk(');
const dmDisk = new Function(`${page.slice(at, page.indexOf('\n}\n', at) + 2)}; return dmDisk;`)();
const map = { disk: { total: 500, used: 400, avail: 100 }, outside: 250 }, live = { total: 500, used: 380, avail: 120 };

test('home and the whole disk show the live free space, and the parts still add up', () => {
  for (const kind of ['home', 'disk']) assert.deepStrictEqual(dmDisk(map, live, kind), { ...live, rest: 230 });
  assert.strictEqual(dmDisk(map, { total: 500, used: 430, avail: 70 }, 'home').rest, 280);
});
test('another drive or a typed folder keeps its own numbers, even at the same size', () => {
  for (const kind of ['drive', 'folder']) assert.deepStrictEqual(dmDisk(map, live, kind), { ...map.disk, rest: 250 });
});
test('a home on its own partition (Linux) is not given the system disk\'s free space', () => assert.strictEqual(dmDisk(map, { ...live, total: 80 }, 'home').avail, 100));
test('no reading yet, or an unreadable one: the map\'s own numbers; never less than nothing left over', () => {
  assert.strictEqual(dmDisk(map, undefined, 'home').avail, 100); assert.strictEqual(dmDisk(map, { total: 500, avail: NaN }, 'home').avail, 100);
  assert.strictEqual(dmDisk({ ...map, outside: 5 }, live, 'home').rest, 0);
});
