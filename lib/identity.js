// Who is who. One checked identity for a process, and names that stay the same for an app, a server and an agent.
// A process number alone says little: once a program ends, its number can go to another. So a process is its number AND
// its start: the exact start on Linux (`tick`), a window of a second or two on macOS (`born`), where ps gives whole seconds.
// What this can't do: tell two programs apart that had the same number and started within the same second or so, or close
// the moment between looking and acting. Whatever stops a program must look again just before (server.js, stopIfSame).
// Pure: no files, no commands. Nothing here keeps or returns a command line, an address or a window title.
'use strict';
const crypto = require('crypto');
const path = require('path');

// Linux also gives the exact start (in ticks since boot), which a clock that is set can't shift
const sameProc = (a, b) => a.pid === b.pid && (a.tick && b.tick ? a.tick === b.tick : !!a.born && !!b.born && a.born[0] <= b.born[1] + 500 && b.born[0] <= a.born[1] + 500);
const keyOf = (p) => (p.tick ? `${p.pid}@${p.tick}` : p.born ? `${p.pid}@${Math.round(p.born[0] / 1000)}` : null);

// Follows processes from one list to the next. first: pid → { p, at, key }: the first list it was in, as this process.
// `key` is its name for as long as it runs. clock: one that nobody can set (see `moved`).
function follow(first = new Map(), clock = () => performance.now()) {
  let offset = null;
  function see(list, now = Date.now()) {
    // The computer's clock was set: on macOS every start time shifts with it, and every program would look new. How far it
    // moved is known, so a process with the same number, command and shifted start keeps its key. `at` starts again all the
    // same: it is compared with times the page sent, and those were on the old clock.
    const o = now - clock(), moved = offset == null ? 0 : o - offset; offset = o;
    const shifted = (f, p) => Math.abs(moved) > 200 && !p.tick && !!f.p.born && f.p.command === p.command && sameProc({ pid: f.p.pid, born: f.p.born.map((t) => t + moved) }, p);
    const live = new Set();
    for (const p of list) {
      live.add(p.pid);
      const f = first.get(p.pid);
      if (f && sameProc(f.p, p)) first.set(p.pid, { p, at: f.at, key: f.key || keyOf(p) });
      else first.set(p.pid, { p, at: list.at || now, key: f && f.key && shifted(f, p) ? f.key : keyOf(p) });
    }
    for (const pid of first.keys()) if (!live.has(pid)) first.delete(pid);
  }
  // in a list read at `t`, this pid was already this process: it had started by then
  const startedBy = (p, t) => { const f = first.get(p.pid); return (!!f && f.at <= t && sameProc(f.p, p)) || (!!p.born && p.born[0] <= t + 500); };
  return { first, see, startedBy, key: (pid) => first.get(pid)?.key || null };
}

// ---------- apps, servers, agents ----------
// names come from other programs: no control or direction characters, and never long
const plain = (s, n = 60) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const mark = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 6); // tells two folders with one name apart, without keeping the path

// The app a command belongs to → { id, name, main } or null. main: the app's own program; its helpers (a browser tab, an
// updater, an extension) count for its memory and are never "an app that started".
const BUNDLE = /^(\/(?:System\/(?:Volumes\/Preboot\/Cryptexes\/App\/System\/)?)?Applications\/|\/Users\/|\/Volumes\/|\/private\/var\/folders\/)((?:[^/=]*[^/= ]\/)*?)([^/=]{1,80})\.app\/Contents\/(MacOS\/)?/;
const DATABASES = { postgres: 'Postgres', postmaster: 'Postgres', 'redis-server': 'Redis', 'valkey-server': 'Valkey', mysqld: 'MySQL', mariadbd: 'MariaDB', mongod: 'MongoDB' };
const LINUX_APPS = { chrome: 'Google Chrome', 'google-chrome': 'Google Chrome', chromium: 'Chromium', 'chromium-browser': 'Chromium', brave: 'Brave Browser', 'brave-browser': 'Brave Browser', msedge: 'Microsoft Edge',
  firefox: 'Firefox', 'firefox-bin': 'Firefox', code: 'Visual Studio Code', cursor: 'Cursor', windsurf: 'Windsurf', zed: 'Zed', zeditor: 'Zed', sublime_text: 'Sublime Text', slack: 'Slack', discord: 'Discord',
  spotify: 'Spotify', thunderbird: 'Thunderbird', obsidian: 'Obsidian', dockerd: 'Docker' };
