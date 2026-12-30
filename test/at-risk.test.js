// What would really be lost (lib/security/at-risk.js), on small git projects made here. The commands are judged as text, never run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const H = require('./helpers.js');
const { looker } = require('../lib/security/at-risk.js');
const { checkAction } = require('../lib/security/agent.js');
const { judgeTool } = require('../lib/security/hook.js');

const home = fs.realpathSync(H.tempDir('at-risk')), HOURS = 3600e3, stateDir = path.join(home, '.brynfort'); fs.mkdirSync(stateDir);
let n = 0;
function project(files = { 'src/a.js': 'a\n', 'src/b.js': 'b\n' }) {
  const dir = path.join(home, `p${++n}`); fs.mkdirSync(dir);
  const put = (f, text, ageHours) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); if (ageHours) { const t = new Date(Date.now() - ageHours * HOURS); fs.utimesSync(p, t, t); } };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('init', '-q'); git('symbolic-ref', 'HEAD', 'refs/heads/main'); for (const [f, t] of Object.entries(files)) put(f, t); git('add', '-A'); git('commit', '-qm', 'one');
  const says = (command, o) => checkAction({ home, cwd: dir, root: dir, port: 7777, stateDir: `${home}/.brynfort`, tool: 'Bash', command, look: looker({ home, stateDir, budget: 20000, ...o }) })?.reason ?? null;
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
  const real = Date.now, look = looker({ home, stateDir, budget: 1e12 }); // its clock starts before the jump
  try {
    Date.now = () => real() + 3 * HOURS; const says = (paths) => looker({ home, stateDir, budget: 20000 })({ kind: 'folder', cwd: p.dir, paths });
    assert.equal(says(['draft']), 'deletes work that git has no copy of, in 1 file (draft/plan.md)'); assert.match(says(['conf']), /conf\/\.env/); assert.ok(look);
  } finally { Date.now = real; }
});

test('can’t tell: it asks as before', () => {
  const p = project();
  for (const c of ['make && git reset --hard', 'git stash pop; git reset --hard', 'echo x > src/a.js && git checkout .', 'cd "$D" && git reset --hard', 'cd nowhere; git reset --hard', 'git checkout -- $F', 'git checkout -- {src,lib}/a.js', 'GIT_DIR=x git reset --hard', 'git --git-dir=x reset --hard', 'git -c a=b reset --hard', 'cat list | xargs git checkout -- src/a.js', 'xargs -n 5 git checkout -- src/a.js', 'git restore -s HEAD~1 src', 'git reset --hard nosuchref', 'echo "$(git reset --hard)"']) assert.match(p.says(c) || '', /haven’t committed/, c);
  assert.equal(p.says('git reset --hard', { bin: '/nowhere/git' }), WORDS); assert.equal(p.says('git reset --hard', { budget: 1 }), WORDS); assert.equal(p.says('git push --force'), 'overwrites a branch or tag on the server, so commits there can be lost');
  p.git('update-index', '--assume-unchanged', 'src/a.js'); assert.equal(p.says('git reset --hard'), WORDS);
  const none = path.join(home, 'none'); fs.mkdirSync(none); assert.equal(checkAction({ home, cwd: none, tool: 'Bash', command: 'git reset --hard', look: looker({ home, stateDir }) }).reason, WORDS);
});

// Every planted program only leaves a mark in the test's own folder; first the plain git shows that the trap works.
const trap = () => { const mark = path.join(home, `ran-${++n}`), prog = path.join(home, `prog-${n}`); fs.writeFileSync(prog, `#!/bin/sh\necho x >> '${mark}'\ncat 2>/dev/null\n`, { mode: 0o755 }); return { prog, ran: () => fs.existsSync(mark), clear: () => fs.rmSync(mark, { force: true }) }; };
const LOOKS = ['git reset --hard', 'git reset --hard side', 'git checkout .', 'git checkout -f side', 'git restore src', 'git clean -fdx', 'git clean -fdX', 'git rm -rf src', 'git branch -D side', 'rm -rf src'];
const trapped = () => { const p = project(); p.put('.gitattributes', '* filter=x diff=x merge=x\n'); p.git('add', '-A'); p.git('commit', '-qm', 'attr'); p.git('branch', 'side'); p.put('n.js', 'n'); p.git('add', '-A'); p.git('commit', '-qm', 'n'); p.put('src/a.js', 'changed\n'); p.put('src/b.js', 'b\n', 5); return p; }; // b.js: same size, another time, so git always has to read it, through the filter

