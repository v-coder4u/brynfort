#!/usr/bin/env node
// What Brynfort itself costs: this code next to a published version. node tools/performance.js <version> [minutes idle]
// Throwaway settings, a spare port. It reads this computer as Brynfort always does and changes nothing on it.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..'), [old = '0.9.1', minutes = '6'] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secs = (t) => { const m = String(t).match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):([\d.]+)$/); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + +m[3] * 60 + +m[4] : NaN; };
// the server and everything it is running at this moment
function usage(pid) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,time='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/)).map(([p, pp, r, t]) => ({ p: +p, pp: +pp, rss: +r / 1024, cpu: secs(t) }));
  const me = rows.find((r) => r.p === pid), kids = []; let q = [pid]; while (q.length) { const n = rows.filter((r) => q.includes(r.pp)); kids.push(...n); q = n.map((r) => r.p); }
  return { rss: me.rss, cpu: me.cpu, kids: kids.reduce((a, r) => a + r.rss, 0) };
}
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? size(path.join(d, e.name)) : fs.lstatSync(path.join(d, e.name)).size), 0);
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)], r1 = (n) => Math.round(n * 10) / 10;
async function measure(app, name) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-perf-')), port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ notify: false, checkUpdates: false }));
  const env = { ...process.env, HOME: home, DEVMON_HOME: home, PORT: String(port), CLAUDE_SETTINGS: path.join(home, 's'), CODEX_HOOKS: path.join(home, 'c'), GEMINI_SETTINGS: path.join(home, 'g'), CLAUDE_PROJECTS: home, DEVMON_SEC_HOME: home, DEVMON_DISK_HOME: home };
  const start = async () => { const t = Date.now(), c = spawn(process.execPath, [path.join(app, 'server.js')], { env, stdio: 'ignore' }); for (;;) { try { await fetch(`http://127.0.0.1:${port}/favicon.ico`); return { c, ms: Date.now() - t }; } catch { await sleep(10); if (Date.now() - t > 20000) throw new Error(name + ' did not start'); } } };
  const starts = []; for (let i = 0; i < 4; i++) { const { c, ms } = await start(); starts.push(ms); const gone = new Promise((r) => c.on('exit', r)); c.kill(); await gone; }
  const { c } = await start(), H = { 'X-DevMon-Token': fs.readFileSync(path.join(home, 'token'), 'utf8').trim(), 'X-DevMon': '1', 'Content-Type': 'application/json' };
  try {
    await sleep(20000); // the first readings
    const run = async (s, poll) => { const a = usage(c.pid), t = Date.now(), rss = [], kids = []; while (Date.now() - t < s * 1000) { if (poll) await (await fetch(`http://127.0.0.1:${port}/api/stats`, { headers: H })).text(); await sleep(1000); const u = usage(c.pid); rss.push(u.rss); kids.push(u.kids); } const b = usage(c.pid); return { cpu: r1(((b.cpu - a.cpu) / ((Date.now() - t) / 1000)) * 100), rss: r1(mid(rss)), first: r1(rss[0]), last: r1(rss.at(-1)), peak: r1(Math.max(...rss)), kids: r1(Math.max(...kids)) }; };
    const idle = await run(+minutes * 60, false), active = await run(60, true);
    const t = Date.now(), scan = await fetch(`http://127.0.0.1:${port}/api/security/scan`, { method: 'POST', headers: H, body: '{}' }); await scan.text();
    return { version: name, 'package, KB': Math.round(size(app) / 1024), 'start, ms (middle of 4)': mid(starts), 'idle: processor, % of one core': idle.cpu, 'idle: memory, MB': idle.rss, 'idle: memory first and last, MB': `${idle.first} → ${idle.last}`, 'page open: processor, %': active.cpu, 'page open: memory, MB': active.rss, 'highest memory, MB': Math.max(idle.peak, active.peak), 'helpers it runs, highest MB': Math.max(idle.kids, active.kids), 'security scan, ms': Date.now() - t, 'scan answered': scan.status, 'its files, KB': Math.round(size(home) / 1024) };
  } finally { c.kill(); }
}
(async () => {
  const w = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-old-')); execFileSync('npm', ['pack', `brynfort@${old}`, '--silent', '--pack-destination', w]); execFileSync('tar', ['xzf', path.join(w, `brynfort-${old}.tgz`), '-C', w]);
  execFileSync('npm', ['pack', '--silent', '--pack-destination', w], { cwd: ROOT }); const v = require(path.join(ROOT, 'package.json')).version; fs.mkdirSync(path.join(w, 'new')); execFileSync('tar', ['xzf', path.join(w, `brynfort-${v}.tgz`), '-C', path.join(w, 'new')]);
  console.log(`${os.type()} ${os.release()} ${os.arch()} | ${os.cpus()[0].model} x${os.cpus().length} | ${Math.round(os.totalmem() / 2 ** 30)} GB | node ${process.version} | idle ${minutes} min each`);
  const a = await measure(path.join(w, 'package'), old), b = await measure(path.join(w, 'new', 'package'), v);
  for (const k of Object.keys(a)) console.log(`${k.padEnd(36)} ${String(a[k]).padStart(16)} ${String(b[k]).padStart(16)}`);
  console.log(JSON.stringify([a, b]));
})().catch((e) => { console.error(e); process.exit(1); });
