// Who is connected to a database: tied to a project by facts, and what can't be tied is said.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-dbusers-')); process.env.DEVMON_HOME ||= STATE;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const { users } = require('../lib/databases/users.js');
const c = (pid, port = 6379, host = '127.0.0.1') => ({ pid, local: ['127.0.0.1', 50000 + pid], remote: [host, port] });
const PEOPLE = { 1: ['shop', '/w/shop', 'node'], 2: ['shop', '/w/shop', 'python3'], 3: ['blog', '/w/blog', 'ruby'], 4: ['TablePlus', null, 'TablePlus'], 5: ['shop', '/old/shop', 'node'] };
const who = (pid) => PEOPLE[pid] && { name: PEOPLE[pid][0], project: PEOPLE[pid][1], program: PEOPLE[pid][2] };

test('by project first, then programs; only this database, and only this computer', () => {
  const u = users([c(4), c(1), c(1), c(2), c(3), c(1, 5432), c(1, 6379, '10.0.0.4'), { pid: 9, local: ['127.0.0.1', 6379], remote: ['127.0.0.1', 50001] }, c(77)], { port: 6379, server: [9], who, total: 7 });
  assert.deepEqual(u.list, [{ name: 'shop', project: true, conns: 3, programs: ['node', 'python3'] }, { name: 'blog', project: true, conns: 1, programs: ['ruby'] }, { name: 'TablePlus', project: false, conns: 1, programs: [] }]);
  assert.equal(u.others, 2); assert.equal(u.say, 'Used by shop and blog.'); assert.equal(u.both, 'shop and blog');
});
test('nobody, one, an unknown total, IPv6, and two folders with one name', () => {
  const none = users([], { port: 6379, who, total: 0 }); assert.deepEqual([none.list, none.others, none.say, none.both], [[], 0, '', '']);
  const one = users([c(1, 6379, '::1')], { port: 6379, who }); assert.equal(one.others, null); assert.equal(one.say, 'Used by shop.'); assert.equal(one.both, '');
  const two = users([c(1), c(5)], { port: 6379, who }); assert.equal(two.list.length, 2); assert.equal(two.say, 'Used by shop.');
  assert.equal(users([c(4)], { port: 6379, who, total: 0 }).others, 0, 'never below zero');
});
test('with a real connection: the program is found and counted, and nothing is left over', { skip: process.platform === 'win32' }, async (t) => {
  const S = require('../server.js'), H = S._dbHooks, was = { ...H }, dir = fs.mkdtempSync(path.join(os.homedir().startsWith(os.tmpdir()) ? os.homedir() : STATE, 'shop-')); let child;
  const srv = require('net').createServer().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r)); const port = srv.address().port;
  t.after(() => { child?.kill('SIGKILL'); srv.close(); Object.assign(H, was); S._dbReset(); fs.rmSync(dir, { recursive: true, force: true }); });
  const linked = new Promise((r) => srv.once('connection', r)); child = spawn(process.execPath, ['-e', `require('net').connect(${port}, '127.0.0.1'); setInterval(() => {}, 1e3)`], { cwd: dir, stdio: 'ignore' }); await linked;
  const seen = await H.conns(); if (!seen?.some((x) => x.pid === child.pid && x.remote[1] === port)) return t.skip('open connections can\'t be read here');
  Object.assign(H, { redisPort: port, ports: async () => ({}), holders: () => [{ pid: process.pid, host: '127.0.0.1' }], list: async () => [{ pid: child.pid, ppid: 1, mine: true, name: 'node', command: 'node worker.js' }], others: async () => ({ redis: { state: 'ok', lv: 'ok', say: 'Running.', conns: 1 }, docker: null }) });
  S._dbReset(); const v = (await S.databases()).redis.users;
  assert.equal(v.list.length, 1); assert.equal(v.list[0].conns, 1); assert.equal(v.others, 0);
});
