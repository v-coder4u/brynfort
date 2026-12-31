// The Redis row's rules (Redis and Valkey). Pure: server.js runs the one command.
//   which program (isServer, isHelper, places) · what redis-cli is given (args, env) · what came back (read, parse) ·
//   what to say about it (state, judge)
// One question is asked: INFO. It holds counters, never a key or a value. No password is ever sent: a Redis login goes
// in clear text to whatever listens on the port, so a Redis that wants one is said to want one, and left alone.
'use strict';
const path = require('path');
const { plain } = require('../identity.js');

// ---------- which program ----------
const first = (c) => path.basename(String(c || '').split(/\s/, 1)[0].replace(/:$/, ''));
const isServer = (c) => /^(redis|valkey)-server$/.test(first(c));
// the copy that writes the data to disk. Ended early, the save has failed, and Redis then refuses new data
const isHelper = (c) => /^(redis|valkey)-(rdb-bgsave|aof-rewrite|rdb-to-slaves|rdb-to-replicas)$/.test(first(c));
// the usual homes first; PATH last, because a project can put its own folder there
function places(PATH = '') {
  const dirs = ['/opt/homebrew/bin', '/opt/homebrew/opt/redis/bin', '/opt/homebrew/opt/valkey/bin', '/usr/local/bin', '/usr/local/opt/redis/bin', '/usr/local/opt/valkey/bin', '/opt/local/bin', '/usr/bin', '/home/linuxbrew/.linuxbrew/bin', '/snap/bin', ...String(PATH).split(':').filter((d) => path.isAbsolute(d))];
  return [...new Set(dirs.flatMap((d) => [path.join(d, 'redis-cli'), path.join(d, 'valkey-cli')]))];
}
const CLI = /^(redis|valkey)-cli$/;

// ---------- what it is given ----------
const args = ({ host, port }) => ['-h', String(host), '-p', String(port), 'INFO'];
// nothing from around Brynfort: REDISCLI_AUTH would be sent to any program on the port, and Valkey reads more variables
const env = () => ({ HOME: '/nonexistent', PATH: '/usr/bin:/bin', LC_ALL: 'C' });

// ---------- what came back ----------
const int = (v) => (/^\d{1,15}$/.test(v || '') ? +v : null);
function parse(out) {
  const o = {}; for (const l of String(out || '').split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0 && i < 60 && !(l.slice(0, i) in o)) o[l.slice(0, i)] = l.slice(i + 1, i + 300); }
  const name = /^valkey$/i.test(o.server_name || '') || o.valkey_version ? 'Valkey' : 'Redis', version = plain(o.valkey_version || o.redis_version, 20);
  if (!/^\d+\.\d+/.test(version)) return null;
  const count = (k) => { const m = String(o[`errorstat_${k}`] || '').match(/^count=(\d{1,15})$/); return m ? +m[1] : 0; };
  // "db0:keys=12,expires=3" for each database with keys; an empty Redis has the heading and nothing below it
  const dbs = /^# Keyspace/m.test(String(out)) ? Object.entries(o).filter(([k]) => /^db\d{1,5}$/.test(k)).map(([, v]) => v.match(/^keys=(\d{1,15}),expires=(\d{1,15})/)) : [null];
  const sum = (i) => (dbs.includes(null) ? null : dbs.reduce((n, m) => n + +m[i], 0));
  return { name, version, keys: sum(1), expires: sum(2), ops: int(o.instantaneous_ops_per_sec), run: plain(o.run_id, 40), up: int(o.uptime_in_seconds), now: int(String(o.server_time_usec || '').slice(0, -6)), loading: o.loading === '1', loaded: parseFloat(o.loading_loaded_perc),
    clients: int(o.connected_clients), used: int(o.used_memory), peak: int(o.used_memory_peak), max: int(o.maxmemory), policy: plain(o.maxmemory_policy, 30),
    saveFailed: o.rdb_last_bgsave_status === 'err' || (o.aof_enabled === '1' && o.aof_last_write_status === 'err'), saved: int(o.rdb_last_save_time), unsaved: int(o.rdb_changes_since_last_save), aof: o.aof_enabled === '1', refusedWrites: count('MISCONF') };
}
// redis-cli ends well even when Redis answered with an error, so the words decide, not the exit code
function read(r) {
  const d = parse(r.out); if (d && d.loading) return state('starting', { part: Number.isFinite(d.loaded) ? Math.min(100, Math.max(0, Math.floor(d.loaded))) : null });
  if (d) return d.used == null || d.clients == null ? state('bad-reply') : d;
  if (r.late) return state('timeout');
  const word = (`${r.out}\n${r.err}`.match(/\b(NOAUTH|WRONGPASS|NOPERM|DENIED|LOADING|BUSY)\b/) || [])[1];
  if (word) return state({ NOAUTH: 'needs-password', WRONGPASS: 'needs-password', NOPERM: 'not-allowed', DENIED: 'not-allowed', LOADING: 'starting', BUSY: 'busy' }[word]);
  if (/connection refused|no such file or directory/i.test(r.err)) return state('not-running');
  return state('bad-reply');
}

