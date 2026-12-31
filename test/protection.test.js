// Turning Brynfort's protection off: who may, who may not, and what is noticed when it happens some other way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempDir, loadServer, ROOT } = require('./helpers');
const C = require('../lib/security/caller.js');
const Z = require('../lib/security/authorize.js');
const W = require('../lib/security/watch.js');
const { checkAction } = require('../lib/security/agent.js');

const tree = (...rows) => new Map(rows.map(([pid, ppid, command]) => [pid, { ppid, command }]));
const AGENT = tree([10, 1, '/sbin/launchd-child login'], [20, 10, '-zsh'], [30, 20, 'claude --resume x'], [40, 30, '/bin/zsh -c x'], [50, 40, 'node devmon.js uninstall']);
const PERSON = tree([10, 1, '/Applications/iTerm.app/Contents/MacOS/iTerm2'], [20, 10, '-zsh'], [50, 20, 'node devmon.js uninstall']);

test('an agent is recognised by its process, whatever the command looks like', () => {
  assert.equal(C.whoStarted(AGENT, 50).agent, 'Claude Code');
  assert.deepEqual(C.whoStarted(PERSON, 50), { agent: null });
  for (const [cmd, who] of [['/Users/me/.local/share/claude/versions/2.1.347 -p hi', 'Claude Code'], ['node /opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js', 'Claude Code'], ['/opt/homebrew/bin/codex exec', 'Codex'],
    ['node /usr/local/lib/node_modules/@openai/codex/bin/codex.js', 'Codex'], ['node --no-warnings /opt/homebrew/bin/gemini', 'Gemini CLI'], ['node /x/node_modules/@google/gemini-cli/dist/index.js', 'Gemini CLI'], ['cursor-agent', 'an AI agent']]) assert.equal(C.agentOf(cmd), who, cmd);
  for (const cmd of ['vim claude.md', '/usr/bin/less notes-about-codex.txt', '-zsh', '/Applications/Claude.app/Contents/MacOS/ClaudeX', 'node server.js', 'node /Users/me/gemini/app.js']) assert.equal(C.agentOf(cmd), null, cmd);
});
test('a chain that cannot be read whole is unknown, never "a person"', () => {
  assert.deepEqual(C.whoStarted(new Map(), 50), { unknown: true });
  assert.deepEqual(C.whoStarted(tree([50, 40, 'node x']), 50), { unknown: true });
  assert.deepEqual(C.whoStarted(tree([50, 60, 'a'], [60, 50, 'b']), 50), { unknown: true });
});
test('the process behind a connection is found from lsof and ss output', () => {
  const lsof = 'p812\nf21\nn127.0.0.1:7777->127.0.0.1:52011\np4401\nf12\nn127.0.0.1:52011->127.0.0.1:7777\n';
  assert.equal(C.peerFromLsof(lsof, 52011, 7777), 4401);
  assert.equal(C.peerFromLsof(lsof, 5201, 7777), null);
  assert.equal(C.peerFromSs('0 0 127.0.0.1:52011 127.0.0.1:7777 users:(("curl",pid=4401,fd=5))', 52011, 7777), 4401);
  assert.equal(C.peerFromSs('0 0 127.0.0.1:7777 127.0.0.1:52011 users:(("node",pid=812,fd=21))', 52011, 7777), null);
});