const app = (name, main) => ({ id: `app:${name}`, name, main });
function appOf(command, linux = false) {
  const c = String(command || '').slice(0, 1024), m = !linux && BUNDLE.exec(c);
  if (m) {
    // macOS's own background parts and apps' updaters live under a Library folder: not something you opened
    if (/(^|\/)Library\//.test(m[1] + m[2]) && !/\/JetBrains\//.test(m[2])) return null;
    const name = plain(m[3]); // " -" in it: these were a program's arguments, not a folder
    return !name || / -/.test(name) || /^(brynfort|devmon)$/i.test(name) ? null : app(name, !!m[4]);
  }
  const exe = path.basename(c.split(/\s/, 1)[0].replace(/:$/, '')); // "postgres: writer" is one of its helpers
  if (Object.hasOwn(DATABASES, exe)) return app(DATABASES[exe], !/^\S+:\s/.test(c));
  if (linux && Object.hasOwn(LINUX_APPS, exe)) return app(LINUX_APPS[exe], !/\s--type=/.test(c)); // Chrome and Electron start their helpers from the same file
  return null;
}
const serverOf = (x) => (x.detected ? { id: `det:${plain(x.label)}#${mark(x.project || x.cwd || x.label)}`, name: plain(x.label) } : { id: `svc:${plain(x.id)}`, name: plain(x.name || x.id) });
function agentOf(name, project) {
  const n = plain(name), base = project ? plain(path.basename(project)) : '';
  return { id: `agent:${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${base ? `:${base}#${mark(project)}` : ''}`, name: base ? `${n} in ${base}` : n };
}

// Everything that runs, as apps, servers and agents: id → { id, kind, name, keys, mb, cpu }, and which one a pid belongs to.
// list: the processes (rss in bytes) · servers: running ones · agents: [{ pid, name, project }] · keyOfPid: follow().key
const MB = 2 ** 20;
const NAMED = new Map(); // pid → { command, app }, in memory only: the names are worked out once per process, not every 5 seconds
function entities(list, { servers = [], agents = [], keyOfPid, linux = false }) {
  const out = new Map(), owner = new Map(), byPid = new Map(list.map((p) => [p.pid, p])), helpers = [];
  const add = (e, kind, pids, mb, cpu) => {
    const x = out.get(e.id) || { id: e.id, kind, name: e.name, keys: [], mb: 0, cpu: 0 };
    x.mb += mb; x.cpu += cpu; for (const pid of pids) { const k = keyOfPid(pid); if (k) x.keys.push(k); owner.set(pid, x); }
    out.set(e.id, x);
  };
  for (const s of servers) add(serverOf(s), 'server', s.pids || [], (s.rss || 0) / MB, s.cpu || 0);
  for (const a of agents) { const p = byPid.get(a.pid); if (p && !owner.has(a.pid)) add(agentOf(a.name, a.project), 'agent', [a.pid], p.rss / MB, p.cpu); }
  for (const p of list) {
    if (!p.mine || owner.has(p.pid) || p.group === 'Playwright browsers') continue; // a test browser isn't an app you opened
    const was = NAMED.get(p.pid); let a;
    if (was && was.command === p.command) a = was.app; else NAMED.set(p.pid, { command: p.command, app: a = appOf(p.command, linux) });
    if (!a) continue;
    if (a.main) add(a, 'app', [p.pid], p.rss / MB, p.cpu); else helpers.push([p, a]);
  }
  for (const [p, a] of helpers) { const x = out.get(a.id); if (x) { x.mb += p.rss / MB; x.cpu += p.cpu; owner.set(p.pid, x); } } // a helper without its app: the system started it
  for (const pid of NAMED.keys()) if (!byPid.has(pid)) NAMED.delete(pid);
  return { all: out, owner };
}
module.exports = { sameProc, follow, plain, appOf, serverOf, agentOf, entities };
