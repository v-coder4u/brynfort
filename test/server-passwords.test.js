// A dev server's command can hold a password. It is never shown, sent, repeated in a message or saved.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cpuMs } = require('./helpers.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const STATE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-srvpw-'))); process.env.DEVMON_HOME = path.join(STATE, 'state'); process.env.HOME = STATE;
test.after(() => fs.rmSync(STATE, { recursive: true, force: true }));
const S = require('../server.js'), SEC = require('../lib/security/secrets.js'), SECRET = 'synthetic-pw-41';

// a real process gives the folder; its command here is made up
async function found(t, command) {
  const dir = fs.mkdtempSync(path.join(STATE, 'shop-')); fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  const kid = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e3)'], { cwd: dir, stdio: 'ignore' }); t.after(() => kid.kill('SIGKILL'));
  const list = [{ pid: kid.pid, ppid: 1, mine: true, group: 'Java', name: 'java', command, rss: 1e8, cpu: 1, etime: '01:00' }];
  const detected = await S.detectServers(list, { [kid.pid]: ['8080'] }, new Set()); assert.equal(detected.length, 1);
  S.setSnapshot({ services: [], detected }); t.after(() => S.setSnapshot(null));
  return detected[0];
}
const onDisk = () => { try { return fs.readFileSync(S.CONFIG_FILE, 'utf8'); } catch { return ''; } };

test('a found server is shown and sent without its password, and is not saved with it', async (t) => {
  for (const command of [`java -Dspring.datasource.password=${SECRET} -jar shop.jar`, `java -jar shop.jar --spring.datasource.url=postgresql://app:${SECRET}@localhost/shop`]) {
    const d = await found(t, command), n = S.getConfig().services.length;
    assert.doesNotMatch(JSON.stringify(d), new RegExp(SECRET)); assert.match(d.cmd, /shop\.jar/);
    const r = await S.adoptService(d.id); assert.equal(r.ok, false); assert.match(r.msg, /password or key in its command/); assert.match(r.msg, /environment/); assert.doesNotMatch(r.msg, new RegExp(SECRET));
    assert.equal(S.getConfig().services.length, n); assert.doesNotMatch(onDisk(), new RegExp(SECRET)); assert.doesNotMatch(onDisk(), /•••/, 'nor a command that can\'t start');
  }
});
test('a server without one is saved as before, word for word', async (t) => {
  const d = await found(t, 'java -Xmx512m -jar shop.jar --server.port=8080'), r = await S.adoptService(d.id); assert.equal(r.ok, true);
  assert.equal(S.getConfig().services.at(-1).cmd, 'java -Xmx512m -jar shop.jar --server.port=8080');
});
test('a coding agent that reads the settings gets no password from a command saved earlier', () => {
  const c = S.getConfig(), had = c.services; c.services = [{ id: 'old', name: 'Old', cwd: '~/x', port: 1, capMb: 512, kind: 'java', cmd: `java -Ddb.password=${SECRET} -jar a.jar` }];
  try { assert.doesNotMatch(JSON.stringify(S.settingsView(true)), new RegExp(SECRET)); assert.match(S.settingsView().services[0].cmd, new RegExp(SECRET), 'the person needs it to edit it'); } finally { c.services = had; }
});
test('Java\'s own names for a password are known', () => {
  for (const k of ['javax.net.ssl.keyStorePass', 'trustStorePass', 'server.ssl.keyPass', 'sonar.login', 'sonar.token', 'spring.datasource.password', 'javax.net.ssl.keyStorePassword'])
    assert.equal(SEC.redact(`java -D${k}=${SECRET} -jar a.jar`), `java -D${k}=••• -jar a.jar`, k);
  for (const c of ['java -Dapp.bypass=true -jar a.jar', 'java -Dcompass=north -jar a.jar', 'java -Dlogin.url=/in -jar a.jar', 'java -Dsonar.host.url=http://localhost:9000 -jar a.jar']) assert.equal(SEC.redact(c), c);
  const ms = cpuMs(() => { SEC.redact('-D' + 'aPass'.repeat(20000)); SEC.redact('-Dsonar.'.repeat(20000)); }); assert.ok(ms < 500, `${ms} ms`);
});