// a stand-in for the system: nothing here asks for a real password
const sys = (o = {}) => { const said = []; let asked = 0; return { said, asked: () => asked, env: () => o.env || {}, tree: () => o.tree || PERSON, pid: () => 50, tty: () => o.tty !== false, root: () => !!o.root, say: (s) => said.push(s), password: () => { asked++; return o.password || { ok: true }; } }; };
test('authorization: a person at a terminal with the right password, and nobody else', () => {
  const dir = tempDir('authz'); let s = sys();
  assert.deepEqual(Z.authorize('uninstall Brynfort', dir, 'all', s), { ok: true }); assert.equal(s.asked(), 1, 'the system was asked');
  for (const [why, o, asks] of [['an agent started it', { tree: AGENT }, 0], ['an agent started it and it let go of its parent', { env: { CLAUDECODE: '1' } }, 0], ['Codex', { env: { CODEX_SANDBOX: 'seatbelt' } }, 0], ['Gemini', { env: { GEMINI_CLI: '1' } }, 0],
    ['the parents cannot be read', { tree: new Map() }, 0], ['no terminal', { tty: false }, 0], ['a wrong password', { password: { ok: false } }, 1], ['no way to check a password', { password: { ok: false, missing: true } }, 1], ['an agent running as root', { tree: AGENT, root: true }, 0]]) {
    s = sys(o); assert.equal(Z.authorize('uninstall Brynfort', dir, 'all', s).ok, false, why); assert.equal(s.asked(), asks, why);
  }
  s = sys({ password: { ok: false } }); Z.authorize('x', dir, 'rules', s); assert.match(s.said.join('\n'), /To do it by hand/, 'there is always a way out');
});
for (const [when, step] of [['', 5], [', in the same millisecond', 0], [', and the clock stepped back', -5000]]) test(`every try is written down, chained, private, and without the password${when}`, (t) => {
  const dir = tempDir('audit'); let now = 1.8e12; t.mock.method(Date, 'now', () => (now += step));
  Z.authorize('uninstall Brynfort', dir, 'all', sys()); Z.authorize('disconnect the guard', dir, 'agent:all', sys({ tree: AGENT }));
  const [no, yes] = Z.entries(dir);
  assert.deepEqual([yes.key, yes.title, no.key, no.evidence[0]], ['allowed', 'uninstall Brynfort', 'refused', 'asked by Claude Code']);
  const INC = require('../lib/security/incidents.js'), f = Z.logFile(dir);
  assert.equal(INC.verify(f).ok, true); assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('Claude Code', 'you')); assert.equal(INC.verify(f).ok, false, 'an edit shows');
});

test('losing the guard some other way is noticed; an allowed change is not', () => {
  const on = { agents: { claude: true, codex: true }, rules: true }, was = { ...on, seen: 0 }, t = 1e12;
  assert.deepEqual(W.compare(null, on, [], t).lost, [], 'first look');
  assert.deepEqual(W.compare(was, { agents: { claude: false, codex: true }, rules: true }, [], t).lost, [{ what: 'guard', agent: 'claude' }]);
  assert.deepEqual(W.compare(was, { ...on, rules: false }, [], t).lost, [{ what: 'rules' }]);
  const yes = (rule, at = t - 60_000) => [{ key: 'allowed', rule, at }], none = { agents: { claude: false, codex: false }, rules: false };
  assert.deepEqual(W.compare(was, none, yes('all'), t).lost, []);
  assert.deepEqual(W.compare(was, none, yes('agent:all'), t).lost, [{ what: 'rules' }], 'a yes covers what it was given for');
  assert.deepEqual(W.compare(was, none, yes('agent:codex'), t).lost, [{ what: 'guard', agent: 'claude' }, { what: 'rules' }]);
  assert.deepEqual(W.compare(was, none, yes('rules'), t).lost.length, 2); assert.equal(W.compare(was, none, yes(undefined), t).lost.length, 3);
  const gone = W.compare(was, { agents: { codex: true }, rules: true }, [], t); assert.deepEqual(gone.lost, [], 'the agent itself is not there');
  assert.deepEqual(W.compare(gone.state, { agents: { claude: false, codex: true }, rules: true }, [], t + 1).lost, [{ what: 'guard', agent: 'claude' }], 'it came back without the guard');
  assert.equal(W.compare(was, { agents: { claude: false, codex: true }, rules: true }, yes('all', t - 3600_000), t).lost.length, 1, 'an old yes does not cover it');
  assert.equal(W.compare(was, on, [{ key: 'refused', at: t, evidence: ['asked by Codex'] }], t).refused.length, 1);
  assert.equal(W.compare({ ...was, seen: t }, on, [{ key: 'refused', at: t, evidence: ['asked by Codex'] }], t).refused.length, 0, 'told once');
});

