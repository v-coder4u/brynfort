// The homepage's search data says what the page says, and the demo's made-up numbers stay out of its outline.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const page = fs.readFileSync(path.join(__dirname, '../site/index.html'), 'utf8');
const plain = (x) => x.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const graph = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((g) => g['@graph'])['@graph'];
const of = (type) => graph.find((n) => n['@type'] === type);

test('every question on the page is in the search data, word for word, and no other', () => {
  const shown = [...page.slice(page.indexOf('id="faq"'), page.indexOf('<!-- blog:start -->')).matchAll(/<summary>([\s\S]*?)<\/summary><div class="qa-a"><p>([\s\S]*?)<\/p><div class="qa-v" aria-hidden="true"/g)].map((m) => [plain(m[1]), plain(m[2])]);
  assert.strictEqual(shown.length, page.split('name="faq"').length - 1); assert.ok(shown.length > 10);
  assert.deepStrictEqual(of('FAQPage').mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), shown);
});
test('the app is described with the sentence visitors read first', () => assert.strictEqual(of('SoftwareApplication').description, plain(/<p class="lede">([\s\S]*?)<\/p>/.exec(page)[1])));
test('the outline has one h1, skips no level, and leaves the demo out', () => {
  const demo = page.slice(page.indexOf('<figure class="dw"'), page.indexOf('</figure>', page.indexOf('<figure class="dw"')));
  assert.doesNotMatch(demo, /<h[1-6][ >]/); assert.match(page, /id="heroVisual" data-nosnippet/);
  const levels = [...page.slice(page.indexOf('<body')).matchAll(/<h([1-6])[ >]/g)].map((m) => +m[1]);
  assert.strictEqual(levels.filter((l) => l === 1).length, 1); levels.forEach((l, i) => assert.ok(!i || l <= levels[i - 1] + 1, `h${levels[i - 1]} is followed by h${l}`));
});
test('the questions on the How it works page are in its search data, word for word', () => {
  const how = fs.readFileSync(path.join(__dirname, '../site/how.html'), 'utf8'), data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(how)[1])['@graph'].find((n) => n['@type'] === 'FAQPage');
  const shown = [...how.slice(how.indexOf('id="how-faq"')).matchAll(/<summary>([\s\S]*?)<\/summary><div class="qa-a"><p>([\s\S]*?)<\/p><div class="qa-v" aria-hidden="true"/g)].map((m) => [plain(m[1]), plain(m[2])]);
  assert.strictEqual(shown.length, how.split('name="how-faq"').length - 1); assert.ok(shown.length > 4); assert.deepStrictEqual(data.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), shown);
});
