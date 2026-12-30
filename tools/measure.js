#!/usr/bin/env node
// What Brynfort itself costs, on this computer, as it is being used right now. About a minute.
//   node tools/measure.js [name for this run] [folder of another version to compare with]
// Each version runs at the same moment, on a spare port with throwaway settings, so both see the same conditions.
// It reads the computer as Brynfort always does; it changes nothing, stops nothing and sends nothing. It prints numbers and
// names of system commands only: no program, project or file names.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { spawn, execFile } = require('child_process');
const cp = require('child_process');

if (process.env.BF_MEASURE) { count(); return; }

// ---- inside the measured copy (loaded with --require): counts what it starts and writes ----
function count() {
  const n = { cmds: {}, ms: {}, wrote: 0, writes: 0 };
  const note = (cmd) => { const k = path.basename(String(cmd)), t = Date.now(); n.cmds[k] = (n.cmds[k] || 0) + 1; return () => { n.ms[k] = (n.ms[k] || 0) + Date.now() - t; }; };
  for (const f of ['execFile', 'spawn']) { const real = cp[f]; cp[f] = function (cmd, ...a) { const done = note(cmd), c = real.call(this, cmd, ...a); c.on('close', done); return c; }; }
  { const real = cp.execFileSync; cp.execFileSync = function (cmd, ...a) { const done = note(cmd); try { return real.call(this, cmd, ...a); } finally { done(); } }; }
  for (const f of ['writeFileSync', 'appendFileSync']) { const real = fs[f]; fs[f] = function (p, d, ...a) { n.writes++; n.wrote += Buffer.byteLength(d); return real.call(this, p, d, ...a); }; }
  const now = () => ({ ...n, cpu: process.cpuUsage(), rss: process.memoryUsage().rss, up: process.uptime() });
  process.on('disconnect', () => process.exit()); // the measuring program is gone
  process.on('message', (m) => process.send(now(), () => { if (m === 'end') process.exit(); }));
}

const [name = 'now', other] = process.argv.slice(2), ROOT = path.resolve(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), r1 = (x) => Math.round(x * 10) / 10;
const mid = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
const run = (cmd, args, timeout) => new Promise((r) => { const t = Date.now(); execFile(cmd, args, { timeout, maxBuffer: 64 << 20 }, (e, out) => r({ ok: !e, out: String(out || ''), ms: Date.now() - t })); });
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

async function copy(app) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-measure-')), port = await freePort();
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ notify: false, checkUpdates: false }));
  const env = { ...process.env, BF_MEASURE: '1', HOME: home, DEVMON_HOME: home, PORT: String(port), CLAUDE_SETTINGS: path.join(home, 's'), CODEX_HOOKS: path.join(home, 'c'), GEMINI_SETTINGS: path.join(home, 'g'), CLAUDE_PROJECTS: home, DEVMON_SEC_HOME: home, DEVMON_DISK_HOME: home };
  const t = Date.now(), c = spawn('/bin/sh', ['-c', '"$@" >/dev/null; times', 'sh', process.execPath, '--require', __filename, path.join(app, 'server.js')], { env, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
  let times = ''; c.stdout.on('data', (d) => { times += d; }); // the shell's `times`: processor time of the copy and of every command it started
  for (;;) { try { await fetch(`http://127.0.0.1:${port}/favicon.ico`); break; } catch { if (c.exitCode != null || Date.now() - t > 20000) throw new Error('a copy did not start'); await sleep(10); } }
  const ms = Date.now() - t, H = { 'X-DevMon-Token': fs.readFileSync(path.join(home, 'token'), 'utf8').trim() };
  return { c, home, start: ms, version: require(path.join(app, 'package.json')).version, ask: (m = '?') => new Promise((r) => { c.once('message', r); c.send(m); }),
    async end() { if (c.exitCode != null) return null; const gone = new Promise((r) => c.on('close', r)), last = await this.ask('end'); await gone;
      const all = [...(times.trim().split('\n').pop() || '').matchAll(/(\d+)m([\d.]+)s/g)].reduce((a, m) => a + 60 * m[1] + +m[2], 0);
      return all ? r1(Math.max(0, (all - (last.cpu.user + last.cpu.system) / 1e6) / last.up) * 100) : null; },
    get: async () => { const a = performance.now(); await (await fetch(`http://127.0.0.1:${port}/api/stats`, { headers: H })).text(); return performance.now() - a; } };
}
const between = (a, b) => { const s = b.up - a.up, cmds = {}; let n = 0; for (const k in b.cmds) { const d = b.cmds[k] - (a.cmds[k] || 0); if (d) { cmds[k] = r1(d * 60 / s); n += d; } }
  const busy = Object.keys(b.ms).reduce((x, k) => x + b.ms[k] - (a.ms[k] || 0), 0);
  return { cpu: r1((b.cpu.user + b.cpu.system - a.cpu.user - a.cpu.system) / 1e4 / s), rss: r1(b.rss / 2 ** 20), perMin: Math.round(n * 60 / s), cmds, busy: Math.round(busy / s), kb: r1((b.wrote - a.wrote) / 1024 * 60 / s) }; };

(async () => {
  console.log(`\nBrynfort's own cost: "${name}"\n${os.type()} ${os.release()} ${os.arch()} | ${os.cpus().length} cores | ${Math.round(os.totalmem() / 2 ** 30)} GB | node ${process.version} | load ${r1(os.loadavg()[0])}`);
  const apps = [...(other ? [path.resolve(other)] : []), ROOT], all = [];
  try {
    for (const a of apps) all.push(await copy(a));
    console.log('Measuring for about a minute. Keep using the computer as usual…');
    await sleep(10000);
    const a = await Promise.all(all.map((x) => x.ask())); await sleep(30000);
    const b = await Promise.all(all.map((x) => x.ask())), wait = all.map(() => []);
    for (let i = 0; i < 4; i++) { for (const [k, x] of all.entries()) wait[k].push(await x.get()); await sleep(5000); }
    const c = await Promise.all(all.map((x) => x.ask()));
    const helpers = []; for (const x of all) helpers.push(await x.end());
    const rows = all.map((x, i) => { const idle = between(a[i], b[i]), open = between(b[i], c[i]);
      return { version: x.version, 'start, ms (one try)': x.start, 'no page open: processor, % of one core': idle.cpu, 'no page open: commands a minute': idle.perMin, 'page open: processor, %': open.cpu, 'page open: commands a minute': open.perMin,
        'the commands it starts: processor, %': helpers[i], 'memory, MB': open.rss, 'answers the page in, ms (middle)': r1(mid(wait[i])), 'slowest answer, ms': r1(Math.max(...wait[i])), 'commands running at once (average) x1000': idle.busy, 'writes, KB a minute': idle.kb, cmds: idle.cmds, openCmds: open.cmds }; });
    for (const k of Object.keys(rows[0]).filter((k) => !/cmds/i.test(k))) console.log(`${k.padEnd(44)}${rows.map((r) => String(r[k]).padStart(12)).join('')}`);
    const list = (o) => Object.entries(o).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  for (const r of rows) console.log(`${r.version}, commands a minute. No page open: ${list(r.cmds)}. Page open: ${list(r.openCmds)}.`);
  } finally { for (const x of all) { await x.end().catch(() => {}); fs.rmSync(x.home, { recursive: true, force: true }); } }
  // what one round of measuring costs that an open page asks for (a hidden tab did too, up to 0.11.1)
  const dirs = ['Library/Caches', '.gradle/caches', '.npm', '.m2/repository', '.cache'].map((d) => path.join(os.homedir(), d)).filter((d) => fs.existsSync(d));
  const du = await run('du', ['-sk', ...dirs], 20000), dk = await run('docker', ['stats', '--no-stream', '--format', '{{.ID}}'], 8000);
  console.log(`Measuring ${dirs.length} cache folders once: ${du.ms >= 20000 ? 'over 20 s (stopped)' : du.ms + ' ms'}. Docker once: ${dk.ok ? `${dk.ms} ms, ${dk.out.trim().split('\n').filter(Boolean).length} containers` : 'not running'}.`);
  if (process.platform === 'darwin') { // the same number, asked two ways: could one command do for two?
    const [m, s] = await Promise.all([run('memory_pressure', ['-Q'], 4000), run('sysctl', ['-n', 'kern.memorystatus_level'], 4000)]);
    console.log(`Free memory: memory_pressure says ${(m.out.match(/(\d+)%/) || [])[1] ?? 'nothing'}, sysctl says ${s.out.trim() || 'nothing'}.`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