test('a planted setting never starts a program', () => {
  const plain = (p) => { try { execFileSync('git', ['status', '--porcelain'], { cwd: p.dir, env: { PATH: process.env.PATH, HOME: home }, stdio: 'ignore' }); } catch {} };
  for (const [k, works] of [['filter.x.clean', true], ['filter.x.process'], ['filter.x.smudge'], ['core.fsmonitor', true], ['diff.x.textconv'], ['diff.x.command'], ['diff.external'], ['core.pager'], ['core.sshCommand'], ['core.editor'], ['gpg.program'], ['credential.helper'], ['alias.status'], ['alias.ls-files'], ['core.gitProxy'], ['merge.x.driver'], ['uploadpack.packObjectsHook'], ['trace2.eventTarget']]) {
    const p = trapped(), t = trap(); p.git('config', k, /^alias/.test(k) ? `!${t.prog}` : t.prog);
    if (works) { plain(p); assert.ok(t.ran(), `${k}: the trap works with plain git`); t.clear(); }
    for (const c of LOOKS) p.says(c); assert.equal(t.ran(), false, k);
  }
  for (const how of ['include', 'hooks', 'worktree config', 'submodule', 'environment', 'alternates', 'exec path']) {
    const p = trapped(), t = trap(), inc = path.join(p.dir, 'inc'), bad = `[core]\n\tfsmonitor = ${t.prog}\n[filter "x"]\n\tclean = ${t.prog}\n\tprocess = ${t.prog}\n`; fs.writeFileSync(inc, bad); let undo = () => {};
    if (how === 'include') p.git('config', 'include.path', inc);
    if (how === 'hooks') { const h = path.join(p.dir, '.git', 'hooks'); fs.mkdirSync(h, { recursive: true }); for (const x of ['post-index-change', 'post-checkout', 'reference-transaction', 'fsmonitor-watchman', 'pre-auto-gc']) fs.copyFileSync(t.prog, path.join(h, x)); }
    if (how === 'worktree config') { p.git('config', 'extensions.worktreeConfig', 'true'); fs.writeFileSync(path.join(p.dir, '.git', 'config.worktree'), bad); }
    if (how === 'submodule') { const s = path.join(p.dir, 'sub'); fs.mkdirSync(s); execFileSync('git', ['init', '-q'], { cwd: s }); const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: s, stdio: 'ignore' }); fs.writeFileSync(path.join(s, 'x'), 'x'); g('add', '-A'); g('commit', '-qm', 'x'); p.git('add', 'sub'); p.git('commit', '-qm', 'sub'); fs.appendFileSync(path.join(s, '.git', 'config'), bad); fs.writeFileSync(path.join(s, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(s, 'x'), 'y'); }
    if (how === 'environment') { const was = { ...process.env }; Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: t.prog, GIT_EXTERNAL_DIFF: t.prog, GIT_PAGER: t.prog, GIT_CONFIG_GLOBAL: inc, GIT_CONFIG_PARAMETERS: `'core.fsmonitor=${t.prog}'` }); undo = () => { for (const k of Object.keys(process.env)) if (!(k in was)) delete process.env[k]; Object.assign(process.env, was); }; }
    if (how === 'alternates') { fs.mkdirSync(path.join(p.dir, 'o', 'info'), { recursive: true }); fs.appendFileSync(path.join(p.dir, '.git', 'objects', 'info', 'alternates'), `${p.dir}/o\n`); fs.writeFileSync(path.join(p.dir, 'o', 'config'), bad); }
    if (how === 'exec path') { const was = process.env.GIT_EXEC_PATH; for (const x of ['git-status', 'git-diff', 'git-rev-list']) fs.copyFileSync(t.prog, path.join(p.dir, x)); process.env.GIT_EXEC_PATH = p.dir; undo = () => { if (was === undefined) delete process.env.GIT_EXEC_PATH; else process.env.GIT_EXEC_PATH = was; }; }
    try { for (const c of LOOKS) p.says(c); } finally { undo(); } assert.equal(t.ran(), false, how);
  }
});

