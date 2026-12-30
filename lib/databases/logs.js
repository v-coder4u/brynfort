// The end of a database's own log, for one look: nothing here is kept. Pure, apart from tail().
//   openFiles (which file a server writes to) · places (where a stopped one left it) · tail · read (text → lines to show)
// A log holds more than faults: Postgres writes SQL and the values of rows into it. Only lines of a known form are
// shown, those parts are left out and counted, and what looks like a key or password is hidden.
'use strict';
const fs = require('fs');
const path = require('path');
const { plain } = require('../identity.js');
const { redact } = require('../security/secrets.js');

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
  if (logger) { const f = files.find((x) => x.pid === logger && x.type === 'REG' && /\.(log|csv|json)$/.test(x.name)); if (f) return { file: f.name.replace(/\.(csv|json)$/, '.log') }; }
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
// → { lines, faults, hidden }: newest first. lv: '' | warn | bad
function read(kind, text) {
  const all = []; let hidden = 0;
  for (const l of String(text).split(/\r?\n/)) {
    if (!l.trim()) continue;
    const m = l.match(kind === 'redis' ? REDIS : PG);
    if (!m || (kind !== 'redis' && PRIVATE.test(m[2]))) { hidden++; continue; }
    const [t, lv, say] = kind === 'redis' ? [m[1], m[2] === '#' && TROUBLE.test(m[3]) ? 'warn' : '', m[3]]
      : [(m[1].match(PG_TIME) || [''])[0].replace(/\.\d+/, ''), /^(FATAL|PANIC)$/.test(m[2]) ? 'bad' : /^(ERROR|WARNING)$/.test(m[2]) ? 'warn' : '', (m[2] === 'HINT' ? 'Hint: ' : '') + pgText(m[3])];
    all.push({ t, lv, say: plain(redact(say), 300) });
  }
  all.reverse();
  return { lines: all.slice(0, SHOW), faults: all.filter((x) => x.lv).slice(0, FAULTS), hidden };
}
const WHY = {
  terminal: 'It writes its log to the terminal window it was started in, not to a file.', off: 'It throws its log away: it was started with its output switched off.',
  unknown: 'Brynfort couldn\'t find out where it writes its log.', 'no-access': 'Your account may not read its log.', gone: 'Its log file isn\'t there any more.',
  none: 'No log was found in the usual places.', docker: 'Docker didn\'t give its log.', many: 'More than one container uses this port, so Brynfort can\'t tell which log to show.',
  foreign: 'Another program has this port, so there is no log to show.', account: 'It runs under another account, so its log can\'t be found from here.', form: 'Its log isn\'t in a form Brynfort can read safely, so nothing is shown.',
};
module.exports = { openFiles, fileOf, places, newest, tail, read, WHY, SHOW };
