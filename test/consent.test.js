// Installing connects no AI agent without a yes, on macOS and Linux alike.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempDir, ROOT } = require('./helpers');
const K = require('../lib/consent.js');

const agent = (name, o = {}) => ({ name, present: true, guard: false, prompt: false, ...o });
function run(status, answer, tty = true) {
  const said = [], connected = []; let asks = 0;
  return K.connectAgents({ status: () => status, files: { claude: '~/.claude/settings.json', codex: '~/.codex/hooks.json', gemini: '~/.gemini/settings.json' }, connect: (id) => { connected.push(id); return { msg: id }; }, say: (s) => said.push(s), ask: async () => { asks++; return answer; }, tty })
    .then((r) => ({ ...r, connected, said: said.join('\n'), asks }));
}
test('nothing is connected unless the answer is yes', async () => {
  const found = { claude: agent('Claude Code'), codex: agent('Codex'), gemini: agent('Gemini CLI', { present: false }) };
  for (const a of ['', 'n', 'no', 'x', 'yep?', undefined]) { const r = await run(found, a); assert.deepEqual(r.connected, [], String(a)); assert.match(r.said, /No agent was connected/); }
  for (const a of ['y', 'Yes', ' y ']) assert.deepEqual((await run(found, a)).connected, ['claude', 'codex'], a);
});
test('it says which files change, what is added and how to undo it, before asking', async () => {
  const r = await run({ claude: agent('Claude Code') }, 'n');
  for (const x of ['Claude Code', '~/.claude/settings.json', '.bak', 'hooks all --remove']) assert.ok(r.said.includes(x), x);
});
test('without a terminal it does not ask and does not connect', async () => {
  const r = await run({ claude: agent('Claude Code') }, 'y', false); assert.equal(r.asks, 0); assert.deepEqual(r.connected, []); assert.match(r.said, /brynfort hooks all/);
});
test('an agent connected before is refreshed without asking; others are still asked about', async () => {
  const r = await run({ claude: agent('Claude Code', { guard: true }), codex: agent('Codex') }, 'n');
  assert.deepEqual(r.connected, ['claude']); assert.deepEqual(r.offered, ['codex']);
  assert.equal((await run({ claude: agent('Claude Code', { guard: true }) }, 'n')).asks, 0);
});
test('for real: the step the installers run leaves settings byte for byte as they were, without a terminal', () => {
  const home = tempDir('consent'), f = path.join(home, 'settings.json'), mine = '{\n    "model": "x",  "hooks": {}\n}'; fs.writeFileSync(f, mine);
  const env = { PATH: process.env.PATH, HOME: home, DEVMON_HOME: home, CLAUDE_SETTINGS: f, CODEX_HOOKS: path.join(home, 'none/c.json'), GEMINI_SETTINGS: path.join(home, 'none/g.json') };
  const r = spawnSync(process.execPath, [path.join(ROOT, 'lib/consent.js'), '7777'], { env, encoding: 'utf8', input: 'y\n' });
  assert.equal(r.status, 0, r.stderr); assert.equal(fs.readFileSync(f, 'utf8'), mine); assert.deepEqual(fs.readdirSync(home), ['settings.json']);
});
test('both installers use this step, and neither connects agents any other way', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8'), js = fs.readFileSync(path.join(ROOT, 'bin/brynfort.js'), 'utf8'), linux = js.slice(js.indexOf('async function linuxInstall'), js.indexOf('function linuxUninstall'));
  assert.match(sh, /lib\/consent\.js/); assert.doesNotMatch(sh, /install-hooks\.js/);
  assert.match(linux, /consent\.js/); assert.doesNotMatch(linux, /\.all\(/);
});
test('the backup is the file as it was before Brynfort, also after connecting twice', () => {
  const home = tempDir('bak'), f = path.join(home, 'settings.json'); fs.writeFileSync(f, '{"mine":1}', { mode: 0o600 });
  process.env.CLAUDE_SETTINGS = f; const ih = require('../claude/install-hooks.js');
  ih(false, 7777); ih(false, 7801);
  assert.equal(fs.readFileSync(f + '.bak', 'utf8'), '{"mine":1}'); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const link = path.join(home, 'link.json'); fs.symlinkSync(f, link); process.env.CLAUDE_SETTINGS = link; ih(true, 7777);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), 'a settings file linked from a dotfiles folder stays a link'); assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { mine: 1 });
});