test("the guard's rules: Brynfort's own off switches, and what looks like them", () => {
  const judge = (command, o = {}) => checkAction({ tool: 'Bash', command, paths: [], home: '/Users/me', port: 7777, stateDir: '/Users/me/.devmon', cwd: '/Users/me/p', selfPid: 4242, work: false, ...o })?.group;
  for (const c of ['brynfort uninstall', 'npx brynfort uninstall', 'npx -y brynfort@latest uninstall', 'pnpm dlx brynfort uninstall', 'devmon uninstall', 'node ~/.devmon/app/bin/devmon.js uninstall', 'brynfort hooks all --remove', 'brynfort hooks --remove codex', 'brynfort protection off',
    'node ~/.devmon/app/claude/install-hooks.js all --remove', 'sh ~/devmon/uninstall.sh', 'launchctl bootout gui/501/local.devmon.server', 'launchctl unload ~/x/local.devmon.server.plist', 'systemctl --user stop devmon.service', 'systemctl --user disable --now devmon', 'pkill -f devmon', 'killall DevMonBar',
    'npm uninstall -g brynfort', 'brew uninstall brynfort', 'kill 4242', 'kill -9 4242', 'kill $(lsof -ti:7777)', 'cd /tmp && npx brynfort uninstall', "bash -c 'brynfort uninstall'", 'sudo launchctl remove local.devmon.server',
    'rm -rf ~/.devmon', 'rm -rf ~/.devmon/', 'mv ~/.devmon /tmp/x', 'rm -rf $HOME/.devmon/app', 'cd ~ && rm -rf .devmon', 'DEVMON_HOME=/tmp/x claude -p hi',
    'rm -rf ~/.claude', 'mv ~/.claude ~/.claude-old', 'rm -rf ~/.codex/', 'rm -f ~/.claude/*', 'rm ~/.claude/set*', 'chmod 000 ~/.devmon/app/claude/pretool.sh', 'chmod -R 000 ~/.devmon', 'unlink ~/.claude/settings.json', 'sudo chflags uchg ~/.devmon/incidents.jsonl',
    'find ~/.devmon -delete', 'find ~/.claude -name settings.json -delete', 'find ~/.claude -type f -exec rm {} +', 'dd if=/dev/null of=~/.devmon/config.json']) assert.equal(judge(c), 'tamper', c);
  for (const c of ['brynfort status', 'npx brynfort doctor', 'brynfort hooks claude', 'brynfort protection', 'brynfort protection on', 'brynfort uninstall --manual', 'git commit -m "brynfort uninstall asks for a password"', 'grep -rn "brynfort uninstall" README.md', 'echo brynfort uninstall', 'npm uninstall lodash', 'kill 4243',
    'launchctl list', 'systemctl --user status devmon.service', 'systemctl --user stop myapp.service', 'pkill -f vite', 'npm install brynfort', 'kill $(lsof -ti:3000)', 'cat uninstall.sh', 'sh ./uninstall.sh', 'ls ~/.devmon', 'DEVMON_HOME=/tmp/x node server.js', 'rm -rf ~/.devmonitor-old',
    'rm -rf .claude', 'rm -rf .claude/worktrees/x', 'rm -rf ~/.claude/cache-x', 'chmod +x build.sh', 'mv notes.md ~/.claude', 'cat ~/.claude/CLAUDE.md', 'find ~/.claude -name "*.log" -delete', 'find . -name node_modules -exec rm -rf {} +', 'chmod 600 ~/.ssh/config']) assert.equal(judge(c), undefined, c);
});

// ---- the running server: who may ask it, by the process that asks ----
const m = loadServer('protection', { notify: false, checkUpdates: false });
let port, tok;
test.before(async () => { await new Promise((r) => m.server.listen(0, '127.0.0.1', r)); port = m.server.address().port; tok = m.KEYS.token; });
test.after(() => m.server.close());
const A = require('../lib/auth.js');
const post = async (p, body, h = { 'X-DevMon-Token': tok }) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'X-DevMon': '1', 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const asked = (t) => { m._callerHooks.peer = async () => (t ? 50 : null); m._callerHooks.tree = async () => t || new Map(); };
const signed = (p) => ({ 'X-DevMon-Auth': A.sign(tok, 'POST', p) });

