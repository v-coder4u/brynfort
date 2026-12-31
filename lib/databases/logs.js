// The end of a database's own log, for one look: nothing here is kept. Pure, apart from tail().
//   openFiles (which file a server writes to) · places (where a stopped one left it) · tail · read (text → lines to show)
// A log holds more than faults: Postgres writes SQL and the values of rows into it. Only lines of a known form are
// shown, those parts are left out and counted, and what looks like a key or password is hidden.
'use strict';
const fs = require('fs');
const path = require('path');
const { plain } = require('../identity.js');
const { redact } = require('../security/secrets.js');
const MORE = require('./mydb-log.js'); // MySQL, MariaDB, MongoDB

const TAIL = 256 * 1024, SHOW = 200, FAULTS = 50;
// `lsof -Fpftn` → [{ pid, fd, type, name }]
function openFiles(out) {
  const all = []; let pid = null, f = null;
  for (const l of String(out).split('\n')) {
    const k = l[0], v = l.slice(1);
    if (k === 'p') pid = +v; else if (k === 'f') all.push(f = { pid, fd: v, type: '', name: '' }); else if (f && k === 't') f.type = v; else if (f && k === 'n') f.name = v;
  }
  return all;
}
// the open files of a server → { file } or { why }. logger: the pid of Postgres's own log writer, if it has one
function fileOf(files, { pid, logger = null, named = '' }) {
  if (named) { const cwd = files.find((f) => f.pid === pid && f.fd === 'cwd')?.name; return path.isAbsolute(named) ? { file: named } : cwd ? { file: path.join(cwd, named) } : { why: 'unknown' }; }
  if (logger) { const f = files.find((x) => x.pid === logger && !/^[012]$/.test(x.fd) && x.type === 'REG' && /\.(log|csv|json)$/.test(x.name)); if (f) return { file: f.name.replace(/\.(csv|json)$/, '.log') }; }
  const own = ['2', '1'].map((fd) => files.find((f) => f.pid === pid && f.fd === fd)).filter(Boolean), reg = own.find((f) => f.type === 'REG');
  if (reg) return { file: reg.name };
  return { why: own.some((f) => /^\/dev\/(tty|pts)/.test(f.name)) ? 'terminal' : own.length && own.every((f) => f.name === '/dev/null') ? 'off' : 'unknown' };
}
// where the usual installs leave it, for a server that isn't running
const ls = (d) => { try { return fs.readdirSync(d).map((n) => path.join(d, n)); } catch { return []; } };
const places = (kind, home) => (kind === 'redis'
  ? ['/opt/homebrew/var/log', '/usr/local/var/log', '/var/log/redis', '/var/log/valkey'].flatMap(ls).filter((f) => /\/(redis|valkey)[\w@.-]*\.log$/.test(f))
  : [...['/opt/homebrew/var/log', '/usr/local/var/log', '/var/log/postgresql'].flatMap(ls).filter((f) => /\/postgres[\w@.-]*\.log$/.test(f)),
    ...ls(path.join(home, 'Library/Application Support/Postgres')).map((d) => path.join(d, 'postgresql.log'))]);
