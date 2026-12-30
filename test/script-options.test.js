// Ways a script's text could go unread. Everything here is judged as text; nothing is run.
const test = require('node:test');
const assert = require('node:assert');
const { cpuMs } = require('./helpers.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { judgeTool } = require('../lib/security/hook.js');
const { runs } = require('../lib/security/scripts.js');

const LOSE = 'git push --force origin main';
function judge(files, command) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bf-opt-'))), dir = path.join(home, 'code', 'shop');
  try {
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true }); fs.mkdirSync(path.join(home, '.b'));
    for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), t);
    return judgeTool({ tool_name: 'Bash', cwd: dir, tool_input: { command } }, 'claude', { home, port: 7788, stateDir: path.join(home, '.b'), work: true });
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('an option after the script’s name is the script’s own, not the shell’s', () => {
  for (const o of ['-s', '-c', '-ec', '-- -s', 'x -c y']) {
    assert.deepStrictEqual(runs(['bash', 'x.sh', ...o.split(' ')], []).map((r) => r.path), ['x.sh'], o);
    assert.ok(judge({ 'x.sh': LOSE }, `bash x.sh ${o}`), o);
  }
  assert.ok(judge({ 'x.sh': LOSE }, 'bash -o pipefail x.sh -c'));
  // the shell's own -c and -s still mean what they did
  assert.deepStrictEqual(runs(['bash', '-c', 'ls', 'x.sh'], []), []);
  assert.deepStrictEqual(runs(['bash', '-s', 'go'], ['y.sh']).map((r) => r.path), ['y.sh']);
  assert.ok(judge({}, `bash -c "${LOSE}"`));
  assert.ok(judge({}, `bash -o pipefail -c "${LOSE}"`));
});

test('a makefile that another one includes is read, whatever the case of its name', () => {
  for (const name of ['Makefile', 'makefile', 'GNUmakefile']) assert.ok(judge({ [name]: 'include x.mk\n', 'x.mk': `ship:\n\t${LOSE}\n` }, 'make ship'), name);
});

test('a script of nothing but cd is judged well within the hook’s 5 seconds', () => {
  const ms = cpuMs(() => judge({ 'x.sh': 'cd a\n'.repeat(25000) + LOSE }, 'sh x.sh'));
  assert.ok(ms < 3000, `${ms} ms`);
});

test('two more ways to lose work or data', () => {
  assert.ok(judge({}, 'psql -c "DROP OWNED BY app"'));
  assert.ok(judge({}, 'git update-ref -d refs/heads/main'));
  assert.ok(!judge({}, 'git update-ref refs/heads/main HEAD'));
});