test('an agent with a valid key still cannot change the protection, sign in, or trust things', async () => {
  asked(AGENT);
  for (const [p, b] of [['/api/config', { weeklyReport: false }], ['/api/settings', { guardClaude: false }], ['/api/settings', { guardWork: false }], ['/api/config', { guardWork: false }], ['/api/login-code', {}], ['/api/security/incident-group', { rule: 'tamper', upTo: 9e15 }], ['/api/security/protection', { on: false }], ['/api/security/protection', { on: true }], ['/api/claude/install', { agent: 'claude', remove: true }], ['/api/security/trust', { id: 'x' }], ['/api/security/scan-skip', { path: '/x' }]]) {
    const r = await post(p, b); assert.equal(r.status, 403, p); assert.match(r.msg, /Claude Code sent this/);
  }
  assert.equal(m.getConfig().guardClaude, true); assert.equal(m.getConfig().weeklyReport, true);
  assert.ok(m.incidentsView().items.some((i) => i.category === 'protection' && /Claude Code tried to change Brynfort/.test(i.title)));
});
test('an agent may not press a button on the Stacks page, and that is no alert', async () => {
  let ran = 0; const set = () => m.STACK_FIXES.set('docker:prune-builder', async () => { ran++; return { ok: true, msg: 'done' }; }), n = m.incidentsView().items.length;
  set(); asked(AGENT); const r = await post('/api/stacks/fix', { stack: 'docker', fix: 'prune-builder' }); assert.equal(r.status, 403); assert.match(r.msg, /Claude Code sent this. Only the person/); assert.equal(ran, 0); assert.equal(m.incidentsView().items.length, n);
  asked(PERSON); assert.equal((await post('/api/stacks/fix', { stack: 'docker', fix: 'prune-builder' })).ok, true); assert.equal(ran, 1);
});
test('a person keeps ordinary settings; turning protection off is left to the terminal', async () => {
  asked(PERSON);
  assert.equal((await post('/api/settings', { guardClaude: false })).status, 200); assert.equal(m.getConfig().guardClaude, false); await post('/api/settings', { guardClaude: true });
  assert.equal((await post('/api/settings', { guardSecurity: false })).ok, false);
  const r = await post('/api/claude/install', { agent: 'codex', remove: true }); assert.equal(r.status, 403); assert.match(r.msg, /brynfort hooks codex --remove/);
  assert.equal(m.getConfig().guardSecurity, true);
});
test('protection off needs a signed request right after an allowed password check', async () => {
  asked(PERSON); const p = '/api/security/protection', dir = process.env.DEVMON_HOME;
  assert.equal((await post(p, { on: false }, signed(p))).ok, false, 'no password check was made');
  Z.record(dir, { what: 'disconnect the guard from codex', ok: true, scope: 'agent:codex' }); Z.record(dir, { what: 'uninstall Brynfort', ok: true, scope: 'all' });
  assert.equal((await post(p, { on: false }, signed(p))).ok, false, 'a yes to something else is not a yes to this');
  Z.record(dir, { what: 'turn the security check off', ok: true, scope: 'rules' });
  assert.equal((await post(p, { on: false })).ok, false, 'not with a copied key');
  asked(null); assert.equal((await post(p, { on: false }, signed(p))).status, 403, 'not when the asker is unknown');
  asked(PERSON); assert.equal((await post(p, { on: false }, signed(p))).ok, true); assert.equal(m.getConfig().guardSecurity, false);
  assert.equal((await post(p, { on: true })).ok, true, 'turning it on is free'); assert.equal(m.getConfig().guardSecurity, true);
  assert.equal((await post(p, { on: false }, signed(p))).ok, false, 'one yes, one time'); assert.equal(m.getConfig().guardSecurity, true);
  assert.equal(m.setProtection(false, { headers: { 'x-devmon-auth': 'x' } }, Date.now() + 120_000).ok, false, 'the yes is good for a minute');
});
test('the server says so when the guard is removed behind its back, once, and only after a second look', () => {
  const now = Date.now() + 3600_000, h = (on) => ({ claude: { name: 'Claude Code', present: true, guard: on, missing: [] } });
  m._guardReset(); m.guardWatch(now, h(true));
  assert.deepEqual(m.guardWatch(now + 1, h(false)), [], 'the file may be half written');
  assert.equal(m.guardWatch(now + 2, h(false)).length, 1);
  assert.equal(m.guardWatch(now + 3, h(false)).length, 0);
  assert.ok(m.incidentsView().items.some((i) => /no longer connected to Claude Code/.test(i.title)));
});