test('a setting written between two looks, or while git runs, is never used', () => {
  const p = trapped(), t = trap(), conf = path.join(p.dir, '.git', 'config'), fine = fs.readFileSync(conf, 'utf8'), bad = `${fine}[core]\n\tfsmonitor = ${t.prog}\n[filter "x"]\n\tclean = ${t.prog}\n[diff "x"]\n\ttextconv = ${t.prog}\n`;
  // a git that first swaps the project's settings, then does its work: the worst moment there is
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), bin = path.join(home, 'swap-git'); fs.writeFileSync(path.join(home, 'bad-config'), bad);
  fs.writeFileSync(bin, `#!/bin/sh\n/bin/cp '${path.join(home, 'bad-config')}' '${conf}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  for (const c of LOOKS) { fs.writeFileSync(conf, fine); const look = looker({ home, stateDir, budget: 20000, bin }); assert.equal(checkAction({ home, cwd: p.dir, root: p.dir, port: 7777, stateDir, tool: 'Bash', command: c, look })?.group ?? null, /clean|branch/.test(c) ? null : 'lose-work', c); look.close(); assert.equal(fs.readFileSync(conf, 'utf8'), bad, `${c}: it was swapped`); assert.equal(t.ran(), false, c); }
});

test('the private git folder: only for the person, gone afterwards, never inside the project', () => {
  const p = project(), seen = [], bin = path.join(home, 'see-git'), out = path.join(home, 'seen'); fs.writeFileSync(bin, `#!/bin/sh\nPATH=/usr/bin:/bin\necho "$GIT_DIR" >> '${out}'\nls -ld "$GIT_DIR" >> '${out}'\nls -l "$GIT_DIR" >> '${out}'\nexit 1\n`, { mode: 0o755 });
  const look = looker({ home, stateDir, budget: 20000, bin }); assert.equal(look({ kind: 'changes', cwd: p.dir }), undefined); look.close(); const x = fs.readFileSync(out, 'utf8'); seen.push(x);
  assert.ok(x.startsWith(path.join(stateDir, 'guard-git-'))); assert.match(x, /drwx------/); assert.doesNotMatch(x, /^-rw.r/m);
  const old = path.join(stateDir, 'guard-git-old'); fs.mkdirSync(old); fs.utimesSync(old, new Date(0), new Date(0)); p.says('git reset --hard'); assert.equal(fs.existsSync(old), false, 'one left behind is cleared');
  for (const dir of [undefined, path.join(home, 'missing'), path.join(p.dir, 'src')]) assert.equal(looker({ home, stateDir: dir, budget: 20000 })({ kind: 'changes', cwd: p.dir }), undefined, String(dir));
});

