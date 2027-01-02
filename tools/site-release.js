#!/usr/bin/env node
'use strict';
// site/releases.json is the one list of published versions. Every place on the website that names a version is written from it.
// After a release is out: add it at the top of the list, then run `node tools/site-release.js --npm` (is it really the latest
// on npm and GitHub?) and `node tools/site-release.js` (write the pages). `--check` only reports old pages; it needs no network.
const fs = require('node:fs');
const path = require('node:path');
const SITE = path.join(__dirname, '..', 'site');
const REPO = 'https://github.com/v-coder4u/brynfort';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const long = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };

function problems(list) {
  const bad = [];
  if (!Array.isArray(list) || !list.length) return ['the list is empty'];
  list.forEach((r, i) => {
    if (!/^\d+\.\d+\.\d+$/.test(r.version)) return bad.push(`${r.version}: not a stable version`);
    if (!/^\d{4}-\d\d-\d\d$/.test(r.date) || Number.isNaN(Date.parse(r.date))) bad.push(`${r.version}: no date`);
    if (!r.notes?.length) bad.push(`${r.version}: no notes`);
    if (i && (!newer(list[i - 1].version, r.version) || list[i - 1].date < r.date)) bad.push(`${r.version}: not in order, newest first`);
  });
  return bad;
}
const row = (r) => `<h3 id="v${r.version}">${r.version} <small>· <time datetime="${r.date}">${long(r.date)}</time></small></h3>
<ul>
${r.notes.map((n) => `<li>${esc(n)}</li>`).join('\n')}
</ul>${r.github === false ? '' : `\n<p><a href="${REPO}/releases/tag/v${r.version}">Full notes for ${r.version} on GitHub</a></p>`}`;

// what each file should say; a place that is missing is an error, not something to skip
function write(list, read) {
  const top = list[0], out = {};
  const put = (file, re, to) => { const s = out[file] ?? read(file), n = [...s.matchAll(new RegExp(re.source, 'g'))].length; if (n !== 1) throw new Error(`${file}: ${n} places for ${re}`); out[file] = s.replace(re, (...m) => m[1] + to + m[2]); };
  const line = `${top.version}</b>, <time datetime="${top.date}">${long(top.date)}</time>`;
  put('index.html', /("softwareVersion": ")[^"]*(")/, top.version);
  for (const f of ['index.html', 'about.html', 'releases.html']) put(f, /(<span data-release><b>)[\s\S]*?(<\/span>)/, line);
  put('releases.html', /(<!-- latest -->\n)[\s\S]*?(\n<!-- \/latest -->)/, row(top));
  put('releases.html', /(<!-- older -->\n)[\s\S]*?(\n<!-- \/older -->)/, list.slice(1).map(row).join('\n'));
  put('llms.txt', /(- Latest version: )[^\n]*(\n)/, `${top.version}, ${long(top.date)}. All versions: https://brynfort.com/releases`);
  put('sitemap.xml', /(<loc>https:\/\/brynfort\.com\/releases<\/loc><lastmod>)[^<]*(<)/, top.date);
  return out;
}
async function published(get = (u) => fetch(u, { signal: AbortSignal.timeout(15000) }).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); })) {
  const [npm, gh] = await Promise.all([get('https://registry.npmjs.org/brynfort'), get('https://api.github.com/repos/v-coder4u/brynfort/releases/latest')]);
  return { npm: npm['dist-tags'].latest, github: gh.tag_name.replace(/^v/, ''), versions: Object.fromEntries(Object.keys(npm.versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).map((v) => [v, npm.time[v].slice(0, 10)])) };
}
function differences(list, p) {
  const bad = [], top = list[0].version;
  if (p.npm !== top) bad.push(`npm's latest is ${p.npm}, the list says ${top}`);
  if (p.github !== top) bad.push(`GitHub's latest is ${p.github}, the list says ${top}`);
  for (const [v, d] of Object.entries(p.versions)) { const r = list.find((x) => x.version === v); if (!r) bad.push(`${v} is on npm, but not in the list`); else if (r.date !== d) bad.push(`${v}: published ${d}, the list says ${r.date}`); }
  for (const r of list) if (!p.versions[r.version]) bad.push(`${r.version} is in the list, but not on npm`);
  return bad;
}
module.exports = { SITE, newer, problems, write, differences };

if (require.main === module) (async () => {
  const read = (f) => fs.readFileSync(path.join(SITE, f), 'utf8'), list = JSON.parse(read('releases.json')), bad = problems(list);
  if (process.argv.includes('--npm') && !bad.length) bad.push(...differences(list, await published()));
  if (bad.length) { for (const b of bad) console.error(b); process.exitCode = 1; return; }
  if (process.argv.includes('--npm')) return console.log(`${list[0].version} is the latest on npm and GitHub, and the list is complete`);
  const check = process.argv.includes('--check');
  for (const [f, s] of Object.entries(write(list, read))) if (s !== read(f)) { console.log(`${check ? 'old version in' : 'updated'} ${f}`); if (check) process.exitCode = 1; else fs.writeFileSync(path.join(SITE, f), s); }
})().catch((e) => { console.error(e.message); process.exitCode = 1; });
