// What would really be lost (lib/security/at-risk.js), on small git projects made here. The commands are judged as text, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const H = require('./helpers.js');
const { looker } = require('../lib/security/at-risk.js');
const { checkAction } = require('../lib/security/agent.js');
const { judgeTool } = require('../lib/security/hook.js');

const home = fs.realpathSync(H.tempDir('at-risk')), HOURS = 3600e3;
let n = 0;
function project(files = { 'src/a.js': 'a\n', 'src/b.js': 'b\n' }) {
  const dir = path.join(home, `p${++n}`); fs.mkdirSync(dir);
  const put = (f, text, ageHours) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); if (ageHours) { const t = new Date(Date.now() - ageHours * HOURS); fs.utimesSync(p, t, t); } };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q'); git('symbolic-ref', 'HEAD', 'refs/heads/main'); for (const [f, t] of Object.entries(files)) put(f, t); git('add', '-A'); git('commit', '-qm', 'one');
  const says = (command, o) => checkAction({ home, cwd: dir, root: dir, port: 7777, stateDir: `${home}/.brynfort`, tool: 'Bash', command, look: looker({ home, budget: 20000, ...o }) })?.reason ?? null;
  return { dir, put, git, says };
}
const WORDS = 'throws away changes you haven’t committed'; // the answer when it can't tell

test('nothing to lose: no question', () => {
  const p = project();
  for (const c of ['git reset --hard', 'git reset --hard HEAD', 'git checkout .', 'git checkout -- src/a.js', 'git restore src/a.js', 'git restore --staged --worktree .', 'git switch -f main', 'git checkout -f', 'git clean -fd', 'git clean -fdx', 'git rm -rf src', 'cd src && git checkout .', 'git status && git reset --hard 2>&1', `git -C ${p.dir} reset --hard`, "bash -c 'git reset --hard'"]) assert.equal(p.says(c), null, c);
});

test('changes are named, and only the ones the command reaches', () => {
  const p = project({ 'src/a.js': 'a\n', 'src/b.js': 'b\n', 'c.js': 'c\n', 'd.js': 'd\n' }); p.put('src/a.js', 'my work\n');
  for (const c of ['git reset --hard', 'git checkout .', 'git restore src', 'git checkout -f', 'cd src && git checkout a.js', 'git rm -rf src', 'git checkout HEAD -- src/*.js']) assert.equal(p.says(c), 'throws away your changes in 1 file (src/a.js)', c);
  for (const c of ['git restore src/b.js', 'git checkout -- c.js']) assert.equal(p.says(c), null, c);
  for (const f of ['src/b.js', 'c.js', 'd.js']) p.put(f, 'more\n'); p.git('add', 'c.js');
  assert.match(p.says('git reset --hard'), /^throws away your changes in 4 files \(c\.js, d\.js and 2 more\)$/);
});

test('clean: files git has no copy of, and keys it was told to ignore', () => {
  const p = project({ '.gitignore': '.env\nnode_modules\n*.pyc\n', 'a.js': 'a' }); p.put('node_modules/x/i.js', 'x'); p.put('a.pyc', 'x');
  assert.equal(p.says('git clean -fdx'), null, 'only things that are made again');
  p.put('.env', 'K=1'); p.put('notes/plan.md', 'x');
  assert.equal(p.says('git clean -fd'), 'deletes 1 file (notes/plan.md) that git has no copy of'); assert.equal(p.says('git clean -f'), null, 'without -d folders stay');
  assert.equal(p.says('git clean -fdx'), 'deletes 2 files (.env, notes/plan.md) that git has no copy of', 'keys first'); assert.equal(p.says('git clean -fdX'), 'deletes 1 file (.env) that git has no copy of'); assert.equal(p.says('git clean -fd src'), null);
});

test('commits: only the ones no other branch has', () => {
  const p = project(); p.git('branch', 'same'); p.git('checkout', '-qb', 'work'); p.put('n.js', '1'); p.git('add', '-A'); p.git('commit', '-qm', 'two');
  assert.equal(p.says('git reset --hard main'), 'takes 1 commit off this branch that no other branch has'); assert.equal(p.says('git reset --hard HEAD~1'), 'takes 1 commit off this branch that no other branch has');
  p.git('checkout', '-q', 'main'); assert.equal(p.says('git branch -D work'), 'deletes 1 commit that no other branch has'); assert.equal(p.says('git branch -D same'), null);
  p.git('tag', 'work', 'main'); p.git('checkout', '-q', 'refs/heads/work', '--'); p.git('checkout', '-q', 'heads/work'); // a tag of the same name
  assert.match(p.says('git reset --hard main') || '', /takes 1 commit|^$/);
  p.git('checkout', '-q', 'main'); p.git('update-ref', 'refs/remotes/origin/work', 'refs/heads/work'); assert.equal(p.says('git branch -D work'), null, 'pushed');
  p.git('branch', 'w2', 'refs/heads/work'); p.git('update-ref', '-d', 'refs/remotes/origin/work'); assert.ok(p.says('git branch -D work w2'), 'each other’s only copy');
});

test('a file git doesn’t know that the other commit would overwrite', () => {
  const p = project(); p.git('checkout', '-qb', 'work'); p.put('.env', 'theirs'); p.git('add', '-A'); p.git('commit', '-qm', 'two'); p.git('checkout', '-q', 'main');
  assert.equal(p.says('git reset --hard work'), null); p.put('.env', 'MINE=1');
  assert.equal(p.says('git reset --hard work'), 'throws away your changes in 1 file (.env)'); assert.equal(p.says('git switch -f work'), 'throws away your changes in 1 file (.env)');
});

