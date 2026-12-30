// What a command would really lose, for lib/security/work.js: it looks at the project's git state before Brynfort asks.
// `git reset --hard` with nothing to lose needs no question; `rm -rf src` does when src holds work git has no copy of.
// Read only. An answer of undefined means "can't tell", and the caller then goes by the words of the command alone.
// A project's own settings can make git start programs (filters, fsmonitor). git is never run on such a project: the
// hook can run outside the agent's sandbox, so a planted setting would get out of it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { REMADE } = require('./work.js');

// known places only, never PATH. On a Mac /usr/bin/git can be a stub that opens an install window
const PLACES = process.platform === 'darwin'
  ? ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git']
  : ['/usr/bin/git', '/usr/local/bin/git', '/bin/git'];
const BUDGET = 1500; // ms for one tool call; the hook itself has 5 seconds
const OLD = 2 * 3600e3; // a new file younger than this is probably the agent's own
const MAX_OUT = 4 * 1024 * 1024;

// settings of the project itself that run a program, fetch, or make "nothing changed" mean something else
const UNSAFE = /^(filter\..*\.(clean|smudge|process)|core\.(worktree|sparsecheckout)|extensions\.(partialclone|worktreeconfig)|remote\..*\.(promisor|partialclonefilter)|submodule\.recurse)$/i;

