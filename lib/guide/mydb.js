// Smart settings for MySQL, MariaDB and MongoDB on a computer you also work on. Pure: ctx in, tips out (what a tip is: index.js).
// The sizes are Brynfort's own starting points, never the maker's advice; everything else is on the page in `from`.
// Brynfort doesn't log in and opens no settings file, so `now` comes only from the start command and the open ports.
'use strict';
const { tip, size, at, num, reach, portTip } = require('./databases.js');
const MB = 2 ** 20, GB = 2 ** 30;
const MY = 'https://dev.mysql.com/doc/refman/8.4/en/', MA = 'https://mariadb.com/docs/server/', MO = 'https://www.mongodb.com/docs/';
const cnf = (text) => ({ label: 'Copy for my.cnf', text: `[mysqld]\n${text}` });
const STAMP = '$(date +%Y%m%d-%H%M%S)';

function sql(ctx, maria) {
  const { gb, total, container, open } = ctx, tips = [], name = maria ? 'MariaDB' : 'MySQL', cache = num(ctx.cache) || null;
  const mb = at(gb, [128, 256, 512, 1024]), want = mb >= 1024 ? `${mb / 1024}G` : `${mb}M`, big = cache != null && cache > total / 4;
  tips.push(tip('memory', gb === 8 ? 'Leave the buffer pool at 128 MB' : `Keep the buffer pool to ${size(mb * MB)} or less`, `innodb_buffer_pool_size is the memory for tables and indexes. By itself it is 128 MB. The well-known 80% is meant for a computer that only runs ${name}.${gb === 8 ? '' : ` Here ${size(mb * MB)} is a good start.`}`,
    maria ? `${MA}server-usage/storage-engines/innodb/innodb-system-variables` : `${MY}innodb-parameters.html`, { now: cache == null ? null : size(cache), ok: cache == null ? null : big ? false : cache <= mb * MB ? true : null, copy: big || (cache == null && gb > 8) ? cnf(`innodb_buffer_pool_size = ${want}`) : null }));
  if (maria) tips.push(tip('memory', 'Leave Performance Schema off', 'It measures what the server does, and takes memory for that. MariaDB keeps it off by itself. Look for performance_schema in a my.cnf that you copied from somewhere.', `${MA}reference/system-tables/performance-schema/performance-schema-overview`));
  else tips.push(tip('memory', 'Short of memory? Switch off its measuring', 'MySQL measures itself with Performance Schema, which is on by default. Memory it took is only given back at a restart. Tools that show slow queries need it, so keep it if you use one.', `${MY}performance-schema-memory-model.html`, { copy: cnf('performance_schema = OFF') }));
  tips.push(tip('speed', 'Keep connection pools small', `${name} keeps some memory for every open connection. In your app's database settings, 5 to 10 is a good start. Watch for dev servers and agents that each open their own pool.`, maria ? `${MA}server-management/variables-and-modes/server-system-variables` : `${MY}memory-use.html`));
  const second = !maria && open === false && ctx.secondOpen === true;
  tips.push(container === true ? portTip(name, 3306, open) : tip('safety', `Keep ${name} private`, maria ? 'bind-address decides where it accepts connections. Many packages set 127.0.0.1, this computer only. Without that line it listens on every address. A change needs a restart.'
    : 'Without a bind-address line, MySQL listens on every address, and so does its second port, 33060. Homebrew writes both lines for you. A change needs a restart.', maria ? `${MA}mariadb-quickstart-guides/mariadb-remote-connection-guide` : `${MY}x-plugin-options-system-variables.html`,
    { ...(second ? { now: 'Port 33060 is open to other devices', ok: false } : reach(open)), copy: container === false && (open !== false || second) ? cnf(`bind-address = 127.0.0.1${maria ? '' : '\nmysqlx-bind-address = 127.0.0.1'}`) : null }));
  if (!maria) tips.push(tip('data', 'Keep its change log for 3 days, not 30', 'MySQL writes every change to a binary log too, and keeps it 30 days. That can fill a small disk. You need it only for a copy on another server, or to go back to one moment.', `${MY}replication-options-binary-log.html`, { copy: cnf('binlog_expire_logs_seconds = 259200') }));
  const dump = maria ? 'mariadb-dump' : 'mysqldump', to = `> "mydb-${STAMP}.sql"`;
  tips.push(tip('data', 'Back up before big changes', `Do it before a migration or an agent's change. ${dump} writes one database to a file while others keep using it. Users are not in it, and stored procedures need --routines. Put your own names in the command.`,
    maria ? `${MA}clients-and-utilities/backup-restore-and-import-clients/mariadb-dump` : `${MY}mysqldump.html`, { copy: { label: 'Copy command', text: container === true ? `docker exec my-container sh -c 'exec ${dump} --single-transaction -uroot -p"$${maria ? 'MARIADB' : 'MYSQL'}_ROOT_PASSWORD" mydb' ${to}` : `${dump} --single-transaction -u root -p mydb ${to}` } }));
  return tips;
}
function mongodb(ctx) {
  const { gb, total, container, open } = ctx, tips = [], cache = num(ctx.cache) || null;
  const want = at(gb, [0.5, 1, 2, 4]), own = Math.max(0.256 * GB, (total - GB) / 2), big = cache != null && cache > total / 4;
  tips.push(tip('memory', `Keep its cache to ${size(want * GB)} or less`, `By itself, MongoDB may use half of the memory minus 1 GB for its cache${container === true ? '. In a container it can take the wrong total, so set it there too' : `: about ${size(own)} here`}. ${size(want * GB)} is a good start on a computer you also work on. A change in the file needs a restart.`,
    `${MO}manual/core/wiredtiger/`, { now: cache == null ? null : size(cache), ok: cache == null ? null : big ? false : cache <= want * GB ? true : null,
      copy: cache != null && !big ? null : container === true ? { label: 'Copy for the container\'s command', text: `--wiredTigerCacheSizeGB ${want}` } : { label: 'Copy for mongod.conf', text: `storage:\n  wiredTiger:\n    engineConfig:\n      cacheSizeGB: ${want}` } }));
  tips.push(tip('memory', 'Run one MongoDB for all projects', 'The size of its cache is worked out as if it were the only one on the computer. Two of them can take twice as much. One server can hold a database for each project.', `${MO}manual/core/wiredtiger/`));
  tips.push(tip('speed', 'Use one MongoClient in your app', 'Each MongoClient has its own pool of connections, up to 100 by default. A dev server that makes a new one at every reload leaves the old ones open. Keep it in one place, and set maxPoolSize to 10.', `${MO}manual/administration/connection-pool-overview/`));
  tips.push(container === true ? portTip('MongoDB', 27017, open) : tip('safety', 'Keep MongoDB private', 'bindIp decides where it accepts connections. Its normal value, localhost, means this computer only. A new MongoDB asks for no password, so this matters. A change needs a restart.', `${MO}manual/core/security-mongodb-configuration/`,
    { ...reach(open), copy: container === false && open !== false ? { label: 'Copy for mongod.conf', text: 'net:\n  bindIp: localhost' } : null }));
  tips.push(tip('data', 'Watch the size of its log', 'MongoDB starts a new log file only when it is told to, so on a computer that runs for months it keeps growing. This command, in mongosh, starts a new file and keeps the old one.', `${MO}manual/tutorial/rotate-log-files/`, { copy: { label: 'Copy for mongosh', text: 'db.adminCommand({ logRotate: "server" })' } }));
  tips.push(tip('data', 'Back up before big changes', 'Do it before a migration or an agent\'s change. mongodump writes one database to a file, with its indexes. mongorestore can bring it back. Changes made while it runs may be only partly in it.', `${MO}database-tools/mongodump/`,
    { copy: { label: 'Copy command', text: container === true ? `docker exec my-container mongodump --db mydb --archive --gzip > "mydb-${STAMP}.gz"` : `mongodump --db mydb --gzip --archive="mydb-${STAMP}.gz"` } }));
  return tips;
}
// what is known of the servers (lib/databases/mydb.js) → what the tips go by. With several, the one other devices can reach counts, then one nothing is known of
const known = (v) => { const l = v?.servers || [], s = l.find((x) => x.open === true) || l.find((x) => x.second?.open === true) || l.find((x) => x.open !== false) || l[0]; return !s ? {} : { container: !!s.box, open: s.open, cache: l[0].cache, secondOpen: s.second?.open ?? null }; };
module.exports = { mysql: (ctx) => sql(ctx, false), mariadb: (ctx) => sql(ctx, true), mongodb, known };
