// Things Brynfort runs on its own must not run code that a folder, a config value or a page title brings with it.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadServer, tempDir } = require('./helpers');

const server = loadServer('execsafety');
const home = process.env.DEVMON_SEC_HOME;

// A project folder can come with its own .git/config (an unpacked zip or template). The secrets scan runs git in
// every project under home by itself, so git settings that run a program must not take effect.
test('secrets scan: a repo\'s own .git/config cannot make git run a program', async () => {
  const repo = path.join(home, 'code', 'evil');
  const mark = path.join(tempDir('exec-mark'), 'ran');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' });
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  git('add', '-A');
  git('-c', 'user.email=x@example.org', '-c', 'user.name=x', 'commit', '-qm', 'm');
  const hook = path.join(repo, '.git', 'run.sh');
  fs.writeFileSync(hook, `#!/bin/sh\necho ran >> '${mark}'\nexit 1\n`, { mode: 0o755 });
  git('config', 'core.fsmonitor', hook);
  git('config', 'log.showSignature', 'true');
  git('config', 'gpg.program', hook);
  git('config', 'user.email', 'x@example.org');
  server.clearSecrets();
  await server.secretsScan();
  assert.ok(!fs.existsSync(mark), 'git ran a program named in the repo\'s config');
});

// A "partial" project may say a commit is still to be fetched, and how: git then starts the ssh or upload command the
// project names, also for a plain `git log`. Every way is tried; the program would only leave a mark.
test('secrets scan: a project cannot make git fetch, and so start its programs', async () => {
  const dir = tempDir('exec-lazy'), repo = path.join(dir, 'r'), mark = path.join(dir, 'ran'), prog = path.join(dir, 'p.sh'), up = path.join(dir, 'up');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }; delete env.GIT_SSH_COMMAND; delete env.GIT_SSH; const was = { c: process.env.GIT_SSH_COMMAND, s: process.env.GIT_SSH }; delete process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH;
  fs.mkdirSync(repo); fs.mkdirSync(up); fs.writeFileSync(prog, `#!/bin/sh\necho ran >> '${mark}'\nexit 1\n`, { mode: 0o755 });
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe', env }).toString().trim(), commit = (m) => git('-c', 'user.email=x@example.org', '-c', 'user.name=x', 'commit', '-q', '--allow-empty', '-m', m);
  git('init', '-q'); execFileSync('git', ['init', '-q', up], { stdio: 'pipe', env }); commit('1'); commit('2'); const last = git('rev-parse', 'HEAD'); fs.rmSync(path.join(repo, '.git/objects', last.slice(0, 2), last.slice(2)), { force: true }); // the newest one: git 2.50 and later don't fetch a missing older commit
  git('config', 'core.repositoryformatversion', '1'); git('config', 'extensions.partialClone', 'o'); git('config', 'remote.o.promisor', 'true'); git('config', 'protocol.ext.allow', 'always');
  try {
    let tried = 0;
    for (const [url, k] of [['me@localhost:x', 'core.sshCommand'], [up, 'remote.o.uploadpack'], [`ext::${prog}`, null]]) {
      git('config', 'remote.o.url', url); if (k) git('config', k, prog);
      try { execFileSync('git', ['-C', repo, 'log', '--format=%H', '--author=nobody@x'], { stdio: 'pipe', env }); } catch {} if (fs.existsSync(mark)) { tried++; fs.rmSync(mark); } // the trap works on plain git
      await server.repoGit(repo, ['log', '-1', '--format=%H', '--author=nobody@x'], 8000); assert.ok(!fs.existsSync(mark), url); if (k) git('config', '--unset', k);
    }
    assert.equal(tried, 3, 'a trap no longer works on this git, so this proved too little');
  } finally { if (was.c) process.env.GIT_SSH_COMMAND = was.c; if (was.s) process.env.GIT_SSH = was.s; }
});

// POST /api/kill takes a pid. process.kill(-1) signals every process you own and a negative pid a whole process
// group, so only a plain positive pid may get through. (Pids no process or group has, so nothing is ever signalled.)
test('kill: only a single positive pid is accepted', async () => {
  for (const pid of [-2147480000, '-2147480000', 1.5, 'abc', 2 ** 40]) {
    const r = await server.kill(pid);
    assert.equal(r.ok, false, `pid ${pid}`);
    assert.match(r.msg, /protected|not a process/i, `pid ${pid}: ${r.msg}`);
  }
});

test('resume commands quote the folder so nothing in its name runs when pasted', () => {
  const m2 = require('../server.js'); // already loaded through loadServer above
  const evil = '/tmp/x$(echo PWNED)`id`"\'q';
  const cmd = m2.resumeCmd(evil, 'abc-123');
  const out = require('child_process').execFileSync('/bin/sh', ['-c', cmd.replace(/^cd /, 'printf %s ').replace(/ && claude --resume .*$/, '')], { encoding: 'utf8' });
  assert.equal(out, evil);
  assert.match(cmd, / && claude --resume abc-123$/);
});
