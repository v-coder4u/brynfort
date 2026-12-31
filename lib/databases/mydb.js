// MySQL, MariaDB and MongoDB, seen from outside: no login, no question to the database, no password. Everything comes
// from what Brynfort already has (the list of programs, who listens on which port, Docker's containers) and from names
// of files. What can't be seen that way is said to be unknown.
//   kindOf (which program) · find (everything → one view for each kind) · version · logPlaces · namedLog
'use strict';
const fs = require('fs');
const path = require('path');
const { plain } = require('../identity.js');

const KINDS = { mysql: { name: 'MySQL', port: 3306, exe: 'mysqld' }, mariadb: { name: 'MariaDB', port: 3306, exe: 'mariadbd' }, mongodb: { name: 'MongoDB', port: 27017, exe: 'mongod' } };
const FAMILY = { mysql: 'sql', mariadb: 'sql', mongodb: 'mongodb' };
// ---------- which program ----------
// the first word, also when its folder has a space in it, as apps that bring a database have
const EXE = /^((?:[^\s/]*\/|Application Support\/|(?:[^\s/]+ ){1,4}[^\s/]*\.app\/)*)(mysqld|mariadbd|mongod)(?=\s|$)/;
const exeOf = (c) => { const m = EXE.exec(String(c || '').slice(0, 2048)); return m ? { file: m[1] + m[2], name: m[2] } : null; };
function kindOf(command) {
  const e = exeOf(command); if (!e) return null;
  return e.name === 'mongod' ? 'mongodb' : e.name === 'mariadbd' || /mariadb/i.test(e.file) ? 'mariadb' : 'mysql'; // older MariaDB calls its server mysqld too
}
const opt = (command, name) => { const m = String(command).match(new RegExp(`\\s--?${name.replace(/-/g, '[-_]')}(?:=|\\s+)(\\S+)`)); return m ? m[1] : ''; };
const IMAGE = { mysql: /^(mysql|mysql-server|percona|percona-server)$/, mariadb: /^mariadb$/, mongodb: /^(mongo|mongodb|mongodb-community-server|mongodb-enterprise-server|mongodb-atlas-local)$/ };
const imageKind = (image) => { const n = String(image || '').split('@')[0].split('/').pop().split(':')[0]; return Object.keys(IMAGE).find((k) => IMAGE[k].test(n)) || null; };

// ---------- port, and who can reach it ----------
const X_PORT = new Set([33060, 33062]); // MySQL's second way in (X Protocol) and its port for administrators
function portOf(kind, command, ports) {
  const all = (ports || []).map(Number).filter((p) => p > 0), said = +opt(command, 'port') || 0;
  return all.includes(said) ? said : all.includes(KINDS[kind].port) ? KINDS[kind].port : all.filter((p) => !X_PORT.has(p)).sort((a, b) => a - b)[0] || null;
}
const HERE = /^(127(\.\d{1,3}){3}|\[?::1\]?|localhost)$/;
// held: who listens on one port. true: other devices can try it, unless a firewall stops them. null: it couldn't be seen
const openTo = (held) => (!held?.length ? null : held.some((h) => h.host && !HERE.test(h.host)));

// ---------- version, only from the folder it was started from ----------
const IN_PATH = [/\/Cellar\/([^/]+)\/(\d+(?:\.\d+)+)/, /\/(mysql|mariadb|mongodb)[^/]*?-(\d+\.\d+\.\d+)(?=[^/]*\/)/i, /\/(mysql|mariadb|mongodb)\/(\d+(?:\.\d+)+)(?=[^/]*\/)/i];
const inPath = (f) => { for (const re of IN_PATH) { const m = re.exec(f); if (m) return { formula: m[1], version: m[2] }; } return {}; };
// where a path really leads, and when the newest link on the way was made
function follow(file) {
  try {
    let at = '/', made = 0; for (const x of path.resolve(file).split('/').filter(Boolean)) { at = path.join(at, x); const s = fs.lstatSync(at); if (s.isSymbolicLink()) made = Math.max(made, s.mtimeMs); }
    return { file: fs.realpathSync(file), made };
  } catch { return null; }
}
// A link changed after the start leads to another version than the one that runs: then the running one isn't known
function version(file, since, look = follow) {
  const direct = inPath(file); if (direct.version) return direct;
  const r = path.isAbsolute(file) ? look(file) : null, v = r ? inPath(r.file) : {}; if (!v.version) return {};
  return since == null ? { formula: v.formula } : r.made > since ? { formula: v.formula, newer: v.version } : v;
}

