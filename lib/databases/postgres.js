// The Postgres panel's rules. Pure apart from looking at a psql file: server.js runs the commands.
//   which program has the port (holderOf, holderKind) · which psql (psqlPlaces, fileProblem) · what psql is given (args,
//   env, login) · what came back (parse, failure) · what to say about it (judge, state)
// A port number says nothing about who listens there, so the program is looked at first, and a password is never sent in
// clear text. Everything a server sends is treated as text from a stranger.
'use strict';
const fs = require('fs');
const path = require('path');
const { plain } = require('../identity.js');

// ---------- which program ----------
const first = (c) => path.basename(String(c || '').split(/\s/, 1)[0].replace(/:$/, ''));
const isServer = (c) => /^(postgres|postmaster)$/.test(first(c)) && !isPart(c);
const isPart = (c) => /^(\S*\/)?(postgres|postmaster):\s/.test(String(c || '')); // "postgres: me shop idle": one connection, or one of its helpers
const CONTAINER = /^(com\.docker\.\S*|docker|dockerd|docker-proxy|docker-pr|vpnkit\S*|podman|gvproxy|colima|limactl|rootlesskit|rootlessport|slirp4netns|pasta)$/;
const TUNNEL = /^(ssh|autossh|sshd|kubectl|oc|cloud[-_]sql[-_]proxy|socat|haproxy|tsh|session-manager-plugin|flyctl|fly|railway|teleport)$/;
// postgres | container (Docker's own program, the database is behind it) | pooler | tunnel | other
function holderKind(p, server = isServer, own = 'postgres') {
  const c = String(p?.command || ''), exe = first(c);
  if (server(c)) return own;
  if (CONTAINER.test(exe) || /^\/Applications\/(Docker|OrbStack|Podman Desktop|Rancher Desktop)\.app\//.test(c) || /\.app\/Contents\/.*(OrbStack Helper|com\.docker\.)/.test(c)) return 'container';
  if (exe === 'ssh' && /[/.](_?lima|colima|podman|rancher-desktop)\//.test(c)) return 'container'; // Colima and Lima forward a container's port with ssh
  if (/^(pgbouncer|pgcat|odyssey|pgpool|pgdog)$/.test(exe)) return 'pooler';
  return TUNNEL.test(exe) ? 'tunnel' : 'other';
}
// two programs can hold one number on different addresses: "localhost" reaches the exact one first
function holderOf(held) {
  const at = (...hosts) => (held || []).find((h) => hosts.includes(h.host)), four = at('127.0.0.1') || at('*', '0.0.0.0', '[::]', '::') || null, six = at('::1');
  return four ? { ...four, host: '127.0.0.1' } : six ? { ...six, host: '::1' } : null;
}

// ---------- which psql ----------
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const newest = (a, b) => (parseInt(String(b).replace(/^\D+/, ''), 10) || 0) - (parseInt(String(a).replace(/^\D+/, ''), 10) || 0);
// the usual homes first, the newest version first; PATH last, because a project can put its own folder there
function psqlPlaces(pg = {}, PATH = '') {
  const versions = (base, only = () => true) => ls(base).filter(only).sort(newest).map((v) => path.join(base, v, 'bin/psql'));
  const brew = (b) => [...versions(`${b}/opt`, (v) => /^postgresql(@\d+)?$/.test(v)), `${b}/opt/libpq/bin/psql`, `${b}/bin/psql`];
  return [...new Set([pg.psql, ...brew('/opt/homebrew'), '/Applications/Postgres.app/Contents/Versions/latest/bin/psql', ...versions('/Library/PostgreSQL'), ...versions('/usr/lib/postgresql'),
    ...brew('/usr/local'), '/usr/bin/psql', ...String(PATH).split(':').filter((d) => path.isAbsolute(d)).map((d) => path.join(d, 'psql'))].filter(Boolean))];
}
// null = may be run
function fileProblem(file, uid = process.getuid?.(), names = /^psql(-?\d+)?$/) {
  if (!path.isAbsolute(String(file || '')) || !names.test(path.basename(file))) return 'Give the full path to a file named psql';
  try {
    const s = fs.statSync(file);
    if (!s.isFile() || !(s.mode & 0o111)) return 'That psql can\'t be run';
    if (s.mode & 0o002 || ![0, uid].includes(s.uid)) return 'Other people can change that psql, so Brynfort won\'t run it';
    return null;
  } catch { return 'There is no psql at that path'; }
}
const majorOf = (text) => +(String(text || '').match(/\(PostgreSQL\)\s+(\d+)/) || [])[1] || 0;

// ---------- what psql is given ----------
// a name, not a way to somewhere else: psql takes a whole connection string where a database name goes
const nameProblem = (v) => (/[\p{Cc}]/u.test(v) || String(v).length > 200 ? 'is not a valid name' : /=|^\s*postgres(ql)?:\/\//i.test(v) ? 'takes only the name, not a connection string' : null);
const quote = (v) => `'${String(v).replace(/[\\']/g, '\\$&')}'`;
const SQL = `select json_build_object(
  'conns', (select count(*) from pg_stat_activity where (backend_type = 'client backend' or (backend_type is null and datid is not null)) and pid <> pg_backend_pid()),
  'max', current_setting('max_connections')::int, 'reserved', current_setting('superuser_reserved_connections')::int,
  'shared_buffers', current_setting('shared_buffers'), 'work_mem', current_setting('work_mem'), 'version', split_part(current_setting('server_version'), ' ', 1))`.replace(/\s+/g, ' ');
const args = ({ port, user, db }) => ['-X', '-w', '-qAt', '-h', 'localhost', '-p', String(port), '-U', String(user), '-d', `dbname=${quote(db)}`, '-c', SQL];
// How a login may go. An honest Postgres never needs the password in clear text here. MD5 is weak, and still what older
// images use, so only a program known to be Postgres, Docker or a pooler gets it. psql before 16 can't be told any of this.
function login(kind, major) {
  const known = ['postgres', 'container', 'pooler'].includes(kind);
  return major >= 16 ? { methods: known ? 'scram-sha-256,md5,none' : 'scram-sha-256,none', password: true } : { methods: null, password: known };
}
// a short environment of its own: PGHOSTADDR, PGSERVICE or PGOPTIONS around Brynfort would move or change the connection
function env({ host, kind, major, password, options = true, from = process.env }) {
  const l = login(kind, major), e = { HOME: from.HOME, PATH: '/usr/bin:/bin', LC_ALL: 'C', PGHOSTADDR: host, PGCONNECT_TIMEOUT: '3', PGCLIENTENCODING: 'UTF8', PGAPPNAME: 'brynfort', PGGSSENCMODE: 'disable' };
  if (options) e.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=2000 -c lock_timeout=200 -c search_path=pg_catalog';
  if (l.methods) e.PGREQUIREAUTH = l.methods;
  if (!l.password) e.PGPASSFILE = '/nonexistent/brynfort'; else if (from.PGPASSFILE) e.PGPASSFILE = from.PGPASSFILE; // else ~/.pgpass, which psql reads itself
  const pw = password || from.PGPASSWORD; if (pw && l.password) e.PGPASSWORD = pw;
  return e;
}

// ---------- what came back ----------
// → the numbers, or null: what wasn't read is never a zero
function parse(out) {
  let d; try { d = JSON.parse(String(out).trim()); } catch { return null; }
  const n = (v) => Number.isInteger(v) && v >= 0, s = (v) => typeof v === 'string' && v.length < 40;
  return d && n(d.conns) && n(d.max) && d.max > 0 && n(d.reserved) && s(d.shared_buffers) && s(d.work_mem) && s(d.version) ? d : null;
}
// psql's words → which kind of failure. A server may speak another language: then it is "refused", with its words as detail
function failure(err) {
  const lines = String(err || '').split('\n').filter((l) => l.trim() && !/^(WARNING|NOTICE|HINT)\b/.test(l)), all = lines.join('\n');
  const state = /authentication method requirement|requires? .*authentication.* but|weak/i.test(all) ? 'weak-login'
    : /no password supplied/i.test(all) ? 'needs-password' : /password authentication failed/i.test(all) ? 'wrong-password'
      : /too many clients|remaining connection slots|too many connections/i.test(all) ? 'full' : /role ".*" does not exist/i.test(all) ? 'no-user'
        : /database ".*" does not exist/i.test(all) ? 'no-database' : /starting up|shutting down|recovery mode/i.test(all) ? 'busy'
          : /unsupported startup parameter/i.test(all) ? 'no-options' : /backend_type.*does not exist|json_build_object.*does not exist/i.test(all) ? 'too-old'
            : /connection refused|no such file or directory/i.test(all) ? 'not-running' : 'refused';
  return { state, detail: plain((lines.find((l) => /FATAL|ERROR/.test(l)) || lines.at(-1) || '').replace(/^.*?(FATAL|ERROR):\s*/, ''), 200) };
}

// ---------- what to say ----------
const SAY = {
  'not-running': () => 'Not running.',
  'other-port': (x) => `Running on port ${x.other}, but Settings says ${x.port}.`,
  'other-account': (x) => `Something listens on port ${x.port} under another account. If it is your Postgres, fill in its user in Settings.`,
  'not-postgres': (x) => `Port ${x.port} belongs to ${x.name}, not to Postgres.`,
  'no-psql': () => 'Running. Its numbers need the psql program, which isn\'t installed here.',
  'old-psql': () => 'Your saved password wasn\'t sent: that is only safe with psql 16 or newer.',
  'bad-name': (x) => `The ${x.field} in Settings ${x.why}.`,
  'needs-password': () => 'Running, but it needs a password. Add it in Settings or in ~/.pgpass.',
  'wrong-password': () => 'Running, but it didn\'t accept the user or password in Settings.',
  'weak-login': () => 'Running, but it asks for the password in an unsafe way, so Brynfort didn\'t send it.',
  'no-user': (x) => `Running, but it has no user "${x.user}". Set the right one in Settings.`,
  'no-database': (x) => `Running, but it has no database "${x.db}". Set the right one in Settings.`,
  full: () => 'Every connection is taken: Postgres turns new ones away.',
  busy: () => 'Starting up or shutting down.',
  'too-old': () => 'This version is too old for Brynfort to read. It needs Postgres 10 or newer.',
  timeout: () => 'It didn\'t answer in time.',
  'bad-reply': () => 'It answered, but not with numbers Brynfort understands.',
  refused: () => 'It refused the question.',
};
const OFF = new Set(['not-running', 'other-port', 'other-account', 'not-postgres', 'no-psql']);
const state = (s, x = {}) => ({ state: s, lv: s === 'full' ? 'bad' : OFF.has(s) ? 'off' : 'warn', say: SAY[s](x), ...(x.detail ? { detail: x.detail } : {}) });
const NEAR = 0.8;
function judge(d) {
  const room = Math.max(1, d.max - d.reserved), near = d.conns >= room * NEAR; // the last few are kept for the administrator
  return { state: 'ok', lv: near ? 'warn' : 'ok', say: near ? `${d.conns} of ${room} connections are in use. When they run out, new ones are refused.` : `Running, ${d.conns} connection${d.conns === 1 ? '' : 's'} open.`,
    conns: d.conns, max_connections: d.max, shared_buffers: d.shared_buffers, work_mem: d.work_mem, version: d.version };
}
// after these it waits: each try would cost a connection, or a line in the server's log
const WAIT = { full: 60e3, 'wrong-password': 5 * 60e3, 'weak-login': 5 * 60e3, timeout: 60e3 };

// ---------- memory ----------
// Postgres is many processes over one shared block, and ps counts that block in each. On Linux the parts are known: a
// process keeps its own memory, and the shared part is counted once, in the first. Unreadable: left as it was.
function ownMemory(list, statusOf) {
  const kb = (t, k) => { const m = String(t || '').match(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm')); return m ? +m[1] * 1024 : null; };
  const own = new Map(list.filter((p) => isServer(p.command)).map((p) => [p.pid, [p]]));
  for (const p of list) if (isPart(p.command) && own.has(p.ppid)) own.get(p.ppid).push(p);
  for (const all of own.values()) {
    const m = all.map((p) => { const t = statusOf(p.pid); return [kb(t, 'RssAnon'), kb(t, 'RssFile'), kb(t, 'RssShmem')]; });
    if (m.some((x) => x.includes(null))) continue;
    const most = (i) => Math.max(...m.map((x) => x[i]));
    all.forEach((p, i) => { p.rss = m[i][0] + (i ? 0 : most(1) + most(2)); });
  }
}

module.exports = { SQL, isServer, isPart, holderKind, holderOf, psqlPlaces, fileProblem, majorOf, nameProblem, args, login, env, parse, failure, state, judge, WAIT, ownMemory };
