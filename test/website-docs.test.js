'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..'), site = path.join(root, 'site');

test('every guide has a page on the website', () => {
  const guides = fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => f.slice(0, -3)).sort();
  assert.deepStrictEqual(fs.readdirSync(path.join(site, 'docs')).sort(), [...guides, 'index'].sort().map((n) => n + '.html'));
});

test('every link and picture in the docs exists', () => {
  const ids = (f) => new Set([...fs.readFileSync(f, 'utf8').matchAll(/\bid="?([\w-]+)/g)].map((m) => m[1]));
  for (const f of fs.readdirSync(path.join(site, 'docs')).map((n) => path.join(site, 'docs', n))) {
    const html = fs.readFileSync(f, 'utf8').replace(/<style[\s\S]*?<\/style>/g, '');
    for (const [, to] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^https?:/.test(to)) continue;
      const [p, hash] = to.split('#'), at = p ? path.resolve(path.dirname(f), p) : f;
      const file = [at, at + '.html', path.join(at, 'index.html')].find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
      assert.ok(file, `${path.basename(f)}: ${to}`);
      if (hash) assert.ok(ids(file).has(decodeURIComponent(hash)), `${path.basename(f)}: ${to}`);
    }
  }
});

test('the search on the docs page only offers parts that exist', () => {
  const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '../site/docs');
  const page = (n) => fs.readFileSync(path.join(dir, `${n}.html`), 'utf8');
  const { guides, want } = JSON.parse(page('index').match(/id="d-index">([\s\S]*?)<\/script>/)[1]);
  assert.equal(guides.length, 9); assert.equal(want.length, 8);
  const all = [...want.map(([to]) => to), ...guides.flatMap(([n, , , parts]) => parts.map(([id]) => `${n}#${id}`))];
  for (const to of all) { const [n, id] = to.split('#'); assert.ok(page(n).includes(`id="${id}"`), `${to} is missing`); }
  for (const g of guides) assert.ok(!/[<>]/.test(g.flat(3).join('')), `${g[0]} has markup in its search text`);
});
