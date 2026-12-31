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
  'max', current_setting('max_connections')::int, 'reserved', current_setting('superuser_reserved_connections')::int + coalesce(current_setting('reserved_connections', true)::int, 0),
  'shared_buffers', current_setting('shared_buffers'), 'work_mem', current_setting('work_mem'), 'version', split_part(current_setting('server_version'), ' ', 1))`.replace(/\s+/g, ' ');
// The details, in the same psql run and BEFORE the line above: psql's exit code is the last one's, so details that fail
// cost only themselves. No SQL text is asked for, here or anywhere. A connection this user may not see has no
// backend_type: it is counted as hidden. "for" is in seconds. pg_blocking_pids and pg_locks are read only for what waits.
// cport: the port a program on this computer connects from, so its connection can be tied to that program (tagged)
const CPORT = (t) => `case when ${t}client_addr << '127.0.0.0/8' or ${t}client_addr = '::1' then ${t}client_port end`;
const MORE = `with c as (select pid, datname, usename, application_name as app, state, backend_type, wait_event_type, query_start, xact_start, state_change, ${CPORT('')} as cport
    from pg_stat_activity where (backend_type = 'client backend' or (backend_type is null and datid is not null)) and pid <> pg_backend_pid()),
  w as (select c.*, (select min((to_jsonb(l)->>'waitstart')::timestamptz) from pg_locks l where l.pid = c.pid and not l.granted) as since from c where wait_event_type = 'Lock' order by query_start limit 20),
  e as (select w.*, b.pid as by_pid from w cross join lateral (select x as pid from unnest(pg_blocking_pids(w.pid)) x order by x in (select pid from w), x limit 1) b)
  select json_build_object('part', 'more', 'up', extract(epoch from pg_postmaster_start_time())::bigint,
  'active', (select count(*) from c where state in ('active', 'fastpath function call')), 'idle', (select count(*) from c where state = 'idle'),
  'open', (select count(*) from c where state like 'idle in transaction%'), 'hidden', (select count(*) from c where backend_type is null),
  'other', (select count(*) from c where backend_type is not null and (state is null or state not in ('active', 'fastpath function call', 'idle') and state not like 'idle in transaction%')),
  'waiting', (select count(*) from c where wait_event_type = 'Lock'),
  'longest', (select json_build_object('app', app, 'user', usename, 'db', datname, 'cport', cport, 'for', greatest(0, extract(epoch from clock_timestamp() - query_start))::bigint, 'lock', coalesce(wait_event_type = 'Lock', false)) from c where state = 'active' and query_start is not null order by query_start limit 1),
  'tx', (select json_build_object('app', app, 'user', usename, 'db', datname, 'cport', cport, 'for', greatest(0, extract(epoch from clock_timestamp() - xact_start))::bigint, 'quiet', greatest(0, extract(epoch from clock_timestamp() - state_change))::bigint) from c where state like 'idle in transaction%' and xact_start is not null order by xact_start limit 1),
  'waits', (select coalesce(json_agg(x), '[]') from (select e.app, e.usename as user, e.datname as db, e.cport, greatest(0, extract(epoch from clock_timestamp() - e.since))::bigint as for, greatest(0, extract(epoch from clock_timestamp() - e.query_start))::bigint as ran,
    a.application_name as by_app, a.usename as by_user, a.backend_type as by_type, a.state as by_state, ${CPORT('a.')} as by_cport, greatest(0, extract(epoch from clock_timestamp() - a.xact_start))::bigint as by_for, e.by_pid in (select pid from w) as by_waits
    from e left join pg_stat_activity a on a.pid = e.by_pid order by by_waits, e.query_start limit 5) x),
  'count', (select count(*) from pg_database where not datistemplate),
  'dbs', (select coalesce(json_agg(x), '[]') from (select d.datname as name, (select count(*) from c where c.datname = d.datname) as conns, s.deadlocks, s.temp_files, s.temp_bytes, extract(epoch from s.stats_reset)::bigint as since
    from pg_database d left join pg_stat_database s on s.datid = d.oid where not d.datistemplate order by 2 desc, 1 limit 50) x))::jsonb`.replace(/\s+/g, ' ');
// measuring reads the size of every file of a database, so it is asked now and then (SIZES_EVERY), not each time
const SIZES = `select json_build_object('part', 'sizes', 'of', (select coalesce(json_agg(x), '[]') from (select datname as name,
  case when has_database_privilege(oid, 'CONNECT') or pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') then pg_database_size(oid) end as bytes
  from pg_database where not datistemplate order by datname limit 50) x))::jsonb`.replace(/\s+/g, ' ');
const SIZES_EVERY = 10 * 60e3;
const args = ({ port, user, db, sizes }) => ['-X', '-w', '-qAt', '-h', 'localhost', '-p', String(port), '-U', String(user), '-d', `dbname=${quote(db)}`, ...(sizes ? ['-c', SIZES] : []), '-c', MORE, '-c', SQL];
// How a login may go. An honest Postgres never needs the password in clear text here. MD5 is weak, and still what older
// images use, so only a program known to be Postgres, Docker or a pooler gets it. psql before 16 can't be told any of this.
function login(kind, major) {
  const known = ['postgres', 'container', 'pooler'].includes(kind);
  return major >= 16 ? { methods: known ? 'scram-sha-256,md5,none' : 'scram-sha-256,none', password: true } : { methods: null, password: known };
}
// a short environment of its own: PGHOSTADDR, PGSERVICE or PGOPTIONS around Brynfort would move or change the connection
function env({ host, kind, major, password, options = true, from = process.env }) {
  const l = login(kind, major), e = { HOME: from.HOME, PATH: '/usr/bin:/bin', LC_ALL: 'C', PGHOSTADDR: host, PGCONNECT_TIMEOUT: '3', PGCLIENTENCODING: 'UTF8', PGAPPNAME: 'brynfort', PGGSSENCMODE: 'disable' };
  if (options) e.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=1500 -c lock_timeout=200 -c search_path=pg_catalog';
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
// psql's whole answer → { basic, more, sizes }: one line each. What is missing or odd is null, and said to be unread.
function split(out) {
  const rest = [], got = {};
  for (const l of String(out).split('\n')) { const part = (l.match(/"part": ?"(more|sizes)"/) || [])[1]; if (!part) { rest.push(l); continue; } try { got[part] = JSON.parse(l); } catch {} } // a quote inside a name is escaped, so a name can't pass for this
  return { basic: parse(rest.join('\n')), more: parseMore(got.more), sizes: parseSizes(got.sizes) };
}
const count = (v) => Number.isSafeInteger(v) && v >= 0, maybe = (v) => (count(v) ? v : null);
const name = (v) => (typeof v === 'string' && plain(v, 63)) || null; // apps name themselves: text from a stranger
const from = (p) => (count(p) && p > 0 && p < 65536 ? { cport: p } : {});
function parseMore(d) {
  if (!d || !['up', 'active', 'idle', 'open', 'hidden', 'other', 'waiting', 'count'].every((k) => count(d[k])) || !Array.isArray(d.waits) || !Array.isArray(d.dbs)) return null;
  const one = (x) => (x && count(x.for) ? { app: name(x.app), user: name(x.user), db: name(x.db), for: x.for, ...from(x.cport) } : null), tx = one(d.tx), longest = one(d.longest);
  return { up: d.up, active: d.active, idle: d.idle, open: d.open, hidden: d.hidden, other: d.other, waiting: d.waiting, count: d.count,
    longest: longest && { ...longest, lock: d.longest.lock === true }, tx: tx && { ...tx, quiet: maybe(d.tx.quiet) },
    waits: d.waits.slice(0, 5).filter(Boolean).map((w) => ({ app: name(w.app), user: name(w.user), db: name(w.db), for: maybe(w.for), query: maybe(w.ran), ...from(w.cport), by: { app: name(w.by_app), user: name(w.by_user), type: name(w.by_type), state: name(w.by_state), for: maybe(w.by_for), ...from(w.by_cport) } })),
    dbs: d.dbs.slice(0, 50).filter((x) => x && name(x.name)).map((x) => ({ name: name(x.name), conns: maybe(x.conns), deadlocks: maybe(x.deadlocks), temp_files: maybe(x.temp_files), temp_bytes: maybe(x.temp_bytes), since: maybe(x.since) })) };
}
const parseSizes = (d) => (d && Array.isArray(d.of) ? Object.fromEntries(d.of.slice(0, 50).filter((x) => x && name(x.name)).map((x) => [name(x.name), maybe(x.bytes)])) : null);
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
// shown when the row is opened: why its numbers are missing, and what can be done
const HELP = {
  'other-port': 'If this is the one you want to see, change the port in Settings.', 'other-account': 'Brynfort asks it only after you fill in its user in Settings.',
  'not-postgres': 'If your Postgres uses another port, set that port in Settings.',
  'no-psql': 'Install Postgres\'s own command to see connections and sizes here. This doesn\'t install a server.',
  'old-psql': 'A newer psql can refuse to send a password in an unsafe way. Install version 16 or newer.',
  'needs-password': 'Brynfort never guesses a password. With one, it asks only for numbers and names, never for your SQL or the rows in your tables.',
  'wrong-password': 'Correct it in Settings. Until then Brynfort tries again only every 5 minutes, to keep your server\'s log short.',
  'weak-login': 'Its login rules (pg_hba.conf) probably say "password", which sends it in clear text. "scram-sha-256" is the safe choice.',
  full: 'Close an app that uses it. If this happens often, a connection pool in the app usually helps.',
  busy: 'Apps get an error until this is done. After a crash it can take longer.', timeout: 'It may be very busy. Brynfort tries again in a minute.',
};
const OFF = new Set(['not-running', 'other-port', 'other-account', 'not-postgres', 'no-psql']);
const state = (s, x = {}) => ({ state: s, lv: s === 'full' ? 'bad' : OFF.has(s) ? 'off' : 'warn', say: SAY[s](x), ...(HELP[s] ? { help: HELP[s] } : {}), ...(x.detail ? { detail: x.detail } : {}) });
const NEAR = 0.8;
const LONG_WAIT = 5, LONG_OPEN = 5 * 60; // seconds: shorter ones are everyday work
const lasts = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min` : `${Math.floor(s / 86400)} d ${Math.floor(s % 86400 / 3600)} h`);
// ties the connections named in the details to projects: of(port) → a project's name or ''
function tagged(m, of) {
  const t = (x) => { const p = x?.cport ? of(x.cport) : ''; return p ? { ...x, project: p } : x; };
  return { ...m, longest: t(m.longest), tx: t(m.tx), waits: m.waits.map((w) => ({ ...t(w), by: t(w.by) })) };
}
const who = (x) => (x.project ? (x.app && x.app !== x.project ? `"${x.app}" from project "${x.project}"` : `Project "${x.project}"`) : x.app ? `"${x.app}"` : x.user ? `A connection of user "${x.user}"` : 'A connection');
const mid = (t) => t.replace(/^A /, 'a ').replace(/^Project /, 'project ');
// what deserves a look, in plain words, the most telling first. Only what was read: a hidden connection isn't judged
function look(m) {
  const out = [], long = m.waits.filter((w) => (w.for ?? w.query ?? 0) >= LONG_WAIT), w = long[0];
  if (w) {
    const b = w.by, same = b.app && b.app === w.app && b.project === w.project, helper = b.type && b.type !== 'client backend';
    const by = helper ? `Postgres's own ${b.type}` : same ? `another "${b.app}" connection${b.project ? ` from project "${b.project}"` : ''}` : b.app || b.user || b.project ? mid(who(b)) : 'a connection this user may not see';
    const open = /^idle in transaction/.test(b.state || '');
    out.push(`${who(w)} ${w.for != null ? `has waited ${lasts(w.for)}` : 'is waiting'} for ${by}${open ? `, which left a transaction open${b.for != null ? ` that began ${lasts(b.for)} ago` : ''}. Finish or close it in that app.` : b.state === 'active' ? ', which is still working.' : '.'}${m.waiting > 1 ? ` Waiting in all: ${m.waiting}.` : ''}`);
  }
  // the one just named isn't named twice
  if (m.tx && m.tx.for >= LONG_OPEN && (m.tx.quiet ?? 0) >= 60 && !(w && /^idle in transaction/.test(w.by.state || '') && w.by.app === m.tx.app && w.by.user === m.tx.user)) out.push(`${who(m.tx)} left a transaction open that began ${lasts(m.tx.for)} ago. It can hold up other work and cleaning. Finish or close it in that app.`);
  return { say: w ? (m.waiting > 1 ? `${m.waiting} are waiting for others.` : '1 is waiting for another.') : out.length ? 'One left a transaction open.' : '', lines: out };
}
function judge(d, m = null, sizes = null) {
  const conns = m ? m.active + m.idle + m.open + m.hidden + m.other : d.conns; // one count for the row and its details
  const room = Math.max(1, d.max - d.reserved), near = conns >= room * NEAR, l = m ? look(m) : { say: '', lines: [] }; // the last few are kept for the administrator
  const used = conns > room ? `${conns} of ${d.max}` : `${conns} of ${room}`;
  return { state: 'ok', lv: near || l.lines.length ? 'warn' : 'ok', near, say: near ? `${used} connections are in use. When they run out, new ones are refused.` : `Running, ${conns ? `${conns} connection${conns === 1 ? '' : 's'} open` : 'nothing connected'}.${l.say ? ` ${l.say}` : ''}`,
    // what the numbers mean, for someone who doesn't know Postgres. Only when nothing needs a look
    brief: near || l.lines.length ? '' : conns ? `Working normally. ${used} connections are in use, so there is room for more.${m && !m.waiting && !m.hidden ? ' No query is waiting for another.' : ''}` : 'No app uses it right now. It is ready when one needs it.',
    conns, max_connections: d.max, room, used, reserved: d.reserved, shared_buffers: d.shared_buffers, work_mem: d.work_mem, version: d.version,
    more: m && { up: m.up, active: m.active, idle: m.idle, open: m.open, hidden: m.hidden, other: m.other, waiting: m.waiting, look: l.lines, count: m.count,
      longest: m.longest && { who: who(m.longest), db: m.longest.db, lasts: lasts(m.longest.for), lock: m.longest.lock },
      dbs: m.dbs.map((x) => ({ ...x, bytes: sizes ? sizes[x.name] ?? null : null })).sort((x, y) => (y.bytes ?? -1) - (x.bytes ?? -1) || (y.conns ?? 0) - (x.conns ?? 0)) } };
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

module.exports = { SQL, MORE, SIZES, SIZES_EVERY, split, look, tagged, isServer, isPart, holderKind, holderOf, psqlPlaces, fileProblem, majorOf, nameProblem, args, login, env, parse, failure, state, judge, WAIT, ownMemory };
