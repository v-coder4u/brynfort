'use strict';
// What search engines and screen readers need, on every page of the website.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const SITE = path.join(__dirname, '..', 'site'), read = (f) => fs.readFileSync(path.join(SITE, f), 'utf8');
const pages = ['.', 'blog', 'docs', 'fix'].flatMap((d) => fs.readdirSync(path.join(SITE, d)).filter((f) => f.endsWith('.html')).map((f) => path.posix.join(d, f))).filter((f) => f !== '404.html');
const address = (f) => 'https://brynfort.com/' + f.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const one = (s, re) => { const m = re.exec(s); return m ? text(m[1]) : ''; };
const hidden = (s) => /<meta name="robots" content="[^"]*noindex/.test(s);
const bare = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
const check = (name, fn) => test(name, () => { const bad = []; for (const f of pages) for (const b of fn(read(f), f)) bad.push(`${f}: ${b}`); assert.deepStrictEqual(bad, []); });

check('a title, a description and one main heading', (s) => {
  if (hidden(s)) return []; const bad = [], t = one(s, /<title>([\s\S]*?)<\/title>/), d = one(s, /<meta name="description" content="([^"]*)"/), h = bare(s).match(/<h1\b/g) || [];
  if (t.length < 15 || t.length > 70) bad.push(`the title has ${t.length} letters`); if (d.length < 70 || d.length > 165) bad.push(`the description has ${d.length} letters`); if (h.length !== 1) bad.push(`${h.length} main headings`); return bad;
});
test('no two pages share a title or a description', () => {
  for (const re of [/<title>([\s\S]*?)<\/title>/, /<meta name="description" content="([^"]*)"/]) { const seen = new Map(); for (const f of pages) { const v = one(read(f), re); assert.ok(!seen.has(v), `${f} and ${seen.get(v)}: ${v}`); seen.set(v, f); } }
});
check('its own address, and a picture for sharing', (s, f) => { if (hidden(s)) return []; const c = one(s, /<link rel="canonical" href="([^"]*)"/), bad = c === address(f) ? [] : [`canonical is "${c}"`]; if (!/<meta property="og:image" content="https:\/\/brynfort\.com\//.test(s)) bad.push('no og:image'); return bad; });
check('every picture has a description and a size', (s) => (bare(s).match(/<img\b[^>]*>/g) || []).filter((i) => !i.includes('id="zoomImg"') && (!/\balt="/.test(i) || !/\bwidth="/.test(i) || !/\bheight="/.test(i))).map((i) => i.slice(0, 120)));
check('structured data can be read', (s) => [...s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(([, j]) => { try { JSON.parse(j); return []; } catch (e) { return [e.message]; } }));
check('headings never skip a level', (s) => { let was = 0; const bad = []; for (const [, n, h] of bare(s).matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)) { if (was && +n > was + 1) bad.push(`h${was} then h${n}: ${text(h).slice(0, 50)}`); was = +n; } return bad; });
check('links inside the site lead somewhere', (s, f) => [...bare(s).matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((h) => !/^(https?:|mailto:|data:)/.test(h) || h.startsWith('https://brynfort.com')).flatMap((h) => {
  const u = new URL(h, address(f)), p = decodeURIComponent(u.pathname), file = [p + 'index.html', p + '.html', p].map((x) => path.join(SITE, x)).find((x) => fs.existsSync(x) && fs.statSync(x).isFile()); if (!file) return [`no page ${h}`];
  const id = decodeURIComponent(u.hash.slice(1)); return id && id !== 'top' && !id.includes('=') && file.endsWith('.html') && !fs.readFileSync(file, 'utf8').includes(`id="${id}"`) ? [`no place ${h}`] : [];
}));
test('the sitemap names every page that may be found, and only those', () => { const has = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort(), want = pages.filter((f) => !hidden(read(f))).map(address).sort(); assert.deepStrictEqual(has, want); });
test('every picture in the sitemap exists', () => { for (const [, u] of read('sitemap.xml').matchAll(/<image:loc>https:\/\/brynfort\.com\/([^<]+)<\/image:loc>/g)) assert.ok(fs.existsSync(path.join(SITE, u)), u); });
test('every picture a page shows is in the website', () => { for (const f of pages) for (const [, u] of read(f).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(?:img|source)\b[^>]*?\s(?:src|srcset)="([^"\s]+)/g)) { if (/^(https?:|data:)/.test(u)) continue; const p = u.split(/[?#]/)[0]; assert.ok(fs.existsSync(p.startsWith('/') ? path.join(SITE, p) : path.join(SITE, path.dirname(f), p)), `${f}: ${u}`); } });
