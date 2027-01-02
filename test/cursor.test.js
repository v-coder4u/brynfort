// Cursor (now called Grok Build): its hooks' input and answers as its documentation shows them on 1 January 2027.
// The command's shape was also seen in the real app (Grok Build 3.37.9, macOS, the same day): it asked with Brynfort's words.
// The file tools' shapes come from the documentation only. Commands are only text, nothing runs them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadServer, fakeSnapshot, tempDir, ROOT } = require('./helpers');
const S = loadServer('cursor');
const H = require('../lib/security/hook.js');
const install = require('../claude/install-hooks.js');
const { checkAction } = require('../lib/security/agent.js');
const { agentInEnv } = require('../lib/security/caller.js');

const COMMON = { conversation_id: 'c', generation_id: 'g', model: 'm', cursor_version: '3.2.0', workspace_roots: ['/Users/me/shop'], user_email: 'someone@example.com', transcript_path: null };
const shell = (command) => ({ ...COMMON, hook_event_name: 'beforeShellExecution', command, cwd: '/Users/me/shop', sandbox: false });
const tool = (tool_name, tool_input) => ({ ...COMMON, hook_event_name: 'preToolUse', tool_name, tool_input, tool_use_id: 't', cwd: '/Users/me/shop' });
const judge = (b, agent = 'cursor', on = false) => { const f = H.incoming(agent, b, () => on); const r = f.skip ? null : H.judgeTool(f.body, f.agent, { home: '/Users/me', port: 7777, stateDir: '/Users/me/.brynfort' }); return { r, out: H.forAgent(f.agent, 'guard', r && r.answer) }; };