// ---------- what to say ----------
const SAY = {
  'not-running': () => 'Not running.',
  'other-port': (x) => `Running on port ${x.other}. Brynfort reads its numbers only on port ${x.port}.`,
  elsewhere: (x) => `Running, but not on port ${x.port}, where Brynfort looks.`,
  'other-account': (x) => `Something listens on port ${x.port} under another account, so Brynfort can't tell whether it is Redis.`,
  'not-redis': (x) => `Port ${x.port} belongs to ${x.name}, not to Redis.`,
  tunnel: (x) => `Port ${x.port} leads to another computer (${x.name}). Brynfort doesn't ask it anything.`,
  'no-cli': () => 'Running. Its numbers need the redis-cli program, which isn\'t installed here.',
  'needs-password': () => 'Running. It needs a password, so Brynfort can\'t read its numbers.',
  'not-allowed': () => 'Running, but it doesn\'t let Brynfort read its numbers.',
  starting: (x) => `Starting${x.part != null ? `: ${x.part}% of its data is loaded` : ' and loading its data'}.`,
  busy: () => 'Running, but busy with one long script.',
  timeout: () => 'It didn\'t answer in time.',
  'bad-reply': () => 'It answered, but not with numbers Brynfort understands.',
};
// shown when the row is opened: why its numbers are missing, and what can be done
const HELP = {
  'needs-password': 'A password is a good setting. A Redis login isn\'t protected on its way, so Brynfort never sends one.',
  'not-allowed': 'Its settings decide who may read its counters. Nothing is wrong with Redis itself.',
  'no-cli': 'Install Redis\'s own command to see memory, keys and saves here. With Homebrew this also installs the server, but doesn\'t start it.',
  'other-port': 'Nothing is wrong with it. Brynfort can\'t read other ports yet.', elsewhere: 'It may use another port, or only a socket file.',
  tunnel: 'It may be a shared or production server, so Brynfort leaves it alone.', starting: 'Apps get an error until this is done. A lot of data takes longer.',
  busy: 'Apps wait until the script ends.', timeout: 'It may be very busy. Brynfort tries again in a minute.',
};
const WARN = new Set(['busy', 'timeout', 'bad-reply']);
// unread: it may be running, but its numbers weren't read, and that is not the same as "not in use"
const state = (s, x = {}) => ({ state: s, lv: WARN.has(s) ? 'warn' : 'off', say: SAY[s](x), ...(HELP[s] ? { help: HELP[s] } : {}), ...(s === 'not-running' ? {} : { unread: true }) });
const WAIT = { timeout: 60e3 };
const FULL = { noeviction: 'when full, it refuses new data', 'allkeys-': 'when full, it removes keys to make room', 'volatile-': 'when full, it removes keys that have an end date' };
// before: what the last look at the same Redis found. "Refuses new data" is said only when its counter was seen to rise.
function judge(d, before = null, { port = 6379, container = false } = {}) {
  const same = before && before.run === d.run && d.run, rose = same && d.refusedWrites > before.refusedWrites, refusing = d.saveFailed && !!(rose || (same && before.refusing));
  const conns = Math.max(0, d.clients - 1), now = d.now || Math.floor(Date.now() / 1000), since = d.up == null ? null : now - d.up; // one of the connections is this look
  const full = Object.entries(FULL).find(([k]) => d.policy.startsWith(k));
  const look = !d.saveFailed ? '' : refusing ? 'It is refusing new data, because it couldn\'t save to disk. Apps that write to it get errors. Its log says why the save failed; a full disk is a common reason.'
    : 'Its last save to disk failed. Newer data is only in memory, and it may be refusing new data because of that. Its log says why; a full disk is a common reason.';
  return { view: { state: 'ok', lv: refusing ? 'bad' : d.saveFailed ? 'warn' : 'ok', name: d.name, port, container, version: d.version, conns, used: d.used, peak: d.peak, look, since, now, keys: d.keys ?? null, expires: d.expires ?? null, ops: d.ops ?? null, saveFailed: !!d.saveFailed,
    say: refusing ? 'Refusing new data: it couldn\'t save to disk.' : d.saveFailed ? 'Running, but its last save to disk failed.' : `Running, ${conns ? `${conns} connection${conns === 1 ? '' : 's'} open` : 'nothing connected'}.`,
    brief: d.saveFailed ? '' : brief(d, conns), limit: d.max == null ? null : d.max, policy: /^[a-z-]{1,20}$/.test(d.policy) ? d.policy : null, whenFull: d.max && full ? full[1] : '',
    // Redis sets this time when it starts, so "at the start" means it hasn't saved yet
    saved: d.saved == null || since == null ? 'unknown' : d.saved <= since + 1 ? null : d.saved, unsaved: d.unsaved, log: d.aof },
  keep: { run: d.run, refusedWrites: d.refusedWrites, refusing } };
}

// what the numbers mean, for someone who doesn't know Redis. Only when nothing is wrong, and only from what was read
function brief(d, conns) {
  const n = (v) => v.toLocaleString('en-US'), keys = d.keys == null ? '' : d.keys ? `${n(d.keys)} key${d.keys === 1 ? '' : 's'}` : 'no keys', small = d.used < 50 * 2 ** 20;
  if (!conns) return `No app uses it right now${keys ? `, and it holds ${keys}` : ''}.${d.keys === 0 && small ? ' You can leave it on: it takes very little memory.' : ''}`;
  return `Working normally. ${n(conns)} connection${conns === 1 ? ' is' : 's are'} open${keys ? `, and it holds ${keys}` : ''}.`;
}
module.exports = { isServer, isHelper, places, CLI, args, env, parse, read, state, judge, WAIT };
