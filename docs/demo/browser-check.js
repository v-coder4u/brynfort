#!/usr/bin/env node
// Opens the dashboard (made-up data, demo-server.js) in a real Chrome and uses it: every page at desktop and phone width,
// the Network ranges, the theme, Settings. Fails on a script error, text that escaped its place, a page that doesn't show,
// or anything that sticks out of its card or runs into the next row (with much longer names than the demo's).
// The other tests read index.html; this one looks at it. No dependencies: it talks to Chrome directly. Needs Node 22+.
//   node docs/demo/browser-check.js [folder for screenshots]        CHROME=/path/to/chrome to pick one
// Chrome gets a throwaway profile and a mock keychain, so your own Chrome and your passwords are never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const OUT = process.argv[2] ? path.resolve(process.argv[2]) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); } };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
function findChrome() {
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  const all = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...(process.env.PATH || '').split(':').flatMap((d) => names.map((n) => path.join(d, n)))];
  return all.find((f) => f && fs.existsSync(f));
}

// Chrome's own debugging protocol over one WebSocket
async function connect(url) {
  const ws = new WebSocket(url), waiting = new Map(), listeners = []; let id = 0;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("couldn't connect to Chrome")); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); } else for (const f of listeners) f(m);
  };
  ws.onclose = () => { for (const w of waiting.values()) w.rej(new Error('Chrome closed')); };
  return { on: (f) => listeners.push(f), close: () => ws.close(),
    send: (method, params = {}, sessionId) => new Promise((res, rej) => { waiting.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); }) };
}

// runs in the page before its own code: folders, commands and roles as long as real ones get
const LONG = `(() => {
  const real = window.fetch, deep = '/private/tmp/cc-daemon-501/918b70c7/spare/Entire Desktop/startup/a-project-with-a-long-name/packages/dashboard';
  window.fetch = async (u, o) => {
    const r = await real(u, o); if (!String(u.url || u).includes('/api/stats')) return r;
    const d = await r.json(); d.roles = ['backend', 'agents', 'frontend'];
    for (const l of [d.claude, d.agents, d.detected]) for (const x of l || []) { x.cwd = deep; x.etime = '08-19:41:22'; }
    for (const x of d.services || []) x.cwd = deep;
    for (const x of d.ports || []) if (x.dir) x.dir = deep;
    for (const x of d.top || []) x.command = '/opt/homebrew/bin/node ' + deep + '/node_modules/.bin/next dev --turbo --port 3000 ' + deep;
    for (const e of d.events || []) e.why = { summary: 'omh (Next.js) started (+236 MB); Playwright browsers grew +223 MB (to 330 MB)', advice: ['Start only the servers you need at a time: a work profile does it in one click.'] };
    return new Response(JSON.stringify(d), { status: r.status, headers: r.headers });
  };
})()`;
// with ?hostile: every name, path, command and reason the server sends carries markup that would run or add an
// attribute if the page ever put it in as HTML. It must show as text: no [data-pwn] element, window.__pwn never set.
const HOSTILE = `(() => {
  if (location.search !== '?hostile') return;
  const P = (k) => 'Evil<img src=x data-pwn="' + k + '" onerror="window.__pwn=(window.__pwn||0)+1"><svg data-pwn="' + k + '" onload="window.__pwn=(window.__pwn||0)+1"></svg>\\' data-pwn=\\'' + k + '" data-pwn="' + k + '';
  const KEYS = /^(name|label|command|cmd|cwd|dir|title|path|file|shortFile|project|app|framework|text|sub|summary|why|reasons|what|comm|exe|team|say|detail|evidence|browser|profile|ext|url)$/;
  const taint = (v, k) => typeof v === 'string' ? (KEYS.test(k) ? v + P(k) : v) : Array.isArray(v) ? v.map((x) => taint(x, k)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, taint(x, kk)])) : v;
  const real = window.fetch;
  window.fetch = async (u, o) => {
    const r = await real(u, o); if (!String(u.url || u).includes('/api/') || !(r.headers.get('content-type') || '').includes('json')) return r;
    const d = taint(await r.json(), '');
    return new Response(JSON.stringify(d), { status: r.status, headers: r.headers });
  };
})()`;
// also in the page: what sticks out of a card or the sidebar, and what runs out of its table row
const LAYOUT = `(() => {
  const out = [], name = (e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '') + ' "' + (e.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '"';
  const held = (e, box) => { for (let p = e.parentElement; p; p = p.parentElement) { if (getComputedStyle(p).overflowX !== 'visible') return true; if (p === box) return false; } return false; }; // scrolled or cut on purpose
  const boxes = [...document.querySelectorAll('.page .card, .page .runway, .brief, .side')].filter((b) => b.getClientRects().length);
  for (const b of boxes) {
    const B = b.getBoundingClientRect();
    for (const e of b.querySelectorAll('*:not(svg *)')) {
      const r = e.getBoundingClientRect(); if (!r.width || !r.height || (r.right <= B.right + 1 && r.left >= B.left - 1) || held(e, b)) continue;
      out.push(name(e) + ' sticks out of ' + (b.id || b.className) + ' by ' + Math.round(Math.max(r.right - B.right, B.left - r.left)) + 'px'); break;
    }
  }
  for (const t of document.querySelectorAll('.page tr')) {
    if (!t.getClientRects().length) continue; const T = t.getBoundingClientRect();
    for (const e of t.querySelectorAll('td *')) { const r = document.createRange(); r.selectNodeContents(e); const R = r.getBoundingClientRect(); if (R.height && R.bottom > T.bottom + 2 && !held(e, t)) { out.push(name(e) + ' runs into the next row'); break; } }
  }
  return [...new Set(out)].slice(0, 8);
})()`;

