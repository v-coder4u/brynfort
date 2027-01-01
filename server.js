#!/usr/bin/env node
// Brynfort — local memory/CPU monitor + dev-server manager for macOS and Linux. Zero dependencies.
// Run:  node server.js   → http://localhost:7777 (or the "port" in config.json)
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile, execFileSync, spawn } = require('child_process');
const IS_LINUX = process.platform === 'linux';
// Linux counterparts of the macOS readings below
const LINUX = require('./lib/linux.js');
const PG = require('./lib/databases/postgres.js');
const RD = require('./lib/databases/redis.js');
const LOGS = require('./lib/databases/logs.js');
const USERS = require('./lib/databases/users.js');
const MYDB = require('./lib/databases/mydb.js');
const DBW = require('./lib/databases/watch.js');
const ENG = require('./lib/containers/engine.js');
const JK = require('./lib/java/kinds.js'); // which Java program
const BUILDS = require('./lib/java/builds.js');
const JDKS = require('./lib/java/jdks.js');
const GUIDE = require('./lib/guide/index.js');
const DOC = require('./lib/containers/doctor.js');
const PRJ = require('./lib/containers/projects.js');
const keepsData = (p) => RD.isServer(p.command) || RD.isHelper(p.command) || ENG.isMachine(p.command); // never ended by force: what it (or a container in it) hasn't saved is lost
const { cacheInfo } = require('./lib/cache-info.js');
const ADVICE = require('./lib/cache-advice.js');
const TREND = require('./lib/trend.js');
const DM = require('./lib/disk-map.js');
const OS_NAME = IS_LINUX ? 'Linux' : 'macOS';
const OTHER_GROUP = `${OS_NAME} + other apps`;

const ME = os.userInfo().username;
const HOME = os.homedir();
// where Claude Code keeps session transcripts (tests point this at a temp folder)
const CLAUDE_PROJECTS = process.env.CLAUDE_PROJECTS || path.join(HOME, '.claude/projects');
// Where settings, logs and history live: DEVMON_HOME, else next to server.js if a config.json is already there (a clone), else ~/.brynfort (~/.devmon for installs from before 0.11): lib/state-dir.js
const STATE_DIR = require('./lib/state-dir.js').stateDir(__dirname, process.env, HOME);
fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
// Private to the user: history, logs, quarantine and incidents live here. Older installs keep state in Brynfort's own
// folder (a git checkout): that folder keeps its mode, and only the private parts inside it are locked down.
const lockDir = (d) => { try { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); if (fs.statSync(d).mode & 0o077) fs.chmodSync(d, 0o700); } catch {} };
if (STATE_DIR !== __dirname) lockDir(STATE_DIR);
const CONFIG_FILE = path.join(STATE_DIR, 'config.json');
// Only you may talk to Brynfort (lib/auth.js): the token and the hook key live here, private to you
const AUTH = require('./lib/auth.js');
const KEYS = AUTH.ensureKeys(STATE_DIR);
const LOG_DIR = path.join(STATE_DIR, 'logs');
lockDir(LOG_DIR);
// Optional folder holding your projects: only used to look for .next caches. Without it, Brynfort scans the folders of your dev servers.
const ROOT = process.env.DEVMON_ROOT || (() => { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).root; } catch { return null; } })() || null;
const GB = 2 ** 30, MB = 2 ** 20;

// ---------- config ----------
const DEFAULT_CONFIG = {
  autoCleanup: false,          // when memory is critical: stop orphaned Playwright browsers + test workers
  autoRestart: false,          // restart a dev server that is well over its limit AND still growing
  guardSecurity: true,         // coding agents: ask (Claude) or refuse (others) before risky actions: downloaded code, keys, uploads, wipes…
  guardWork: true,             // coding agents: also ask or refuse before work or data is lost: git reset --hard, force pushes, dropped databases…
  guardClaude: true,           // Claude Code hook: refuse heavy commands (builds/tests) when memory is low
  notify: true,
  watchDatabases: false,       // every 5 minutes: look at Postgres and Redis, learn what is usual, and notify about a real problem
  backgroundChecks: true,      // every hour: tell you about new startup items and key files others can read (needs notify)
  weeklyReport: true,          // Monday after 9:00: one notification summing up the week (needs notify)
  port: 7777,                  // dashboard + API port (the Claude hooks and menu-bar icon follow it)
  historyDays: 14,             // days of "What happened" to keep (1-30); 0 = keep none
  checkUpdates: true,          // once a day, ask GitHub whether a newer Brynfort release exists (the only request Brynfort makes to the internet on its own)
  // Servers Brynfort can start for you. Running dev servers are also found automatically; "Save" one in the page to add it here.
  // { id, name, cwd (absolute, ~/..., or relative to "root"), port, capMb, kind: 'node'|'java'|'other', cmd ({cap} = capMb), env }
  services: [],
  profiles: [{ id: 'none', name: 'Stop all', services: [] }],
  // When Brynfort calls memory "tight" (warn) or "critical", and when it notifies and holds back heavy commands (alertMinutes).
  thresholds: { warnFreePct: 25, criticalFreePct: 12, warnMinutes: 20, criticalMinutes: 5, alertMinutes: 10 },
  // Extra commands the Claude Code guard treats as heavy: { pattern: regex source, label, gb: memory it usually needs }
  guardCommands: [],
  appGroups: [], // [{ pattern, name }]: your own "By app" groups, checked before the built-in ones
  extraCaches: [], // [{ path, label }]: ~/… or /… = a shared cache; anything else = a folder inside each project
  secretsRoot: '',             // the secrets scan looks for git projects here ('' = the home folder)
  securityTrust: [], // [{ id, file, label, at }]: items the security check was told to trust (until they change)
  diskRules: [], // [{ path, as, label }]: disk map rules; as = cache (Delete) | files (Move to Trash) | keep (never a button)
  // Postgres panel: psql is found automatically; set user/db/password only if the defaults don't connect. false = hide.
  postgres: {},
};
// config.json can hold the Postgres password and servers' env: only its owner may read it. Written whole (temp file +
// rename), so a crash mid-write never leaves half a file.
function writeConfig(c) {
  let file = CONFIG_FILE; try { file = fs.realpathSync(CONFIG_FILE); } catch {} // a config.json linked from a dotfiles folder stays a link
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function loadConfig() {
  let text = null;
  try { text = fs.readFileSync(CONFIG_FILE, 'utf8'); } catch {}
  try {
    const c = JSON.parse(text);
    if (!c || typeof c !== 'object') throw new Error('not an object');
    return { ...DEFAULT_CONFIG, ...c, thresholds: { ...DEFAULT_CONFIG.thresholds, ...(c.thresholds || {}) }, postgres: c.postgres === false ? false : { ...(c.postgres || {}) } };
  } catch {
    // a hand-edited file with a typo is kept beside the new one, not lost
    if (text != null) { try { fs.renameSync(CONFIG_FILE, `${CONFIG_FILE}.broken-${Date.now()}`); console.error(`config.json couldn't be read; kept it as ${CONFIG_FILE}.broken-…`); } catch {} }
    writeConfig(DEFAULT_CONFIG); return structuredClone(DEFAULT_CONFIG);
  }
}
let config = loadConfig();
try { if (fs.statSync(CONFIG_FILE).mode & 0o077) fs.chmodSync(CONFIG_FILE, 0o600); } catch {} // older installs wrote it readable by all
try { for (const f of fs.readdirSync(path.dirname(CONFIG_FILE))) if (f.startsWith(`${path.basename(CONFIG_FILE)}.broken-`)) fs.chmodSync(path.join(path.dirname(CONFIG_FILE), f), 0o600); } catch {} // and the copies they kept
const saveConfig = () => writeConfig(config);
const PORT = +process.env.PORT || +config.port || 7777;
const VERSION = (() => { try { return require('./package.json').version; } catch { return '0.0.0'; } })();

// a whole file at once: written beside it, then put in its place, so a crash or a full disk half-way keeps the old one.
// It never throws: what Brynfort remembers is still in memory, and the next write tries again.
function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text, { mode: 0o600 }); toDisk(tmp); fs.renameSync(tmp, file); return true; }
  catch (e) { try { fs.rmSync(tmp, { force: true }); } catch {} console.error(`couldn't save ${path.basename(file)}: ${e.message}`); return false; }
}
function run(cmd, args, timeout = 8000, env) {
  return new Promise((res) =>
    execFile(cmd, args, { timeout, maxBuffer: 64 << 20, env: env ? { ...process.env, ...env } : process.env }, (e, out, err) =>
      res({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') })));
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// ---------- memory / cpu / disk ----------
function parseSysctl(text) {
  const n = (k) => { const m = text.match(new RegExp(k + ' = ([\\d.]+)M')); return m ? +m[1] * MB : 0; }, l = text.match(/^kern\.memorystatus_level: (\d+)$/m);
  return { swapTotal: n('total'), swapUsed: n('used'), freePct: l && +l[1] <= 100 ? +l[1] : null };
}
async function memory() {
  if (IS_LINUX) return LINUX.memory();
  const [vm, sw] = await Promise.all([run('vm_stat', []), run('sysctl', ['vm.swapusage', 'kern.memorystatus_level'])]), sys = parseSysctl(sw.out);
  // the number memory_pressure prints is that same system value (compared on a real Mac); ask it only when sysctl gives none
  if (sys.freePct == null) sys.freePct = +(((await run('memory_pressure', ['-Q'])).out.match(/free percentage:\s*(\d+)%/) || [0, -1])[1]);
  const ps = +(vm.out.match(/page size of (\d+)/) || [0, 16384])[1];
  const p = {};
  for (const l of vm.out.split('\n')) { const m = l.match(/^"?(.+?)"?:\s+(\d+)\./); if (m) p[m[1]] = +m[2] * ps; }
  const total = os.totalmem();
  const app = Math.max(0, (p['Anonymous pages'] || 0) - (p['Pages purgeable'] || 0));
  const wired = p['Pages wired down'] || 0;
  const compressed = p['Pages occupied by compressor'] || 0;
  const cached = (p['File-backed pages'] || 0) + (p['Pages purgeable'] || 0);
  return {
    total, used: app + wired + compressed, app, wired, compressed, cached,
    compressedStored: p['Pages stored in compressor'] || 0,
    swapTotal: sys.swapTotal, swapUsed: sys.swapUsed, swapMoved: 'Swapins' in p ? p.Swapins + (p.Swapouts || 0) : null,
    freePct: process.env.DEVMON_SIMULATE_FREE ? +process.env.DEVMON_SIMULATE_FREE : sys.freePct, // simulate only for testing
  };
}
// How much is moving between memory and the disk now, from a counter that only goes up: [[t, bytes]], oldest first.
// Over the last minute; null when that isn't known: just started, back from sleep, or the counter began again.
const SWAP_HIST = [];
function swapActivity(h) {
  if (!h.length) return null;
  const end = h.length - 1; let i = end;
  while (i > 0 && h[end][0] - h[i - 1][0] <= 60000 && h[i][0] - h[i - 1][0] <= 30000 && h[i][1] >= h[i - 1][1]) i--;
  const secs = (h[end][0] - h[i][0]) / 1000;
  return secs >= 20 ? { perSec: Math.round((h[end][1] - h[i][1]) / secs), secs: Math.round(secs) } : null;
}
let lastCpu = os.cpus();
function cpu() {
  const now = os.cpus();
  const cores = now.map((c, i) => {
    const a = lastCpu[i].times, b = c.times, idle = b.idle - a.idle;
    const tot = Object.keys(b).reduce((s, k) => s + (b[k] - a[k]), 0);
    return tot ? Math.round(100 * (1 - idle / tot)) : 0;
  });
  lastCpu = now;
  return { cores, avg: Math.round(cores.reduce((a, b) => a + b, 0) / cores.length), load: os.loadavg() };
}
async function disk(at) {
  const r = await run('df', at ? ['-kP', at] : IS_LINUX ? ['-kP', '/'] : ['-k', '/System/Volumes/Data']);
  const f = (r.out.trim().split('\n')[1] || '').split(/\s+/);
  return { total: +f[1] * 1024, used: +f[2] * 1024, avail: +f[3] * 1024 };
}

// For every sample: free space straight from the system, without starting a program. df, for what this volume itself
// holds (the system's own number counts every volume on the disk), once a minute.
let dfSeen = { t: 0, d: null };
async function diskNow(now = Date.now()) {
  if (!dfSeen.d || !(dfSeen.d.total > 0) || now - dfSeen.t >= 60000 || now < dfSeen.t) return (dfSeen = { t: now, d: await disk() }).d;
  try { const s = await fs.promises.statfs(IS_LINUX ? '/' : '/System/Volumes/Data'); return { ...dfSeen.d, avail: s.bavail * s.bsize }; }
  catch { return (dfSeen = { t: now, d: await disk() }).d; }
}

// ---------- processes ----------
const BROWSERS = [['Google Chrome', 'Chrome'], ['Brave Browser', 'Brave'], ['Microsoft Edge', 'Edge'], ['Arc', 'Arc'], ['Chromium', 'Chromium'], ['Safari', 'Safari'], ['Firefox', 'Firefox']];
// Leftovers Brynfort may stop as a group. "Build daemons" are idle Gradle/Kotlin daemons that keep 0.5–1 GB each.
const STOPPABLE_GROUPS = ['Playwright browsers', 'Test workers', 'Build daemons'];
const ORPHAN_GROUPS = ['Playwright browsers', 'Test workers'];
// the user's own groups (config.appGroups), compiled once per config
let groupRules = { from: null, list: [] };
function customGroup(cmd) {
  const src = config.appGroups || [];
  if (groupRules.from !== src) groupRules = { from: src, list: src.map((g) => { try { return [new RegExp(g.pattern, 'i'), g.name]; } catch { return null; } }).filter(Boolean) };
  for (const [re, name] of groupRules.list) if (re.test(cmd)) return name;
  return null;
}
function classify(cmd) {
  const mine = customGroup(cmd);
  if (mine) return mine;
  const c = cmd.toLowerCase();
  const exe = path.basename(cmd.split(/\s+/)[0] || '');
  if (/^-?(zsh|bash|sh|fish|login|tmux)$/.test(exe)) return 'Shells';
  if (/ms-playwright|playwright.*chrom|chrom.*--remote-debugging-pipe|puppeteer/.test(c)) return 'Playwright browsers';
  if (exe === 'claude' || /^\S*node\S*\s+\S*@anthropic-ai\/claude-code/.test(cmd)) return 'Claude Code';
  if (/^(codex|gemini|aider|opencode|cursor-agent|goose|amp)$/.test(exe) || /@openai\/codex|@google\/gemini-cli|\/bin\/aider\b|opencode-ai/.test(c)) return 'Other AI agents';
  if (/mcp/.test(c) && /node|npm|npx|python|uv|bun|deno/.test(c)) return 'MCP servers';
  if (/surefire|failsafe|jest-worker|vitest|\/jest\b|playwright test|tinypool|pytest|rspec|go-build.*\.test\b/.test(c)) return 'Test workers';
  if (JK.kindOfLine(cmd).helper) return 'Build daemons';
  if (/\bjava\b|\/java |jdk|openjdk/.test(c)) return 'Java / Spring';
  if (/next-server|next dev|next\/dist|turbopack/.test(c)) return 'Next.js';
  if (/\bvite\b|webpack|rollup|parcel|esbuild|rspack|turbo\b|nuxt|astro|remix|svelte-kit|@angular\/cli|ng serve/.test(c)) return 'Vite / bundlers';
  for (const [app, name] of BROWSERS) if (c.includes(`/${app.toLowerCase()}.app/`) || c.includes(`${app.toLowerCase()} helper`)) return name;
  if (IS_LINUX) { // Linux browsers have no .app bundle: go by executable name
    const linuxBrowser = { chrome: 'Chrome', 'google-chrome': 'Chrome', chromium: 'Chromium', 'chromium-browser': 'Chromium', brave: 'Brave', 'brave-browser': 'Brave', msedge: 'Edge', firefox: 'Firefox', 'firefox-bin': 'Firefox' }[exe];
    if (linuxBrowser) return linuxBrowser;
    if (/^(code|cursor|windsurf|zed|zeditor|sublime_text|idea|webstorm|pycharm|goland|rider|studio)$/.test(exe) || /\/usr\/share\/code\/|jetbrains/.test(c)) return 'Editors / IDE';
  }
  if (/(^|\/)(bun|deno)(\s|$)/.test(c)) return 'Bun / Deno';
  if (/(^|\/)node(\s|$)|npm|npx|pnpm|yarn|tsserver/.test(c)) return 'Node (other)';
  if (/(^|\/)python[\d.]*(\s|$)|uvicorn|gunicorn|celery|jupyter/.test(c)) return 'Python';
  if (/(^|\/)ruby(\s|$)|rails|puma|sidekiq|bundle exec/.test(c)) return 'Ruby';
  if (/(^|\/)(php|php-fpm)(\s|$)|artisan/.test(c)) return 'PHP';
  if (/beam\.smp|elixir|\bmix\b/.test(c)) return 'Elixir';
  if (/(^|\/)dotnet(\s|$)|omnisharp|microsoft\.codeanalysis|\/dotnet\/sdk\//.test(c)) return '.NET';
  if (/(^|\/)(sbt|bloop|metals)(\s|$)|sbt-launch/.test(c)) return 'Java / Spring';
  if (/sourcekit-lsp|swift-frontend|(^|\/)swift-build(\s|$)/.test(c)) return 'Swift';
  if (/dart(aotruntime)?\b.*(flutter|analysis_server|frontend_server)|flutter_tools/.test(c)) return 'Flutter / Dart';
  if (/\bgo-build|gopls|\/go\/bin\/|\/pkg\/tool\/[a-z0-9]+_[a-z0-9]+\/|(^|\/)air(\s|$)/.test(c)) return 'Go';
  if (/rust-analyzer|cargo|rustc/.test(c)) return 'Rust';
  if (/postgres/.test(c)) return 'Postgres';
  if (/redis-server|valkey-server/.test(c)) return 'Redis';
  if (/^((\S|application support\/)*\/)?(mysqld|mongod|mariadbd)(\s|$)/.test(c)) return 'Other databases';
  if (/simulator\.app|launchd_sim|qemu-system.*android|emulator64|\bemulator\b.*-avd/.test(c)) return 'Simulators / emulators';
  if (/visual studio code|code helper|cursor|windsurf|zed\.app|intellij|idea|webstorm|pycharm|goland|rider|android studio|xcode\.app|sublime/.test(c)) return 'Editors / IDE';
  if (/docker|qemu|colima|orbstack|podman|com\.apple\.virtualization/.test(c)) return 'Docker / VMs';
  return OTHER_GROUP;
}
async function psList() {
  const from = Date.now(), r = await run('ps', IS_LINUX ? LINUX.PS_ARGS : ['-axww', '-o', 'pid=,ppid=,pgid=,rss=,%cpu=,etime=,user=,command=']);
  const list = parsePs(r.out, IS_LINUX ? String(process.getuid()) : ME, from, Date.now());
  if (IS_LINUX) for (const p of list) { p.stat = LINUX.cpuTime(p.pid); p.tick = p.stat?.start; }
  return list;
}
// ps output → processes. The 7th column is the user name on macOS and the numeric uid on Linux; `me` is the matching value.
// born: the earliest and latest moment it can have started. ps says how long it has run, in whole seconds, at some moment
// between `from` and `to`. A pid with its start is one process; a pid alone may have been given to another program.
function parsePs(text, me, from = Date.now(), to = from) {
  const list = []; list.at = to;
  for (const l of text.split('\n')) {
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s+(.*)$/);
    if (!m) continue;
    const command = m[8];
    const app = command.match(/\/Contents\/MacOS\/(.+?)(?= -|$)/);
    let name = app ? app[1] : path.basename(command.split(/\s+/)[0] || '');
    const helper = command.match(/(Google Chrome|Brave Browser|Microsoft Edge|Arc|Chromium) Helper/);
    if (helper) name = helper[1].replace(/^Google /, '') + ' Helper' + (/Renderer/.test(command) ? ' (tab)' : '');
    if (name.length > 40) name = name.slice(0, 40) + '…';
    const ran = COSTS.etimeSec(m[6]);
    list.push({ pid: +m[1], ppid: +m[2], pgid: +m[3], rss: +m[4] * 1024, cpu: +m[5], etime: m[6], user: m[7], command, name, group: classify(command), mine: m[7] === me, born: ran == null ? null : [from - (ran + 1) * 1000, to - ran * 1000] });
  }
  return list;
}
// who is who, one rule for everything (lib/identity.js): sameProc, the first list each process was in, apps, servers, agents
const IDENT = require('./lib/identity.js');
const { sameProc } = IDENT, PROCS = IDENT.follow(), { first: FIRST, startedBy } = PROCS;
const _stopHooks = { list: () => psList().catch(() => []), wait: 8000 }; // an empty list: it couldn't be read
const CANT_TELL = 'Couldn\'t check which programs are running, so nothing was stopped. Try again.';
let portCache = { t: 0, map: {} };
async function ports(force) {
  if (!force && Date.now() - portCache.t < 10000) return portCache.map;
  if (IS_LINUX) {
    const ss = await run('ss', ['-Htlnp']);
    if (ss.ok) { portCache = { t: Date.now(), map: LINUX.parseSs(ss.out), held: LINUX.portHolders(ss.out) }; return portCache.map; }
  }
  const r = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']);
  const map = {}, held = {}; let pid; // held: port → who listens there, and on which address
  for (const l of r.out.split('\n')) {
    if (l[0] === 'p') pid = +l.slice(1);
    else if (l[0] === 'n' && pid) { const port = l.split(':').pop(); (map[pid] ||= new Set()).add(port); (held[port] ||= []).push({ pid, host: l.slice(1, -port.length - 1).replace(/^\[|\]$/g, '') }); }
  }
  for (const k in map) map[k] = [...map[k]];
  portCache = { t: Date.now(), map, held };
  return map;
}
const cwdMap = {};
async function cwds(pids) {
  const need = pids.filter((p) => !(p in cwdMap));
  if (!need.length) return;
  if (IS_LINUX) { for (const p of need) cwdMap[p] = LINUX.cwdOf(p); return; }
  const r = await run('lsof', ['-a', '-p', need.join(','), '-d', 'cwd', '-Fn']);
  let pid;
  for (const l of r.out.split('\n')) {
    if (l[0] === 'p') pid = +l.slice(1);
    else if (l[0] === 'n' && pid) cwdMap[pid] = l.slice(1);
  }
  for (const p of need) cwdMap[p] ??= '';
}

const svcDir = (s) => path.resolve(ROOT || HOME, String(s.cwd || '').replace(/^~(?=\/|$)/, HOME));

// Is this process from that server's folder? The port alone doesn't say: another project may use the same one.
// true, false, or null when its folder can't be read or says nothing (Docker holds a container's port, from /)
const realDir = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } }; // native: with the letters as they are on disk
function fromFolder(cwd, dir) {
  if (!cwd || cwd === '/') return null;
  const a = realDir(cwd), b = realDir(dir), home = realDir(HOME); // the home folder can be a link itself
  if (a === b || (b !== home && b !== '/' && a.startsWith(b + '/'))) return true;
  return b === home || a === '/' || b.startsWith(a + '/') ? (projectRoot(a) === a && b !== home ? true : null) : false; // from the top folder of its project: yes; from some folder above: can't tell
}
const VM_NAME = /docker|qemu|colima|lima|orbstack|podman|virtualization|^ssh$/i; // by the program's own name: a folder may be called docker too
const onPort = (pm, port) => Object.entries(pm).filter(([, ports]) => ports.includes(String(port))).map(([pid]) => +pid);
// who holds a saved server's port: that server, something else, or nobody can say
function portHolders(s, list, pm) {
  const own = ourSpawn(s.id, list), byPid = new Map(list.map((p) => [p.pid, p])), started = new Set(own ? treeOf([own], list).map((p) => p.pid) : []);
  const out = { spawn: own, mine: [], other: [], unsure: [] };
  for (const pid of onPort(pm, s.port)) {
    const p = byPid.get(pid), from = !p || !p.mine ? null : started.has(pid) || (own && p.pgid === own) ? true : p.group === 'Docker / VMs' && VM_NAME.test(p.name) ? null : fromFolder(cwdMap[pid], svcDir(s));
    out[from ? 'mine' : from === null ? 'unsure' : 'other'].push(pid);
  }
  return out;
}
// the folders of what listens on saved servers' ports, before anything is decided about them
async function readHolders(pm, services, again) {
  const pids = [...new Set(services.flatMap((s) => onPort(pm, s.port)))];
  for (const pid of pids) if (again || !cwdMap[pid]) delete cwdMap[pid];
  try { await cwds(pids); } catch {} // unknown, then
}
const holderSay = (pid, list) => { const p = list.find((x) => x.pid === pid), d = cwdMap[pid]; return `${p ? p.name : 'another program'}${d && d !== '/' ? ` in ${short(d)}` : ''}`; };

// ---------- auto-detect dev servers that Brynfort doesn't manage ----------
const MARKERS = ['package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'build.sbt', 'pyproject.toml', 'requirements.txt', 'manage.py', 'Gemfile', 'go.mod', 'Cargo.toml',
  'composer.json', 'mix.exs', 'deno.json', 'Package.swift', 'pubspec.yaml', 'global.json'];
const MARKER_EXT = /\.(csproj|fsproj|sln)$/; // .NET projects are named after the project
const hasMarker = (d) => MARKERS.some((m) => fs.existsSync(path.join(d, m))) || (() => { try { return fs.readdirSync(d).some((f) => MARKER_EXT.test(f)); } catch { return false; } })();
const NOT_DEV = new Set(['Claude Code', 'Other AI agents', 'MCP servers', ...BROWSERS.map(([, n]) => n), 'Editors / IDE', 'Docker / VMs', 'Postgres', 'Redis', 'Other databases', 'Shells', 'Playwright browsers', 'Test workers', 'Build daemons', 'Simulators / emulators']);
const projCache = new Map();
function projectRoot(dir) {
  if (!dir || dir === '/' || !dir.startsWith(HOME + '/') || dir.startsWith(path.join(HOME, 'Library') + '/')) return null;
  if (projCache.has(dir)) return projCache.get(dir);
  let d = dir, found = null;
  for (let i = 0; i < 5 && d.length > HOME.length; i++, d = path.dirname(d)) if (hasMarker(d)) { found = d; break; }
  projCache.set(dir, found);
  return found;
}
// a server is named after its project's folder; Brynfort's own code by its name, whatever the clone's folder is called (it was devmon until 0.9)
const ownCode = new Map();
function projectName(dir) {
  if (!ownCode.has(dir)) { let n = ''; try { n = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name; } catch {} ownCode.set(dir, n === 'brynfort'); }
  return ownCode.get(dir) ? 'Brynfort' : path.basename(dir);
}
const interactiveShell = (cmd) => /^-?\S*\b(zsh|bash|sh|fish|login|tmux)\s*(-l|-i|--login)?\s*$/.test(cmd.trim());
const FRAMEWORKS = [
  [/next[- ]server|next dev|next\/dist/, 'Next.js'], [/nuxt/, 'Nuxt'], [/astro/, 'Astro'], [/remix|react-router dev/, 'Remix'], [/svelte-kit|sveltekit/, 'SvelteKit'],
  [/@angular\/cli|ng serve/, 'Angular'], [/\bvite\b/, 'Vite'], [/webpack/, 'webpack'], [/\b(expo|metro)\b(?!-)|react-native/, 'React Native'], [/storybook/, 'Storybook'],
  [/nest(js)?\b.*start|@nestjs/, 'NestJS'], [/spring-boot|springframework|org\.springframework/, 'Spring Boot'], [/quarkus/, 'Quarkus'], [/micronaut/, 'Micronaut'],
  [/manage\.py runserver|django/, 'Django'], [/flask/, 'Flask'], [/uvicorn|fastapi/, 'FastAPI'], [/gunicorn/, 'Gunicorn'], [/streamlit/, 'Streamlit'], [/jupyter/, 'Jupyter'],
  [/rails|puma/, 'Rails'], [/artisan serve|laravel/, 'Laravel'], [/phx\.server|phoenix/, 'Phoenix'], [/\bhugo\b/, 'Hugo'], [/jekyll/, 'Jekyll'],
  [/(^|\/)bun\b/m, 'Bun'], [/(^|\/)deno\b/m, 'Deno'], [/dotnet (watch|run)|aspnetcore|\.web\.dll/, 'ASP.NET'], [/flutter/, 'Flutter'], [/vapor/, 'Vapor'],
];
const GROUP_LABEL = { 'Java / Spring': 'Java', 'Node (other)': 'Node', 'Vite / bundlers': 'Node', 'Bun / Deno': 'Bun' };
const frameworkIn = (cmd) => (FRAMEWORKS.find(([re]) => re.test(String(cmd || '').toLowerCase())) || [])[1] || null;
function frameworkOf(commands, group, project) {
  const c = commands.toLowerCase();
  for (const [re, name] of FRAMEWORKS) if (re.test(c)) return name;
  if (group === 'Go' || fs.existsSync(path.join(project, 'go.mod'))) return 'Go';
  if (group === 'Rust' || fs.existsSync(path.join(project, 'Cargo.toml'))) return 'Rust';
  if (group === '.NET') return '.NET';
  return GROUP_LABEL[group] || (group === OTHER_GROUP ? 'server' : group);
}
function kindOf(group) { return group === 'Java / Spring' ? 'java' : /Next|Node|Vite/.test(group) ? 'node' : 'other'; }
// a found server's command as it is, only in here: what is sent to the page has its passwords hidden
let FOUND_CMD = new Map(); // 'auto-<pid>' → command
async function detectServers(list, pm, known) {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const cand = Object.entries(pm).map(([pid, ports]) => [byPid.get(+pid), ports.map(Number).filter((n) => n >= 1024)])
    .filter(([p, ports]) => p && p.mine && ports.length && p.pid !== process.pid && !known.has(p.pid) && !NOT_DEV.has(p.group));
  if (!cand.length) return [];
  await cwds(cand.map(([p]) => p.pid));
  const roots = new Map(); // launcher pid -> { ports, project, listener }
  for (const [p, ports] of cand) {
    const project = projectRoot(cwdMap[p.pid]);
    if (!project) continue;
    // climb to the command that launched it (npm run dev, ./mvnw ..., python manage.py ...), stopping at a terminal shell or Claude
    let root = p;
    for (let i = 0; i < 8; i++) {
      const up = byPid.get(root.ppid);
      if (!up || up.pid <= 1 || !up.mine || up.group === 'Claude Code' || /\/Contents\/MacOS\//.test(up.command) || interactiveShell(up.command)) break;
      root = up;
    }
    const r = roots.get(root.pid) || { root, ports: [], project, listener: p };
    r.ports.push(...ports); roots.set(root.pid, r);
  }
  await cwds([...roots.keys()]);
  FOUND_CMD = new Map([...roots.values()].map(({ root }) => [`auto-${root.pid}`, root.command]));
  return [...roots.values()].map(({ root, ports, project, listener }) => {
    const tree = treeOf([root.pid], list);
    let growth = null;
    for (const t of tree) { const h = PROC_HIST.get(t.pid); const g = h && slopeMbPerMin(h.samples); if (g != null) growth = (growth || 0) + g; }
    const port = Math.min(...ports);
    const fw = frameworkOf(tree.map((t) => t.command).join('\n'), listener.group, project);
    return {
      id: 'auto-' + root.pid, name: `${projectName(project)} (${fw})`, label: projectName(project), port, ports: [...new Set(ports)].sort((a, b) => a - b),
      cwd: cwdMap[root.pid] || project, project, cmd: SECRETS.redact(root.command), kind: kindOf(listener.group), fw, etime: root.etime, detected: true,
      exists: true, running: true, starting: false, managed: false, capMb: null,
      rss: tree.reduce((a, t) => a + t.rss, 0), top: Math.max(0, ...tree.map((t) => t.rss)), cpu: tree.reduce((a, t) => a + t.cpu, 0), pids: tree.map((t) => t.pid), memGroup: mainGroup(tree), growth,
    };
  });
}
// ---------- network (lib/network.js) ----------
// Totals every sample (cheap); per app from nettop, which watches all the time (watchApps)
const NET = require('./lib/network.js');
const NET_HIST = []; const NET_SEEN = new Map(); let NET_LAST = 0, LAST_PS = [];
async function netTotals() {
  try {
    if (IS_LINUX) return NET.parseProcNetDev(fs.readFileSync('/proc/net/dev', 'utf8'));
    const r = await run('netstat', ['-ibn'], 4000); return r.ok ? NET.parseNetstat(r.out) : null;
  } catch { return null; }
}
function netSample(cur, now) {
  if (!cur) return null;
  const m = NET.moved(NET_SEEN, cur.by), secs = (now - NET_LAST) / 1000, r = NET_LAST && secs > 0 ? { down: m.down / secs, up: m.up / secs, local: m.local / secs } : null;
  if (NET_LAST) usageNote((st) => USE.addTotal(st, now, m.down, m.up));
  NET_LAST = now;
  if (r) { NET_HIST.push({ t: now, down: Math.round(r.down), up: Math.round(r.up), local: Math.round(r.local) }); while (NET_HIST.length > 120) NET_HIST.shift(); }
  const last = NET_HIST[NET_HIST.length - 1];
  return { down: last ? last.down : 0, up: last ? last.up : 0, local: last ? last.local : 0, hist: NET_HIST.slice(-120), today: USE.brief(loadUsage(), now) };
}
// how much each app used per day (lib/net-usage.js), in data/net-usage.json: names and byte counts, never addresses
const USE = require('./lib/net-usage.js');
const usageFile = () => path.join(DATA_DIR, 'net-usage.json');
let USTORE = null, USAVED = 0;
const loadUsage = () => { if (USTORE) return USTORE; try { USTORE = USE.clean(JSON.parse(fs.readFileSync(usageFile(), 'utf8'))); } catch { USTORE = USE.empty(); } return USTORE; };
const resetUsage = () => { USTORE = USE.empty(); APPS_NOW = { t: 0, secs: APPS_SECS, used: [] }; USAVED = 0; try { fs.rmSync(usageFile(), { force: true }); } catch {} };
// a problem here (a full disk) never stops the sampler
function usageNote(fn, now = Date.now()) {
  try {
    const st = loadUsage(); fn(st);
    if (now - USAVED < 60000) return;
    USAVED = now; USE.trim(st, now);
    const tmp = `${usageFile()}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 }); fs.renameSync(tmp, usageFile());
  } catch (e) { console.error('network use:', e.message); }
}
const procNames = () => new Map(LAST_PS.map((p) => [p.pid, { name: p.name, group: p.group }]));
// Per app: one nettop after another, each watching for 10 s. It has to be watching: a single reading only knows the
// connections open at that moment and misses everything that opened and closed since the last one (measured: 0 of 20 MB in
// short downloads; watching counted all of it). Not one endless nettop: it holds its output back when that isn't a terminal.
// -t external: Wi-Fi/Ethernet only (a browser talking to a dev server isn't network use)
const APPS_SECS = 10;
const _netHooks = { nettop: () => run('nettop', ['-P', '-L', '3', '-s', String(APPS_SECS / 2), '-x', '-t', 'external', '-J', 'bytes_in,bytes_out'], (APPS_SECS + 15) * 1000) };
let APPS_NOW = { t: 0, secs: APPS_SECS, used: [] }; // the last watch, for the page's speeds
async function watchApps() {
  const before = procNames(); // a program that ends during the watch keeps its name
  let samples = [];
  try { const r = await _netHooks.nettop(); if (r && r.ok) samples = NET.parseNettopSamples(r.out); } catch (e) { console.error('nettop:', e.message); }
  if (samples.length < 2) return false;
  const now = Date.now(), after = procNames();
  const used = USE.watched(samples, (pid, name) => NET.appName(after.get(pid) || before.get(pid), name));
  APPS_NOW = { t: now, secs: APPS_SECS, used };
  if (used.length) usageNote((st) => USE.addApps(st, now, used), now);
  return true;
}
// from start(), for as long as Brynfort runs; a nettop that fails is tried again after half a minute
async function watchAppsForever() {
  if (IS_LINUX) return;
  for (;;) { const t = Date.now(), ok = await watchApps(); if (!ok || Date.now() - t < 1000) await new Promise((res) => setTimeout(res, 30000).unref()); }
}
async function networkView() {
  const tcp = await (IS_LINUX ? run('ss', ['-Htnp', 'state', 'established'], 4000) : run('lsof', ['-nP', '-iTCP', '-sTCP:ESTABLISHED'], 4000));
  const conns = tcp && tcp.ok ? (IS_LINUX ? NET.parseSsTcp(tcp.out) : NET.parseLsofTcp(tcp.out)) : [];
  const now = Date.now(), usage = USE.view(loadUsage(), now), measured = now - APPS_NOW.t < 60000;
  const apps = NET.apps({ used: measured ? APPS_NOW.used : [], secs: APPS_NOW.secs, measured, today: usage.today.apps, conns, procs: procNames() });
  const servers = [...(snap?.services || []), ...(snap?.detected || [])].filter((x) => x.running);
  const vis = NET.visitors(conns, servers.flatMap((x) => x.ports || (x.port ? [x.port] : [])));
  return { perApp: !IS_LINUX, apps: apps.slice(0, 25), conns: conns.length, usage,
    servers: servers.map((x) => ({ id: x.id, name: x.name, cwd: x.cwd, ports: x.ports || [x.port], visitors: (x.ports || [x.port]).reduce((a, p) => a + (vis[p] || 0), 0), rss: x.rss })) };
}
// every listening port with what holds it: the server it belongs to (whole tree's memory) or the process alone
function listening(list, pm, services, detected) {
  const byPid = new Map(list.map((p) => [p.pid, p])), owner = new Map();
  for (const x of [...services, ...detected]) for (const pid of x.pids || []) owner.set(pid, x);
  const out = [];
  for (const [pid, ports] of Object.entries(pm || {})) {
    const p = byPid.get(+pid); if (!p) continue;
    const sv = owner.get(+pid);
    for (const port of new Set(ports.map(Number))) {
      if (!(port > 0)) continue;
      out.push({ port, pid: +pid, name: p.name, group: p.group, rss: sv ? sv.rss : p.rss, mine: p.mine, etime: p.etime,
        sys: /^\/(System|usr\/(libexec|sbin|bin))\//.test(p.command), self: +pid === process.pid, // macOS's own, and Brynfort: never offered for stopping
        server: sv ? { id: sv.id, name: sv.name, saved: !sv.detected, fw: sv.fw || null } : null, dir: sv ? sv.project || sv.cwd : cwdMap[pid] || null });
    }
  }
  return out.sort((a, b) => a.port - b.port).slice(0, 200);
}
async function adoptService(id) {
  const d = (snap?.detected || []).find((x) => x.id === id);
  if (!d) return { ok: false, msg: 'That server is no longer running' };
  const full = FOUND_CMD.get(id); if (full == null) return { ok: false, msg: 'That server is no longer running' };
  // one with a password isn't saved: it would be kept as plain text, and without it the server couldn't start
  if (SECRETS.redact(full) !== full) return { ok: false, msg: `${d.name} seems to have a password or key in its command, so Brynfort doesn't save it. Put it in an environment variable or a settings file, start the server again, then save it.` };
  let sid = d.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'server';
  for (let i = 2; config.services.some((x) => x.id === sid); i++) sid = sid.replace(/-\d+$/, '') + '-' + i;
  const cmd = full.replace(/^\/bin\/(ba|z)?sh\s+(?=\.\/)/, '').trim();
  const from = d.cwd === HOME ? d.project : d.cwd; // started from the home folder: its project says more
  config.services.push({ id: sid, name: d.name, cwd: from.replace(HOME, '~'), port: d.port, capMb: d.kind === 'java' ? 1024 : 2048, kind: d.kind, cmd });
  saveConfig();
  return { ok: true, msg: `Saved ${d.name}. Brynfort can now start and stop it; check its command in config.json: ${cmd.slice(0, 120)}` };
}

// ---------- history + growth ----------
const SYS_HIST = [];               // 1 hour at 5 s
const PROC_HIST = new Map();       // pid -> { name, group, samples: [[t, rss]] } (10 min)
const LONG_HIST = new Map();       // pid -> [[t, rss]] every 30 s for 30 min: a leak or just warming up (lib/trend.js)
const SVC_HIST = new Map();        // server id -> its whole process tree's memory, the same way
const LAST_ACTIVE = new Map();     // pid -> last time cpu > 2%, or when Brynfort first saw it
const SEEN_ACTIVE = new Set();     // pids that really were active since then
function slopeMbPerMin(samples, windowMs = 10 * 60000) {
  const now = Date.now();
  const s = samples.filter(([t]) => now - t <= windowMs);
  if (s.length < 6 || s[s.length - 1][0] - s[0][0] < 2 * 60000) return null;
  const n = s.length, mx = s.reduce((a, [t]) => a + t, 0) / n, my = s.reduce((a, [, v]) => a + v, 0) / n;
  let num = 0, den = 0;
  for (const [t, v] of s) { num += (t - mx) * (v - my); den += (t - mx) ** 2; }
  return den ? (num / den) * 60000 / MB : null;
}

// growing in a way worth acting on: a leak, a climb that isn't settling, or fast growth too new to judge
// (without 30-min readings yet, fall back to the 10-minute slope, as before)
const isGrowing = (p) => { const k = p.trend?.kind;
  return k === 'leak' || (k === 'rising' && (p.trend.slope >= 5 || p.growth > 15)) || ((!k || k === 'new') && p.growth != null && p.growth > 15); };
const leakRank = (p) => (p.trend?.kind === 'leak' ? 1e6 : 0) + (p.trend?.slope || p.growth || 0);

// ---------- services ----------
const spawned = {}, spawnedAt = {}, spawnedTick = {}; // id -> pid of the process group we started, and when
// kept on disk, so a server that works from another folder is still known after Brynfort restarts
const SPAWNED_FILE = path.join(STATE_DIR, 'data', 'spawned.json');
function keepSpawned() {
  try { fs.mkdirSync(path.dirname(SPAWNED_FILE), { recursive: true }); const tmp = `${SPAWNED_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(Object.keys(spawned).map((id) => [id, spawned[id], spawnedAt[id], spawnedTick[id] || null])), { mode: 0o600 }); fs.renameSync(tmp, SPAWNED_FILE); } catch {}
}
function loadSpawned() {
  try { for (const [id, pid, at, tick] of JSON.parse(fs.readFileSync(SPAWNED_FILE, 'utf8'))) if (typeof id === 'string' && Object.hasOwn(spawned, id) === false && id !== '__proto__' && Number.isInteger(pid) && pid > 1 && at > 0) { spawned[id] = pid; spawnedAt[id] = at; if (typeof tick === 'string') spawnedTick[id] = tick; } } catch {}
}
// the process we started for this server, unless its pid has since gone to another program
function ourSpawn(id, list) {
  const pid = spawned[id]; if (!pid || !alive(pid)) return null;
  const p = list.find((x) => x.pid === pid), t = spawnedAt[id];
  if (p && p.mine && p.tick && spawnedTick[id]) return p.tick === spawnedTick[id] ? pid : null;
  return !p || (p.mine && (!p.born || (p.born[0] <= t + 1000 && p.born[1] >= t - 1000))) ? pid : null; // not listed yet: it has only just started
}
function treeOf(rootPids, list) {
  const kids = {}; for (const p of list) (kids[p.ppid] ||= []).push(p);
  const byPid = new Map(list.map((p) => [p.pid, p]));
  const out = new Map(), stack = [...rootPids];
  while (stack.length) {
    const pid = stack.pop(); if (out.has(pid)) continue;
    const p = byPid.get(pid); if (p) out.set(pid, p);
    for (const k of kids[pid] || []) stack.push(k.pid);
  }
  return [...out.values()];
}
function serviceStatus(list, pm) {
  return config.services.map((s) => {
    const h = portHolders(s, list, pm), own = h.spawn, listeners = [...h.mine, ...h.unsure];
    const roots = [...h.mine]; // only what is known to be this server is measured, learned from or stopped
    if (own) roots.push(own);
    const tree = treeOf(roots, list);
    const pids = tree.map((p) => p.pid);
    let growth = null;
    for (const pid of pids) { const h = PROC_HIST.get(pid); const g = h && slopeMbPerMin(h.samples); if (g != null) growth = (growth || 0) + g; }
    return {
      id: s.id, name: s.name, label: s.id, port: s.port, capMb: s.capMb, cwd: s.cwd, kind: s.kind, fw: frameworkIn(s.cmd), etime: tree.length ? tree[0].etime : null,
      exists: fs.existsSync(svcDir(s)),
      running: listeners.length > 0, starting: !listeners.length && tree.length > 0,
      managed: !!own, ...(h.unsure.length && !h.mine.length ? { unsure: true } : {}),
      ...(!listeners.length && h.other.length ? { taken: { pid: h.other[0], by: holderSay(h.other[0], list) } } : {}),
      rss: tree.reduce((a, p) => a + p.rss, 0), cpu: tree.reduce((a, p) => a + p.cpu, 0), pids, memGroup: mainGroup(tree), growth,
    };
  });
}
// ---------- smarter, step 3: acts before trouble ----------
// Before Brynfort starts a server (or a profile), it estimates what it will use (lib/forecast.js) and asks first when
// free memory would end up below "tight". Nothing is stopped without the person's click.
const FORECAST = require('./lib/forecast.js');
const LAST_SEEN = {}; // server id → MB it used the last time it ran (kept while Brynfort runs)
function availMbOf(s) { const m = s?.mem; if (!m) return null; return (m.freePct >= 0 ? (m.total * m.freePct) / 100 : m.total - m.used) / MB; }
function expectedFor(id) {
  const c = config.services.find((x) => x.id === id) || {};
  let baseline = null; try { baseline = PAT.baseline(loadPatterns(), `svc:${id}`, Date.now()); } catch {}
  return { id, name: c.name || id, ...FORECAST.expectedMb({ baseline, lastSeenMb: LAST_SEEN[id], capMb: c.capMb, kind: c.kind }) };
}
// ids to start; freedIds: what a profile (or Restart) stops first; keepIds: servers that stay (a profile's own
// members): never offered for stopping · null when there's no memory reading yet
function startPlan(ids, freedIds = [], keepIds = []) {
  const s = snap, avail = availMbOf(s);
  if (avail == null) return null;
  const live = [...(s.services || []), ...(s.detected || [])].filter((x) => (x.running || x.starting) && x.rss > 0);
  const freed = live.filter((x) => freedIds.includes(x.id)).map((x) => ({ id: x.id, name: x.name || x.label || x.id, mb: x.rss / MB }));
  const running = live.filter((x) => !freedIds.includes(x.id) && !ids.includes(x.id) && !keepIds.includes(x.id)).map((x) => ({ id: x.id, name: x.name || x.label || x.id, mb: x.rss / MB }));
  return FORECAST.projectStart({ totalMb: s.mem.total / MB, availMb: avail, warnFreePct: config.thresholds.warnFreePct, criticalFreePct: config.thresholds.criticalFreePct,
    starting: ids.map(expectedFor), running, freed });
}
const askFirst = (plan, ids) => ({ ok: false, confirm: { text: plan.text, level: plan.level, fits: plan.fits, learned: ids.every((id) => expectedFor(id).source === 'learned'),
  stop: plan.stopToFit.map((x) => ({ id: x.id, name: x.name, mb: Math.round(x.mb) })) } });
// macOS always has zsh; Linux uses the person's own shell (lib/linux.js loginShell)
const serverShell = () => { if (!IS_LINUX) return '/bin/zsh'; let own = process.env.SHELL; try { own = os.userInfo().shell || own; } catch {} return LINUX.loginShell(own); };
const _startHooks = { ports: () => ports(true), shell: serverShell, spawn: (cmd, args, opts) => spawn(cmd, args, opts) }; // tests never start real processes
// stop only what the person agreed to (and only if it is still running, and never one of keepIds), then wait for
// those processes to exit (the 5-second sampler sees the memory come back; this never re-runs it). Returns the ids
// that were stopped and are gone.
async function stopFirst(ids, keepIds = []) {
  const live = [...(snap?.services || []), ...(snap?.detected || [])].filter((x) => x.running || x.starting);
  const todo = live.filter((x) => (Array.isArray(ids) ? ids : []).map(String).includes(x.id) && !keepIds.includes(x.id));
  const stopped = [];
  for (const x of todo) { const r = await stopService(x.id); if (r.ok) stopped.push(x); }
  const pids = stopped.flatMap((x) => x.pids || []);
  for (let i = 0; i < 20 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 500));
  portCache.t = 0;
  return stopped.filter((x) => !(x.pids || []).some(alive)).map((x) => x.id);
}
async function startService(id, opts = {}) {
  const s = config.services.find((x) => x.id === id);
  if (!s) return { ok: false, msg: 'Unknown service' };
  const pm = await _startHooks.ports();
  if (onPort(pm, s.port).length) {
    const list = await _stopHooks.list(); await readHolders(pm, [s], true); const h = portHolders(s, list, pm);
    return { ok: false, msg: h.mine.length ? `${s.name} is already running on :${s.port}` : h.other.length ? `Port ${s.port} is used by ${holderSay(h.other[0], list)}, so ${s.name} can't start. Stop that first, or give ${s.name} another port.`
      : `Port ${s.port} is in use, so ${s.name} is probably already running. Brynfort can't see which program it is.` };
  }
  if (opts.stopFirst?.length) {
    const gone = await stopFirst(opts.stopFirst);
    // nothing could be stopped (already gone, or it refused): look again rather than start blind
    if (!gone.length && !opts.force) { const plan = startPlan([id]); if (plan && plan.level !== 'ok') return askFirst(plan, [id]); }
  } else if (!opts.force) { const plan = startPlan([id]); if (plan && plan.level !== 'ok') return askFirst(plan, [id]); }
  const cwd = svcDir(s);
  if (!fs.existsSync(cwd)) return { ok: false, msg: 'Folder not found: ' + cwd };
  const fd = fs.openSync(path.join(LOG_DIR, s.id + '.log'), 'w');
  const env = { ...process.env, ...(s.env || {}) };
  if (s.kind === 'node') env.NODE_OPTIONS = [s.env?.NODE_OPTIONS, `--max-old-space-size=${s.capMb}`].filter(Boolean).join(' '); // keep the user's own options
  const cmd = s.cmd.replaceAll('{cap}', s.capMb);
  const shell = _startHooks.shell();
  let child, err = null;
  try {
    child = _startHooks.spawn(shell, ['-lc', cmd], { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
    // a shell that is missing or may not run is reported as an event, and one nobody listens to would end Brynfort
    if (child.once) err = await new Promise((res) => { child.once('error', res); child.once('spawn', () => res(null)); });
  } catch (e) { err = e; }
  fs.closeSync(fd);
  if (err) return { ok: false, msg: `${s.name} didn't start: ${err.code === 'ENOENT' ? `${shell} is missing` : err.message}` };
  child.unref();
  spawned[s.id] = child.pid; spawnedAt[s.id] = Date.now(); if (IS_LINUX) spawnedTick[s.id] = LINUX.cpuTime(child.pid)?.start; else delete spawnedTick[s.id];
  keepSpawned();
  return { ok: true, msg: `Starting ${s.name}${s.kind === 'node' ? ` with a ${s.capMb} MB heap limit` : s.cmd.includes('{cap}') ? ` with a ${s.capMb} MB limit` : ''}. Log: ${short(path.join(LOG_DIR, s.id + '.log'))}` };
}
const recentStops = {}; const recentKills = new Map();
// asks every process to quit; the reason when not one of them could be asked (one that just ended is no failure)
function signalAll(pids) {
  let why = null, sent = 0;
  for (const pid of pids) {
    recentKills.set(pid, Date.now());
    try { process.kill(pid, 'SIGTERM'); sent++; } catch (e) { if (e.code === 'ESRCH') sent++; else why = e.code === 'EPERM' ? 'the system refused it' : e.message; }
  }
  return sent ? null : why;
}
// what was asked to quit and hasn't, a while later: ended at once, but only what is still the same process. A group's
// number can't be given out again while one of its own processes lives, so then the whole group may go.
function forceLater(rows, groups = [], tries = 2) {
  setTimeout(async () => {
    const list = await _stopHooks.list(); if (!list.length) return void (tries > 1 && forceLater(rows, groups, tries - 1));
    const left = list.filter((p) => p.mine && !PROTECTED.has(p.pid) && !keepsData(p) && rows.some((r) => sameProc(r, p)));
    // a Redis that is still saving gets the time it needs: then the group's other processes are ended one by one
    for (const g of groups) if (left.some((p) => p.pgid === g) && !list.some((p) => p.pgid === g && keepsData(p))) { try { process.kill(-g, 'SIGKILL'); } catch {} }
    for (const p of left) { try { process.kill(p.pid, 'SIGKILL'); } catch {} }
  }, _stopHooks.wait);
}
async function stopService(id, { restart = false } = {}) { // a restart takes its memory again, so it isn't counted as given back
  const d = (snap?.detected || []).find((x) => x.id === id);
  if (d) {
    const seen = snap.psAt || snap.t, list = await _stopHooks.list();
    if (!list.length) return { ok: false, msg: CANT_TELL };
    const rows = list.filter((p) => p.mine && d.pids.includes(p.pid) && !PROTECTED.has(p.pid) && startedBy(p, seen)), pids = rows.map((p) => p.pid);
    if (!pids.length) return { ok: false, msg: `${d.name} isn't running any more` };
    if (!restart) helpedStop(`Stopped ${d.name}`, pids);
    const no = signalAll(pids);
    if (no) return { ok: false, msg: `Couldn't stop ${d.name}: ${no}` };
    forceLater(rows);
    portCache.t = 0;
    return { ok: true, msg: `Stopping ${d.name}` };
  }
  const s = config.services.find((x) => x.id === id);
  if (!s) return { ok: false, msg: 'Unknown service' };
  const pm = await ports(true), list = await _stopHooks.list(); // the processes last: they are signalled right after
  if (!list.length) return { ok: false, msg: CANT_TELL };
  await readHolders(pm, [s], true);
  const st = serviceStatus(list, pm).find((x) => x.id === id);
  const groups = new Set();
  const byPid = new Map(list.map((p) => [p.pid, p])), own = ourSpawn(id, list);
  if (own && byPid.get(own)?.born) groups.add(own);
  const pids = st.pids.filter((pid) => byPid.get(pid)?.mine && !PROTECTED.has(pid));
  if (!pids.length && !groups.size) return { ok: false, msg: st.unsure ? `Brynfort can't tell which program holds port ${s.port}, so nothing was stopped. If it is a container, stop it in Docker.`
    : st.taken ? `${s.name} isn't running. Its port ${s.port} is used by ${st.taken.by}, which was left alone.` : `${s.name} isn't running` };
  if (!restart) helpedStop(`Stopped ${s.name}`, pids);
  for (const g of groups) { try { process.kill(-g, 'SIGTERM'); } catch {} }
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  forceLater(list.filter((p) => pids.includes(p.pid) || groups.has(p.pgid)), groups);
  delete spawned[id]; keepSpawned();
  recentStops[id] = Date.now();
  portCache.t = 0;
  return { ok: true, msg: `Stopping ${s.name}` };
}
async function restartService(id) {
  const r = await stopService(id, { restart: true });
  if (!r.ok && r.msg === CANT_TELL) return r; // it may well be running: a second copy would be worse
  if (!r.ok) return startService(id, { force: true });
  const s = config.services.find((x) => x.id === id);
  for (let i = 0; i < 20; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    const pm = await ports(true);
    if (!Object.values(pm).some((p) => p.includes(String(s.port)))) return startService(id, { force: true }); // its own memory came back: never ask
  }
  return { ok: false, msg: `Port ${s.port} is still busy; try again` };
}

// ---------- real memory of virtual machines and dev servers ----------
// Apple's Virtualization framework (Docker Desktop, OrbStack, Colima, UTM) runs a guest whose memory `ps` doesn't
// count: the VM process shows ~70 MB while it holds gigabytes. macOS's `footprint` gives the number Activity Monitor
// shows. The same goes for a dev server nobody has used for a while: macOS squeezes its memory, and `ps` then says 2 MB
// for a server that holds 60. So for those processes (only) Brynfort asks it, in one go, at most every 30 s.
const VM_FOOT = new Map(); // pid → { t, bytes }
const isVmProcess = (c) => /com\.apple\.Virtualization\.VirtualMachine/.test(c);
function parseFootprint(text) {
  const m = String(text || '').match(/phys_footprint:\s*([\d.]+)\s*(B|KB|MB|GB)\b/) || String(text || '').match(/Footprint:\s*([\d.]+)\s*(B|KB|MB|GB)\b/);
  return m ? Math.round(+m[1] * { B: 1, KB: 1024, MB: MB, GB: GB }[m[2]]) : null;
}
// what `footprint -p … -p …` says about each process: pid → bytes
function parseFootprints(text) {
  const out = new Map();
  for (const part of String(text || '').split(/^(?=.* \[\d+\]: \d+-bit)/m)) { const m = /^.* \[(\d+)\]: \d+-bit/.exec(part), b = m && parseFootprint(part); if (b) out.set(+m[1], b); }
  return out;
}
// the processes `ps` says too little about: virtual machines, and dev servers with what they started
function footprintPids(list, pm) {
  const byPid = new Map(list.map((p) => [p.pid, p])), mine = (p) => p && p.mine && p.pid !== process.pid;
  const dev = Object.entries(pm || {}).filter(([, l]) => l.some((x) => +x >= 1024)).map(([pid]) => byPid.get(+pid)).filter((p) => mine(p) && !NOT_DEV.has(p.group));
  return [...new Set([...list.filter((p) => isVmProcess(p.command)), ...treeOf(dev.map((p) => p.pid), list)].filter(mine).map((p) => p.pid))].slice(0, 80);
}
// Which of them to ask about now: all together once one is 30 s old, so it is one command every half minute. A small one
// waits until it has run for 15 s: a dev server's helpers come and go all the time, and each would cost a command.
function footprintDue(list, seen, now) {
  const age = (p) => { const f = seen.get(p.pid); return f ? now - f.t : Infinity; }, settled = (p) => seen.has(p.pid) || !p.born || p.rss > 300 * MB || now - p.born[0] >= 15000;
  const ready = list.filter(settled);
  return ready.some((p) => !(age(p) <= 30000)) ? ready.filter((p) => !(age(p) <= 10000)).map((p) => p.pid) : [];
}
async function realMemory(list, pm, now = Date.now()) {
  if (IS_LINUX) return;
  const pids = footprintPids(list, pm), of = new Set(pids), ask = footprintDue(list.filter((p) => of.has(p.pid)), VM_FOOT, now);
  if (ask.length) { const got = parseFootprints((await run('/usr/bin/footprint', ask.flatMap((pid) => ['-p', String(pid)]), 5000)).out); for (const pid of ask) VM_FOOT.set(pid, { t: now, bytes: got.get(pid) || null }); }
  const want = new Set(pids);
  for (const p of list) { const f = want.has(p.pid) && VM_FOOT.get(p.pid); if (f && f.bytes > p.rss) p.rss = f.bytes; }
  for (const pid of VM_FOOT.keys()) if (!want.has(pid)) VM_FOOT.delete(pid);
}

// ---------- sampler (runs even with no page open) ----------
let snap = null, prevSnap = null, CPU_SEEN = new Map();
// busy just now? Only from a fresh measurement; a process whose use can't be read is never called idle
function noteActivity(p, now) {
  const busy = p.recent !== false && p.recent !== null && p.cpu > 2;
  if (busy) SEEN_ACTIVE.add(p.pid);
  if (busy || p.recent === null || !LAST_ACTIVE.has(p.pid)) LAST_ACTIVE.set(p.pid, now);
}
async function sample() {
  const [mem, list, pm, dk, net] = await Promise.all([memory(), psList(), ports(), diskNow(), netTotals()]);
  if (IS_LINUX) PG.ownMemory(list, (pid) => { try { return fs.readFileSync(`/proc/${pid}/status`, 'utf8'); } catch { return ''; } }); // Postgres's shared memory, once
  try { await realMemory(list, pm); } catch {} // what VMs and dev servers really hold, not ps's number (above)
  { // a pid given to another program since the last look: nothing known about the old one is about the new one
    const was = new Map(LAST_PS.map((p) => [p.pid, p]));
    for (const p of list) { const o = was.get(p.pid); if (o && o.born && p.born && !sameProc(o, p)) { delete cwdMap[p.pid]; for (const m of [PROC_HIST, LONG_HIST, LAST_ACTIVE, SEEN_ACTIVE, recentKills]) m.delete(p.pid); } }
  }
  PROCS.see(list);
  if (IS_LINUX) CPU_SEEN = LINUX.recentCpu(list, CPU_SEEN, list.at, (pid, p) => p.stat);
  LAST_PS = list;
  absorbOffline();
  const c = cpu();
  const now = Date.now();
  if (mem.swapMoved != null) { SWAP_HIST.push([now, mem.swapMoved]); while (SWAP_HIST.length > 15) SWAP_HIST.shift(); mem.swapIO = swapActivity(SWAP_HIST); }
  const avail = mem.total - mem.used;
  SYS_HIST.push({ t: now, mem: Math.round(100 * mem.used / mem.total), cpu: c.avg, press: mem.freePct >= 0 ? 100 - mem.freePct : null, avail, io: mem.swapIO?.perSec ?? null });
  while (SYS_HIST.length > 720) SYS_HIST.shift();

  // per-process history (top 80 + all of mine over 100 MB)
  const byRss = [...list].sort((a, b) => b.rss - a.rss);
  const track = new Set(byRss.slice(0, 80).map((p) => p.pid));
  for (const p of list) if (p.mine && (p.rss > 100 * MB || p.group === 'Claude Code' || p.group === 'Other AI agents')) track.add(p.pid); // agents of any size: their page draws each one
  const livePids = new Set(list.map((p) => p.pid));
  for (const pid of PROC_HIST.keys()) if (!livePids.has(pid)) PROC_HIST.delete(pid);
  for (const pid of LONG_HIST.keys()) if (!livePids.has(pid) || !track.has(pid)) LONG_HIST.delete(pid);
  for (const pid of LAST_ACTIVE.keys()) if (!livePids.has(pid)) { LAST_ACTIVE.delete(pid); SEEN_ACTIVE.delete(pid); }
  for (const p of list) {
    noteActivity(p, now);
    if (!track.has(p.pid)) continue;
    const h = PROC_HIST.get(p.pid) || { samples: [] };
    h.name = p.name; h.group = p.group; h.samples.push([now, p.rss]);
    while (h.samples.length && now - h.samples[0][0] > 10 * 60000) h.samples.shift();
    PROC_HIST.set(p.pid, h);
    TREND.record(LONG_HIST, p.pid, now, p.rss);
  }

  await cwds(list.filter((p) => (p.group === 'Claude Code' || p.group === 'Other AI agents') && p.mine).map((p) => p.pid));

  // what the page shows of a command line: without the keys in it, worked out once per process
  const shownCommand = (h, c) => { if (!h) return SECRETS.redact(c).slice(0, 400); if (h.raw !== c) { h.raw = c; h.shown = SECRETS.redact(c).slice(0, 400); } return h.shown; };
  const decorate = (p) => {
    const h = PROC_HIST.get(p.pid);
    const xmx = p.command.match(/-Xmx(\S+)/), heap = p.command.match(/max-old-space-size=(\d+)/);
    return {
      pid: p.pid, ppid: p.ppid, name: p.name, group: p.group, rss: p.rss, cpu: p.cpu, etime: p.etime, mine: p.mine,
      command: shownCommand(h, p.command), ...(PG.isPart(p.command) ? { part: 'Postgres' } : RD.isHelper(p.command) ? { part: 'Redis' } : RD.isServer(p.command) ? { store: true } : ENG.isMachine(p.command) ? { store: 'vm' } : {}), ports: pm[p.pid], cwd: cwdMap[p.pid] || undefined,
      xmx: xmx && xmx[1], heapMb: heap && +heap[1],
      growth: h ? slopeMbPerMin(h.samples) : null,
      trend: LONG_HIST.has(p.pid) ? TREND.trend(LONG_HIST.get(p.pid), { now, java: javaLike(p) }) : null,
      idleMin: Math.round((now - (LAST_ACTIVE.get(p.pid) ?? now)) / 60000),
      ...(p.group === 'Claude Code' || p.group === 'Other AI agents' ? { line: TREND.line(LONG_HIST.get(p.pid), now), quiet: !SEEN_ACTIVE.has(p.pid) } : {}),
      ...(p.group === 'Other AI agents' ? { agent: agentName(p.command) } : {}),
    };
  };
  const groups = {};
  for (const p of list) { const g = (groups[p.group] ||= { name: p.group, rss: 0, cpu: 0, count: 0 }); g.rss += p.rss; g.cpu += p.cpu; g.count++; }

  if (!IS_LINUX && groups.Postgres?.count > 1) groups.Postgres.upTo = true; // macOS can't say how much of it is shared between its processes

  // whole-machine forecast: how fast is available memory shrinking?
  const availSlope = slopeMbPerMin(SYS_HIST.map((h) => [h.t, h.avail]), 5 * 60000);
  const floor = 0.05 * mem.total;
  const minutesLeft = availSlope != null && availSlope < -5 ? Math.max(0, (avail - floor) / MB / -availSlope) : null;

  const mine = byRss.filter((p) => p.mine).map(decorate);
  await readHolders(pm, config.services);
  const services = serviceStatus(list, pm);
  const detected = await detectServers(list, pm, new Set(services.flatMap((x) => x.pids)));
  const javaPids = new Set(list.filter(javaLike).map((p) => p.pid));
  for (const x of [...services, ...detected]) { // a leak or warming up, for the server as a whole
    TREND.record(SVC_HIST, x.id, now, x.rss, x.running);
    x.trend = x.running && SVC_HIST.has(x.id) ? TREND.trend(SVC_HIST.get(x.id), { now, capBytes: x.capMb && x.kind !== 'node' ? x.capMb * MB : 0, java: (x.pids || []).some((pid) => javaPids.has(pid)) }) : null; // Node: its limit is for each process's heap, not for all of it
  }
  for (const id of SVC_HIST.keys()) if (![...services, ...detected].some((x) => x.id === id)) SVC_HIST.delete(id);
  const live = new Set(list.map((p) => p.pid));
  for (const k in cwdMap) if (!live.has(+k)) delete cwdMap[k];
  snap = {
    t: now, psAt: list.at || now, host: os.hostname(), platform: process.platform, osName: OS_NAME, mem, cpu: c, disk: dk,
    // minutesLeft = urgent only (see minsLeft); trendMinutes = the raw trend, shown as information
    forecast: { availSlopeMbMin: availSlope, trendMinutes: minutesLeft, minutesLeft: minsLeft({ mem, forecast: { minutesLeft } }) },
    top: byRss.slice(0, 60).map(decorate),
    claude: mine.filter((p) => p.group === 'Claude Code'),
    // other coding agents: only the top process of each session (their helpers are children of it)
    agents: mine.filter((p) => p.group === 'Other AI agents' && !mine.some((q) => q.pid === p.ppid && q.group === 'Other AI agents')),
    // a steady climb, or one still too new to judge that grows fast; not one that has levelled off or comes and goes
    leaks: mine.filter((p) => p.rss > 250 * MB && isGrowing(p)).sort((a, b) => leakRank(b) - leakRank(a)).slice(0, 8),
    orphans: leftovers(mine),
    groups: Object.values(groups).sort((a, b) => b.rss - a.rss),
    services, detected,
    ports: listening(list, pm, services, detected), // every port something of yours listens on (on the Servers page)
    net: netSample(net, now), // bytes per second now, and the last 10 minutes (the Network page)
    autoCleanup: config.autoCleanup, notifyOn: config.notify, autoRestart: config.autoRestart, guardClaude: config.guardClaude, guardSecurity: config.guardSecurity !== false, guardWork: config.guardWork !== false,
    roles: config.roles ?? null, // lib/roles.js: what kind of developer; null = not asked yet
    notices: NOTICES, quietUntil: quietUntil > Date.now() ? quietUntil : 0, notifyVia: notifyVia(), // recent notifications (the menu-bar app shows them) and how they are sent
    profiles: config.profiles, profileJob, thresholds: config.thresholds, version: VERSION, update: updateView(), port: PORT,
    hist: SYS_HIST.slice(-120),
    events: EVENTS.slice(-30).reverse(),
    claudeHooks: claudeHooksInstalled(), agentHooks: agentHooks(), hookCalls: HOOK_CALLS, blocked: blockedList(),
  };
  snap.patterns = safePatterns(snap, now); // unusual for you, and how many suggestions are waiting
  snap.costs = safeCosts(list, now); // what agents' commands really needed (lib/costs.js)
  await followBuilds(list, now); snap.builds = BUILDS.view(BUILD_SEEN, now);
  snap.jvms = await safeJvms(list, [...snap.services, ...snap.detected], now); // heap, GC, threads per JVM (lib/jvm.js)
  try { snap.helped = HELPED.view(loadHelped(), now); } catch { snap.helped = null; } // what Brynfort did for you (lib/helped.js)
  snap.week = safeWeek(snap, now); // the last 7 days next to the 7 before (lib/weekly.js)
  for (const x of snap.services) if (x.running && x.rss > 0) LAST_SEEN[x.id] = Math.round(x.rss / MB);
  const prev = prevSnap; prevSnap = snap;
  persistHistory(snap);
  safeObserve(list, pm, snap); // what started, ended or slept (lib/observe.js)
  snap.changes = OBSERVED.recent(60 * 60000).slice(-200); // for "Why is it slow?": what started just before
  if (prev) detectExits(prev, snap);
  await autoRestartCheck(snap);
  await guard(snap);
  if (now - GUARD_CHECKED > 60_000) { GUARD_CHECKED = now; try { guardWatch(now); } catch (e) { console.error('guard watch:', e.message); } }
}

// ---------- guard: notifications + optional auto-cleanup ----------
let lastNotify = 0, lastAuto = 0;
const short = (p) => (p || '').replace(/^\/Users\/[^/]+/, '~');
async function guard(s) {
  const m = s.mem;
  const T = config.thresholds;
  const critical = m.freePct >= 0 && m.freePct < T.criticalFreePct;
  const soon = minsLeft(s) != null && minsLeft(s) < T.alertMinutes;
  const bigClaude = [...s.claude].sort((a, b) => b.rss - a.rss)[0];
  if ((critical || soon) && config.autoCleanup && Date.now() - lastAuto > 2 * 60000) {
    lastAuto = Date.now();
    const r = await freeMemory(true);
    if (r.count) notify(`Auto-cleanup stopped ${r.count} leftover process(es).`);
  }
  if (!config.notify || Date.now() - lastNotify < 5 * 60000 || Date.now() < quietUntil) return;
  let msg = null, actions = [];
  if (critical || soon) {
    msg = critical ? `Memory critical: ${m.freePct}% free.` : `Memory runs out in about ${Math.round(s.forecast.minutesLeft)} min.`;
    if (bigClaude && bigClaude.rss > 700 * MB) msg += ` Run /compact in the Claude session in ${short(bigClaude.cwd)} (${(bigClaude.rss / GB).toFixed(1)} GB).`;
    else if (s.leaks[0]) msg += ` ${s.leaks[0].name} is growing ${Math.round(s.leaks[0].growth)} MB/min.`;
    else { try { const w = whyAt(HIST24, Date.now()); if (w.summary) msg += ` Mostly: ${w.summary}.`; } catch {} } // what grew or started
    actions = ALERTS.memoryFixes(s); // one-click fixes the menu-bar notification offers (lib/alerts.js)
  } else if (bigClaude && bigClaude.rss > 1.5 * GB) {
    msg = `Claude session in ${short(bigClaude.cwd)} is using ${(bigClaude.rss / GB).toFixed(1)} GB. Run /compact, or restart with claude --continue.`;
    actions = [{ kind: 'snooze', label: 'Quiet for 1 hour' }];
  }
  if (msg) { lastNotify = Date.now(); notify(msg, actions); weekNote((st, t) => WEEK.count(st, t, 'alerts')); }
}
// Notifications. On macOS the menu-bar app shows them when it can (clicking opens the dashboard): it polls
// /api/stats?client=bar&notify=granted and picks them up from snap.notices. Without it: terminal-notifier
// (also opens the dashboard), else osascript, whose notifications belong to Script Editor and open it when clicked.
const NOTICES = []; let noticeId = Date.now();
const ALERTS = require('./lib/alerts.js');
let quietUntil = 0; // "Quiet for 1 hour" on a notification: the guard's alerts wait (crashes still notify)
const BAR = { t: 0, notify: 'unknown' };
const barNotifies = () => BAR.notify === 'granted' && Date.now() - BAR.t < 20000;
const terminalNotifier = () => ['/opt/homebrew/bin/terminal-notifier', '/usr/local/bin/terminal-notifier'].find((p) => fs.existsSync(p));
function notifyVia() { return IS_LINUX ? 'notify-send' : barNotifies() ? 'menu-bar app' : terminalNotifier() ? 'terminal-notifier' : 'osascript'; }
// actions: fixes the menu-bar app shows as buttons on the notification ({ kind, label, server? }, see lib/alerts.js);
// the server keeps them and runs the one chosen (noticeAction), so the app never names a process itself
function notify(msg, actions) {
  NOTICES.push({ id: ++noticeId, t: Date.now(), msg, actions: ALERTS.withIds(actions) });
  while (NOTICES.length > 20) NOTICES.shift();
  if (process.env.NODE_TEST_CONTEXT) return; // under node --test: keep the notice, never pop a real notification
  const via = notifyVia();
  if (via === 'notify-send') run('notify-send', ['-a', 'Brynfort', 'Brynfort', msg]); // libnotify; does nothing if it isn't installed
  else if (via === 'terminal-notifier') run(terminalNotifier(), ['-title', 'Brynfort', '-message', msg, '-open', `http://localhost:${PORT}`, '-group', 'devmon', '-sound', 'Funk']);
  else if (via === 'osascript') run('osascript', ['-e', `display notification ${JSON.stringify(msg)} with title "Brynfort" sound name "Funk"`]);
  // 'menu-bar app': it shows the notice on its next poll (within 5 s)
}

async function noticeAction(id, actionId) {
  const n = NOTICES.find((x) => x.id === +id), a = n?.actions.find((x) => x.id === actionId);
  const why = ALERTS.stale(n, a, Date.now(), snap);
  if (why) return { ok: false, msg: why };
  let r;
  if (a.kind === 'stop-server') r = await stopService(a.server);
  else if (a.kind === 'restart-server') r = await restartService(a.server);
  else if (a.kind === 'free') r = await freeMemory(false);
  else if (a.kind === 'snooze') { quietUntil = Date.now() + 3600000; r = { ok: true, msg: 'Brynfort will stay quiet about memory for an hour. Crashes still notify.' }; }
  else if (a.kind === 'test') r = { ok: true, msg: 'Buttons work. A low-memory alert offers fixes here, such as stopping your biggest dev server.' };
  else if (a.kind === 'copy') r = { ok: true, msg: 'Copied.' }; // the menu-bar app copies the text itself
  else return { ok: false, msg: 'Unknown action.' };
  if (r.ok) a.done = true;
  if (r.ok && a.kind !== 'test') weekNote((st, t) => WEEK.count(st, t, 'fixes'));
  return r;
}

// ---------- what Brynfort did for you (lib/helped.js), in data/helped.json: only what really happened ----------
const HELPED = require('./lib/helped.js');
const helpedFile = () => path.join(DATA_DIR, 'helped.json');
let HSTORE = null;
function saveHelped() { const tmp = `${helpedFile()}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(HSTORE), { mode: 0o600 }); fs.renameSync(tmp, helpedFile()); }
function loadHelped() {
  if (HSTORE) return HSTORE;
  try { HSTORE = HELPED.clean(JSON.parse(fs.readFileSync(helpedFile(), 'utf8'))); }
  catch (e) { HSTORE = HELPED.empty(Date.now()); if (e.code === 'ENOENT') try { saveHelped(); } catch {} } // "since" has to survive a restart, also before anything is counted
  return HSTORE;
}
const resetHelped = () => { HSTORE = null; try { fs.rmSync(helpedFile(), { force: true }); } catch {} };
// a problem here (a full disk) never gets in the way of the action itself
function helped(kind, what, bytes) {
  try {
    if (!HELPED.add(loadHelped(), Date.now(), kind, what, bytes)) return;
    saveHelped();
  } catch (e) { console.error('helped:', e.message); }
}
// after a stop: what the processes held, for those that have really ended by then (a server gets 8 s to close by itself)
const _helpedHooks = { wait: 10000 }, HELP_WAITING = new Set(); // pids waiting to be counted: pressing Stop twice counts once
function helpedStop(what, pids) {
  const held = new Map(LAST_PS.map((p) => [p.pid, p.rss])), procs = [...new Set(pids)].filter((pid) => held.has(pid) && !HELP_WAITING.has(pid) && alive(pid));
  for (const pid of procs) HELP_WAITING.add(pid);
  if (procs.length) setTimeout(() => {
    for (const pid of procs) HELP_WAITING.delete(pid);
    helped('mem', what, procs.filter((pid) => !alive(pid)).reduce((a, pid) => a + held.get(pid), 0));
  }, _helpedHooks.wait).unref();
}

// ---------- actions ----------
const PROTECTED = new Set([0, 1, process.pid]);
// seen: when the list was read in which someone picked this process. One that started later only has its old number.
async function kill(pid, force, seen) {
  pid = +pid;
  // one process only: 0 and negative pids signal whole process groups (-1: every process you own)
  if (!Number.isInteger(pid) || pid <= 0 || pid > 2 ** 31 - 1) return { ok: false, msg: 'Not a process id.' };
  if (PROTECTED.has(pid)) return { ok: false, msg: 'That process is protected.' };
  if (!(seen > 0)) return { ok: false, msg: 'This page is older than Brynfort. Reload it, then try again.' };
  const list = await _stopHooks.list(), p = list.find((x) => x.pid === pid);
  if (!list.length) return { ok: false, msg: CANT_TELL };
  if (!p) return { ok: false, msg: 'It isn\'t running any more.' };
  if (!p.mine) return { ok: false, msg: 'Not your process (needs sudo).' };
  if (!startedBy(p, seen)) return { ok: false, msg: `Nothing was stopped: the process you picked has ended, and its number (${pid}) now belongs to ${p.name}.` };
  // a forced end of one makes Postgres close every connection and repair itself
  if (PG.isPart(p.command)) return { ok: false, msg: 'Nothing was stopped: this is one connection or helper of Postgres. Close the app that uses it, or stop Postgres itself.' };
  if (RD.isHelper(p.command)) return { ok: false, msg: 'Nothing was stopped: this is Redis saving its data to disk. If it is ended, Redis may refuse new data. Let it finish.' };
  if (force && ENG.isMachine(p.command)) return { ok: false, msg: 'Nothing was stopped: a forced end is like pulling the plug on every container and virtual machine in it, and can damage their data. Quit the app that runs it, such as Docker Desktop or Colima.' };
  if (force && RD.isServer(p.command)) return { ok: false, msg: 'Nothing was stopped: a forced end would lose what Redis hasn\'t saved. Use Stop, which lets it save first. If it keeps running, its last save probably failed: its log says why.' };
  recentKills.set(pid, Date.now());
  helpedStop(`Stopped ${NET.appName(p, p.name)}`, [pid]);
  try { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); return { ok: true, msg: `Sent ${force ? 'SIGKILL' : 'SIGTERM'} to ${pid}` }; }
  catch (e) { return { ok: false, msg: e.code === 'EPERM' ? 'Not your process (needs sudo).' : e.message }; }
}
async function killGroup(group) {
  const allowed = STOPPABLE_GROUPS;
  if (!allowed.includes(group)) return { ok: false, msg: 'Group stop only allowed for: ' + allowed.join(', ') };
  if (group === 'Build daemons') {
    let n = 0, left = 0; const pids = [...BUILD_SEEN.keys()], done = []; for (const pid of pids) (await stopHelper(pid)).ok ? (n++, done.push(pid)) : left++;
    helpedStop('Stopped build helpers', done); return { ok: n > 0, msg: `${n ? `Stopped ${n} quiet build helper${n > 1 ? 's' : ''}.` : 'No build helper was stopped.'}${left ? ` ${left} ${left > 1 ? 'were' : 'was'} left alone: working now, or not watched long enough to know.` : ''}` };
  }
  const list = await psList(); let n = 0;
  helpedStop(`Stopped ${group}`, list.filter((p) => p.mine && p.group === group && p.pid !== process.pid).map((p) => p.pid));
  for (const p of list) if (p.mine && p.group === group && p.pid !== process.pid) { try { process.kill(p.pid, 'SIGTERM'); n++; } catch {} }
  return { ok: true, msg: `Stopped ${n} ${group.toLowerCase()} process(es).` };
}
// Safe cleanup: only orphaned (parent died) Playwright browsers + test workers, then try purge.
// only: the pids someone was shown and agreed to; without it, every leftover. Each is checked again: it must still be one.
const leftovers = (list, only) => list.filter((p) => p.mine && p.ppid === 1 && ORPHAN_GROUPS.includes(p.group) && (!Array.isArray(only) || only.includes(p.pid)));
async function freeMemory(silent, only) {
  let count = 0;
  const left = leftovers(await psList(), only);
  helpedStop('Stopped leftover test and browser processes', left.map((p) => p.pid));
  for (const p of left) { try { process.kill(p.pid, 'SIGTERM'); count++; } catch {} }
  const pg = IS_LINUX ? { ok: false } : await run('sudo', ['-n', '/usr/sbin/purge'], 60000);
  const msg = `Stopped ${count} leftover process(es).` + (pg.ok ? ' Purged cached memory.' : '');
  return { ok: true, count, msg: silent || count ? msg : msg + ' Nothing leftover. To free more, stop a dev server or an old Claude session.' };
}
async function purge() {
  if (IS_LINUX) return { ok: false, msg: 'Purging cached memory is macOS-only. Linux frees file cache on its own when memory is needed.' };
  const r = await run('sudo', ['-n', '/usr/sbin/purge'], 60000);
  return r.ok ? { ok: true, msg: 'Purged cached memory.' } : { ok: false, msg: 'purge needs your password. Run in a terminal:  sudo purge' };
}

// ---------- caches ----------
// Per-project caches: [path inside the project, what it is, true = unsafe to delete while its dev server runs, file that must exist]
const PROJECT_CACHES = [
  ['.next/cache', 'Next.js build cache', false], ['.next/dev', 'Next.js dev-server cache', true],
  ['node_modules/.vite', 'Vite dependency cache', true], ['node_modules/.cache', 'Tool cache (Babel, webpack, ESLint…)', false],
  ['.turbo', 'Turborepo cache', false], ['.parcel-cache', 'Parcel cache', true], ['.angular/cache', 'Angular cache', true],
  ['.nuxt', 'Nuxt build output', true], ['.svelte-kit', 'SvelteKit build output', true],
  ['target', 'Rust build output', true, 'Cargo.toml'], ['_build', 'Elixir build output', true, 'mix.exs'], ['.build', 'Swift build output', true, 'Package.swift'],
  ['.dart_tool', 'Dart tool cache', true, 'pubspec.yaml'], ['build', 'Flutter build output', true, 'pubspec.yaml'],
  ['storage/framework/cache', 'Laravel cache', false, 'artisan'], ['tmp/cache', 'Rails cache', false, 'Gemfile'], ['.mypy_cache', 'mypy cache', false], ['.ruff_cache', 'Ruff cache', false], ['.gradle', 'Gradle project cache', true, 'settings.gradle'], ['.gradle', 'Gradle project cache', true, 'settings.gradle.kts'],
];
// Shared caches in your home folder: everything here is re-downloaded or rebuilt when needed
const HOME_CACHES = [
  ['.npm/_cacache', 'npm download cache'], ['.npm/_npx', 'npx downloads'], ['Library/Caches/Yarn', 'Yarn cache'], ['Library/pnpm/store', 'pnpm store'], ['.bun/install/cache', 'Bun cache'],
  ['Library/Caches/pip', 'pip cache'], ['.cache/uv', 'uv cache'], ['Library/Caches/go-build', 'Go build cache'],
  ['.gradle/caches', 'Gradle caches'], ['Library/Developer/Xcode/DerivedData', 'Xcode DerivedData'], ['Library/Developer/CoreSimulator/Caches', 'iOS Simulator caches'],
  ['Library/Caches/Homebrew', 'Homebrew downloads'], ['.nuget/packages', 'NuGet packages'], ['.cargo/registry', 'Cargo registry'],
  ['.m2/repository', 'Maven repository'], ['.gradle/wrapper/dists', 'Gradle versions'], ['.pub-cache', 'Dart/Flutter packages'],
  ['Library/Caches/CocoaPods', 'CocoaPods cache'], ['Library/Caches/composer', 'Composer cache'], ['Library/Caches/deno', 'Deno cache'], ['.cache/huggingface/hub', 'Hugging Face models'], ['Library/Caches/ms-playwright', 'Playwright browsers'], ['Library/Caches/ms-playwright-mcp', 'Playwright MCP profiles'],
  ['Library/Caches/Google/Chrome', 'Chrome cache'], ['Library/Caches/BraveSoftware/Brave-Browser', 'Brave cache'], ['Library/Caches/Microsoft Edge', 'Edge cache'], ['Library/Caches/Arc', 'Arc cache'],
];
// config.extraCaches split into shared paths and per-project folders. Project folders count as "live"
// (never deleted while that project's server runs), since Brynfort can't know whether the server uses them.
function userCaches() {
  const shared = [], project = [];
  for (const c of config.extraCaches || []) {
    const p = cachePathProblem(c.path) ? null : String(c.path);
    if (!p) continue;
    if (/^[~/]/.test(p)) shared.push([p.replace(/^~(?=\/)/, HOME), c.label || p]);
    else project.push([p, c.label || p, true]);
  }
  return { shared, project };
}
// A cache path the user may add, or why not. Clearing deletes the folder, so refuse anything that could be a home or system folder.
const KEEP = ['Desktop', 'Documents', 'Downloads', 'Library', 'Pictures', 'Music', 'Movies', 'Public', 'Applications', '.ssh', '.config', '.gnupg', '.local', 'snap'];
// macOS folders ignore case: ~/documents is ~/Documents
const keptTop = (name) => KEEP.find((k) => k.toLowerCase() === String(name).toLowerCase());
function cachePathProblem(raw, home = HOME) {
  const p = String(raw || '').trim();
  if (!p) return 'is empty';
  if (p.split('/').includes('..')) return 'may not contain ".."';
  if (/^[~/]/.test(p)) {
    const abs = path.resolve(p.replace(/^~(?=\/|$)/, home));
    if (!abs.startsWith(home + path.sep)) return 'must be inside your home folder';
    const parts = path.relative(home, abs).split(path.sep);
    if (parts.length < 2) return 'must be at least two folders below your home folder, e.g. ~/.cache/my-tool';
    if (keptTop(parts[0]) && parts.length < 3) return `is too close to ~/${keptTop(parts[0])}; name the cache folder inside it, e.g. ~/${keptTop(parts[0])}/${parts[1]}/cache`;
    return null;
  }
  const parts = p.replace(/\/+$/, '').split('/');
  if (['.', '.git'].includes(parts[0])) return 'may not be the project itself or inside .git';
  if (parts.length === 1 && ['src', 'app', 'lib', 'pages', 'public', 'test', 'tests', 'docs', 'node_modules'].includes(parts[0])) return 'looks like part of the project, not a cache';
  return null;
}
// A disk map rule, or why not. "cache" deletes, so it gets the cache-folder checks; "files" may not hand over a whole
// top-level folder like ~/Documents; "keep" only hides buttons, so any folder inside home will do.
const DISK_RULE_AS = ['cache', 'files', 'keep'];
function diskRuleProblem(r, home = HOME) {
  if (!DISK_RULE_AS.includes(r.as)) return 'must be marked as cache, files or keep';
  const p = String(r.path || '').trim().replace(/\/+$/, '');
  if (p.split('/').includes('..')) return 'may not contain ".."';
  if (!/^[~/]/.test(p)) { // a bare name, matched anywhere below home
    if (p.includes('/') || ['.', '.git'].includes(p)) return 'must be ~/… or a single folder name';
    if (r.as !== 'keep' && DM.NAME_DENY.some((n) => n.toLowerCase() === p.toLowerCase())) return 'is a folder name too common (or too important) to hand over everywhere; give its full ~/… path instead';
  }
  if (r.as === 'cache') return cachePathProblem(p, home);
  if (/^[~/]/.test(p)) {
    const abs = path.resolve(p.replace(/^~(?=\/|$)/, home));
    if (!abs.startsWith(home + path.sep)) return 'must be inside your home folder';
    const parts = path.relative(home, abs).split(path.sep);
    if (r.as === 'files' && keptTop(parts[0]) && parts.length < 2) return `would hand over all of ~/${keptTop(parts[0])}; name a folder inside it`;
    return null;
  }
  if (p.includes('/') || ['.', '.git'].includes(p)) return 'must be ~/… or a single folder name';
  if (r.as === 'files' && ['src', 'app', 'lib', 'node_modules', 'Documents', 'Desktop', 'Downloads'].includes(p)) return 'is too common a name to hand over everywhere';
  return null;
}
// a project's name for the table: "shop/android" rather than just "android" for generic folder names
const GENERIC_DIRS = new Set(['android', 'ios', 'web', 'app', 'apps', 'mobile', 'frontend', 'backend', 'client', 'server', 'api', 'packages', 'src', 'www', 'site', 'admin', 'docs']);
const projectLabel = (dir) => GENERIC_DIRS.has(path.basename(dir).toLowerCase()) ? `${path.basename(path.dirname(dir))}/${path.basename(dir)}` : path.basename(dir);
let cacheCache = { t: 0, list: [] };
async function caches(force) {
  if (!force && Date.now() - cacheCache.t < 60000) return cacheCache.list;
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const [rel, kind, live, marker] of [...PROJECT_CACHES, ...userCaches().project]) {
      const p = path.join(dir, rel);
      if ((!marker || fs.existsSync(path.join(dir, marker))) && fs.existsSync(p)) found.push({ path: p, kind, live, dir, project: projectLabel(dir), custom: userCaches().project.some(([r]) => r === rel) });
    }
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'target', 'build', 'dist', 'vendor', 'Pods'].includes(e.name)) walk(path.join(dir, e.name), depth + 1);
  };
  const dirs = ROOT ? [ROOT] : [...new Set([...config.services.map(svcDir), ...(snap?.detected || []).map((d) => d.project)])];
  for (const dir of dirs) walk(dir, ROOT ? 0 : 1);
  for (let i = found.length - 1; i >= 0; i--) if (found.findIndex((f) => f.path === found[i].path) !== i) found.splice(i, 1);
  for (const [rel, kind] of IS_LINUX ? [...HOME_CACHES.filter(([r]) => !r.startsWith('Library/')), ...LINUX.HOME_CACHES] : HOME_CACHES) { const p = path.join(HOME, rel); if (fs.existsSync(p)) found.push({ path: p, kind, project: '~' }); }
  for (const [p, kind] of userCaches().shared) if (fs.existsSync(p) && !found.some((f) => f.path === p)) found.push({ path: p, kind, project: '~', custom: true });
  for (const f of found) Object.assign(f, cacheInfo(f.kind, f.custom)); // what it is, what clearing it costs
  await Promise.all(found.map(async (f) => { const r = await run('du', ['-sk', f.path], 30000); f.size = +(r.out.split(/\s/)[0] || 0) * 1024; }));
  cacheCache = { t: Date.now(), list: found.filter((f) => f.size >= MB).sort((a, b) => b.size - a.size) };
  return cacheCache.list;
}
// the running dev server a project's cache belongs to, for caches that are unsafe to delete meanwhile
function serverOn(hit) {
  if (!hit.live) return null;
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  return [...(snap?.services || []), ...(snap?.detected || [])].find((s) => {
    const d = s.project || svcDir(s);
    return (s.running || s.starting) && (inside(d, hit.dir) || inside(hit.dir, d));
  }) || null;
}
// Seams for tests: which programs run, and the disk's free space.
const _cacheHooks = { procs: () => psList().catch(() => []), disk: () => disk().catch(() => ({ avail: NaN })) };
const lowDisk = (d) => d.avail > 0 && d.avail < ADVICE.LOW_DISK; // unreadable: not "low", so nothing extra is recommended
const adviceFor = (c, procs, low) => ADVICE.advise(c, { procs, lowDisk: low, server: serverOn(c)?.name || null });
// the caches with advice from right now: sizes may be a minute old, what's running never is
async function cachesAdvised(force) {
  const [list, procs, d] = await Promise.all([caches(force), _cacheHooks.procs(), _cacheHooks.disk()]);
  return list.map((c) => ({ ...c, advice: adviceFor(c, procs, lowDisk(d)) }));
}
// Clears the caches the user confirmed, each checked again just before: one that is no longer "OK to clear" is left alone.
async function clearRecommended(paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 500) return { ok: false, msg: 'Nothing to clear.' };
  const before = await _cacheHooks.disk(), low = lowDisk(before), list = await caches(), done = [], left = [];
  for (const p of new Set(paths)) {
    const c = list.find((x) => x.path === p);
    if (!c) { left.push('one is no longer in the list'); continue; }
    const a = adviceFor(c, await _cacheHooks.procs(), low);
    if (a.verdict !== 'clear') { left.push(`${c.kind}: ${a.why}`); continue; }
    const r = await clearCache(p);
    if (r.ok) done.push(c); else left.push(r.msg);
  }
  const after = await _cacheHooks.disk(), size = done.reduce((s, c) => s + c.size, 0);
  const space = before.avail > 0 && after.avail > 0 ? ` Free space: ${mbOrGb(before.avail)} before, ${mbOrGb(after.avail)} now.${after.avail - before.avail < size / 2 ? ' The rest can take a while to show up.' : ''}` : '';
  return { ok: !left.length, cleared: done.map((c) => c.path), size, msg: `${done.length ? `Cleared ${done.length} cache${done.length > 1 ? 's' : ''} (${mbOrGb(size)}).${space}` : 'Nothing was cleared.'}${left.length ? ` Left alone: ${left.join(' ')}` : ''}` };
}
async function clearCache(p) {
  const hit = (await caches()).find((c) => c.path === p);
  if (!hit) return { ok: false, msg: 'Unknown cache path.' };
  const procs = await _cacheHooks.procs(), user = ADVICE.userOf(hit.kind, procs);
  if (!procs.length && ADVICE.USERS[hit.kind]?.[2]) return { ok: false, msg: `Brynfort couldn't check whether something is using ${hit.kind}, so it left them alone.` };
  if (user?.hard) return { ok: false, msg: `${user.who} is using ${hit.kind}. Close it first; deleting them while it runs can break it.` };
  const svc = serverOn(hit);
  if (svc) return { ok: false, msg: `Stop ${svc.name} first; deleting its cache while it runs can break it.` };
  if (hit.dir) { // a project's cache: no link on the way (a cloned repo can ship ".next" as a link to ../.., making ".next/dev" ~/dev)
    let real = null; try { real = fs.realpathSync(path.dirname(p)) === path.join(fs.realpathSync(hit.dir), path.relative(hit.dir, path.dirname(p))); } catch (e) { real = e.code === 'ENOENT'; } // gone: nothing to delete
    if (!real) return { ok: false, msg: `${hit.kind} (${hit.project}) goes through a link to another folder, so Brynfort won't delete it.` };
  }
  // async: gigabytes of small files must not stall the hooks
  try { await fs.promises.rm(p, { recursive: true, force: true }); } catch (e) { return { ok: false, msg: `Couldn't clear all of ${hit.kind} (${e.code || e.message}): some files are read-only or in use.` }; }
  finally { cacheCache.t = 0; }
  helped('disk', `Cleared ${hit.kind}${hit.project === '~' ? '' : ` (${hit.project})`}`, hit.size);
  return { ok: true, msg: `Cleared ${hit.kind}${hit.project === '~' ? '' : ` (${hit.project})`}, ${mbOrGb(hit.size)}.` };
}

// ---------- disk map ----------
// A map of the home folder by size, and removal matched to how safe each item is (rules in lib/disk-map.js).
// Tests point DEVMON_DISK_HOME and DEVMON_TRASH at temp folders.
const DISK_HOME = process.env.DEVMON_DISK_HOME || HOME;
const TRASH = process.env.DEVMON_TRASH || (IS_LINUX ? path.join(HOME, '.local/share/Trash') : path.join(HOME, '.Trash'));
// The freedesktop Trash (Linux) keeps files in files/ with a matching info/<name>.trashinfo
const TRASH_FILES = IS_LINUX ? path.join(TRASH, 'files') : TRASH;
let DISK_MIN = null; // null: fold anything under 0.5% of the folder or 20 MB, whichever is bigger (tests set an exact cut-off)
const setDiskMinBytes = (b) => { DISK_MIN = b; };
let DISK_SCAN = { view: null, running: null, startedAt: 0, error: null };
// Seams for tests: how a folder is measured, and a moment between measuring and acting.
const _diskHooks = { du: (dir, depth, timeout = 120000) => run('du', ['-k', '-d', String(depth), '-x', dir], timeout), beforeAct: () => {} };
function runningDirs() {
  return [...(snap?.services || []), ...(snap?.detected || [])].filter((s) => s.running || s.starting).map((s) => s.project || svcDir(s)).filter(Boolean);
}
function diskCtx() {
  const shared = IS_LINUX ? [...HOME_CACHES.filter(([r]) => !r.startsWith('Library/')), ...LINUX.HOME_CACHES] : HOME_CACHES;
  return {
    home: DISK_HOME, trash: TRASH, sharedKinds: shared.map(([rel, kind]) => [path.join(DISK_HOME, rel), kind]),
    safe: [...shared.map(([rel]) => path.join(DISK_HOME, rel)), ...userCaches().shared.map(([p]) => p)],
    // only caches that need no marker file: "target" or "build" alone could be anyone's folder
    projectCaches: PROJECT_CACHES.filter((c) => !c[3]).map(([rel]) => rel),
    running: runningDirs(), own: [STATE_DIR, __dirname], platform: process.platform,
    userRules: (config.diskRules || []).filter((r) => !diskRuleProblem(r, DISK_HOME)).map((r) => {
      const p = String(r.path).replace(/\/+$/, '');
      return /^[~/]/.test(p) ? { path: path.resolve(p.replace(/^~(?=\/|$)/, DISK_HOME)), as: r.as, label: r.label } : { name: p, as: r.as, label: r.label };
    }),
  };
}
// Outside the home folder (another drive, the whole disk) a block's colour comes from the same rules applied as if
// that place were a home folder, and it never gets an action: actions always use the real home.
const placeViewOnly = (root) => !(root === DISK_HOME || root.startsWith(DISK_HOME + path.sep)); // the whole disk, a drive, a folder holding home
const normDir = (d) => (typeof d === 'string' && d.length > 1 ? d.replace(/\/+$/, '') || '/' : d);
function decorate(n, ctx, root) {
  const outside = !(n.path === ctx.home || n.path.startsWith(ctx.home + path.sep));
  n.kind = outside && root ? DM.kindOf(n.path, { ...ctx, home: root, userRules: [] }) : DM.kindOf(n.path, ctx);
  if (outside && n.kind === 'other' && !root) n.kind = 'system';
  n.action = root && placeViewOnly(root) ? null : DM.actionFor(n, ctx); // a view-only place offers nothing, even for folders of home inside it
  n.blocked = n.action ? DM.removeProblem(n.path, n.action, ctx) : null; // e.g. a running server's node_modules: say why up front
  n.what = n.files || n.small ? null : DM.whatOf(n.path, ctx);
  for (const c of n.children) decorate(c, ctx, root);
  return n;
}
async function duTree(dir, depth, root) {
  // a whole disk can take many minutes; the home folder and drilling in get two
  const r = await _diskHooks.du(dir, depth, root && placeViewOnly(root) && depth > 2 ? 30 * 60000 : 120000); // exits non-zero on unreadable folders: keep what it printed
  const tree = DM.parseDu(r.out, dir);
  return decorate(DM.prune(tree, DISK_MIN ?? Math.max(tree.size / 200, 20 * MB)), diskCtx(), root && root !== DISK_HOME ? root : null);
}
// ---- one permission instead of many ----
// macOS asks separately for each of these (and, for Containers, once per app: hundreds of prompts) unless the program
// reading them has Full Disk Access. Without it, the home map skips them and says so, and the page explains how to
// grant access once. Only the real home folder is protected this way (tests use a temporary one).
// (Pictures and Music themselves don't ask: only the Photos and Music libraries inside them are protected, and those
// refuse quietly, so the rest of those folders is still measured.)
const TCC_FOLDERS = new Set(['Desktop', 'Documents', 'Downloads', 'Library/Mobile Documents', 'Library/CloudStorage', 'Library/Containers',
  'Library/Group Containers', 'Library/Mail', 'Library/Messages', 'Library/Safari', 'Library/Calendars', 'Library/Reminders', 'Library/Cookies', 'Library/HomeKit',
  'Library/Suggestions', 'Library/Biome', 'Library/Photos', 'Library/Accounts', 'Library/IdentityServices']);
const FDA_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';
// Full Disk Access? macOS's own permission database can only be opened with it (trying never shows a prompt)
function fdaGranted() {
  if (IS_LINUX) return true;
  for (const f of _diskHooks.tccPaths()) {
    try { fs.closeSync(fs.openSync(f, 'r')); return true; } catch (e) { if (e.code === 'EPERM' || e.code === 'EACCES') return false; }
  }
  return null; // couldn't tell: behave as before
}
// Who macOS asks about: the app that started Brynfort. At login (the LaunchAgent) that's Node itself; started from a
// terminal it's the terminal app (Terminal, iTerm, VS Code…), and giving Node access would change nothing.
let LAUNCHED_BY = null;
function launchedBy() {
  if (LAUNCHED_BY) return LAUNCHED_BY;
  if (/^local\.devmon\./.test(process.env.XPC_SERVICE_NAME || '')) return (LAUNCHED_BY = { launchd: true, app: null });
  let pid = process.ppid, app = null;
  for (let i = 0; i < 20 && pid > 1 && !app; i++) {
    let line = ''; try { line = execFileSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8' }).trim(); } catch { break; }
    const m = line.match(/^(\d+)\s+(.*)$/); if (!m) break;
    app = (m[2].match(/\/([^/]+)\.app\/Contents\//) || [])[1] || null; pid = +m[1];
  }
  return (LAUNCHED_BY = { launchd: false, app });
}
function diskAccess() {
  const granted = IS_LINUX ? true : _diskHooks.fda(), by = _diskHooks.launchedBy();
  const node = (() => { try { return fs.realpathSync(process.execPath); } catch { return process.execPath; } })();
  return { granted, needed: !IS_LINUX && DISK_HOME === HOME && granted === false, node, settingsUrl: FDA_SETTINGS, launchd: by.launchd, app: by.app,
    addTo: by.launchd || !by.app ? 'node' : 'app', brew: /\/Cellar\//.test(node) };
}
_diskHooks.fda = fdaGranted;
_diskHooks.tccPaths = () => [path.join(HOME, 'Library/Application Support/com.apple.TCC/TCC.db'), '/Library/Application Support/com.apple.TCC/TCC.db'];
_diskHooks.launchedBy = launchedBy;
_diskHooks.devOf = (p) => { try { return fs.lstatSync(p).dev; } catch { return null; } };
_diskHooks.mustAsk = () => diskAccess().needed;
// The home folder, measured a top-level folder at a time (and Library a folder at a time), a few at once: about twice
// as fast as one du over everything, and it can leave out what macOS protects.
async function scanHome(depth) {
  const skip = _diskHooks.mustAsk() ? TCC_FOLDERS : new Set(), notMeasured = [];
  const jobs = []; let homeFiles = 0, libFiles = 0; const lib = path.join(DISK_HOME, 'Library'); let hasLib = false;
  const homeDev = _diskHooks.devOf(DISK_HOME), sameDisk = (p) => _diskHooks.devOf(p) === homeDev; // like du -x: another disk mounted in home isn't home
  const ents = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
  const blocks = (p) => { try { return fs.lstatSync(p).blocks * 512; } catch { return 0; } };
  for (const e of ents(DISK_HOME)) {
    const p = path.join(DISK_HOME, e.name);
    if (skip.has(e.name)) { notMeasured.push(e.name); continue; }
    if (!e.isDirectory()) { homeFiles += blocks(p); continue; }
    if (!sameDisk(p)) continue;
    if (e.name !== 'Library' || IS_LINUX) { jobs.push([p, Math.max(0, depth - 1), 'home']); continue; }
    hasLib = true;
    for (const l of ents(lib)) {
      const lp = path.join(lib, l.name), rel = 'Library/' + l.name;
      if (skip.has(rel)) { notMeasured.push(rel); continue; }
      if (l.isDirectory()) { if (sameDisk(lp)) jobs.push([lp, Math.max(0, depth - 2), 'lib']); } else libFiles += blocks(lp);
    }
  }
  const results = new Array(jobs.length); let next = 0;
  const refused = [];
  const worker = async () => { while (next < jobs.length) { const i = next++; const [p, d] = jobs[i]; const r = await _diskHooks.du(p, d); results[i] = DM.parseDu(r.out, p);
    // du couldn't read the folder itself (macOS refused it, or its permissions): say so instead of counting it as empty
    // (macOS du: "du: /p: Permission denied"; GNU du: "du: cannot read directory '/p': Permission denied")
    if (r.err && new RegExp(`^du: (?:cannot (?:read|open|access) directory )?'?${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'?: (Operation not permitted|Permission denied)$`, 'm').test(r.err)) refused.push(path.relative(DISK_HOME, p)); } };
  await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, worker));
  const top = [], libKids = [];
  results.forEach((t, i) => (jobs[i][2] === 'lib' ? libKids : top).push(t));
  // as parseDu does for a single du: what's left over is files sitting right there, and blocks go largest first
  const finish = (n) => { const rest = n.size - n.children.reduce((s, c) => s + c.size, 0);
    if (n.children.length && rest > 0 && rest >= n.size / 100) n.children.push({ name: 'Files here', path: n.path, size: rest, children: [], files: true });
    n.children.sort((a, b) => b.size - a.size); return n; };
  if (hasLib) top.push(finish({ name: 'Library', path: lib, size: libFiles + blocks(lib) + libKids.reduce((s, c) => s + c.size, 0), children: libKids }));
  // (folders sharing hard-linked files, like a pnpm store and its projects, each count them: they're measured apart)
  const tree = finish({ name: path.basename(DISK_HOME) || DISK_HOME, path: DISK_HOME, size: homeFiles + blocks(DISK_HOME) + top.reduce((s, c) => s + c.size, 0), children: top });
  return { tree: decorate(DM.prune(tree, DISK_MIN ?? Math.max(tree.size / 200, 20 * MB)), diskCtx(), null), notMeasured: notMeasured.sort(), refused: refused.sort() };
}
// ---- the last home map, kept on disk so the next visit (or a restart) shows it at once while a fresh one runs ----
const DISK_CACHE_FILE = path.join(STATE_DIR, 'disk-home.json');
function saveDiskCache(view) {
  if (!view || view.root !== DISK_HOME) return;
  const { cached, refreshing, ...keep } = view; // eslint-disable-line no-unused-vars
  try { const tmp = DISK_CACHE_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(keep), { mode: 0o600 }); fs.renameSync(tmp, DISK_CACHE_FILE); } catch {}
}
function loadDiskCache() {
  try {
    const v = JSON.parse(fs.readFileSync(DISK_CACHE_FILE, 'utf8'));
    if (v && v.home === DISK_HOME && v.tree && Array.isArray(v.tree.children) && Number.isFinite(v.tree.size)) {
      DISK_SCAN.view = { ...v, tree: decorate(v.tree, diskCtx(), null), cached: true }; // buttons follow what runs now, not then
      return true;
    }
  } catch {}
  return false;
}
// what GET /api/disk-map answers for the home folder
function diskHomeState() {
  const v = DISK_SCAN.view;
  if (v && v.cached && !DISK_SCAN.running && !DISK_SCAN.error) scanDisk().catch((e) => console.error('disk scan:', e.message));
  if (v) return v.cached ? { ...v, refreshing: !!DISK_SCAN.running } : v;
  if (DISK_SCAN.error && !DISK_SCAN.running) return { error: DISK_SCAN.error }; // shown with a Try again button
  scanDisk().catch((e) => console.error('disk scan:', e.message));
  return { scanning: true, startedAt: DISK_SCAN.startedAt };
}

// Where the map can look: the home folder, the whole disk, and each external drive.
async function diskPlaces() {
  const list = [{ id: 'home', name: 'Home folder', path: DISK_HOME, kind: 'home' },
    { id: 'disk', name: IS_LINUX ? 'Whole disk' : "This Mac's disk", path: IS_LINUX ? '/' : '/System/Volumes/Data', kind: 'disk' }];
  const user = os.userInfo().username;
  const mounts = IS_LINUX ? [`/media/${user}`, `/run/media/${user}`, '/mnt'] : ['/Volumes'];
  for (const m of mounts) {
    let names = []; try { names = fs.readdirSync(m); } catch { continue; }
    for (const n of names) {
      const p = path.join(m, n);
      try { if (!fs.statSync(p).isDirectory() || fs.realpathSync(p) === '/') continue; } catch { continue; } // macOS links the startup disk here too
      list.push({ id: 'drive:' + p, name: n, path: p, kind: 'drive' });
    }
  }
  for (const pl of list) { const d = await disk(pl.path).catch(() => null); if (d && d.total) Object.assign(pl, { total: d.total, avail: d.avail }); }
  return list;
}
// A folder the user typed, or why it can't be mapped.
function folderProblem(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || path.normalize(dir) !== dir.replace(/(.)\/+$/, '$1') || dir.split('/').includes('..')) return 'Type a full folder path, like /Volumes/Backup.';
  let st; try { st = fs.statSync(dir); } catch { return "That folder doesn't exist (or Brynfort isn't allowed to look in it)."; }
  return st.isDirectory() ? null : "That's a file, not a folder.";
}
// Maps of places other than home: kept for the last few, each shared by concurrent callers.
const PLACE_SCANS = new Map(); let placeQueue = Promise.resolve();
function scanPlace(dir) {
  dir = normDir(dir);
  const bad = folderProblem(dir);
  if (bad) return Promise.reject(new Error(bad));
  if (dir === DISK_HOME) return scanDisk();
  let st = PLACE_SCANS.get(dir);
  if (st && (st.view || st.running)) return st.running || Promise.resolve(st.view);
  st = { view: null, running: null, startedAt: Date.now(), error: null };
  PLACE_SCANS.delete(dir); PLACE_SCANS.set(dir, st);
  while (PLACE_SCANS.size > 3) PLACE_SCANS.delete(PLACE_SCANS.keys().next().value);
  st.running = placeQueue.then(async () => { // one place at a time: a page can't stack up du runs
    try {
      const [tree, dk] = await Promise.all([duTree(dir, 3, dir), disk(dir)]);
      const whole = dk.used && tree.size <= dk.used && (dir === '/' || dir === '/System/Volumes/Data' || /^\/(Volumes|media|run\/media|mnt)\//.test(dir)) && dir.split('/').length <= 4;
      st.view = { tree, disk: dk, outside: whole ? Math.max(0, dk.used - tree.size) : 0, scannedAt: Date.now(), home: DISK_HOME, root: dir,
        viewOnly: !dir.startsWith(DISK_HOME + path.sep) };
      return st.view;
    } catch (e) { st.error = e.message || String(e); throw e; } finally { st.running = null; }
  });
  placeQueue = st.running.catch(() => {});
  return st.running;
}
const placeStatus = (dir) => { const st = PLACE_SCANS.get(dir); return st ? { view: st.view, scanning: !!st.running, startedAt: st.startedAt, error: st.error } : null; };
// The home folder's map is cached and shared by concurrent callers; a folder inside it is scanned on demand (drilling down).
// Folder scans (drilling in) run one at a time, and asking for a folder already being measured joins that scan.
const FOLDER_SCANS = new Map(); let folderQueue = Promise.resolve();
function scanDisk(dir = DISK_HOME, depth = 3, root) {
  dir = normDir(dir); root = normDir(root);
  if (dir !== DISK_HOME || root) {
    // without a root: a folder inside home (drilling in), or another place (a drive, a typed folder)
    if (!root && typeof dir === 'string' && path.isAbsolute(dir) && !dir.startsWith(DISK_HOME + path.sep) && path.normalize(dir) === dir) return scanPlace(dir);
    root = root || DISK_HOME;
    const known = root === DISK_HOME || PLACE_SCANS.has(root);
    if (!known || typeof dir !== 'string' || path.normalize(dir) !== dir || (dir !== root && !dir.startsWith(root === '/' ? '/' : root + path.sep))) return Promise.reject(new Error('Only folders inside the place you are looking at can be opened.'));
    const bad = folderProblem(dir);
    if (bad) return Promise.reject(new Error(bad));
    const key = dir + '\0' + depth;
    if (FOLDER_SCANS.has(key)) return FOLDER_SCANS.get(key);
    const job = folderQueue.then(() => duTree(dir, depth, root)).then((tree) => ({ tree, home: DISK_HOME }));
    folderQueue = job.catch(() => {});
    FOLDER_SCANS.set(key, job); job.finally(() => FOLDER_SCANS.delete(key)).catch(() => {});
    return job;
  }
  if (DISK_SCAN.running) return DISK_SCAN.running;
  DISK_SCAN.startedAt = Date.now(); DISK_SCAN.error = null;
  DISK_SCAN.running = (async () => {
    try {
      DISK_SCAN.removed = new Set();
      const [{ tree, notMeasured, refused }, dk] = await Promise.all([scanHome(depth), disk()]);
      DISK_SCAN.view = { tree, disk: dk, outside: Math.max(0, dk.used - tree.size), scannedAt: Date.now(), home: DISK_HOME, root: DISK_HOME, viewOnly: false, notMeasured, refused };
      for (const p of DISK_SCAN.removed) shrinkMap(p, null); // removed while it was being measured: don't bring it back
      DISK_SCAN.removed = null;
      saveDiskCache(DISK_SCAN.view);
      return DISK_SCAN.view;
    } catch (e) { DISK_SCAN.error = e.message || String(e); throw e; } finally { DISK_SCAN.running = null; }
  })();
  return DISK_SCAN.running;
}
const diskStatus = () => ({ scanning: !!DISK_SCAN.running, startedAt: DISK_SCAN.startedAt, error: DISK_SCAN.error });
const clearDiskView = () => { DISK_SCAN.view = null; DISK_SCAN.error = null; };
const diskView = () => DISK_SCAN.view;
// Take delta bytes off every block containing p in the cached map; drop the block for p itself, or just empty it.
function shrinkMap(p, delta, { keep = false } = {}) {
  const walk = (n) => {
    if (n.files || n.small) return null; // these share their parent's path: never the target, never on the way to it
    if (n.path === p) {
      const d = delta ?? n.size;
      if (keep) { n.children = []; n.size = Math.max(0, n.size - d); }
      return { drop: !keep, d };
    }
    if (!p.startsWith(n.path + path.sep)) return null;
    let hit = null;
    n.children = n.children.filter((c) => { const r = walk(c); if (r) hit = r; return !(r && r.drop); });
    const d = hit ? hit.d : delta || 0;
    n.size = Math.max(0, n.size - d);
    return { drop: false, d };
  };
  if (DISK_SCAN.view) { const r = walk(DISK_SCAN.view.tree); if (r) DISK_SCAN.view.disk.avail += r.d; }
  if (!keep && DISK_SCAN.running) (DISK_SCAN.removed ||= new Set()).add(p); // a scan running now may have measured it already
  saveDiskCache(DISK_SCAN.view);
}
const duBytes = async (p) => +((await run('du', ['-sk', p], 60000)).out.split(/\s/)[0] || 0) * 1024;
const shortHome = (p) => (p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p);
const NO_TRASH = "Brynfort can't reach the Trash (macOS may be blocking it). Move it to the Trash in Finder instead.";
async function removeDiskItem(p, action) {
  const problem = DM.removeProblem(p, action, diskCtx());
  if (problem) return { ok: false, msg: problem };
  // measuring can take a while; check again right before acting, with nothing in between (a server may have started)
  const recheck = () => { _diskHooks.beforeAct(); return DM.removeProblem(p, action, diskCtx()); };
  if (action === 'simctl') {
    const r = await run('xcrun', ['simctl', 'delete', 'unavailable'], 120000);
    if (r.ok) DISK_SCAN.view = null;
    return r.ok ? { ok: true, msg: 'Removed simulators for iOS versions that are no longer installed. Rescanning…' } : { ok: false, msg: r.err.split('\n')[0] };
  }
  if (action === 'empty-trash') {
    const freed = await duBytes(TRASH);
    let left = 0, entries = 0;
    for (const dir of IS_LINUX ? [TRASH_FILES, path.join(TRASH, 'info')] : [TRASH]) {
      let names = [];
      try { names = fs.existsSync(dir) ? fs.readdirSync(dir) : []; } catch { return { ok: false, msg: NO_TRASH.replace('Move it to the Trash in Finder', 'Empty it in Finder') }; }
      for (const e of names) { entries++; try { await fs.promises.rm(path.join(dir, e), { recursive: true, force: true }); } catch { left++; } }
    }
    if (left) { DISK_SCAN.view = null; return { ok: false, msg: `Emptied most of the Trash; ${left} of ${entries} item${entries > 1 ? 's' : ''} couldn't be removed. Empty the rest in Finder.` }; }
    shrinkMap(TRASH, null, { keep: true });
    helped('disk', 'Emptied the Trash', freed);
    return { ok: true, msg: `Emptied the Trash (${mbOrGb(freed)}).`, freed };
  }
  try { fs.lstatSync(p); } catch { shrinkMap(p, null); return { ok: true, msg: 'Already gone.' }; }
  const freed = await duBytes(p);
  // a program running from npx's folder or a Playwright browser would break: the same refusal as in the cache list
  const within = (a, b) => a === b || a.startsWith(b + path.sep);
  const kinds = diskCtx().sharedKinds.filter(([dir]) => within(p, dir) || within(dir, p)).map(([, kind]) => kind);
  const user = kinds.length ? (await _cacheHooks.procs().then((procs) => kinds.map((k) => ADVICE.userOf(k, procs)))).find((u) => u?.hard) : null;
  if (user) return { ok: false, msg: `${user.who} is using this folder. Close it first.` };
  const late = recheck();
  if (late) return { ok: false, msg: late };
  if (action === 'delete') { // async: a big node_modules must not stall the hooks
    try { await fs.promises.rm(p, { recursive: true, force: true }); } catch (e) { DISK_SCAN.view = null; return { ok: false, msg: `Couldn't remove all of it (${e.code || e.message}): some files are read-only or in use.` }; }
  }
  else { // trash: never overwrite something already there
    const taken = (f) => { try { fs.lstatSync(f); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
    let name;
    try {
      fs.mkdirSync(TRASH_FILES, { recursive: true });
      fs.readdirSync(TRASH_FILES); // can we see what's in it? if not, we can't promise not to overwrite
      const base = path.basename(p); name = base;
      for (let n = 2; taken(path.join(TRASH_FILES, name)) || (IS_LINUX && taken(path.join(TRASH, 'info', name + '.trashinfo'))); n++) name = `${base} ${n}`;
    } catch { return { ok: false, msg: NO_TRASH }; }
    try { fs.renameSync(p, path.join(TRASH_FILES, name)); } catch (e) {
      return { ok: false, msg: e.code === 'EXDEV' ? `${shortHome(p)} is on another disk; move it to the Trash in Finder.` : e.code === 'EPERM' || e.code === 'EACCES' ? NO_TRASH : e.message };
    }
    if (IS_LINUX) {
      fs.mkdirSync(path.join(TRASH, 'info'), { recursive: true });
      fs.writeFileSync(path.join(TRASH, 'info', name + '.trashinfo'), `[Trash Info]\nPath=${encodeURI(p)}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`);
    }
  }
  shrinkMap(p, freed);
  if (action === 'delete') helped('disk', `Deleted ${shortHome(p)}`, freed);
  return { ok: true, msg: `${action === 'delete' ? 'Deleted' : 'Moved to the Trash:'} ${shortHome(p)} (${mbOrGb(freed)}).`, freed };
}
async function revealDiskItem(p) {
  const roots = [DISK_HOME, ...PLACE_SCANS.keys()];
  if (typeof p !== 'string' || path.normalize(p) !== p || !roots.some((r) => p.startsWith(r === '/' ? '/' : r + path.sep)) || !fs.existsSync(p)) return { ok: false, msg: 'Nothing to show there.' };
  const r = IS_LINUX ? await run('xdg-open', [path.dirname(p)]) : await run('open', ['-R', p]);
  return r.ok ? { ok: true, msg: 'Opened.' } : { ok: false, msg: r.err.split('\n')[0] };
}

// ---------- security, step 1: what starts by itself ----------
// Lists launch agents/daemons, systemd user units, autostart entries, crontab lines and shell startup lines, judges
// them (lib/security/persistence.js), and can quarantine (never delete), restore or trust one. Runs only when asked.
const SEC = require('./lib/security/persistence.js');
const HOOK = require('./lib/security/hook.js'); // the agent guard's rules, shared with the hooks
const { AGENT_NAMES, isShellTool, shellLine, forAgent, canAsk } = HOOK;
const SEC_HOME = process.env.DEVMON_SEC_HOME || HOME;
const QUARANTINE = path.join(STATE_DIR, 'quarantine');
const SHELL_FILES = ['.zshrc', '.zprofile', '.zshenv', '.zlogin', '.bash_profile', '.bashrc', '.profile'];
// Seams for tests: every command the scan or a quarantine runs.
const _secHooks = {
  platform: process.platform, systemDirs: null, etc: '/etc', exists: (p) => fs.existsSync(p),
  plist: async (f) => {
    const r = await run('plutil', ['-convert', 'json', '-o', '-', f]);
    if (r.ok) return JSON.parse(r.out);
    // a <date> or <data> value can't become JSON: take just the keys the check needs
    // (one value at a time, as text: up to macOS 15, plutil refuses JSON for any part of such a file)
    const get = async (k) => { const x = await run('plutil', ['-extract', k, 'raw', '-o', '-', f]); return x.ok ? x.out.replace(/\n$/, '') : undefined; };
    const n = Math.min(+(await get('ProgramArguments')) || 0, 200), args = [];
    for (let i = 0; i < n; i++) args.push((await get(`ProgramArguments.${i}`)) ?? '');
    const j = { Label: await get('Label'), Program: await get('Program'), ProgramArguments: n ? args : undefined };
    if (!j.Label && !j.Program && !j.ProgramArguments) throw new Error(r.err);
    return j;
  },
  codesign: async (f) => (await run('codesign', ['-dv', '--verbose=2', f])).err,
  launchctl: (args) => run('launchctl', args),
  launchPrint: (target) => run('launchctl', ['print', target]), // read-only: what launchd has loaded
  systemctl: (args) => run('systemctl', ['--user', ...args]),
  crontabRead: () => run('crontab', ['-l']),
  crontabWrite: (text) => new Promise((res) => { const c = execFile('crontab', ['-'], (e, out, err) => res({ ok: !e, out: String(out || ''), err: String(err || (e && e.message) || '') })); c.stdin.end(text); }),
};
let SECV = { view: null, running: null };
const clearSecurity = () => { SECV.view = null; }; // a scan already running finishes; the next one waits for it
const secMac = () => _secHooks.platform !== 'linux';
const userDirs = () => (secMac() ? [path.join(SEC_HOME, 'Library/LaunchAgents')] : [path.join(SEC_HOME, '.config/systemd/user'), path.join(SEC_HOME, '.config/autostart')]);
const systemDirs = () => _secHooks.systemDirs || (secMac() ? ['/Library/LaunchAgents', '/Library/LaunchDaemons'] : ['/etc/xdg/autostart', '/etc/systemd/system']);
// shell startup files Brynfort may disable a line in: the usual ones, plus fish's config and its conf.d snippets
const userShellFiles = () => [...SHELL_FILES.map((n) => path.join(SEC_HOME, n)), path.join(SEC_HOME, '.config/fish/config.fish'), ...listDir(path.join(SEC_HOME, '.config/fish/conf.d'), '.fish')];
// read-only, system-wide: shell files every login reads, and what cron runs for every user
const ETC_SHELL = ['profile', 'zshrc', 'zprofile', 'zshenv', 'zlogin', 'bashrc', 'bash.bashrc'];
const CRON_SCRIPT_DIRS = ['cron.hourly', 'cron.daily', 'cron.weekly', 'cron.monthly'];
const listDir = (d, ext) => { try { return fs.readdirSync(d).filter((f) => f.endsWith(ext) && !f.startsWith('.')).map((f) => path.join(d, f)); } catch { return []; } }; // cron and run-parts skip dot files too
const PROGRAM = require('./lib/security/program-id.js');
const trustedIds = () => new Set((config.securityTrust || []).map((t) => t.id));
const ageDays = (f) => { try { return (Date.now() - fs.statSync(f).mtimeMs) / 86400000; } catch { return null; } };
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// a resume command to copy: single-quoted folder (double quotes would still run $(…) and backticks in its name)
const resumeCmd = (cwd, id) => `cd ${shq(cwd)} && claude --resume ${String(id).replace(/[^\w-]/g, '')}`;
function finish(item, trusted) {
  // Brynfort's own login items (installed by install.sh / brynfort install) are not something to warn about
  const a = item.args || [], dirs = [__dirname, path.join(STATE_DIR, 'app')];
  const ownCmd = dirs.some((d) => (a.length === 2 && /\/node$/.test(a[0]) && a[1] === path.join(d, 'server.js'))
    || (a[0] === '/usr/bin/open' && ['Brynfort.app', 'DevMonBar.app'].some((n) => a.includes(path.join(d, 'menubar', n))) && a.every((x) => !/[;|&`$]/.test(x))));
  if (/^local\.devmon\./.test(item.label || '') && ownCmd)
    return { ...item, level: null, reasons: [], own: true, trusted: false, shortFile: item.file.startsWith(SEC_HOME + '/') ? '~' + item.file.slice(SEC_HOME.length) : item.file };
  const j = item.level !== undefined ? { level: item.level, reasons: item.reasons } : SEC.judge({ ...item, home: SEC_HOME });
  for (const [lv, why] of item.extra || []) { j.reasons = [...j.reasons, why]; if (!j.level || ['high', 'medium', 'low'].indexOf(lv) < ['high', 'medium', 'low'].indexOf(j.level)) j.level = lv; }
  return { ...item, ...j, trusted: trusted.has(item.id), shortFile: item.file.startsWith(SEC_HOME + '/') ? '~' + item.file.slice(SEC_HOME.length) : item.file };
}
// Trust covers what an item runs, too: a program or script replaced since then takes the trust away, unless it is an
// update signed by the same developer. Items trusted before 0.11.1 start from what they run now.
async function checkTrusted(items) {
  let dirty = false;
  for (const i of items) {
    if (i.own || (!i.level && !i.trusted)) continue;
    { const r = await PROGRAM.runsOf(i, SEC_HOME); i.runs = r.marks; i.partly = r.partly; }
    const t = i.trusted && (config.securityTrust || []).find((x) => x.id === i.id); if (!t) continue;
    const team = i.signature && i.signature.signed ? i.signature.team || null : null;
    const other = t.runs ? PROGRAM.changedFiles(t.runs, i.runs) : [];
    const update = other.length === 1 && other[0] === i.program && t.team && t.team === team && (await signatureOf(i.program)).trusted;
    if (other.length && !update) {
      Object.assign(i, { trusted: false, swapped: true, level: i.level === 'high' ? 'high' : 'medium', reasons: [`${path.basename(other[0])}, which it runs, has changed since you trusted it (an update does that too)`, ...(i.reasons || [])] });
    } else if (!t.runs || update || Object.keys(i.runs).some((f) => !t.runs[f])) { t.runs = PROGRAM.merged(t.runs || {}, i.runs); if (team) t.team = team; dirty = true; }
  }
  if (dirty) saveConfig();
}
async function launchItem(file, system, signs) {
  const raw = fs.readFileSync(file, 'latin1'), id = SEC.itemId(file, raw);
  const base = { id, kind: 'launchagent', file, system, canQuarantine: !system, age: ageDays(file) };
  let json;
  try { json = await _secHooks.plist(file); } catch { return { ...base, label: path.basename(file, '.plist'), command: '', level: 'low', reasons: ["couldn't read this file as a launch item"] }; }
  const label = String(json.Label || path.basename(file, '.plist')), command = SEC.commandOf(json);
  const args = Array.isArray(json.ProgramArguments) ? json.ProgramArguments.map(String) : [];
  const program = json.Program ? String(json.Program) : args[0] || ''; // never re-split the joined command: paths have spaces
  const exists = path.isAbsolute(program) ? _secHooks.exists(program) : null;
  let signature;
  if (exists && !/\.(sh|py|rb|pl|js)$/.test(program)) signature = signs.get(program) || SEC.parseCodesign(await _secHooks.codesign(program)), signs.set(program, signature);
  const daemon = file.includes('LaunchDaemons');
  if (path.isAbsolute(String(json.WorkingDirectory || ''))) base.dir = String(json.WorkingDirectory);
  return { ...base, kind: daemon ? 'launchdaemon' : 'launchagent', label, command, args, program, programExists: exists, signature, ageDays: base.age,
    fix: system ? `sudo launchctl bootout ${shq('system/' + label)} 2>/dev/null; launchctl bootout "gui/$(id -u)/"${shq(label)} 2>/dev/null; sudo mv ${shq(file)} ~/Desktop/` : null };
}
function unitItem(file, system) {
  const raw = fs.readFileSync(file, 'utf8'), u = SEC.parseUnit(raw), command = String(u.exec || '').replace(/\s%[a-zA-Z]/g, '');
  const program = SEC.programOf(command);
  const dir = (/^WorkingDirectory=-?(\/.*)$/m.exec(raw) || [])[1];
  return { id: SEC.itemId(file, raw), kind: file.endsWith('.desktop') ? 'autostart' : 'systemd', file, ...(dir ? { dir: dir.trim() } : {}), system, canQuarantine: !system, label: u.description || path.basename(file),
    command, program, programExists: path.isAbsolute(program) ? _secHooks.exists(program) : null, ageDays: ageDays(file),
    fix: system ? `sudo mv ${shq(file)} ~/Desktop/` : null };
}
// a systemd timer runs its unit on a schedule: judge it by the command of that unit
function timerItem(file, system) {
  const raw = fs.readFileSync(file, 'utf8'), t = SEC.parseTimer(raw);
  const unit = t.unit || path.basename(file).replace(/\.timer$/, '.service');
  const vendor = system ? ['/usr/lib/systemd/system', '/lib/systemd/system'] : ['/usr/lib/systemd/user'];
  let command = '';
  for (const d of [path.dirname(file), ...(system ? systemDirs() : userDirs()), ...vendor]) {
    try { command = String(SEC.parseUnit(fs.readFileSync(path.join(d, unit), 'utf8')).exec || '').replace(/\s%[a-zA-Z]/g, ''); break; } catch {}
  }
  const program = SEC.programOf(command);
  return { id: SEC.itemId(file, raw), kind: 'timer', file, system, canQuarantine: false, label: `${t.description || path.basename(file)}${t.when ? ` (${t.when})` : ''}`,
    command, program, programExists: path.isAbsolute(program) ? _secHooks.exists(program) : null, ageDays: ageDays(file),
    level: command ? undefined : 'low', reasons: command ? undefined : [`starts ${unit}, which Brynfort couldn't find`],
    fix: system ? `sudo systemctl disable --now ${shq(path.basename(file))}` : `systemctl --user disable --now ${shq(path.basename(file))}`, fixWhy: system ? null : 'Brynfort leaves timers to you. To stop it, in Terminal:' };
}
// macOS: background items launchd has loaded from anywhere but the startup folders read above: an app's own
// helpers (registered with Login Items) and anything loaded by hand, e.g. from /tmp. Apple's own are skipped.
async function loadedItems(seen, signs) {
  const out = [], uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  for (const [domain, system] of [[`gui/${uid}`, false], ['system', true]]) {
    const list = await _secHooks.launchPrint(domain);
    if (!list.ok) continue;
    for (const label of SEC.launchLabels(list.out)) {
      if (/^(com\.apple\.|application\.)/.test(label)) continue;
      const r = await _secHooks.launchPrint(`${domain}/${label}`);
      if (!r.ok) continue;
      const s = SEC.launchService(r.out);
      if (s.path && (s.path.startsWith('/System/') || seen.has(s.path))) continue;
      const program = s.program || '', app = SEC.appOf(s.path) || SEC.appOf(program);
      const exists = path.isAbsolute(program) ? _secHooks.exists(program) : null;
      let signature;
      if (exists && !/\.(sh|py|rb|pl|js)$/.test(program)) signature = signs.get(program) || SEC.parseCodesign(await _secHooks.codesign(program)), signs.set(program, signature);
      const where = app ? null : !s.path ? 'was loaded without a file on disk, which installers never do' : 'was loaded from a file outside the usual startup folders';
      out.push({ id: SEC.itemId(`${domain}/${label}`, `${s.path}\0${s.args.join('\0')}`), kind: 'loaded', file: s.path || `${domain}/${label}`, system, canQuarantine: false,
        label: app ? `${label} (part of ${path.basename(app)})` : label, command: s.args.join(' ') || program, args: s.args, program, programExists: exists, signature,
        extra: where ? [['medium', where]] : [], noFile: !s.path,
        ...(app ? { fix: null, fixWhy: `It belongs to ${path.basename(app)}: turn it off in System Settings → General → Login Items, or remove the app.` }
          : { fix: `${system ? 'sudo ' : ''}launchctl bootout ${shq(`${domain === 'system' ? 'system' : `gui/${uid}`}/${label}`)}`, fixWhy: system ? null : 'Brynfort leaves this one to you. To stop it, in Terminal:' }) });
    }
  }
  return out;
}
// shell lines in a file only read here (system-wide): the same dangerous-line check as your own startup files
function shellLineItems(file, kind, labelOf, system) {
  let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return SEC.shellFindings(text, file).map((x) => ({ id: SEC.itemId(file, x.text), kind, file, line: x.line, text: x.text, label: `${labelOf}, line ${x.line}`, command: x.text,
    level: x.level, reasons: x.reasons, system, canQuarantine: !system, fix: system ? `sudoedit ${shq(file)}   # line ${x.line}` : null }));
}
async function securityScan() {
  if (SECV.running) return SECV.running;
  SECV.running = (async () => {
    try {
      const items = [], signs = new Map(), trusted = trustedIds();
      for (const [dirs, system] of [[userDirs(), false], [systemDirs(), true]])
        for (const d of dirs)
          for (const f of [...listDir(d, '.plist'), ...listDir(d, '.service'), ...listDir(d, '.desktop')])
            try { items.push(f.endsWith('.plist') ? await launchItem(f, system, signs) : unitItem(f, system)); } catch {}
      if (!secMac()) for (const [dirs, system] of [[userDirs(), false], [systemDirs(), true]])
        for (const d of dirs) for (const f of listDir(d, '.timer')) try { items.push(timerItem(f, system)); } catch {}
      if (secMac()) items.push(...await loadedItems(new Set(items.map((i) => i.file)), signs));
      const etc = _secHooks.etc;
      for (const f of [path.join(etc, 'crontab'), ...listDir(path.join(etc, 'cron.d'), '')]) {
        let text; try { if (!fs.statSync(f).isFile()) continue; text = fs.readFileSync(f, 'utf8'); } catch { continue; }
        for (const c of SEC.systemCronLines(text)) {
          const program = SEC.programOf(c.command);
          items.push({ id: SEC.itemId(f, c.text), kind: 'cron-system', file: f, line: c.line, text: c.text, label: `${c.command} (as ${c.user})`, command: c.command, program,
            programExists: path.isAbsolute(program) ? _secHooks.exists(program) : null, system: true, canQuarantine: false, ageDays: ageDays(f), fix: `sudoedit ${shq(f)}   # line ${c.line}` });
        }
      }
      for (const d of CRON_SCRIPT_DIRS) for (const f of listDir(path.join(etc, d), '')) items.push(...shellLineItems(f, 'cron-script', `${d}/${path.basename(f)}`, true));
      for (const f of [...ETC_SHELL.map((n) => path.join(etc, n)), ...listDir(path.join(etc, 'profile.d'), '.sh')]) items.push(...shellLineItems(f, 'shell', path.relative(etc, f), true));
      const cron = await _secHooks.crontabRead();
      for (const c of SEC.cronLines(cron.ok ? cron.out : '')) {
        const program = SEC.programOf(c.command);
        items.push({ id: SEC.itemId('crontab', c.text), kind: 'cron', file: 'crontab', line: c.line, text: c.text, label: c.text, command: c.command, program,
          programExists: path.isAbsolute(program) ? _secHooks.exists(program) : null, system: false, canQuarantine: true });
      }
      for (const f of userShellFiles()) items.push(...shellLineItems(f, 'shell', path.relative(SEC_HOME, f).replace(/^\.config\/fish\//, 'fish '), false));
      const order = { high: 0, medium: 1, low: 2 };
      const view = items.map((i) => finish(i, trusted)).sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3) || String(a.label).localeCompare(String(b.label)));
      await checkTrusted(view);
      SECV.view = { scannedAt: Date.now(), platform: _secHooks.platform, items: view };
      SECV.missed = { cron: !cron.ok && !/no crontab/i.test(cron.err || '') };
      return securityView();
    } finally { SECV.running = null; }
  })();
  return SECV.running;
}
const QID = /^\d+-[0-9a-f]{6}$/;
function quarantineList() {
  let dirs = []; try { dirs = fs.readdirSync(QUARANTINE); } catch { return []; }
  // the id is the folder's own name (checked), never what record.json claims, so it is safe to put in the page
  return dirs.filter((q) => QID.test(q)).map((q) => { try { return { ...JSON.parse(fs.readFileSync(path.join(QUARANTINE, q, 'record.json'), 'utf8')), qid: q }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at);
}
const securityView = () => ({ ...(SECV.view || { idle: true, items: [] }), quarantine: quarantineList(), programs: PROGV.view || { idle: true, items: [], fine: 0 }, secrets: SECRETS_V.view || { idle: true, items: [] }, starts: startsView(), system: SYSV.view || { idle: true, items: [], toLookAt: 0 }, afterLink: LINKV.view || { idle: true, items: [], toLookAt: 0 }, ...(() => { const v = incidentsView(), files = fileScanView(); return { files: { ...files, ...scanToLookAt(files.job, v.openFiles) }, incidents: { open: v.open, total: v.total, chainOk: v.chain.ok } }; })() });
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ');
function newQuarantine(record) {
  lockDir(QUARANTINE);
  const qid = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, dir = path.join(QUARANTINE, qid);
  fs.mkdirSync(dir, { mode: 0o700 });
  const rec = { ...record, qid, at: Date.now() };
  return { dir, rec, save: () => saveRecord(dir, rec) };
}
// written beside and renamed over, so a crash leaves the old record or the new one, never half of one
function saveRecord(dir, rec) { const f = path.join(dir, 'record.json'), tmp = `${f}.tmp`; fs.writeFileSync(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 }); toDisk(tmp); fs.renameSync(tmp, f); }
function toDisk(p) { const fd = fs.openSync(p, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } // so a power cut can't take it back
// Moving something into quarantine and back. The rule: Brynfort never removes the last copy of anything. What it isn't
// sure about stays in quarantine, listed, and is never overwritten, deleted or put back by itself.
const _quarHooks = { moving: () => {}, moved: () => {} }; // tests: act just before and just after the move
const there = (p) => { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } };
const sameFile = (a, b) => !!a && !!b && (a.isFile() || a.isSymbolicLink()) && a.mode === b.mode && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
// a file, or a link as a link, to a name that must still be free; with its times and, on a Mac, its marks ("downloaded from the internet")
function copyNew(src, dest) {
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) return fs.symlinkSync(fs.readlinkSync(src), dest);
  if (!st.isFile()) throw new Error('it is not a regular file');
  try { fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code !== 'EEXIST') try { fs.unlinkSync(dest); } catch {} throw e; } // no half copies
  if (process.platform === 'darwin') try {
    const x = (...a) => require('child_process').execFileSync('/usr/bin/xattr', a, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    for (const n of x(src).split('\n').filter(Boolean).slice(0, 20)) try { x('-wx', n, x('-px', n, src).replace(/\s/g, ''), dest); } catch {}
  } catch {}
  try { fs.utimesSync(dest, st.atime, st.mtime); } catch {}
  toDisk(dest);
}
// take away a quarantine folder that ended up holding nothing; one that holds something stays (rmdir refuses it)
function dropEmpty(dir) { try { if (fs.readdirSync(dir).some((n) => !/^record\.json(\.tmp)?$/.test(n))) return; for (const n of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, n)); fs.rmdirSync(dir); } catch {} }
// what is in quarantine isn't what was checked: the record says what it really is, so Restore can put that back
function noteChanged(rec, item, now) {
  const st = there(item);
  Object.assign(rec, { expected: rec.sha256, sha256: now, changed: true, mode: st.isFile() ? st.mode & 0o7777 : rec.mode, link: st.isSymbolicLink() ? fs.readlinkSync(item) : undefined });
}
// file → q.dir/name. st: the file as it was when its contents (sha) were read. The record is on disk, marked "moving",
// before anything moves; settleQuarantine() sorts out what a crash leaves behind.
// → { ok, msg } when nothing was moved, or { ok: true, changed } when it is in quarantine; changed: it isn't what was checked
function moveIn(q, file, name, st, sha) {
  const dest = path.join(q.dir, name);
  try {
    q.rec.state = 'moving'; q.rec.pid = process.pid; q.save(); _quarHooks.moving(file);
    try { fs.renameSync(file, dest); }
    catch (e) {
      if (e.code !== 'EXDEV') { if (there(file) || !there(dest)) throw e; } // an error from a network disk, though it did move
      else {
        // another disk: copy, check the copy, and check the file is still the one copied before removing it
        copyNew(file, dest);
        if ((sha && fileSha(dest) !== sha) || !sameFile(there(file), st)) { fs.unlinkSync(dest); throw new Error('it changed while it was being copied'); }
        try { toDisk(q.dir); } catch {}
        // the copy goes only when the file is certainly still in its place: a disk can say "error" and have removed it
        try { fs.unlinkSync(file); } catch (e2) { if (sameFile(there(file), st)) { fs.unlinkSync(dest); throw e2; } }
      }
    }
  } catch (e) { let at = null; try { at = there(dest); } catch {} dropEmpty(q.dir); return { ok: false, msg: `Couldn't move it: ${e.message}${at ? `. A copy is kept in ${secShort(q.dir)}` : ''}` }; }
  try { _quarHooks.moved(file, dest); } catch {}
  // from here on it is in quarantine, whatever goes wrong
  let now = null, file2 = true; try { file2 = fs.lstatSync(dest).isFile(); now = fileSha(dest); } catch {}
  const unread = file2 && !now, changed = !!sha && !unread && now !== sha; // unread: a passing error says nothing about the file
  if (changed) try { noteChanged(q.rec, dest, now); } catch {}
  if (q.rec.kind === 'file') try { if (fs.lstatSync(dest).isFile()) fs.chmodSync(dest, 0o600); } catch {} // can't be run from in here; the folder is private either way
  if (!unread) { q.rec.state = 'done'; try { q.save(); } catch {} } // still "moving" on disk: the next start checks it
  return { ok: true, changed };
}
// already back in its old place, by an earlier restore that was cut short: the same file, or a link to the same place
function isBack(src, dest) {
  const a = there(src), b = there(dest);
  return !!a && !!b && (a.isSymbolicLink() ? b.isSymbolicLink() && fs.readlinkSync(src) === fs.readlinkSync(dest) : a.ino === b.ino && a.dev === b.dev);
}
// q.dir/name → its old place, and never over something that is there: making a link fails when the name is taken,
// also when it was taken a moment ago. Where links don't work (another disk), a copy that refuses to overwrite, checked.
function moveBack(src, dest) {
  if (isBack(src, dest)) return fs.unlinkSync(src);
  const link = fs.lstatSync(src).isSymbolicLink(); // a startup item can be one
  try { if (link) copyNew(src, dest); else fs.linkSync(src, dest); }
  catch (e) {
    if (link || e.code === 'EEXIST') throw e;
    const sha = fileSha(src);
    copyNew(src, dest);
    const st = there(dest);
    if (fileSha(dest) !== sha) { if (sameFile(there(dest), st)) fs.unlinkSync(dest); throw new Error('the copy did not match'); }
    try { toDisk(path.dirname(dest)); } catch {}
  }
  fs.unlinkSync(src);
}
// at start: moves that were cut short (a crash, the power). Only a copy that is still whole in its old place is dropped.
function settleQuarantine() {
  let n = 0;
  for (const rec of quarantineList()) {
    if (rec.state !== 'moving' || typeof rec.name !== 'string' || path.basename(rec.name) !== rec.name) continue;
    if (Number.isInteger(rec.pid) && rec.pid > 0 && rec.pid !== process.pid && Date.now() - rec.at < 600e3 && alive(rec.pid)) continue; // another Brynfort is moving it right now
    const dir = path.join(QUARANTINE, rec.qid), item = path.join(dir, rec.name); n++;
    try {
      const st = there(item);
      if (!st) { dropEmpty(dir); continue; } // it never moved
      const hash = (f, len) => { try { return fileSha(f, len); } catch { return null; } }, now = hash(item);
      if (st.isFile() && !now) continue; // can't be read just now: the record stays as it is, for the next start
      const from = there(rec.from);
      // the original is whole and in its place, and this is a copy of it, or the first part of one: the copy goes
      if (now && from?.isFile() && !(from.ino === st.ino && from.dev === st.dev) && !recordProblem(rec) && hash(rec.from) === rec.sha256 && (now === rec.sha256 || (st.size < from.size && hash(rec.from, st.size) === now))) { fs.unlinkSync(item); dropEmpty(dir); continue; }
      const { qid, ...keep } = rec, same = rec.sha256 ? now === rec.sha256 : true;
      if (!same) noteChanged(keep, item, now);
      if (rec.kind === 'file' && now) try { fs.chmodSync(item, 0o600); } catch {}
      saveRecord(dir, { ...keep, qid, state: 'done' });
      if (rec.incident && (same || !from)) { try { INC.setStatus(INCIDENTS_FILE, rec.incident, 'quarantined', 'the move was cut short; Brynfort finished it when it started again'); } catch {} INC_KEYS = null; }
    } catch (e) { console.error('quarantine:', rec.qid, e.message); }
  }
  return n;
}
// len: only the first so many bytes
const fileSha = (f, len = Infinity) => { const h = crypto.createHash('sha256'), fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); try { const b = Buffer.alloc(1 << 20); let n; while (len > 0 && (n = fs.readSync(fd, b, 0, Math.min(b.length, len), null))) { h.update(b.subarray(0, n)); len -= n; } } finally { fs.closeSync(fd); } return h.digest('hex'); };
// one of your shell files, all of it or not at all (a full disk must not leave it empty). cur: what it held when it was read
function replaceShell(file, cur, text) {
  const real = fs.realpathSync(file), st = fs.statSync(real), tmp = `${real}.brynfort-${crypto.randomBytes(4).toString('hex')}`;
  fs.accessSync(real, fs.constants.W_OK);
  try {
    fs.writeFileSync(tmp, text, { encoding: 'latin1', mode: 0o600, flag: 'wx' }); fs.chmodSync(tmp, st.mode & 0o7777); toDisk(tmp);
    if (readShell(real) !== cur) throw new Error('it changed just now');
    fs.renameSync(tmp, real);
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
// Restore trusts nothing in record.json it doesn't check: where it goes back to, and under what name.
function recordProblem(rec) {
  const clean = (p) => typeof p === 'string' && path.isAbsolute(p) && path.normalize(p) === p && !p.split('/').includes('..');
  if (rec.kind === 'cron') return null;
  if (rec.kind === 'shell') return userShellFiles().includes(rec.from) ? null : 'This quarantine record points at a file Brynfort never disables. Nothing was restored.';
  if (['launchagent', 'systemd', 'autostart'].includes(rec.kind)) return clean(rec.from) && userDirs().includes(path.dirname(rec.from)) && rec.name === path.basename(rec.from) ? null : 'This quarantine record points outside your startup folders. Nothing was restored.';
  if (rec.kind === 'file') return clean(rec.from) && rec.name === 'item' && (/^[0-9a-f]{64}$/.test(rec.sha256 || '') || (rec.changed === true && rec.sha256 === null)) && !fileRootProblem(rec.from) ? null : 'This quarantine record has been changed or points outside your home folder. Nothing was restored.';
  return 'Unknown kind of quarantine record. Nothing was restored.';
}
// Comment out one exact line of text (still where the scan saw it). Returns the new text, null if it changed, or
// { refused } when it can't be done safely. In a shell file it becomes `true # …`, so an if/then or function body
// that held only this line stays valid; indentation and a CRLF ending are kept, and the raw line is kept for Restore.
function disableLine(text, lineNo, exact, shell) {
  const lines = text.split('\n'), raw = lines[lineNo - 1];
  if (raw?.trim() !== exact) return null;
  if (shell && /\\\r?$/.test(lines[lineNo - 2] || '')) return { refused: 'This line continues the line before it, so commenting it out would change that command. Edit the file yourself.' };
  const off = `${raw.match(/^\s*/)[0]}${shell ? 'true ' : ''}# disabled by Brynfort ${stamp()}: ${exact}${raw.endsWith('\r') ? '\r' : ''}`;
  lines[lineNo - 1] = off; return { text: lines.join('\n'), off, raw };
}
// shell files are read and written as latin1, so bytes that aren't UTF-8 go back exactly as they were
const readShell = (f) => { try { return fs.readFileSync(f, 'latin1'); } catch { return null; } };
async function quarantineItem(id) {
  const it = SECV.view?.items.find((i) => i.id === id);
  if (!it) return { ok: false, msg: 'That item is not in the latest scan. Scan again.' };
  if (!it.canQuarantine) return { ok: false, msg: `This one needs admin rights, so Brynfort won't touch it. In Terminal: ${it.fix}` };
  const gone = () => { if (SECV.view) SECV.view.items = SECV.view.items.filter((i) => i.id !== id); }; // a new scan may have cleared it
  if (it.kind === 'shell' || it.kind === 'cron') {
    let cur;
    if (it.kind === 'shell') cur = readShell(it.file);
    else { const r = await _secHooks.crontabRead(); if (!r.ok) return { ok: false, msg: `Couldn't read your crontab (${r.err.split('\n')[0] || 'no answer'}); nothing was changed.` }; cur = r.out; }
    const d = cur == null ? null : disableLine(cur, it.line, it.text, it.kind === 'shell');
    if (d?.refused) return { ok: false, msg: d.refused };
    if (!d) return { ok: false, msg: `${it.kind === 'shell' ? it.shortFile : 'Your crontab'} changed since the scan. Scan again.` };
    const q = newQuarantine({ kind: it.kind, from: it.file, label: it.label, text: it.text, raw: d.raw, off: d.off, reasons: it.reasons });
    const undo = (msg) => { fs.rmSync(q.dir, { recursive: true, force: true }); return { ok: false, msg }; };
    try { fs.writeFileSync(path.join(q.dir, 'original'), cur, 'latin1'); q.save(); if (it.kind === 'shell') replaceShell(it.file, cur, d.text); } // the record first: what is changed can always be found
    catch (e) { return undo(`Couldn't change ${it.shortFile || it.label}: ${e.message}. Nothing was changed.`); }
    if (it.kind === 'cron') { const w = await _secHooks.crontabWrite(d.text); if (!w.ok) return undo(w.err.split('\n')[0]); }
    gone();
    return { ok: true, msg: `Disabled ${it.label}. It's commented out; Restore puts it back. Open a new terminal for it to take effect.` };
  }
  // a file: re-read it, so what moves is exactly what was judged
  let raw; try { raw = fs.readFileSync(it.file, it.kind === 'launchagent' ? 'latin1' : 'utf8'); } catch { gone(); return { ok: true, msg: 'Already gone.' }; }
  if (SEC.itemId(it.file, raw) !== id) return { ok: false, msg: `${it.shortFile} changed since the scan. Scan again.` };
  if (!userDirs().includes(path.dirname(it.file))) return { ok: false, msg: 'Brynfort only quarantines items in your own folders.' };
  const unit = path.basename(it.file);
  let sha = null, st = null; try { st = fs.lstatSync(it.file); sha = fileSha(it.file); } catch {} // before it is stopped: a program can rewrite its own file on the way out
  if (it.kind === 'launchagent') await _secHooks.launchctl(['bootout', `gui/${process.getuid()}/${it.label}`]); // may not be loaded: fine
  if (it.kind === 'systemd') await _secHooks.systemctl(['disable', '--now', unit]);
  const q = newQuarantine({ kind: it.kind, from: it.file, label: it.label, name: unit, reasons: it.reasons, sha256: sha });
  const m = moveIn(q, it.file, unit, st, sha); if (!m.ok) return { ok: false, msg: `${m.msg}. It was stopped, but its file is still in place, so it can start again.` };
  gone();
  if (it.kind === 'systemd') await _secHooks.systemctl(['daemon-reload']);
  return { ok: true, changed: m.changed || undefined, msg: `Stopped and quarantined ${it.label}${m.changed ? ', which changed while it was being stopped' : ''}. Nothing was deleted; Restore puts it back.` };
}
async function restoreItem(qid) {
  const rec = quarantineList().find((r) => r.qid === qid);
  if (!rec) return { ok: false, msg: 'Nothing like that in quarantine.' };
  const bad = recordProblem(rec); if (bad) return { ok: false, msg: bad };
  const dir = path.join(QUARANTINE, rec.qid);
  // an earlier restore put it back and only this entry was left
  if (rec.name && rec.sha256 && !there(path.join(dir, rec.name))) {
    let now = null; try { now = fileSha(rec.from); } catch {}
    if (now !== rec.sha256) return { ok: false, msg: `The quarantined copy of ${rec.label} is missing, so there is nothing to put back.` };
    fs.rmSync(dir, { recursive: true, force: true }); return { ok: true, msg: `${rec.label} was already back in its place.` };
  }
  if (rec.kind === 'file') return restoreFile(rec, dir);
  if (rec.sha256 && rec.kind !== 'shell' && rec.kind !== 'cron') {
    let now = null; try { now = fileSha(path.join(dir, rec.name)); } catch {}
    if (now !== rec.sha256) return { ok: false, msg: `The quarantined copy of ${rec.label} changed since it was put there, so Brynfort won't put it back.` };
  }
  if (rec.kind === 'shell' || rec.kind === 'cron') {
    let cur;
    if (rec.kind === 'shell') cur = readShell(rec.from);
    else { const r = await _secHooks.crontabRead(); if (!r.ok) return { ok: false, msg: `Couldn't read your crontab; nothing was changed.` }; cur = r.out; }
    const lines = cur == null ? [] : cur.split('\n'), i = lines.findIndex((l) => l === rec.off);
    if (i < 0 && lines.includes(rec.raw ?? rec.text)) { fs.rmSync(dir, { recursive: true, force: true }); return { ok: true, msg: `${rec.label} was already back in its place.` }; }
    if (i < 0) return { ok: false, msg: `Couldn't find the disabled line in ${rec.kind === 'shell' ? rec.from : 'your crontab'} any more; nothing was changed.` };
    lines[i] = rec.raw ?? rec.text;
    if (rec.kind === 'shell') try { replaceShell(rec.from, cur, lines.join('\n')); } catch (e) { return { ok: false, msg: `Couldn't change ${rec.from}: ${e.message}. Nothing was changed.` }; }
    else { const w = await _secHooks.crontabWrite(lines.join('\n')); if (!w.ok) return { ok: false, msg: w.err.split('\n')[0] }; }
  } else {
    if (there(rec.from) && !isBack(path.join(dir, rec.name), rec.from)) return { ok: false, msg: `Something is already at ${rec.from}; nothing was overwritten. Move it away, then restore.` };
    fs.mkdirSync(path.dirname(rec.from), { recursive: true });
    try { moveBack(path.join(dir, rec.name), rec.from); } catch (e) { return { ok: false, msg: e.code === 'EEXIST' ? `Something is already at ${rec.from}; nothing was overwritten. Move it away, then restore.` : `Couldn't put it back: ${e.message}` }; }
    if (rec.kind === 'launchagent') await _secHooks.launchctl(['bootstrap', `gui/${process.getuid()}`, rec.from]);
    if (rec.kind === 'systemd') { await _secHooks.systemctl(['daemon-reload']); await _secHooks.systemctl(['enable', '--now', rec.name]); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  SECV.view = null; // what's on the list changed: the page scans again
  return { ok: true, msg: `Restored ${rec.label}.` };
}
const findSecItem = (id) => SECV.view?.items.find((i) => i.id === id) || PROGV.view?.items.find((i) => i.id === id) || SECRETS_V.view?.items.find((i) => i.id === id) || LINKV.view?.items.find((i) => i.id === id) || STARTS_V.view?.items.find((i) => i.id === id);
function trustItem(id) {
  const it = findSecItem(id);
  if (!it) return { ok: false, msg: 'That item is not in the latest scan. Scan again.' };
  // a project's agent settings: what it starts now is remembered, so a later check can say what is new
  const starts = it.kind === 'agent-start' ? { starts: it.marks } : null;
  const runs = it.runs ? { runs: it.runs, ...(it.signature?.signed && it.signature.team ? { team: it.signature.team } : {}) } : null; // as it was when you looked at it
  config.securityTrust = [...(config.securityTrust || []).filter((t) => t.id !== id && !(starts && t.starts && t.file === it.file)), { id, file: it.file, label: SECRETS.redact(String(it.label)).slice(0, 200), at: Date.now(), ...starts, ...runs }];
  saveConfig(); it.trusted = true;
  if (starts) Object.assign(it, { level: null, reasons: [], approved: true, entries: it.entries.map((e) => ({ ...e, fresh: false, risky: false })) });
  return { ok: true, msg: `Brynfort won't flag ${it.label} again, unless it changes.${it.partly ? ' It can\'t follow everything this one runs, so a change in the rest goes unnoticed.' : ''}` };
}
async function revealSecurityItem(id) {
  const it = findSecItem(id);
  if (!it || it.kind === 'cron' || it.noFile) return { ok: false, msg: 'Nothing to show there.' };
  const r = secMac() ? await run('open', ['-R', it.file]) : await run('xdg-open', [path.dirname(it.file)]);
  return r.ok ? { ok: true, msg: 'Opened.' } : { ok: false, msg: r.err.split('\n')[0] };
}

// ---------- security, step 3: running programs ----------
// On demand: every running program judged by lib/security/programs.js (where it runs from, its name, whether its
// file was deleted, its signature where that means something, whether it accepts connections). Quit stops your own.
const PROG = require('./lib/security/programs.js');
const procEntry = (pid) => { // Linux: /proc/<pid>/exe (others' processes can't be read: skipped)
  try { const l = fs.readlinkSync(`/proc/${pid}/exe`); const deleted = l.endsWith(' (deleted)'); return { pid: +pid, uid: fs.statSync(`/proc/${pid}`).uid, exe: deleted ? l.slice(0, -10) : l, deleted }; } catch { return null; }
};
const _progHooks = {
  platform: process.platform, uid: () => process.getuid(),
  // macOS: lsof says which file each of your processes really runs; ps's name is only what the process claims
  list: async () => {
    if (_progHooks.platform === 'linux') return fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(procEntry).filter(Boolean);
    const [ps, ls] = await Promise.all([run('ps', ['-axo', 'pid=,uid=,comm=']), run('lsof', ['-nP', '-d', 'txt', '-Fpn'], 30000)]);
    return PROG.mergeProcs(PROG.parsePsComm(ps.out), PROG.parseLsofTxt(ls.out));
  },
  exeOf: async (pid) => {
    if (_progHooks.platform === 'linux') return procEntry(pid);
    const [ps, ls] = await Promise.all([run('ps', ['-o', 'pid=,uid=,comm=', '-p', String(pid)]), run('lsof', ['-nP', '-a', '-p', String(pid), '-d', 'txt', '-Fpn'])]);
    return PROG.mergeProcs(PROG.parsePsComm(ps.out), PROG.parseLsofTxt(ls.out)).procs[0] || null;
  },
  // Brynfort itself and the processes that started it (a terminal, a Claude session): Quit never stops these
  protectedPids: async () => {
    const out = new Set([process.pid]); let pid = process.ppid;
    for (let i = 0; i < 30 && pid > 1 && !out.has(pid); i++) { out.add(pid); pid = +(await run('ps', ['-o', 'ppid=', '-p', String(pid)])).out.trim() || 0; }
    return out;
  },
  codesign: (f) => _secHooks.codesign(f),
  // ports open to the network, per pid, read once per scan (the sampler's port cache has no addresses)
  ports: async () => (_progHooks.platform === 'linux' ? PROG.listenersOfSs((await run('ss', ['-Htlnp'])).out) : PROG.listenersOf((await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).out)),
  stat: (f) => fs.statSync(f),
  kill: (pid, sig) => process.kill(pid, sig),
};
let PROGV = { view: null, running: null };
const clearPrograms = () => { PROGV.view = null; };
const progId = (exe) => { let st = null; try { st = _progHooks.stat(exe); } catch {} return SEC.itemId(exe, st ? `${st.size}:${st.mtimeMs}` : 'missing'); };
function programsScan() { // not async: a scan already running is returned as is
  if (PROGV.running) return PROGV.running;
  PROGV.running = (async () => {
    try {
      const platform = _progHooks.platform, me = _progHooks.uid(), trusted = trustedIds();
      const [L, listen] = await Promise.all([_progHooks.list(), _progHooks.ports().catch(() => ({}))]);
      const list = Array.isArray(L) ? L : L.procs, unknown = Array.isArray(L) ? 0 : L.unknown;
      const byExe = new Map();
      for (const p of list) { const g = byExe.get(p.exe) || { exe: p.exe, pids: [], myPids: [], otherPids: [], uids: new Set(), deleted: false, listening: [] }; g.pids.push(p.pid); (p.uid === me ? g.myPids : g.otherPids).push(p.pid); g.uids.add(p.uid); g.deleted ||= !!p.deleted; g.listening.push(...(listen[p.pid] || [])); byExe.set(p.exe, g); }
      // signatures: once per program, a few at a time, only where it means something
      const need = [...byExe.keys()].filter((e) => PROG.needsSignature(e, SEC_HOME, platform)), sigs = new Map();
      for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map(async (e) => { try { sigs.set(e, SEC.parseCodesign(await _progHooks.codesign(e))); } catch {} }));
      const items = []; let fine = 0;
      for (const g of byExe.values()) {
        const j = PROG.judgeProgram({ exe: g.exe, deleted: g.deleted, signature: sigs.get(g.exe), listening: [...new Set(g.listening)], home: SEC_HOME, platform });
        if (!j.level) { fine++; continue; }
        const id = progId(g.exe);
        items.push({ id, kind: 'program', exe: g.exe, file: g.exe, label: path.basename(g.exe), shortExe: g.exe.startsWith(SEC_HOME + '/') ? '~' + g.exe.slice(SEC_HOME.length) : g.exe,
          pids: g.pids.sort((a, b) => a - b), myPids: g.myPids.sort((a, b) => a - b), otherPids: g.otherPids.sort((a, b) => a - b), mine: [...g.uids].every((u) => u === me), listening: [...new Set(g.listening)], ...j, trusted: trusted.has(id) });
      }
      const order = { high: 0, medium: 1, low: 2 };
      items.sort((a, b) => order[a.level] - order[b.level] || a.label.localeCompare(b.label));
      const note = (platform === 'linux' ? "On Linux, other users' programs can't be read without admin rights, so only your own were checked."
        : 'Programs run by other users or the system are judged by the path they report, which a program can fake.') + (unknown ? ` ${unknown} couldn't be checked.` : '');
      PROGV.view = { scannedAt: Date.now(), items, fine, note };
      return securityView();
    } finally { PROGV.running = null; }
  })();
  return PROGV.running;
}
async function quitProgram(id) {
  const it = PROGV.view?.items.find((i) => i.id === id);
  if (!it) return { ok: false, msg: 'That program is not in the latest scan. Scan again.' };
  const me = _progHooks.uid(), stopped = [], others = [], keep = await _progHooks.protectedPids(), kept = [];
  for (const pid of it.pids) {
    if (keep.has(pid)) { kept.push(pid); continue; }
    const now = await _progHooks.exeOf(pid); // pids get reused: only stop it if it still runs the same program
    if (!now || now.exe !== it.exe) continue;
    if (now.uid !== me) { others.push(pid); continue; }
    try { _progHooks.kill(pid, 'SIGTERM'); stopped.push(pid); } catch {}
  }
  const keptMsg = kept.length ? ` Left ${kept.join(', ')} running: ${kept.length > 1 ? 'they are' : 'it is'} Brynfort or what started it.` : '';
  if (kept.length && !stopped.length && !others.length) return { ok: false, msg: `Brynfort won't stop ${it.label}: it is Brynfort itself or the program that started it.` };
  if (others.length && !stopped.length) return { ok: false, msg: `${it.label} belongs to another user (or the system), so Brynfort won't stop it. In Terminal: sudo kill ${others.join(' ')}` };
  if (!stopped.length) return { ok: false, msg: `${it.label} is no longer running.` };
  PROGV.view.items = PROGV.view.items.filter((i) => i.id !== id);
  return { ok: true, msg: `Asked ${it.label} to quit.${others.length ? ` Others run as another user: sudo kill ${others.join(' ')}` : ''}${keptMsg}` };
}
// every part on its own: one that fails keeps its error on its view (the page says so) and the others still finish
async function securityScanAll() {
  clearSecurity(); clearPrograms();
  const r = await Promise.allSettled([securityScan(), programsScan(), systemProtection(), afterLinkScan()]);
  const failed = r.filter((x) => x.status === 'rejected').map((x) => String(x.reason?.message || x.reason).slice(0, 200));
  return { ...securityView(), ...(failed.length ? { scanErrors: failed } : {}) };
}

// ---------- security, step 4: exposed secrets ----------
// On demand: keys in files git tracks, .env files git would commit, key files other users can read, keys in shell
// history. Only masked keys leave lib/security/secrets.js. Fixes: chmod 600 (700 for ~/.ssh) and a .gitignore line.
const SECRETS = require('./lib/security/secrets.js');
const SKIP_DIRS = new Set(['Library', 'node_modules', 'Applications', 'Pictures', 'Movies', 'Music', 'Photos Library.photoslibrary', 'vendor', 'Pods']);
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|\.(png|jpe?g|gif|ico|webp|pdf|zip|gz|tgz|jar|woff2?|ttf|otf|mp[34]|mov|wasm|map|min\.js)$/i;
const MAX_FILES = 50000;
let SECRETS_V = { view: null, running: null };
// "your projects": no commits yet, or at least one commit by you (git's user.email). Clones of other people's code
// (an SDK, a course repo) hold their own test keys and would bury what matters.
const _secretHooks = { myEmail: async () => (await run('git', ['config', '--global', 'user.email'])).out.trim() };
// git present? (on macOS without the Command Line Tools, /usr/bin/git is a stub that opens an install dialog)
const defaultHasGit = async () => (process.platform !== 'darwin' || (await run('xcode-select', ['-p'])).ok) && (await run('git', ['--version'])).ok;
// git inside a project under home: the project's own .git/config (an unpacked zip or template brings one) must not get
// git to run a program, so the settings that do so for these commands are switched off
// A project's own settings can name programs for git to start. No protocol is allowed either: git may not fetch what a
// "partial" project says is missing, which would run the project's ssh or upload command.
const GIT_ENV = { GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' };
const repoGit = (repo, args, timeout) => run('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false', '-C', repo, ...args], timeout, GIT_ENV);
async function ownedRepo(repo, globalEmail) {
  // the project's own email counts too (set in the repo, or through includeIf for work folders)
  const emails = [...new Set([globalEmail, (await repoGit(repo, ['config', 'user.email'])).out.trim()].filter(Boolean))];
  if (!emails.length) return true;
  const any = await repoGit(repo, ['log', '-1', '--format=%H'], 30000);
  if (!any.ok || !any.out.trim()) return true;
  for (const e of emails) if ((await repoGit(repo, ['log', '-1', '--format=%H', '--fixed-strings', `--author=${e}`], 30000)).out.trim()) return true;
  return false;
}
// read a small regular file (never a pipe, socket or device, which could block forever)
const readSmall = (f, enc, max = 1024 * 1024) => { try { const st = fs.lstatSync(f); return st.isFile() && st.size <= max ? fs.readFileSync(f, enc) : null; } catch { return null; } };
const PUBLIC_KEY_FILES = new Set(['google-services.json', 'GoogleService-Info.plist', 'firebase.json', 'firebaseConfig.js']); // Firebase client keys are public by design
const clearSecrets = () => { SECRETS_V.view = null; };
const secretsRoot = () => config.secretsRoot || SEC_HOME;
const secShort = (f) => (f.startsWith(SEC_HOME + '/') ? '~' + f.slice(SEC_HOME.length) : f);
const breathe = () => new Promise((r) => setImmediate(r));
// git projects under root, at most 4 folders deep; hidden folders, Library, node_modules and the like are skipped
function findRepos(root) {
  const out = [];
  const walk = (d, depth) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (ents.some((e) => e.name === '.git')) out.push(d); // and keep looking inside: home may itself be a (dotfiles) repo
    if (depth >= 4) return;
    for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) walk(path.join(d, e.name), depth + 1);
  };
  walk(root, 0);
  return out;
}
const gitList = async (repo, extra = []) => { const r = await repoGit(repo, ['ls-files', '-z', ...extra], 30000); return r.ok ? r.out.split('\0').filter(Boolean) : []; };
const keysOf = (fs_) => fs_.map(({ name, masked, line, rotate }) => ({ name, masked, line, rotate }));
function secretItem(type, file, extra) {
  const detail = extra.keys ? extra.keys.map((k) => k.masked).join(',') : extra.mode != null ? extra.mode.toString(8) : '';
  return { id: SEC.itemId(file, `${type}:${detail}`), kind: 'secret', type, file, shortFile: secShort(file), label: path.basename(file), ...extra };
}
// a file other accounts can read that should be yours alone, as a finding (null: fine, missing or a link)
function readableItem(f, why, dir) {
  let st; try { st = fs.lstatSync(f); } catch { return null; } if (st.isSymbolicLink() || !SECRETS.othersCanRead(st.mode)) return null;
  return secretItem('readable', f, { mode: st.mode & 0o777, dev: st.dev, ino: st.ino, dir: !!dir, level: 'medium', reasons: [`${why}, and other users on this ${IS_LINUX ? 'computer' : 'Mac'} can read it (permissions ${(st.mode & 0o777).toString(8)})`] });
}
// the key files in home: quick (a few stat calls), so the background check runs it every time
function keyFileItems() {
  const out = [], add = (f, why, dir) => { const it = readableItem(f, why, dir); if (it) out.push(it); };
  const ssh = path.join(SEC_HOME, '.ssh');
  add(ssh, 'your SSH folder holds your private keys', true);
  for (const n of (() => { try { return fs.readdirSync(ssh); } catch { return []; } })()) {
    const f = path.join(ssh, n); if (n.endsWith('.pub')) continue;
    if (/PRIVATE KEY-----/.test((readSmall(f, 'latin1') || '').slice(0, 200))) add(f, 'this is a private SSH key');
  }
  for (const [rel, needs, why] of [['.aws/credentials', null, 'this file holds your AWS keys'], ['.netrc', null, 'this file holds logins'], ['.git-credentials', null, 'this file holds git passwords or tokens'],
    ['.pgpass', null, 'this file holds database passwords'], ['.npmrc', /_authToken|_auth\s*=/, 'this file holds an npm token'], ['.docker/config.json', /"auth"\s*:/, 'this file holds registry logins']]) {
    const f = path.join(SEC_HOME, rel); if (needs && !needs.test(readSmall(f, 'utf8') || '')) continue; add(f, why);
  }
  return out;
}

// ---------- the background check: startup items and key files, every hour ----------
// Compares with what it found before (data/watch.json) and tells you only about what is new. The first check only
// takes note: what was already there is on the Security page, and a notification about each would be noise.
const WATCH_FILE = path.join(STATE_DIR, 'data', 'watch.json'); // (DATA_DIR is defined further down)
const _watchHooks = { every: 3600e3, first: 120e3 };
let WATCH_BUSY = false, WATCH_LAST = null;
const watchSeen = () => { try { const j = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')); return j && Array.isArray(j.seen) ? j : null; } catch { return null; } };
function watchSave(seen, t, more) { try { const tmp = `${WATCH_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ t, seen: seen.slice(-2000), ...more }), { mode: 0o600 }); fs.renameSync(tmp, WATCH_FILE); } catch {} }
async function watchCheck(now = Date.now()) {
  if (WATCH_BUSY || config.backgroundChecks === false) return null;
  WATCH_BUSY = true;
  closeGone();
  try {
    const v = await securityScan(), trusted = trustedIds();
    const found = [...v.items.filter((i) => (i.level === 'high' || i.level === 'medium') && !i.trusted), ...keyFileItems().filter((i) => !trusted.has(i.id))];
    const keyOf = (i) => (i.swapped ? `${i.id}:changed` : i.id); // told once, until it is trusted again
    const was = watchSeen(), where = (was && was.where) || {}, here = new Set([...v.items.map(keyOf), ...found.map(keyOf)]);
    // one that is really gone is told about again when it comes back. A check that couldn't look is no proof it went.
    const gone = (k) => {
      const [kind, file] = where[k] || [];
      if (!kind) return false; // noted by an older version: its kind isn't known
      if (kind === 'secret') return true;
      if (kind === 'loaded') return false; // some run now and then: told once is enough
      if (kind === 'cron') return !SECV.missed?.cron;
      try { fs.accessSync(file, fs.constants.R_OK); return true; } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR'; }
    };
    const seen = new Set(), left = new Set(Array.isArray(was?.left) ? was.left : []), next = {};
    for (const k of was ? was.seen : []) { if (here.has(k) || !gone(k)) { seen.add(k); if (where[k]) next[k] = where[k]; } else left.add(k); }
    const fresh = was ? found.filter((i) => !seen.has(keyOf(i))) : [], back = new Set(fresh.filter((i) => left.has(keyOf(i))));
    for (const i of found) { const k = keyOf(i); seen.add(k); left.delete(k); next[k] = [i.kind, i.file]; }
    watchSave([...seen], now, { where: next, left: [...left].slice(-500) }); WATCH_LAST = { t: now, found: found.length, fresh: fresh.length };
    for (const i of fresh) addIncident({ category: i.kind === 'secret' ? 'secrets' : 'persistence', source: 'background-check', severity: i.level === 'high' ? 'high' : 'medium', confidence: 'medium', rule: i.kind === 'secret' ? 'key-readable' : 'new-startup-item',
      title: i.kind === 'secret' ? `Other accounts can read ${i.shortFile}` : `${i.swapped ? 'A trusted startup item changed' : back.has(i) ? 'A startup item is back' : 'New startup item'}: ${i.label}`, path: i.file, evidence: (i.reasons || []).slice(0, 4), action: 'notified', key: `watch:${keyOf(i)}${back.has(i) ? `:${now}` : ''}` });
    if (fresh.length && config.notify) {
      const keys = fresh.filter((i) => i.kind === 'secret'), starts = fresh.filter((i) => i.kind !== 'secret');
      const one = fresh.length === 1 ? (keys.length ? `Other accounts on this ${IS_LINUX ? 'computer' : 'Mac'} can now read ${keys[0].shortFile}.` : `${starts[0].swapped ? 'A startup item you trusted has changed' : back.has(starts[0]) ? 'A startup item is back' : 'Something new will start by itself'}: ${SECRETS.redact(starts[0].label)}. ${String(starts[0].reasons?.[0] || '').replace(/^./, (c) => c.toUpperCase())}.`) : null;
      notify(one ? `${one} Open Brynfort → Security to see why, and fix it.` : `${[starts.length && `${starts.length} new startup item${starts.length === 1 ? '' : 's'}`, keys.length && `${keys.length} key file${keys.length === 1 ? '' : 's'} other accounts can read`].filter(Boolean).join(' and ')} need a look. Open Brynfort → Security.`);
    }
    return { fresh, found: found.length };
  } catch (e) { console.error('background check:', e.message); return null; } finally { WATCH_BUSY = false; }
}

function secretsScan() { // not async: a scan already running is returned as is
  if (SECRETS_V.running) return SECRETS_V.running;
  SECRETS_V.running = (async () => {
    try {
      const items = [], trusted = trustedIds(); let files = 0, capped = false, bytes = 0;
      const gitOk = await (_secretHooks.hasGit || defaultHasGit)().catch(() => false);
      const found_ = gitOk ? findRepos(secretsRoot()) : [], email = gitOk ? await _secretHooks.myEmail().catch(() => '') : '';
      const repos = []; for (const r of found_) if (await ownedRepo(r, email)) repos.push(r);
      const envPerm = new Set();
      for (const repo of repos) {
        // untracked: only .env files are of interest, so git is asked for just those (a home-folder repo has a lot)
        const tracked = await gitList(repo), untracked = await gitList(repo, ['--others', '--exclude-standard', '--', ':(glob)**/.env', ':(glob)**/.env.*']);
        for (const rel of tracked) {
          if (++files > MAX_FILES) { capped = true; break; }
          if (files % 200 === 0) await (_secretHooks.breathe || breathe)();
          const f = path.join(repo, rel), name = path.basename(rel);
          if (SECRETS.isEnvFile(name)) {
            items.push(secretItem('env-tracked', f, { repo, rel, level: 'medium', reasons: ['git tracks this .env file, so what is in it is in the repository'], command: `git -C ${shq(repo)} rm --cached -- ${shq(rel)}` }));
            envPerm.add(f);
          }
          if (SKIP_FILES.test(rel) || rel.split('/').includes('node_modules')) continue; // lockfiles, media, third-party code
          let st; try { st = fs.lstatSync(f); } catch { continue; }
          if (!st.isFile() || st.size > 1024 * 1024) continue; // symlinks, folders, big files
          let buf; try { buf = fs.readFileSync(f); } catch { continue; }
          if ((bytes += buf.length) > 8 * 1024 * 1024) { bytes = 0; await (_secretHooks.breathe || breathe)(); } // let the server answer between big reads
          if (buf.subarray(0, 8000).includes(0)) continue; // binary
          const found = SECRETS.findSecrets(buf.toString('utf8')).filter((k) => !(k.rule === 'google' && PUBLIC_KEY_FILES.has(name)));
          if (found.length) {
            const names = [...new Set(found.map((k) => k.name))];
            items.push(secretItem('committed', f, { repo, rel, keys: keysOf(found), level: 'high',
              reasons: [`${found.length > 1 ? `${found.length} keys` : `a${/^[AEIOU]/.test(names[0]) ? 'n' : ''} ${names[0]}`} in a file git tracks: anyone with the repository has ${found.length > 1 ? 'them' : 'it'}`,
                'moving it out of the file is not enough, it stays in git history: replace the key with its provider'] }));
          }
        }
        for (const rel of untracked) if (SECRETS.isEnvFile(path.basename(rel))) {
          const f = path.join(repo, rel); envPerm.add(f);
          items.push(secretItem('env-unignored', f, { repo, rel, level: 'medium', reasons: ["git isn't ignoring this .env file: one `git add .` would commit it"] }));
        }
        // .env files git ignores are still worth a permissions check (the project folder and one level down)
        for (const d of [repo, ...(() => { try { return fs.readdirSync(repo, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)).map((e) => path.join(repo, e.name)); } catch { return []; } })()])
          try { for (const n of fs.readdirSync(d)) if (SECRETS.isEnvFile(n)) envPerm.add(path.join(d, n)); } catch {}
        if (capped) break;
      }
      for (const f of envPerm) { const it = readableItem(f, 'this .env file usually holds keys'); if (it) items.push(it); }
      items.push(...keyFileItems());
      for (const rel of ['.zsh_history', '.bash_history', '.local/share/fish/fish_history']) {
        const f = path.join(SEC_HOME, rel), t = readSmall(f, 'latin1', 50 * 1024 * 1024); if (t == null) continue;
        const found = SECRETS.findSecrets(t);
        if (found.length) items.push(secretItem('history', f, { keys: keysOf(found), level: 'medium',
          reasons: [`your shell history has ${found.length > 1 ? `${found.length} keys` : 'a key'} in it: delete ${found.length > 1 ? 'those lines' : 'that line'} (with the shell closed), then replace the key`] }));
      }
      for (const it of items) it.trusted = trusted.has(it.id);
      const order = { high: 0, medium: 1 };
      items.sort((a, b) => order[a.level] - order[b.level] || a.shortFile.localeCompare(b.shortFile));
      const skipped = found_.length - repos.length;
      // one command per project that stops git tracking all its .env files (the files themselves stay)
      const tracked = new Map(); for (const it of items) if (it.type === 'env-tracked') (tracked.get(it.repo) || tracked.set(it.repo, []).get(it.repo)).push(it.rel);
      const untrack = [...tracked].map(([repo, rels]) => ({ repo: secShort(repo), files: rels.length, command: `git -C ${shq(repo)} rm --cached -- ${rels.sort().map(shq).join(' ')}` }));
      SECRETS_V.view = { scannedAt: Date.now(), items, untrack, repos: repos.length, skipped, files, root: secShort(secretsRoot()), note: !gitOk ? "git isn't installed, so your projects weren't checked (key files and shell history were)." : capped ? `Stopped after ${MAX_FILES} files; set a smaller projects folder in Settings to check the rest.` : '' };
      return securityView();
    } finally { SECRETS_V.running = null; }
  })();
  return SECRETS_V.running;
}

// ---------- what projects start with a coding agent (lib/security/starts.js) ----------
// On demand and read-only: the agent settings files inside your projects, looked for in the same place as the secrets scan.
// Unlike that scan it includes projects you only cloned. Nothing it finds is run, changed, or sent anywhere, and there is
// no notification: having hooks is normal. Links are never followed.
const STARTS = require('./lib/security/starts.js');
let STARTS_V = { view: null, running: null };
const _startsHooks = { maxDirs: 20000, maxFiles: 500, maxMs: 20e3, bytes: 1024 * 1024 };
const startsView = () => { const v = STARTS_V.view; return v ? { ...v, items: v.items.map(({ marks, ...i }) => i) } : { idle: true, items: [], failed: [] }; };
// a regular file inside dir → its text, null when there is none; throws when it's there but can't be read safely
function readInside(dir, rel, max) {
  const f = path.join(dir, rel); let st;
  try { st = fs.lstatSync(f); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw new Error("Brynfort isn't allowed to read it"); }
  let d = path.dirname(f); while (d !== dir && d.startsWith(dir + path.sep)) { if (fs.lstatSync(d).isSymbolicLink()) throw new Error('its folder is a link'); d = path.dirname(d); }
  if (st.isSymbolicLink()) throw new Error('it is a link');
  if (!st.isFile()) throw new Error('it is not a regular file');
  if (st.size > max) throw new Error('it is too big');
  let fd; try { fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch { throw new Error("Brynfort isn't allowed to read it"); }
  try { const now = fs.fstatSync(fd); if (!now.isFile() || now.size > max) throw new Error('it changed while it was read'); return fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
}
// the .json files of a settings folder inside dir, as paths from dir; throws when the folder can't be listed safely
function settingsIn(dir, rel) {
  let d = dir;
  for (const part of rel.split('/')) {
    d = path.join(d, part); let st; try { st = fs.lstatSync(d); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []; throw new Error("Brynfort isn't allowed to read it"); }
    if (st.isSymbolicLink()) throw new Error('it is a link'); if (!st.isDirectory()) return [];
  }
  try { return fs.readdirSync(d).filter((n) => n.endsWith('.json')).sort().map((n) => `${rel}/${n}`); } catch { throw new Error("Brynfort isn't allowed to open this folder"); }
}
function startsScan() {
  if (STARTS_V.running) return STARTS_V.running;
  STARTS_V.running = (async () => {
    await breathe(); // first, so it never ends before STARTS_V.running is set
    try {
      const root = secretsRoot(), t0 = Date.now(), items = [], failed = [], own = new Set(require('./claude/install-hooks.js').commands(PORT)), ids = trustedIds();
      const before = new Map((config.securityTrust || []).filter((t) => Array.isArray(t.starts)).map((t) => [t.file, t.starts]));
      const H = _startsHooks, names = new Set(Object.keys(STARTS.FILES).map((f) => f.split('/')[0]));
      let dirs = 0, files = 0, stopped = '';
      if (!there(root)) failed.push({ file: secShort(root), why: 'the projects folder is missing' });
      // up to 4 folders deep like the secrets scan, and 4 more inside a git project (packages/web/.claude)
      const todo = [{ d: root, left: 4, git: false }];
      while (todo.length && !stopped) {
        const { d, left, git } = todo.shift();
        if (++dirs > H.maxDirs) { stopped = `${H.maxDirs.toLocaleString('en-US')} folders`; break; }
        if (Date.now() - t0 > H.maxMs) { stopped = `${Math.round(H.maxMs / 1000)} seconds`; break; }
        if (dirs % 100 === 0) await breathe();
        let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') failed.push({ file: secShort(d), why: "Brynfort isn't allowed to open this folder" }); continue; }
        const isRepo = ents.some((e) => e.name === '.git');
        const rels = [];
        if (d !== SEC_HOME && ents.some((e) => names.has(e.name))) { // in home itself they are your own settings, not a project's
          rels.push(...Object.keys(STARTS.FILES));
          for (const f of Object.keys(STARTS.FOLDERS)) try { rels.push(...settingsIn(d, f)); } catch (e) { failed.push({ file: secShort(path.join(d, f)), why: e.message }); }
        }
        for (const rel of rels) {
          const file = path.join(d, rel);
          try {
            const text = readInside(d, rel, H.bytes); if (text == null) continue;
            if (++files > H.maxFiles) { stopped = `${H.maxFiles} files`; break; }
            const script = (p) => { const f = path.resolve(d, String(p)), r = path.relative(d, f); if (!r || r.startsWith('..') || path.isAbsolute(r)) return null; try { return readInside(d, r, 256 * 1024); } catch { return null; } };
            const c = STARTS.check({ rel, text, dir: d, home: SEC_HOME, own, script, ok: before.get(file) || null }); if (!c) continue;
            const id = SEC.itemId(file, c.marks.join());
            items.push({ id, kind: 'agent-start', agent: STARTS.agentOf(rel), file, shortFile: secShort(file), label: `${path.basename(d)}: ${rel}`, ...c, trusted: ids.has(id) });
          } catch (e) { failed.push({ file: secShort(file), why: e instanceof SyntaxError ? "it isn't valid JSON" : String(e.message).slice(0, 120) }); }
        }
        const deep = isRepo && !git ? 4 : left;
        if (deep > 0) for (const e of ents) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) todo.push({ d: path.join(d, e.name), left: deep - 1, git: git || isRepo });
      }
      const rank = { high: 0, medium: 1 };
      items.sort((a, b) => (rank[a.level] ?? 2) - (rank[b.level] ?? 2) || a.shortFile.localeCompare(b.shortFile));
      STARTS_V.view = { scannedAt: Date.now(), items, failed: failed.slice(0, 200), failedMore: Math.max(0, failed.length - 200), files, root: secShort(root), stopped };
      return securityView();
    } finally { STARTS_V.running = null; }
  })();
  return STARTS_V.running;
}
const secretIn = (id) => SECRETS_V.view?.items.find((i) => i.id === id);
async function fixSecret(id) {
  const it = secretIn(id);
  if (!it || it.type !== 'readable') return { ok: false, msg: 'That is not in the latest scan. Scan again.' };
  // open without following a link, check it is the very file the scan saw (same inode), then change that file
  let fd; try { fd = fs.openSync(it.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (it.dir ? fs.constants.O_DIRECTORY : 0)); }
  catch (e) { return { ok: false, msg: e.code === 'ENOENT' ? `${it.shortFile} is gone.` : `${it.shortFile} changed since the scan. Scan again.` }; }
  try {
    const st = fs.fstatSync(fd);
    if ((st.mode & 0o777) !== it.mode || st.ino !== it.ino || st.dev !== it.dev) return { ok: false, msg: `${it.shortFile} changed since the scan. Scan again.` };
    fs.fchmodSync(fd, it.dir ? 0o700 : 0o600);
  } finally { fs.closeSync(fd); }
  SECRETS_V.view.items = SECRETS_V.view.items.filter((i) => i.id !== id);
  return { ok: true, msg: `Only you can read ${it.shortFile} now.` };
}
// a gitignore pattern for one file: [ ] * ? \ and a trailing space are special, so they are escaped to match only it
const ignoreLine = (rel) => '/' + rel.split(path.sep).join('/').replace(/[[\]*?\\]/g, '\\$&').replace(/ $/, '\\ ');
// Add these .env files to their projects' .gitignore: one "# added by Brynfort" block per project, nothing twice,
// never through a link.
async function ignoreSecrets(ids) {
  const items = [...new Set(ids.map(String))].map(secretIn);
  if (!items.length || items.some((it) => !it || !/^env-/.test(it.type))) return { ok: false, msg: 'That is not in the latest scan. Scan again.' };
  const byRepo = new Map(), problems = [], added = [];
  for (const it of items) {
    if (/[\r\n]/.test(it.rel)) { problems.push(`${it.shortFile}: its path has a line break, which a .gitignore line cannot hold`); continue; }
    (byRepo.get(it.repo) || byRepo.set(it.repo, []).get(it.repo)).push(it);
  }
  for (const [repo, list] of byRepo) {
    const gi = path.join(repo, '.gitignore');
    try { if (!fs.lstatSync(repo).isDirectory()) throw 0; } catch { problems.push(`${secShort(repo)} is gone or changed`); continue; }
    let st = null; try { st = fs.lstatSync(gi); } catch {}
    const lines = list.map((it) => ignoreLine(it.rel));
    if (st && !st.isFile()) { problems.push(`${secShort(gi)} is a link to another file, so Brynfort won't write through it. Add these lines yourself: ${lines.join(' ')}`); continue; }
    const cur = st ? fs.readFileSync(gi, 'utf8') : '', have = new Set(cur.split(/\r?\n/)), missing = [...new Set(lines)].filter((l) => !have.has(l));
    if (missing.length) {
      const fd = fs.openSync(gi, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o644);
      try { fs.writeSync(fd, (cur && !cur.endsWith('\n') ? '\n' : '') + `# added by Brynfort\n${missing.join('\n')}\n`); } finally { fs.closeSync(fd); }
    }
    added.push(...list);
  }
  const done = new Set(added.filter((it) => it.type === 'env-unignored').map((it) => it.id));
  SECRETS_V.view.items = SECRETS_V.view.items.filter((i) => !done.has(i.id));
  const tracked = added.filter((it) => it.type === 'env-tracked').length;
  if (!added.length) return { ok: false, msg: problems.join('. ') };
  const msg = added.length === 1 ? `Added ${ignoreLine(added[0].rel)} to ${secShort(path.join(added[0].repo, '.gitignore'))}.` : `Added ${added.length} files to .gitignore in ${byRepo.size} project${byRepo.size > 1 ? 's' : ''}.`;
  return { ok: true, msg: msg + (tracked ? ` git still tracks ${tracked === 1 ? 'it' : `${tracked} of them`} until you run the untrack command shown on the card.` : '') + (problems.length ? ` Not done: ${problems.join('; ')}.` : '') };
}
const ignoreSecret = (id) => ignoreSecrets([id]);
// Make private: each file on its own (each is re-checked), reported together
async function fixSecrets(ids) {
  let ok = 0; const failed = [];
  for (const id of [...new Set(ids.map(String))]) { const r = await fixSecret(id); if (r.ok) ok++; else failed.push(r.msg); }
  if (!ok) return { ok: false, msg: failed[0] || 'Nothing to change.' };
  return { ok: true, msg: `Only you can read ${ok} file${ok > 1 ? 's' : ''} now.${failed.length ? ` ${failed.length} not changed: ${failed[0]}` : ''}` };
}

// ---------- security, step 6: after a bad link ----------
// On demand with the Security scan: the traces a malicious link usually leaves (browser extensions, notification
// permissions, recent downloads, commands in shell history, proxy/DNS/hosts, configuration profiles), judged by
// lib/security/afterlink.js. Reads only; the actions are Trust, Show, Move to Trash (downloads) and Open Settings.
const LINK = require('./lib/security/afterlink.js');
const _linkHooks = {
  platform: process.platform,
  run: (cmd, args) => run(cmd, args, 20000),
  hosts: () => { try { return fs.readFileSync('/etc/hosts', 'utf8'); } catch { return ''; } },
  managed: () => { try { return fs.readdirSync('/Library/Managed Preferences').filter((f) => f.endsWith('.plist')); } catch { return []; } },
};
const LINK_BROWSERS = {
  darwin: [['Google Chrome', 'Library/Application Support/Google/Chrome'], ['Brave', 'Library/Application Support/BraveSoftware/Brave-Browser'], ['Microsoft Edge', 'Library/Application Support/Microsoft Edge'],
    ['Arc', 'Library/Application Support/Arc/User Data'], ['Vivaldi', 'Library/Application Support/Vivaldi'], ['Chromium', 'Library/Application Support/Chromium']],
  linux: [['Google Chrome', '.config/google-chrome'], ['Brave', '.config/BraveSoftware/Brave-Browser'], ['Microsoft Edge', '.config/microsoft-edge'], ['Vivaldi', '.config/vivaldi'], ['Chromium', '.config/chromium']],
};
const STORE_UPDATE = /clients2\.google\.com\/service\/update2\/crx|edge\.microsoft\.com\/extensionwebstorebase/;
const readJsonSmall = (f, max = 20 * 1024 * 1024) => { const t = readSmall(f, 'utf8', max); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } };
const verCmp = (a, b) => { const x = String(a).split(/[._]/).map(Number), y = String(b).split(/[._]/).map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
function linkBrowsers(home, enrolled, problems) {
  const items = [];
  for (const [browser, rel] of LINK_BROWSERS[_linkHooks.platform === 'linux' ? 'linux' : 'darwin']) {
    const root = path.join(home, rel);
    let profiles; try { profiles = fs.readdirSync(root).filter((n) => n === 'Default' || /^Profile \d+$/.test(n)); } catch { continue; }
    for (const profile of profiles) {
      const dir = path.join(root, profile), secure = readJsonSmall(path.join(dir, 'Secure Preferences')), prefs = readJsonSmall(path.join(dir, 'Preferences'));
      if (!secure && !prefs) { if (fs.existsSync(path.join(dir, 'Preferences'))) problems.push(`${browser} (${profile}): its settings file couldn't be read`); continue; }
      const settings = { ...(prefs?.extensions?.settings || {}), ...(secure?.extensions?.settings || {}) };
      const shown = prefs?.profile?.name && profile !== 'Default' ? prefs.profile.name : profile; // "Person 1", as the browser names it
      for (const [id, s] of Object.entries(settings)) try { // one odd extension must not stop the rest
        if (!/^[a-p]{32}$/.test(id) || !s || typeof s !== 'object') continue;
        if (s.was_installed_by_default) continue; // the browser added it itself (Google Docs Offline): part of the browser
        const extDir = path.join(dir, 'Extensions', id);
        let ver; try { ver = fs.readdirSync(extDir).filter((v) => !v.startsWith('.')).sort(verCmp).pop(); } catch {} // 10.0 after 9.0
        const vdir = ver ? path.join(extDir, ver) : s.path && path.isAbsolute(s.path) ? s.path : null;
        const man = (vdir && readJsonSmall(path.join(vdir, 'manifest.json'), 2 * 1024 * 1024)) || s.manifest;
        if (!man) continue;
        let messages = null;
        if (vdir && /^__MSG_/.test(man.name || '')) messages = readJsonSmall(path.join(vdir, '_locales', man.default_locale || 'en', 'messages.json'), 1024 * 1024);
        const it = LINK.judgeExtension({ browser, profile: shown, id, name: LINK.extName(man, messages), version: man.version || ver || '',
          permissions: man.permissions || [], hostPermissions: man.host_permissions || [], contentMatches: (man.content_scripts || []).flatMap((c) => c.matches || []),
          location: s.location, fromStore: !!s.from_webstore || !!(s.creation_flags & 8) || STORE_UPDATE.test(man.update_url || ''), enabled: s.state !== 0 && !(s.disable_reasons > 0 || (Array.isArray(s.disable_reasons) && s.disable_reasons.length)), path: vdir || extDir }, { enrolled });
        if (it) items.push(it);
      } catch (e) { problems.push(`one ${browser} extension (${e.message})`); }
      const n = LINK.judgeNotifications({ browser, profile: shown, sites: Object.entries(prefs?.profile?.content_settings?.exceptions?.notifications || {}) });
      if (n) items.push(n);
    }
  }
  return items;
}
async function linkDownloads(home, problems) {
  const dir = path.join(home, 'Downloads'), now = Date.now(), out = [], started = Date.now();
  let names; try { names = fs.readdirSync(dir); } catch { return out; }
  const recent = [];
  for (const name of names) {
    const kind = LINK.kindOf(name); if (!kind) continue;
    const p = path.join(dir, name);
    let st; try { st = fs.lstatSync(p); } catch { continue; }
    // unzipping keeps the archive's dates (and macOS moves the creation date back with them): the time it arrived
    // here is when its entry last changed (ctime), or its modified time if that's newer
    const at = Math.max(st.mtimeMs, st.ctimeMs || 0);
    if (st.isSymbolicLink() || now - at > LINK.RECENT_DAYS * 86400e3) continue;
    recent.push({ name, kind, p, at, st });
  }
  recent.sort((a, b) => b.at - a.at);
  let skipped = 0;
  for (const [i, f] of recent.entries()) {
    let signature = null, from = [];
    // offline checks only (spctl can ask Apple online), at most 40 files and about a minute
    if (_linkHooks.platform !== 'linux' && f.kind !== 'script') {
      if (i >= 40 || Date.now() - started > 60000) { skipped++; continue; }
      if (f.kind === 'pkg') signature = LINK.signatureOf({ kind: 'pkg', pkgutil: outOf(await _linkHooks.run('pkgutil', ['--check-signature', f.p])) });
      else {
        const dv = outOf(await _linkHooks.run('codesign', ['-dvv', f.p]));
        const verifyOk = /Authority=/.test(dv) ? (await _linkHooks.run('codesign', ['--verify', '--deep', '--strict', f.p])).ok : false;
        signature = LINK.signatureOf({ kind: f.kind, dv, verifyOk });
      }
    }
    if (_linkHooks.platform !== 'linux') { const wf = await _linkHooks.run('mdls', ['-raw', '-name', 'kMDItemWhereFroms', f.p]); from = [...wf.out.matchAll(/"([^"]+)"/g)].map((x) => x[1]); }
    const it = LINK.judgeDownload({ path: f.p, name: f.name, kind: f.kind, mtime: f.at, signature, from }, now);
    if (it) out.push({ ...it, seen: { mtime: f.st.mtimeMs, size: f.st.size, ino: f.st.ino } });
  }
  if (skipped) problems.push(`${skipped} more recent download${skipped > 1 ? 's' : ''} (too many to check at once)`);
  return out;
}
function linkHistory(home) {
  const out = [];
  for (const f of ['.zsh_history', '.bash_history']) {
    const p = path.join(home, f);
    let st; try { st = fs.lstatSync(p); } catch { continue; }
    if (!st.isFile()) continue;
    const text = readChunk(p, Math.max(0, st.size - 512 * 1024), 512 * 1024); // the last part: recent commands
    out.push(...LINK.judgeHistory(text.split('\n'), { home, file: p }));
  }
  return out;
}
async function linkMacSettings(enr) {
  const out = [], R = _linkHooks.run;
  const proxy = await R('scutil', ['--proxy']); const p = proxy.ok ? LINK.judgeProxy(proxy.out) : null; if (p) out.push(p);
  const svcs = (await R('networksetup', ['-listallnetworkservices'])).out.split('\n').slice(1).map((s) => s.trim()).filter((s) => s && !s.startsWith('*'));
  const dns = {};
  for (const s of svcs) { const r = await R('networksetup', ['-getdnsservers', s]); if (r.ok && !/aren't any/i.test(r.out)) dns[s] = r.out.split('\n').map((x) => x.trim()).filter((x) => /^[\d.:a-f]+$/i.test(x)); }
  const d = LINK.judgeDns(dns); if (d) out.push(d);
  const e = enr.ok ? LINK.judgeEnrollment(enr.out) : null; if (e) out.push(e);
  out.push(...LINK.judgeManaged(_linkHooks.managed(), !!e));
  const prof = await R('profiles', ['list']); if (prof.ok) out.push(...LINK.judgeProfiles(prof.out));
  return out;
}
let LINKV = { view: null, running: null };
function afterLinkScan() {
  if (LINKV.running) return LINKV.running;
  LINKV.running = (async () => {
    try {
      const mac = _linkHooks.platform !== 'linux', trusted = trustedIds(), problems = [];
      const enr = mac ? await _linkHooks.run('profiles', ['status', '-type', 'enrollment']) : { ok: false, out: '' };
      const enrolled = !!(enr.ok && LINK.judgeEnrollment(enr.out));
      // each part on its own: one that fails is named in "not checked", the rest still count
      const parts = [['browser extensions and notifications', () => linkBrowsers(SEC_HOME, enrolled, problems)], ['recent downloads', () => linkDownloads(SEC_HOME, problems)],
        ['shell history', () => linkHistory(SEC_HOME)], ['the hosts file', () => LINK.judgeHosts(_linkHooks.hosts())], ...(mac ? [['network settings and profiles', () => linkMacSettings(enr)]] : [])];
      const got = await Promise.allSettled(parts.map(([, f]) => Promise.resolve().then(f)));
      got.forEach((g, i) => { if (g.status === 'rejected') problems.push(`${parts[i][0]} (${g.reason?.message || g.reason})`); });
      const order = { high: 0, medium: 1, info: 2 };
      const items = got.flatMap((g) => (g.status === 'fulfilled' ? g.value : [])).map((i) => ({ ...i, trusted: trusted.has(i.id) })).sort((a, b) => order[a.level] - order[b.level]);
      LINKV.view = { scannedAt: Date.now(), items, toLookAt: LINK.toLookAt(items), groups: LINK.GROUPS, failed: problems.length,
        notChecked: [...problems.map((p) => `${p}: couldn't check`), mac ? 'Safari and Firefox extensions' : 'Firefox extensions', 'files inside folders in Downloads, and .zip archives',
          ...(mac ? ['profiles installed for the whole Mac (listing them needs an administrator)'] : ['proxy and DNS settings'])] };
      return LINKV.view;
    } catch (e) {
      LINKV.view = { ...(LINKV.view || { items: [], toLookAt: 0, notChecked: [] }), scannedAt: LINKV.view?.scannedAt || 0, error: `The check didn't finish (${e.message || e}).` };
      throw e;
    } finally { LINKV.running = null; }
  })();
  return LINKV.running;
}
async function trashLinkItem(id) {
  const it = LINKV.view?.items.find((i) => i.id === id);
  if (!it || !it.trash || !it.file) return { ok: false, msg: 'Only a download can be moved to the Trash from here.' };
  // the same file the scan looked at, not one put there since
  let st; try { st = fs.lstatSync(it.file); } catch { return { ok: false, msg: "It's not there any more." }; }
  if (it.seen && (st.mtimeMs !== it.seen.mtime || st.size !== it.seen.size || st.ino !== it.seen.ino)) return { ok: false, msg: 'It changed since the scan. Scan again first.' };
  const r = await removeDiskItem(it.file, 'trash');
  if (r.ok) { LINKV.view.items = LINKV.view.items.filter((i) => i.id !== id); LINKV.view.toLookAt = LINK.toLookAt(LINKV.view.items); }
  return r;
}

// ---------- security, step 5: system protection ----------
// Reads (never changes) the firewall, disk encryption, Gatekeeper, SIP, automatic updates and sharing services.
// The page can ask to open a System Settings page, but only by check id: URLs come from SYSTEM.SETTINGS.
const SYSTEM = require('./lib/security/system.js');
const outOf = (r) => (r.ok ? r.out : `${r.out}\n${r.err}`); // some of these print their answer on stderr
const _sysHooks = {
  platform: process.platform,
  read: async () => {
    if (_sysHooks.platform === 'linux') {
      const file = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
      const src = (await run('findmnt', ['-no', 'SOURCE', '/'])).out.trim();
      const ls = src ? await run('lsblk', ['-s', '-ln', '-o', 'TYPE', src]) : { ok: false };
      const dnf = await run('systemctl', ['is-enabled', 'dnf-automatic.timer']), dnf5 = await run('systemctl', ['is-enabled', 'dnf5-automatic.timer']);
      const unit = (r) => (/^(active|inactive|failed|enabled|disabled)$/.test(r.out.trim()) ? r.out.trim() : null); // "not found" etc. → unknown
      return { lsblk: ls.ok ? ls.out : null, ufw: file('/etc/ufw/ufw.conf'), firewalld: await _sysHooks.readLinuxFirewalld(), apt: file('/etc/apt/apt.conf.d/20auto-upgrades'),
        dnf: unit(dnf) === 'enabled' || unit(dnf5) === 'enabled' ? 'enabled' : unit(dnf) || unit(dnf5), ss: (await run('ss', ['-Htln'])).out };
    }
    // not set (macOS's default applies) is different from couldn't read
    const LOCAL = '/Library/Preferences/com.apple.SoftwareUpdate', MANAGED = '/Library/Managed Preferences/com.apple.SoftwareUpdate';
    const d = async (domain, k) => { const r = await run('defaults', ['read', domain, k]); return r.ok ? r.out.trim() : /does not exist/.test(r.err) ? null : SYSTEM.READ_FAILED; };
    const keys = ['AutomaticCheckEnabled', 'AutomaticDownload', 'CriticalUpdateInstall', 'ConfigDataInstall'], hasManaged = fs.existsSync(MANAGED + '.plist');
    // everything at once: the status commands, the Mac's own update settings, and any an organisation manages
    const [firewall, filevault, gatekeeper, sip, netstat, ...vals] = await Promise.all([run('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']), run('fdesetup', ['status']),
      run('spctl', ['--status']), run('csrutil', ['status']), run('netstat', ['-an', '-p', 'tcp']), ...keys.map((k) => d(LOCAL, k)), ...(hasManaged ? keys.map((k) => d(MANAGED, k)) : [])]);
    const local = fs.existsSync(LOCAL + '.plist') ? Object.fromEntries(keys.map((k, i) => [k, vals[i]])) : null;
    const managed = hasManaged ? Object.fromEntries(keys.map((k, i) => [k, vals[keys.length + i]])) : null;
    return { firewall: outOf(firewall), filevault: outOf(filevault), gatekeeper: outOf(gatekeeper), sip: outOf(sip), netstat: netstat.out, ...SYSTEM.mergeUpdates(managed, local) };
  },
  // `systemctl is-active` says "inactive" for a unit that doesn't exist too: only a loaded firewalld can be "off"
  readLinuxFirewalld: async (r = run) => {
    if ((await r('systemctl', ['show', '-p', 'LoadState', '--value', 'firewalld'])).out.trim() !== 'loaded') return null;
    const a = (await r('systemctl', ['is-active', 'firewalld'])).out.trim();
    return /^(active|inactive|failed)$/.test(a) ? a : null;
  },
  open: (url) => run(_sysHooks.platform === 'linux' ? 'xdg-open' : 'open', [url]),
};
let SYSV = { view: null, running: null };
function systemProtection() { // not async: a check already running is returned as is
  if (SYSV.running) return SYSV.running;
  SYSV.running = (async () => {
    try {
      const r = await _sysHooks.read();
      const items = _sysHooks.platform === 'linux' ? SYSTEM.judgeLinux(r) : SYSTEM.judgeMac(r);
      SYSV.view = { scannedAt: Date.now(), items, toLookAt: SYSTEM.toLookAt(items) };
      return SYSV.view;
    } catch (e) { // keep what was last seen, and say the check didn't finish
      SYSV.view = { ...(SYSV.view || { items: [], toLookAt: 0, scannedAt: Date.now() }), error: `The last check didn't finish (${e.message || e}); showing the one before.` };
      throw e;
    } finally { SYSV.running = null; }
  })();
  return SYSV.running;
}
async function openSettings(id) {
  const url = _sysHooks.platform === 'linux' ? null : SYSTEM.settingsUrl(String(id));
  if (!url) return { ok: false, msg: id === 'sip' ? 'SIP can only be turned on from Recovery: see the steps on the card.' : 'There is no settings page for that here: see the steps on the card.' };
  const r = await _sysHooks.open(url);
  return r.ok ? { ok: true, msg: 'Opened System Settings.' } : { ok: false, msg: r.err.split('\n')[0] || "Couldn't open System Settings." };
}

// ---------- security, step 7: scanning files ----------
// On-demand scans of a file, a folder, Downloads, Applications, the usual landing places (quick) or everything (full).
// Files are read in a worker thread (lib/scan/worker.js: no links followed, FIFOs never opened, bounded memory, a
// watchdog per file) and judged by lib/scan/engine.js: content type, SHA-256 against the bundled list, the bundled
// YARA-subset rules, misleading names, and archives (zip/tar/gzip/pkg) looked into. On macOS, programs and installers
// also get their code signature and download mark checked here (_scanHooks), never by running them. Findings become
// incidents (lib/security/incidents.js, hash-chained). Quarantine moves a file into <state>/quarantine (700), and
// restore checks its SHA-256 first. One scan at a time; Brynfort's own folders are never scanned.
const ENGINE = require('./lib/scan/engine.js');
const INC = require('./lib/security/incidents.js');
const { Worker } = require('worker_threads');
const INCIDENTS_FILE = path.join(STATE_DIR, 'incidents.jsonl');
const SCAN_CACHE_FILE = path.join(STATE_DIR, 'scan-cache.json');
const _scanHooks = {
  platform: process.platform, timeoutMs: 15000, extraRoots: null, tempRoots: null,
  xattr: async (f) => { const r = await run('xattr', ['-p', 'com.apple.quarantine', f], 5000); return r.ok ? r.out.trim() : null; },
  codesign: async (f) => (await run('codesign', ['-dv', '--verbose=2', f], 15000)).err,
  // not --strict: that also fails harmless extended attributes ("detritus"), which Gatekeeper doesn't mind
  verify: async (f) => { const r = await run('codesign', ['--verify', f], 30000); return { ok: r.ok, err: r.err }; },
  pkgSig: async (f) => { const r = await run('pkgutil', ['--check-signature', f], 15000); return r.out + r.err; },
};
// Known apps and the developer (team) that signs them. Each one was checked against a real signed copy or a public
// catalog listing; add more only the same way, because a wrong id would call a real app fake.
const KNOWN_APPS = {
  'google chrome': ['EQHXZ8M8AV', 'Google'], 'microsoft teams': ['UBF8T346G9', 'Microsoft'], 'microsoft word': ['UBF8T346G9', 'Microsoft'],
  'microsoft excel': ['UBF8T346G9', 'Microsoft'], 'microsoft outlook': ['UBF8T346G9', 'Microsoft'], 'microsoft powerpoint': ['UBF8T346G9', 'Microsoft'],
  'onedrive': ['UBF8T346G9', 'Microsoft'], '1password': ['2BUA8C4S2C', '1Password'], 'vlc': ['75GAHG3SZQ', 'VideoLAN'], 'sublime text': ['Z6D26JE4Y4', 'Sublime HQ'],
};
const SCAN_KINDS = ['file', 'folder', 'downloads', 'apps', 'quick', 'full'];
const BORING = /\.(jpe?g|png|gif|heic|webp|tiff?|bmp|svg|ico|mp4|mov|m4v|avi|mkv|webm|mp3|m4a|wav|aac|flac|ogg|txt|md|csv|tsv|json|xml|ya?ml|html?|css|log|pdf|docx?|xlsx?|pptx?|key|numbers|pages|ttf|otf|woff2?|psd|sketch|fig|sqlite|db|lock|map)$/i;
let SCANJ = { job: null, last: null, worker: null, cache: null };
// the last finished scan, kept on disk so its findings are still on the page after a restart or an update
const LAST_SCAN_FILE = path.join(STATE_DIR, 'data', 'last-scan.json');
function saveLastScan(job) {
  const { promise, bundles, depthOf, current, ...keep } = job;
  try { fs.mkdirSync(path.dirname(LAST_SCAN_FILE), { recursive: true, mode: 0o700 }); const tmp = LAST_SCAN_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ ...keep, errors: job.errors.slice(0, 1000) }), { mode: 0o600 }); fs.renameSync(tmp, LAST_SCAN_FILE); } catch {}
}
function readLastScan() {
  try { const j = JSON.parse(fs.readFileSync(LAST_SCAN_FILE, 'utf8')); return Array.isArray(j.roots) && Array.isArray(j.found) && Array.isArray(j.errors) && j.endedAt ? j : null; } catch { return null; }
}
SCANJ.last = readLastScan();
// how many of a scan's findings still need a look: the same ones the page lists
function scanToLookAt(job, openFiles) {
  const open = new Set(openFiles), seen = new Set();
  // copies of one file, flagged by the same rule, are one thing to look at (index.html drawFileScan groups them the same way)
  const left = (job?.found || []).filter((f) => { if (f.incident && !open.has(f.incident)) return false; if (!f.sha256 || f.changed) return true; const k = `${f.sha256}|${f.rule}`; return !seen.has(k) && !!seen.add(k); });
  return { toLookAt: left.length, serious: left.filter((f) => /^(high|critical)$/.test(f.severity)).length };
}
let INC_KEYS = null; // key -> id of incidents still open, so a rescan points at the same incident instead of adding one

function addIncident(f) {
  try {
    if (f.key) {
      f = { ...f, key: INC.keyOf(f.key) };
      INC_KEYS = INC_KEYS || new Map(INC.list(INCIDENTS_FILE).filter((i) => i.key && !['restored', 'resolved', 'false-positive', 'quarantined'].includes(i.status)).reverse().map((i) => [i.key, i.id]));
      if (INC_KEYS.has(f.key)) return { id: INC_KEYS.get(f.key), existing: true };
    }
    const e = INC.add(INCIDENTS_FILE, f); if (f.key && INC_KEYS) INC_KEYS.set(f.key, e.id); return e;
  } catch { return null; }
}
// Close file-scan alerts whose file is gone: there is nothing left to act on. They stay in the history, with the reason.
// Only when the system says there is nothing at that path: a file Brynfort may not look at, or one on a drive that
// isn't plugged in, stays open. If the file comes back, the next scan raises a new alert.
const DRIVE = /^(\/Volumes\/[^/]+|\/(?:run\/)?media\/[^/]+\/[^/]+|\/mnt\/[^/]+)\//;
function fileGone(p) {
  const there = (x) => { try { fs.lstatSync(x); return true; } catch (e) { return !(e.code === 'ENOENT' || e.code === 'ENOTDIR'); } };
  if (typeof p !== 'string' || !path.isAbsolute(p) || there(p)) return false;
  const drive = DRIVE.exec(p); return !drive || there(drive[1]);
}
function closeGone() {
  try {
    const ids = INC.list(INCIDENTS_FILE).filter((i) => i.status === 'open' && i.source === 'file-scan' && fileGone(i.path)).map((i) => i.id);
    if (!ids.length) return 0;
    const n = INC.setStatusAll(INCIDENTS_FILE, ids, 'resolved', 'the file is gone'); INC_KEYS = null; return n;
  } catch (e) { console.error('closing old alerts:', e.message); return 0; }
}
// Alerts about agents' commands, by kind: each command is worded differently, so there can be hundreds of rows that say
// the same thing. The newest few of each are shown, and one button marks the whole kind as reviewed.
const AGENT_WHY = require('./lib/security/agent.js').REASONS;
function agentGroups(items) {
  const by = new Map();
  for (const i of items) { // newest first
    if (i.status !== 'open' || i.source !== 'agent-guard') continue;
    const g = by.get(i.rule) || { rule: i.rule, title: AGENT_WHY[i.rule] || i.title, severity: i.severity, count: 0, last: i.at, examples: [] };
    g.count++; g.last = Math.max(g.last, i.at); if (INC.SEVERITY.indexOf(i.severity) > INC.SEVERITY.indexOf(g.severity)) g.severity = i.severity;
    if (g.examples.length < 3) g.examples.push({ at: i.at, text: String(shown(i).evidence?.[0] || shown(i).title).slice(0, 200) });
    by.set(i.rule, g);
  }
  return [...by.values()].sort((a, b) => INC.SEVERITY.indexOf(b.severity) - INC.SEVERITY.indexOf(a.severity) || b.count - a.count);
}
// upTo: the newest alert the page was showing, so one that came in since is never marked unseen
function reviewAgentGroup(rule, upTo) {
  if (!Object.hasOwn(AGENT_WHY, rule) || !Number.isFinite(upTo)) return { ok: false, msg: 'No such group of alerts.' };
  const ids = INC.list(INCIDENTS_FILE).filter((i) => i.status === 'open' && i.source === 'agent-guard' && i.rule === rule && i.at <= upTo).map((i) => i.id);
  if (!ids.length) return { ok: false, msg: 'Nothing left to mark there.' };
  const n = INC.setStatusAll(INCIDENTS_FILE, ids, 'reviewed', 'marked by you, together with others of its kind'); INC_KEYS = null;
  return { ok: true, msg: `Marked ${n} alert${n === 1 ? '' : 's'} as reviewed. They stay in the history.` };
}
// entries written before secrets were hidden stay in the log as they are (each line seals the one before), but aren't shown so
const SHOWN = new Map();
function shown(i) {
  let c = SHOWN.get(i.id);
  if (!c) { if (SHOWN.size > 2000) SHOWN.clear(); SHOWN.set(i.id, c = { title: i.title && SECRETS.redact(i.title), evidence: i.evidence?.map((e) => SECRETS.redact(e)), recommended: i.recommended && SECRETS.redact(i.recommended) }); }
  return { ...i, ...c };
}
const incidentsView = () => { const items = INC.list(INCIDENTS_FILE); return { items: items.slice(0, 500).map(shown), total: items.length, open: items.filter((i) => i.status === 'open').length, groups: agentGroups(items),
  openFiles: items.filter((i) => i.status === 'open' && i.source === 'file-scan').map((i) => i.id), // all of them: the page hides a finding that isn't open, and items stops at 500
  chain: INC.verify(INCIDENTS_FILE) }; };
function incidentAction(id, action, reason) {
  const it = INC.list(INCIDENTS_FILE).find((i) => i.id === id);
  if (!it) return { ok: false, msg: 'No such incident.' };
  if (!['reviewed', 'false-positive', 'ignored', 'resolved'].includes(action)) return { ok: false, msg: 'Unknown action.' };
  const why = String(reason || '').trim().slice(0, 300);
  // the answer is about what the file contains, so it holds for every open alert on an identical copy
  const copies = ['reviewed', 'false-positive'].includes(action) && it.source === 'file-scan' && it.sha256 ? INC.list(INCIDENTS_FILE).filter((i) => i.id !== id && i.status === 'open' && i.source === 'file-scan' && i.sha256 === it.sha256 && i.rule === it.rule).map((i) => i.id) : [];
  if (action === 'ignored' && !why) return { ok: false, msg: 'Say why you are ignoring it, so the history makes sense later.' };
  if (action === 'false-positive') {
    if (!it.sha256 || !it.rule) return { ok: false, msg: "This one isn't tied to a file's contents, so it can't be marked as a false positive. Mark it reviewed instead." };
    config.scanExclusions = [...(config.scanExclusions || []).filter((x) => !(x.sha256 === it.sha256 && x.rule === it.rule)), { sha256: it.sha256, rule: it.rule, at: Date.now(), reason: why || null, path: it.path }].slice(-2000);
    saveConfig(); SCANJ.cache = null; try { fs.unlinkSync(SCAN_CACHE_FILE); } catch {}
    INC.setStatusAll(INCIDENTS_FILE, [id, ...copies], 'false-positive', why || 'marked by you');
    addIncident({ category: 'exclusion', severity: 'info', rule: it.rule, sha256: it.sha256, path: it.path, title: `You marked ${it.rule} as a false positive for this file`, source: 'you' });
  } else INC.setStatusAll(INCIDENTS_FILE, [id, ...copies], action, why || null);
  INC_KEYS = null;
  return { ok: true, msg: { reviewed: 'Marked as reviewed.', 'false-positive': "Marked as a false positive. This rule won't flag this exact file again.", ignored: 'Ignored.', resolved: 'Marked as resolved.' }[action] + (copies.length ? ` So ${copies.length === 1 ? 'is 1 identical copy' : `are ${copies.length} identical copies`}.` : '') };
}

// where a quarantined file may come from or go back to: inside home or the temp folders, never Brynfort's own
function fileRootProblem(p) {
  const real = (x) => { try { return fs.realpathSync(x); } catch { return null; } };
  // a folder that is gone (Restore makes it again): the part of the path that is still there decides
  const near = (d) => real(d) || (path.dirname(d) === d ? d : path.join(near(path.dirname(d)), path.basename(d))), dir = near(path.dirname(p));
  // a shared /tmp is left out: another user could swap a folder there for a link between the check and the move
  const mine = (d) => { try { const st = fs.statSync(d); return st.uid === process.getuid() && !(st.mode & 0o022); } catch { return false; } };
  const roots = [SEC_HOME, ...(_scanHooks.tempRoots || [os.tmpdir()]).filter(mine)].map(real).filter(Boolean);
  if ([STATE_DIR, __dirname].map(real).some((r) => r && (dir === r || dir.startsWith(r + '/')))) return "That is part of Brynfort itself; reinstall Brynfort instead.";
  if (!roots.some((r) => dir === r || dir.startsWith(r + '/'))) return 'Brynfort only quarantines files in your home folder (or temporary folders). Move it to the Trash yourself, or ask an admin.';
  return null;
}

function scanRoots(kind, p) {
  const H = SEC_HOME, mac = _scanHooks.platform !== 'linux', ex = (xs) => xs.filter((x) => { try { return fs.statSync(x).isDirectory(); } catch { return false; } });
  const sys = (xs) => (_scanHooks.extraRoots ? _scanHooks.extraRoots(kind) : xs);
  if (kind === 'file' || kind === 'folder') return [p];
  if (kind === 'downloads') return ex([path.join(H, 'Downloads')]);
  if (kind === 'apps') return ex(mac ? [...sys(['/Applications']), path.join(H, 'Applications')] : [...sys(['/opt']), path.join(H, 'Applications'), path.join(H, '.local/bin')]);
  if (kind === 'quick') return ex([path.join(H, 'Downloads'), path.join(H, 'Desktop'), ...(mac ? [path.join(H, 'Library/LaunchAgents'), ...sys(['/Library/LaunchAgents', '/Library/LaunchDaemons', '/Users/Shared', '/tmp'])] : [path.join(H, '.config/autostart'), path.join(H, '.local/bin'), ...sys(['/tmp', '/var/tmp', '/dev/shm'])])]);
  return ex([H, ...sys(mac ? ['/Applications', '/Library/LaunchAgents', '/Library/LaunchDaemons', '/Users/Shared', '/usr/local', '/opt'] : ['/opt', '/usr/local', '/tmp', '/var/tmp', '/dev/shm'])]);
}
// folders never walked: Brynfort itself, online-only cloud folders (reading them downloads everything), other apps'
// sandboxes (macOS asks about each), and without Full Disk Access the folders macOS would ask about
// dependency and build folders: downloaded from package registries or made by your own builds, and very large.
// Quick, Downloads, Applications and full scans skip them (and say so); scanning a project folder checks them.
const DEP_DIRS = new Set(['node_modules', '.m2', '.gradle', 'Pods', '.venv', 'venv', '__pycache__', '.tox', 'site-packages', 'vendor', 'target', 'build', 'dist', '.next', '.nuxt', '.turbo', '.cache', 'DerivedData', '.cargo', '.rustup', '.npm', '.pnpm-store', '.yarn', 'bower_components', '.terraform']);
// What you chose not to scan (config.scanSkip: folders or files) and whose apps you trust (config.scanTrustDevs:
// Apple team ids). Both apply to the scans Brynfort picks the places for; a file or folder you point a scan at is
// always read whole. A trusted developer's app counts only while its signature is intact, so a changed copy is
// still checked, and an app named like another company's is still flagged.
const TEAM_ID = /^[A-Z0-9]{10}$/;
const scanSkip = () => (Array.isArray(config.scanSkip) ? config.scanSkip.filter((p) => typeof p === 'string') : []);
const trustedDevs = () => (Array.isArray(config.scanTrustDevs) ? config.scanTrustDevs.filter((d) => d && TEAM_ID.test(d.team)) : []);
const devTrusted = (team) => !!team && trustedDevs().some((d) => d.team === team);
function scanSkipProblem(p) {
  if (typeof p !== 'string' || !p.trim()) return 'Give the full path of a folder or file.';
  const abs = p.trim().replace(/^~(?=\/|$)/, SEC_HOME).replace(/\/+$/, '');
  if (!path.isAbsolute(abs) || path.normalize(abs) !== abs || abs.split('/').includes('..')) return 'Give the full path, like ~/Projects/big-data or /opt/tools.';
  if (abs === '' || abs === SEC_HOME || abs === path.dirname(SEC_HOME) || ['/Applications', '/Library', '/usr', '/opt', '/tmp', '/private', '/Users', '/home'].includes(abs))
    return `Skipping ${abs || '/'} would leave most of what the scans are for unchecked. Pick a folder inside it.`;
  if (!fs.existsSync(abs)) return `Nothing at ${abs}.`;
  return null;
}
function setScanSkip(p, remove) {
  const list = scanSkip();
  if (remove) {
    const abs = String(p || '').replace(/^~(?=\/|$)/, SEC_HOME);
    if (!list.includes(abs)) return { ok: false, msg: 'That path is not skipped.' };
    config.scanSkip = list.filter((x) => x !== abs); saveConfig();
    return { ok: true, msg: `Scans check ${secShort(abs)} again.` };
  }
  const bad = scanSkipProblem(p); if (bad) return { ok: false, msg: bad };
  const abs = p.trim().replace(/^~(?=\/|$)/, SEC_HOME).replace(/\/+$/, '');
  if (list.includes(abs)) return { ok: true, msg: 'Already skipped.' };
  if (list.length >= 200) return { ok: false, msg: 'That is 200 skipped paths already. Remove some first.' };
  config.scanSkip = [...list, abs]; saveConfig();
  return { ok: true, msg: `Quick, Downloads, Applications and full scans skip ${secShort(abs)} from now on. Scanning it on purpose still checks it.` };
}
// trust a developer from an incident whose app was signed and intact (never from a typed id), or stop trusting one
function setTrustDev(incidentId, removeTeam) {
  if (removeTeam) {
    if (!devTrusted(removeTeam)) return { ok: false, msg: 'That developer is not trusted.' };
    config.scanTrustDevs = trustedDevs().filter((d) => d.team !== removeTeam); saveConfig();
    SCANJ.cache = null; try { fs.unlinkSync(SCAN_CACHE_FILE); } catch {}
    return { ok: true, msg: 'Their apps are checked like any other again, from the next scan.' };
  }
  const it = INC.list(INCIDENTS_FILE).find((i) => i.id === incidentId);
  if (!it || !it.team) return { ok: false, msg: "That finding isn't about an app with an intact signature, so there's no developer to trust." };
  if (it.rule === 'Impersonates_Known_App') return { ok: false, msg: "This app is named like another company's app. Brynfort won't let a developer's signature excuse that." };
  const name = String(it.signer || it.team).replace(/\s*\([A-Z0-9]{10}\)$/, '').slice(0, 120);
  if (!devTrusted(it.team)) config.scanTrustDevs = [...trustedDevs(), { team: it.team, name, at: Date.now() }].slice(-200);
  saveConfig(); SCANJ.cache = null; try { fs.unlinkSync(SCAN_CACHE_FILE); } catch {}
  const why = `you trust apps signed by ${name} (${it.team})`;
  for (const i of INC.list(INCIDENTS_FILE)) if (i.team === it.team && i.status === 'open' && i.rule !== 'Impersonates_Known_App') INC.setStatus(INCIDENTS_FILE, i.id, 'false-positive', why);
  addIncident({ category: 'exclusion', severity: 'info', team: it.team, signer: it.signer, title: `You trust apps signed by ${name}`, source: 'you' });
  INC_KEYS = null;
  return { ok: true, msg: `Apps signed by ${name} aren't flagged while their signature is intact. A changed copy, or one named like another company's app, still is.` };
}
// folder → why it is left out (leftOutText says it on the page)
function skipDirs(smart) {
  const H = SEC_HOME, out = new Map([[STATE_DIR, 'own'], [__dirname, 'own'], ['/System', 'system'], ['/proc', 'system'], ['/sys', 'system'], ['/dev', 'system'], [path.join(H, 'Library/Mobile Documents'), 'cloud'], [path.join(H, 'Library/CloudStorage'), 'cloud'],
    [path.join(H, 'Library/Containers'), 'apps'], [path.join(H, 'Library/Group Containers'), 'apps'], [path.join(H, '.Trash'), 'trash']]);
  if (smart) out.set(path.join(H, 'Library/Caches'), 'caches');
  if (_scanHooks.platform !== 'linux' && SEC_HOME === HOME && _diskHooks.mustAsk()) for (const f of TCC_FOLDERS) out.set(path.join(H, f), 'private');
  return out;
}
// what a scan really left out, from what the walk met: never a list of what it might have left out
function leftOutText(j) {
  const L = j.leftOut; if (!L) return []; // saved by an older version, which guessed
  const n = (k) => L[k]?.n || 0, some = (k) => `${L[k].eg.join(', ')}${n(k) > L[k].eg.length ? ` and ${n(k) - L[k].eg.length} more` : ''}`, count = (k, one, many) => (n(k) ? `${n(k)} ${n(k) === 1 ? one : many}` : null);
  return [n('private') ? `${some('private')} (macOS protects ${n('private') === 1 ? 'it' : 'these'}: Brynfort needs Full Disk Access)` : null, n('own') ? `Brynfort's own folder${n('own') === 1 ? '' : 's'} (${some('own')})` : null,
    n('cloud') ? 'iCloud Drive and other cloud folders' : null, n('apps') ? "apps' own data (Library/Containers)" : null, n('trash') ? 'the Trash' : null, n('caches') ? 'Library/Caches' : null, n('system') ? some('system') : null,
    count('git', "project's .git folder", "projects' .git folders"), count('photos', 'photo library', 'photo libraries'), count('disk', 'folder on another disk', 'folders on other disks'), count('deep', 'folder more than two deep on the Desktop', 'folders more than two deep on the Desktop'), count('link', 'link (not followed)', 'links (not followed)'), count('special', "socket, pipe or device (not a file)", 'sockets, pipes or devices (not files)')];
}
const leaveOut = (job, why, p) => { const x = job.leftOut[why] = job.leftOut[why] || { n: 0, eg: [] }; x.n++; if (x.eg.length < 6) x.eg.push(secShort(p)); };
// what you chose to skip, for the scans Brynfort picks the places for
const userSkip = (job) => (job.smart ? new Set(scanSkip()) : new Set());
async function* walk(roots, job) {
  const skip = skipDirs(job.smart), mine = userSkip(job);
  for (const root of roots) {
    if (mine.has(root)) { job.userSkipped++; continue; }
    let st; try { st = fs.lstatSync(root); } catch (e) { job.errors.push({ path: root, error: e.code || e.message }); continue; }
    if (st.isFile()) { yield root; continue; }
    if (!st.isDirectory()) { leaveOut(job, st.isSymbolicLink() ? 'link' : 'special', root); continue; }
    const stack = [[root, 0]];
    while (stack.length) {
      if (job.cancelled) return;
      const [dir, depth] = stack.pop(); let ents;
      try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { job.errors.push({ path: dir, error: e.code === 'EPERM' || e.code === 'EACCES' ? 'no permission to look inside' : e.code }); continue; }
      for (const e of ents) {
        const p = path.join(dir, e.name);
        if (e.isSymbolicLink()) { leaveOut(job, 'link', p); continue; }
        if (mine.has(p)) { job.userSkipped++; continue; }
        if (e.isDirectory()) {
          const why = skip.get(p) || (e.name === '.git' ? 'git' : /\.photoslibrary$/.test(e.name) ? 'photos' : null);
          if (why) { job.skippedDirs++; leaveOut(job, why, p); continue; }
          if (job.smart && DEP_DIRS.has(e.name)) { job.depDirs++; continue; }
          if (depth >= (job.depthOf(root) ?? Infinity)) { leaveOut(job, 'deep', p); continue; }
          try { if (fs.lstatSync(p).dev !== st.dev) { leaveOut(job, 'disk', p); continue; } } catch { continue; } // another disk
          stack.push([p, depth + 1]);
        } else if (e.isFile()) yield p; else leaveOut(job, 'special', p);
      }
    }
  }
}

// Files unchanged since an earlier scan with the same rules aren't read again. Clean and skipped files are kept as a
// 12-character fingerprint of path + inode + size + modification time + change time (a program can set the first time
// back after changing a file, but not the second); only files with findings keep their details.
const fp = (file, st) => crypto.createHash('sha1').update(`${file}\0${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`).digest('base64').slice(0, 12);
function scanCache() {
  if (SCANJ.cache) return SCANJ.cache;
  let c = null; try { c = JSON.parse(fs.readFileSync(SCAN_CACHE_FILE, 'utf8')); } catch {}
  const version = ENGINE.bundled().version, ok = c && c.version === version;
  SCANJ.cache = { version, clean: new Set(ok ? c.clean : []), skipped: new Set(ok ? c.skipped : []), partly: new Map(ok ? Object.entries(c.partly || {}) : []), flagged: new Map(ok ? Object.entries(c.flagged || {}) : []) };
  return SCANJ.cache;
}
function saveScanCache() {
  const c = SCANJ.cache; if (!c) return;
  const last = (set, n) => [...set].slice(-n); // insertion order: the newest last
  if (c.partly.size > 50000) for (const k of [...c.partly.keys()].slice(0, -50000)) { c.partly.delete(k); c.clean.delete(k); } // read again, rather than remembered as fully checked
  try { const tmp = SCAN_CACHE_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ version: c.version, clean: last(c.clean, 300000), skipped: last(c.skipped, 300000), partly: Object.fromEntries([...c.partly].slice(-50000)), flagged: Object.fromEntries([...c.flagged].slice(-5000)) }), { mode: 0o600 }); fs.renameSync(tmp, SCAN_CACHE_FILE); } catch {}
}

// one file through the worker, with a watchdog: a file that takes too long gets the worker stopped and replaced
function workerScan(file, smart) {
  return new Promise((resolve) => {
    if (!SCANJ.worker) {
      SCANJ.worker = new Worker(path.join(__dirname, 'lib/scan/worker.js'), { workerData: { exclusions: config.scanExclusions || [] }, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 } }); // collects early, so a scan stays small
      SCANJ.worker.unref();
    }
    const w = SCANJ.worker, id = crypto.randomBytes(6).toString('hex');
    const done = (r) => { clearTimeout(t); w.off('message', onMsg); w.off('error', onErr); w.off('exit', onExit); resolve(r); };
    const kill = (why) => { if (SCANJ.worker === w) SCANJ.worker = null; w.terminate().catch(() => {}); done({ path: file, error: why }); };
    const t = setTimeout(() => kill(`took too long (over ${Math.round(_scanHooks.timeoutMs / 1000) || 1} s), so it was skipped`), _scanHooks.timeoutMs);
    const onMsg = (m) => { if (m.id === id) done(m.result); };
    const onErr = (e) => kill(`the scanner stopped on this file (${e.message})`);
    const onExit = () => kill('the scanner stopped on this file');
    w.on('message', onMsg); w.on('error', onErr); w.on('exit', onExit);
    w.postMessage({ id, file, smart });
  });
}

const parseQuarantineAttr = (s) => { if (!s) return null; const [, hex, agent] = s.split(';'); const t = parseInt(hex, 16); return { agent: agent || null, at: Number.isFinite(t) ? t * 1000 : null }; };
// macOS: what the code signature and the download mark say. A file inside an app is judged as part of the outermost
// app: macOS checks the app's signature (which seals everything in it), not each helper, and a downloaded app's mark
// is copied onto every file in it. So an app is checked once per scan, and its findings are about the app.
async function signatureOf(target) {
  const q = parseQuarantineAttr(await _scanHooks.xattr(target).catch(() => null));
  const sig = SEC.parseCodesign(await _scanHooks.codesign(target).catch(() => ''));
  const v = sig && sig.signed ? await _scanHooks.verify(target).catch(() => ({ ok: true })) : null;
  const broken = !!(v && !v.ok && /modified|invalid|sealed resource|does not satisfy|not valid/i.test(v.err || ''));
  const label = sig ? (sig.signed ? `${sig.name || 'signed'}${sig.team ? ` (${sig.team})` : ''}` : sig.adhoc ? 'ad hoc (no developer)' : 'not signed') : 'unknown';
  const dl = q ? `downloaded${q.agent ? ` by ${q.agent}` : ''}${q.at ? ` on ${new Date(q.at).toISOString().slice(0, 10)}` : ''}` : null;
  return { q, sig, v, broken, label, dl, trusted: !!(sig && sig.signed && v && v.ok) };
}
// An app with no program of its own: a settings file and a link to a program installed elsewhere (Claude Code's link
// helper is one). codesign reads the linked program's signature and finds it doesn't cover this app's settings, which
// looks like tampering and never is. Returns the program it links to, or null when it is anything more than that. A
// settings file that sets environment variables is more than that: they can make a trusted program run other code.
function wrapperTarget(app) {
  try {
    const C = path.join(app, 'Contents'), names = (d) => fs.readdirSync(d).filter((n) => n !== '.DS_Store');
    if (names(app).join() !== 'Contents' || names(C).some((n) => !['Info.plist', 'MacOS', 'PkgInfo'].includes(n))) return null;
    const bins = names(path.join(C, 'MacOS')), plist = path.join(C, 'Info.plist'), st = fs.lstatSync(plist);
    if (bins.length !== 1 || !st.isFile() || st.size > 64 << 10) return null;
    const text = fs.readFileSync(plist, 'latin1');
    if (!text.includes('CFBundleExecutable') || /LSEnvironment|&#|<!ENTITY/i.test(text)) return null; // the last two can spell a name so it isn't seen
    const link = path.join(C, 'MacOS', bins[0]); if (!fs.lstatSync(link).isSymbolicLink()) return null;
    const real = fs.realpathSync(link);
    if (!fs.statSync(real).isFile() || real.startsWith(fs.realpathSync(app) + path.sep)) return null;
    return /^(.*?\.app)(?=\/)/.exec(real)?.[1] || real; // a program inside an app is judged as that app
  } catch { return null; }
}
// an app's signature; for a wrapper, the program it links to decides whether anything was changed
async function appSignature(app) {
  const s = await signatureOf(app); if (!s.broken) return s;
  const target = wrapperTarget(app); if (!target) return s;
  const t = await signatureOf(target), name = path.basename(target);
  if (t.trusted && t.sig.team && t.sig.team === s.sig.team) return { ...s, broken: false, label: `a wrapper that opens ${name}, signed by ${t.label}` };
  return { ...s, wraps: `it only opens ${target}, and that program's signature could not be confirmed either` };
}
function signatureFindings(target, s, isApp) {
  const out = [];
  if (s.dl && s.sig && !s.sig.signed) out.push({ provider: 'signature', rule: 'Unsigned_Downloaded_Program', severity: 'medium', confidence: 'medium', title: `${isApp ? 'An app' : 'A program'} from the internet that isn't signed by any developer`, path: target,
    evidence: [s.dl, s.sig.adhoc ? 'signed only "ad hoc": no developer identity' : 'not signed at all', 'macOS blocks these the first time unless you are talked into opening them anyway'] });
  if (s.broken) out.push({ provider: 'signature', rule: 'Signature_Broken', severity: 'medium', confidence: 'medium', title: 'Changed after it was signed', path: target,
    evidence: [`signed by ${s.label}`, `codesign: ${(s.v.err || '').split('\n').find((l) => l.trim()) || 'verification failed'}`.slice(0, 250)].concat(s.wraps ? [s.wraps.slice(0, 300)] : []),
    falsePositives: 'some apps rewrite their own settings after they are set up; reinstalling it from its maker fixes the signature either way' });
  const known = isApp && KNOWN_APPS[path.basename(target, '.app').toLowerCase()];
  if (known && (!s.sig || !s.sig.signed || s.sig.team !== known[0])) out.push({ provider: 'signature', rule: 'Impersonates_Known_App', severity: 'high', confidence: s.sig ? 'high' : 'medium', title: `Named like ${known[1]}'s app, but not signed by ${known[1]}`, path: target,
    evidence: [`the real ${path.basename(target)} is signed by team ${known[0]} (${known[1]})`, `this one: ${s.label}`].concat(s.dl ? [s.dl] : []) });
  return out;
}
async function osChecks(file, r, job) {
  if (_scanHooks.platform === 'linux' || r.skipped || r.error) return [];
  const app = /^(.*?\.app)(?=\/)/.exec(file)?.[1];
  if (app) {
    let b = job.bundles.get(app), first = false;
    if (!b) { first = true; b = await appSignature(app); job.bundles.set(app, b); }
    r.signature = b.label; if (b.trusted) r.team = b.sig.team || undefined;
    if (b.trusted && devTrusted(b.sig.team)) { r.findings = []; r.trustedDev = true; return first ? signatureFindings(app, b, true).filter((f) => f.rule === 'Impersonates_Known_App') : []; }
    if (b.trusted) r.findings = (r.findings || []).filter((f) => f.confidence !== 'low').map((f) => ({ ...f, evidence: [...f.evidence, `part of ${path.basename(app)}, which is signed by ${b.label} and unchanged since`] }));
    return first ? signatureFindings(app, b, true) : [];
  }
  if (r.type === 'macho' || r.type === 'macho-fat') {
    const s = await signatureOf(file); r.signature = s.label; if (s.trusted) r.team = s.sig.team || undefined;
    if (s.trusted && devTrusted(s.sig.team)) { r.findings = []; r.trustedDev = true; return []; }
    return signatureFindings(file, s, false);
  }
  if (r.type === 'xar' && /\.m?pkg$/i.test(file)) {
    const q = parseQuarantineAttr(await _scanHooks.xattr(file).catch(() => null));
    const t = await _scanHooks.pkgSig(file).catch(() => '');
    r.signature = /Status: signed by a developer certificate issued by Apple|Status: signed Apple Software|Status: signed by a certificate trusted/.test(t) ? 'signed' : /Status: no signature/.test(t) ? 'not signed' : 'unknown';
    if (q && r.signature === 'not signed') return [{ provider: 'signature', rule: 'Unsigned_Downloaded_Installer', severity: 'medium', confidence: 'medium', title: "An installer from the internet that isn't signed by any developer", path: file,
      evidence: [`downloaded${q.agent ? ` by ${q.agent}` : ''}`, 'pkgutil: no signature', 'installers run their scripts as administrator'] }];
  }
  return [];
}

const jobView = (j) => j && ({ id: j.id, kind: j.kind, roots: j.roots.map((r) => (r.startsWith(SEC_HOME + '/') ? '~' + r.slice(SEC_HOME.length) : r)), status: j.status, startedAt: j.startedAt, endedAt: j.endedAt,
  // files = scanned + skipped + failed. cached and partly are parts of scanned (null: saved by an older version, which counted differently)
  files: j.files, scanned: j.scanned, skipped: j.skipped, failed: j.failed ?? null, cached: j.leftOut ? j.cached : null, partly: j.partly ?? null, partlyList: (j.partlyList || []).map((x) => ({ ...x, path: secShort(x.path) })), skippedDirs: j.skippedDirs, current: j.status === 'running' ? j.current : null,
  found: j.found, foundMore: j.foundMore || 0, errors: j.errors.slice(0, 50), errorCount: j.errors.length, rules: j.rules, depDirs: j.depDirs,
  notChecked: [...leftOutText(j), j.depDirs ? `${j.depDirs} dependency or build folder${j.depDirs === 1 ? '' : 's'} (node_modules, .m2, build…): scan a project folder to check those` : null, j.userSkipped ? `${j.userSkipped} path${j.userSkipped === 1 ? '' : 's'} you chose to skip` : null].filter(Boolean).join('; ') || null });
const fileScanView = () => ({ job: jobView(SCANJ.job || SCANJ.last), exclusions: { skip: scanSkip().map(secShort), devs: trustedDevs().map(({ team, name }) => ({ team, name })), files: (config.scanExclusions || []).length }, engine: { version: ENGINE.bundled().version, rules: ENGINE.bundled().rules.count, hashes: ENGINE.bundled().hashes.size } });

async function startFileScan(kind, p) {
  if (!SCAN_KINDS.includes(kind)) return { ok: false, msg: `Unknown scan "${kind}". Use one of: ${SCAN_KINDS.join(', ')}.` };
  if (SCANJ.job) return { ok: false, msg: 'A scan is already running. Wait for it or cancel it.' };
  if (kind === 'file' || kind === 'folder') {
    p = typeof p === 'string' ? p.trim().replace(/^~(?=\/|$)/, SEC_HOME) : '';
    if (!p || !path.isAbsolute(p)) return { ok: false, msg: 'Give the full path of what to scan.' };
    let st; try { st = fs.statSync(p); } catch { return { ok: false, msg: `Nothing at ${p}.` }; }
    if (kind === 'file' && !st.isFile()) return { ok: false, msg: `${p} is not a file. Scan it as a folder.` };
    if (kind === 'folder' && !st.isDirectory()) return { ok: false, msg: `${p} is not a folder.` };
    p = path.resolve(p);
  }
  // a root that is a link (/tmp on macOS, a link you picked) is scanned where it points; inside, links are never followed
  const roots = scanRoots(kind, p).map((r) => { try { return fs.lstatSync(r).isSymbolicLink() ? fs.realpathSync(r) : r; } catch { return r; } });
  if (!roots.length) return { ok: false, msg: 'Nothing to scan there.' };
  const job = { id: crypto.randomBytes(4).toString('hex'), kind, roots, smart: !['file', 'folder'].includes(kind), status: 'running', startedAt: Date.now(), files: 0, scanned: 0, skipped: 0, failed: 0, cached: 0, partly: { closed: 0, inside: 0, big: 0 }, partlyList: [], skippedDirs: 0, leftOut: {},
    found: [], errors: [], current: null, cancelled: false, bundles: new Map(), depDirs: 0, sinceWorker: 0, foundMore: 0, userSkipped: 0,
    depthOf: (r) => (kind === 'quick' && r === path.join(SEC_HOME, 'Desktop') ? 2 : undefined), rules: ENGINE.bundled().version };
  SCANJ.job = job;
  job.promise = runFileScan(job).catch((e) => { job.errors.push({ path: '', error: e.message }); job.status = 'error'; })
    .finally(() => { job.endedAt = Date.now(); if (job.status === 'running') job.status = job.cancelled ? 'cancelled' : 'done'; SCANJ.last = job; SCANJ.job = null; saveLastScan(job); closeGone(); saveScanCache(); SCANJ.cache = null; job.bundles = null; // the cache lives on disk between scans, not in memory
      if (SCANJ.worker) { SCANJ.worker.terminate().catch(() => {}); SCANJ.worker = null; } });
  return { ok: true, msg: `Scanning ${jobView(job).roots.join(', ')}…`, job: job.id };
}
const waitFileScan = async () => { const j = SCANJ.job; if (j) await j.promise; return jobView(SCANJ.last); };
function cancelFileScan() { if (!SCANJ.job) return { ok: false, msg: 'No scan is running.' }; SCANJ.job.cancelled = true; return { ok: true, msg: 'Stopping the scan…' }; }

// the page polls this list: past MAX_FOUND, findings are counted (they're all in the incident log) but not listed
const MAX_FOUND = 1000;
const pushFound = (job, f) => { if (job.found.length < MAX_FOUND) job.found.push(f); else job.foundMore++; };
// "Not a problem" is about one exact file and one rule. The worker knows it too, but only by what it is reading: inside
// an archive that is the member, and signatures are checked here.
const notAProblem = (sha, rule) => !!sha && (config.scanExclusions || []).some((x) => x.sha256 === sha && x.rule === rule);
async function runFileScan(job) {
  const cache = scanCache();
  for await (const file of walk(job.roots, job)) {
    if (job.cancelled) break;
    job.files++; job.current = file.startsWith(SEC_HOME + '/') ? '~' + file.slice(SEC_HOME.length) : file;
    if (job.smart && BORING.test(file)) { job.skipped++; continue; }
    let st; try { st = fs.lstatSync(file); } catch { job.files--; continue; } // gone since the folder was listed
    const key = fp(file, st), again = job.kind === 'file'; // the one file you picked is always read
    let r;
    if (!again && cache.clean.has(key)) { r = { path: file, findings: [], partly: cache.partly.get(key) }; job.cached++; }
    else if (job.smart && cache.skipped.has(key)) r = { path: file, skipped: 'unchanged' }; // a scan you aim at a file reads it whatever it is
    else if (!again && cache.flagged.has(key)) { r = { path: file, ...cache.flagged.get(key) }; job.cached++; }
    else {
      if (++job.sinceWorker >= 3000 && SCANJ.worker) { job.sinceWorker = 0; await SCANJ.worker.terminate().catch(() => {}); SCANJ.worker = null; } // hand its memory back
      r = await workerScan(file, job.smart);
      if (job.cancelled) { job.files--; break; } // stopped before its result counted
      if (!r.error) { const extra = await osChecks(file, r, job); r.findings = [...(r.findings || []), ...extra].filter((f) => f.path && f.path !== file || !notAProblem(r.sha256, f.rule)); if (again) { cache.clean.delete(key); cache.flagged.delete(key); cache.partly.delete(key); } if (!r.changed) { if (r.skipped) cache.skipped.add(key); else if (!r.findings.length) { cache.clean.add(key); if (r.partly) cache.partly.set(key, r.partly); } else cache.flagged.set(key, { sha256: r.sha256, findings: r.findings, signature: r.signature, team: r.team, partly: r.partly }); } }
    }
    if (r.error) {
      job.failed++; job.errors.push({ path: file, error: r.error });
      if (/too long|stopped/.test(r.error)) { // something made the scanner give up on it: that is worth knowing, not just an error line
        const inc = addIncident({ category: 'malware', source: 'file-scan', severity: 'low', confidence: 'low', rule: 'Could_Not_Scan', title: "Brynfort couldn't finish checking this file", path: file, evidence: [r.error], key: `timeout|${file}` });
        pushFound(job, { incident: inc?.id || null, path: file, rule: 'Could_Not_Scan', title: "Brynfort couldn't finish checking this file", severity: 'low', confidence: 'low', evidence: [r.error] });
      }
      continue;
    }
    if (r.skipped) { job.skipped++; continue; }
    job.scanned++;
    if (r.partly) { job.partly[r.partly]++; if (job.partlyList.length < 200) job.partlyList.push({ path: file, why: r.partly }); }
    for (const f of r.findings || []) {
      const where = f.path || file, cantMove = (where === file && quarantineProblem(file, st)) || undefined;
      const inc = addIncident({ category: f.provider === 'signature' ? 'application' : 'malware', source: 'file-scan', severity: f.severity, confidence: f.confidence, rule: f.rule, title: f.title,
        path: where, sha256: where === file ? r.sha256 : undefined, evidence: [...(f.member ? [`inside the archive: ${f.member}`] : []), ...f.evidence], signer: r.signature, team: r.team,
        recommended: r.changed ? 'Scan again: the file changed while it was read.' : keyFileProblem(where) ? 'It sits where your keys or passwords are kept, so Brynfort will not move it. Check it yourself.' : cantMove ? 'Brynfort can\'t move this one. Delete it yourself unless you know exactly what it is.' : 'Quarantine it unless you know exactly what it is.', key: where === file ? `${r.sha256}|${f.rule}|${where}` : `whole|${f.rule}|${where}` });
      pushFound(job, { incident: inc?.id || null, path: where, rule: f.rule, title: f.title, severity: f.severity, confidence: f.confidence, evidence: f.evidence, member: f.member,
        sha256: where === file ? r.sha256 : undefined, signature: r.signature, team: f.rule === 'Impersonates_Known_App' ? undefined : r.team, changed: !!r.changed, falsePositives: f.falsePositives, cantMove }); // a finding about a whole app has no file hash
    }
  }
}

// Keychains, SSH keys and cloud logins are never moved, whatever a scan says: losing one locks you out of your accounts.
// Checked here and not in fileRootProblem, so one an older version quarantined can still be restored.
const keyFileProblem = (p) => (DM.holdsKeys(p, SEC_HOME)
  ? `${secShort(p)} is where your keys or passwords are kept, so Brynfort won't move it: you could be locked out of your accounts. If you're sure it doesn't belong there, move it yourself.` : null);
// why Quarantine would refuse this file, or null; the page then says so instead of showing the button
const quarantineProblem = (file, st) => keyFileProblem(file) || fileRootProblem(file)
  || (st.uid !== process.getuid() ? 'That file belongs to another user, so Brynfort won\'t move it.' : null)
  || (st.nlink > 1 ? `${path.basename(file)} is hard-linked from somewhere else too, so moving it wouldn't remove it. Move it to the Trash yourself, or delete every copy.` : null);
// quarantine the file an incident points at, if it is still exactly what was scanned
// check: only say whether it could be moved, and move nothing
async function quarantineFile(incidentId, check) {
  const it = INC.list(INCIDENTS_FILE).find((i) => i.id === incidentId);
  if (!it || !it.path) return { ok: false, msg: 'That incident has no file to quarantine.' };
  if (it.status !== 'open' && it.status !== 'reviewed') return { ok: false, msg: `That incident is ${it.status} already.` };
  if (!it.sha256) return { ok: false, msg: `This finding is about ${it.path} as a whole (an app or installer). Move it to the Trash yourself if you don't want it.` };
  const file = it.path, bad = keyFileProblem(file) || fileRootProblem(file); if (bad) return { ok: false, msg: bad };
  let st; try { st = fs.lstatSync(file); } catch { if (!check) { INC.setStatus(INCIDENTS_FILE, it.id, 'resolved', 'the file is gone'); INC_KEYS = null; } return { ok: true, gone: true, msg: 'It is already gone.' }; }
  if (!st.isFile()) return { ok: false, msg: `${file} is not a regular file any more. Scan again.` };
  const no = quarantineProblem(file, st); if (no) return { ok: false, msg: no };
  let sha; try { sha = fileSha(file); } catch (e) { return { ok: false, msg: `Couldn't read it: ${e.code || e.message}` }; }
  if (sha !== it.sha256) return { ok: false, msg: `${path.basename(file)} changed since the scan. Scan again before quarantining it.` };
  if (check) return { ok: true, msg: 'It can be moved.' };
  const q = newQuarantine({ kind: 'file', from: file, name: 'item', label: path.basename(file), sha256: sha, mode: st.mode & 0o7777, size: st.size, incident: it.id, rule: it.rule });
  const m = moveIn(q, file, 'item', st, sha); if (!m.ok) return m;
  try { INC.setStatus(INCIDENTS_FILE, it.id, 'quarantined', m.changed ? 'moved to Brynfort\'s quarantine; it changed while it was being moved' : 'moved to Brynfort\'s quarantine'); } catch (e) { console.error('incident log:', e.message); } INC_KEYS = null;
  if (SCANJ.last) SCANJ.last.found = SCANJ.last.found.filter((f) => f.path !== file);
  if (m.changed) return { ok: true, changed: true, msg: q.rec.sha256 ? `${path.basename(file)} changed while it was being moved, so what is in quarantine isn't what was scanned. Nothing was deleted; Restore puts it back.` : `${path.basename(file)} was swapped for something else while it was being moved. Nothing was deleted: it is in ${secShort(q.dir)}.` };
  return { ok: true, msg: `Quarantined ${path.basename(file)}. It can't run from there; Restore puts it back.` };
}
async function restoreFile(rec, dir) {
  const src = path.join(dir, 'item');
  const link = !rec.sha256 && !!there(src)?.isSymbolicLink();
  if (!rec.sha256 && !(link && fs.readlinkSync(src) === rec.link)) return { ok: false, msg: `${rec.label} was swapped for something else before it was moved, so Brynfort won't put it back by itself. It is in ${secShort(dir)}.` };
  let sha = null; try { sha = link ? null : fileSha(src); } catch (e) { return { ok: false, msg: `Couldn't read the quarantined copy: ${e.code || e.message}. Try again.` }; }
  if (sha !== rec.sha256) return { ok: false, msg: `The quarantined copy of ${rec.label} changed since it was put there, so Brynfort won't put it back.` };
  if (there(rec.from) && !isBack(src, rec.from)) return { ok: false, msg: `Something is already at ${rec.from}; nothing was overwritten. Move it away, then restore.` };
  try { fs.mkdirSync(path.dirname(rec.from), { recursive: true }); _quarHooks.moving(rec.from); moveBack(src, rec.from); }
  catch (e) { return { ok: false, msg: e.code === 'EEXIST' ? `Something is already at ${rec.from}; nothing was overwritten. Move it away, then restore.` : `Couldn't put it back: ${e.message}` }; }
  if (!link) try { fs.chmodSync(rec.from, (rec.mode ?? 0o644) & 0o777); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
  if (rec.incident) { try { INC.setStatus(INCIDENTS_FILE, rec.incident, 'restored', 'restored by you'); } catch {} INC_KEYS = null; }
  addIncident({ category: 'quarantine', severity: 'info', source: 'you', title: `Restored ${rec.label} from quarantine`, path: rec.from, sha256: rec.sha256, rule: rec.rule });
  // a restored file has a new inode, so its fingerprint differs and it is read again next time
  return { ok: true, msg: `Restored ${rec.label}.` };
}
// a finding that is a whole app (a folder) or a file you'd rather have in the Trash than in quarantine
async function trashScanItem(incidentId) {
  const it = INC.list(INCIDENTS_FILE).find((i) => i.id === incidentId);
  if (!it || !it.path || it.status !== 'open') return { ok: false, msg: 'That incident is not open, or has nothing to move.' };
  let st; try { st = fs.lstatSync(it.path); } catch { INC.setStatus(INCIDENTS_FILE, it.id, 'resolved', 'it is gone'); INC_KEYS = null; return { ok: true, msg: 'It is already gone.' }; }
  if (st.isSymbolicLink()) return { ok: false, msg: 'That is a link now, not what was scanned. Scan again.' };
  if (st.isFile() && it.sha256) { let sha = null; try { sha = fileSha(it.path); } catch {} if (sha !== it.sha256) return { ok: false, msg: `${path.basename(it.path)} changed since the scan. Scan again first.` }; }
  const bad = keyFileProblem(it.path) || fileRootProblem(it.path); if (bad) return { ok: false, msg: bad.replace('quarantines', 'moves') };
  const r = await removeDiskItem(it.path, 'trash');
  if (r.ok) { INC.setStatus(INCIDENTS_FILE, it.id, 'resolved', 'moved to the Trash'); INC_KEYS = null; if (SCANJ.last) SCANJ.last.found = SCANJ.last.found.filter((f) => f.path !== it.path); }
  return r;
}
const forgetScanCache = () => { SCANJ.cache = null; try { fs.unlinkSync(SCAN_CACHE_FILE); } catch {} };

// ---------- Claude sessions ----------
function readChunk(file, start, len) {
  const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, start); fs.closeSync(fd);
  return buf.subarray(0, n).toString('utf8');
}
function promptText(o) {
  if (o.type !== 'user' || o.isMeta || o.isSidechain) return null;
  const c = o.message && o.message.content;
  const t = typeof c === 'string' ? c : Array.isArray(c) ? (c.find((x) => x.type === 'text') || {}).text : null;
  if (o.origin && o.origin.kind && o.origin.kind !== 'human') return null;
  if (!t || /^\s*</.test(t) || /^\[Request interrupted|^This session is being continued/.test(t)) return null;
  return t.replace(/\s+/g, ' ').trim().slice(0, 160);
}
// A typed prompt is a short "user" line; tool output also comes back as "user" lines, often megabytes long.
const mayBePrompt = (l) => l.length < 64 * 1024 && l.includes('"type":"user"') && !l.includes('"tool_result"');
// Walk the file backwards in 1 MB chunks (tool output makes tails huge) until a typed prompt shows up.
function lastPrompt(file, size, from = 0) {
  const fd = fs.openSync(file, 'r'); let pos = size, carry = Buffer.alloc(0), found = null;
  try {
    while (pos > from && !found && size - pos < 8 * MB) {
      const len = Math.min(MB, pos - from); pos -= len;
      const chunk = Buffer.alloc(len); fs.readSync(fd, chunk, 0, len, pos);
      let buf = Buffer.concat([chunk, carry]);
      const nl = pos > from ? buf.indexOf(10) : -1;
      carry = nl >= 0 ? buf.subarray(0, nl) : Buffer.alloc(0);
      const lines = buf.subarray(nl + 1).toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0 && !found; i--) {
        if (!mayBePrompt(lines[i])) continue;
        try { found = promptText(JSON.parse(lines[i])); } catch {}
      }
    }
  } finally { fs.closeSync(fd); }
  return found;
}
let sessCache = { t: 0, list: [] };
// What we learned from each session file, keyed by path. A file that hasn't changed is not read again, and a file
// that grew is only searched in its new part (falling back to the last prompt we already had).
const SESS_FILES = new Map();
function sessionInfo(f) {
  const old = SESS_FILES.get(f.full);
  if (old && old.size === f.size && old.mtime === f.mtime) return old;
  let cwd = old?.cwd || '', first = old?.first || null;
  if (!old) for (const l of readChunk(f.full, 0, 256 * 1024).split('\n')) { if (l.length > 64 * 1024) continue; try { const o = JSON.parse(l); if (!cwd && o.cwd) cwd = o.cwd; first ||= promptText(o); if (cwd && first) break; } catch {} }
  const grew = old && f.size > old.size;
  const last = lastPrompt(f.full, f.size, grew ? old.size : 0) || (grew ? old.last : null);
  const info = { size: f.size, mtime: f.mtime, cwd, first, last };
  SESS_FILES.set(f.full, info);
  return info;
}
function sessions(fresh = false) {
  if (!fresh && Date.now() - sessCache.t < 15000) return sessCache.list;
  const base = CLAUDE_PROJECTS; const files = [];
  for (const d of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    const dir = path.join(base, d);
    let ents; try { ents = fs.readdirSync(dir); } catch { continue; }
    for (const f of ents) if (f.endsWith('.jsonl')) { const full = path.join(dir, f); const st = fs.statSync(full); files.push({ full, id: f.slice(0, -6), mtime: st.mtimeMs, size: st.size }); }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const out = [];
  const keep = new Set(files.slice(0, 40).map((f) => f.full));
  for (const k of SESS_FILES.keys()) if (!keep.has(k)) SESS_FILES.delete(k);
  for (const f of files.slice(0, 40)) {
    const { cwd, first, last } = sessionInfo(f);
    if (!first && !last) continue;
    out.push({ id: f.id, mtime: f.mtime, size: f.size, cwd, first, last,
      cmd: resumeCmd(cwd || HOME, f.id) });
    if (out.length >= 20) break;
  }
  sessCache = { t: Date.now(), list: out };
  return out;
}

// ---------- databases ----------
// Postgres: the rules are in lib/databases/postgres.js. Asked at most every 15 s, by one psql at a time, however many pages are open.
let PSQL = { file: null, major: 0, m: 0 };
async function findPsql() {
  for (const file of PG.psqlPlaces(config.postgres || {}, process.env.PATH)) {
    if (PG.fileProblem(file)) continue;
    const m = fs.statSync(file).mtimeMs;
    if (PSQL.file !== file || PSQL.m !== m) PSQL = { file, m, major: PG.majorOf((await run(file, ['--version'], 5000)).out) };
    return PSQL;
  }
  return null;
}
// It gets an environment of its own and a hard stop. Never the error's own text: that holds the command line.
const runPsql = (file, args, env, timeout = 5000) => new Promise((res) => execFile(file, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 512 << 10, env },
  (e, out, err) => res({ ok: !e, late: !!e && (e.killed || e.signal === 'SIGKILL' || /timeout expired/.test(err)), out: String(out || ''), err: String(err || '') })));
const _dbHooks = { list: async () => (LAST_PS.length ? LAST_PS : psList()), ports: () => ports(), holders: (port) => (portCache.held || {})[port] || [], psql: findPsql, redisCli: findRedisCli, redisPort: 6379, others: otherDatabases, redis: () => redisView(), conns: () => openConns(), logPlaces: (kind) => (MYDB.KINDS[kind] ? MYDB.logPlaces(kind) : LOGS.places(kind, os.homedir())), mydbHere: (kind) => MYDB.installed(kind), mydbAgents: () => loginFiles(),
  sockets: (port) => ['/tmp', '/var/run/postgresql'].some((d) => fs.existsSync(`${d}/.s.PGSQL.${port}`)) };
async function postgresView(light = false) {
  const pg = config.postgres; if (!pg) return { state: 'hidden' };
  const port = +pg.port || 5432, user = pg.user || process.env.PGUSER || ME, db = pg.db || 'postgres';
  for (const [field, v] of [['user', user], ['database', db]]) { const why = PG.nameProblem(v); if (why) return PG.state('bad-name', { field, why }); }
  const list = await _dbHooks.list(), map = await _dbHooks.ports(), held = PG.holderOf(_dbHooks.holders(port));
  const p = held && list.find((x) => x.pid === held.pid); let kind = p ? PG.holderKind(p) : null;
  if (!p) {
    if (!held && !_dbHooks.sockets(port)) {
      const mine = list.find((x) => x.mine && PG.isServer(x.command) && map[x.pid]?.length);
      return mine ? PG.state('other-port', { port, other: map[mine.pid][0] }) : PG.state('not-running');
    }
    if (!(pg.user || pg.db || pg.password)) return PG.state('other-account', { port });
    kind = 'unseen'; // someone filled in this server's login: it is asked, and gets only a safe login
  }
  if (kind === 'other') return PG.state('not-postgres', { port, name: plain(p.name) });
  const psql = await _dbHooks.psql(); if (!psql) return PG.state('no-psql');
  if (pg.password && !PG.login(kind, psql.major).password) return PG.state('old-psql');
  const sizes = !light && Date.now() - DBS.sizesAt >= PG.SIZES_EVERY;
  const ask = (options) => runPsql(psql.file, PG.args({ port, user, db, sizes }), PG.env({ host: held?.host || '127.0.0.1', kind, major: psql.major, password: pg.password, options }));
  let r = await ask(true), f = r.ok ? null : PG.failure(r.err);
  if (f?.state === 'no-options') { r = await ask(false); f = r.ok ? null : PG.failure(r.err); } // a pooler takes no start-up options
  if (r.late) return PG.state('timeout');
  if (f) return PG.state(f.state === 'no-options' ? 'refused' : f.state, { user: plain(user), db: plain(db), detail: f.detail });
  const d = PG.split(r.out); if (!d.basic) return PG.state('bad-reply');
  if (sizes && config.postgres === pg) { DBS.sizes = d.sizes; DBS.sizesAt = Date.now(); } // also when they couldn't be read: not again at once
  const m = d.more, named = m && [m.longest, m.tx, ...m.waits, ...m.waits.map((w) => w.by)].some((x) => x?.cport);
  if (named) { const conns = await _dbHooks.conns(), who = conns && await whoOf(conns, [port]), at = new Map((conns || []).filter((c) => c.remote[1] === port && NET.scopeOf(c.remote[0]) === 'local').map((c) => [c.local[1], c.pid])); if (who) d.more = PG.tagged(m, (p) => { const w = at.has(p) && who(at.get(p)); return w?.project ? w.name : ''; }); }
  return PG.judge(d.basic, d.more, config.postgres === pg ? DBS.sizes : d.sizes);
}
const DBS = { t: 0, view: null, running: null, pgUntil: 0, pg: null, sizes: null, sizesAt: 0 };
const dbReset = () => { Object.assign(DBS, { t: 0, view: null, pgUntil: 0, pg: null, sizes: null, sizesAt: 0 }); };
function databases() {
  if (DBS.view && Date.now() - DBS.t < 15e3) return Promise.resolve(DBS.view);
  return (DBS.running ||= (async () => {
    const asked = config.postgres;
    try {
      const [pg, others] = await Promise.all([Date.now() < DBS.pgUntil ? DBS.pg : postgresView(), _dbHooks.others()]), view = { postgres: pg, ...others };
      if (config.postgres === asked) { if (Date.now() >= DBS.pgUntil) { DBS.pg = pg; DBS.pgUntil = Date.now() + (PG.WAIT[pg.state] || 0); } DBS.view = withGuides(await withUsers(view).catch(() => view)); DBS.t = Date.now(); return DBS.view; } // settings saved meanwhile: ask again next time
      return view;
    } finally { DBS.running = null; }
  })());
}
// Redis or Valkey on its usual port. The rules are in lib/databases/redis.js; the program on the port is looked at before it is asked.
const RDS = { until: 0, view: null, before: null };
function findRedisCli() { return RD.places(process.env.PATH).find((f) => !PG.fileProblem(f, undefined, RD.CLI)) || null; }
async function redisView() {
  if (Date.now() < RDS.until) return RDS.view;
  const port = _dbHooks.redisPort, list = await _dbHooks.list(), map = await _dbHooks.ports(), held = PG.holderOf(_dbHooks.holders(port));
  const p = held && list.find((x) => x.pid === held.pid), kind = p ? PG.holderKind(p, RD.isServer, 'redis') : null, servers = list.filter((x) => RD.isServer(x.command));
  if (p && kind === 'tunnel') return RD.state('tunnel', { port, name: plain(p.name) });
  if (p && !['redis', 'container'].includes(kind)) return RD.state('not-redis', { port, name: plain(p.name) });
  if (!p) {
    // another account's program can't be tied to its port. A Redis that runs somewhere here may be the one: it is asked, and nothing secret goes with it
    const other = servers.find((x) => map[x.pid]?.length); if (!held && other) return RD.state('other-port', { port, other: map[other.pid][0] });
    if (!servers.length || (held && servers.every((x) => x.mine))) return held ? RD.state('other-account', { port }) : RD.state('not-running');
  }
  const cli = _dbHooks.redisCli(); if (!cli) return RD.state('no-cli');
  const d = RD.read(await runPsql(cli, RD.args({ host: held?.host || '127.0.0.1', port }), RD.env(), 3000));
  if (d.state === 'not-running' && servers.length) return RD.state('elsewhere', { port });
  if (d.state) { RDS.view = d; RDS.until = Date.now() + (RD.WAIT[d.state] || 0); return d; }
  const { view, keep } = RD.judge(d, RDS.before, { port, container: kind === 'container' }); RDS.before = keep; return view;
}
// Who is connected to them now: one look at the open connections, for both. Null when that couldn't be read
let connsNow = { t: 0, p: null }; // one look serves every database on the page
const openConns = () => (Date.now() - connsNow.t < 3000 ? connsNow.p : (connsNow = { t: Date.now(), p: readConns() }).p);
const readConns = async () => { const r = await (IS_LINUX ? run('ss', ['-Htnp', 'state', 'established'], 4000) : run('lsof', ['-nP', '-iTCP', '-sTCP:ESTABLISHED'], 4000)); return r.ok ? (IS_LINUX ? NET.parseSsTcp(r.out) : NET.parseLsofTcp(r.out)) : null; };
const NO_USERS = new Set(['hidden', 'not-running', 'tunnel', 'not-redis', 'not-postgres', 'other-port', 'elsewhere', 'bad-name']);
async function withUsers(view) {
  const want = [['postgres', +config.postgres?.port || 5432], ['redis', _dbHooks.redisPort]].filter(([k]) => view[k] && !NO_USERS.has(view[k].state)); if (!want.length) return view;
  const conns = await _dbHooks.conns(); if (!conns) return view;
  const out = { ...view }, who = await whoOf(conns, want.map(([, p]) => p));
  const seen = loadDbSeen(), now = Date.now();
  for (const [k, port] of want) { out[k] = { ...view[k], users: USERS.users(conns, { port, who, total: view[k].conns ?? null, server: (_dbHooks.holders(port) || []).map((h) => h.pid) }) }; const idle = DBW.idleSay(out[k], DBW.unused(seen[k], now)); if (idle && out[k].brief) out[k].brief = idle; const u = DBW.unusual(out[k], seen[k], now); if (u.usual != null) out[k].usual = u.usual; if (u.say) out[k].odd = u.say; }
  return out;
}
// how many connections each had, look by look: numbers only, kept as long as the other history and at most 14 days
const DB_SEEN = path.join(STATE_DIR, 'data', 'db-seen.json');
function loadDbSeen() { try { const d = JSON.parse(fs.readFileSync(DB_SEEN, 'utf8')); return d && typeof d === 'object' ? d : {}; } catch { return {}; } }
const DB_TOLD = new Map(); let dbWatching = false;
// the look in the background, only when it is switched on (config.watchDatabases): no sizes, no containers
async function watchDatabases() {
  if (dbWatching || !config.watchDatabases) return null; dbWatching = true;
  try {
    const [postgres, redis] = await Promise.all([Date.now() < DBS.pgUntil ? DBS.pg : postgresView(true).catch(() => null), _dbHooks.redis().catch(() => null)]);
    if (Date.now() >= DBS.pgUntil && postgres) { DBS.pg = postgres; DBS.pgUntil = Date.now() + (PG.WAIT[postgres.state] || 0); } // a failed login isn't tried again at once
    const v = await withUsers({ postgres, redis }), now = Date.now(), seen = loadDbSeen(), days = OBSERVE.daysOf(config.historyDays);
    for (const k of ['postgres', 'redis']) seen[k] = DBW.add(seen[k], now, v[k]?.state === 'ok' ? v[k].conns : null, days);
    try { replaceFile(DB_SEEN, JSON.stringify(seen)); } catch (e) { console.error('databases:', e.message); }
    const told = DBW.news(DB_TOLD, new Set(['postgres', 'redis']), ['postgres', 'redis'].flatMap((k) => DBW.events(k, v[k])), now);
    if (config.notify && now >= quietUntil) for (const say of told) notify(`${say} Open Stacks, Databases to see more.`);
    return { view: v, told };
  } finally { dbWatching = false; }
}
// pid → { name, project, program } for the programs connected to these ports
async function whoOf(conns, ports) {
  const list = await _dbHooks.list(), byPid = new Map(list.map((p) => [p.pid, p])), known = new Map();
  for (const x of [...(snap?.services || []), ...(snap?.detected || [])]) for (const pid of x.pids || []) known.set(pid, x);
  await cwds([...new Set(conns.filter((c) => ports.includes(c.remote[1]) && byPid.get(c.pid)?.mine).map((c) => c.pid))]);
  return (pid) => {
    const p = byPid.get(pid); if (!p || pid === process.pid || p.ppid === process.pid) return null; // Brynfort's own questions
    const x = known.get(pid), root = projectRoot(x?.cwd || cwdMap[pid] || ''), program = NET.appName(p);
    return root ? { name: projectName(root), project: root, program: x ? plain(x.name || x.label) : program } : { name: program, project: null, program };
  };
}
// The end of its log, when someone asks for it. Read once, shown once, never stored. The rules are in lib/databases/logs.js.
const linkOf = (p) => { try { return fs.readlinkSync(p); } catch { return ''; } };
async function filesOf(pids) {
  if (!IS_LINUX) return LOGS.openFiles((await run('lsof', ['-nP', '-a', '-p', pids.join(','), '-Fpftn'], 4000)).out);
  return pids.flatMap((pid) => { let l = []; try { l = fs.readdirSync(`/proc/${pid}/fd`); } catch {} return [{ pid, fd: 'cwd', type: 'DIR', name: linkOf(`/proc/${pid}/cwd`) }, ...l.map((fd) => { const name = linkOf(`/proc/${pid}/fd/${fd}`); return { pid, fd, type: /^\/(?!dev\/)/.test(name) ? 'REG' : 'other', name }; })]; });
}
async function databaseLog(of) {
  const redis = of === 'redis', kind = redis ? 'redis' : 'postgres', port = redis ? _dbHooks.redisPort : +config.postgres?.port || 5432, no = (why) => ({ ok: false, say: LOGS.WHY[why] });
  const list = await _dbHooks.list(); await _dbHooks.ports();
  const held = PG.holderOf(_dbHooks.holders(port)), p = held && list.find((x) => x.pid === held.pid), what = p ? (redis ? PG.holderKind(p, RD.isServer, 'redis') : PG.holderKind(p)) : null;
  const show = (text, where, more = {}) => { const v = LOGS.read(kind, text), utc = !more.file; v.faults = DBW.joinSaves(v.faults, utc).map((f) => { const c = DBW.cause(f, (t) => OBSERVED.around(t), utc); return c ? { ...f, cause: c } : f; }); return v.lines.length || !text.trim() ? { ok: true, where, ...more, ...v } : no('form'); };
  if (what === 'container') {
    const v = await containers({}), hit = v.state === 'running' ? v.list.filter((c) => c.state === 'running' && c.ports.some((x) => x.port === port)) : []; if (!hit.length) return no('docker'); if (hit.length > 1) return no('many');
    const at = await dockerAt(); if (at.no || at.sock !== v.sock) return no('docker');
    const r = await askDocker(at, ['logs', '--tail', '1000', hit[0].id], 8000); return r.ok ? show(`${r.out}\n${r.err}`, `the container ${hit[0].name}`) : no('docker');
  }
  if (p && what !== kind) return no('foreign');
  let file, last = false;
  if (p) {
    const logger = redis ? null : list.find((x) => x.ppid === p.pid && /^\S*postgres:.*\blogger\b/.test(x.command))?.pid; let named = '';
    if (redis && _dbHooks.redisCli()) { const r = await runPsql(_dbHooks.redisCli(), [...RD.args({ host: held.host, port }).slice(0, -1), 'CONFIG', 'GET', 'logfile'], RD.env(), 3000); named = (String(r.out || '').match(/^logfile\r?\n(\S[^\r\n]*)/) || [])[1] || ''; }
    const f = LOGS.fileOf(await filesOf([p.pid, ...(logger ? [logger] : [])]), { pid: p.pid, logger, named }); if (f.why) return no(p.mine ? f.why : 'account'); file = f.file;
  } else { if (held) return no('account'); file = LOGS.newest(_dbHooks.logPlaces(kind)); last = true; if (!file) return no('none'); }
  const t = LOGS.tail(file); return t.why ? no(t.why) : show(t.text, file, { file: true, last });
}
function withGuides(v) {
  const p = v.postgres, r = v.redis, box = (k) => !!v.boxes?.[k];
  return { ...v, ...(p && p.state !== 'hidden' ? { postgres: { ...p, guide: goodSettings('postgres', p.state === 'ok' ? { shared: p.shared_buffers, workMem: p.work_mem, max: p.max_connections, conns: p.conns, container: box('postgres'), open: openHere(+config.postgres?.port || 5432) } : {}) } } : {}),
    ...(r ? { redis: { ...r, guide: goodSettings('redis', r.state === 'ok' ? { max: r.limit, policy: r.policy, used: r.used, container: box('redis'), open: openHere(_dbHooks.redisPort) } : {}) } } : {}) };
}
// MySQL, MariaDB and MongoDB from outside: never a login or a question. The rules are in lib/databases/mydb.js
const loginFiles = () => ['/Library/LaunchDaemons', path.join(os.homedir(), 'Library/LaunchAgents')].flatMap((d) => { try { return fs.readdirSync(d).filter((f) => f.startsWith('homebrew.mxcl.')); } catch { return []; } });
function linuxPlace(pid) { let c = ''; try { c = fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8'); } catch {} return { box: /docker|libpod|containerd|kubepods/.test(c), unit: (c.match(/system\.slice\/(?:[\w-]+\.slice\/)*([\w@.-]+\.service)/) || [])[1] || '' }; }
async function mydbView(docker, brief = false) { // brief: for its log, without who is connected
  const list = await _dbHooks.list(), map = await _dbHooks.ports(), up = docker?.state === 'running';
  const v = MYDB.find({ list, map, holders: _dbHooks.holders, boxes: up ? docker.list : null, dark: !up && !!docker?.unread, mem: (id) => docker?.stats?.get(id)?.mem ?? null, installed: _dbHooks.mydbHere, agents: IS_LINUX ? [] : _dbHooks.mydbAgents(), place: IS_LINUX ? linuxPlace : undefined });
  if (brief) return v;
  const ports = [...new Set(Object.values(v).flatMap((x) => (x.servers || []).map((s) => s.port)).filter(Boolean))], conns = ports.length ? await _dbHooks.conns() : null;
  if (conns) { const who = await whoOf(conns, ports); MYDB.withUsers(v, (s) => USERS.users(conns, { port: s.port, who, server: _dbHooks.holders(s.port).map((h) => h.pid) })); }
  for (const [k, x] of Object.entries(v)) x.guide = goodSettings(k, require('./lib/guide/mydb.js').known(x));
  return v;
}
async function mydbLog(kind) {
  const no = (why) => ({ ok: false, say: LOGS.WHY[why] }), docker = await containers({}).catch(() => null), s = (await mydbView(docker, true))[kind]?.servers?.[0];
  const show = (text, where, more = {}) => { const v = LOGS.read(kind, text, !more.file); v.faults = v.faults.map((f) => { const c = DBW.cause(f, (t) => OBSERVED.around(t), false); return c ? { ...f, cause: c } : f; }); return v.lines.length || !text.trim() ? { ok: true, where, ...more, ...v } : no('form'); };
  if (s?.box) { const at = await dockerAt(); if (at.no || at.sock !== docker.sock) return no('docker'); const r = await askDocker(at, ['logs', '--tail', '1000', s.id], 8000); return r.ok ? show(`${r.out}\n${r.err}`, `the container ${s.box}`) : no('docker'); }
  let file; if (s) {
    const p = (await _dbHooks.list()).find((x) => x.pid === s.pid), files = p?.mine ? await filesOf([s.pid]) : []; file = MYDB.namedLog(kind, p?.command || '') || MYDB.openLog(kind, files, s.pid);
    if (!file) { const f = LOGS.fileOf(files, { pid: s.pid }); if (f.why) return no(p?.mine ? f.why : 'account'); file = f.file; }
  } else file = LOGS.newest(_dbHooks.logPlaces(kind)); if (!file) return no('none');
  const t = LOGS.tail(file); return t.why ? no(t.why) : show(t.text, file, { file: true, last: !s });
}
async function otherDatabases() {
  const res = { redis: null, docker: null };
  const [rd, v] = await Promise.all([redisView().catch(() => null), containers().catch(() => null)]), size = (b) => (b == null ? 'unknown' : mbOrGb(b));
  res.redis = rd; res.dockerSay = v?.say || ''; res.more = await mydbView(v).catch((e) => { console.error('mydb:', e.message); return null; });
  if (v?.state === 'running') res.boxes = { postgres: PRJ.behind(v.list, +config.postgres?.port || 5432, 'postgres', Date.now()), redis: PRJ.behind(v.list, _dbHooks.redisPort, 'redis', Date.now()) };
  if (v?.state === 'running') res.docker = v.list.filter((c) => c.state === 'running').map((c) => { const m = v.stats?.get(c.id); return { name: c.name, mem: `${size(m?.mem)}${c.limit ? ` / ${size(c.limit)}` : ''}`, cpu: m?.cpu == null ? 'unknown' : `${m.cpu}%` }; });
  return res;
}

// ---------- level (same rules as the page) ----------
// The "runs out in N min" trend only counts once memory is getting low: with lots free, a short burst
// (a browser opening, a build starting) gives a steep but meaningless trend. Null = no urgent trend.
const TREND_MARGIN = 15; // percentage points above the "tight" level
function minsLeft(s) {
  const m = s.mem, f = s.forecast || {};
  if (f.minutesLeft == null) return null;
  return m.freePct < 0 || m.freePct < config.thresholds.warnFreePct + TREND_MARGIN ? f.minutesLeft : null;
}
function level(s) {
  const m = s.mem, mins = minsLeft(s);
  const T = config.thresholds;
  if ((m.freePct >= 0 && m.freePct < T.criticalFreePct) || (mins != null && mins < T.criticalMinutes)) return 'bad';
  if ((m.freePct >= 0 && m.freePct < T.warnFreePct) || (mins != null && mins < T.warnMinutes)) return 'warn';
  return 'ok';
}
const gb = (b) => (b / GB).toFixed(1) + ' GB';
const mbOrGb = (b) => b >= GB ? gb(b) : Math.round(b / MB) + ' MB';

// ---------- 24 h history on disk ----------
const DATA_DIR = path.join(STATE_DIR, 'data');
lockDir(DATA_DIR); // history, crashes and the commands you ran: yours only, also where the state folder itself is open (a git checkout)
const HIST_FILE = path.join(DATA_DIR, 'history.jsonl');
const EVENTS_FILE = path.join(DATA_DIR, 'events.jsonl');
const DAY = 24 * 3600 * 1000;
const readJsonl = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
let HIST24 = readJsonl(HIST_FILE).filter((h) => Date.now() - h.t < DAY);
const rewriteHistory = () => replaceFile(HIST_FILE, HIST24.map((h) => JSON.stringify(h) + '\n').join(''));
rewriteHistory();
let lastPersist = 0, lastTrim = Date.now();
function persistHistory(s) {
  if (s.t - lastPersist < 30000) return;
  lastPersist = s.t;
  const h = SYS_HIST[SYS_HIST.length - 1];
  const point = { ...h, claude: s.claude.reduce((a, c) => a + c.rss, 0), svc: [...s.services, ...s.detected].filter((x) => x.running).map((x) => x.label), ...historyExtras(s) };
  HIST24.push(point);
  fs.appendFileSync(HIST_FILE, JSON.stringify(point) + '\n');
  if (s.t - lastTrim > 3600000) {
    lastTrim = s.t; HIST24 = HIST24.filter((x) => s.t - x.t < DAY);
    rewriteHistory();
  }
}
const thin = (pts) => { const k = Math.ceil(pts.length / 400); return k > 1 ? pts.filter((_, i) => i % k === 0) : pts; };
function rangeHistory(r) {
  const ms = RANGES[r] || 600000;
  const now = Date.now();
  if (r === 'all') return { from: now - spanOf(r), to: now, points: thin(OBSERVED.points(spanOf(r))), events: EVENTS.filter((e) => now - e.t <= spanOf(r)).map((e) => ({ t: e.t, title: e.title, likely: e.likely })) }; // from the 10-minute summaries
  let pts = r === '10m' ? SYS_HIST.map(({ avail, io, ...x }) => x) : HIST24.filter((x) => now - x.t <= ms).map(({ avail, top, srv, ...x }) => x);
  pts = thin(pts);
  return { from: now - ms, to: now, points: pts, events: EVENTS.filter((e) => now - e.t <= ms).map((e) => ({ t: e.t, title: e.title, likely: e.likely })) };
}

// ---------- what happened (lib/observe.js) ----------
// Apps, servers and agents that start or end, sleep, Brynfort off or updated, kept `historyDays` days in data/observe.
// It reads what this sample already has and starts no command. OBSERVED.recent(ms) is for "Why is it slow?".
const OBSERVE = require('./lib/observe.js');
const OBSERVED = OBSERVE.open({ dir: path.join(DATA_DIR, 'observe'), version: VERSION, days: () => config.historyDays, lastSeen: HIST24.at(-1)?.t, log: (m) => console.error(m) });
let obsAt = 0;
function safeObserve(list, pm, s) { // never stops the sampler
  try {
    if (list.at && list.at < obsAt && obsAt - list.at < 60000) return; // two samples at once: the older list came last
    obsAt = list.at || s.t;
    const running = [...s.services, ...s.detected].filter((x) => x.running), project = (c) => projectRoot(c.cwd);
    const { all, owner } = IDENT.entities(list, { servers: running, keyOfPid: PROCS.key, linux: IS_LINUX,
      agents: [...s.claude.map((c) => ({ pid: c.pid, name: 'Claude Code', project: project(c) })), ...s.agents.map((c) => ({ pid: c.pid, name: c.agent, project: project(c) }))] });
    // only what listens on purpose: not the system's own, not Brynfort, not the numbers the system hands out by itself
    const ports = s.ports.filter((p) => p.mine && !p.sys && !p.self && p.port < (IS_LINUX ? 32768 : 49152)).map((p) => { const o = owner.get(p.pid); return { port: p.port, id: o ? o.id : 'other', name: o ? o.name : 'Another program' }; });
    OBSERVED.step({ now: s.t, cpus: lastCpu, unread: !list.length || !Object.keys(pm).length, all, ports, level: level(s),
      mem: s.mem.freePct >= 0 ? 100 - s.mem.freePct : 100 * s.mem.used / s.mem.total, cpu: s.cpu.avg, swap: s.mem.swapUsed, disk: s.disk?.avail });
  } catch (e) { console.error('what happened:', e.message); }
}
const RANGES = { '10m': 10 * 60000, '1h': 3600000, '6h': 6 * 3600000, '24h': DAY };
const spanOf = (r) => (r === 'all' ? OBSERVE.daysOf(config.historyDays) * DAY : RANGES[r] || DAY);

// ---------- smarter, step 4: what each command really costs ----------
// The pretool hook adds a watch for every shell command an agent runs; the sampler follows the shell the agent started
// for it and keeps its peak (lib/costs.js). The guard then decides by that, per project. Kept in data/command-costs.json.
const COSTS = require('./lib/costs.js');
const COSTS_FILE = path.join(DATA_DIR, 'command-costs.json');
const WATCHES = [];
let CSTORE = null, CTOP = null;
const loadCosts = () => { if (CSTORE) return CSTORE; try { CSTORE = COSTS.clean(JSON.parse(fs.readFileSync(COSTS_FILE, 'utf8'))); } catch { CSTORE = COSTS.empty(); } return CSTORE; };
const resetCosts = () => { CSTORE = COSTS.empty(); CTOP = null; WATCHES.length = 0; try { fs.rmSync(COSTS_FILE, { force: true }); } catch {} };
// the project a command runs in: its leading `cd`, else the agent's folder
function projectOfCmd(body, cmd) {
  const cwd = typeof body?.cwd === 'string' ? body.cwd : '', cd = COSTS.cdOf(cmd);
  const dir = cd ? path.resolve(cwd || HOME, cd.replace(/^~(?=\/|$)/, HOME)) : cwd;
  return (dir && projectRoot(dir)) || dir;
}
function watchCommand(body, pid, cmd, heavy) {
  if (!(pid > 0)) return;
  const k = COSTS.keyOf(cmd); if (!k) return;
  WATCHES.push({ agentPid: pid, t: Date.now(), key: k.key, word: k.word, project: projectOfCmd(body, cmd), heavy });
  if (WATCHES.length > 30) WATCHES.shift();
}
function costOf(body, cmd) {
  const k = COSTS.keyOf(cmd); if (!k) return null;
  const est = COSTS.estimate(loadCosts(), projectOfCmd(body, cmd), k.key), hit = est && COSTS.elsewhere(k.word) && heavyOf(cmd);
  return hit && est.mb < hit[2] * 1024 ? null : est; // only its small client was measured: the work happens in a helper or a virtual machine
}
// for the sampler: never stops it. Returns the heaviest commands for the page.
function safeCosts(list, now) {
  try {
    if (WATCHES.length) {
      const done = COSTS.step(WATCHES, list, now);
      if (done.filter((r) => COSTS.record(loadCosts(), r, now)).length) {
        CTOP = null;
        lockDir(DATA_DIR); const tmp = `${COSTS_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(CSTORE)); fs.renameSync(tmp, COSTS_FILE);
      }
    }
    if (!CTOP) CTOP = COSTS.top(loadCosts(), 12).map((e) => ({ ...e, where: e.project ? short(e.project) : '' }));
    return CTOP;
  } catch (e) { console.error('costs:', e.message); return []; }
}
// ---------- smarter, step 1: what's normal for you ----------
// Every 5 minutes, one point per running dev server goes into data/baselines.json (14 days, lib/patterns.js).
// From it: memory that's unusual for you, suggested limits that fit this Mac, and suggested profiles.
// Suggestions only: applyLimit / saveProfile change the config when the person confirms one.
const PAT = require('./lib/patterns.js');
const PATTERNS_FILE = path.join(DATA_DIR, 'baselines.json');
let PSTORE = null, PCACHE = null;
// read once, cleaned: a damaged file loses its bad days, never the sampler
const loadPatterns = () => { if (PSTORE) return PSTORE; try { PSTORE = PAT.clean(JSON.parse(fs.readFileSync(PATTERNS_FILE, 'utf8'))); } catch { PSTORE = PAT.empty(); } return PSTORE; };
const reloadPatterns = () => { PSTORE = null; PCACHE = null; };
const resetPatterns = () => { PSTORE = PAT.empty(); PCACHE = null; try { fs.rmSync(PATTERNS_FILE, { force: true }); } catch {} };
const patKey = (x) => (x.detected ? `det:${x.project || x.cwd || x.label}` : `svc:${x.id}`);
function recordPatterns(s, t = Date.now()) {
  const last = loadPatterns().lastAt; // kept in the file, so a restart doesn't add an extra point
  if (last != null && t >= last && t - last < 5 * 60000) return; // one point every 5 minutes (a clock set back records again)
  const running = [...(s.services || []), ...(s.detected || [])].filter((x) => x.running && x.rss > 0);
  PAT.record(loadPatterns(), running.map((x) => ({ key: patKey(x), rss: x.rss })), t);
  PCACHE = null;
  try { lockDir(DATA_DIR); const tmp = `${PATTERNS_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(PSTORE)); fs.renameSync(tmp, PATTERNS_FILE); } catch {}
}
function patternsView(s, now = Date.now()) {
  const store = loadPatterns(), totalRam = s?.mem?.total || os.totalmem();
  const saved = config.services.map((c) => ({ key: `svc:${c.id}`, id: c.id, name: c.name || c.id, capMb: c.capMb, kind: c.kind }));
  // baselines and suggestions change only when a point is recorded (every 5 min), the day changes, or the config does:
  // worked out once then, not on every 5-second sample
  const ck = `${store.lastAt}|${new Date(now).toDateString()}|${totalRam}|${JSON.stringify(saved)}|${JSON.stringify(config.profiles || [])}`;
  if (!PCACHE || PCACHE.key !== ck) {
    const base = new Map();
    const limits = PAT.suggestLimits(store, saved, { totalRam, now }).map((l) => ({ ...l, name: saved.find((x) => x.id === l.id)?.name }));
    const profiles = PAT.suggestProfiles(store, saved, config.profiles || [], now).map((p) => ({ ...p, names: p.services.map((id) => saved.find((x) => x.id === id)?.name || id) }));
    PCACHE = { key: ck, base, limits, profiles, days: PAT.learnedDays(store, now) };
  }
  const baseOf = (k) => { if (!PCACHE.base.has(k)) PCACHE.base.set(k, PAT.baseline(store, k, now)); return PCACHE.base.get(k); };
  const running = [...(s?.services || []), ...(s?.detected || [])].filter((x) => x.running && x.rss > 0);
  const unusual = running.map((x) => { const b = baseOf(patKey(x)), u = PAT.unusual(b, x.rss); return u && { id: x.id, label: x.label || x.name || x.id, rss: x.rss, normal: u.normal, days: b.days }; }).filter(Boolean);
  if (!PCACHE.usual) {
    // every server Brynfort has seen lately, with its usual size; and when in the day servers run (each point = 5 min)
    const keys = new Set(), hours = Array(24).fill(0);
    for (const day of Object.values(store.days)) for (const [k, v] of Object.entries(day.keys)) { keys.add(k); v.hours.forEach((n, h) => (hours[h] += n * 5)); }
    const nameOf = (k) => (k.startsWith('svc:') ? saved.find((x) => x.key === k)?.name || k.slice(4) : path.basename(k.slice(4)) || k);
    PCACHE.usual = [...keys].map((k) => { const b = baseOf(k); return b && { key: k, name: nameOf(k), saved: k.startsWith('svc:'), days: b.days, p50: b.p50, p95: b.p95, max: b.max }; }).filter(Boolean).sort((a, b) => b.p95 - a.p95);
    PCACHE.hours = hours;
  }
  return { days: PCACHE.days, minDays: PAT.MIN_DAYS, keepDays: PAT.KEEP_DAYS, totalRam, unusual, limits: PCACHE.limits, profiles: PCACHE.profiles, usual: PCACHE.usual, hours: PCACHE.hours };
}
// for the sampler: learning must never stop it (the guard, notifications and crash detection run after this)
function safePatterns(s, now) {
  try { recordPatterns(s, now); return patternsSummary(s, now); } catch (e) { console.error('patterns:', e.message); return null; }
}
// ---------- Java: heap, GC and threads per JVM (lib/jvm.js) ----------
// Each HotSpot JVM keeps its counters in <tmp>/hsperfdata_<user>/<pid> (what jstat reads). The sampler reads the
// files of your own running Java processes: no Java tool is started and the JVM isn't touched. Thread dumps, class
// histograms and "run GC" use the JDK's jcmd, only when asked (POST /api/jvm/tool).
const JVM = require('./lib/jvm.js');
const JVM_HIST = new Map(); // pid → { p, hist, points } (JVM.track)
const BUILD_SEEN = new Map(); // the build helpers, and when each last worked
// their folders are read fresh, at most once a minute each, and always right before a stop
async function foldersOf(pids) {
  const out = new Map(pids.map((p) => [p, ''])); if (!pids.length) return out; if (IS_LINUX) { for (const p of pids) out.set(p, LINUX.cwdOf(p)); return out; }
  const r = await run('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fn'], 4000); let pid = 0; for (const l of String(r.out || '').split('\n')) if (l[0] === 'p') pid = +l.slice(1); else if (l[0] === 'n' && out.has(pid)) out.set(pid, l.slice(1)); return out;
}
async function followBuilds(list, now, all = false) { return BUILDS.follow(BUILD_SEEN, list, now, await _jvmHooks.folders(BUILDS.toLook(BUILD_SEEN, now, all)).catch(() => null)); }
let JVM_DIRS = null;
function jvmDirs() {
  if (JVM_DIRS) return JVM_DIRS;
  const user = os.userInfo().username, roots = new Set([os.tmpdir(), '/tmp']);
  if (!IS_LINUX) try { roots.add(require('child_process').execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', timeout: 2000 }).trim()); } catch {}
  JVM_DIRS = [...roots].filter(Boolean).map((r) => path.join(r, `hsperfdata_${user}`));
  return JVM_DIRS;
}
const isJava = (p) => JK.isJavaLine(p.command);
// also apps with Java inside: an IDE, or anything that keeps a JVM's counters
const javaLike = (p) => isJava(p) || JVM_HIST.has(p.pid) || JK.kindOfLine(p.command).ide;
async function readJvm(file) {
  const st = await fs.promises.lstat(file);
  if (!st.isFile() || st.size > 2 * MB || (process.getuid && st.uid !== process.getuid())) return null;
  return JVM.parsePerfData(await fs.promises.readFile(file));
}
// A file is this process's own only when the JVM in it started when the process did: one that was killed leaves its file, and
// its number can go to another. Compared once, when it is first seen, because a clock that is set would shift one of the two
const ownFile = (p, startedAt) => !p.born || !startedAt || (startedAt >= p.born[0] - 10e3 && startedAt <= p.born[1] + 60e3);
const inContainer = (pid) => { if (!IS_LINUX) return false; try { return fs.readlinkSync(`/proc/${pid}/ns/pid`) !== fs.readlinkSync('/proc/self/ns/pid'); } catch { return false; } };
// a debug port lets whoever reaches it run anything as you, without a password. What counts is where it really listens: Java 8 and newer ones differ
function withDebug(v, pid, port) {
  if (!port || !_dbHooks.holders(port).some((h) => h.pid === pid && /^(\*|0\.0\.0\.0|\[?::\]?)$/.test(h.host))) return v;
  const say = `Its debug port ${port} takes connections from other devices. Whoever reaches it can run any program as you.`; return { ...v, lv: v.lv === 'bad' ? 'bad' : 'warn', say: v.lv === 'ok' ? say : v.say, notes: v.lv === 'ok' ? v.notes : [say, ...v.notes], tips: [`Start it with address=127.0.0.1:${port} instead, unless you debug it from another computer.`, ...v.tips], debugOpen: +port };
}
async function jvmSample(list, servers, now) {
  const byPid = new Map(list.filter((p) => p.mine).map((p) => [p.pid, p])), out = [], done = new Set(), why = new Map();
  for (const dir of jvmDirs()) {
    let names; try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) {
      const pid = +n, p = byPid.get(pid); if (!p || done.has(pid)) continue;
      let r; try { r = JVM.reading(await readJvm(path.join(dir, n)), now); } catch { r = null; } if (!r) continue;
      let st = JVM_HIST.get(pid); if (st && (!sameProc(st.p, p) && st.p.command !== p.command)) st = null;
      if ((!st || st.hist.at(-1)?.startedAt !== r.startedAt) && !ownFile(p, r.startedAt)) continue; // left behind by an older JVM
      if (r.unread) { why.set(pid, r.unread); continue; }
      done.add(pid); st = Object.assign(JVM.track(st, r), { p }); JVM_HIST.set(pid, st);
      const x = JVM.rates(st.hist, st.points), srv = servers.find((s) => (s.pids || []).includes(pid)), line = JK.kindOfLine(p.command), kind = r.kind.kind && !line.ide ? r.kind : line.kind ? line : r.kind, app = kind.name && kind.kind !== 'spring' && kind.kind !== 'tomcat' ? kind.name : JVM.appName(r.command);
      out.push({ pid, name: srv ? srv.name : app, app, kind: kind.kind, server: srv ? srv.id : null, saved: !!(srv && !srv.detected), port: srv ? srv.port : null,
        rss: p.rss, version: r.version, collector: r.collector, heap: r.heap, old: r.old, meta: r.meta, threads: r.threads, classes: r.classes, lastCause: r.lastCause, startedAt: r.startedAt,
        gc: { young: r.gc.young, full: r.gc.full, pauseMs: r.gc.pauseMs == null ? null : Math.round(r.gc.pauseMs), pct: x.gcPct, youngPerMin: x.youngPerMin, fullPerMin: x.fullPerMin },
        oldFloor: x.oldFloor, heapPeak: x.heapPeak, noTools: r.noQuit || r.noAttach, ...withDebug(JVM.judge(r, x, p.rss, kind), pid, r.debug) });
    }
  }
  // Java that shows no numbers is still there: said, never left out and never called healthy
  for (const p of byPid.values()) if (!done.has(p.pid) && (isJava(p) || why.has(p.pid))) {
    const srv = servers.find((s) => (s.pids || []).includes(p.pid)), kind = JK.kindOfLine(p.command); if (kind.kind === 'gradle-run' || (p.born && now - p.born[1] < 15e3 && !why.has(p.pid))) continue; // it has only just started
    out.push({ pid: p.pid, name: srv ? srv.name : kind.name || 'Java program', app: kind.name || 'Java program', kind: kind.kind, server: srv ? srv.id : null, saved: !!(srv && !srv.detected), port: srv ? srv.port : null, rss: p.rss, ...JVM.unread(why.get(p.pid) || (inContainer(p.pid) ? 'container' : 'no-counters'), p.rss) });
  }
  for (const pid of JVM_HIST.keys()) if (!byPid.has(pid)) JVM_HIST.delete(pid);
  return out.sort((a, b) => (a.server ? 0 : 1) - (b.server ? 0 : 1) || b.rss - a.rss);
}
// one build helper, after looking again: still the same, and still no sign of a build
async function stopHelper(pid) {
  const s = BUILD_SEEN.get(+pid); if (!s) return { ok: false, msg: 'That build helper isn\'t running any more.' };
  const was = s.p; await followBuilds(await _stopHooks.list(), Date.now(), true); const now = BUILD_SEEN.get(+pid);
  if (!now || !sameProc(was, now.p)) return { ok: false, msg: 'That build helper isn\'t running any more.' };
  const state = BUILDS.stateOf(now, Date.now()); if (state !== 'quiet') return { ok: false, msg: state === 'busy' ? 'It is working now, so it was left alone: stopping it would break the build.' : 'Brynfort hasn\'t watched it long enough to know whether it is working, so it was left alone.' };
  return (await stopIfSame(now.p)) ? { ok: true, msg: 'Stopped one build helper. The next build starts it again.', rss: now.p.rss } : { ok: false, msg: 'That build helper isn\'t running any more.' };
}
async function safeJvms(list, servers, now) { try { return await jvmSample(list, servers, now); } catch (e) { console.error('jvm:', e.message); return []; } }
// jcmd from the JVM's own JDK (it must fit its version), else JAVA_HOME's: only from where JDKs are installed, so a file in a
// project that is called jcmd never runs. home: what the JVM says about itself
const JDK_PLACES = () => ['/Library/Java/', '/usr/lib/jvm/', '/usr/java/', '/opt/', '/usr/local/', '/Applications/', '/usr/lib/', '/snap/', '/home/linuxbrew/', ...['Library/Java/', '.sdkman/candidates/java/', '.asdf/installs/java/', '.local/share/mise/installs/java/', '.jenv/', '.jdks/', '.gradle/jdks/', '.jbang/', 'Applications/'].map((d) => path.join(HOME, d) + '/')];
function jcmdFor(home, places = JDK_PLACES()) {
  for (const h of [home, home && path.dirname(home), process.env.JAVA_HOME].filter((x) => x && path.isAbsolute(x))) {
    let file; try { file = fs.realpathSync(path.join(h, 'bin', 'jcmd')); } catch { continue; }
    if (places.some((d) => file.startsWith(d.replace(/\/+$/, '/'))) && !PG.fileProblem(file, undefined, /^jcmd$/)) return file;
  }
  return null;
}
const JCMD = { threads: 'Thread.print', histogram: 'GC.class_histogram', gc: 'GC.run' };
const jcmdEnv = () => ({ PATH: '/usr/bin:/bin', HOME, LC_ALL: 'C', ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}) }); // JAVA_TOOL_OPTIONS around Brynfort could load code into it
const _jvmHooks = { folders: foldersOf, read: async (pid) => { for (const d of jvmDirs()) try { const r = JVM.reading(await readJvm(path.join(d, String(pid))), Date.now()); if (r) return r; } catch {} return null; }, run: (file, args) => new Promise((res) => execFile(file, args, { timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 32 * MB, env: jcmdEnv() }, (e, out, err) => res({ ok: !e, out: String(out || ''), err: String(err || '') }))), jcmd: (home) => jcmdFor(home) };
async function jvmTool(pid, tool) {
  pid = +pid;
  const gone = { ok: false, msg: 'That Java process isn\'t running any more.' }, j = (snap?.jvms || []).find((x) => x.pid === pid), st = JVM_HIST.get(pid);
  if (!j) return gone;
  if (!Object.hasOwn(JCMD, tool)) return { ok: false, msg: 'Unknown tool.' };
  if (j.unread || !st) return { ok: false, msg: 'This Java program can\'t be asked: it doesn\'t share its numbers.' };
  const p = (await _stopHooks.list()).find((x) => x.pid === pid && x.mine), r0 = await _jvmHooks.read(pid);
  if (!p || p.command !== st.p.command || !sameProc(st.p, p) || !r0 || r0.startedAt !== j.startedAt) return gone;
  // asking a JVM means sending it a signal it must know: with -Xrs it doesn't, and would end
  if (r0.noQuit) return { ok: false, msg: 'Not asked: it was started with -Xrs, and asking could end it.' };
  if (r0.noAttach) return { ok: false, msg: 'It was started so that nothing can ask it (-XX:+DisableAttachMechanism).' };
  if (tool === 'gc' && r0.noAsk) return { ok: false, msg: 'It ignores this: it was started with -XX:+DisableExplicitGC.' };
  const jcmd = _jvmHooks.jcmd(r0.home);
  if (!jcmd) return { ok: false, msg: 'jcmd wasn\'t found next to its Java, or in a place where JDKs are installed. It comes with a JDK, not with a JRE.' };
  if (tool !== 'threads') st.hold = Date.now() + 15e3; // a clean-up someone asked for says nothing about its own
  const r = await _jvmHooks.run(jcmd, [String(pid), JCMD[tool]]), said = (t) => t.split('\n').map((l) => l.trim()).find((l) => l && !/^Picked up |^\d+:$/.test(l));
  if (!r.ok) return { ok: false, msg: `jcmd failed: ${plain(SECRETS.redact(said(r.err) || said(r.out) || 'no answer'), 200)}` };
  const text = r.out.length > 2 * MB ? r.out.slice(0, 2 * MB) + '\n… (cut at 2 MB)' : r.out;
  if (tool === 'threads') { const t = JVM.summarizeThreads(text); return { ok: true, msg: `${t.total} threads${t.deadlock ? ': a deadlock was found' : ''}.`, threads: t, text }; }
  if (tool === 'histogram') return { ok: true, msg: 'Class histogram taken (it ran a full garbage collection first).', classes: JVM.parseHistogram(text), text };
  if (!/executed successfully/i.test(text)) return { ok: false, msg: `It didn't confirm that it cleaned up${said(text) ? `: ${plain(said(text), 160)}` : '.'}` };
  const r1 = await _jvmHooks.read(pid); return { ok: true, msg: `${j.name} cleaned up${r1?.heap && r0.heap ? `: heap ${JVM.fmt(r0.heap.used)} → ${JVM.fmt(r1.heap.used)}` : ''}.` };
}

// ---------- stacks: Docker, Kubernetes, Python & ML, iOS & Android, Go & Rust (lib/stacks/) ----------
// On demand (GET /api/stacks while the Stacks page is open, cached 15 s): each stack's CLI is asked with a time
// limit, and a missing or stuck tool just means "not found". Kubernetes is read only, and only a local cluster.
// Fixes: the view registers each fix it offers in STACK_FIXES; POST /api/stacks/fix runs only one of those.
const ROLES = require('./lib/roles.js');
const KUBE = require('./lib/kube/look.js'), STK = { idx: require('./lib/stacks/index.js'), docker: require('./lib/stacks/docker.js'), kube: require('./lib/stacks/kube.js'),
  python: require('./lib/stacks/python.js'), localai: require('./lib/stacks/localai.js'), mobile: require('./lib/stacks/mobile.js'), gorust: require('./lib/stacks/gorust.js') }, GOP = require('./lib/gorust/procs.js');
const MACT = require('./lib/mobile/act.js');
let STACKS = { t: 0, view: null, busy: null }, BINS = { t: 0, found: {} };
const STACK_FIXES = new Map(); // 'docker:prune-builder' → async () => result
const NEXT_FIXES = new Map(); // the ones a look under way will offer: the old offers hold until it is done
// a CLI by name: PATH (launchd's), then where the usual apps install it
function bin(name) {
  if (Date.now() - BINS.t > 10 * 60000) BINS = { t: Date.now(), found: {} };
  if (name in BINS.found) return BINS.found[name];
  const extra = { docker: [path.join(HOME, '.orbstack/bin'), '/Applications/Docker.app/Contents/Resources/bin', path.join(HOME, '.rd/bin')], kubectl: [path.join(HOME, '.orbstack/bin'), '/Applications/Docker.app/Contents/Resources/bin', path.join(HOME, '.rd/bin')],
    adb: [path.join(HOME, 'Library/Android/sdk/platform-tools'), path.join(HOME, 'Android/Sdk/platform-tools')] }[name] || [];
  const dirs = [...String(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', ...extra];
  return (BINS.found[name] = dirs.map((d) => path.join(d, name)).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null);
}
const okOut = async (cmd, args, ms) => { if (!cmd) return null; const r = await run(cmd, args, ms); return r.ok ? r.out : null; };
// a stop that re-reads the process first (pids get reused): only yours, only if its command is still the same
async function stopIfSame(was) {
  const pid = was.pid, p = (await _stopHooks.list()).find((x) => x.pid === pid);
  if (!p || !p.mine || p.command !== was.command || !sameProc(was, p) || PROTECTED.has(pid)) return false;
  try { process.kill(pid, 'SIGTERM'); recentKills.set(pid, Date.now()); return true; } catch { return false; }
}
// ---------- Docker: one look for everything here that needs it (lib/containers/) ----------
// Only an engine on this computer, always by its socket's own path. Containers are read by fixed fields, without their
// environment. Kept 30 s; how much disk it uses 10 min, because Docker has to add that up.
const CT = { t: 0, view: null, busy: null, seen: new Map(), df: null, dfAt: 0, info: null, infoAt: 0, of: '' };
const DOCKER_APPS = ['/Applications/Docker.app', '/Applications/OrbStack.app', '/Applications/Rancher Desktop.app', '/Applications/Podman Desktop.app'];
// the usual homes first, PATH last: a project can put its own folder there
function findDocker() {
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/Applications/Docker.app/Contents/Resources/bin', path.join(HOME, '.orbstack/bin'), path.join(HOME, '.rd/bin'), path.join(HOME, '.docker/bin'), ...String(process.env.PATH || '').split(':').filter((d) => path.isAbsolute(d))];
  const file = dirs.map((d) => path.join(d, 'docker')).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  return file ? { file, bad: !!PG.fileProblem(file, undefined, /^docker$/) } : null;
}
// open | stopped | no-permission | no-answer | unsure: a connection that is closed at once, nothing is asked
function probeSocket(sock) {
  try { const s = fs.statSync(sock); if (!s.isSocket() || ![0, process.getuid?.()].includes(s.uid)) return Promise.resolve('unsure'); } catch (e) { return Promise.resolve(e.code === 'EACCES' ? 'no-permission' : 'stopped'); }
  return new Promise((res) => {
    const c = require('net').connect({ path: sock }), done = (v) => { clearTimeout(t); c.destroy(); res(v); }, t = setTimeout(() => done('no-answer'), 1500);
    c.once('connect', () => done('open')); c.once('error', (e) => done(e.code === 'EACCES' || e.code === 'EPERM' ? 'no-permission' : 'stopped'));
  });
}
const _ctHooks = { find: findDocker, app: () => DOCKER_APPS.some((a) => fs.existsSync(a)), probe: probeSocket, run: (file, a, env, ms) => runPsql(file, a, env, ms) };
// → { file, sock } or { no: a state }
async function dockerAt() {
  const d = _ctHooks.find(); if (!d) return { no: ENG.state(_ctHooks.app() ? 'no-cli' : 'not-installed') }; if (d.bad) return { no: ENG.state('unsafe') };
  const w = await _ctHooks.run(d.file, ENG.WHERE, ENG.lookEnv(process.env, HOME), 4000), at = w.ok ? ENG.place(w.out) : null; if (!at) return { no: ENG.state('unsure') }; if (!at.local) return { no: ENG.state('remote', at) };
  const p = await _ctHooks.probe(at.sock); return p === 'open' ? { file: d.file, sock: at.sock } : { no: ENG.state(p) };
}
const askDocker = (at, a, ms) => _ctHooks.run(at.file, ENG.args(at.sock, ...a), ENG.env(), ms);
async function lookContainers(need) {
  const at = await dockerAt(); if (at.no) { CT.seen.clear(); return at.no; }
  if (CT.of !== at.sock) { CT.of = at.sock; CT.info = CT.df = null; CT.seen.clear(); }
  if (!CT.info || Date.now() - CT.infoAt > 60e3) { const r = await askDocker(at, ENG.INFO, 6000), was = CT.info?.id; CT.info = r.ok ? ENG.readInfo(r.out) : null; CT.infoAt = Date.now(); if (!CT.info) return ENG.state(r.ok ? 'bad-reply' : 'no-answer'); if (was !== CT.info.id) CT.df = null; }
  const ids = await askDocker(at, ENG.LIST, 6000); if (!ids.ok) { CT.info = null; return ENG.state('no-answer'); }
  const all = ids.out.split('\n').map((x) => x.trim()).filter(ENG.isId).slice(0, 300), got = all.length ? await askDocker(at, ENG.inspect(all), 8000) : { out: '' }, list = ENG.readList(got.out);
  if (all.length && !list.length) return ENG.state(got.late ? 'no-answer' : 'bad-reply');
  const stats = list.some((c) => c.state === 'running') ? (need.stats ? await askDocker(at, ENG.STATS, 8000).then((r) => (r.ok ? ENG.readStats(r.out) : null)) : null) : new Map();
  if (need.df && (!CT.df || Date.now() - CT.dfAt > 10 * 60e3)) { const r = await askDocker(at, ENG.DF, 15000); CT.df = r.ok ? ENG.readDf(r.out, CT.info.version) : null; CT.dfAt = Date.now(); }
  if (need.stats) DOC.remember(CT.seen, list, stats, Date.now());
  return { state: 'running', lv: 'ok', say: '', info: CT.info, sock: at.sock, list, stats, df: CT.df, seen: CT.seen };
}
async function containers(need = { stats: true }) {
  const has = (v) => v && (v.state !== 'running' || ((!need.df || CT.dfAt) && (!need.stats || v.full)));
  if (has(CT.view) && Date.now() - CT.t < 30e3) return CT.view;
  if (CT.busy) { await CT.busy; if (has(CT.view) && Date.now() - CT.t < 30e3) return CT.view; }
  CT.busy = lookContainers(need).then((v) => { v.full = !!need.stats; CT.view = v; CT.t = Date.now(); return v; }).finally(() => { CT.busy = null; });
  return CT.busy;
}
// One thing the person chose, after looking again: still the same engine and, for a stop, the same container in the same run
async function doDocker(what, was, c, made) {
  const no = (msg) => ({ ok: false, msg }), gone = no('Docker now points to another engine, so nothing was done.'); if (Date.now() - made > 10 * 60e3) return no('This page is older than 10 minutes, so nothing was done. It will refresh.');
  const at = await dockerAt(); if (at.no) return no(`Nothing was done. ${at.no.say}`); if (at.sock !== was.sock) return gone;
  const id = async () => { const r = await askDocker(at, ENG.INFO, 6000); return r.ok ? ENG.readInfo(r.out)?.id || '' : ''; }, now = await id();
  // Podman gives another id each time: a container's own id still says which one it is, but for the rest that isn't enough
  if (!now || now !== was.info.id) { if (!c || !now || now === await id()) return now ? gone : no('Docker didn\'t answer, so nothing was done.'); }
  if (c) { const r = ENG.readList((await askDocker(at, ENG.inspect([c.id]), 6000)).out)[0]; if (!r) return no('That container isn\'t there any more.'); if (r.start !== c.start || !['running', 'paused', 'restarting'].includes(r.state)) return no(`${c.name} was stopped or started again meanwhile, so nothing was done.`); }
  const r = await askDocker(at, ENG.DO[what](c?.id), c ? 40000 : 120000); CT.t = 0; if (!c) CT.df = null;
  if (!r.ok) return no(r.late ? 'Docker is taking long. Look again in a minute.' : `Docker refused: ${plain(r.err.split('\n').find((l) => l.trim()) || 'no reason given', 200)}`);
  const m = r.out.match(/Total(?: reclaimed space)?:\s*([\d.]+\s*[kKMGT]?i?B)/); return { ok: true, msg: `${c ? `Stopped ${c.name}` : what === 'prune-builder' ? 'Cleared the unused build cache' : 'Removed unnamed images'}${m ? `: ${m[1]} freed` : ''}.` };
}
// who has a port here now: { name } for a program of this computer, null for nobody, Docker's own forwarder, or not known
const hostHas = (procs) => (port) => { const h = PG.holderOf(_dbHooks.holders(port)), p = h && procs.find((x) => x.pid === h.pid); return p && PG.holderKind(p) !== 'container' && !ENG.isMachine(p.command) && !/docker-proxy|rootlesskit|slirp4netns|pasta/.test(p.command) ? { name: PG.isServer(p.command) ? 'a Postgres' : RD.isServer(p.command) ? 'a Redis' : plain(p.name) } : null; };
// advice that fits this computer, with what is known of the tool here. Text only: nothing is asked or changed for it
const goodSettings = (id, known = {}) => { try { return GUIDE.guide(id, { total: os.totalmem(), cpus: os.cpus().length, linux: IS_LINUX, ...known }); } catch (e) { console.error('guide', id, e.message); return null; } };
function dockerGuide(v, procs) {
  if (v.state !== 'running') return goodSettings('docker'); const run = v.list.filter((c) => c.state === 'running'), native = IS_LINUX && !/docker desktop/i.test(v.info.os);
  return goodSettings('docker', { kind: run.some((c) => /^kindest\/node[:@]/.test(c.image || '')), linux: native, vm: native ? null : v.info.mem, app: native ? '' : STK.docker.vmApp(v.info, procs)?.app || '', running: run.length, bare: run.filter((c) => !c.limit).length, noCheck: run.filter((c) => !c.health).length,
    open: run.filter((c) => c.ports.some((p) => (native ? /^(0\.0\.0\.0|::)$/.test(p.host) : openHere(p.port)))).map((c) => c.name) });
}
const javaGuide = (jvms, builds) => goodSettings('java', { heaps: (jvms || []).filter((j) => !j.unread && j.heap?.max > 0 && !/^(gradle|kotlin|maven|mvnd|ide|java-ls)/.test(j.kind || '')).map((j) => ({ name: j.name, max: j.heap.max })), helpers: (builds || []).map((b) => ({ name: b.name, xmx: b.xmx || '' })), debugOpen: (jvms || []).filter((j) => j.debugOpen).map((j) => j.name) });
const openHere = (port) => _dbHooks.holders(port).some((h) => /^(\*|0\.0\.0\.0|\[?::\]?)$/.test(h.host));
async function dockerCard(procs) {
  const vmProcs = procs.filter((p) => p.mine && p.group === 'Docker / VMs'), vms = vmProcs.filter((p) => /(^|\/)(com\.apple\.Virtualization\.VirtualMachine|qemu-system-\S+|krunkit|vfkit)(\s|$)/.test(p.command)).length;
  await _dbHooks.ports().catch(() => null);
  const v = await containers({ stats: true, df: true }), card = STK.docker.judge(v, { vmRss: vmProcs.reduce((a, p) => a + p.rss, 0), vms: Math.max(1, vms), linux: IS_LINUX, procs: vmProcs, home: HOME, held: hostHas(procs), open: openHere }), made = Date.now(); card.guide = dockerGuide(v, vmProcs);
  for (const { fix } of card.items) if (fix) { const c = fix.id.startsWith('stop:') ? v.list.find((x) => `stop:${x.id}` === fix.id) : null; NEXT_FIXES.set(`docker:${fix.id}`, () => doDocker(c ? 'stop' : fix.id, v, c, made)); }
  return card;
}
// the Java versions here and what the projects at hand ask for. A few small files; kept a minute
const JP = { t: 0, items: [] };
async function javaProjects() {
  if (Date.now() - JP.t < 60e3) return JP.items;
  const on = [...(snap?.services || []), ...(snap?.detected || [])], roots = new Map(); for (const d of [...on.map((s) => s.project || svcDir(s)), ...(snap?.claude || []).map((c) => c.cwd), ...(snap?.agents || []).map((c) => c.cwd)]) { const r = d && projectRoot(d); if (r && !roots.has(r) && roots.size < 20 && JDKS.isJavaProject(r)) roots.set(r, null); }
  const list = []; let git = null;
  for (const r of roots.keys()) {
    const j = (snap?.jvms || []).find((x) => x.server && on.some((s) => s.id === x.server && projectRoot(s.project || svcDir(s)) === r)), dumps = JDKS.dumps(r);
    if (dumps.length && (git ??= await defaultHasGit())) for (const d of dumps) { const x = await repoGit(r, ['check-ignore', '-q', '--', d.name], 5000), inside = x.ok || (await repoGit(r, ['rev-parse', '--is-inside-work-tree'], 5000)).ok; d.open = inside && !x.ok; }
    list.push({ name: plain(projectName(r)), wants: JDKS.wanted(r), compiled: j ? JDKS.compiled(r) : null, runs: j ? JDKS.major(j.version) : null, dumps });
  }
  JP.items = JDKS.judge(JDKS.installed(JDKS.places(HOME, IS_LINUX)), list, mbOrGb); JP.t = Date.now(); return JP.items;
}
// would one more of the biggest app fit? From what it really uses now, and only up to the level Brynfort calls critical
function roomFor() {
  const j = (snap?.jvms || []).filter((x) => x.server).sort((a, b) => b.rss - a.rss)[0], m = snap?.mem; if (!j || !(m?.freePct >= 0)) return null;
  const free = (m.total * m.freePct) / 100, left = (100 * (free - j.rss)) / m.total; return { lv: '', text: left >= config.thresholds.criticalFreePct ? `Another app the size of ${j.name} would likely fit.` : `Another app the size of ${j.name} would likely not fit.`, sub: `It uses ${mbOrGb(j.rss)}, and ${mbOrGb(free)} is available now. A new one can need more while it starts.` };
}
// ---------- Node (lib/node/, lib/stacks/node.js) ----------
// Which Node a dev server runs and which its project asks for: one lsof (Linux: none) when the servers changed, at most every 10 min otherwise
const NODEV = require('./lib/node/versions.js'), NV = { t: 0, key: '', items: [] };
const _nodeHooks = { exes: async (pids) => (IS_LINUX ? new Map(pids.flatMap((p) => { try { return [[p, fs.readlinkSync(`/proc/${p}/exe`)]]; } catch { return []; } })) : NODEV.exesOf((await run('lsof', ['-a', '-p', pids.join(','), '-d', 'txt', '-Fpn'], 5000)).out)) };
async function nodeVersions(on, procs) {
  const by = new Map((procs || []).map((p) => [p.pid, p])), list = on.slice(0, 12).map((s) => ({ s, pids: (s.pids || []).filter((x) => NODEK.runtimeOf(by.get(x)?.command) === 'Node').slice(0, 6) })).filter((x) => x.pids.length), pids = list.flatMap((x) => x.pids), key = pids.join();
  if (!pids.length) return []; if (NV.key === key && Date.now() - NV.t < 10 * 60e3) return NV.items;
  const exe = await _nodeHooks.exes(pids);
  NV.items = NODEV.judge(list.map(({ s, pids: l }) => { const vs = new Set(l.map((x) => exe.has(x) && NODEV.running(exe.get(x), by.get(x).born?.[0])).filter(Boolean)), dir = svcDir(s), root = s.project || projectRoot(dir) || dir; // two versions in one server: which one counts can't be told
    return { name: plain(s.name || s.id), runs: vs.size === 1 ? [...vs][0] : null, wants: NODEV.wanted(root, HOME) }; }));
  NV.t = Date.now(); NV.key = key; return NV.items;
}
const NODEK = require('./lib/node/kinds.js'), NODES = require('./lib/stacks/node.js');
async function nodeStack(procs, installed) {
  await _dbHooks.ports().catch(() => null);
  const all = [...(snap?.services || []), ...(snap?.detected || [])], more = { held: portCache.held, total: os.totalmem(), self: process.pid };
  more.versions = await nodeVersions(NODES.look(all, procs, more).run, procs).catch(() => []);
  return { guide: goodSettings('node', NODES.guideFacts(all, procs, more)), ...killFixes(STK.idx.nodeCard(all, procs, installed, more), procs || []) };
}
async function kubeCard(procs) {
  await _dbHooks.ports().catch(() => null); const d = await KUBE.look({ home: HOME, vars: process.env, procs, held: (port) => _dbHooks.holders(port) }), card = STK.kube.judge(d);
  card.guide = goodSettings('kube', { kind: d.at?.ok ? d.at.kind : '', context: d.at?.ok ? d.at.context : '', open: d.at?.ok && d.at.at.how === 'loopback' ? openHere(d.at.at.port) : null, ...card.known }); delete card.known; return card;
}
const MOB = { t: 0, runtimes: null, gone: null }, _mobHooks = { run: (c, a, ms) => run(c, a, ms), adb: () => { const f = bin('adb'); return f && !PG.fileProblem(f, undefined, /^adb$/) ? f : null; }, list: () => psList().catch(() => []), held: async (now) => { await ports(now).catch(() => null); return portCache.held || {}; }, alive, xcode: () => xcodeHere() };
const xcodeHere = () => { try { return !IS_LINUX && fs.readdirSync('/Applications').some((n) => /^Xcode([-_ ]?(\d[\w.-]*|beta[\w.-]*))?\.app$/i.test(n)); } catch { return false; } };
// ---------- Python, and AI models on this computer (lib/stacks/python.js, localai.js) ----------
// Only while the Stacks page is open: "footprint" once for those the sampler didn't ask about, one lsof for folders not known yet,
// and one GET to an Ollama that runs here. Nothing at all when no such program runs.
const PYJ = require('./lib/python/jobs.js'), APPLE = process.platform === 'darwin' && process.arch === 'arm64';
const _pyHooks = { foot: async (pids) => parseFootprints((await run('/usr/bin/footprint', pids.flatMap((pid) => ['-p', String(pid)]), 5000)).out), ollama: getOllama, linux: IS_LINUX };
// ps leaves out memory macOS squeezed or gave to the graphics chip: the bigger of the two numbers counts
async function realPy(procs) {
  const own = procs.filter((p) => p.mine && (PYJ.isPy(p.command) || STK.localai.programOf(p.command))), ids = new Set(own.map((p) => p.pid)), ask = own.length ? procs.filter((p) => p.mine && (ids.has(p.pid) || ids.has(p.ppid)) && !VM_FOOT.has(p.pid)).sort((a, b) => b.rss - a.rss).slice(0, 60) : [];
  if (_pyHooks.linux || !ask.length) return procs; const got = await _pyHooks.foot(ask.map((p) => p.pid)).catch(() => new Map());
  return procs.map((p) => (got.get(p.pid) > p.rss ? { ...p, rss: got.get(p.pid) } : p));
}
const portsKnown = () => (portCache.held && Object.keys(portCache.held).length ? PYJ.reach(portCache.held) : null);
const pyQuiet = (pids) => PYJ.quiet(pids, (pid) => LAST_ACTIVE.get(pid) ?? null, (pid) => SEEN_ACTIVE.has(pid), SYS_HIST.map((h) => h.t), Date.now());
// Looks again right before the stop: work seen now, or not watched long enough, leaves it alone
async function stopKernel(was) {
  const list = await _stopHooks.list(), tree = PYJ.jobs(list).find((j) => j.p.pid === was.pid)?.tree; if (!tree) return { ok: false, msg: 'That kernel isn\'t running any more.' };
  if (list.some((p) => tree.includes(p.pid) && p.cpu > 2) || !(pyQuiet(tree)?.min >= STK.python.QUIET)) return { ok: false, msg: 'It may be working, so it was left alone.' };
  return (await stopIfSame(was)) ? { ok: true, msg: `Stopped kernel ${was.pid}.` } : { ok: false, msg: 'That kernel isn\'t running any more.' };
}
async function pythonCard(procs, caches, installed) {
  const list = PYJ.jobs(procs).filter((j) => j.kind !== 'mlx'); if (list.length) { await _dbHooks.ports().catch(() => null); await cwds(list.map((j) => j.p.pid)).catch(() => null); } const at = portsKnown();
  const folder = (pid) => { const d = cwdMap[pid]; return !d || d === '/' || d === HOME ? '' : plain(path.basename(d), 40); }, card = STK.python.judge({ procs: procs.length ? procs : null, caches, installed, total: os.totalmem(), quiet: pyQuiet, folder, at, apple: APPLE });
  for (const { fix } of card.items) { const p = fix && procs.find((x) => `kill:${x.pid}` === fix.id); if (p) NEXT_FIXES.set(`python:${fix.id}`, () => stopKernel(p)); }
  const nb = list.filter((j) => j.kind === 'notebook'), dbg = list.filter((j) => j.debug || j.debuggers), open = (l, f) => (at && l.length ? { running: true, open: [...new Set(l.flatMap(f))] } : null);
  card.guide = goodSettings('python', { kernels: list.filter((j) => j.kind === 'kernel').length, cull: Math.max(0, ...nb.map((j) => +(j.p.command.match(/cull_idle_timeout=(\d+)/) || [])[1] || 0)), tests: Math.max(0, ...list.map((j) => j.tests?.length || 0)),
    jupyter: nb.every((j) => at?.has(j.p.pid)) ? open(nb, (j) => at.get(j.p.pid).open) : null, debug: open(dbg, (j) => PYJ.debugPorts(j, at)) });
  return card;
}
// GET /api/ps of the Ollama that listens here: read only, 1.5 s, no prompt in it. Always to this computer, never to an address from a setting
function getOllama(port) {
  return new Promise((res) => {
    let out = '', done = false; const end = (v) => { if (done) return; done = true; clearTimeout(t); q.destroy(); res(v); }, t = setTimeout(() => end(null), 1500);
    const q = http.get({ host: '127.0.0.1', port, path: '/api/ps', agent: false, headers: { accept: 'application/json' } }, (r) => { if (r.statusCode !== 200) return end(null); r.setEncoding('utf8'); r.on('data', (d) => { out += d; if (out.length > 256 * 1024) end(null); }); r.on('end', () => end(out)); r.on('error', () => end(null)); }); q.on('error', () => end(null));
  });
}
async function localaiCard(procs, installed) {
  const groups = STK.localai.programs(procs), serve = STK.localai.serveOf(procs); if (groups.length) await _dbHooks.ports().catch(() => null); const at = portsKnown();
  const port = serve && Object.entries(portCache.held || {}).find(([, l]) => l.some((h) => h.pid === serve.pid && /^(127\.0\.0\.1|\*|0\.0\.0\.0|::)$/.test(h.host)))?.[0], hidden = ROLES.stackPrefs(config.roles, config.stacks).localai === 'hide';
  const text = port && !hidden ? await _pyHooks.ollama(+port).catch(() => null) : null, loaded = text == null ? null : STK.localai.readPs(text); for (const m of loaded || []) m.name = plain(m.name);
  const card = STK.localai.judge({ procs: procs.length ? procs : null, loaded, total: os.totalmem(), at, apple: APPLE, installed }), pids = groups.flatMap((g) => g.all.map((p) => p.pid)).filter((pid) => at?.has(pid));
  card.guide = goodSettings('localai', { running: pids, loaded, open: pids.length ? [...new Set(pids.flatMap((pid) => at.get(pid).open))] : null }); return card;
}
async function mobileCard(procs) {
  const M = STK.mobile, xcode = _mobHooks.xcode(), adb = !!bin('adb'), android = fs.existsSync(path.join(HOME, '.android')) || adb, ask = async (a, ms) => { const r = await _mobHooks.run('xcrun', a, ms); return r.ok ? r.out : null; };
  // xcrun without Xcode can open an install dialog: only ask when Xcode is there. What is installed is kept 10 minutes
  const booted = !procs.some((p) => p.mine && /CoreSimulator\/Devices\//.test(p.command)) ? [] : xcode ? M.parseBooted(await ask(MACT.BOOTED, 6000)) : null;
  if (xcode && Date.now() - MOB.t > 10 * 60e3) { const [r, g] = await Promise.all([ask(MACT.RUNTIMES, 10000), ask(MACT.GONE, 6000)]); Object.assign(MOB, { t: Date.now() - (r && g ? 0 : 9 * 60e3), runtimes: M.parseRuntimes(r), gone: M.parseGone(g) }); }
  const emus = procs.filter((p) => p.mine).map((p) => ({ p, e: M.emulatorOf(p.command) })).filter((x) => x.e), avdRam = {}, held = await _mobHooks.held(), reach = emus.length > 0 && !!_mobHooks.adb();
  for (const { e } of emus) try { avdRam[e.name] = M.ramOf(fs.readFileSync(path.join(HOME, '.android/avd', e.name + '.avd', 'config.ini'), 'utf8')); } catch {}
  const jvms = snap?.jvms || [], open = M.adbOpen(procs, held), card = M.judge({ procs, booted, runtimes: xcode ? MOB.runtimes : [], gone: xcode ? MOB.gone : [], avdRam, xcode, android, adbOpen: open, total: os.totalmem(), caches: cacheCache.list || [], elsewhere: new Set(jvms.map((j) => j.pid)), close: new Set(reach ? emus.filter((x) => M.consolePort(x.p.pid, held)).map((x) => x.p.pid) : []) });
  card.guide = goodSettings('mobile', { ...(xcode || android ? { xcode, android } : {}), emulators: emus.map(({ e }) => ({ ...e, ram: e.ram || avdRam[e.name] })), on: booted ? booted.length + emus.length : null, adb: open, runtimes: xcode ? MOB.runtimes : null, studioHeap: jvms.find((j) => !j.unread && procs.some((p) => p.pid === j.pid && M.isStudio(p.command)))?.heap?.max });
  for (const { fix } of card.items) if (fix) { const [what, id] = fix.id.split(':'), e = what === 'emu-close' && emus.find((x) => x.p.pid === +id), on = (booted || []).map((d) => d.udid), gone = (MOB.gone || []).map((d) => d.udid);
    NEXT_FIXES.set(`mobile:${fix.id}`, e ? () => MACT.closeEmulator(_mobHooks, e.p) : what === 'sim-delete-unavailable' ? () => { MOB.t = 0; return MACT.removeGone(_mobHooks, gone); } : () => MACT.shutdown(_mobHooks, what === 'sim-shutdown-all' ? on : [id])); }
  return card;
}
function killFixes(card, procs) {
  for (const it of card.items) {
    const m = it.fix && it.fix.id.match(/^kill:(\d+)$/);
    const p = m && procs.find((x) => x.pid === +m[1]);
    if (p) NEXT_FIXES.set(`${card.id}:${it.fix.id}`, async () => (await stopIfSame(p)) ? { ok: true, msg: `Stopped ${p.pid}.` } : { ok: false, msg: 'That process isn\'t running any more.' });
  }
  return card;
}
// Go, Rust and C++: which folder a language server works in (one lsof for each new one), where a Delve debugger listens, and how
// big Go's downloaded modules are (one du an hour, in the background: the number is there at the next look)
const MODS = { t: 0, size: null };
function goModules(dir) {
  if (Date.now() - MODS.t > 3600e3) { MODS.t = Date.now(); run('du', ['-sk', dir], 60000).then((r) => { const k = +(r.out.split(/\s/)[0] || 0); MODS.size = r.ok && k > 0 ? k * 1024 : null; }).catch(() => { MODS.size = null; }); }
  return MODS.size;
}
async function gorustCard(procs, cachesNow, has) {
  const { servers, builds, debuggers } = GOP.look(procs), pids = servers.flatMap((s) => s.main.map((p) => p.pid)), opens = {}, dirs = {}, dir = process.env.GOMODCACHE || path.join((process.env.GOPATH || '').split(':')[0] || path.join(HOME, 'go'), 'pkg/mod'), gopath = fs.existsSync(dir);
  if (pids.length) { await cwds(pids).catch(() => {}); for (const p of pids) if (cwdMap[p] && cwdMap[p] !== '/' && cwdMap[p] !== HOME) dirs[p] = cwdMap[p]; }
  if (debuggers.length) { const map = await _dbHooks.ports().catch(() => ({})); for (const p of debuggers) if (map[p.pid]) opens[p.pid] = map[p.pid].filter((port) => _dbHooks.holders(port).some((h) => h.pid === p.pid && !GOP.isPrivate(h.host))); }
  const card = STK.gorust.judge({ procs: procs.length ? procs : null, caches: cachesNow, measured: cacheCache.t > 0, gopath, mods: gopath ? goModules(dir) : null, go: !!has('go'), installed: has('go', 'cargo', 'rustc', '~/.cargo'), dirs, opens, total: os.totalmem() });
  card.guide = goodSettings('gorust', { ...(procs.length ? { gopls: servers.find((s) => s.name === 'gopls')?.main.length || 0 } : {}), debugOpen: debuggers.length && debuggers.every((p) => opens[p.pid]) ? debuggers.flatMap((p) => opens[p.pid]) : null, cpp: builds.some((b) => b.lang === 'C') || servers.some((s) => s.name === 'clangd') });
  return card;
}
async function stacksView(force) {
  if (!force && STACKS.view && Date.now() - STACKS.t < 15000) return STACKS.view;
  if (STACKS.busy) return STACKS.busy;
  STACKS.busy = (async () => {
    NEXT_FIXES.clear();
    const procs = LAST_PS.length ? LAST_PS : await psList(), cachesNow = cacheCache.list || [];
    if (!cacheCache.t) caches().catch(() => {}); // disk numbers come from the Caches scan: start one for the next look
    const has = (...xs) => xs.some((x) => (x.startsWith('/') || x.startsWith('~') ? fs.existsSync(x.replace(/^~/, HOME)) : bin(x)));
    const real = realPy(procs); // for the two cards below
    const jdks = ['/Library/Java/JavaVirtualMachines', path.join(HOME, 'Library/Java/JavaVirtualMachines'), '/usr/lib/jvm'].some((d) => { try { return fs.readdirSync(d).length > 0; } catch { return false; } });
    const safe = async (id, fn) => { try { return await fn(); } catch (e) { console.error('stack', id, e.message); return { id, name: STK.idx.LIST.find((x) => x.id === id).name, found: false, lv: '', say: 'Brynfort couldn\'t read this one.', ro: [], items: [] }; } };
    const cards = await Promise.all([
      safe('java', async () => { const more = await javaProjects().catch(() => []), room = roomFor(), builds = snap?.builds || []; for (const x of builds) if (x.state === 'quiet') NEXT_FIXES.set(`java:helper:${x.pid}`, () => stopHelper(x.pid)); return { guide: javaGuide(snap?.jvms, builds), ...STK.idx.javaCard(snap?.jvms, jdks || has('mvn', 'gradle'), builds, BUILDS.whySeveral(builds), [...more, ...(room ? [room] : [])]) }; }),
      safe('node', () => nodeStack(procs.length ? procs : null, has('node', 'bun', 'deno'))),
      safe('python', async () => pythonCard(await real, cachesNow, has('uv', 'pip3', 'pip', 'poetry', 'conda', 'jupyter', '~/.pyenv', '~/miniconda3', '~/anaconda3', '~/.cache/huggingface', '~/Library/Caches/pip'))),
      safe('localai', async () => localaiCard(await real, has('ollama', 'llama-server', 'lms', '/Applications/Ollama.app', '/Applications/LM Studio.app', '~/.ollama', '~/.lmstudio'))),
      safe('docker', () => dockerCard(procs)), safe('kube', () => kubeCard(procs)), safe('mobile', () => mobileCard(procs)),
      safe('gorust', async () => killFixes(await gorustCard(procs, cachesNow, has), procs)),
    ]);
    const prefs = ROLES.stackPrefs(config.roles, config.stacks); // the role's stacks show, unless hidden by hand
    const view = { t: Date.now(), prefs, cachesMeasured: cacheCache.t > 0, cards: cards.filter((c) => STK.idx.shown(c, prefs)), others: cards.filter((c) => !STK.idx.shown(c, prefs)).map((c) => ({ id: c.id, name: c.name, found: c.found })) };
    STACK_FIXES.clear(); for (const [k, fn] of NEXT_FIXES) STACK_FIXES.set(k, fn);
    STACKS = { t: Date.now(), view, busy: null };
    return view;
  })().finally(() => { STACKS.busy = null; });
  return STACKS.busy;
}
async function stackFix(stack, fix) {
  const fn = STACK_FIXES.get(`${String(stack)}:${String(fix)}`);
  if (!fn) return { ok: false, msg: 'That fix is no longer offered. The page will refresh.' };
  STACK_FIXES.delete(`${stack}:${fix}`);
  const r = await fn(); STACKS.t = 0; return r;
}

// ---------- the weekly report (lib/weekly.js) ----------
// A per-day log in data/days.json (memory levels, the guard, alerts), saved every 5 min; the report reads it with
// crashes (EVENTS) and command costs. Monday after 9:00 one notification sums up the week (config.weeklyReport).
const WEEK = require('./lib/weekly.js');
const DAYS_FILE = path.join(DATA_DIR, 'days.json');
let DSTORE = null, DSAVED = 0, WCACHE = null;
const loadDays = () => { if (DSTORE) return DSTORE; try { DSTORE = WEEK.clean(JSON.parse(fs.readFileSync(DAYS_FILE, 'utf8'))); } catch { DSTORE = WEEK.empty(); } return DSTORE; };
const resetDays = () => { DSTORE = WEEK.empty(); WCACHE = null; try { fs.rmSync(DAYS_FILE, { force: true }); } catch {} };
function saveDays() {
  try { const tmp = `${DAYS_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(DSTORE)); fs.renameSync(tmp, DAYS_FILE); } catch {}
}
function weekReport(now = Date.now()) {
  if (WCACHE && now - WCACHE.t < 60000) return WCACHE.r;
  const r = WEEK.report(loadDays(), now, { costs: loadCosts(), events: EVENTS });
  WCACHE = { t: now, r }; return r;
}
// for the sampler, like safePatterns: a problem here never stops it
function safeWeek(s, now) {
  try {
    const st = loadDays();
    WEEK.tick(st, now, level(s), s.mem.freePct, 5);
    if (now - DSAVED > 5 * 60000) { DSAVED = now; WEEK.trim(st, now); saveDays(); }
    if (config.weeklyReport !== false && config.notify && WEEK.noticeDue(st, now)) {
      st.lastNotice = now; saveDays(); WCACHE = null;
      notify(WEEK.noticeText(weekReport(now)));
    }
    return weekReport(now);
  } catch (e) { console.error('weekly:', e.message); return null; }
}
const weekNote = (fn) => { try { fn(loadDays(), Date.now()); WCACHE = null; } catch {} };
// what Brynfort keeps about a command never holds the keys or passwords in it (SECRETS.redact, before anything is cut)
function recordBlocked(e) {
  e.cmd = SECRETS.redact(e.cmd);
  BLOCKED.push(e);
  helped(e.kind === 'security' ? 'security' : 'held', `${e.agent || 'An agent'}: ${e.kind === 'security' ? e.reason : e.what || 'a heavy command'}`);
  weekNote((st, t) => (e.kind === 'security' ? WEEK.count(st, t, 'security') : WEEK.held(st, t, COSTS.keyOf(e.cmd)?.key, !!e.asked)));
}
function patternsSummary(s, now = Date.now()) {
  const v = patternsView(s, now);
  return { days: v.days, minDays: v.minDays, unusual: v.unusual, suggestions: v.limits.length + v.profiles.length };
}
function applyLimit(id, mb) {
  const svc = config.services.find((x) => x.id === String(id));
  if (!svc) return { ok: false, msg: 'That server is not saved any more.' };
  if (typeof mb !== 'number' || !Number.isInteger(mb) || mb < 256 || mb > 32768) return { ok: false, msg: 'A limit must be a whole number from 256 to 32768 MB.' };
  const was = svc.capMb; svc.capMb = mb; saveConfig();
  return { ok: true, msg: `${svc.name || svc.id}: limit ${was} → ${mb} MB. It applies on the next start.` };
}
function saveProfile(services, name) {
  const ids = [...new Set((Array.isArray(services) ? services : []).map(String))];
  if (ids.length < 2 || ids.some((id) => !config.services.some((x) => x.id === id))) return { ok: false, msg: 'Those servers are not all saved.' };
  const key = [...ids].sort().join('|');
  if ((config.profiles || []).some((p) => [...p.services].sort().join('|') === key)) return { ok: false, msg: 'You already have a profile with exactly those servers.' };
  const nm = String(name || '').trim().slice(0, 60) || ids.map((id) => config.services.find((x) => x.id === id).name || id).join(' + ');
  config.profiles = [...(config.profiles || []), { id: 'p-' + crypto.randomBytes(3).toString('hex'), name: nm, services: ids }];
  saveConfig();
  return { ok: true, msg: `Saved the profile "${nm}".` };
}

// ---------- smarter, step 2: why memory got tight ----------
// Each saved history point also keeps the biggest apps and the running servers (names and MB only). From those,
// lib/explain.js finds the tight stretches of the last 24 hours and what started or grew before them; crashes get a
// "why" the same way. It explains only; any fix is still the person's click.
const EXPLAIN = require('./lib/explain.js');
// the app group most of a server's memory is in (its launcher, npm say, is usually a small part)
function mainGroup(tree) {
  const by = {}; for (const p of tree) by[p.group] = (by[p.group] || 0) + p.rss;
  return Object.entries(by).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}
function historyExtras(s) {
  const toMB = (b) => Math.round((b || 0) / MB);
  const top = (s.groups || []).filter((g) => g.rss > 0).sort((a, b) => b.rss - a.rss).slice(0, 8).map((g) => [g.name, toMB(g.rss)]);
  // keyed like step 1 (svc:<id>, or the project path), so two servers both called "web" stay apart
  const srv = [...(s.services || []), ...(s.detected || [])].filter((x) => x.running && x.rss > 0)
    .map((x) => [patKey(x), x.name || x.label || x.id, toMB(x.rss), x.memGroup || null]);
  return { top, srv };
}
// what step 1 learned is normal for a server, by the same key
function explainOpts(now) {
  let store = null; try { store = loadPatterns(); } catch {}
  return { baseline: (k) => (store ? PAT.baseline(store, k, now) : null), warnFreePct: config.thresholds.warnFreePct };
}
function explainView(points, now = Date.now(), extra = {}) {
  const pts = points.filter((p) => now - p.t <= DAY), opts = { ...explainOpts(now), ...extra };
  const eps = EXPLAIN.episodes(pts, opts).reverse().slice(0, 8);
  return { warnFreePct: opts.warnFreePct, episodes: eps.map((e) => ({ from: e.from, to: e.to, minFree: e.minFree, ...EXPLAIN.explain(pts, e, opts) })) };
}
const whyAt = (points, t) => EXPLAIN.explainAt(points, t, explainOpts(t));

// ---------- project packages: node_modules across your projects ----------
// Found on demand (the Disk page), never in the sampler: projects below the home folder with a package.json next to
// their node_modules. Removing goes through the disk map's own checks and remove (removeDiskItem), so the rules are
// the same everywhere: only a package folder next to its package.json, never an app's or a version manager's, never
// while that project's server runs.
const PKG = require('./lib/packages.js');
const PKG_SKIP = new Set(['node_modules', 'Library', 'Applications', 'Pictures', 'Music', 'Movies', 'Public', 'vendor', 'Pods', 'dist', 'build', 'target']);
let PKG_CACHE = { t: 0, view: null }, PKG_RUN = null, DUP_RUN = null;
const TOP_SKIP_TCC = ['Desktop', 'Documents', 'Downloads'];
const WHOLE_FOLDERS = new Set(['Desktop', 'Documents', 'Downloads']); // a stray package.json in one of these
const readJson = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const mtimeOf = async (f) => { try { return (await fs.promises.stat(f)).mtimeMs; } catch { return 0; } };
// when a project was last worked on: folder times change only when files are added or removed, so also look at git,
// the dev server's and the installer's own files, and a bounded look at the source files
async function lastUsedOf(dir, ents, whole) {
  const pkgFile = /^(package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
  let t = 0;
  for (const e of ents) if (e.name !== 'node_modules' && e.name !== '.DS_Store' && (!whole || pkgFile.test(e.name))) t = Math.max(t, await mtimeOf(path.join(dir, e.name)));
  if (whole) return t;
  for (const f of ['.git/index', '.git/HEAD', '.git/logs/HEAD', 'node_modules/.vite', 'node_modules/.cache', 'node_modules/.package-lock.json', 'node_modules/.modules.yaml', '.next', 'dist'])
    t = Math.max(t, await mtimeOf(path.join(dir, f)));
  let budget = 400; // files looked at in the source folders, at most
  const look = async (d, depth) => {
    let es; try { es = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (budget-- <= 0) return;
      const f = path.join(d, e.name);
      if (e.name.startsWith('.')) continue; // .DS_Store and friends change when Finder looks, not when you work
      if (e.isFile()) t = Math.max(t, await mtimeOf(f));
      else if (e.isDirectory() && depth < 3 && !e.name.startsWith('.') && e.name !== 'node_modules') await look(f, depth + 1);
    }
  };
  for (const src of ['src', 'app', 'pages', 'lib', 'components']) if (ents.some((e) => e.name === src && e.isDirectory())) await look(path.join(dir, src), 1);
  return t;
}
// a workspace member (no lockfile of its own) restores from the workspace root
async function workspaceOf(dir, root) {
  for (let d = path.dirname(dir); d.startsWith(root + path.sep) || d === root; d = path.dirname(d)) {
    let names; try { names = await fs.promises.readdir(d); } catch { continue; }
    if (names.includes('pnpm-workspace.yaml') || (names.includes('package.json') && (await readJson(path.join(d, 'package.json')))?.workspaces)) return { workspaceRoot: d, rootFiles: names };
    if (d === root) break;
  }
  return null;
}
async function findPackageProjects(root = DISK_HOME) {
  const found = [], skip = _diskHooks.mustAsk() ? new Set(TOP_SKIP_TCC) : new Set(), homeDev = _diskHooks.devOf(root);
  const notMeasured = [...skip].filter((n) => fs.existsSync(path.join(root, n))).sort();
  const walk = async (dir, depth) => {
    let ents; try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    const names = ents.map((e) => e.name);
    if (depth > 0 && names.includes('package.json') && ents.some((e) => e.name === 'node_modules' && e.isDirectory())) {
      const whole = path.dirname(dir) === root && WHOLE_FOLDERS.has(path.basename(dir));
      const pkg = await readJson(path.join(dir, 'package.json'));
      let nvmrc = null; try { nvmrc = (await fs.promises.readFile(path.join(dir, '.nvmrc'), 'utf8')).trim().slice(0, 20); } catch {}
      const hasLock = names.some((n) => /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(n));
      found.push({ dir, files: names, lastUsed: await lastUsedOf(dir, ents, whole), pnpm: names.includes('node_modules') && fs.existsSync(path.join(dir, 'node_modules', '.pnpm')),
        ...PKG.managerOf(names, { pkg, nvmrc, ...(hasLock ? {} : await workspaceOf(dir, root)) }) });
    }
    if (depth >= 6) return;
    for (const e of ents) {
      if (!e.isDirectory() || e.name.startsWith('.') || PKG_SKIP.has(e.name) || e.name.endsWith('.app')) continue;
      if (depth === 0 && skip.has(e.name)) continue; // macOS would ask (or refuse) without Full Disk Access
      const sub = path.join(dir, e.name);
      if (_diskHooks.devOf(sub) !== homeDev) continue; // another disk mounted in home (a network share, say)
      await walk(sub, depth + 1);
    }
  };
  await walk(root, 0);
  return { found, notMeasured };
}
// one scan at a time: a second request while one runs gets the same answer
function packagesView(force) {
  if (!force && PKG_CACHE.view && Date.now() - PKG_CACHE.t < 10 * 60000) return Promise.resolve(PKG_CACHE.view);
  if (PKG_RUN) return PKG_RUN;
  PKG_RUN = (async () => {
    const ctx = diskCtx(), { found, notMeasured } = await findPackageProjects();
    const list = [];
    for (const p of found) {
      const nm = path.join(p.dir, 'node_modules');
      if (DM.actionFor({ path: nm, name: 'node_modules', size: 0, children: [] }, ctx) !== 'delete') continue; // not one Brynfort may remove
      const size = +((await run('du', ['-skx', nm], 60000)).out.split(/\s/)[0] || 0) * 1024;
      list.push({ ...p, path: nm, size, blocked: DM.removeProblem(nm, 'delete', ctx), label: '~' + path.sep + path.relative(DISK_HOME, p.dir) });
    }
    const v = PKG.judge(list.filter((p) => p.size > 0), Date.now());
    for (const p of v.projects) delete p.files;
    v.notMeasured = notMeasured;
    PKG_CACHE = { t: Date.now(), view: v };
    return v;
  })().finally(() => { PKG_RUN = null; });
  return PKG_RUN;
}
async function removePackages(p) {
  if (typeof p !== 'string' || path.basename(p) !== 'node_modules') return { ok: false, msg: 'Only a node_modules folder can be removed here.' };
  if (path.dirname(p).split(path.sep).some((x) => x === 'node_modules' || x === '.pnpm')) return { ok: false, msg: "That node_modules is inside another one: remove the project's own node_modules instead." };
  const r = await removeDiskItem(p, 'delete');
  if (r.ok && PKG_CACHE.view) {
    const v = PKG_CACHE.view, hit = v.projects.find((x) => x.path === p);
    if (hit) r.msg = `Removed node_modules in ${hit.label} (${mbOrGb(hit.size)}). To get it back: ${hit.restore}`;
    PKG_CACHE.view = { ...PKG.judge(v.projects.filter((x) => x.path !== p), Date.now()), notMeasured: v.notMeasured };
  }
  return r;
}
// on demand only: reads each package's package.json and measures the ones stored more than once
function packageDuplicates() {
  if (!DUP_RUN) DUP_RUN = countDuplicates().finally(() => { DUP_RUN = null; });
  return DUP_RUN;
}
async function countDuplicates() {
  const v = await packagesView(true); // asked for now: look again
  const per = [];
  const sizeOf = async (d) => { let t = 0; const st = [d]; while (st.length) { const x = st.pop(); let es; try { es = await fs.promises.readdir(x, { withFileTypes: true }); } catch { continue; } for (const e of es) { const f = path.join(x, e.name); if (e.isDirectory()) st.push(f); else if (e.isFile()) try { t += (await fs.promises.stat(f)).blocks * 512; } catch {} } } return t; };
  for (const p of v.projects) {
    const pkgs = [];
    const read = async (d) => {
      let es; try { es = await fs.promises.readdir(d); } catch { return; }
      for (const n of es) {
        if (n.startsWith('.')) continue;
        const q = path.join(d, n);
        if (n.startsWith('@')) { await read(q); continue; }
        try { const j = JSON.parse(await fs.promises.readFile(path.join(q, 'package.json'), 'utf8')); if (j.name && j.version) pkgs.push([`${j.name}@${j.version}`, q]); } catch {}
      }
    };
    await read(p.path);
    per.push({ dir: p.dir, pnpm: p.pnpm, pkgs });
  }
  const count = new Map(); for (const { pkgs } of per) for (const [k] of pkgs) count.set(k, (count.get(k) || 0) + 1);
  const bytes = new Map(); // measure one copy of each that appears more than once
  for (const { pkgs } of per) for (const [k, q] of pkgs) if (count.get(k) > 1 && !bytes.has(k)) bytes.set(k, await sizeOf(q));
  return PKG.duplicates(per.map(({ dir, pnpm, pkgs }) => ({ dir, pnpm, pkgs: pkgs.map(([k]) => [k, bytes.get(k) || 0]) })));
}

// ---------- crash reports ----------
let EVENTS = readJsonl(EVENTS_FILE).slice(-100);
const saveEvents = () => replaceFile(EVENTS_FILE, EVENTS.map((x) => JSON.stringify(x) + '\n').join(''));
{ // the last lines of a server's log, saved by a version that didn't hide keys in them
  const was = JSON.stringify(EVENTS);
  for (const e of EVENTS) if (Array.isArray(e.logTail)) e.logTail = SECRETS.redact(e.logTail.join('\n')).split('\n');
  if (JSON.stringify(EVENTS) !== was) saveEvents();
}
function addEvent(e) {
  if (e.likely && !e.why) try { const w = whyAt(HIST24, e.t); if (w.causes.length) e.why = w; } catch {} // what led up to it
  EVENTS.push(e); if (EVENTS.length > 100) EVENTS = EVENTS.slice(-100);
  saveEvents();
}
function sessionFor(cwd, before) {
  if (!cwd) return null;
  const dir = path.join(CLAUDE_PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  let best = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      const m = fs.statSync(path.join(dir, f)).mtimeMs;
      if (m <= before + 60000 && (!best || m > best.m)) best = { id: f.slice(0, -6), m };
    }
  } catch {}
  return best && resumeCmd(cwd, best.id);
}
function detectExits(prev, cur) {
  const now = cur.t;
  const lv = level(prev);
  const tight = lv !== 'ok';
  const context = {
    memFreePct: prev.mem.freePct, memUsed: prev.mem.used, minutesLeft: prev.forecast.minutesLeft,
    top: prev.top.slice(0, 8).map((p) => ({ name: p.name, group: p.group, rss: p.rss })),
    running: prev.services.filter((x) => x.running).map((x) => x.name),
    claudeCount: prev.claude.length, claudeRss: prev.claude.reduce((a, c) => a + c.rss, 0),
  };
  const curClaude = new Set(cur.claude.map((c) => c.pid));
  for (const c of prev.claude) {
    if (curClaude.has(c.pid)) continue;
    if (recentKills.has(c.pid)) continue; // stopped from Brynfort
    const big = c.rss > 1.5 * GB;
    const ev = { t: now, kind: 'claude', pid: c.pid, title: `Claude session ended (${short(c.cwd)})`, cwd: c.cwd, rss: c.rss, growth: c.growth,
      likely: tight || big, reason: tight ? `memory was ${lv === 'bad' ? 'critical' : 'tight'} (${prev.mem.freePct}% free)` : big ? `the session was using ${gb(c.rss)}` : 'memory was fine, probably closed normally',
      resume: sessionFor(c.cwd, now), ...context };
    checkJetsam(ev);
  }
  for (const s of prev.services) {
    const now2 = cur.services.find((x) => x.id === s.id);
    const wasUp = s.running || s.managed, isUp = now2 && (now2.running || now2.starting || now2.managed);
    if (!wasUp || isUp) continue;
    if (recentStops[s.id] && now - recentStops[s.id] < 120000) continue;
    let logTail = [], full = '';
    try {
      const f = path.join(LOG_DIR, s.id + '.log'), size = fs.statSync(f).size; let text = full = readChunk(f, Math.max(0, size - 16000), 16000); text = text.slice(-4000);
      if (size > 4000) text = text.slice(text.indexOf('\n') + 1); // the first line is only the end of one: a key's name may be missing
      logTail = SECRETS.redact(text).split('\n').filter((l) => l.trim()).slice(-8);
    } catch {}
    const ev = { t: now, kind: 'service', id: s.id, title: `${s.name} ${s.running ? 'stopped unexpectedly' : 'failed to start'}`, rss: s.rss, growth: s.growth, logTail,
      ...require('./lib/node/crash.js').why(s, { tight, freePct: prev.mem.freePct, text: full, size: mbOrGb }), ...context };
    checkJetsam(ev);
  }
}
// Ask macOS whether it killed anything for memory in the last few minutes, then store the event.
async function checkJetsam(ev) {
  if (IS_LINUX) return checkOomKiller(ev);
  const r = await run('log', ['show', '--last', '4m', '--style', 'compact', '--predicate',
    '(process == "kernel" AND eventMessage CONTAINS[c] "memorystatus") OR eventMessage CONTAINS[c] "jetsam"'], 25000);
  const lines = r.out.split('\n').filter((l) => /kill|jetsam/i.test(l)).slice(-15);
  ev.macosKills = lines.map((l) => l.slice(0, 260));
  if (lines.some((l) => l.includes(`[${ev.pid}]`) || l.includes(`pid ${ev.pid}`) || l.includes(` ${ev.pid} `))) { ev.likely = true; ev.reason = 'macOS killed it to free memory'; }
  if (ev.kind === 'claude' && !ev.likely) return; // a normal close: don't clutter the list
  addEvent(ev);
  if (ev.likely) notify(`${ev.title}: ${ev.reason}.${ev.why?.summary ? ` Likely: ${ev.why.summary}.` : ''}${ev.resume ? ' Resume command is in Brynfort → What crashed.' : ''}`, ev.resume ? [{ kind: 'copy', label: 'Copy resume command', text: ev.resume }] : []);
}

// Linux: did the kernel's OOM killer take it? (journalctl -k, else dmesg; both may need the systemd-journal/adm group)
async function checkOomKiller(ev) {
  let r = await run('journalctl', ['-k', '-q', '--no-pager', '--since', '-4min'], 15000);
  if (!r.ok || !r.out.trim()) r = await run('dmesg', ['--since', '-4min'], 5000);
  const kills = LINUX.parseOomKills(r.out || '');
  ev.macosKills = kills.map((k) => k.line);
  if (kills.some((k) => k.pid === ev.pid)) { ev.likely = true; ev.reason = 'Linux (OOM killer) killed it to free memory'; }
  if (ev.kind === 'claude' && !ev.likely) return;
  addEvent(ev);
  if (ev.likely) notify(`${ev.title}: ${ev.reason}.${ev.why?.summary ? ` Likely: ${ev.why.summary}.` : ''}${ev.resume ? ' Resume command is in Brynfort → What crashed.' : ''}`, ev.resume ? [{ kind: 'copy', label: 'Copy resume command', text: ev.resume }] : []);
}

// ---------- restart a dev server that is over its limit and still growing ----------
const overCount = {}, lastRestart = {};
// Java is left out: it fills its heap on purpose and keeps memory outside it, so its size says little about a fault
const restartWorthy = (svc, cfg, jvms) => !!(cfg.kind !== 'java' && !(jvms || []).some((j) => j.server === svc.id) && svc.running && (svc.top ?? svc.rss) > svc.capMb * MB * 1.3 && svc.growth != null && svc.growth > 10);
async function autoRestartCheck(s) {
  if (!config.autoRestart) return;
  for (const svc of s.services) {
    const cfg = config.services.find((x) => x.id === svc.id);
    if (!cfg) continue;
    const over = restartWorthy(svc, cfg, s.jvms || snap?.jvms);
    overCount[svc.id] = over ? (overCount[svc.id] || 0) + 1 : 0;
    if (overCount[svc.id] >= 6 && Date.now() - (lastRestart[svc.id] || 0) > 15 * 60000) {
      lastRestart[svc.id] = Date.now(); overCount[svc.id] = 0;
      addEvent({ t: Date.now(), kind: 'restart', title: `Restarted ${svc.name}`, likely: false,
        reason: `it was at ${mbOrGb(svc.rss)} (limit ${svc.capMb} MB) and growing ${Math.round(svc.growth)} MB/min` });
      notify(`Restarted ${svc.name}: ${mbOrGb(svc.rss)} and still growing.`);
      restartService(svc.id).then((r) => { if (r?.ok) helped('restarts', `Restarted ${svc.name} at ${mbOrGb(svc.rss)}, before it took more`); }).catch(() => {});
    }
  }
}

// ---------- work profiles ----------
let profileJob = null;
async function applyProfile(id, opts = {}) {
  const prof = config.profiles.find((p) => p.id === id);
  if (!prof) return { ok: false, msg: 'Unknown profile' };
  if (profileJob && profileJob.running) return { ok: false, msg: 'Already switching, wait a moment' };
  if (opts.stopFirst?.length) {
    profileJob = { id, name: prof.name, running: true, step: 'Stopping servers first', started: Date.now() }; // a second click waits
    try { await stopFirst(opts.stopFirst, prof.services); } finally { profileJob.running = false; }
  } else if (!opts.force) {
    const live = (snap?.services || []).filter((x) => x.running || x.starting);
    const toStart = prof.services.filter((sid) => !live.some((x) => x.id === sid)), freed = live.filter((x) => !prof.services.includes(x.id)).map((x) => x.id);
    const plan = toStart.length ? startPlan(toStart, freed, prof.services) : null;
    if (plan && plan.level !== 'ok') return askFirst(plan, toStart);
  }
  profileJob = { id, name: prof.name, running: true, step: 'Stopping servers not in this profile', started: Date.now() };
  (async () => {
    try {
      for (const s of snap.services) if ((s.running || s.starting) && !prof.services.includes(s.id)) await stopService(s.id);
      await new Promise((r) => setTimeout(r, 3000));
      // start one at a time (Java backends first) so memory doesn't spike all at once
      const isJava = (id) => config.services.find((x) => x.id === id)?.kind === 'java';
      const order = [...prof.services].sort((a, b) => isJava(b) - isJava(a));
      for (const sid of order) {
        const cfg = config.services.find((x) => x.id === sid);
        const st = snap.services.find((x) => x.id === sid);
        if (!cfg || (st && (st.running || st.starting))) continue;
        profileJob.step = `Starting ${cfg.name}`;
        await startService(sid, { force: true }); // asked once for the whole profile
        for (let i = 0; i < 90; i++) {
          await new Promise((r) => setTimeout(r, 2000));
          const pm = await ports(true);
          if (Object.values(pm).some((p) => p.includes(String(cfg.port)))) break;
        }
      }
      profileJob = { ...profileJob, running: false, step: 'Done' };
    } catch (e) { profileJob = { ...profileJob, running: false, step: 'Failed: ' + e.message }; }
  })();
  return { ok: true, msg: `Switching to "${prof.name}". Servers start one at a time.` };
}

// ---------- browser tabs (Chromium browsers via JXA; first use asks for Automation permission) ----------
const TAB_BROWSERS = [['Google Chrome', 'Chrome'], ['Brave Browser', 'Brave'], ['Microsoft Edge', 'Edge'], ['Arc', 'Arc'], ['Chromium', 'Chromium']];
async function jxa(code, app = 'your browser') {
  const r = await run('osascript', ['-l', 'JavaScript', '-e', code], 15000);
  if (!r.ok) throw new Error(/not allowed|-1743/i.test(r.err) ? `Allow Brynfort (node) to control ${app}: System Settings → Privacy & Security → Automation.` : r.err.split('\n')[0]);
  return JSON.parse(r.out || 'null');
}
// running Chromium browsers, biggest first (by memory, from the last sample)
function runningBrowsers() {
  const groups = snap?.groups || [];
  return TAB_BROWSERS.map(([app, name]) => ({ app, name, rss: groups.find((g) => g.name === name)?.rss || 0 })).filter((b) => b.rss > 0).sort((a, b) => b.rss - a.rss);
}
function pickBrowser(app) {
  const list = runningBrowsers();
  return list.find((b) => b.app === app) || list[0] || null;
}
async function browserTabs(app) {
  if (IS_LINUX) throw new Error('The browser tabs panel is macOS-only for now.');
  const list = runningBrowsers(), b = pickBrowser(app);
  if (!b) return { running: false, browsers: [], tabs: [] };
  const res = await jxa(`(() => { const c = Application(${JSON.stringify(b.app)}); if (!c.running()) return null;
    return c.windows().map((w, wi) => w.tabs().map((t) => ({ id: String(t.id()), title: t.title(), url: t.url(), w: wi }))).flat(); })()`, b.app);
  if (!res) return { running: false, browsers: list, tabs: [] };
  const seen = new Set();
  for (const t of res) { t.local = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?/.test(t.url); t.dup = seen.has(t.url); seen.add(t.url); }
  return { running: true, browser: b.app, name: b.name, rss: b.rss, browsers: list, tabs: res };
}
async function closeTabs(ids, app) {
  ids = (ids || []).map(String).filter(Boolean);
  const b = pickBrowser(app);
  if (!ids.length || !b) return { ok: false, msg: 'No tabs given' };
  const n = await jxa(`(() => { const ids = ${JSON.stringify(ids)}; const c = Application(${JSON.stringify(b.app)}); let n = 0;
    for (const w of c.windows()) for (const t of w.tabs()) if (ids.includes(String(t.id()))) { t.close(); n++; } return n; })()`, b.app);
  return { ok: true, msg: `Closed ${n} tab(s) in ${b.name}.` };
}

// ---------- Claude Code integration (status line + hooks) ----------
const BLOCKED = [];
const HOOK_CALLS = { pretool: 0, prompt: 0, lastPretool: 0, lastPrompt: 0 };
// Brynfort's hooks per agent (claude, codex, gemini, cursor): { name, present, guard, prompt, statusLine? }
const hookInstaller = () => require('./claude/install-hooks.js');
function agentHooks() { try { return hookInstaller().status(); } catch { return {}; } }
function claudeHooksInstalled() { const c = agentHooks().claude || {}; return { statusLine: !!c.statusLine, guard: !!c.guard, prompt: !!c.prompt }; }
function agentName(cmd) {
  const c = cmd.toLowerCase();
  return /codex/.test(c) ? 'Codex' : /gemini/.test(c) ? 'Gemini CLI' : /aider/.test(c) ? 'Aider' : /opencode/.test(c) ? 'opencode' : /cursor-agent/.test(c) ? 'Cursor agent' : /goose/.test(c) ? 'Goose' : /\bamp\b/.test(c) ? 'Amp' : 'AI agent';
}
// The guard and prompt answers are built in Claude Code's format (Codex uses the same); Gemini CLI has its own.
// the shell command in a hook's input: tool_input.command for Claude/Codex; Gemini's field isn't documented, so fall back to any text field
function commandOf(body) {
  const ti = (body && body.tool_input) || {};
  if (typeof ti.command === 'string' || Array.isArray(ti.command) || typeof ti.cmd === 'string') return shellLine(ti);
  return Object.values(ti).filter((v) => typeof v === 'string').join(' ');
}
const ESC = (n) => `\x1b[${n}m`;
// a folder or server name as one short plain line: a name on disk can hold terminal codes (which the status line would
// pass to the terminal) or new lines (which would read as instructions in the agent's context)
const plain = (s, n = 60) => SECRETS.redact(String(s ?? '')).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
function statusLineText(pid) {
  const s = snap; if (!s) return 'Brynfort starting…';
  const lv = level(s), col = lv === 'ok' ? 32 : lv === 'warn' ? 33 : 31;
  const pct = Math.round(100 * s.mem.used / s.mem.total);
  let out = `${ESC(col)}● RAM ${pct}%${ESC(0)}${ESC(2)} · ${s.mem.freePct}% free${ESC(0)}`;
  if (minsLeft(s) != null) out += ` ${ESC(31)}⚠ runs out in ~${Math.round(minsLeft(s))} min${ESC(0)}`;
  const me = s.claude.find((c) => c.pid === pid);
  if (me) out += `${ESC(2)} · this chat ${ESC(0)}${me.rss > 1.5 * GB ? ESC(31) : me.rss > GB ? ESC(33) : ''}${mbOrGb(me.rss)}${ESC(0)}${me.growth > 15 ? `${ESC(33)} ↑${Math.round(me.growth)}MB/min${ESC(0)}` : ''}`;
  if (s.claude.length > 1) out += `${ESC(2)} · ${s.claude.length} chats ${mbOrGb(s.claude.reduce((a, c) => a + c.rss, 0))}${ESC(0)}`;
  const run = [...s.services, ...s.detected].filter((x) => x.running);
  if (run.length) out += `${ESC(2)} · ${run.map((x) => plain(x.label, 30)).join('+')} ${mbOrGb(run.reduce((a, x) => a + x.rss, 0))}${ESC(0)}`;
  return out;
}
// building or starting containers. Not down, stop, ps or logs: the first two give memory back
const DF_FLAGS = '(?:\\s+-[^\\s=]+(?:=\\S+|\\s+(?!(?:build|bake|up|run|create|compose|buildx|image|builder)\\s)[^\\s-]\\S*)?){0,6}';
const HEAVY_DOCKER = new RegExp(`\\b(?:docker|podman|nerdctl)${DF_FLAGS}\\s+(?:(?:image|buildx|builder)\\s+)?(?:build|bake)(?=\\s|$)|\\b(?:(?:docker|podman|nerdctl)${DF_FLAGS}\\s+compose|(?:docker|podman)-compose)${DF_FLAGS}\\s+(?:build|up|run|create)(?=\\s|$)`);
// Gradle as the program that runs, and not only asked something: --stop gives memory back, and is what Brynfort itself advises
const HEAVY_GRADLE = /(?:^|[;&|(\n'"]|\b(?:time|exec|nohup|env|sudo|then|do)\s|\b[A-Za-z_]\w*=\S*\s)\s*(?:[^\s;&|'"=]*\/)?gradlew?(?=\s|$|['"])(?!(?:\s+(?:--?(?:stop|status|version|help|offline|quiet|q|v|h|\?)|tasks|projects|properties|help|javaToolchains))+\s*(?:$|[;&|)\n'"]|\d?>))/;
const { HEAVY_CARGO, HEAVY_CHECK, HEAVY_GO } = require('./lib/gorust/heavy.js');
const HEAVY = [
  [/\bmvnw?\b[^|;&]*\b(test|verify|package|install)\b/, 'a Maven build/test run', 2.0],
  [/\bmvnw?\b[^|;&]*spring-boot:run/, 'a Spring Boot app', 1.3],
  [/\bmvnw?\b[^|;&]*\bcompile\b/, 'a Maven compile', 1.2],
  [HEAVY_GRADLE, 'a Gradle build', 2.0],
  [/(?:^|[;&|(\n'"]|\s)(?:\S*\/)?mvnd\b(?![^|;&]*--(?:stop|status|version))[^|;&]*\b(test|verify|package|install|deploy)\b/, 'a Maven build', 2.0],
  [/\bmvnw?\b[^|;&]*\bdeploy\b/, 'a Maven build', 2.0],
  [/\bmvnw?\b[^|;&]*quarkus:dev/, 'a Quarkus app', 1.3],
  [/\bnext build\b/, 'a Next.js production build', 3.0],
  [/\bnext dev\b/, 'a Next.js dev server', 1.5],
  [/\b(npm|pnpm|yarn|bun) (run )?build\b/, 'a production build', 2.5],
  [/\b(npm|pnpm|yarn|bun) (run )?(dev|start)\b/, 'a dev server', 1.2],
  [/playwright test|test:e2e/, 'a Playwright test run', 1.5],
  [/\b(vitest|jest)\b|\b(npm|pnpm|yarn) (run )?test\b/, 'a JS test run', 1.2],
  [HEAVY_DOCKER, 'a Docker build or start', 2.0],
  [HEAVY_CARGO, 'a Rust build', 2.0],
  [/\bxcodebuild\b/, 'an Xcode build', 3.0],
  [/\b(pytest|tox)\b/, 'a Python test run', 1.0],
  [/\b(vite|webpack|rspack|parcel|turbo|nx) (build|run build)\b|\bng build\b|\bnuxt (build|generate)\b|\bastro build\b/, 'a frontend production build', 2.5],
  [/\b(bun|deno) (run )?(build|test)\b/, 'a Bun/Deno build or test run', 1.2],
  [HEAVY_GO, 'a Go build/test run', 1.5],
  [/\b(rspec|rails test)\b/, 'a Ruby test run', 1.0],
  [/\bflutter (build|run)\b|\bpod install\b|\bexpo (run|prebuild)\b|\bassemble(Debug|Release)\b/, 'a mobile build', 3.0],
  [/\bdotnet (build|test|publish|run|watch)\b/, 'a .NET build/run', 2.0],
  [/\b(sbt|mill)\b[^|;&]*\b(compile|test|run|assembly|package)\b/, 'a Scala build', 2.5],
  [/\bswift (build|test|run)\b/, 'a Swift build', 2.0],
  [/\b(bazel|bazelisk|buck2?)\b[^|;&]*\b(build|test|run)\b/, 'a Bazel/Buck build', 3.0],
  [HEAVY_CHECK, 'a Rust check', 1.5],
  [/\bmix (compile|test|phx\.server)\b/, 'an Elixir build/test run', 1.2],
  [/\b(phpunit|pest)\b|\bartisan test\b/, 'a PHP test run', 0.8],
  [/\b(vue-)?tsc\b(?![^|;&]*--version)/, 'a TypeScript type check', 1.5],
];
// Told to agents, so only what they can do: Brynfort takes orders from the signed-in person, not from an agent.
function suggestions(s, pid) {
  const out = [];
  for (const x of [...s.services, ...s.detected].filter((v) => v.running)) out.push(`ask the user to stop ${plain(x.name)} (${mbOrGb(x.rss)}) in Brynfort if it isn't needed`);
  for (const c of s.claude.filter((c) => c.pid !== pid && c.idleMin >= 20)) out.push(`ask the user to close the idle Claude session in ${plain(short(c.cwd), 80)} (${mbOrGb(c.rss)}, idle ${c.idleMin} min)`);
  if (s.orphans.length) out.push(`ask the user to stop ${s.orphans.length} leftover browser/test process${s.orphans.length === 1 ? '' : 'es'} in Brynfort (Free memory)`);
  const browser = s.groups.filter((g) => BROWSERS.some(([, n]) => n === g.name)).sort((a, b) => b.rss - a.rss)[0];
  if (browser && browser.rss > 1.5 * GB) out.push(`ask the user to close ${browser.name} tabs (${browser.name} is using ${mbOrGb(browser.rss)})`);
  const quiet = (s.builds || []).filter((x) => x.state === 'quiet'), held = quiet.reduce((a, x) => a + x.rss, 0);
  if (held > 500 * MB) out.push(`ask the user to stop ${quiet.length === 1 ? 'the quiet build helper' : `the ${quiet.length} quiet build helpers`} (${mbOrGb(held)}) with "Stop" in the Java row of Brynfort's Stacks page; no build was seen for ${Math.min(...quiet.map((x) => x.min))} min`);
  return out;
}
// the first 4,000 characters: some patterns take the square of the length, and a very long line would hold up the whole server
const heavyOf = (cmd, list = HEAVY) => { const c = String(cmd || '').slice(0, 4000); return list.find(([re]) => re.test(c)); };
function customHeavy() {
  return (config.guardCommands || []).map((g) => { try { return [new RegExp(g.pattern), g.label || g.pattern, +g.gb || 1.5]; } catch { return null; } }).filter(Boolean);
}
// Security step 2: risky actions (lib/security/agent.js). Claude Code can ask the person; Codex, Gemini CLI and the
// terminal can only refuse, so they are told to leave it to the person. BRYNFORT_FORCE=1 doesn't skip this: a tricked
// agent would add it itself. Only the command or the path is kept, never a file's contents.
// a shell tool's command line; Codex may send it as a list of words (["bash", "-lc", "…"])
// where a path really leads (a project can hold a link to ~/.ssh/id_rsa), written with SEC_HOME as the home folder;
// for a file that doesn't exist yet, where its folder leads
function securityDecision(body, agent) {
  if (config.guardSecurity === false) return null;
  const r = HOOK.judgeTool(body, agent, { home: SEC_HOME, port: PORT, stateDir: STATE_DIR, selfPid: process.pid, work: config.guardWork !== false });
  if (!r) return null;
  recordCatch(r, agent, Date.now());
  if ((r.db || r.box) && r.ask) ASKS.set(r.answer, r);
  return r.answer;
}
// the hook's answer, with what is known about the database it would change. The question never waits long for that: the hook gives up after 2 s
const ASKS = new WeakMap(), FACTS_MS = 700;
async function preToolAnswer(body, pid, agent) {
  const d = preToolDecision(body, pid, agent), r = d && ASKS.get(d); if (!r || (!r.box && r.db?.where !== 'here')) return d;
  let timer; const late = new Promise((res) => { timer = setTimeout(res, FACTS_MS, null); });
  const view = await Promise.race([(r.box ? containers({}) : databases()).catch(() => null), late]); clearTimeout(timer);
  if (r.box) return HOOK.withFacts(r, view?.state === 'running' ? plain(PRJ.lossOf({ ...r.box, cwd: r.box.cwd || body.cwd }, view.list), 400) : '');
  const redis = r.db.kind === 'redis'; return HOOK.withFacts(r, plain(HOOK.factsOf(r.db, view?.[redis ? 'redis' : 'postgres'], redis ? _dbHooks.redisPort : +config.postgres?.port || 5432), 400));
}
function recordCatch(r, agent, t, offline = false) {
  const who = AGENT_NAMES[agent] || 'Claude', tried = SECRETS.redact(r.tried);
  recordBlocked({ t, kind: 'security', group: r.group, reason: SECRETS.redact(r.reason), asked: r.ask, cmd: tried.slice(0, 200), agent: who });
  addIncident({ at: t, category: 'agent', source: 'agent-guard', severity: ['download-run', 'secrets', 'upload', 'tamper'].includes(r.group) ? 'high' : 'medium', confidence: 'medium', rule: r.group,
    title: r.reason, evidence: [`${who} tried: ${tried.slice(0, 250)}`, ...(offline ? ['Brynfort was not running: the hook checked this by itself'] : [])], action: r.ask ? 'asked you first' : 'refused' });
  if (BLOCKED.length > 50) BLOCKED.shift();
}
// what the hooks caught by themselves while Brynfort was off (claude/local-check.js)
const OFFLINE_FILE = path.join(DATA_DIR, 'offline-catches.jsonl');
function absorbOffline() {
  try {
    if (!fs.existsSync(OFFLINE_FILE)) return 0;
    const taken = `${OFFLINE_FILE}.${process.pid}.tmp`; fs.renameSync(OFFLINE_FILE, taken); // a hook writing now starts a new file
    const lines = fs.readFileSync(taken, 'utf8').split('\n').filter(Boolean).slice(-200); fs.rmSync(taken, { force: true });
    let n = 0;
    for (const l of lines) {
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (!e || !HOOK.GROUPS.includes(e.group) || typeof e.tried !== 'string' || !(e.t > 0 && e.t <= Date.now())) continue;
      recordCatch({ group: e.group, reason: String(e.reason || '').slice(0, 200), ask: e.ask === true || (e.ask == null && e.agent === 'claude'), tried: e.tried }, e.agent, e.t, true); n++;
    }
    return n;
  } catch (e) { console.error('offline catches:', e.message); return 0; }
}
// Bash (Claude, Codex), run_shell_command (Gemini); no tool name = `brynfort guard` or an older hook that only sent commands
const blockedList = () => BLOCKED.slice(-10).reverse();
// the page's on/off switches (POST /api/settings); the full Settings form goes through saveSettings
// Turning the security rules off isn't a setting like the others: it takes a person and their password, in a terminal
// (lib/security/authorize.js). Turning them on is free.
const OFF_IN_TERMINAL = 'Turning the security check off needs your password, so it is done in your own terminal: npx brynfort protection off';
function applyQuickSettings(b) {
  if (b.guardSecurity === false && config.guardSecurity !== false) return { ok: false, msg: OFF_IN_TERMINAL };
  for (const k of ['autoCleanup', 'notify', 'autoRestart', 'guardClaude', 'guardSecurity', 'guardWork']) if (typeof b[k] === 'boolean') config[k] = b[k];
  saveConfig(); return { ok: true, msg: 'Saved' };
}
function preToolDecision(body, pid, agent = 'claude') {
  const sec = securityDecision(body, agent); if (sec) return sec;
  if (!isShellTool(body && body.tool_name)) return null; // file reads/edits never start builds
  const cmd = commandOf(body), hit = heavyOf(cmd, [...customHeavy(), ...HEAVY]);
  if (agent !== 'cli') { watchCommand(body, pid, cmd, !!hit); weekNote((st, t) => WEEK.count(st, t, 'commands')); } // learn what it costs, whatever is decided (the terminal's guard runs it itself)
  const s = snap; if (!s || !config.guardClaude) return null;
  if (/\b(BRYNFORT|DEVMON)_FORCE=1/.test(cmd)) return null;
  // what it really needed here before beats a guess from its name
  const est = costOf(body, cmd);
  if (est) return learnedDecision(s, body, cmd, est, agent, pid);
  if (!hit) return null;
  const [, what, needGb] = hit;
  const freePct = s.mem.freePct; const availB = freePct >= 0 ? s.mem.total * freePct / 100 : s.mem.total - s.mem.used;
  const mins = minsLeft(s);
  const T = config.thresholds;
  const tooLow = (freePct >= 0 && freePct < T.criticalFreePct) || (mins != null && mins < T.alertMinutes) || (needGb * GB > availB * 0.9 && freePct < T.warnFreePct + 5);
  if (!tooLow) return beforeTrouble(s, body, cmd, what, needGb, availB, agent, pid);
  const sug = suggestions(s, pid);
  const reason = `Brynfort blocked this: memory is low (${freePct >= 0 ? `${freePct}% free, ` : ''}about ${gb(availB)} available${mins != null ? `, running out in ~${Math.round(mins)} min` : ''}) and ${what} usually needs about ${needGb} GB. Running it now could crash the ${IS_LINUX ? 'computer' : 'Mac'}${agent === 'cli' ? '' : ` and this ${AGENT_NAMES[agent] || 'Claude'} session`}. ` +
    (sug.length ? `Free memory first, e.g.:\n- ${sug.join('\n- ')}\n` : '') +
    (agent === 'cli' ? 'Then try again, or run it anyway with: brynfort guard --force -- <command>' : `Then try again. If the user says to run it anyway, prefix the command with BRYNFORT_FORCE=1.`);
  recordBlocked({ t: Date.now(), kind: 'memory', cmd: SECRETS.redact(cmd).slice(0, 200), what, freePct, agent: AGENT_NAMES[agent] || 'Claude' });
  if (BLOCKED.length > 50) BLOCKED.shift();
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason }, systemMessage: `Brynfort: held back ${what}, memory is low (${freePct >= 0 ? `${freePct}% free` : `about ${gb(availB)} available`})` };
}
// the guard with a measured cost: a command that fits runs, even when memory is tight; one that would make memory
// critical is held back (memory already low, or an agent that can't ask) or asked about (Claude, memory still fine)
function learnedDecision(s, body, cmd, est, agent, pid) {
  const T = config.thresholds, freePct = s.mem.freePct, availB = freePct >= 0 ? s.mem.total * freePct / 100 : s.mem.total - s.mem.used;
  const j = COSTS.judge(est, { availMb: availB / MB, totalMb: s.mem.total / MB, criticalFreePct: T.criticalFreePct });
  if (j.fits) return null;
  const low = freePct >= 0 ? freePct < T.warnFreePct : availB < s.mem.total * T.warnFreePct / 100, ask = canAsk(agent, body) && !low;
  const cwd = typeof body?.cwd === 'string' ? body.cwd : '', key = `${cwd}|${est.key}`;
  if (ask) { if (Date.now() - (ASKED.get(key) || 0) < 15 * 60000) return null; ASKED.set(key, Date.now()); }
  const left = Math.max(0, Math.round(j.afterPct)), where = est.project ? ` in ${plain(short(est.project), 60)}` : '';
  const sug = suggestions(s, pid);
  const why = `${COSTS.say(est)}${where}, and about ${gb(availB)} is available: running it now would leave about ${left}% free (critical is below ${T.criticalFreePct}%; ${IS_LINUX ? 'the system' : 'macOS'} would start swapping hard or closing apps).`;
  const reason = ask
    ? `Brynfort: memory is fine now, but ${why}` + (sug.length ? ` To make room first: ${sug.join('; ')}.` : '') + ' Ask the user whether to go ahead or free memory first.'
    : `Brynfort blocked this: ${why} ` + (sug.length ? `Free memory first, e.g.:\n- ${sug.join('\n- ')}\n` : '') +
      (agent === 'cli' ? 'Then try again, or run it anyway with: brynfort guard --force -- <command>' : 'Then try again. If the user says to run it anyway, prefix the command with BRYNFORT_FORCE=1.');
  recordBlocked({ t: Date.now(), kind: 'memory', cmd: SECRETS.redact(cmd).slice(0, 200), what: `\`${est.key}\` (needed ${COSTS.fmt(est.mb)})`, freePct, agent: AGENT_NAMES[agent] || (agent === 'cli' ? 'Terminal' : 'Claude'), learned: true, ...(ask ? { asked: true } : {}) });
  if (BLOCKED.length > 50) BLOCKED.shift();
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ask ? 'ask' : 'deny', permissionDecisionReason: reason },
    ...(agent === 'codex' ? {} : { systemMessage: `Brynfort: \`${est.key}\` needed ${COSTS.fmt(est.mb)} before; that would leave about ${left}% memory free` }) };
}
// memory is fine now, but this command would tip it under "tight": Claude asks the person (its hook can); agents
// whose hooks can't ask aren't blocked while memory is still fine
const ASKED = new Map(); // `${folder}|${what}` → when Claude last asked: not again for 15 minutes
const resetAsked = () => ASKED.clear();
function beforeTrouble(s, body, cmd, what, needGb, availB, agent, pid) {
  if (!canAsk(agent, body)) return null;
  const cwd = typeof body?.cwd === 'string' ? body.cwd : null, inside = (a, b) => a === b || a.startsWith(b + path.sep);
  // the learned size of the server whose folder this runs in, when Brynfort knows one
  let learned = 0;
  try {
    // a server's learned size only for a command that starts a server, and only if that server isn't running already
    // (then its memory is already counted)
    if (/server|\bapp\b/.test(what)) {
      const store = loadPatterns(), svc = cwd && config.services.filter((c) => inside(cwd, svcDir(c))).sort((a, b) => svcDir(b).length - svcDir(a).length)[0];
      const key = svc ? `svc:${svc.id}` : cwd && projectRoot(cwd) ? `det:${projectRoot(cwd)}` : null;
      const up = [...(s.services || []), ...(s.detected || [])].some((x) => (x.running || x.starting) && (svc ? x.id === svc.id : x.project && x.project === projectRoot(cwd)));
      const b = key && !up && PAT.baseline(store, key, Date.now()); if (b && b.days >= 1) learned = b.p95;
    }
  } catch {}
  const need = Math.max(needGb * GB, learned), afterPct = (100 * (availB - need)) / s.mem.total;
  // ask only when it would make memory critical (tight alone is common on an 8 GB Mac), and once per folder and kind
  if (afterPct >= config.thresholds.criticalFreePct) return null;
  const key = `${cwd || ''}|${what}`;
  if (Date.now() - (ASKED.get(key) || 0) < 15 * 60000) return null;
  ASKED.set(key, Date.now());
  const sug = suggestions(s, pid);
  const reason = `Brynfort: memory is fine now (${s.mem.freePct >= 0 ? `${s.mem.freePct}% free` : `about ${gb(availB)} available`}), but ${what} ${learned > needGb * GB ? `in this project usually uses about ${gb(learned)}` : `usually needs about ${needGb} GB`}, which would leave about ${Math.max(0, Math.round(afterPct))}% free (critical is below ${config.thresholds.criticalFreePct}%; macOS would start swapping hard or closing apps).` +
    (sug.length ? ` To make room first: ${sug.join('; ')}.` : '') + ' Ask the user whether to go ahead or free memory first.';
  recordBlocked({ t: Date.now(), kind: 'memory', cmd: SECRETS.redact(cmd).slice(0, 200), what, freePct: s.mem.freePct, agent: 'Claude', asked: true });
  if (BLOCKED.length > 50) BLOCKED.shift();
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason }, systemMessage: `Brynfort: ${what} would leave about ${Math.max(0, Math.round(afterPct))}% memory free` };
}
function promptContext(pid) {
  const s = snap; if (!s) return null;
  const lv = level(s);
  const me = s.claude.find((c) => c.pid === pid);
  const bigMe = me && me.rss > 1.5 * GB;
  if (lv === 'ok' && !bigMe) return null;
  let t = `[Brynfort] This ${IS_LINUX ? 'computer' : 'Mac'} (${Math.round(s.mem.total / GB)} GB) is ${lv === 'bad' ? 'critically low' : lv === 'warn' ? 'low' : 'fine'} on memory: ${s.mem.freePct}% free`;
  if (minsLeft(s) != null) t += `, running out in ~${Math.round(minsLeft(s))} min`;
  t += '.';
  if (bigMe) t += ` This Claude session itself uses ${mbOrGb(me.rss)}; suggest the user runs /compact.`;
  if (lv !== 'ok') {
    t += ' Avoid starting builds, test suites or dev servers until memory is freed; tell the user briefly before heavy work.';
    const sug = suggestions(s, pid); if (sug.length) t += ' Options: ' + sug.join('; ') + '.';
  }
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: t } };
}

// ---------- settings (the dashboard's Settings panel) ----------
// names: for a coding agent, which may look but not see what is in a server's environment (often a database address)
function settingsView(names = false) {
  const pg = config.postgres || {};
  return {
    port: PORT, savedPort: config.port || 7777, file: CONFIG_FILE, version: VERSION,
    notify: config.notify, autoCleanup: config.autoCleanup, autoRestart: config.autoRestart, guardClaude: config.guardClaude, guardSecurity: config.guardSecurity !== false, guardWork: config.guardWork !== false, checkUpdates: config.checkUpdates !== false, watchDatabases: config.watchDatabases === true, backgroundChecks: config.backgroundChecks !== false, backgroundLast: WATCH_LAST, weeklyReport: config.weeklyReport !== false, historyDays: OBSERVE.daysOf(config.historyDays), stacks: config.stacks || {}, stackList: STK.idx.LIST, roles: config.roles ?? null,
    thresholds: config.thresholds, guardCommands: config.guardCommands || [], root: config.root || '',
    appGroups: config.appGroups || [], extraCaches: config.extraCaches || [], diskRules: config.diskRules || [], securityTrust: config.securityTrust || [], secretsRoot: config.secretsRoot || '',
    services: config.services.map((s) => ({ ...s, ...(names ? { cmd: SECRETS.redact(s.cmd) } : {}), env: names ? Object.fromEntries(Object.keys(s.env || {}).map((k) => [k, '•••'])) : s.env || {} })), profiles: config.profiles,
    postgres: config.postgres === false ? { off: true } : { user: pg.user || '', db: pg.db || '', port: pg.port || '', psql: pg.psql || '', hasPassword: !!pg.password },
  };
}
function saveSettings(b) {
  const err = (msg) => ({ ok: false, msg });
  const int = (v, lo, hi) => Number.isInteger(+v) && +v >= lo && +v <= hi ? +v : null;
  const next = structuredClone(config);
  if (b.guardSecurity === false && config.guardSecurity !== false) return err(OFF_IN_TERMINAL);
  for (const k of ['notify', 'autoCleanup', 'autoRestart', 'guardClaude', 'guardSecurity', 'guardWork', 'checkUpdates', 'weeklyReport', 'backgroundChecks', 'watchDatabases']) if (typeof b[k] === 'boolean') next[k] = b[k];
  // roles (lib/roles.js): a list of known ids; [] = everything. Until saved once, the page asks on first open.
  if (b.roles !== undefined) { const r = ROLES.clean(b.roles); if (!r) return err('Roles must be a list'); next.roles = r; }
  // "What do you build with?": { [stack]: 'show' | 'hide' }; a stack left out goes by what Brynfort finds
  if (b.stacks != null) {
    if (typeof b.stacks !== 'object' || Array.isArray(b.stacks)) return err('Stacks must be a list of show/hide choices');
    next.stacks = {};
    for (const [k, v] of Object.entries(b.stacks)) if (STK.idx.IDS.includes(k) && (v === 'show' || v === 'hide')) next.stacks[k] = v;
  }
  if (b.port != null) { const p = int(b.port, 1024, 65535); if (p == null) return err('Port must be a number from 1024 to 65535'); next.port = p; }
  if (b.historyDays != null) { const d = /^\d{1,2}$/.test(String(b.historyDays).trim()) ? +b.historyDays : 99; if (d > 30) return err('Days of history must be a whole number from 0 to 30'); next.historyDays = d; } // an empty field isn't 0: that would delete it
  if (b.root != null) { if (b.root) next.root = String(b.root); else delete next.root; }
  if (b.secretsRoot != null) {
    const r = String(b.secretsRoot).trim().replace(/^~(?=\/|$)/, SEC_HOME);
    if (r && !(() => { try { return fs.statSync(r).isDirectory(); } catch { return false; } })()) return err(`The projects folder ${r} doesn't exist`);
    // where it really points (a link inside home can lead outside it)
    const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } }, rh = real(SEC_HOME);
    if (r && real(r) !== rh && !real(r).startsWith(rh + '/')) return err('The projects folder for the secrets scan must be inside your home folder');
    next.secretsRoot = r ? path.resolve(r) : '';
  }
  if (b.thresholds) {
    const t = {}, lim = { warnFreePct: 99, criticalFreePct: 99, warnMinutes: 240, criticalMinutes: 240, alertMinutes: 240 };
    for (const k in lim) { const v = int(b.thresholds[k] ?? config.thresholds[k], 1, lim[k]); if (v == null) return err(`${k} must be a whole number from 1 to ${lim[k]}`); t[k] = v; }
    if (t.criticalFreePct >= t.warnFreePct) return err('"Critical" free % must be lower than "tight" free %');
    if (t.criticalMinutes >= t.warnMinutes) return err('"Critical" minutes must be lower than "tight" minutes');
    next.thresholds = t;
  }
  if (Array.isArray(b.guardCommands)) {
    next.guardCommands = [];
    for (const g of b.guardCommands) {
      if (!g || !String(g.pattern || '').trim()) continue;
      try { new RegExp(g.pattern); } catch { return err(`Not a valid pattern: ${g.pattern}`); }
      const gb = +g.gb; if (!(gb > 0 && gb <= 64)) return err(`Memory for "${g.pattern}" must be between 0.1 and 64 GB`);
      next.guardCommands.push({ pattern: String(g.pattern).slice(0, 300), label: String(g.label || g.pattern).slice(0, 80), gb });
    }
  }
  if (Array.isArray(b.appGroups)) {
    next.appGroups = [];
    for (const g of b.appGroups) {
      if (!g || !String(g.pattern || '').trim()) continue;
      try { new RegExp(g.pattern, 'i'); } catch { return err(`Not a valid pattern: ${g.pattern}`); }
      const name = String(g.name || '').trim().slice(0, 40);
      if (!name) return err(`Give the group for "${g.pattern}" a name`);
      next.appGroups.push({ pattern: String(g.pattern).slice(0, 300), name });
    }
  }
  if (Array.isArray(b.extraCaches)) {
    next.extraCaches = [];
    for (const c of b.extraCaches) {
      if (!c || !String(c.path || '').trim()) continue;
      const bad = cachePathProblem(c.path);
      if (bad) return err(`Cache folder "${c.path}" ${bad}`);
      next.extraCaches.push({ path: String(c.path).trim().replace(/\/+$/, '').slice(0, 300), label: String(c.label || '').trim().slice(0, 60) });
    }
  }
  if (Array.isArray(b.diskRules)) {
    next.diskRules = [];
    for (const r of b.diskRules) {
      if (!r || !String(r.path || '').trim()) continue;
      const bad = diskRuleProblem(r, DISK_HOME);
      if (bad) return err(`Disk map rule "${r.path}" ${bad}`);
      next.diskRules.push({ path: String(r.path).trim().replace(/\/+$/, '').slice(0, 300), as: r.as, label: String(r.label || '').trim().slice(0, 60) });
    }
  }
  if (Array.isArray(b.services)) {
    const ids = new Set(); next.services = [];
    for (const s of b.services) {
      const id = String(s.id || s.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (!id) return err('Every server needs a name');
      if (ids.has(id)) return err(`Two servers share the id "${id}"`); ids.add(id);
      const port = int(s.port, 1, 65535), capMb = int(s.capMb, 256, 32768);
      if (port == null) return err(`${s.name || id}: port must be a number`);
      if (capMb == null) return err(`${s.name || id}: limit must be 256–32768 MB`);
      if (!String(s.cwd || '').trim() || !String(s.cmd || '').trim()) return err(`${s.name || id}: folder and command are required`);
      const old = config.services.find((x) => x.id === s.id);
      let env = old?.env; // not sent = keep what was saved
      if (s.env && typeof s.env === 'object') {
        env = {};
        for (const [k, v] of Object.entries(s.env)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) return err(`${s.name || id}: "${k}" is not a valid environment variable name`);
          env[k] = String(v).slice(0, 4000);
        }
      }
      next.services.push({ id, name: String(s.name || id), cwd: String(s.cwd).trim(), port, capMb, kind: ['node', 'java', 'other'].includes(s.kind) ? s.kind : 'other', cmd: String(s.cmd).trim(), ...(env && Object.keys(env).length ? { env } : {}) });
    }
  }
  if (Array.isArray(b.profiles)) {
    const valid = new Set(next.services.map((s) => s.id)), ids = new Set(); next.profiles = [];
    for (const p of b.profiles) {
      const name = String(p.name || '').trim(); if (!name) continue;
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
      while (ids.has(id)) id += '-2'; ids.add(id);
      next.profiles.push({ id, name, services: (p.services || []).filter((x) => valid.has(x)) });
    }
  } else next.profiles = next.profiles.map((p) => ({ ...p, services: p.services.filter((x) => next.services.some((s) => s.id === x)) }));
  if (b.postgres) {
    if (b.postgres.off) next.postgres = false;
    else {
      const pg = { ...(config.postgres || {}) };
      for (const k of ['user', 'db', 'psql']) { const v = String(b.postgres[k] ?? '').trim(); if (v) pg[k] = v; else delete pg[k]; }
      for (const [k, name] of [['user', 'user'], ['db', 'database']]) { const why = pg[k] && PG.nameProblem(pg[k]); if (why) return err(`The Postgres ${name} ${why}`); }
      if (pg.psql && pg.psql !== config.postgres?.psql) { const why = PG.fileProblem(pg.psql); if (why) return err(why); }
      const pp = String(b.postgres.port ?? '').trim(); if (pp) { if (int(pp, 1, 65535) == null) return err('Postgres port must be a number'); pg.port = +pp; } else delete pg.port;
      if (b.postgres.clearPassword) delete pg.password; else if (b.postgres.password) pg.password = String(b.postgres.password);
      next.postgres = pg;
    }
  }
  const updatesWas = config.checkUpdates !== false;
  config = next; saveConfig(); cacheCache.t = 0; STACKS.t = 0; dbReset();
  if ((next.checkUpdates !== false) !== updatesWas) checkForUpdate();
  const portChanged = (next.port || 7777) !== PORT && !process.env.PORT;
  if (!portChanged) return { ok: true, msg: 'Settings saved' };
  // move to the new port: update the Claude hooks if they're connected, then restart
  for (const [agent, h] of Object.entries(agentHooks())) if (h.guard || h.prompt || h.statusLine) hookInstaller()(false, next.port, agent);
  setTimeout(() => restartSelf(), 300);
  return { ok: true, msg: `Saved. Brynfort is restarting on port ${next.port}…`, restartUrl: `http://localhost:${next.port}/` };
}
function restartSelf() {
  // under launchd (KeepAlive) exiting is enough; otherwise start a fresh copy first
  if (!/devmon/.test(process.env.XPC_SERVICE_NAME || '') && !process.env.DEVMON_SUPERVISED) {
    const out = fs.openSync(path.join(LOG_DIR, 'server.log'), 'a');
    spawn(process.execPath, [__filename], { detached: true, stdio: ['ignore', out, out], env: { ...process.env, DEVMON_RESTARTED: '1' } }).unref();
  }
  server.close(); setTimeout(() => process.exit(0), 200);
}

// ---------- update check (once a day, GitHub releases; off with "checkUpdates": false) ----------
let updateInfo = null;
const UPDATER = require('./lib/updater.js'), { newer } = UPDATER;
function checkForUpdate() {
  if (config.checkUpdates === false) { updateInfo = null; return; }
  let repo; try { repo = (require('./package.json').repository.url.match(/github\.com\/([^/]+\/[^/.]+)/) || [])[1]; } catch {}
  if (!repo) return;
  require('https').get({ host: 'api.github.com', path: `/repos/${repo}/releases/latest`, headers: { 'User-Agent': 'brynfort-update-check', Accept: 'application/vnd.github+json' }, timeout: 10000 }, (res) => {
    let body = ''; res.on('data', (c) => (body += c)); res.on('end', () => {
      try { const r = JSON.parse(body); const v = String(r.tag_name || '').replace(/^v/, ''); updateInfo = /^\d+\.\d+\.\d+$/.test(v) && newer(v, VERSION) ? { version: v, url: r.html_url } : null; } catch {}
    });
  }).on('error', () => {}).on('timeout', function () { this.destroy(); });
}
const repoName = () => { try { return (require('./package.json').repository.url.match(/github\.com\/([^/]+\/[^/.]+)/) || [])[1]; } catch { return null; } };
// what the button in the header offers. ready: the newer version is in this folder already, only a restart is missing
let ON_DISK = { t: 0, v: null };
function updateView(now = Date.now()) {
  if (now - ON_DISK.t > 60e3) ON_DISK = { t: now, v: UPDATER.versionIn(__dirname) };
  const d = ON_DISK.v;
  if (d && newer(d, VERSION) && !(updateInfo && newer(updateInfo.version, d))) return { version: d, url: `https://github.com/${repoName()}/releases`, ready: true };
  return updateInfo;
}
// one click: the version comes from the update check, never from the request (lib/updater.js does the work)
const _updateHooks = { spawn, restart: () => restartSelf(), git: (args) => { const r = require('child_process').spawnSync('git', ['-C', __dirname, ...args], { encoding: 'utf8', timeout: 8000 }); return { ok: r.status === 0, out: r.stdout || '' }; } };
let UPDATING = false;
function startUpdate() {
  if (UPDATING || UPDATER.lastRun(STATE_DIR)?.state === 'running') return { ok: true, msg: 'Already updating…' };
  const env = { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH || '/usr/bin:/bin'}`, DEVMON_NO_OPEN: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['XPC_SERVICE_NAME', 'DEVMON_SUPERVISED', 'DEVMON_RESTARTED']) delete env[k];
  const p = UPDATER.plan({ app: __dirname, state: STATE_DIR, home: os.homedir(), platform: process.platform, running: VERSION, latest: updateInfo?.version || null, path: env.PATH, git: _updateHooks.git });
  if (!p.ok) return { ok: false, msg: p.why, command: p.command, version: p.version };
  const job = { how: p.how, version: p.version, login: p.login, app: __dirname, state: STATE_DIR, repo: repoName() };
  const child = _updateHooks.spawn(process.execPath, [path.join(__dirname, 'lib', 'updater.js'), JSON.stringify(job)], { detached: true, stdio: 'ignore', cwd: os.homedir(), env });
  UPDATING = true;
  UPDATER.save(STATE_DIR, { state: 'running', step: p.how === 'restart' ? 'restart' : 'get', version: p.version, pid: child.pid, at: Date.now() });
  child.on('error', (e) => { UPDATING = false; UPDATER.save(STATE_DIR, { state: 'failed', version: p.version, at: Date.now(), changed: false, why: e.message }); });
  child.on('exit', (code) => { UPDATING = false; ON_DISK.t = 0; if (code === 10) _updateHooks.restart(); });
  child.unref();
  return { ok: true, msg: `Updating to Brynfort ${p.version}…`, version: p.version, how: p.how };
}

// ---------- http ----------
// ---------- who may ask (lib/auth.js) ----------
// Every route but the page shell needs proof that the caller is you: a request signed with the token or (for the three
// hook routes only) the hook key, the raw token, or a browser session. Signed requests get a proof in the answer.
// Browsers get a session of their own (kept in the page's localStorage, which belongs to this port alone), never a
// cookie: cookies are sent to every localhost port, where another account's server could pick them up.
const OPEN_ROUTES = new Set(['GET /', 'GET /treemap.js', 'GET /ask.js', 'GET /diagnose.js', 'GET /roles.js', 'GET /brands.js', 'GET /favicon.ico', 'POST /api/session']);
const HOOK_ROUTES = new Set(['GET /api/claude/statusline', 'POST /api/claude/pretool', 'POST /api/claude/prompt']);
const AUTHS = { nonces: new Map(), codes: new Map(), fails: [], since: 0 }; // since: set when listening (AUTH.sinceFor)
// sessions.json keeps only a hash of each session, so the file can't be used to sign in; at most 20, least used dropped
const SESSIONS_FILE = path.join(STATE_DIR, 'sessions.json');
const sessionHash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
let SESSIONS = null, SESSIONS_SAVED = 0;
function browserSessions() {
  if (SESSIONS) return SESSIONS;
  let o = {}; try { o = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8')); } catch {}
  const now = Date.now();
  SESSIONS = new Map(Object.entries(o).filter(([h, v]) => /^[0-9a-f]{64}$/.test(h) && v && now - (v.used || 0) < 180 * 864e5));
  return SESSIONS;
}
function saveSessions() {
  try { const tmp = `${SESSIONS_FILE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(browserSessions())), { mode: 0o600 }); fs.renameSync(tmp, SESSIONS_FILE); SESSIONS_SAVED = Date.now(); } catch {}
}
function authOf(req, route) {
  const sig = req.headers['x-devmon-auth'], now = Date.now();
  if (sig) {
    const nonce = AUTH.nonceOf(sig);
    if (AUTH.verify(KEYS.token, sig, req.method, req.url, now, AUTHS.nonces, AUTHS.since)) return { proof: AUTH.proof(KEYS.token, nonce) };
    if (HOOK_ROUTES.has(route) && AUTH.verify(KEYS.hookKey, sig, req.method, req.url, now, AUTHS.nonces, AUTHS.since)) return { proof: AUTH.proof(KEYS.hookKey, nonce) };
    return null;
  }
  if (req.headers['x-devmon-token']) return AUTH.equal(String(req.headers['x-devmon-token']), KEYS.token) ? {} : null;
  const ses = req.headers['x-devmon-session'];
  if (typeof ses === 'string' && /^[0-9a-f]{64}$/.test(ses)) {
    const v = browserSessions().get(sessionHash(ses)); if (!v) return null;
    v.used = now; if (now - SESSIONS_SAVED > 600_000) saveSessions(); // remember use now and then, not on every poll
    return {};
  }
  return null;
}
// ---------- what an AI agent may not ask for, whatever key it has ----------
// These change the protection or hand out access. The request is traced to the process that sent it (lib/security/caller.js),
// so a disguised command or a script is recognised by its parents.
const CALLER = require('./lib/security/caller.js');
const AUTHORIZE = require('./lib/security/authorize.js');
const STARTED = Date.now();
const NOT_FOR_AGENTS = new Set(['/api/config', '/api/settings', '/api/login-code', '/api/sessions/revoke', '/api/security/protection', '/api/security/trust', '/api/security/trust-developer',
  '/api/security/scan-skip', '/api/security/incident', '/api/security/incident-group', '/api/security/restore', '/api/security/ignore', '/api/security/ignore-all', '/api/patterns/apply-limit', '/api/update', '/api/observe/clear']);
const ONLY_PERSON = new Set(['/api/stacks/fix', '/api/jvm/tool']); // what an agent is told to leave to the person: no attack on Brynfort, so no alert
const _callerHooks = {
  peer: async (clientPort) => (IS_LINUX
    ? CALLER.peerFromSs((await run('ss', ['-Htnp', 'state', 'established', `( sport = :${clientPort} )`], 3000)).out, clientPort, PORT)
    : CALLER.peerFromLsof((await run('lsof', ['-nP', '-a', `-iTCP:${clientPort}`, '-sTCP:ESTABLISHED', '-Fpn'], 3000)).out, clientPort, PORT)),
  tree: async () => CALLER.parseTree((await run('ps', ['-axww', '-o', 'pid=,ppid=,command='], 3000)).out),
};
async function whoAsks(req) {
  try { const pid = await _callerHooks.peer(req.socket.remotePort); return pid ? CALLER.whoStarted(await _callerHooks.tree(), pid) : { unknown: true }; } catch { return { unknown: true }; }
}
// → null (go ahead) or why not
async function agentRefusal(req, pathname, b) {
  if (ONLY_PERSON.has(pathname)) { const who = await whoAsks(req); return who.agent ? `Refused: ${who.agent} sent this. Only the person at the computer can do this in Brynfort.` : null; }
  const removes = pathname === '/api/claude/install' && !!b.remove;
  if (!removes && !NOT_FOR_AGENTS.has(pathname)) return null;
  const who = await whoAsks(req);
  if (who.agent) {
    addIncident({ category: 'protection', source: 'api', severity: 'high', confidence: 'high', rule: 'tamper', title: `${who.agent} tried to change Brynfort`, evidence: [`${who.agent} (process ${who.pid}) asked for ${pathname}`], action: 'refused' });
    return `Refused: ${who.agent} sent this. Only you can change Brynfort's protection.`;
  }
  if (removes) return 'Disconnecting the guard needs your password, so it is done in your own terminal: npx brynfort hooks ' + String(b.agent || 'claude').replace(/[^a-z]/g, '') + ' --remove';
  return pathname === '/api/security/protection' && b.on !== true && who.unknown ? "Refused: Brynfort couldn't tell which program sent this." : null;
}
// on: anyone allowed in. off: only `brynfort protection off`, which has just had your password checked and written that down
const YES_USED = new Set(); // each yes turns the check off once; one from before this server started doesn't count
function setProtection(on, req, now = Date.now()) {
  if (on !== true) {
    const signed = !!(req && req.headers['x-devmon-auth']), said = AUTHORIZE.entries(STATE_DIR).find((e) => e.key === 'allowed' && e.rule === 'rules');
    if (!signed || !said || now - said.at > 60_000 || said.at > now + 5000 || said.at < STARTED || YES_USED.has(said.id)) return { ok: false, msg: OFF_IN_TERMINAL };
    YES_USED.add(said.id);
  }
  config.guardSecurity = on === true; saveConfig();
  return { ok: true, msg: on === true ? 'The security check is on.' : 'The security check is off. Turn it back on with: brynfort protection on' };
}

// ---------- did the guard disappear without you? (lib/security/watch.js), once a minute ----------
const GUARDWATCH = require('./lib/security/watch.js');
const GUARD_STATE = path.join(STATE_DIR, 'protection-state.json');
let GUARD_CHECKED = 0, GUARD_MISSED = 0;
function guardWatch(now = Date.now(), hooks = agentHooks()) {
  const agents = {}; for (const [id, h] of Object.entries(hooks)) if (h.present !== false) agents[id] = !!h.guard && !(h.missing || []).some((f) => /pretool\.sh$/.test(f));
  let was = null; try { was = JSON.parse(fs.readFileSync(GUARD_STATE, 'utf8')); } catch {}
  const v = GUARDWATCH.compare(was, { agents, rules: config.guardSecurity !== false }, AUTHORIZE.entries(STATE_DIR), now);
  if (v.lost.length && !GUARD_MISSED) { GUARD_MISSED = 1; return []; } // another program may be writing the file: look again before saying so
  GUARD_MISSED = 0;
  const save = () => { const tmp = `${GUARD_STATE}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v.state), { mode: 0o600 }); fs.renameSync(tmp, GUARD_STATE); };
  if (!was || v.lost.length || v.refused.length || JSON.stringify([was.agents, was.rules]) !== JSON.stringify([v.state.agents, v.state.rules])) { try { save(); } catch {} }
  for (const l of v.lost) {
    const name = l.agent ? hooks[l.agent]?.name || l.agent : null;
    const title = name ? `The guard is no longer connected to ${name}` : 'The security check was turned off';
    addIncident({ category: 'protection', source: 'watch', severity: 'high', confidence: 'medium', rule: 'tamper', title, evidence: ['It was not done through Brynfort'], recommended: name ? 'If this was not you, reconnect it on the Coding agents page' : 'If this was not you, run: brynfort protection on', action: 'noticed' });
    if (config.notify) notify(`${title}, and not through Brynfort. ${name ? 'If this was not you, reconnect it on the Coding agents page.' : 'If this was not you, run: brynfort protection on'}`);
  }
  for (const e of v.refused) addIncident({ at: e.at, category: 'protection', source: 'cli', severity: 'high', confidence: 'high', rule: 'tamper', title: `An AI agent tried to ${e.title}`, evidence: e.evidence, action: 'refused' });
  return v.lost;
}
const LOCKED = { ok: false, locked: true, msg: "Brynfort is locked: only its owner can use it. Open it from the menu bar or run brynfort in a terminal." };
// A browser signs in with a one-time code from an opener (devmon, the menu bar) or the pasted token, and gets a session.
// A right answer always works; past 10 wrong ones a minute, wrong ones are answered 429 (so nobody can lock the owner out).
function sessionLogin(res, b) {
  const now = Date.now();
  AUTHS.fails = AUTHS.fails.filter((t) => now - t < 60_000);
  for (const [c, t] of AUTHS.codes) if (now - t > 60_000) AUTHS.codes.delete(c);
  const code = typeof b.code === 'string' ? b.code : '', token = typeof b.token === 'string' ? b.token.trim() : '';
  const ok = (code && AUTHS.codes.has(code) && AUTHS.codes.delete(code)) || (token && AUTH.equal(token, KEYS.token));
  if (!ok) {
    AUTHS.fails.push(now);
    return send(res, AUTHS.fails.length > 10 ? 429 : 401, { ok: false, msg: AUTHS.fails.length > 10 ? 'Too many wrong tries. Wait a minute.' : code ? 'That link has expired. Open Brynfort again.' : "That isn't Brynfort's key." });
  }
  const session = crypto.randomBytes(32).toString('hex'), all = browserSessions();
  all.set(sessionHash(session), { created: now, used: now });
  while (all.size > 20) { let oldest = null; for (const [h, v] of all) if (!oldest || v.used < all.get(oldest).used) oldest = h; all.delete(oldest); }
  saveSessions();
  return send(res, 200, { ok: true, session, msg: 'Unlocked.' });
}
function revokeSessions() { SESSIONS = new Map(); saveSessions(); return { ok: true, msg: 'Every browser is signed out. Open Brynfort again from the menu bar or with brynfort.' }; }
function loginCode() {
  const code = crypto.randomBytes(16).toString('hex');
  AUTHS.codes.set(code, Date.now());
  if (AUTHS.codes.size > 100) AUTHS.codes.delete(AUTHS.codes.keys().next().value);
  return { ok: true, code };
}

function send(res, code, body, type = 'application/json') {
  // nosniff: a page elsewhere can't run an answer as a script; frame-ancestors/DENY: nor frame the dashboard (clickjacking)
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
// at most `max` bytes (1 MB; 4 KB before anyone has proved who they are), so nobody can fill Brynfort's memory
function readBody(req, max = 1 << 20) {
  return new Promise((r) => {
    let b = '', over = false;
    req.on('data', (c) => { if (over) return; b += c; if (b.length > max) { over = true; b = ''; r({ tooBig: true }); req.resume(); } });
    req.on('end', () => { if (over) return; try { r(JSON.parse(b || '{}')); } catch { r({}); } });
  });
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    // DNS-rebinding guard: a hostile site that points its own domain at 127.0.0.1 still sends its domain as Host.
    const host = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!['localhost', '127.0.0.1', '::1'].includes(host)) return send(res, 403, { ok: false, msg: 'forbidden host' });
    // Another site (or another localhost port, which is "same-site") can't read our answers, but its <img>/<script>/no-cors
    // GETs still run: rerouting notifications (?client=bar), starting du scans or osascript. Browsers say who is asking;
    // only following a link to the dashboard itself is let through. curl, the hooks and the menu bar send no Sec-Fetch-Site.
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none' &&
      !(req.method === 'GET' && url.pathname === '/' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document')) return send(res, 403, { ok: false, msg: 'forbidden: cross-site request' });
    const route = `${req.method} ${url.pathname}`;
    if (!OPEN_ROUTES.has(route)) {
      const who = authOf(req, route);
      if (!who) return send(res, 401, LOCKED);
      if (who.proof) res.setHeader('X-DevMon-Proof', who.proof);
    }
    if (req.method === 'GET') {
      if (url.pathname === '/') return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
      if (url.pathname === '/treemap.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/treemap.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (url.pathname === '/ask.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/ask.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (url.pathname === '/diagnose.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/diagnose.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (url.pathname === '/brands.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/brands.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (url.pathname === '/roles.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'lib/roles.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (url.pathname === '/favicon.ico') return send(res, 204, '');
      if (url.pathname === '/api/config') return send(res, 200, settingsView(!!(await whoAsks(req)).agent));
      if (url.pathname === '/api/update') return send(res, 200, { version: VERSION, run: UPDATER.lastRun(STATE_DIR), log: UPDATER.logFile(STATE_DIR) });
      if (url.pathname === '/api/stats') {
        if (url.searchParams.get('client') === 'bar') Object.assign(BAR, { t: Date.now(), notify: url.searchParams.get('notify') || 'unknown' });
        if (!snap) await sample();
        return send(res, 200, snap);
      }
      if (url.pathname === '/api/packages') return send(res, 200, await packagesView(url.searchParams.has('refresh')));
      if (url.pathname === '/api/caches') return send(res, 200, await cachesAdvised(url.searchParams.has('refresh')));
      if (url.pathname === '/api/security') return send(res, 200, securityView());
      if (url.pathname === '/api/security/scan-files') return send(res, 200, fileScanView());
      if (url.pathname === '/api/security/incidents') return send(res, 200, incidentsView());
      if (url.pathname === '/api/disk-map/places') return send(res, 200, await diskPlaces());
      if (url.pathname === '/api/disk-map') {
        const sub = url.searchParams.get('path'), root = url.searchParams.get('root');
        if (sub) { try { return send(res, 200, { tree: (await scanDisk(sub, 2, root || DISK_HOME)).tree }); } catch (e) { return send(res, 400, { ok: false, msg: e.message }); } }
        if (root && root !== DISK_HOME) { // another place: a drive, the whole disk, or a typed folder
          const bad = folderProblem(root.length > 1 ? root.replace(/\/+$/, '') : root);
          if (bad) return send(res, 400, { ok: false, msg: bad });
          const dir = root.length > 1 ? root.replace(/\/+$/, '') : root, st = placeStatus(dir);
          if (st?.view) return send(res, 200, st.view);
          if (st?.error && !st.scanning) return send(res, 200, { error: st.error, root: dir });
          if (!st?.scanning) return send(res, 200, { idle: true, root: dir }); // starting a scan needs POST /api/disk-map/scan
          return send(res, 200, { scanning: true, startedAt: st.startedAt, root: dir });
        }
        return send(res, 200, diskHomeState());
      }
      if (url.pathname === '/api/observe') return send(res, 200, OBSERVED.view(spanOf(url.searchParams.get('r'))));
      if (url.pathname === '/api/explain') return send(res, 200, explainView(HIST24));
      if (url.pathname === '/api/patterns') return send(res, 200, patternsView(snap));
      if (url.pathname === '/api/disk-map/access') return send(res, 200, diskAccess());
      if (url.pathname === '/api/sessions') return send(res, 200, sessions());
      if (url.pathname === '/api/databases/log') { const of = url.searchParams.get('of'); return Object.hasOwn(MYDB.KINDS, of) ? send(res, 200, await mydbLog(of)) : ['postgres', 'redis'].includes(of) ? send(res, 200, await databaseLog(of)) : send(res, 400, { ok: false, say: 'Which log?' }); }
      if (url.pathname === '/api/databases') return send(res, 200, await databases());
      if (url.pathname === '/api/network') return send(res, 200, await networkView());
      if (url.pathname === '/api/stacks') return send(res, 200, await stacksView(url.searchParams.get('refresh') === '1'));
      if (url.pathname === '/api/history') {
        const h = PROC_HIST.get(+url.searchParams.get('pid'));
        return send(res, 200, h ? { name: h.name, group: h.group, samples: h.samples, growth: slopeMbPerMin(h.samples) } : { samples: [] });
      }
      if (url.pathname === '/api/range') return send(res, 200, rangeHistory(url.searchParams.get('r')));
      if (url.pathname === '/api/events') return send(res, 200, EVENTS.slice().reverse());
      if (url.pathname === '/api/chrome/tabs' || url.pathname === '/api/browser/tabs') { try { return send(res, 200, await browserTabs(url.searchParams.get('app'))); } catch (e) { return send(res, 200, { error: e.message }); } }
      if (url.pathname === '/api/claude/statusline') return send(res, 200, statusLineText(+url.searchParams.get('pid')), 'text/plain; charset=utf-8');
      if (url.pathname === '/api/log') {
        const s = config.services.find((x) => x.id === url.searchParams.get('id'));
        const f = s && path.join(LOG_DIR, s.id + '.log');
        if (!f || !fs.existsSync(f)) return send(res, 200, '(no log yet: Brynfort only logs services it started)', 'text/plain; charset=utf-8');
        const size = fs.statSync(f).size;
        return send(res, 200, readChunk(f, Math.max(0, size - 20000), 20000), 'text/plain; charset=utf-8');
      }
    }
    if (req.method === 'POST') {
      // Custom header => cross-origin requests need a preflight we never answer. Blocks other websites.
      if (req.headers['x-devmon'] !== '1') return send(res, 403, { ok: false, msg: 'forbidden' });
      const b = await readBody(req, url.pathname === '/api/session' ? 4096 : undefined);
      if (b.tooBig) return send(res, 413, { ok: false, msg: 'Too much data.' });
      if (url.pathname === '/api/session') return sessionLogin(res, b);
      const refused = await agentRefusal(req, url.pathname, b);
      if (refused) return send(res, 403, { ok: false, msg: refused });
      if (url.pathname === '/api/security/protection') return send(res, 200, setProtection(b.on, req));
      if (url.pathname === '/api/sessions/revoke') return send(res, 200, revokeSessions());
      if (url.pathname === '/api/login-code') return send(res, 200, loginCode());
      if (url.pathname === '/api/claude/pretool') { HOOK_CALLS.pretool++; HOOK_CALLS.lastPretool = Date.now(); const from = HOOK.incoming(url.searchParams.get('agent') || 'claude', b, () => !!agentHooks().cursor?.guard); return send(res, 200, forAgent(from.agent, 'guard', from.skip ? null : await preToolAnswer(from.body, +url.searchParams.get('pid'), from.agent)), 'application/json'); }
      if (url.pathname === '/api/claude/prompt') { HOOK_CALLS.prompt++; HOOK_CALLS.lastPrompt = Date.now(); const ag = HOOK.incoming(url.searchParams.get('agent') || 'claude', b).agent; return send(res, 200, forAgent(ag, 'prompt', promptContext(+url.searchParams.get('pid'))), 'application/json'); }
      const routes = {
        '/api/kill': () => kill(b.pid, b.force, b.seen),
        '/api/kill-group': () => killGroup(b.group),
        '/api/clear-cache': () => clearCache(b.path),
        '/api/clear-recommended': () => clearRecommended(b.paths),
        '/api/purge': () => purge(),
        '/api/free-memory': () => freeMemory(false, b.pids),
        '/api/service/start': () => startService(b.id, { force: b.force === true, stopFirst: Array.isArray(b.stopFirst) ? b.stopFirst : null }),
        '/api/service/stop': () => stopService(b.id),
        '/api/service/restart': () => restartService(b.id),
        '/api/service/adopt': () => adoptService(b.id),
        '/api/stacks/fix': () => stackFix(b.stack, b.fix),
        '/api/jvm/tool': () => jvmTool(b.pid, String(b.tool || '')),
        '/api/notice-action': () => noticeAction(b.id, String(b.action || '')),
        '/api/test-notification': async () => { notify('Test notification. Click it to open the dashboard; low-memory alerts also get buttons that fix things.', [{ kind: 'test', label: 'Try a button' }]); return { ok: true, msg: `Sent (via ${notifyVia()}).` }; },
        '/api/claude/install': async () => hookInstaller()(!!b.remove, PORT, b.agent || 'claude'),
        '/api/config': async () => saveSettings(b),
        '/api/service/cap': async () => {
          const s = config.services.find((x) => x.id === b.id); const v = Math.round(+b.capMb);
          if (!s || !(v >= 256 && v <= 8192)) return { ok: false, msg: 'Limit must be 256–8192 MB' };
          s.capMb = v; saveConfig(); return { ok: true, msg: `${s.name}: limit set to ${v} MB (applies on next start)` };
        },
        '/api/profile': () => applyProfile(b.id, { force: b.force === true, stopFirst: Array.isArray(b.stopFirst) ? b.stopFirst : null }),
        '/api/disk-map/scan': async () => {
          const root = normDir(String(b.root || ''));
          if (root && root !== DISK_HOME) { const bad = folderProblem(root); if (bad) return { ok: false, msg: bad }; PLACE_SCANS.delete(root); scanPlace(root).catch((e) => console.error('disk scan:', e.message)); return { ok: true, msg: 'Measuring…' }; }
          // keep showing the last map, marked as updating, instead of an empty wait
          if (DISK_SCAN.view) DISK_SCAN.view = { ...DISK_SCAN.view, cached: true }; else clearDiskView();
          scanDisk().catch((e) => console.error('disk scan:', e.message)); return { ok: true, msg: 'Measuring your home folder…' }; },
        '/api/disk-map/open-access': async () => { if (IS_LINUX) return { ok: false, msg: 'Only on macOS.' }; const r = await run('open', [FDA_SETTINGS]); return r.ok ? { ok: true, msg: 'Opened Full Disk Access in System Settings.' } : { ok: false, msg: r.err.split('\n')[0] }; },
        '/api/disk-map/show-node': async () => { if (IS_LINUX) return { ok: false, msg: 'Only on macOS.' }; const r = await run('open', ['-R', diskAccess().node]); return r.ok ? { ok: true, msg: 'Showing Node in Finder: drag it into the Full Disk Access list.' } : { ok: false, msg: r.err.split('\n')[0] }; },
        '/api/disk-map/restart': async () => { setTimeout(restartSelf, 300); return { ok: true, msg: 'Restarting Brynfort…' }; },
        '/api/disk-map/remove': () => removeDiskItem(b.path, b.action),
        '/api/packages/remove': () => removePackages(b.path),
        '/api/packages/duplicates': () => packageDuplicates(),
        '/api/security/scan': async () => { const v = await securityScanAll(); const n = [...v.items, ...v.programs.items].filter((i) => i.level && !i.trusted).length + (v.system.toLookAt || 0); return { ok: true, msg: n ? `Found ${n} thing${n > 1 ? 's' : ''} worth a look.` : 'Nothing suspicious found.' }; },
        '/api/security/quit': () => quitProgram(String(b.id || '')),
        '/api/patterns/apply-limit': () => applyLimit(String(b.id || ''), b.mb),
        '/api/patterns/save-profile': () => saveProfile(b.services, b.name),
        '/api/security/open-settings': () => openSettings(String(b.id || '')),
        '/api/security/secrets-scan': async () => { clearSecrets(); const v = await secretsScan(); const n = v.secrets.items.filter((i) => !i.trusted).length; return { ok: true, msg: n ? `Found ${n} thing${n > 1 ? 's' : ''} to fix.` : `Nothing exposed in ${v.secrets.repos} project${v.secrets.repos === 1 ? '' : 's'}.` }; },
        '/api/security/starts-scan': async () => { const s = (await startsScan()).starts, n = s.items.filter((i) => i.level).length, x = s.failed.length + s.failedMore; return { ok: true, msg: `${n ? `Found ${n} file${n > 1 ? 's' : ''} to look at.` : 'No risky or changed commands found.'}${x ? ` Couldn't check ${x}.` : ''}` }; },
        '/api/security/fix': () => fixSecret(String(b.id || '')),
        '/api/security/ignore': () => ignoreSecret(String(b.id || '')),
        '/api/security/ignore-all': () => ignoreSecrets(Array.isArray(b.ids) ? b.ids.slice(0, 500) : []),
        '/api/security/fix-all': () => fixSecrets(Array.isArray(b.ids) ? b.ids.slice(0, 500) : []),
        '/api/security/quarantine': () => quarantineItem(String(b.id || '')),
        '/api/security/restore': () => restoreItem(String(b.qid || '')),
        '/api/security/trust': () => trustItem(String(b.id || '')),
        '/api/security/reveal': () => revealSecurityItem(String(b.id || '')),
        '/api/security/trash': () => trashLinkItem(String(b.id || '')),
        '/api/security/scan-files': () => startFileScan(String(b.kind || ''), b.path),
        '/api/security/scan-files/cancel': () => cancelFileScan(),
        '/api/security/incident-group': () => reviewAgentGroup(String(b.rule || ''), b.upTo),
        '/api/security/incident': () => incidentAction(String(b.id || ''), String(b.action || ''), b.reason),
        '/api/security/scan-skip': () => setScanSkip(b.path, !!b.remove),
        '/api/security/trust-developer': () => setTrustDev(String(b.id || ''), b.remove ? String(b.remove) : null),
        '/api/security/quarantine-file': () => quarantineFile(String(b.id || ''), b.check === true),
        '/api/security/trash-file': () => trashScanItem(String(b.id || '')),
        '/api/disk-map/reveal': () => revealDiskItem(b.path),
        '/api/browser/close': async () => { try { return await closeTabs(b.ids, b.app); } catch (e) { return { ok: false, msg: e.message }; } },
        '/api/chrome/close': async () => { try { return await closeTabs(b.ids, b.app); } catch (e) { return { ok: false, msg: e.message }; } },
        '/api/events/clear': async () => { EVENTS = []; return saveEvents() ? { ok: true, msg: 'Cleared' } : { ok: false, msg: "Couldn't clear them: the file couldn't be saved. Is the disk full?" }; },
        '/api/observe/clear': async () => ((fs.rmSync(DB_SEEN, { force: true }), OBSERVED.clear()) ? { ok: true, msg: 'History cleared' } : { ok: false, msg: "Couldn't delete all of it. Look in the data/observe folder of Brynfort's own folder." }),
        '/api/settings': async () => applyQuickSettings(b),
        '/api/update': async () => startUpdate(),
      };
      if (routes[url.pathname]) { const r = await routes[url.pathname](); setTimeout(() => sample().catch(() => {}), 500); return send(res, 200, r); }
    }
    send(res, 404, { ok: false, msg: 'not found' });
  } catch (e) { send(res, 500, { ok: false, msg: e.message }); }
});

// ---------- start (only when run directly: `node server.js`, the login item, `brynfort run`) ----------
function start() {
  loadSpawned();
  try { fs.writeFileSync(path.join(STATE_DIR, 'node-path'), process.execPath + '\n', { mode: 0o600 }); } catch {} // for the hooks (claude/common.sh local_check)
  loadDiskCache(); // the last home map, shown at once while a fresh one runs
  watchAppsForever();
  let sampling = false;
  setInterval(async () => { if (sampling) return; sampling = true; try { await sample(); } catch (e) { console.error(e); } sampling = false; }, 5000);
  setTimeout(() => watchCheck(), _watchHooks.first).unref(); setInterval(() => watchCheck(), _watchHooks.every).unref();
  setInterval(() => watchDatabases().catch((e) => console.error('databases:', e.message)), DBW.EVERY).unref();
  setTimeout(checkForUpdate, 15000).unref(); setInterval(checkForUpdate, 24 * 3600 * 1000).unref();
  let tries = 0;
  server.on('error', (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    // a copy started by restartSelf: the old one is still closing, so try again for a few seconds
    if (process.env.DEVMON_RESTARTED && tries++ < 40) { setTimeout(() => server.listen(PORT, '127.0.0.1'), 250); return; }
    console.error(`Brynfort: port ${PORT} is already in use${/devmon/.test(process.env.XPC_SERVICE_NAME || '') || process.env.DEVMON_SUPERVISED ? '' : ' (is Brynfort already running? Open http://localhost:' + PORT + ')'}. Set another with PORT=… or "port" in ${CONFIG_FILE}.`);
    process.exit(1);
  });
  AUTHS.since = Infinity; // until it is known when this server began to listen, no signature counts
  server.on('listening', () => { AUTHS.since = AUTH.sinceFor(Date.now()); settleQuarantine(); }); // only the copy that got the port: another one may be moving something
  server.listen(PORT, '127.0.0.1', () => { console.log(`Brynfort → http://localhost:${PORT}  (settings: ${CONFIG_FILE})\nTo open it signed in, run: brynfort  (from a clone: node bin/brynfort.js)`); sample().catch(console.error); });
}
if (require.main === module) start();

// for tests (test/*.test.js); requiring this file does not start the server
module.exports = {
  serviceStatus, stopService, noteActivity, idleSince: (pid) => LAST_ACTIVE.get(pid), _cwdMap: cwdMap, keepSpawned, loadSpawned, SPAWNED_FILE, repoGit, FIRST, signalAll, forceLater, stopIfSame, ourSpawn, _stopHooks, _spawned: (id, pid, t) => { spawned[id] = pid; spawnedAt[id] = t; }, helped, helpedStop, loadHelped, resetHelped, _helpedHooks, _setLastPs: (l) => { LAST_PS = l; },
  leftovers,
  notify, noticeAction, NOTICES, guard,
  footprintDue, parseSysctl, parseFootprint, parseFootprints, footprintPids, isVmProcess, frameworkIn,
  stacksView, stackFix, STACK_FIXES, bin, realPy, stopKernel, pythonCard, localaiCard, getOllama, _pyHooks, _watched: (t) => { SYS_HIST.push({ t }); }, _held: (held) => { portCache = { t: Date.now(), map: {}, held }; },
  gorustCard, jvmSample, jvmTool, jcmdFor, isJava, JVM_HIST, _jvmHooks, BUILD_SEEN, BUILDS, followBuilds, stopHelper, killGroup, heavyOf, withDebug, javaProjects, roomFor, restartWorthy, goodSettings, withGuides, dockerGuide, javaGuide, nodeStack, nodeVersions, _nodeHooks, _javaReset: () => { JP.t = 0; },
  weekReport, safeWeek, loadDays, resetDays, recordBlocked,
  isGrowing, addEvent: (e) => addEvent(e), swapActivity: (h) => swapActivity(h), rewriteHistory: () => rewriteHistory(),
  resumeCmd,
  packagesView, removePackages, packageDuplicates,
  safeObserve, OBSERVED, historyExtras, explainView, whyAt, rangeHistory,
  listening, networkView, netSample, watchApps, loadUsage, resetUsage, _netHooks, recordPatterns, patternsView, COSTS, WATCHES, loadCosts, resetCosts, safeCosts, costOf, patternsSummary, safePatterns, resetPatterns, reloadPatterns, applyLimit, saveProfile,
  diskHomeState, loadDiskCache, forgetDiskScan: () => { DISK_SCAN.view = null; DISK_SCAN.error = null; DISK_SCAN.running = null; }, diskAccess,
  start, clearCache, clearRecommended, cachesAdvised, _cacheHooks, saveConfig, classify, cachePathProblem, userCaches, projectLabel, caches, parsePs, frameworkOf, forAgent, commandOf, kindOf, projectRoot, HEAVY, customHeavy, preToolDecision, blockedList, absorbOffline, applyQuickSettings, promptContext, statusLineText, level, newer,
  afterLinkScan, trashLinkItem, _linkHooks,
  _forceLater: forceLater, databases, _dbHooks, _dbReset: () => { dbReset(); PSQL.file = null; Object.assign(RDS, { until: 0, view: null, before: null }); }, redisView, databaseLog, mydbView, mydbLog, kubeCard, containers, doDocker, dockerCard, mobileCard, _mobHooks, MOB, _ctHooks, _ctReset: () => { Object.assign(CT, { t: 0, view: null, busy: null, df: null, dfAt: 0, info: null, infoAt: 0, of: '' }); CT.seen.clear(); }, NEXT_FIXES, HEAVY_DOCKER, COSTS_projectOf: projectOfCmd, preToolAnswer, watchDatabases, DB_TOLD, DB_SEEN, _dbStale: () => { DBS.t = 0; },
  kill, settingsView, saveSettings, detectServers, adoptService, CONFIG_FILE, STATE_DIR, sessions, scanDisk, removeDiskItem, diskView, setDiskMinBytes, diskStatus, clearDiskView, _diskHooks, diskPlaces, scanPlace, diskRuleProblem, placeViewOnly,
  startsScan, _startsHooks, watchCheck, keyFileItems, _watchHooks, WATCH_FILE, securityScan, securityView, revealSecurityItem, programsScan, quitProgram, clearPrograms, secretsScan, fixSecret, ignoreSecret, fixSecrets, ignoreSecrets, clearSecrets, _secretHooks, systemProtection, openSettings, _sysHooks, securityScanAll, _progHooks, quarantineItem, restoreItem, trustItem, clearSecurity, _secHooks,
  startUpdate, updateView, _updateHooks, _setUpdate: (v) => { updateInfo = v; ON_DISK.t = 0; },
  startService, applyProfile, startPlan, restartService, _startHooks, resetAsked,
  startFileScan, waitFileScan, setScanSkip, setTrustDev, cancelFileScan, fileScanView, incidentsView, incidentAction, reviewAgentGroup, recordCatch, closeGone, fileGone, addIncident, readLastScan, quarantineFile, settleQuarantine, _quarHooks, trashScanItem, forgetScanCache, _scanHooks, scanRoots,
  setProtection, guardWatch, _callerHooks, _guardReset: () => { GUARD_MISSED = 0; }, _setGuardRules: (on) => { config.guardSecurity = on; },
  _authReset: () => { AUTHS.fails = []; AUTHS.codes.clear(); }, _reloadSessions: () => { SESSIONS = null; }, KEYS,
  server, getConfig: () => config, setSnapshot: (s) => { snap = s; },
};
