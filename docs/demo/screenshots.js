#!/usr/bin/env node
// Takes the README's pictures from the demo (made-up data, demo-server.js) in a headless Chrome, in the light theme,
// at 1440×900 and twice the pixels (2880×1800). Never from a real Brynfort: that would show real paths and prompts.
//   node docs/demo/screenshots.js [folder]        default: docs/   CHROME=/path/to/chrome to pick one   THEME=dark for dark
// Chrome gets a throwaway profile and a mock keychain, so your own Chrome and your passwords are never touched. Needs Node 22+.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const THEME = process.env.THEME === 'dark' ? 'dark' : 'light';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); } };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
function findChrome() {
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  const all = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...(process.env.PATH || '').split(':').flatMap((d) => names.map((n) => path.join(d, n)))];
  return all.find((f) => f && fs.existsSync(f));
}
async function connect(url) {
  const ws = new WebSocket(url), waiting = new Map(); let id = 0;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("couldn't connect to Chrome")); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (!m.id) return; const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); };
  ws.onclose = () => { for (const w of waiting.values()) w.rej(new Error('Chrome closed')); };
  return { close: () => ws.close(), send: (method, params = {}, sessionId) => new Promise((res, rej) => { waiting.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); }) };
}

// [file, what to do in the page first]. With a card name, the picture is only that card, with its folded parts open.
const SHOTS = [
  ['screenshot', { page: 'overview' }],
  ['ask', { page: 'overview', run: "openAsk('What can I close?'); $('askQ').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))" }],
  ['network', { page: 'network' }],
  ['roles', { page: 'overview', run: 'openRoles(); setTimeout(() => document.activeElement && document.activeElement.blur(), 300)' }],
  ['stacks', { page: 'stacks' }],
  ['java', { page: 'servers', card: 'jvm' }],
  ['week', { page: 'history', card: 'week' }],
  ['learned', { page: 'history', card: 'costs' }],
  ['disk-map', { page: 'disk', card: 'diskmap' }],
  ['caches', { page: 'disk' }],
  ['security', { page: 'security' }],
  ['claude-guard', { page: 'agents' }],
];

async function main() {
  if (typeof WebSocket === 'undefined') throw new Error('needs Node 22 or newer');
  const chrome = findChrome(); if (!chrome) throw new Error('no Chrome found: set CHROME=/path/to/chrome');
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'brynfort-shots-')), port = await freePort(), kids = []; let cdp;
  try {
    kids.push(spawn(process.execPath, [path.join(__dirname, 'demo-server.js')], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'ignore', 'inherit'] }));
    const base = `http://127.0.0.1:${port}`;
    await until('the demo server', () => fetch(base).then((r) => r.ok, () => false));
    const c = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--use-mock-keychain', '--password-store=basic', '--no-first-run',
      '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--force-prefers-reduced-motion', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] }); kids.push(c);
    let said = ''; c.stderr.on('data', (d) => { said = (said + d).slice(-3000); });
    const active = path.join(profile, 'DevToolsActivePort');
    const [dport, dpath] = await until('Chrome', () => {
      if (c.exitCode != null) throw new Error(`Chrome didn't start:\n${said}`);
      const l = fs.existsSync(active) ? fs.readFileSync(active, 'utf8').split('\n') : []; return l.length >= 2 && l[1] ? l : null;
    }, 30000);
    cdp = await connect(`ws://127.0.0.1:${dport}${dpath}`);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const S = (m, p) => cdp.send(m, p, sessionId);
    const ev = async (expression) => { const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    await S('Runtime.enable'); await S('Page.enable');
    await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    // the theme and "already picked a role" before the page's own code runs
    await S('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('devmon-theme', ${JSON.stringify(THEME)}); localStorage.setItem('devmon-roles-asked', '1'); localStorage.setItem('devmon-setup-hidden', '1'); } catch {}` });
    for (const [name, s] of SHOTS) {
      await S('Page.navigate', { url: `${base}/` });
      await until('the first numbers', () => ev("document.readyState === 'complete' && typeof last !== 'undefined' && !!last"));
      await sleep(5500); // a second sample, so charts and rates have something to show
      await ev(`go(${JSON.stringify(s.page)})`); await sleep(1200);
      if (s.card) {
        const ok = await ev(`(() => { const want = document.querySelector('[data-blk=${JSON.stringify(s.card)}]'); if (!want || ![...want.querySelectorAll('*')].some((x) => x.getClientRects().length)) return false; for (const b of document.querySelectorAll('[data-blk]')) if (b !== want) b.style.display = 'none'; want.querySelector('.card')?.classList.remove('folded'); const d = want.querySelector('details'); if (d) d.open = true; scrollTo(0, 0); return true; })()`);
        if (!ok) throw new Error(`${name}: the ${s.card} card isn't on the ${s.page} page`);
        await sleep(600);
      }
      if (s.run) { await ev(s.run); await sleep(1500); }
      const clip = s.card && await ev(`(() => { const r = document.querySelector('[data-blk=${JSON.stringify(s.card)}] .card').getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16, width: r.width + 32, height: Math.min(r.height + 32, 1200), scale: 1 }; })()`);
      const { data } = await S('Page.captureScreenshot', { format: 'png', ...(clip && { clip, captureBeyondViewport: true }) });
      fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
      console.log(`  ✓ ${name}.png`);
    }
  } finally {
    try { cdp?.close(); } catch {}
    for (const k of kids.reverse()) if (k.exitCode == null) { const gone = new Promise((r) => k.once('exit', r)); k.kill(); await Promise.race([gone, sleep(4000)]); }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
  console.log(`${SHOTS.length} pictures in ${OUT}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
