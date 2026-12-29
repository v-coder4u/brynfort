#!/usr/bin/env node
'use strict';
// Website pages carry a copy of their styles, so they can show after one request instead of two rounds of them.
// site/css/*.css stays the source. After changing it, run `node tools/site-css.js`; `--check` only reports old copies.
// A page names its files, in order: <style data-from="site article header">…</style>
const fs = require('node:fs');
const path = require('node:path');

const SITE = path.join(__dirname, '..', 'site');
const TAG = /<style data-from="([a-z -]+)">[\s\S]*?<\/style>/g;

function pages(dir = SITE) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    return f.isDirectory() ? pages(p) : f.name.endsWith('.html') ? [p] : [];
  });
}

function styles(names, fonts, site = SITE) {
  const css = names.map((n) => fs.readFileSync(path.join(site, 'css', `${n}.css`), 'utf8')).join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n').trim().replaceAll('url(../fonts/', `url(${fonts}`);
  if (css.includes('</') || /url\((?!"data:)(?!(\.\.\/|\/)?fonts\/)/.test(css)) throw new Error(`${names}: this can't be copied into a page`);
  return css;
}

function fill(html, page, site = SITE) {
  // the 404 page is shown at any address, so its paths start at the root
  const depth = path.relative(site, page).split(path.sep).length - 1;
  const fonts = path.basename(page) === '404.html' ? '/fonts/' : '../'.repeat(depth) + 'fonts/';
  return html.replace(TAG, (_, from) => `<style data-from="${from}">\n${styles(from.split(' '), fonts, site)}\n</style>`);
}

module.exports = { pages, fill, TAG };

if (require.main === module) {
  const check = process.argv.includes('--check');
  const old = pages().filter((p) => {
    const html = fs.readFileSync(p, 'utf8'), now = fill(html, p);
    if (now === html) return false;
    if (!check) fs.writeFileSync(p, now);
    return true;
  });
  for (const p of old) console.log(`${check ? 'old styles in' : 'updated'} ${path.relative(SITE, p)}`);
  if (check && old.length) process.exitCode = 1;
}
