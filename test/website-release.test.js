'use strict';
// The version a visitor or a search engine reads is the published one, everywhere on the website.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const R = require('../tools/site-release.js'), read = (f) => fs.readFileSync(path.join(R.SITE, f), 'utf8');
const list = JSON.parse(read('releases.json')), top = list[0];
const graph = (f) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read(f))[1])['@graph'];

test('every place names the newest version in the list', () => {
  assert.deepStrictEqual(R.problems(list), []);
  for (const [f, s] of Object.entries(R.write(list, read))) assert.ok(s === read(f), `${f}: run node tools/site-release.js`);
  for (const f of ['index.html', 'about.html', 'releases.html']) assert.ok(read(f).includes(`<span data-release><b>${top.version}</b>`), `${f}: in the text, not only in the data`);
  assert.equal(graph('index.html').find((n) => n['@type'] === 'SoftwareApplication').softwareVersion, top.version);
  for (const r of list) assert.ok(read('releases.html').includes(`id="v${r.version}"`), r.version);
});
test('the website is never ahead of the code', () => assert.ok(!R.newer(top.version, require('../package.json').version)));
test('a prerelease, a missing date or the wrong order is refused', () => {
  const ok = { version: '1.0.0', date: '2027-01-01', notes: ['x'] };
  assert.deepStrictEqual(R.problems([ok]), []);
  for (const bad of [[], [{ ...ok, version: '1.0.0-beta.1' }], [{ ...ok, date: '' }], [{ ...ok, notes: [] }], [{ ...ok, version: '0.9.0' }, ok], [ok, ok], [ok, { ...ok, version: '0.9.0', date: '2027-01-02' }]]) assert.ok(R.problems(bad).length, JSON.stringify(bad));
  assert.ok(R.newer('0.10.0', '0.9.9') && !R.newer('0.9.9', '0.10.0') && !R.newer('1.0.0', '1.0.0'));
});
test('a version that npm or GitHub sees differently is reported', () => {
  const l = [{ version: '1.1.0', date: '2027-01-02' }, { version: '1.0.0', date: '2027-01-01' }], p = { npm: '1.1.0', github: '1.1.0', versions: { '1.1.0': '2027-01-02', '1.0.0': '2027-01-01' } };
  assert.deepStrictEqual(R.differences(l, p), []);
  for (const q of [{ npm: '1.2.0' }, { github: '1.0.0' }, { versions: { '1.1.0': '2027-01-02' } }, { versions: { ...p.versions, '1.0.5': '2027-01-01' } }, { versions: { ...p.versions, '1.0.0': '2026-01-01' } }]) assert.equal(R.differences(l, { ...p, ...q }).length, 1, JSON.stringify(q));
});
test('a page that lost its version place is an error, not skipped', () => assert.throws(() => R.write(list, (f) => read(f).replace('data-release', 'data-x')), /0 places/));
test('the list itself is not served', () => assert.ok(read('.assetsignore').split('\n').includes('releases.json')));
test('the pages describe one organisation, one program and one maker', () => {
  const nodes = ['index.html', 'about.html', 'releases.html'].flatMap(graph), known = new Set(nodes.filter((n) => n['@id']).map((n) => n['@id'])), refs = [];
  const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (x['@id'] && Object.keys(x).length === 1) refs.push(x['@id']); Object.values(x).forEach(walk); } }; walk(nodes);
  assert.ok(refs.length >= 8); for (const r of refs) assert.ok(known.has(r), `${r} isn't described anywhere`);
  for (const t of ['Organization', 'SoftwareApplication', 'Person', 'WebSite']) assert.equal(new Set(nodes.filter((n) => n['@type'] === t).map((n) => n['@id'])).size, 1, t);
  const org = nodes.filter((n) => n['@type'] === 'Organization'); assert.ok(org.every((n) => n.name === 'Brynfort' && n.url === 'https://brynfort.com/'));
  assert.ok(!/aggregateRating|"review"|Brainfort/.test(JSON.stringify(nodes)));
});
const everywhere = () => ['.', 'blog', 'docs', 'fix'].flatMap((d) => fs.readdirSync(path.join(R.SITE, d)).filter((f) => f.endsWith('.html') && f !== '404.html').map((f) => path.posix.join(d, f)))
  .map((f) => [f, [...read(f).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]))]);
const nodesIn = (x) => (Array.isArray(x) ? x.flatMap(nodesIn) : x && typeof x === 'object' ? [x, ...Object.values(x).flatMap(nodesIn)] : []);
test('every page means the same organisation and the same maker', () => {
  for (const [f, ld] of everywhere()) for (const n of nodesIn(ld)) {
    if (n['@type'] === 'Organization') { assert.equal(n['@id'], 'https://brynfort.com/#org', f); assert.equal(n.name, 'Brynfort', f); assert.equal(n.url, 'https://brynfort.com/', f); if (f !== 'index.html') assert.ok(!n.logo, `${f}: the logo is described on the home page only`); }
    if (n['@type'] === 'Person') { assert.equal(n['@id'], 'https://brynfort.com/about#founder', f); assert.ok(read(f).replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, '').includes(n.name), `${f}: names a person that the page doesn't show`); }
  }
});
test('the sitemap gives the date the page gives', () => {
  const map = Object.fromEntries([...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)/g)].map((m) => [m[1], m[2]])); let n = 0;
  for (const [f, ld] of everywhere()) { const d = nodesIn(ld).find((x) => x.dateModified && (x.mainEntityOfPage || x['@type'] === 'TechArticle') && !f.endsWith('blog/index.html')); if (!d) continue; n++; assert.equal(map['https://brynfort.com/' + f.replace(/\.html$/, '').replace(/^\.\//, '')], d.dateModified, f); }
  assert.ok(n > 60, `${n} pages with a date`);
});