async function main() {
  if (typeof WebSocket === 'undefined') throw new Error('needs Node 22 or newer');
  const chrome = findChrome(); if (!chrome) throw new Error('no Chrome found: set CHROME=/path/to/chrome');
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'brynfort-browser-')), port = await freePort(), kids = [];
  const problems = []; let where = 'loading', cdp;
  const problem = (m) => { const l = `${where}: ${m}`; if (!problems.includes(l)) { problems.push(l); console.log(`  ✖ ${l}`); } };
  try {
    kids.push(spawn(process.execPath, [path.join(__dirname, 'demo-server.js')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'ignore', 'inherit'] }));
    const base = `http://127.0.0.1:${port}`;
    await until('the demo server', () => fetch(base).then((r) => r.ok, () => false));
    const args = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--force-prefers-reduced-motion',
      ...(process.env.CI && process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank']; // CI machines often can't start Chrome's sandbox; it only opens our own page
    let said = ''; const c = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] }); kids.push(c);
    c.stderr.on('data', (d) => { said = (said + d).slice(-3000); });
    const active = path.join(profile, 'DevToolsActivePort');
    const [dport, dpath] = await until('Chrome', () => {
      if (c.exitCode != null) throw new Error(`Chrome didn't start:\n${said}`);
      const l = fs.existsSync(active) ? fs.readFileSync(active, 'utf8').split('\n') : []; return l.length >= 2 && l[1] ? l : null;
    }, 30000);
    cdp = await connect(`ws://127.0.0.1:${dport}${dpath}`);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const S = (m, p) => cdp.send(m, p, sessionId);
    cdp.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; problem(`script error: ${(d.exception?.description || d.text).split('\n').slice(0, 2).join(' ')}`); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problem(`console error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
    });
    const ev = async (expression) => {
      const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${where}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    const size = (width, height) => S('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    const shot = async (name) => { if (OUT) fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from((await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64')); };
    await S('Runtime.enable'); await S('Page.enable'); await S('Page.addScriptToEvaluateOnNewDocument', { source: LONG }); await S('Page.addScriptToEvaluateOnNewDocument', { source: HOSTILE });

    for (const [device, w, h] of [['desktop', 1440, 1000], ['small-window', 1340, 850], ['laptop', 1180, 800], ['phone', 390, 844]]) {
      await size(w, h);
      where = `${device}, loading`;
      await S('Page.navigate', { url: `${base}/?${device}` });
      await until('the first numbers', () => ev("document.readyState === 'complete' && typeof last !== 'undefined' && !!last"));
      const pages = await ev('Object.keys(PAGES)');
      if (pages.length < 9) problem(`only ${pages.length} pages`);
      for (const p of pages) {
        where = `${device}, ${p}`;
        await ev(`go(${JSON.stringify(p)})`); await sleep(700);
        const r = await ev(`(() => {
          // a page is display:contents (no box of its own): shown = not hidden, its height = what its cards cover
          const shown = [...document.querySelectorAll('.page')].filter((x) => !x.hidden && getComputedStyle(x).display !== 'none'), pg = shown[0];
          const cover = (el) => { const r = [...el.querySelectorAll('*')].map((c) => c.getBoundingClientRect()).filter((b) => b.width && b.height); return r.length ? Math.max(...r.map((b) => b.bottom)) - Math.min(...r.map((b) => b.top)) : 0; };
          const loose = [document.body, ...document.querySelectorAll('.page, .blk')].flatMap((x) => [...x.childNodes]).filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim().slice(0, 80));
          return { shown: shown.map((x) => x.dataset.page), height: pg ? cover(pg) : 0, loose, wide: document.documentElement.scrollWidth - innerWidth,
            bad: pg ? (pg.innerText.match(/.{0,30}\\b(undefined|NaN|\\[object Object\\])\\b.{0,30}/) || [])[0] || '' : '' };
        })()`);
        if (r.shown.join() !== p) problem(`shows ${r.shown.join(', ') || 'nothing'} instead`);
        if (r.height < 60) problem('the page is empty');
        for (const t of r.loose) problem(`text outside its place: "${t}"`);
        if (r.bad) problem(`a value is missing: "${r.bad}"`);
        if (r.wide > 1) problem(`${r.wide}px wider than the screen`);
        if (p === 'overview' && device !== 'phone') { const over = await ev('document.documentElement.scrollHeight - innerHeight'); if (over > 4) problem(`${over}px too tall for one screen`); }
        for (const x of await ev(LAYOUT)) problem(x);
        await shot(`${device}-${p}`);
      }
      console.log(`${device}: ${pages.length} pages`);
    }

    await size(1440, 1000); where = 'overview, network tile';
    await ev("go('overview')"); await sleep(300);
    const line = await ev("document.querySelector('#tiles a[href=\"#/network\"]').innerText.replace(/\\s+/g, ' ')");
    if (!/[\d.]+ [MG]B today Chrome: [\d.]+ [MG]B/.test(line)) problem(`says "${line}"`);
    where = 'overview, chart';
    const chart = await ev("(() => { const h = document.getElementById('chart').clientHeight, now = document.getElementById('keyMem').textContent; chartAt(5); const then = document.getElementById('keyTime').textContent; chartAt(null); return { h, now, then, after: document.getElementById('keyTime').textContent }; })()");
    if (chart.h < 120 || !/^\d+%$/.test(chart.now) || !/\d/.test(chart.then) || chart.after) problem(`reads ${JSON.stringify(chart)}`);
    await ev("document.querySelector('#tiles a[href=\"#/network\"]').click()"); await sleep(500);
    if (await ev('PAGE') !== 'network') problem("clicking the tile doesn't open the Network page");

    where = 'servers, one Java server'; await ev("go('servers')"); await sleep(300); // its heap is in its own row, the Java card has only the others
    const jv = await ev("(() => { const row = document.querySelector('[data-k=\"sv-api\"]'); row.open = true; const t = row.innerText; row.open = false; return { heap: /Java inside it/.test(t) && /Heap/.test(t) && /Thread dump/.test(t), others: [...document.querySelectorAll('#jvms details b:first-child')].map((b) => b.textContent).join(), act: document.getElementById('briefAct').innerText.trim() }; })()");
    if (!jv.heap || /shop-api/.test(jv.others) || !/Gradle build helper/.test(jv.others) || jv.act !== 'Restart it') problem(`shows ${JSON.stringify(jv)}`);
    where = 'disk, cache cards'; await ev("go('disk')"); await until('the caches', () => ev("!!document.querySelector('#caches .cg')"));
    const cg = await ev(`(() => { const n = _caches.length, all = () => [...document.querySelectorAll('#caches .cg')], at = () => all().filter((b) => !b.classList.contains('cg-small')).length;
      const few = at(), small = document.querySelector('.cg-small'); small && small.click(); const every = at(); document.querySelector('.cg-small')?.click();
      all()[0].click(); const open = document.getElementById('cgOpen').innerText, on = all().filter((b) => b.classList.contains('on')).length; all()[0].click();
      const side = document.querySelector('.dm-side'), over = side ? [...side.querySelectorAll('*')].some((x) => x.getBoundingClientRect().right > side.getBoundingClientRect().right + 2) : false;
      return { n, few, every, on, says: /If you clear it/.test(open), shut: !document.getElementById('cgOpen'), over }; })()`);
    if (cg.every !== cg.n || cg.few > cg.n || cg.on !== 1 || !cg.says || !cg.shut || cg.over) problem(`shows ${JSON.stringify(cg)}`);
    where = 'disk, the map'; // what's inside a big block can be picked, says what it is, and there's a way back to the list
    const dm = await ev(`(() => { const all = () => [...document.querySelectorAll('.dm-b')], list = () => /^Biggest you can free/.test(document.querySelector('.dm-side').innerText.trim()) && !document.querySelector('.dm-back');
      const first = list(), nest = document.querySelector('.dm-b.nest'), box = document.getElementById('dmMap').getBoundingClientRect(), out = all().filter((b) => { const r = b.getBoundingClientRect(); return r.right > box.right + 1 || r.bottom > box.bottom + 1; }).length;
      const i = all().findIndex((b) => b.classList.contains('in')); if (i < 0) return { first, nest: !!nest };
      const name = all()[i].getAttribute('aria-label').split(',')[0]; all()[i].click(); const side = document.querySelector('.dm-side').innerText, sel = document.querySelectorAll('.dm-b.sel').length;
      document.querySelector('.dm-back').click(); const back = list(), dims = () => document.querySelectorAll('.dm-b.dim').length, k = () => document.querySelector('.dm-bar button');
      k().click(); const lit = dims(), some = all().length > lit; k().click(); return { first, nest: !!nest, out, says: side.includes(name), sel, back, lit, some, undone: dims() === 0, go: !!document.querySelector('.dm-b .go') }; })()`);
    if (!dm.first || !dm.nest || dm.out || !dm.says || dm.sel !== 1 || !dm.back || !dm.lit || !dm.some || !dm.undone || !dm.go) problem(`shows ${JSON.stringify(dm)}`);
    // nothing growing and no Java: those cards go away instead of standing there empty
    where = 'servers, quiet'; await ev("go('servers')"); await sleep(300);
    const cards = await ev("(() => { const d = { ...last, leaks: [], orphans: [], jvms: [], events: [] }; render(d); const on = (i) => !!document.getElementById(i).getClientRects().length; return [on('sec-servers'), on('sec-ports'), on('sec-growing'), on('sec-jvm')].join(); })()");
    if (cards !== 'true,true,false,false') problem(`empty cards still show: ${cards}`);

    where = 'links to cards';
    for (const [name, page, card] of [['ports', 'servers', 'sec-ports'], ['caches', 'disk', 'sec-caches'], ['data', 'stacks', 'sec-stacks'], ['learned', 'history', 'sec-costs']]) {
      await ev("go('overview')"); await ev(`go('${name}')`); await sleep(900);
      const top = await ev(`document.getElementById('${card}').getBoundingClientRect().top`);
      if (await ev('PAGE') !== page || top < -5 || top > 900) problem(`"${name}" doesn't show its card (${Math.round(top)}px from the top)`);
    }

    // a drawing error leaves the first text standing: every kind of finding has to be there, one line each, and open
    where = 'Security lists';
    await ev("go('security')"); await until('the findings', () => ev("['security', 'secrets', 'fileScan'].every((i) => document.querySelectorAll(`#${i} .sr`).length > 2)"));
    if (await ev("innerWidth > 1000 && [...document.querySelectorAll('.sr > summary')].some((e) => e.getClientRects().length && e.offsetHeight > 72)")) problem('a finding takes more than its line');
    await ev("document.querySelectorAll('.sr, .sc-fold').forEach((d) => { d.open = true; })"); await sleep(300);
    for (const x of await ev(LAYOUT)) problem(`all open: ${x}`);

    where = 'Stacks list';
    // the menu says nothing until the whole list is known, and then at once the same number as the page
    const badge = "(document.querySelector('#sideLinks a[data-p=stacks] b')?.textContent || '')";
    if (await ev(`(() => { const s = window._stacks; window._stacks = null; renderSide(last); const t = ${badge}; window._stacks = s; return t; })()`)) problem('the menu counts before the stacks are read');
    if (await ev(`(() => { const s = window._stacks || { cards: [], others: [] }; window._stacks = { ...s, cards: [{ id: 'docker', name: 'Docker', found: true, on: true, lv: 'bad', say: 'x', ro: [], items: [] }] }; ROWS.dbs = [{ id: 'db-pg', name: 'Postgres', on: true, lv: 'warn', say: 'y' }]; renderStacks(window._stacks); const t = ${badge}; window._stacks = null; ROWS.dbs = null; return t; })()`) !== '2') problem("the menu isn't drawn again with the list");
    await ev("go('stacks')"); await until('the stacks', () => ev("document.querySelectorAll('#stackCards .stk').length > 3 && document.querySelectorAll('[data-row^=db-]').length === 3"));
    if (await ev("[...document.querySelectorAll('.stk-name')].some((e) => { const g = e.querySelector('svg, img'); return !g || (g.tagName === 'svg' && !g.querySelector('path, rect, circle, ellipse, use')); })")) problem('a row has no icon');
    for (const part of ['.stk-dot', '.stk-name', '.stk-say']) if (await ev(`new Set([...document.querySelectorAll('.stk-row > ${part}')].map((e) => Math.round(e.getBoundingClientRect().left))).size`) !== 1) problem(`${part} isn't in one column`);
    if (!await ev("(() => { const p = document.querySelector('.stk-part.on'), at = [...p.querySelectorAll('.stk')].map((e) => STK_ORDER.indexOf(e.dataset.row)), use = at.map((i) => [...ROWS.stacks, ...ROWS.dbs].find((x) => x.id === STK_ORDER[i]).use || 0); return use.length > 2 && use.every((u, i) => !i || u <= use[i - 1]); })()")) problem("what runs isn't first, with the most memory on top");
    if (await ev("document.querySelectorAll('[onclick^=toRow]').length !== document.querySelectorAll('.stk.warn, .stk.bad').length")) problem("the line at the top doesn't name everything that needs a look");
    if (+await ev(badge) !== await ev("document.querySelectorAll('.stk.warn, .stk.bad').length")) problem('the menu counts something else than the page');
    if (!/^Start with /.test(await ev("document.getElementById('briefSay').dataset.full"))) problem("the line at the top doesn't name the problem to start with");
    await ev("(() => { window._was = _stacks.cards; _stacks.cards = _was.map((c) => (['python', 'node'].includes(c.id) ? { ...c, on: false, lv: 'ok', say: 'Not running.' } : c)); renderStacks(_stacks); })()");
    if (await ev("(() => { const f = document.querySelector('.stk-off'); return !f || f.open || f.querySelectorAll('.stk.off').length !== 2 || document.querySelectorAll('[data-row=db-docker]').length > 0; })()")) problem("what doesn't run isn't one closed line"); await shot('stacks-not-running');
    await ev("document.querySelector('.stk-off').open = true"); await sleep(200); for (const x of await ev(LAYOUT)) problem(`not running, open: ${x}`); await ev("(() => { _stacks.cards = _was; STK_OPEN['not-running'] = false; renderStacks(_stacks); })()"); await sleep(200);
    await shot('stacks-list'); await size(390, 844); await sleep(400); for (const x of await ev(LAYOUT)) problem(`on a phone: ${x}`); await shot('stacks-list-phone'); await size(1440, 1000); await sleep(300);
    await ev("document.querySelector('[onclick^=toRow]').click()"); await sleep(500); if (await ev("document.querySelectorAll('.stk[open]').length") !== 1) problem("a name in the line at the top doesn't open its row");
    await ev("[...document.querySelectorAll('.stk')].forEach((d) => { if ('open' in d) d.open = true; })"); await sleep(300);
    if (await ev("[...document.querySelectorAll('.stk[open]')].some((e) => { const f = e.getBoundingClientRect(), h = e.querySelector('.stk-row').getBoundingClientRect(), t = e.querySelector('.stk-tabs')?.getBoundingClientRect(); return t && (Math.abs(t.top - h.bottom) > 1 || Math.abs(t.left - f.left) > 1 || Math.abs(t.right - f.right) > 1); })")) problem("an opened row's name and tabs aren't one head");
    if (await ev("[...document.querySelectorAll('.stk-tabs')].some((e) => e.querySelectorAll('[aria-pressed=true]').length !== 1 || [...e.parentNode.querySelectorAll('.stk-pane')].filter((p) => !p.hidden).length !== 1)")) problem('a row shows more or less than one tab');
    if (await ev("document.querySelectorAll('[data-row=db-pg] .db-tile, [data-row=db-redis] .db-tile').length") !== 8) problem("the Postgres and Redis rows don't show their four numbers each");
    if (await ev("document.querySelectorAll('[data-row=db-redis] .stk-brief, [data-row=db-redis] .nx').length") !== 2 || await ev("document.querySelectorAll('.stk.warn .nx, .stk.bad .nx').length") > 0) problem('the plain sentence or the next step is missing, or stands beside a warning');
    if (await ev("getComputedStyle(document.querySelector('[data-row=db-redis] .stk-mem')).visibility !== 'hidden' || getComputedStyle(document.querySelector('[data-row=docker] .stk-say')).visibility === 'hidden'")) problem('an open card says a thing twice, or a warning left its head');
    if (!await ev("document.querySelector('[data-row=db-pg] .db-note.warn')?.getClientRects().length")) problem('a problem waits behind a tab');
    await ev("document.querySelector('[data-row=db-redis] .nx button').click()"); if (await ev("document.querySelectorAll('[data-row=db-redis] .gd-t.look[open]').length") !== 1) problem("See how doesn't open its tip"); await ev("document.querySelectorAll('.gd-t').forEach((d) => { d.open = false; })"); await sleep(100);
    for (const [tab, name] of [['main', 'overview'], ['more', 'details'], ['log', 'log'], ['tips', 'smart settings']]) {
      where = `Stacks, ${name}`; await ev(`document.querySelectorAll('.stk-tabs [data-tab=${tab}]').forEach((b) => b.click())`);
      if (tab === 'log') { await until('the logs', () => ev("document.querySelectorAll('#stackCards .db-loglines').length === 3")); if (await ev("/ana@example|select \\* from/.test(document.querySelector('#stackCards').innerText)")) problem('a log shows SQL or a value from a table'); }
      if (tab === 'tips') { if (await ev("document.querySelectorAll('.gd').length") !== 11) problem('not each of the 11 rows has its smart settings'); if (await ev("[...document.querySelectorAll('.gd-t')].some((d) => d.open)")) problem('a tip is open before someone opens it'); await shot('stacks-tips-closed'); await ev("[...document.querySelectorAll('.gd-t')].forEach((d) => { d.open = true; })"); }
      await sleep(300); for (const x of await ev(LAYOUT)) problem(x); await shot(`stacks-${tab}`);
      await size(390, 844); await sleep(300); for (const x of await ev(LAYOUT)) problem(`on a phone: ${x}`); if (await ev('document.documentElement.scrollWidth - innerWidth') > 0) problem('wider than a phone'); await shot(`stacks-${tab}-phone`); await size(1440, 1000); await sleep(200);
    }

    // choosing a range has to last: the page refreshes itself every few seconds
    await size(1440, 1000); where = 'Network ranges';
    await ev("go('network')"); await until('the app table', () => ev("document.querySelectorAll('#useApps .sr').length > 0"));
    const total = () => ev("document.getElementById('useTotal').textContent"), today = await total();
    for (const range of ['week', 'yesterday']) {
      await ev(`document.querySelector('#useRange [data-r="${range}"]').click()`);
      if (await total() === today) problem(`${range} shows today's total`);
      for (let i = 0; i < 2; i++) { await ev('void (window.__seen = window._net)'); await until('the next refresh', () => ev('window._net !== window.__seen'), 20000); }
      const on = await ev("[...document.querySelectorAll('#useRange .on')].map((b) => b.dataset.r).join()");
      const right = await ev(`document.getElementById('useTotal').textContent === useBytes(_net.usage.${range}.down + _net.usage.${range}.up)`);
      if (on !== range || !right) problem(`"${range}" didn't last: the page went back to another range`);
    }
    if (await ev("getComputedStyle(document.querySelector('.use')).display") !== 'grid') problem('the data card has lost its styles');

    for (const [device, w, h] of [['desktop', 1440, 1000], ['phone', 390, 844]]) {
      await size(w, h); where = `${device}, Why is it slow?`;
      await ev("go('overview')"); await sleep(400);
      if (!await ev("(() => { const b = document.getElementById('whySlow').getBoundingClientRect(); return b.width > 60 && b.left >= 0 && b.right <= innerWidth; })()")) problem("the button isn't in sight");
      await ev("document.getElementById('whySlow').click()"); await sleep(500);
      const why = await ev("(() => { const a = document.getElementById('ask'), r = [...a.querySelectorAll('*')].map((x) => x.getBoundingClientRect()).filter((b) => b.width && b.height); return { text: a.innerText, shown: !a.hidden, over: r.some((b) => b.right > innerWidth + 1 || b.left < -1) }; })()");
      if (!why.shown || !/Measured:/.test(why.text) || !/(Likely|Possible) cause:|Nothing I can measure|nothing shows that it is slowing|too soon to say/i.test(why.text) || why.over || /undefined|NaN|\[object/.test(why.text)) problem(`shows ${JSON.stringify(why).slice(0, 400)}`);
      await shot(`${device}-why-is-it-slow`); await ev('closeAsk()');
      where = `${device}, What happened`;
      await ev("go('history')"); await until('what happened', () => ev("!document.getElementById('evBar').hidden && !document.getElementById('obsClear').hidden"));
      for (const k of ['app', 'server', 'update', 'gap', '']) {
        await ev(`document.querySelector('#evKinds [data-k="${k}"]').click()`); await sleep(200);
        const rows = await ev("[...document.querySelectorAll('#timelineList .tl-item')].map((x) => x.dataset.kind)");
        if (!rows.length || (k && rows.some((x) => x !== k))) problem(`the "${k || 'All'}" filter shows ${rows.join(', ') || 'nothing'}`);
        const tall = await ev("Math.max(...[...document.querySelectorAll('#timelineList .tl-item')].map((x) => x.offsetHeight))"); if (tall > 260) problem(`a row is ${tall} px high: a blank gap`);
        for (const x of await ev(LAYOUT)) problem(`${k || 'all'}: ${x}`);
        await shot(`${device}-happened-${k || 'all'}`);
      }
      await ev("document.querySelector('#ranges2 [data-r=\"all\"]').click()"); await sleep(700); await shot(`${device}-happened-14-days`);
      for (const x of await ev(LAYOUT)) problem(`14 days: ${x}`);
      await ev("document.querySelector('#ranges2 [data-r=\"24h\"]').click()");
    }
    await size(1440, 1000);

    where = 'theme';
    const bg = () => ev('getComputedStyle(document.body).backgroundColor');
    if (await bg() !== 'rgb(255, 255, 255)') problem(`the default isn't white: ${await bg()}`);
    await ev('cycleTheme()'); const dark = await bg();
    if (dark === 'rgb(255, 255, 255)') problem('the button gives no dark mode');
    await S('Page.navigate', { url: `${base}/?dark` }); await until('the page again', () => ev("document.readyState === 'complete' && typeof last !== 'undefined' && !!last"));
    if (await bg() !== dark) problem("dark mode isn't remembered");
    for (const p of ['overview', 'network', 'security']) { await ev(`go('${p}')`); await sleep(700); await shot(`dark-${p}`); }
    await ev('cycleTheme()'); if (await bg() !== 'rgb(255, 255, 255)') problem("the button doesn't go back to white");

    where = 'Settings';
    await ev('openSettings()'); if (!await ev("document.getElementById('modal').classList.contains('on') && document.getElementById('mBody').innerText.trim().length > 50")) problem("didn't open");
    for (let i = 0; i < await ev("document.querySelectorAll('.set-nav button').length"); i++) {
      const tab = await ev(`(() => { const b = document.querySelectorAll('.set-nav button')[${i}]; b.click(); return b.innerText.trim().split('\\n')[0]; })()`); await sleep(200);
      where = `Settings, ${tab}`;
      // fields next to each other (their labels start at the same height) sit at the same height too
      const crooked = await ev(`[...document.querySelectorAll('.set .grid')].flatMap((g) => { const rows = {}; for (const l of g.querySelectorAll('label')) { const f = l.querySelector('input,select'); if (f) (rows[Math.round(l.getBoundingClientRect().top)] ||= []).push([l.innerText.trim(), Math.round(f.getBoundingClientRect().bottom)]); } return Object.values(rows).filter((r) => new Set(r.map((x) => x[1])).size > 1).map((r) => r.map((x) => x[0]).join(' / ').slice(0, 120)); })`);
      for (const c of crooked) problem(`fields don't line up: ${c}`);
      await shot(`settings-${i + 1}`);
    }
    where = 'Settings';
    await ev("void dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); if (await ev("document.getElementById('modal').classList.contains('on')")) problem("Escape didn't close it");

    // hostile names: every page and every dialog, with markup in everything the server sends
    await size(1440, 1000); where = 'hostile names, loading';
    await S('Page.navigate', { url: `${base}/?hostile` }); await until('the page with hostile names', () => ev("document.readyState === 'complete' && typeof last !== 'undefined' && !!last"));
    if (!await ev("JSON.stringify(last).includes('data-pwn')")) problem('the hostile names never reached the page, so this check proves nothing');
    const pwned = () => ev("({ ran: window.__pwn || 0, made: document.querySelectorAll('[data-pwn]').length, shown: document.body.innerText.includes('Evil<img'), where: [...new Set([...document.querySelectorAll('[data-pwn]')].map((e) => { const p = []; for (let x = e; x && x !== document.body && p.length < 4; x = x.parentElement) p.unshift(x.id ? '#' + x.id : x.tagName.toLowerCase() + (typeof x.className === 'string' && x.className ? '.' + x.className.split(' ')[0] : '')); return 'field ' + e.getAttribute('data-pwn') + ' in ' + p.join(' > '); }))] })");
    let seen = false;
    for (const p of await ev('Object.keys(PAGES)')) {
      where = `hostile names, ${p}`; await ev(`go(${JSON.stringify(p)})`); await sleep(900);
      const r = await pwned(); seen ||= r.shown;
      if (r.ran || r.made) problem(`markup from the server ran ${r.ran} time(s) and made ${r.made} element(s): ${r.where.join('; ')}`);
    }
    for (const open of ['openAsk()', 'openSettings()', 'openRoles()', 'openArrange()']) {
      where = `hostile names, ${open}`; await ev(open); await sleep(600);
      const r = await pwned(); seen ||= r.shown;
      if (r.ran || r.made) problem(`markup from the server ran ${r.ran} time(s) and made ${r.made} element(s): ${r.where.join('; ')}`);
      await ev("void dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))"); await sleep(200);
    }
    where = 'hostile names'; if (!seen) problem("no hostile name was shown as text anywhere, so this check proves nothing");
    await shot('hostile-names');
  } finally {
    try { cdp?.close(); } catch {}
    for (const k of kids.reverse()) if (k.exitCode == null) { const gone = new Promise((r) => k.once('exit', r)); k.kill(); await Promise.race([gone, sleep(4000)]); }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
  if (problems.length) { console.log(`\n${problems.length} problem${problems.length === 1 ? '' : 's'} on the dashboard.`); return 1; }
  console.log('The dashboard works in a real browser.'); return 0;
}
main().then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });
