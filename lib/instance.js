// Stopping an older Brynfort before installing: only one that is proved to be Brynfort, and yours.
// Holding Brynfort's port proves nothing: any program may be on it. A process counts as Brynfort when it answers a
// request signed with your key with the proof only Brynfort can make (lib/auth.js), or when launchd says it is the
// process of Brynfort's own login item. Anything else is left running and reported.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LINUX = process.platform === 'linux';
const sh = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 2 ** 26, timeout: 10_000 }); return r.status === 0 ? r.stdout : ''; };
const me = () => process.getuid();
const same = (a, b) => !!a && !!b && a.pid === b.pid && a.uid === b.uid && a.started === b.started && a.command === b.command;

// `ps -o uid=,lstart=,command= -p PID`: lstart is 5 words. pid + start time is a process; a pid alone may be reused.
function parseWho(pid, text) {
  const m = String(text || '').trim().match(/^(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/);
  return m ? { pid, uid: +m[1], started: m[2], command: m[3] } : null;
}
const system = (port, stateDir) => ({
  uid: me(),
  listeners: () => (LINUX
    ? [...new Set([...sh('ss', ['-Htlnp', `sport = :${port}`]).matchAll(/pid=(\d+)/g)].map((m) => +m[1]))]
    : sh('lsof', ['-nP', `-tiTCP:${port}`, '-sTCP:LISTEN']).split('\n').filter(Boolean).map(Number)),
  busy: () => new Promise((res) => { const s = require('net').connect(port, '127.0.0.1', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); }),
  who: (pid) => parseWho(pid, sh('/bin/ps', ['-o', 'uid=,lstart=,command=', '-p', String(pid)])),
  // answers with Brynfort's proof?
  proves: async () => {
    let timer; const slow = new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), 6000); });
    try { await Promise.race([require('./auth.js').client(stateDir, port)('/api/stats'), slow]); return true; } catch { return false; } finally { clearTimeout(timer); } // or the command would sit there for 6 s
  },
  // the process launchd runs for our own login item (macOS)
  jobPid: () => (LINUX ? null : +(sh('/bin/launchctl', ['print', `gui/${me()}/local.devmon.server`]).match(/^\s*pid = (\d+)/m) || [])[1] || null),
  kill: (pid) => process.kill(pid, 'SIGTERM'),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});

// → { ok: true, stopped: pid | null } or { ok: false, why, who }. check: only look, stop nothing.
async function stopOwn(h, { check = false } = {}) {
  if (!(await h.busy())) return { ok: true, stopped: null };
  const pids = h.listeners(), no = (why, who) => ({ ok: false, why, who: who || null });
  if (!pids.length) return no('hidden');           // someone else's process, or it can't be read
  if (pids.length > 1) return no('several', h.who(pids[0]));  // which one answered can't be known
  const it = h.who(pids[0]);
  if (!it) return no('hidden');
  if (it.uid !== h.uid) return no('other-user', it);
  if (h.jobPid() !== it.pid && !(await h.proves())) return no('other', it);
  if (check) return { ok: true, stopped: null, found: it.pid };
  // between asking and stopping, the process may have ended and its number gone to another
  const still = h.listeners();
  if (still.length !== 1 || still[0] !== it.pid || !same(h.who(it.pid), it)) return no('changed', it);
  try { h.kill(it.pid); } catch { return no('refused', it); }
  for (let i = 0; i < 50; i++) { await h.sleep(200); if (!same(h.who(it.pid), it)) return { ok: true, stopped: it.pid }; }
  return no('stubborn', it);
}
const WHY = {
  hidden: 'Another program is using it (it belongs to another account, or your system hides it).',
  several: 'More than one program is using it.', 'other-user': 'A program of another account is using it.',
  other: "The program on it didn't prove to be Brynfort.", changed: 'It changed while Brynfort was looking. Try again.',
  refused: "It couldn't be stopped.", stubborn: 'Brynfort is still closing. Try again in a moment.',
};
const explain = (r, port) => `Port ${port} is in use, so nothing was installed or stopped.\n  ${WHY[r.why]}${r.who ? `\n  Process ${r.who.pid}: ${r.who.command.slice(0, 160)}` : ''}\n`
  + `  If it is an older Brynfort, quit it and run this again. If it is another program, quit it yourself, or give\n  Brynfort another port: set "port" in its config.json.`;

// ---- the menu-bar icon: only the exact programs named, and only yours ----
// Which programs: the one this home's login item starts, and the one in this copy. Never every one on the Mac.
// The app was called DevMonBar.app before 0.11: an update has to stop that one too, or there would be two icons.
function barApps(home, own) {
  let t = ''; try { t = fs.readFileSync(path.join(home, 'Library/LaunchAgents/local.devmon.bar.plist'), 'utf8'); } catch {}
  const mine = own ? [own, path.join(path.dirname(own), 'DevMonBar.app')] : [];
  return [...new Set([...mine, ...[...t.matchAll(/<string>([^<]+\/(?:Brynfort|DevMonBar)\.app)<\/string>/g)].map((m) => m[1])])].map((a) => path.join(a, 'Contents/MacOS', path.basename(a, '.app')));
}
// text: `ps -axww -o pid=,uid=,comm=` (comm is the full path of the program on macOS)
const barPids = (text, uid, programs) => String(text || '').split('\n').map((l) => l.match(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/))
  .filter((m) => m && +m[2] === uid && programs.includes(m[3])).map((m) => +m[1]);
function stopBar(own) { for (const pid of barPids(sh('/bin/ps', ['-axww', '-o', 'pid=,uid=,comm=']), me(), barApps(process.env.HOME || os.homedir(), own))) try { process.kill(pid, 'SIGTERM'); } catch {} }

// ---- one install at a time ----
function lock(stateDir, owner, alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } }) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const f = path.join(stateDir, 'install.lock');
  for (let i = 0; i < 2; i++) {
    try { fs.writeFileSync(f, String(owner), { flag: 'wx', mode: 0o600 }); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const by = +fs.readFileSync(f, 'utf8').trim();
    if (by === owner) return true;
    if (by && alive(by) && Date.now() - fs.statSync(f).mtimeMs < 15 * 60_000) return false;
    fs.rmSync(f, { force: true }); // left by an install that was interrupted
  }
  return false;
}
function unlock(stateDir, owner) { const f = path.join(stateDir, 'install.lock'); try { if (+fs.readFileSync(f, 'utf8').trim() === owner) fs.rmSync(f); } catch {} }

// put a new copy of the app in place whole or not at all: an interrupted copy leaves the old one working
function swapIn(dest, fill) {
  const next = `${dest}.new-${process.pid}`, old = `${dest}.old-${process.pid}`;
  for (const d of (() => { try { return fs.readdirSync(path.dirname(dest)); } catch { return []; } })()) { // left by an interrupted install
    const m = d.match(/^(.+)\.(new|old)-\d+$/); if (!m || m[1] !== path.basename(dest)) continue;
    const p = path.join(path.dirname(dest), d);
    if (m[2] === 'old' && !fs.existsSync(dest)) fs.renameSync(p, dest); else fs.rmSync(p, { recursive: true, force: true });
  }
  try { fs.mkdirSync(next, { recursive: true }); fill(next); } catch (e) { fs.rmSync(next, { recursive: true, force: true }); throw e; }
  const had = fs.existsSync(dest);
  if (had) fs.renameSync(dest, old);
  try { fs.renameSync(next, dest); } catch (e) { if (had) fs.renameSync(old, dest); fs.rmSync(next, { recursive: true, force: true }); throw e; }
  fs.rmSync(old, { recursive: true, force: true });
}
module.exports = { stopOwn, explain, system, parseWho, barPids, barApps, stopBar, lock, unlock, swapIn };

// for install.sh and uninstall.sh
if (require.main === module) (async () => {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'check' || cmd === 'stop') { const r = await stopOwn(system(+a, b), { check: cmd === 'check' }); if (!r.ok) { console.error(explain(r, a)); process.exit(3); } }
  else if (cmd === 'stop-bar') stopBar(a);
  else if (cmd === 'lock') { if (!lock(a, +b)) { console.error('Another Brynfort install is running. Wait for it to finish.'); process.exit(4); } }
  else if (cmd === 'unlock') unlock(a, +b);
  else process.exit(64);
})();
