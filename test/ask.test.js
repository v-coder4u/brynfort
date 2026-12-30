const test = require('node:test');
const assert = require('node:assert');
const Ask = require('../lib/ask.js');
const { answer, suggestions } = Ask;

const MB = 2 ** 20, GB = 2 ** 30, NOW = 1_800_000_000_000;
const leakTrend = { kind: 'leak', slope: 29, span: 30, toCapMin: 25, say: 'It has grown a steady 29 MB/min over the last 30 min without levelling off: most likely a memory leak.' };
function snap(over = {}) {
  return {
    t: NOW, thresholds: { warnFreePct: 25, criticalFreePct: 12, warnMinutes: 20, criticalMinutes: 5 },
    mem: { total: 16 * GB, used: 13 * GB, freePct: 21, swapUsed: 3 * GB, swapIO: { perSec: 9 * MB, secs: 60 } },
    cpu: { avg: 37 }, forecast: { minutesLeft: 14 }, disk: { avail: 103 * GB, total: 494 * GB },
    groups: [{ name: 'macOS + other apps', rss: 2.8 * GB, count: 410 }, { name: 'Claude Code', rss: 2.3 * GB, count: 2 }, { name: 'Chrome', rss: 2.1 * GB, count: 30 }, { name: 'Next.js', rss: 1.3 * GB, count: 1 }],
    top: [
      { pid: 53110, name: 'next-server', group: 'Next.js', rss: 1.3 * GB, ports: ['3000'], mine: true, trend: leakTrend, growth: 31 },
      { pid: 611, name: 'Google Chrome Helper', group: 'Chrome', rss: 690 * MB, mine: true },
      { pid: 41210, name: 'claude', group: 'Claude Code', rss: 1.7 * GB, mine: true, trend: { ...leakTrend, slope: 22 } },
    ],
    services: [
      { id: 'web', name: 'shop-web (Next.js)', label: 'web', port: 3000, capMb: 2048, running: true, managed: true, rss: 1.3 * GB, pids: [53110], trend: leakTrend },
      { id: 'api', name: 'shop-api (Spring Boot)', label: 'api', port: 8080, capMb: 1024, running: true, managed: true, rss: 1.45 * GB, pids: [52001], trend: { kind: 'settled', say: 'levelled off' } },
      { id: 'admin', name: 'admin (Next.js)', label: 'admin', port: 3001, capMb: 1536, running: false, managed: false, rss: 0, pids: [] },
    ],
    detected: [], profiles: [{ id: 'p1', name: 'API + web', services: ['api', 'web'] }],
    claude: [{ pid: 41210, cwd: '/Users/someone/code/shop', rss: 1.7 * GB, idleMin: 0 }, { pid: 39877, cwd: '/Users/someone/code/shop/api', rss: 640 * MB, idleMin: 180 }],
    agents: [], orphans: [{ pid: 9, rss: 400 * MB }],
    leaks: [{ pid: 53110, name: 'next-server', group: 'Next.js', rss: 1.3 * GB, trend: leakTrend, growth: 31 }, { pid: 41210, name: 'claude', group: 'Claude Code', rss: 1.7 * GB, growth: 22 }],
    events: [{ t: NOW - 47 * 60000, kind: 'claude', title: 'Claude session ended (~/code/shop/web)', likely: true, why: { summary: 'shop-api started (+1.4 GB)', advice: ['Type /compact in the biggest session.'] } }],
    ...over,
  };
}
const caches = [
  { kind: 'Gradle caches', path: '/Users/someone/.gradle/caches', project: '~', size: 2.3 * GB, cost: 'download', what: 'Libraries Gradle downloaded.', after: 'The next build downloads them again.' },
  { kind: 'Vite dependency cache', path: '/Users/someone/code/shop/web/node_modules/.vite', project: 'shop/web', size: 96 * MB, cost: 'safe', what: 'Pre-bundled packages.' },
];
const ask = (q, over, ctx = {}) => answer(q, { d: snap(over), caches, secTotal: null, mac: true, ...ctx });
const acts = (r) => r.acts.map((a) => a.act.do);