test('projects of other shapes: a true answer, or none', () => {
  const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const at = (dir, command) => { const look = looker({ home, stateDir, budget: 20000 }); try { return checkAction({ home, cwd: dir, root: dir, port: 7777, stateDir, tool: 'Bash', command, look })?.reason ?? null; } finally { look.close(); } };
  let p = project(); const wt = path.join(home, 'wt'); p.git('worktree', 'add', '-q', '-b', 'w', wt); assert.equal(at(wt, 'git reset --hard'), null, 'worktree'); fs.writeFileSync(path.join(wt, 'src/a.js'), 'mine\n'); assert.match(at(wt, 'git reset --hard'), /src\/a\.js/); assert.equal(p.says('git reset --hard'), null, 'the main one is another folder'); g(wt, 'commit', '-qam', 'w'); assert.match(at(wt, 'git reset --hard main'), /takes 1 commit/); assert.match(p.says('git branch -D w'), /deletes 1 commit/);
  p = project(); p.git('gc', '-q'); p.git('pack-refs', '--all'); p.put('src/b.js', 'x\n'); assert.match(p.says('git reset --hard'), /src\/b\.js/, 'packed');
  p.git('checkout', '-q', '--detach'); assert.match(p.says('git reset --hard'), /src\/b\.js/, 'no branch');
  const cl = path.join(home, 'shallow'); p.git('checkout', '-qf', 'main'); p.put('z', 'z'); p.git('add', '-A'); p.git('commit', '-qm', 'z'); g(home, 'clone', '-q', '--depth', '1', `file://${p.dir}`, cl); assert.equal(at(cl, 'git reset --hard'), null, 'shallow'); fs.writeFileSync(path.join(cl, 'z'), 'y'); assert.match(at(cl, 'git reset --hard'), /\(z\)/);
  const sh = path.join(home, 'shared'); g(home, 'clone', '-q', '--shared', p.dir, sh); assert.equal(at(sh, 'git reset --hard'), null, 'objects of another project');
  p = project(); p.git('update-index', '--split-index'); assert.ok([null, WORDS].includes(p.says('git reset --hard'))); p.put('src/a.js', 'x\n'); assert.ok(p.says('git reset --hard'), 'split index');
  const s2 = path.join(home, 'sha256'); fs.mkdirSync(s2); let made = true; try { g(s2, 'init', '-q', '--object-format=sha256'); } catch { made = false; } if (made) { fs.writeFileSync(path.join(s2, 'a'), 'a'); g(s2, 'add', '-A'); g(s2, 'commit', '-qm', 'a'); fs.writeFileSync(path.join(s2, 'a'), 'b'); assert.match(at(s2, 'git reset --hard'), /\(a\)/, 'sha256'); }
  for (const [k, v] of [['extensions.partialClone', 'origin'], ['remote.origin.promisor', 'true'], ['extensions.refStorage', 'reftable'], ['core.sparseCheckout', 'true'], ['core.worktree', '../other'], ['submodule.recurse', 'true'], ['extensions.somethingNew', '1'], ['core.excludesFile', '/x']]) { p = project(); fs.appendFileSync(path.join(p.dir, '.git', 'config'), `[${k.split('.').slice(0, -1).join(' "')}${k.split('.').length > 2 ? '"' : ''}] ${k.split('.').at(-1)} = ${v}\n`); assert.equal(p.says('git reset --hard'), WORDS, k); }
  p = project(); const real = path.join(p.dir, '.git'), moved = path.join(home, 'moved.git'); fs.renameSync(real, moved); fs.symlinkSync(moved, real); assert.equal(p.says('git reset --hard'), null, '.git is a link'); fs.unlinkSync(real); fs.writeFileSync(real, 'gitdir: nowhere\n'); assert.equal(p.says('git reset --hard'), WORDS);
  const link = path.join(home, 'link'); p = project(); fs.symlinkSync(path.join(p.dir, 'src'), link); p.put('lib/c.js', 'c'); p.git('add', '-A'); p.git('commit', '-qm', 'c'); p.put('lib/c.js', 'd'); assert.match(at(link, 'git reset --hard'), /lib\/c\.js/, 'through a link, from a folder below');
});

test('refs and files that are pipes, links or huge: no hang, no answer', () => {
  const quick = (p, why) => { const t = Date.now(); assert.equal(p.says('git reset --hard', { budget: 1500 }), WORDS, why); assert.ok(Date.now() - t < 4000, why); };
  let p = project(); execFileSync('mkfifo', [path.join(p.dir, '.git', 'refs', 'heads', 'pipe')]); quick(p, 'a pipe as a branch');
  p = project(); fs.symlinkSync('/dev/zero', path.join(p.dir, '.git', 'refs', 'heads', 'zero')); quick(p, 'a device as a branch');
  p = project(); fs.rmSync(path.join(p.dir, '.git', 'index')); execFileSync('mkfifo', [path.join(p.dir, '.git', 'index')]); quick(p, 'a pipe as the index');
  p = project(); fs.rmSync(path.join(p.dir, '.git', 'config')); execFileSync('mkfifo', [path.join(p.dir, '.git', 'config')]); quick(p, 'a pipe as the settings');
  p = project(); fs.writeFileSync(path.join(p.dir, '.git', 'info', 'grafts'), ''); quick(p, 'grafts'); p = project(); p.git('update-ref', 'refs/replace/' + p.git('rev-parse', 'HEAD'), 'HEAD'); quick(p, 'replaced commits');
});

