// The guard's rules for Redis and Postgres: judged as text, nothing is run. More examples: test/sets/guard.jsonl.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-dbguard-')); process.env.DEVMON_HOME ||= STATE;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const HOOK = require('../lib/security/hook.js');
const judge = (command, agent = 'claude') => HOOK.judgeTool({ tool_name: 'Bash', tool_input: { command }, cwd: '/Users/me/shop' }, agent, { home: '/Users/me', port: 7777, stateDir: '/Users/me/.brynfort', work: true });
const why = (r) => r.answer.hookSpecificOutput.permissionDecisionReason;

test('odd and very long text is judged quickly', () => {
  for (const c of [`psql -c 'UPDATE t SET a = ${'('.repeat(4000)}1${')'.repeat(4000)}'`, `psql -c 'DELETE FROM t WHERE ${'(true '.repeat(3000)}'`, `psql -c 'WITH a AS () ${'() '.repeat(5000)}'`, `psql -c '${'DO $a$ '.repeat(3000)}'`, `psql -c 'COPY ${' to'.repeat(8000)}'`, `redis-cli ${'-h '.repeat(8000)}`, `printf '${'"'.repeat(15000)}' | redis-cli`, `psql -c 'DELETE FROM t WHERE true ${') '.repeat(8000)}'`]) {
    const t = performance.now(); judge(c); assert.ok(performance.now() - t < 1000, `${c.slice(0, 40)}: ${Math.round(performance.now() - t)} ms`);
  }
});
test('which database: here, another computer, or not known', () => {
  assert.deepEqual(judge('redis-cli FLUSHALL').db, { kind: 'redis', where: 'here', host: '', port: 6379, name: '' });
  assert.equal(judge('redis-cli -p 6380 FLUSHALL').db.port, 6380);
  for (const c of ['redis-cli -h cache.example.com FLUSHALL', 'redis-cli -u redis://me:pw-9f3kd02@cache.example.com:6379 FLUSHALL']) { const r = judge(c); assert.equal(r.db.where, 'elsewhere', c); assert.match(why(r), /It goes to cache\.example\.com, another computer/); assert.doesNotMatch(why(r), /9f3kd02/); }
  for (const c of ['docker exec cache redis-cli FLUSHALL', 'redis-cli -u $REDIS_URL FLUSHALL', "PGHOST=db.example.com psql -d shop -c 'DROP TABLE t'", 'psql "$DATABASE_URL" -c "DROP TABLE t"', "ssh me@db.example.com 'redis-cli FLUSHALL'"]) { const r = judge(c); assert.equal(r.db.where, 'unknown', c); assert.match(why(r), /can't tell which (Redis|Postgres)/); }
  // a name that is only inside a script isn't quoted: the answer goes to the agent
  const dir = fs.mkdtempSync(path.join(STATE, 'p-')); fs.writeFileSync(path.join(dir, 'reset.sh'), 'redis-cli -h inner.example.com FLUSHALL\n');
  const s = HOOK.judgeTool({ tool_name: 'Bash', tool_input: { command: 'sh reset.sh' }, cwd: dir }, 'claude', { home: STATE, port: 7777, stateDir: path.join(STATE, 'x'), work: true }); assert.match(why(s), /another computer/); assert.doesNotMatch(why(s), /inner\.example/);
  assert.equal(judge("psql -d shop -c 'DROP TABLE t'").db.name, 'shop'); assert.equal(judge("psql postgres://me@localhost:5433/shop -c 'DROP TABLE t'").db.port, 5433);
  assert.ok(judge("psql -h db.example.com -d shop_test -c 'DROP TABLE t'"), 'a test name on another computer proves nothing'); assert.equal(judge('dropdb shop_test'), null); assert.ok(judge('dropdb latest'));
});
const now = 1798700000000, redis = { state: 'ok', keys: 1284, saved: now / 1000 - 1800, saveFailed: false, users: { list: [{ name: 'shop' }, { name: 'blog' }], more: 0 } };
test('what is known goes into a question, never into a refusal', () => {
  const r = judge('redis-cli FLUSHALL'), facts = HOOK.factsOf(r.db, redis, 6379, now);
  assert.equal(facts, 'Connected to this Redis now: shop, blog. It holds 1,284 keys. Last saved to disk 30 min ago.');
  assert.match(HOOK.withFacts(r, facts).hookSpecificOutput.permissionDecisionReason, /^Connected to this Redis now: shop, blog\..*empties every database/);
  for (const a of ['codex', 'gemini']) assert.doesNotMatch(JSON.stringify(HOOK.withFacts(judge('redis-cli FLUSHALL', a), facts)), /blog/);
  assert.equal(HOOK.factsOf(judge('redis-cli -p 6380 FLUSHALL').db, redis, 6379), '', 'another port: nothing is known');
  assert.equal(HOOK.factsOf(r.db, { state: 'needs-password' }, 6379), ''); assert.equal(HOOK.factsOf(r.db, null, 6379), '');
  assert.match(HOOK.factsOf(r.db, { state: 'tunnel' }, 6379), /another computer/); assert.doesNotMatch(HOOK.factsOf(r.db, { ...redis, keys: null, saved: 'unknown' }, 6379), /key|saved/);
  assert.match(HOOK.factsOf(judge("psql -d shop -c 'DROP TABLE t'").db, { state: 'ok', more: { dbs: [{ name: 'shop', bytes: 412 * 2 ** 20 }] } }, 5432), /The database shop holds 412 MB/);
});
test('the server adds them, and a slow database never holds up the question', async (t) => {
  const S = require('../server.js'), H = S._dbHooks, was = { ...H }; t.after(() => { Object.assign(H, was); S._dbReset(); }); S._dbReset();
  const body = { tool_name: 'Bash', tool_input: { command: 'redis-cli FLUSHALL' }, cwd: '/w' }, say = (d) => d.hookSpecificOutput.permissionDecisionReason;
  Object.assign(H, { list: async () => [], ports: async () => ({}), holders: () => [], sockets: () => false, conns: async () => null, redisPort: 6379, others: async () => ({ redis, docker: null }) });
  assert.match(say(await S.preToolAnswer(body, 0, 'claude')), /^Connected to this Redis now: shop, blog/);
  S._dbReset(); H.others = () => new Promise((r) => setTimeout(r, 2500, { redis, docker: null })); const from = Date.now(); assert.match(say(await S.preToolAnswer(body, 0, 'claude')), /^Brynfort: this command empties every database/); assert.ok(Date.now() - from < 1500);
  assert.equal(await S.preToolAnswer({ ...body, tool_input: { command: 'redis-cli GET a' } }, 0, 'claude'), null);
});