// ---------- how it was started ----------
const SHELL = /^-?(\S*\/)?(ba|z|fi|da|k)?sh(\s|$)/, SAFE = /(mysqld|mariadbd)[-_]safe/;
function startOf(p, { byPid, file, formula, agents, unit }) {
  if (unit) return { how: `System service ${plain(unit, 60)}`, login: true };
  const brew = /\/(Cellar|homebrew\/opt|usr\/local\/opt|\.linuxbrew\/opt)\//.test(file), opened = (file.match(/\/opt\/([^/]+)\/s?bin\//) || [])[1];
  if (brew) { const job = [opened, formula].find((f) => f && agents.includes(`homebrew.mxcl.${f}.plist`)); if (job && /^[\w@.+-]{1,60}$/.test(job)) return { how: 'Homebrew, starts at login', login: true, stop: `brew services stop ${job}` }; }
  let q = p, hand = false; for (let i = 0; i < 6 && q; i++) { q = byPid.get(q.ppid); if (q && SHELL.test(q.command) && !SAFE.test(q.command)) hand = true; }
  const app = (file.match(/^\/Applications\/([^/]{1,40}?)(?:\.app)?\//) || file.match(/\/(DBngin|Herd)\//) || [])[1];
  return { how: [app ? `Part of ${plain(app, 40)}` : brew ? 'Homebrew' : '', hand ? 'started in a terminal' : ''].filter(Boolean).join(', ').replace(/^s/, 'S') };
}
const bytes = (v) => { const m = /^(\d{1,15})([KMGT]?)$/i.exec(v || ''); return m ? m[1] * 1024 ** ' KMGT'.indexOf(m[2].toUpperCase() || ' ') : null; };
function cacheOf(kind, command) { // only when it stands in the command itself: a settings file isn't opened, it can hold a password
  if (kind !== 'mongodb') return bytes(opt(command, 'innodb-buffer-pool-size'));
  const g = opt(command, 'wiredTigerCacheSizeGB'); return /^\d{1,5}(\.\d{1,6})?$/.test(g) && +g > 0 ? Math.round(g * 2 ** 30) : null;
}

// ---------- what is there ----------
const num = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const size = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.max(1, Math.round(b / 2 ** 20))} MB`);
// list: programs · map: pid → ports · holders(port) → [{ pid, host }] · boxes: Docker's containers, or null when they couldn't be read
// (dark: true then) · mem(id) → bytes or null · installed(kind) · agents: names of Homebrew's login files · place(pid) → { box, unit } on Linux
function find({ list, map, holders, boxes = null, dark = false, mem = () => null, installed = () => false, agents = [], place = () => ({}), look = follow }) {
  const byPid = new Map(list.map((p) => [p.pid, p])), out = { mysql: [], mariadb: [], mongodb: [] };
  for (const p of list) {
    const kind = kindOf(p.command); if (!kind) continue;
    const { box, unit } = place(p.pid) || {}; if (box && boxes) continue; // its container is in Docker's own list
    const since = p.born ? Math.round((p.born[0] + p.born[1]) / 2) : null, ports = map[p.pid], port = portOf(kind, p.command, ports), { file } = exeOf(p.command), v = version(file, p.born ? p.born[0] : null, look), mine = (n) => holders(n).filter((h) => h.pid === p.pid);
    const x = kind === 'mysql' ? (ports || []).map(Number).find((n) => n !== port && X_PORT.has(n)) : null;
    out[kind].push({ pid: p.pid, mine: !!p.mine, port, open: port ? openTo(mine(port)) : null, rss: p.rss ?? null, since, version: v.version || null, newer: v.newer || null, cache: cacheOf(kind, p.command), set: /\s--replSet[= ]/.test(p.command),
      second: x ? { port: x, open: openTo(mine(x)) } : null, ...(box ? { how: 'In a container' } : startOf(p, { byPid, file, formula: v.formula, agents, unit })) });
  }
  const stopped = {};
  for (const c of boxes || []) {
    const kind = imageKind(c.image); if (!kind) continue;
    if (c.state !== 'running') { stopped[kind] ||= c.name; continue; }
    const at = c.ports.find((x) => x.inside === KINDS[kind].port) || null;
    out[kind].push({ box: c.name, id: c.id, image: c.image, port: at?.port || null, inside: !at, open: at ? openTo(holders(at.port)) : false, rss: mem(c.id), since: c.start || null, version: null, how: `In the container ${c.name}`, cache: null, second: null });
  }
  const views = {}, live = Object.entries(out).flatMap(([kind, l]) => l.map((s) => ({ kind, s })));
  for (const kind of Object.keys(KINDS)) {
    const servers = out[kind].sort((a, b) => (b.port === KINDS[kind].port) - (a.port === KINDS[kind].port) || (b.rss || 0) - (a.rss || 0)), { name } = KINDS[kind];
    if (servers.length) views[kind] = view(kind, name, servers, live.filter((x) => FAMILY[x.kind] === FAMILY[kind]));
    else if (stopped[kind] || installed(kind)) views[kind] = { state: 'not-running', lv: 'off', name, kind, say: 'Not running.', help: dark ? 'What runs in Docker couldn\'t be read, so it may run there.' : stopped[kind] ? `The container ${stopped[kind]} is stopped.` : `It is installed, but takes no memory now.` };
  }
  return views;
}
const where = (s) => (s.box ? `in the container ${s.box}` : s.port ? `on port ${s.port}` : 'on a port Brynfort can\'t see');
function say(s) {
  if (s.box && s.inside) return `Running in the container ${s.box}, for other containers only.`;
  if (!s.port) return s.mine === false ? 'Running under another account, so its port can\'t be seen.' : 'Running, but no open port was seen.';
  return `Running on port ${s.port}${s.open === true ? ', and other devices can reach it.' : s.open === false ? ', for this computer only.' : '.'}`;
}
function view(kind, name, servers, family) {
  const s = servers[0], sizes = servers.map((x) => x.rss), used = sizes.some((x) => x == null) ? null : sizes.reduce((a, b) => a + b, 0), all = family.map((x) => x.s);
  // three that share one job (a replica set) are meant to run together
  const twice = all.length > 1 && !all.every((x) => x.set), held = twice && all.every((x) => x.rss != null) ? all.reduce((a, x) => a + x.rss, 0) : null, stop = twice && all.find((x) => x.stop)?.stop;
  return { state: 'ok', lv: 'ok', name, kind, servers, port: s.port, used, open: servers.some((x) => x.open === true) ? true : servers.every((x) => x.open === false) ? false : null,
    say: servers.length > 1 ? `${servers.length} ${name} servers are running.` : say(s),
    twice: twice ? `${all.length} servers do the same kind of work: ${num(family.map((x) => `${KINDS[x.kind].name} ${where(x.s)}`))}.${held ? ` Together they hold ${size(held)}.` : ''} If your projects need only one, you can stop the other. Look first which one holds your data.` : '', ...(stop ? { stop } : {}) };
}
// each server's programs. usersOf(server) → what lib/databases/users.js says, or null
function withUsers(views, usersOf) {
  for (const v of Object.values(views)) if (v.servers) { for (const s of v.servers) s.users = s.port ? usersOf(s) : null; if (v.servers.length === 1 && v.servers[0].users?.list.length) v.users = v.servers[0].users; }
  return views;
}

// ---------- its log ----------
const ls = (d) => { try { return fs.readdirSync(d).map((n) => path.join(d, n)); } catch { return []; } };
const BREW = ['/opt/homebrew/var', '/usr/local/var', '/home/linuxbrew/.linuxbrew/var'];
const LOG_DIRS = { mysql: [...BREW.map((d) => `${d}/mysql`), '/usr/local/mysql/data', '/var/log/mysql', '/var/log'], mariadb: [...BREW.flatMap((d) => [`${d}/mariadb`, `${d}/mysql`]), '/var/log/mariadb', '/var/log/mysql'], mongodb: [...BREW.map((d) => `${d}/log/mongodb`), '/var/log/mongodb'] };
const LOG_NAME = { mysql: /\/([^/]+\.err|error\.log|mysqld\.log)$/, mariadb: /\/([^/]+\.err|error\.log|mariadb\.log)$/, mongodb: /\/mongod?\.log$/ };
const logPlaces = (kind) => LOG_DIRS[kind].flatMap(ls).filter((f) => LOG_NAME[kind].test(f));
// the log its own command names. MySQL adds .err to a name without an ending, and starts from its data folder
function namedLog(kind, command) {
  const f = opt(command, kind === 'mongodb' ? 'logpath' : 'log-error').replace(/^(["'])(.*)\1$/, '$2'), data = opt(command, 'datadir'); if (!f || /^(stderr|-.*)$/.test(f)) return '';
  if (kind === 'mongodb') return f;
  const full = path.extname(f) ? f : `${f}.err`; return path.isAbsolute(full) ? full : path.isAbsolute(data) ? path.join(data, full) : '';
}
// mongod keeps its log open next to its output, and Homebrew sends the output to another file
const openLog = (kind, files, pid) => (kind === 'mongodb' ? files.find((f) => f.pid === pid && f.type === 'REG' && !/^[012]$/.test(f.fd) && LOG_NAME.mongodb.test(f.name))?.name || '' : '');
const INSTALLED = { mysql: ['opt/mysql/bin/mysqld'], mariadb: ['opt/mariadb/bin/mariadbd'], mongodb: ['opt/mongodb-community/bin/mongod', 'bin/mongod'] };
const installed = (kind, has = fs.existsSync) => ['/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'].flatMap((d) => INSTALLED[kind].map((f) => `${d}/${f}`)).concat({ mysql: ['/usr/local/mysql/bin/mysqld'], mariadb: ['/usr/sbin/mariadbd'], mongodb: ['/usr/bin/mongod'] }[kind]).some((f) => has(f));
module.exports = { KINDS, kindOf, imageKind, portOf, openTo, version, find, withUsers, logPlaces, namedLog, openLog, installed };