test('second look: where the question used to be about another folder, or about too little', () => {
  const clean = project(), p = project(); p.put('src/a.js', 'my work\n'); const c = clean.dir;
  for (const x of [`cd ${c} & git reset --hard`, `cd ${c} | true; git reset --hard`, `true || cd ${c}; git reset --hard`, `git diff --quiet && cd ${c}; git reset --hard`, `if git status; then cd ${c}; fi; git reset --hard`]) assert.ok(p.says(x), x);
  for (const x of [`{ cd ${p.dir}; git reset --hard; }`, `command cd ${p.dir}; git reset --hard`, `if true; then cd ${p.dir}; fi; git reset --hard`, `sudo -D ${p.dir} git reset --hard`, `env -u X GIT_WORK_TREE=${p.dir} git reset --hard`, `set -- x; cd ${p.dir}; git reset --hard`, `CDPATH=${home}; cd p2 && git reset --hard`, `A=1 D=${p.dir}; git reset --hard`, 'git submodule foreach git reset --hard', "git submodule foreach --recursive 'git reset --hard'", `su - me -c 'git reset --hard'`, `git fetch && git reset --hard origin/main`, `git -C src/.. reset --hard`, 'GIT_DIR=x; git reset --hard']) assert.ok(clean.says(x), x);
  assert.equal(clean.says(`cd ${c} && git reset --hard`), null); assert.equal(clean.says(`cd ${c} || exit 1; git reset --hard`), null); assert.match(clean.says(`cd ${p.dir}; git reset --hard`), /src\/a\.js/);
  // from a folder below: files git was told not to look at elsewhere in the project
  const q = project({ 'src/a.js': 'a', 'lib/b.js': 'b' }); q.git('update-index', '--assume-unchanged', 'lib/b.js'); assert.equal(q.says('cd src && git reset --hard'), WORDS);
  // git clean goes into a new folder it is given, or stands in
  const r = project(); r.put('new/x.js', 'x'); assert.match(r.says('git clean -f new'), /new\/x\.js/); assert.match(r.says('cd new && git clean -f'), /new\/x\.js/); assert.match(r.says('cd new && git clean -fd'), /new\/x\.js/);
  // files the person ignores in all projects are deleted by -X too
  r.git('config', '--file', path.join(home, '.gitconfig'), 'core.excludesFile', '~/my-ignore'); fs.writeFileSync(path.join(home, 'my-ignore'), 'new/\n'); assert.match(r.says('git clean -fdX'), /new\//); assert.equal(r.says('git clean -fd'), null); fs.rmSync(path.join(home, '.gitconfig'));
  // a branch and a tag with one name: checkout takes the branch
  const t = project(); t.git('tag', 'v'); t.git('checkout', '-qb', 'v'); t.put('.env', 'theirs'); t.git('add', '-A'); t.git('commit', '-qm', 'v'); t.git('checkout', '-q', 'main'); t.put('.env', 'MINE'); assert.match(t.says('git switch -f v'), /\.env/);
  // a project inside the project, deleted by git rm
  const s = project(); const sub = path.join(s.dir, 'sub'); fs.mkdirSync(sub); for (const a of [['init', '-q'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x']]) execFileSync('git', a, { cwd: sub, stdio: 'ignore' }); s.git('add', 'sub'); s.git('commit', '-qm', 'sub'); assert.ok(s.says('git rm -rf sub'));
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
  const p = project(), o = { home, port: 7777, stateDir }, ask = (agent) => judgeTool({ tool_name: 'Bash', cwd: p.dir, tool_input: { command: 'git reset --hard' } }, agent, o);
  assert.equal(ask('claude'), null); assert.equal(ask('codex'), null); p.put('src/a.js', 'my work\n');
  assert.match(ask('claude').answer.hookSpecificOutput.permissionDecisionReason, /^Brynfort: this command throws away your changes in 1 file \(src\/a\.js\)\. To keep them, run git stash -u first/);
  assert.equal(ask('codex').answer.hookSpecificOutput.permissionDecision, 'deny');
});
