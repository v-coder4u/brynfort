// The guard's rules for MySQL, MariaDB and MongoDB tools: judged as text, nothing is run. And two older faults: a password
// that MySQL writes into its log, and MongoDB Compass counted as a database.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cpuMs, tempDir, loadServer } = require('./helpers.js');
const S = loadServer('mydb-guard'), HOOK = require('../lib/security/hook.js'), { redact } = require('../lib/security/secrets.js');
const dir = tempDir('mydb-files');
const judge = (command) => HOOK.judgeTool({ tool_name: 'Bash', tool_input: { command }, cwd: dir }, 'claude', { home: '/Users/me', port: 7777, stateDir: '/Users/me/.brynfort', work: true });
const asks = (list) => { for (const c of list) { const r = judge(c); assert.ok(r, `should ask: ${c}`); assert.equal(r.group, 'lose-work', c); } };
const lets = (list) => { for (const c of list) assert.equal(judge(c), null, `should not ask: ${c}`); };

test('tools that drop or replace what is in a database', () => {
  asks(['mariadb-admin drop shop', 'mariadb-admin -f drop shop', 'docker exec db mariadb-admin -f drop shop', 'mongorestore --drop dump/', 'mongorestore --drop --archive=x.gz --gzip', 'docker exec db mongorestore --drop /dump', 'docker compose exec -T db mongorestore --archive --drop',
    'mongoimport --db shop --collection users --drop --file u.json', 'mysqlimport --delete shop users.txt', 'mariadb-import --delete shop users.txt']);
  lets(['mariadb-admin ping', 'mariadb-admin status', 'mongorestore dump/', 'mongorestore --drop --dryRun dump/', 'mongorestore --help', 'mongoimport --db shop --collection users --file u.json', 'mysqlimport shop users.txt', 'mongodump --db shop --archive=shop.gz --gzip', 'mariadb-dump --single-transaction shop > shop.sql', 'mysqldump --add-drop-table shop > shop.sql', 'brew services stop mysql']);
});
test('mongosh: every way to empty or drop, and nothing for a look or one document', () => {
  asks(['mongosh shop --eval "db.users.drop({writeConcern:{w:1}})"', 'mongosh shop --eval "db.users.remove({})"', 'mongosh shop --eval "db.runCommand({dropDatabase: 1})"', `mongosh "mongodb://localhost/shop" --quiet --eval 'db.adminCommand({ "dropDatabase": 1 })'`, `mongosh shop --eval "db.runCommand({drop: 'users'})"`]);
  lets(['mongosh shop --eval "db.users.remove({_id: 1})"', 'mongosh shop --eval "db.runCommand({ping: 1})"', `mongosh shop --eval "db.users.dropIndex('a_1')"`, 'mongosh shop --eval "db.users.find({ drop: 1 })"', 'mongosh shop --eval "db.users.countDocuments()"']);
});
test('a script given to mongosh is read, and only its name is said', () => {
  fs.writeFileSync(path.join(dir, 'reset.js'), '// start again\ndb.users.drop();\nconst pw = "pw-93kd8";\n'); fs.writeFileSync(path.join(dir, 'look.js'), 'printjson(db.users.countDocuments());\n// db.users.drop();\n');
  for (const c of ['mongosh shop reset.js', 'mongosh shop < reset.js', 'mongosh shop --file reset.js', 'mongosh -f reset.js', 'cat reset.js | mongosh shop']) { const r = judge(c); assert.ok(r, c); const why = JSON.stringify(r.answer); assert.match(why, /reset\.js/, c); assert.match(why, /line 2/, c); assert.doesNotMatch(why, /93kd8/); }
  lets(['mongosh shop look.js', 'mongosh shop < look.js', 'mongosh shop not-there.js']);
});
test('MySQL\'s own ways to write SQL', () => {
  asks(['mysql -e "# start again\nDROP TABLE users"', 'mysql -e "/*!40000 DROP DATABASE shop */"', 'mariadb -e "/*M!100000 DROP DATABASE shop */"', 'mysql -e "DELETE users FROM users"', 'mysqlsh --sql -e "DROP DATABASE shop"', `mysql -e "INSERT INTO t VALUES ('a # b'); DROP TABLE t"`]);
  lets(['mysql -e "# DROP TABLE users\nSELECT 1"', 'mysql -e "DELETE u FROM users u JOIN gone g ON g.id = u.id"', 'mysql -e "DELETE u FROM users u WHERE u.id = 1"', 'mysql -e "/*!40101 SET NAMES utf8 */"', 'mysqlsh --sql -e "SELECT 1"', `mysql -e "INSERT INTO notes VALUES ('drop table y')"`]);
  fs.writeFileSync(path.join(dir, 'a.sql'), '# all new\nDROP TABLE users;\n'); assert.match(JSON.stringify(judge('mysql shop < a.sql').answer), /a\.sql.*line 2/);
});
test('long and odd text is judged quickly', () => {
  for (const c of [`mysql -e "${"'\\\\".repeat(8000)}"`, `mysql -e "DELETE ${' '.repeat(20000)}x"`, `mysql -e "DELETE ${'a, '.repeat(8000)}"`, `mysql -e "${'/*! '.repeat(8000)}"`, `mysql -e "${'#'.repeat(20000)}"`, `mongosh --eval "${'db.runCommand({ '.repeat(3000)}"`, `mongosh --eval "${'.remove( '.repeat(5000)}"`]) {
    const ms = cpuMs(() => judge(c)); assert.ok(ms < 1000, `${c.slice(0, 40)}: ${ms} ms`); // processor time: a busy test machine can pause for a second
  }
});
test('quoted text that ends in a lone backslash takes time that grows with its length, not with its square', () => {
  const M = require('../lib/security/mydb-commands.js');
  for (const [f, unit] of [[M.text, "'\\"], [M.text, '"\\'], [M.mongo, "'\\"], [M.mongo, '"\\']]) { const c = unit.repeat(100000), ms = cpuMs(() => f(c)); assert.ok(ms < 1000, `${f.name} ${unit}: ${ms} ms`); } // half as long took 5.5 s before
});
test('the first password MySQL makes for root is hidden wherever its log is shown', () => {
  for (const pw of ['iTag*AfrH5ej', 'a:b"c\'d;e', '(x=1)&y!<z>', '-,;#Qw3rty', '$Abc;1-x', 'q\']end']) for (const l of [`2026-12-31T09:00:00.120000Z 6 [Note] [MY-010454] [Server] A temporary password is generated for root@localhost: ${pw}`, `[Warning] A temporary password is generated for root@localhost:\n${pw}`]) { const r = redact(l); assert.ok(!r.includes(pw), r); assert.match(r, /temporary password/); assert.equal(redact(r), r); }
});
test('only a database server counts as one: not MongoDB Compass, and not a program that opens its log', () => {
  const other = 'Other databases', yes = ['/opt/homebrew/opt/mysql/bin/mysqld --datadir=/x', '/usr/sbin/mariadbd', '/opt/homebrew/bin/mongod --config /opt/homebrew/etc/mongod.conf'];
  for (const c of yes) assert.equal(S.classify(c), other, c);
  for (const c of ['/Applications/MongoDB Compass.app/Contents/MacOS/MongoDB Compass', '/usr/bin/tail -f /opt/homebrew/var/log/mongodb/mongo.log', '/usr/bin/tail -f /var/log/mongodb/mongod.log']) assert.notEqual(S.classify(c), other, c);
});