test('an empty question has no answer; one before the first reading says so', () => {
  assert.equal(ask(''), null);
  assert.match(answer('why slow', { d: null }).say, /first readings/);
});

test('"why is my Mac slow?" is the answer of lib/diagnose.js: what was measured, the cause, a button', () => {
  const r = ask('Why is my Mac so slow?');
  assert.equal(r.tone, 'warn'); assert.equal(r.why, true);
  assert.match(r.say, /^Your Mac is short of memory/);
  const text = r.lines.map((l) => l.text).join(' | ');
  assert.match(text, /Measured: 21% of memory is free and 9 MB a second is being moved to and from the disk/);
  assert.match(text, /Possible cause: .*Claude Code \(2\.3 GB\)/); assert.doesNotMatch(text, /other apps/); // nothing was seen growing by a known amount
  assert.match(text, /Not the cause: the processor \(37%\) and disk space \(103 GB free\)/);
  // a server that grew by a known amount is named, with its button
  const g = ask('Why is it slow?', { services: [{ ...snap().services[0], trend: { ...leakTrend, grew: 870 * MB } }] });
  assert.match(g.lines[1].text, /^Likely cause: shop-web \(Next\.js\) grew by 870 MB in 30 min/); assert.equal(g.acts[0].act.do, 'restart'); assert.match(g.lines[1].sub, /up to about 1\.3 GB/);
});

test('"why is memory tight?" names the level, the biggest apps and the leak', () => {
  const r = ask('Why is memory tight?'), text = r.lines.map((l) => l.text).join(' | ');
  assert.match(r.say, /getting tight/); assert.match(r.say, /14 min/);
  assert.match(text, /Claude Code 2\.3 GB/); assert.doesNotMatch(text, /other apps/); assert.match(text, /shop-web \(Next\.js\) is leaking/);
  assert.match(text, /moved to and from the disk: 9 MB a second/); assert.ok(acts(r).includes('restart'));
});