function opener(cwd, { bin, until, home }) {
  const env = { HOME: home, PATH: '/usr/bin:/bin', LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
  const git = (...args) => {
    const left = until - Date.now(); if (left < 20) return null;
    const r = spawnSync(bin, ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env, encoding: 'utf8', timeout: left, killSignal: 'SIGKILL', maxBuffer: MAX_OUT, stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 && !r.error ? r.stdout : null;
  };
  const set = git('config', '--null', '--show-scope', '--list'); if (set == null) return null;
  const f = set.split('\0');
  for (let i = 0; i + 1 < f.length; i += 2) if (/^(local|worktree)$/.test(f[i]) && UNSAFE.test(f[i + 1].split('\n')[0])) return null;
  return git;
}

const list = (s) => s.split('\0').filter(Boolean);
// [{ xy, file }]; files are named from the top of the project
const status = (git, untracked, ignored, paths) => {
  const s = git('status', '--porcelain=v1', '-z', '--no-renames', '--ignore-submodules=all', `--untracked-files=${untracked}`, `--ignored=${ignored ? 'matching' : 'no'}`, '--', ...paths);
  return s == null ? null : list(s).map((x) => ({ xy: x.slice(0, 2), file: x.slice(3) }));
};
const clean = (f) => { const x = f.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '?'); return x.length > 48 ? `…${x.slice(-47)}` : x; };
const named = (all) => { const files = [...all.filter((f) => KEYS.test(f)), ...all.filter((f) => !KEYS.test(f))], n = files.length, few = files.slice(0, n > 3 ? 2 : 3).map(clean); return `${n} file${n === 1 ? '' : 's'} (${few.join(', ')}${n > 3 ? ` and ${n - 2} more` : ''})`; };
const commits = (n) => `${n} commit${n === 1 ? '' : 's'}`;
const isThere = (f) => { try { fs.lstatSync(f); return true; } catch (e) { return e.code !== 'ENOENT'; } };
const REF = /^(?!-)[\w./@^~{}+-]{1,200}$/;
const SCRAP = /(^|\/)(\.DS_Store|\.eslintcache|[^/]*\.(pyc|tsbuildinfo))$/; // made again by themselves
const KEYS = /(^|\/)\.env(\.(?!(example|sample|template|dist)$)[^/]*)?$/;

// q: { kind, cwd, … } → undefined (can't tell) | null (nothing would be lost) | 'what would be lost'
const LOOK = {
  // tracked changes; to: the commit it goes to (its new files can overwrite files git doesn't know); moves: the branch goes along
  changes(git, { paths = [], to, moves }) {
    const s = status(git, 'no', false, paths), flags = git('ls-files', '-v'); if (!s || flags == null) return undefined;
    if (/^[a-zS] /m.test(flags)) return undefined; // files git was told not to look at
    const files = s.map((x) => x.file), out = [];
    if (to && !/^(HEAD|@)$/.test(to)) {
      if (!REF.test(to) || git('rev-parse', '--verify', '--quiet', `${to}^{commit}`) == null) return undefined;
      const top = git('rev-parse', '--show-toplevel'), added = git('diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--diff-filter=A', 'HEAD', to, '--'); if (top == null || added == null) return undefined;
      const dir = top.replace(/\n$/, ''); for (const f of list(added)) if (!files.includes(f) && isThere(path.join(dir, f))) files.push(f);
      if (moves) {
        const n = here(git, 'HEAD', [to]); if (n === undefined) return undefined;
        if (n) out.push(`takes ${commits(n)} off this branch that no other branch has`);
      }
    }
    if (files.length) out.unshift(`throws away your changes in ${named(files)}`);
    return out.length ? out.join(', and ') : null;
  },
  branches(git, { names }) {
    let n = 0;
    for (const b of names) { if (!REF.test(b)) return undefined; const k = here(git, `refs/heads/${b}`, [], b); if (k === undefined) return undefined; n += k; }
    // two branches deleted together can be each other's only copy
    return n ? `deletes ${commits(n)} that no other branch has` : names.length > 1 ? undefined : null;
  },
  untracked(git, { deep, x, X, paths }) {
    const s = status(git, deep ? 'all' : 'normal', x || X, paths.length ? paths : ['.']); if (!s) return undefined;
    const files = s.filter(({ xy, file }) => (deep || !file.endsWith('/')) && (xy === '??' ? !X : xy === '!!' && !SCRAP.test(file) && !file.split('/').some((p) => REMADE.test(p)))).map((v) => v.file);
    return files.length ? `deletes ${named(files)} that git has no copy of` : null;
  },
  // a folder inside the project: only work that is gone for good, and not what the agent just made itself
  folder(git, { paths, now = Date.now() }) {
    const top = git('rev-parse', '--show-toplevel'), s = top == null ? null : status(git, 'all', true, paths.map((p) => (p.startsWith('/') ? p : `./${p}`))); if (!s) return undefined;
    const dir = top.replace(/\n$/, ''), old = (f) => { try { const t = fs.lstatSync(path.join(dir, f)); return now - (t.birthtimeMs > 0 ? t.birthtimeMs : t.mtimeMs) > OLD; } catch { return false; } };
    const files = s.filter(({ xy, file }) => (xy === '??' ? !SCRAP.test(file) && !file.split('/').some((p) => REMADE.test(p)) && old(file) : xy === '!!' ? KEYS.test(file) && old(file) : xy[1] !== 'D' && xy !== 'D ')).map((v) => v.file);
    return files.length ? `deletes work that git has no copy of, in ${named(files)}` : null;
  },
};
// how many commits only this one leads to; minus: a branch that is about to go
function here(git, ref, also, minus) {
  let cur = minus; if (!cur) { const b = git('rev-parse', '--symbolic-full-name', 'HEAD'); if (!b) return undefined; cur = b.trim().replace(/^refs\/heads\//, ''); }
  const n = git('rev-list', '--count', ref, '--not', ...also, ...(cur === 'HEAD' ? [] : [`--exclude=${cur}`]), '--branches', '--tags', '--remotes', '--');
  return n == null ? undefined : +n;
}

// one looker for one tool call: all its questions share the time
function looker({ home = os.homedir(), bin = PLACES.find((p) => fs.existsSync(p)), budget = BUDGET } = {}) {
  let until = 0; const open = new Map();
  return (q) => {
    try {
      if (!bin || !q.cwd || !LOOK[q.kind]) return undefined;
      until ||= Date.now() + budget;
      if (!open.has(q.cwd)) open.set(q.cwd, fs.statSync(q.cwd).isDirectory() ? opener(q.cwd, { bin, until, home }) : null);
      const git = open.get(q.cwd); return git ? LOOK[q.kind](git, q) : undefined;
    } catch { return undefined; }
  };
}

module.exports = { looker };