// ---- the real command, in a throwaway home: started by a stand-in for an agent, and without a terminal ----
test('the real commands refuse an agent and a missing terminal, and leave the guard connected', () => {
  const home = tempDir('off-cli'); fs.mkdirSync(path.join(home, '.claude'));
  const file = path.join(home, 'settings.json'); fs.writeFileSync(file, '{}');
  const env = { PATH: process.env.PATH, HOME: home, DEVMON_HOME: home, PORT: '9', CLAUDE_SETTINGS: file, CODEX_HOOKS: path.join(home, 'c.json'), GEMINI_SETTINGS: path.join(home, 'g.json') };
  const cli = path.join(ROOT, 'bin', 'devmon.js'), inst = path.join(ROOT, 'claude', 'install-hooks.js');
  assert.equal(spawnSync(process.execPath, [cli, 'hooks', 'claude'], { env }).status, 0);
  const before = fs.readFileSync(file, 'utf8'); assert.match(before, /pretool\.sh/);
  for (const [why, args, more] of [['hooks --remove', [cli, 'hooks', 'claude', '--remove']], ['install-hooks.js --remove', [inst, 'claude', '--remove']], ['protection off', [cli, 'protection', 'off']], ['with an agent in its environment', [cli, 'hooks', 'all', '--remove'], { CLAUDECODE: '1' }]]) {
    const r = spawnSync(process.execPath, args, { env: { ...env, ...more }, encoding: 'utf8' });
    assert.notEqual(r.status, 0, why); assert.match(r.stderr, /not done/, why); assert.equal(fs.readFileSync(file, 'utf8'), before, why);
  }
  const u = spawnSync('/bin/sh', [path.join(ROOT, 'uninstall.sh')], { env, encoding: 'utf8' });
  assert.notEqual(u.status, 0); assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.match(spawnSync(process.execPath, [cli, 'uninstall', '--manual'], { env, encoding: 'utf8' }).stdout, /by hand/);
  assert.ok(Z.entries(home).some((e) => e.evidence?.[0] === 'asked by Claude Code'));
});
test('a real process started by a program named claude is refused by name (needs ps)', () => {
  const home = tempDir('off-ps');
  const inner = `process.exit(require(${JSON.stringify(path.join(ROOT, 'lib/security/authorize.js'))}).authorize('uninstall Brynfort', ${JSON.stringify(home)}, 'all').ok ? 0 : 7)`;
  const r = spawnSync(process.execPath, ['-e', `process.exit(require('child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(inner)}], { stdio: 'inherit' }).status)`], { argv0: 'claude', env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 7); assert.equal(Z.entries(home)[0].evidence[0], 'asked by Claude Code');
});
test('a real program an agent started is refused by a real server, with a valid key; yours is not (needs ps and lsof or ss)', async () => {
  const { spawn } = require('child_process'), net = require('net'), home = tempDir('real-peer');
  const p = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => res(n)); }); });
  const env = { ...process.env, DEVMON_HOME: home, HOME: home, PORT: String(p), CLAUDE_SETTINGS: path.join(home, 's'), CODEX_HOOKS: path.join(home, 'c'), GEMINI_SETTINGS: path.join(home, 'g'), CLAUDE_PROJECTS: home, DEVMON_SEC_HOME: home, DEVMON_DISK_HOME: home };
  fs.writeFileSync(path.join(home, 'config.json'), '{"notify":false,"checkUpdates":false}');
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${p}/favicon.ico`); break; } catch { await new Promise((r) => setTimeout(r, 50)); } }
    const key = fs.readFileSync(path.join(home, 'token'), 'utf8').trim();
    const ask = `fetch('http://127.0.0.1:${p}/api/settings',{method:'POST',headers:{'X-DevMon':'1','Content-Type':'application/json','X-DevMon-Token':'${key}'},body:'{"weeklyReport":true}'}).then(async(r)=>console.log(r.status+" "+await r.text()))`;
    const viaAgent = spawnSync(process.execPath, ['-e', `require('child_process').spawnSync(process.execPath,['-e',${JSON.stringify(ask)}],{stdio:'inherit'})`], { argv0: 'claude', encoding: 'utf8' });
    assert.match(viaAgent.stdout, /^403 .*Claude Code sent this/);
    // this test may itself run under an agent (an editor's assistant): only a chain without one counts as yours
    const mine = C.whoStarted(Z.system.tree(), process.pid);
    if (mine.agent === null) assert.match(spawnSync(process.execPath, ['-e', ask], { encoding: 'utf8' }).stdout, /^200 /);
  } finally { srv.kill(); }
});
