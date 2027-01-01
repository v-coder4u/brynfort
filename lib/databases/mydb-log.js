// The lines of a MySQL, MariaDB or MongoDB log, for lib/databases/logs.js. Pure. The same rule as there: only lines of a
// known form, without SQL, queries or values from the data. MySQL writes the first password of root into its log: it is cut off.
//   FORMS[kind](line, utc) → [time, level, words] or null · MEANS · ROUTINE
'use strict';
const two = (n) => String(n).padStart(2, '0');
const local = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

// 2026-12-31T09:00:00.120Z 0 [Warning] [MY-010068] [Server] … (MySQL 8 and later) · 2026-12-31  9:00:00 0 [Note] InnoDB: … (MariaDB)
const MY = /^(\d{4}-\d\d-\d\d)[T ]\s?(\d{1,2}:\d\d:\d\d)(?:\.\d{1,9})?(Z|[+-]\d\d:?\d\d)?\s+(?:\d{1,20}\s+)?(?:\[(System|Note|Warning|Error)\](?::)?\s*|(?=(?:mysqld|mariadbd)[-_]safe ))(.*)$/i;
function words(s) {
  return s.replace(/^(\[(MY-\d{1,8}|[A-Za-z][\w-]{0,40})\]:?\s*){1,3}/, '')
    .replace(/(temporary password|password is generated|generated root password)\b.*$/i, '$1 (not shown here)').replace(/ ?\(using password: (YES|NO)\)/gi, '')
    .replace(/\b(statement|query|query was|sql)\s?: .*$/i, '$1 (not shown here)').replace(/\b(Duplicate entry|Incorrect \w+ value:?|Truncated incorrect \w+ value:?|Data truncated for) '.*$/i, '$1 (value not shown)');
}
function mysql(l, utc) {
  const m = MY.exec(l); if (!m) return null;
  const clock = m[2].padStart(8, '0'), t = m[3] ? local(`${m[1]}T${clock}${m[3].replace(/^([+-]\d\d)(\d\d)$/, '$1:$2')}`) : utc ? local(`${m[1]}T${clock}Z`) : `${m[1]} ${clock}`;
  return [t, /^(error|warning)$/i.test(m[4] || '') ? 'warn' : '', words(m[5])];
}
// one line is one JSON object. Its "attr" can hold a whole query with its values: only a few known things are taken from it
const SAFE = /address already in use|no space left on device|permission denied|too many open files|read-only file system|resource temporarily unavailable|cannot allocate memory|another mongod instance is already running/i;
function mongodb(l) {
  if (l[0] !== '{' || l.length > 100e3) return null;
  let j; try { j = JSON.parse(l); } catch { return null; }
  if (!j || typeof j.msg !== 'string' || typeof j.s !== 'string' || typeof j.t?.$date !== 'string') return null;
  const a = j.attr && typeof j.attr === 'object' ? j.attr : {}, why = SAFE.exec(JSON.stringify([a.error, a.message, a.reason, a.errmsg]) || '')?.[0], n = (v) => (Number.isFinite(v) && v >= 0 ? v : null), slow = /^slow query$/i.test(j.msg), known = SAFE.test(j.msg);
  const more = slow ? `${n(a.durationMillis) == null ? '' : `: ${n(a.durationMillis)} ms`} (the query isn't shown)` : why && !known ? `: ${why}` : n(a.port) && /listen|waiting for connections/i.test(j.msg) ? `: port ${n(a.port)}` : '';
  return [local(j.t.$date), j.s === 'F' ? 'bad' : j.s === 'E' || j.s === 'W' ? 'warn' : '', j.msg + more];
}
const PORT_TAKEN = 'Something else had its port, often a second server of the same kind.', DISK = 'The disk was full.';
const SQL_MEANS = [[/address already in use|already have another (mysqld|mariadbd|server)/i, PORT_TAKEN], [/unable to lock .*ibdata|\berror: (11|35)\b/i, 'Another server already uses this data folder. Don\'t delete a file while one is running.'],
  [/no space left on device|disk is full|\berrno: 28\b/i, DISK], [/cannot allocate memory|out of memory/i, 'It asked for more memory than there was.'],
  [/access denied for user/i, 'An app used a wrong user or password. Look at its settings.'], [/table .* doesn't exist/i, 'A table is missing. Often a migration wasn\'t run yet.'],
  [/invalid mysql server (upgrade|downgrade)|cannot (upgrade|downgrade)|data dictionary (upgrade|initialization) .*(prohibited|failed)|unsupported redo log format/i, 'The data folder probably comes from another version. Copy it before you try anything.'],
  [/aborted connection/i, 'An app closed its connection without saying goodbye. Common when a dev server is stopped.', true], [/deprecated/i, 'It works today. A later version may drop it.', true],
  [/self[- ]signed/i, 'Normal on a development computer.', true], [/empty password/i, 'Root has no password yet. Give it one if other people or devices can reach this server.'],
  [/temporary password/i, 'Brynfort doesn\'t show it. It is in the log file itself, and MySQL asks you to change it at the first login.', true]];
const MEANS = { mysql: SQL_MEANS, mariadb: SQL_MEANS, mongodb: [[/address already in use/i, PORT_TAKEN], [/no space left on device/i, DISK], [/cannot allocate memory/i, 'It asked for more memory than there was.'],
  [/access control is not enabled/i, 'Anyone who can reach its port can read and change all data. Usual on a development computer, as long as only this computer can reach it.', true],
  [/another mongod instance is already running|unable to lock the lock file|resource temporarily unavailable/i, 'Another MongoDB already uses this data folder. Don\'t delete the lock file while one is running.'],
  [/rlimits|vm\.max_map_count|transparent_?hugepage|swappiness|xfs filesystem/i, 'Advice for servers. On a development computer it rarely matters.', true], [/bound to localhost/i, 'Only this computer can reach it, which is what you want here.', true],
  [/incompatible|featureCompatibilityVersion/i, 'The data folder may come from another main version of MongoDB. Copy it before you try anything.'], [/unclean shutdown/i, 'It didn\'t close properly last time, and repairs itself from its journal at the start.', true]] };
const NONE = /^(?!)/;
const ROUTINE = { mysql: NONE, mariadb: NONE, mongodb: /^(Connection (accepted|ended)|client metadata|Connection not authenticating|WiredTiger message|Checkpoint|Received first command|Interrupted operation|Successfully authenticated)/i };
module.exports = { FORMS: { mysql, mariadb: mysql, mongodb }, MEANS, ROUTINE };