test('with plenty free, a slow Mac is not blamed on memory', () => {
  const r = ask('my computer is sluggish', { mem: { total: 16 * GB, used: 6 * GB, freePct: 60, swapUsed: 0, swapIO: { perSec: 0, secs: 60 } }, forecast: { minutesLeft: null }, services: [], leaks: [], claude: [], orphans: [] });
  assert.equal(r.tone, 'ok'); assert.equal(r.say, 'Nothing I can measure explains it.');
  assert.ok(r.lines.some((l) => /^Not the cause: memory \(60% free/.test(l.text)));
});

test('"what can I close?" puts the biggest win first and every item has a button', () => {
  const r = ask('what can I close?');
  assert.match(r.lines[0].text, /shop-web/);
  assert.ok(r.lines.some((l) => /idle 3 h/.test(l.text)));
  assert.ok(acts(r).includes('free')); // leftovers
  assert.ok(r.acts.length >= r.lines.length - 1);
});

test('a cache by name: what clearing costs, and a Clear button for that one', () => {
  const r = ask('is it safe to clear gradle?');
  assert.match(r.say, /^Gradle caches: Safe, but the next install downloads it again/);
  const clear = r.acts.find((a) => a.act.do === 'clear');
  assert.equal(clear.act.i, 0); assert.equal(clear.danger, true);
  assert.match(ask('clear the vite cache').say, /^Vite dependency cache: Safe to clear/);
  assert.match(ask('can I delete pnpm store').say, /doesn't see a cache called "pnpm store"/);
  assert.match(ask('caches').say, /disk space, not memory/);
  assert.match(answer('caches', { d: snap(), caches: null }).say, /still measuring/);
});

test('a cache with advice: Ask says the same as the cache list', () => {
  const list = [{ ...caches[0], kind: 'Maven repository', path: '/m2', advice: { verdict: 'keep', label: 'Keep', why: 'It can hold your own libraries.' } }, { ...caches[1], advice: { verdict: 'clear', label: 'OK to clear', why: 'Comes back on its own.' } }];
  assert.match(ask('is it safe to clear maven?', {}, { caches: list }).say, /^Maven repository: Keep\. It can hold/);
  assert.match(ask('which caches can I clear?', {}, { caches: list }).lines[0].text, /^OK to clear: Vite dependency cache/);
});

test('leaks name the leaking server with its reason; levelled-off servers are not leaks', () => {
  const r = ask('anything leaking?');
  assert.match(r.say, /shop-web \(Next\.js\) is leaking/);
  assert.ok(r.lines.some((l) => l.sub === leakTrend.say));
  const calm = ask('is anything leaking', { services: [snap().services[1]], leaks: [] });
  assert.equal(calm.say, 'Nothing is leaking.'); assert.match(calm.lines[0].text, /levelled off/);
});

test('a coding agent session growing is never listed as a leak', () => {
  const r = ask('what is leaking');
  assert.ok(!r.lines.some((l) => /^claude/.test(l.text)));
});

test('ports, crashes, disk, security and agents', () => {
  assert.match(ask("what's on port 3000?").say, /shop-web \(Next\.js\) is on port 3000/);
  assert.ok(acts(ask('localhost:3000')).includes('open'));
  assert.match(ask('port 9999').say, /Nothing Brynfort can see/);
  assert.match(ask('what crashed?').say, /Claude session ended 47 min ago, most likely because memory ran out/);
  assert.match(ask('how much disk space do I have').say, /103 GB free of 494 GB/);
  assert.match(ask('am I hacked').say, /hasn't checked yet/);
  assert.match(ask('any malware?', {}, { secTotal: 2 }).say, /2 things to look at/);
  assert.match(ask('claude sessions').say, /2 sessions using/);
});

test('start, stop and restart offer a button; they never act on their own', () => {
  const s = ask('start api + web');
  assert.match(s.say, /Start the "API \+ web" profile/); assert.deepEqual(acts(s), ['profile']); assert.equal(s.auto, undefined);
  assert.match(ask('start admin').say, /Start admin \(Next\.js\)\?/);
  assert.match(ask('start web').say, /already running/);
  assert.match(ask('restart web').say, /Restart shop-web/);
  const st = ask('stop chrome helper');
  assert.match(st.say, /Stop Google Chrome Helper\?/); assert.equal(st.acts[0].danger, true);
  assert.match(ask('start banana').say, /doesn't have a saved server or profile called "banana"/);
});

test('words Brynfort uses are explained; questions about now are not mistaken for them', () => {
  assert.match(ask('what is swap?').say, /^Swap \(moved to disk\)\./);
  assert.match(ask('what does compressed mean').say, /Squeezed to fit/);
  assert.match(ask('explain cache').lines[0].text, /disk space, not memory/);
  assert.match(ask('what is a memory leak').say, /Memory leak/);
  // the ? on each Overview card
  const parts = ask('What do the memory parts mean?');
  assert.equal(parts.say, 'Where your memory is.'); assert.equal(parts.lines.length, 6); assert.match(parts.lines[5].text, /^Available/);
  assert.match(ask('What does disk space have to do with memory?').say, /^Disk space and memory/);
  assert.match(ask('What is the processor?').say, /^Processor/);
  assert.match(ask('what is using my memory').say, /Memory is getting tight/); // not the glossary
  assert.match(ask('what is leaking').say, /is leaking/);
});

test('page names open the page; anything unknown gets help', () => {
  const r = ask('go to caches');
  assert.deepEqual(r.auto, { do: 'go', page: 'caches' });
  assert.deepEqual(ask('open settings').auto, { do: 'settings' });
  assert.match(ask('chrome').say, /Chrome is using 2\.1 GB, 13%/);
  assert.equal(ask('flibbertigibbet').help, true);
});

test('suggestions start with what is going on', () => {
  const s = suggestions({ d: snap() });
  assert.equal(s[0], 'Why is memory tight?');
  assert.ok(s.includes('What is leaking?')); assert.ok(s.includes('What crashed?'));
  assert.ok(s.length <= 5);
  assert.equal(suggestions({ d: null })[0], 'Why is my Mac slow?');
});

test('every question on the menu gets a real answer, filled in with this machine\'s own names', () => {
  const ctx = { d: snap(), caches, secTotal: null, mac: true };
  const { catalog, related } = require('../lib/ask.js');
  const groups = catalog(ctx), all = groups.flatMap((g) => g.qs);
  assert.ok(all.includes('Restart shop-web') && all.includes('Start admin') && all.includes('Start API + web'), all.join(' | '));
  assert.ok(all.includes('What is on port 3000?') && all.includes('Is it safe to clear Gradle?'), all.join(' | '));
  for (const q of all) {
    const r = answer(q, ctx);
    assert.ok(r && !r.help, `"${q}" got the help answer`);
  }
  assert.match(answer('How much memory is Chrome using?', ctx).say, /^Chrome is using/);
  assert.match(answer('Is my Mac safe?', ctx).say, /hasn't checked yet/);
  assert.match(answer('What is kept by the system?', ctx).say, /Kept by the system/);
  // nothing matched: the help answer, and the menu questions that share a word
  assert.equal(answer('flibbertigibbet', ctx).help, true);
  assert.ok(related('restart', ctx).includes('Restart shop-web'));
  assert.deepEqual(related('', ctx), []);
});

test('what commands cost: the list, one command, and nothing measured yet', () => {
  const MB = 2 ** 20, total = 8 * 2 ** 30;
  const d = { mem: { total, used: total * 0.7, freePct: 30 }, thresholds: { warnFreePct: 25, criticalFreePct: 12 }, claude: [], agents: [], services: [], detected: [], groups: [], orphans: [],
    costs: [{ key: 'npm run build', where: '~/code/web', mb: 1900, typical: 1700, runs: 4, counted: 3, secs: 60, lastT: Date.now() }, { key: 'pytest', where: '~/code/ml', mb: 300, typical: 280, runs: 2, counted: 2, secs: 9, lastT: Date.now() }] };
  const a = (q, dd = d) => Ask.answer(q, { d: dd });
  assert.match(a('What do my commands cost?').say, /^2 commands measured; 1 wouldn't fit right now/);
  const one = a('Can I run npm run build now?');
  assert.match(one.say, /^npm run build needed up to 1\.86 GB \(usually 1\.66 GB, 4 runs\)\. With 2\.4 GB available, it would leave about 7% free/);
  assert.equal(one.tone, 'bad'); assert.equal(one.acts[0].act.do, 'ask');
  assert.match(a('how much memory does pytest need').say, /fits now/);
  assert.match(a('what do my commands cost', { ...d, costs: [] }).say, /^Nothing measured yet/);
  assert.ok(Ask.catalog({ d }).some((g) => g.qs.includes('Can I run npm run build now?')));
});

test('the new pages open by name', () => {
  const d = { mem: { total: 8 * 2 ** 30, used: 2 ** 32, freePct: 50 }, claude: [], services: [], detected: [], groups: [], orphans: [] };
  for (const [q, page, say] of [['open ports', 'ports', 'Ports'], ['go to docker', 'stacks', 'Stacks'], ['open databases', 'stacks', 'Stacks'], ['show history', 'history', 'History'], ['open learned', 'history', 'History'], ['open suggestions', 'history', 'History']]) {
    const a = answer(q, { d }); assert.equal(a.auto.page, page, q); assert.equal(a.say, `Opening ${say}.`);
  }
});