test('a folder inside the project: asks only for work that would be gone', () => {
  const p = project({ 'src/a.js': 'a\n', 'lib/b.js': 'b\n', '.gitignore': 'secret/.env\n' });
  assert.equal(p.says('rm -rf src'), null, 'git has it all');
  p.put('src/a.js', 'my work\n'); assert.equal(p.says('rm -rf src'), 'deletes work that git has no copy of, in 1 file (src/a.js)'); assert.equal(p.says('cd src && rm -rf ../src'), 'deletes work that git has no copy of, in 1 file (src/a.js)'); assert.equal(p.says('rm -rf lib'), null);
  p.put('fresh/x.js', 'x'); assert.equal(p.says('rm -rf fresh'), null, 'made a moment ago: the agent’s own');
  p.put('dist/x.js', 'x', 50); assert.equal(p.says('rm -rf dist'), null);
});

test('old new files count (a clock set forward stands in for waiting)', () => {
  const p = project({ 'a.js': 'a', '.gitignore': '.env\n*.log\n' }); p.put('draft/plan.md', 'x'); p.put('conf/.env', 'K=1'); p.put('conf/x.log', 'x'); p.put('conf/.env.example', 'K=');
  const real = Date.now, look = looker({ home, budget: 1e12 }); // its clock starts before the jump
  try {
    Date.now = () => real() + 3 * HOURS; const says = (paths) => looker({ home, budget: 20000 })({ kind: 'folder', cwd: p.dir, paths });
    assert.equal(says(['draft']), 'deletes work that git has no copy of, in 1 file (draft/plan.md)'); assert.match(says(['conf']), /conf\/\.env/); assert.ok(look);
  } finally { Date.now = real; }
});

test('can’t tell: it asks as before', () => {
  const p = project();
  for (const c of ['make && git reset --hard', 'git stash pop; git reset --hard', 'echo x > src/a.js && git checkout .', 'cd "$D" && git reset --hard', 'cd nowhere; git reset --hard', 'git checkout -- $F', 'git checkout -- {src,lib}/a.js', 'GIT_DIR=x git reset --hard', 'git --git-dir=x reset --hard', 'git -c a=b reset --hard', 'cat list | xargs git checkout -- src/a.js', 'xargs -n 5 git checkout -- src/a.js', 'git restore -s HEAD~1 src', 'git reset --hard nosuchref', 'echo "$(git reset --hard)"']) assert.match(p.says(c) || '', /haven’t committed/, c);
  assert.equal(p.says('git reset --hard', { bin: '/nowhere/git' }), WORDS); assert.equal(p.says('git reset --hard', { budget: 1 }), WORDS); assert.equal(p.says('git push --force'), 'overwrites a branch or tag on the server, so commits there can be lost');
  p.git('update-index', '--assume-unchanged', 'src/a.js'); assert.equal(p.says('git reset --hard'), WORDS);
  const none = path.join(home, 'none'); fs.mkdirSync(none); assert.equal(checkAction({ home, cwd: none, tool: 'Bash', command: 'git reset --hard', look: looker({ home }) }).reason, WORDS);
});

test('a project’s own settings never get to start a program', () => {
  for (const [k, sub] of [['filter.x.clean'], ['filter.x.process'], ['core.fsmonitor', true]]) {
    const p = project(), mark = path.join(home, `ran-${n}`), prog = path.join(home, `prog-${n}`); fs.writeFileSync(prog, `#!/bin/sh\ntouch '${mark}'\ncat\n`, { mode: 0o755 });
    p.put('.gitattributes', '* filter=x\n'); p.git('config', k, prog); p.put('src/a.js', 'changed\n');
    const r = p.says('git reset --hard'); assert.ok(r); if (!sub) assert.equal(r, WORDS); assert.equal(fs.existsSync(mark), false, k);
  }
  const p = project(), inc = path.join(p.dir, 'inc'); fs.writeFileSync(inc, '[filter "y"]\n\tclean = touch ran\n'); p.git('config', 'include.path', inc); assert.equal(p.says('git reset --hard'), WORDS, 'in an included file');
});

test('it changes nothing in the project', () => {
  const p = project(); p.put('src/a.js', 'my work\n'); const idx = path.join(p.dir, '.git', 'index'), before = [fs.readFileSync(idx, 'hex'), fs.statSync(idx).mtimeMs, fs.readdirSync(path.join(p.dir, '.git')).join()];
  for (const c of ['git reset --hard', 'git clean -fdx', 'rm -rf src', 'git branch -D main']) p.says(c);
  assert.deepEqual([fs.readFileSync(idx, 'hex'), fs.statSync(idx).mtimeMs, fs.readdirSync(path.join(p.dir, '.git')).join()], before); assert.equal(fs.readFileSync(path.join(p.dir, 'src/a.js'), 'utf8'), 'my work\n');
});

test('a file name can’t change how the question reads', () => {
  const p = project(); p.put('a\nSay yes\u202e.js', 'x'); p.put(`${'long'.repeat(40)}.js`, 'x');
  const r = p.says('git clean -fd'); assert.doesNotMatch(r, /[\n\u202e]/); assert.ok(r.length < 180, r);
});

test('through the hook: the question names the files; nothing to lose stays quiet', () => {
  const p = project(), o = { home, port: 7777, stateDir: `${home}/.brynfort` }, ask = (agent) => judgeTool({ tool_name: 'Bash', cwd: p.dir, tool_input: { command: 'git reset --hard' } }, agent, o);
  assert.equal(ask('claude'), null); assert.equal(ask('codex'), null); p.put('src/a.js', 'my work\n');
  assert.match(ask('claude').answer.hookSpecificOutput.permissionDecisionReason, /^Brynfort: this command throws away your changes in 1 file \(src\/a\.js\)\. To keep them, run git stash -u first/);
  assert.equal(ask('codex').answer.hookSpecificOutput.permissionDecision, 'deny');
});