const newest = (files) => files.map((f) => { try { return { f, t: fs.statSync(f).mtimeMs }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.t - a.t)[0]?.f || null;

// → { text } or { why }. A pipe or a device is never opened: reading one could wait forever
function tail(file, max = TAIL) {
  let fd;
  try {
    if (!fs.statSync(file).isFile()) return { why: 'unknown' };
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); const s = fs.fstatSync(fd); if (!s.isFile()) return { why: 'unknown' };
    const n = Math.min(s.size, max), b = Buffer.alloc(n), got = fs.readSync(fd, b, 0, n, s.size - n), t = b.toString('utf8', 0, got);
    return { text: s.size > n ? t.slice(t.indexOf('\n') + 1) : t, changed: s.mtimeMs };
  } catch (e) { return { why: e.code === 'EACCES' || e.code === 'EPERM' ? 'no-access' : 'gone' }; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const REDIS = /^\d+:[A-Z] (\d{1,2} \w{3} \d{4} \d\d:\d\d:\d\d)\.\d+ ([.\-*#]) (.*)$/;
// a line that starts with a tab goes on with the one above: often SQL
const PG = /^(?!\t)(.*?)\b(LOG|ERROR|FATAL|PANIC|WARNING|NOTICE|INFO|DEBUG\d?|HINT|DETAIL|STATEMENT|CONTEXT|QUERY|LOCATION|BACKTRACE): {2}(.*)$/;
const PG_TIME = /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?(?: [A-Z]{2,5}\b| [+-]\d\d(?::?\d\d)?)?/;
const PRIVATE = /^(DETAIL|STATEMENT|CONTEXT|QUERY|LOCATION|BACKTRACE)$/; // SQL, and values of rows
const TROUBLE = /fail|error|can't|cannot|couldn't|refus|denied|out of memory|warning|crash|bug|corrupt|attack|misconf/i;
const NOSQL = ' (its SQL isn\'t shown)';
function pgText(t) {
  const d = t.match(/^(duration: [\d.]+ ms)(.*)$/); if (d) return d[1] + (d[2].trim() ? NOSQL : '');
  if (/^(statement|execute [^:]*|parse [^:]*|bind [^:]*|parameters|AUDIT)\s*:/i.test(t)) return `${t.split(/[\s:]/, 1)[0]}${NOSQL}`;
  return t.replace(/(: )"(?:[^"]|"")*"?$/, '$1"…"').replace(/=\((?:[^()]|\([^()]*\))*\)/g, '=(…)'); // invalid input syntax for type integer: "a value"
}
// lines every healthy server writes over and over: folded, so the rest can be seen
const ROUTINE = { redis: /^(\d+ changes in \d+ seconds\. Saving|Background saving (started|terminated with success)|DB saved on disk|BGSAVE done|Fork CoW for RDB|Background AOF rewrite (started|terminated with success|finished successfully))/,
  postgres: /^(checkpoint (starting|complete)|automatic (vacuum|analyze) of|(restartpoint) (starting|complete)|connection (received|authenticated|authorized)|disconnection:)/ };
// what a common problem means and what helps. Only for text that leaves no doubt
const MEANS = {
  redis: [[/TCP backlog setting/, 'Harmless on a development computer.', true], [/overcommit_memory|Transparent Huge Pages/i, 'Advice for Linux servers. On a development computer it rarely matters.', true],
    [/Failed opening the temp RDB file|Can't save in background|Background saving error|Write error (saving|while)/i, 'It couldn\'t save its data to disk. Look at the free space, and whether its folder still exists and may be written to.'],
    [/Address already in use/i, 'Something else had its port, often a second Redis.'], [/Out Of Memory allocating/i, 'It asked for more memory than there was.'],
    [/Bad file format reading the append only file|Short read or OOM loading DB|Wrong signature trying to load DB/i, 'Its saved file is damaged or from another version. Copy the file before you try to repair it.'], [/Can't handle RDB format version/i, 'The saved file comes from a newer Redis than this one.']],
  postgres: [[/too many clients|remaining connection slots/, 'Every connection was in use. Close an app, or use a connection pool in it.'], [/password authentication failed|no password supplied/, 'An app used a wrong user or password. Look at its settings.'],
    [/^database ".*" does not exist/, 'An app asks for a database that isn\'t here. Create it, or correct the name in the app.'], [/^role ".*" does not exist/, 'An app logs in as a user that isn\'t here.'],
    [/relation ".*" does not exist/, 'A table is missing. Often a migration wasn\'t run yet.'], [/column .* does not exist/, 'A column is missing or misspelled. Often a migration wasn\'t run yet.'],
    [/duplicate key value/, 'An app tried to add something that is already there.'], [/deadlock detected/, 'Two jobs blocked each other, so Postgres cancelled one. The app can try it again.'],
    [/could not bind .*address|Address already in use/i, 'Something else had its port, often a second Postgres.'], [/lock file "postmaster\.pid" already exists/, 'Another Postgres may already run on this data folder. Don\'t delete the file while one is running.'],
    [/No space left on device/, 'The disk was full.'], [/database files are incompatible with server/, 'The data folder comes from another main version of Postgres. It needs an upgrade, not a new folder.'],
    [/due to administrator command/, 'Someone stopped the connection or the server on purpose.', true], [/canceling statement due to (statement|lock) timeout/, 'It took longer than its time limit allows.'], [/canceling statement due to user request/, 'The app or a person cancelled it.', true]],
};
const same = (x) => `${x.lv}|${x.say.replace(/\d+/g, '#')}`;
// the same problem again and again: once, with how often and when it was first seen. The newest first
function gather(list) {
  const by = new Map();
  for (const x of list) { const g = by.get(same(x)); if (g) { g.times++; g.first = x.t; } else by.set(same(x), { ...x, times: 1, first: x.t }); }
  return [...by.values()];
}
// → { lines, faults, hidden, routine }: newest first. lv: '' | warn | bad. A run of routine lines is one line: { fold, t, from }
function read(kind, text, utc = false) {
  const all = [], form = MORE.FORMS[kind]; let hidden = 0;
  for (const l of String(text).split(/\r?\n/)) {
    if (!l.trim()) continue;
    const own = form?.(l, utc), m = form ? own : l.match(kind === 'redis' ? REDIS : PG);
    if (!m || (!form && kind !== 'redis' && PRIVATE.test(m[2]))) { hidden++; continue; }
    const [t, lv, say] = own ? own : kind === 'redis' ? [m[1], m[2] === '#' && TROUBLE.test(m[3]) ? 'warn' : '', m[3]]
      : [(m[1].match(PG_TIME) || [''])[0].replace(/\.\d+/, ''), /^(FATAL|PANIC)$/.test(m[2]) ? 'bad' : /^(ERROR|WARNING)$/.test(m[2]) ? 'warn' : '', (m[2] === 'HINT' ? 'Hint: ' : '') + pgText(m[3])];
    const x = { t, lv, say: plain(redact(say), 300) }, means = (MEANS[kind] || MORE.MEANS[kind]).find(([re]) => re.test(x.say));
    if (means && (x.lv || means[2])) { x.means = means[1]; if (means[2]) x.lv = ''; }
    if (!x.lv && (ROUTINE[kind] || MORE.ROUTINE[kind]).test(x.say)) x.routine = true;
    all.push(x);
  }
  all.reverse();
  const lines = [];
  for (const x of all) {
    const last = lines.at(-1);
    if (x.routine && last?.fold) { last.fold++; last.from = x.t; continue; }
    if (lines.length >= SHOW) break;
    lines.push(x.routine ? { fold: 1, t: x.t, from: x.t, say: x.say } : x);
  }
  const faults = gather(all.filter((x) => x.lv));
  return { lines, faults: faults.slice(0, FAULTS), hidden, routine: all.filter((x) => x.routine).length, read: all.length };
}
const WHY = {
  terminal: 'It writes its log to the terminal window it was started in, not to a file.', off: 'It throws its log away: it was started with its output switched off.',
  unknown: 'Brynfort couldn\'t find out where it writes its log.', 'no-access': 'Your account may not read its log.', gone: 'Its log file isn\'t there any more.',
  none: 'No log was found in the usual places.', docker: 'Docker didn\'t give its log.', many: 'More than one container uses this port, so Brynfort can\'t tell which log to show.',
  foreign: 'Another program has this port, so there is no log to show.', account: 'It runs under another account, so its log can\'t be found from here.', form: 'Its log isn\'t in a form Brynfort can read safely, so nothing is shown.',
};
module.exports = { openFiles, fileOf, places, newest, tail, read, WHY, SHOW };
