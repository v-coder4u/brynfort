'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { pages, fill, TAG } = require('../tools/site-css.js');

test('every website page carries an up-to-date copy of its styles', () => {
  const all = pages();
  assert.ok(all.length > 40);
  for (const p of all) {
    const html = fs.readFileSync(p, 'utf8');
    assert.strictEqual((html.match(TAG) || []).length, 1, `${p}: one <style data-from>`);
    assert.ok(!html.includes('rel="stylesheet"'), `${p}: a style file is still loaded separately`);
    assert.ok(fill(html, p) === html, `${p}: run node tools/site-css.js`);
  }
});
