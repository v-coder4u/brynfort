// Where settings live (lib/state-dir.js): new installs in ~/.brynfort, older ones stay in ~/.devmon, and shell and JS agree.
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { tempDir, ROOT } = require('./helpers.js');
const { homeState, stateDir } = require('../lib/state-dir.js');
const { checkAction } = require('../lib/security/agent.js');

const shellRule = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').find((l) => l.startsWith('home_state() {'));
const cases = { // what is in the home folder → where Brynfort lives
  'nothing yet': [[], '.brynfort'], 'an install from before 0.11': [['.devmon/config.json', '.devmon/token'], '.devmon'], 'an old folder without settings': [['.devmon/logs/x'], '.devmon'],
  'a new install': [['.brynfort/token'], '.brynfort'], 'a new install that is still being made': [['.brynfort/install.lock'], '.brynfort'],
  'a new install, then an old version was tried': [['.brynfort/config.json', '.devmon/token'], '.brynfort'], 'an old install, and an empty new folder': [['.devmon/token', '.brynfort/logs/x'], '.devmon'],
};
for (const [name, [files, want]] of Object.entries(cases)) test(`settings folder: ${name}`, () => {
  const home = tempDir('state'); for (const f of files) { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), 'x'); }
  assert.equal(homeState(home), path.join(home, want));
  for (const f of ['install.sh', 'uninstall.sh', 'claude/common.sh']) {
    const r = spawnSync('/bin/sh', ['-c', `${shellRule(f)}\nhome_state`], { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), path.join(home, want), f);
  }
});
test('DEVMON_HOME wins, then a clone with its own config.json', () => {
  const app = tempDir('state-app'), home = tempDir('state-home');
  assert.equal(stateDir(app, {}, home), path.join(home, '.brynfort'));
  fs.writeFileSync(path.join(app, 'config.json'), '{}'); assert.equal(stateDir(app, {}, home), app); assert.equal(stateDir(app, { DEVMON_HOME: '/x' }, home), '/x');
});
test('an agent may touch neither folder, whichever one is in use', () => {
  const judge = (command, state) => checkAction({ tool: 'Bash', command, paths: [], home: '/Users/me', port: 7777, stateDir: `/Users/me/${state}`, cwd: '/Users/me/p', work: false })?.group; // only the rules against tampering
  for (const state of ['.brynfort', '.devmon']) {
    for (const d of ['~/.brynfort', '~/.devmon']) for (const c of [`echo '{}' > ${d}/config.json`, `echo x > ${d}/token`, `cp /tmp/x ${d}/config.json`, `rm -rf ${d}`, `mv ${d} /tmp/x`]) assert.equal(judge(c, state), 'tamper', `${state}: ${c}`);
    for (const c of ['node ~/.brynfort/app/bin/brynfort.js uninstall', 'node bin/brynfort.js uninstall', 'node bin/devmon.js uninstall']) assert.equal(judge(c, state), 'tamper', c);
    for (const c of ['ls ~/.brynfort', 'rm -rf ~/.brynfort-notes', 'node bin/brynfort.js security', 'npm test']) assert.equal(judge(c, state), undefined, c);
  }
});
test('the old program name still runs the new one', () => {
  const run = (f) => spawnSync(process.execPath, [path.join(ROOT, 'bin', f), 'help'], { encoding: 'utf8' }).stdout;
  assert.match(run('devmon.js'), /brynfort install/); assert.equal(run('devmon.js'), run('brynfort.js'));
  const pkg = require('../package.json'); assert.deepEqual(pkg.bin, { brynfort: 'bin/brynfort.js', devmon: 'bin/devmon.js' });
});