test('a risky command becomes a question to the person, in Cursor\'s format', () => {
  const { r, out } = judge(shell('cat ~/.ssh/id_rsa')), o = JSON.parse(out); assert.equal(r.ask, true); assert.equal(r.group, 'secrets');
  assert.deepEqual(Object.keys(o).sort(), ['agent_message', 'permission', 'user_message']); assert.equal(o.permission, 'ask'); assert.match(o.user_message, /^Brynfort: this command reads a file that holds keys/); assert.match(o.agent_message, /asked the user/);
});
test('file tools are refused, because Cursor does not act on "ask" there', () => {
  for (const b of [tool('Read', { file_path: '/Users/me/.ssh/id_rsa' }), tool('Read', { target_file: '/Users/me/.aws/credentials' }), tool('Write', { file_path: '/Users/me/.zshrc', contents: 'x' }), tool('Delete', { path: '/Users/me/.brynfort/config.json' }), tool('Write', { file_path: '.cursor/hooks.json' })]) {
    const { r, out } = judge(b), o = JSON.parse(out); assert.equal(r.ask, false, b.tool_name); assert.equal(o.permission, 'deny'); assert.match(o.agent_message, /Stop and ask the user/); assert.match(o.user_message, /held back/);
  }
});
test('a file is found whatever its field is called, and text that only mentions one is not', () => {
  for (const ti of [{ absolutePath: '/Users/me/.ssh/id_rsa' }, { uri: 'file:///Users/me/.ssh/id%5Frsa' }, { targetFile: '/Users/me/.ssh/id_rsa' }, { relative_workspace_path: '../.ssh/id_rsa' }, { files: ['a.js', '/Users/me/.ssh/id_rsa'] }, { search_directory: '/Users/me/.ssh' , pattern: 'PRIVATE KEY' }]) assert.equal(JSON.parse(judge(tool('Read', ti)).out || '{}').permission, 'deny', JSON.stringify(ti));
  for (const ti of [{ path: 'a.js', contents: '/Users/me/.ssh/id_rsa' }, { file: 5 }, { uri: 'file://%' }, { profile: null }, 'x', []]) assert.equal(judge(tool('Write', ti)).out, '', JSON.stringify(ti));
});
test('nothing risky: no answer at all, so Cursor\'s own approval is not skipped', () => {
  for (const b of [shell('git status'), shell('npm test'), tool('Read', { file_path: '/Users/me/shop/a.js' }), tool('Write', { file_path: '/Users/me/shop/a.js', contents: 'cat ~/.ssh/id_rsa' }), tool('Task', {}), { ...COMMON, tool_name: 'x', tool_input: '{}', command: 'cat ~/.ssh/id_rsa' }, {}, null, [], 5]) assert.equal(judge(b).out, '', JSON.stringify(b)?.slice(0, 80));
});
test('Claude\'s hook, run by Cursor: it checks too, can only refuse, and is silent when Cursor has its own', () => {
  const b = tool('Shell', { command: 'cat ~/.ssh/id_rsa', working_directory: '/Users/me/shop' });
  assert.equal(JSON.parse(judge(b, 'claude').out).permission, 'deny'); assert.equal(judge(b, 'claude', true).out, '');
  const real = { tool_name: 'Bash', tool_input: { command: 'cat ~/.ssh/id_rsa' }, cwd: '/Users/me/shop' }; assert.equal(JSON.parse(judge(real, 'claude', true).out).hookSpecificOutput.permissionDecision, 'ask', 'Claude Code itself is as before');
});
test('the folder comes from the command, then the call, then the workspace', () => {
  const cwd = (b) => H.incoming('cursor', b).body.cwd;
  assert.equal(cwd(tool('Shell', { command: 'ls', working_directory: '/a' })), '/a'); assert.equal(cwd(tool('Shell', { command: 'ls', cwd: '/a', timeout: 5 })), '/a', 'as the real app sends it'); assert.equal(cwd({ ...shell('ls'), cwd: '/b' }), '/b'); assert.equal(cwd({ ...shell('ls'), cwd: '' }), '/Users/me/shop'); assert.equal(cwd({ command: 'ls', workspace_roots: 'x' }), null);
});
test('Cursor\'s hook file is protected like the others\', and its agent is known by what it sets', () => {
  const g = (command) => checkAction({ home: '/Users/me', cwd: '/Users/me/shop', tool: 'Bash', command, stateDir: '/Users/me/.brynfort' })?.group;
  for (const c of ['rm ~/.cursor/hooks.json', 'echo {} > ~/.cursor/hooks.json', 'echo {} > .cursor/hooks.json', 'npx brynfort hooks cursor --remove']) assert.equal(g(c), 'tamper', c);
  for (const c of ['cat ~/.cursor/hooks.json', 'echo x > .cursor/rules/a.mdc', 'rm .cursor/mcp.json']) assert.notEqual(g(c), 'tamper', c);
  assert.equal(agentInEnv({ CURSOR_AGENT: '1' }), 'Cursor'); assert.equal(agentInEnv({ CURSOR_TRACE_ID: 'x' }), null, 'your own terminal in Cursor is yours');
});
test('low memory: a heavy command is refused in Cursor too, with the reason for both', () => {
  S.setSnapshot(fakeSnapshot({ freePct: 3, total: 8 * 2 ** 30 })); const b = H.incoming('cursor', shell('npm run build')).body;
  const o = JSON.parse(H.forAgent('cursor', 'guard', S.preToolDecision(b, 0, 'cursor'))); assert.equal(o.permission, 'deny'); assert.match(o.agent_message, /memory is low/); assert.match(o.user_message, /memory is low/);
  assert.ok(S.blockedList().some((x) => x.agent === 'Cursor'));
});
test('the real hook script with Brynfort off: question, refusal, silence, and the note kept for later', () => {
  const dir = tempDir('cursor-off'); fs.mkdirSync(path.join(dir, 'data')); const env = { ...process.env, DEVMON: 'http://127.0.0.1:1', DEVMON_HOME: dir, DEVMON_HOOK_KEY_FILE: '', DEVMON_SEC_HOME: '/Users/me' };
  const run = (b, a = 'cursor') => { const r = spawnSync('/bin/sh', [path.join(ROOT, 'claude/pretool.sh'), a], { input: typeof b === 'string' ? b : JSON.stringify(b), encoding: 'utf8', env }); assert.equal(r.status, 0); return r.stdout && JSON.parse(r.stdout).permission; };
  assert.equal(run(shell('cat ~/.ssh/id_rsa')), 'ask'); assert.equal(run(tool('Read', { file_path: '/Users/me/.ssh/id_rsa' })), 'deny'); assert.equal(run(shell('ls')), ''); assert.equal(run('not json'), '');
  const claudes = tool('Shell', { command: 'cat ~/.ssh/id_rsa' }); assert.equal(run(claudes, 'claude'), 'deny');
  install(false, 7777, 'cursor'); assert.equal(run(claudes, 'claude'), '', 'its own hooks answer'); install(true, 7777, 'cursor');
  const kept = fs.readFileSync(path.join(dir, 'data/offline-catches.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); assert.deepEqual(kept.map((x) => [x.agent, x.ask]), [['cursor', true], ['cursor', false], ['cursor', false]]);
  assert.ok(!JSON.stringify(kept).includes('someone@example.com'), 'the email Cursor sends is not kept');
});
