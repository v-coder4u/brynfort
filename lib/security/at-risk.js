// What a command would really lose, for lib/security/work.js: it looks at the project's git state before Brynfort asks.
// `git reset --hard` with nothing to lose needs no question; `rm -rf src` does when src holds work git has no copy of.
// Read only. An answer of undefined means "can't tell", and the caller then goes by the words of the command alone.
//
// A project's own settings can make git start programs (filters, fsmonitor, hooks), and this can run outside the agent's
// sandbox. So git never gets to see them, whenever they are written: it runs on a small git folder of Brynfort's own
// (GIT_DIR, made inside Brynfort's private folder, where an agent in a sandbox can't write), with settings written here.
// From the project come only things that can't name a program: the files, the index, the objects, and what this file
// has read and checked itself (HEAD, the branches, .git/info/exclude). The project's settings are read here only as
// text, to see when git's answer would be about something else.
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
const MAX_OUT = 4 * 1024 * 1024, MAX_REFS = 20000;
const OURS = 'guard-git-';

const unsure = (why) => { throw new Error(why); }; // looker() turns it into undefined
// a regular file's text; null = there is none. Never waits on a pipe or a device, never reads without an end
function small(file, max) {
  let fd; try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); } catch (e) { return e.code === 'ENOENT' ? null : unsure('unreadable'); }
  try {
    const st = fs.fstatSync(fd); if (!st.isFile() || st.size > max) unsure('not a small file');
    const b = Buffer.alloc(st.size); let n = 0; while (n < b.length) { const k = fs.readSync(fd, b, n, b.length - n, n); if (!k) break; n += k; }
    return b.toString('utf8', 0, n);
  } finally { fs.closeSync(fd); }
}
const isThere = (f) => { try { fs.lstatSync(f); return true; } catch (e) { return e.code !== 'ENOENT'; } };

// git's settings file as [section, key, value]; null = a line this doesn't understand
function settings(text) {
  const out = []; let sec = '';
  for (let l of text.replace(/^\ufeff/, '').split('\n')) {
    l = l.trim();
    while (l.startsWith('[')) { const m = l.match(/^\[\s*([\w.-]+)\s*(?:"(?:\\.|[^"\\])*"\s*)?\]\s*/); if (!m) return null; sec = m[1].toLowerCase(); out.push([sec, '', '']); l = l.slice(m[0].length); }
    const m = l.match(/^([A-Za-z][\w-]*)\s*(?:=\s*(.*))?$/); if (m) out.push([sec, m[1].toLowerCase(), m[2] === undefined ? 'true' : m[2].trim()]); // a value that goes on on the next line can only add keys, never hide one
  }
  return out;
}
// settings that make the real command do more, or git's answer be about other files
const OTHER = (s, k, v) => /^include/.test(s) || s === 'filter' || (s === 'core' && /^(worktree|sparsecheckout|sparsecheckoutcone|excludesfile)$/.test(k)) || /^(promisor|partialclonefilter)$/.test(k) || (k === 'recurse' && !/^(false|no|off|0)$/i.test(v))
  || (s === 'extensions' && k && !/^(objectformat|noop|preciousobjects)$/.test(k));
const COPY = /^(ignorecase|filemode|symlinks|precomposeunicode|autocrlf)$/;

// the files git should leave out because the person said so for all projects
function ownIgnore(home) {
  let file = path.join(home, '.config', 'git', 'ignore');
  for (const f of [path.join(home, '.config', 'git', 'config'), path.join(home, '.gitconfig')]) {
    const all = settings(small(f, 256 * 1024) || ''); if (!all) unsure('settings');
    for (const [s, k, v] of all) { if (k === 'recurse' && !/^(false|no|off|0)$/i.test(v)) unsure('submodules'); if (s === 'core' && k === 'excludesfile') file = path.resolve(home, v.replace(/^"(.*)"$/, '$1').replace(/^~\//, `${home}/`)); }
  }
  return small(file, 256 * 1024) || '';
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, GOOD_REF = /^refs\/(heads|tags|remotes)\/[^\s\x00-\x1f\x7f~^:?*[\\]+$/;
// every branch and tag as { name → commit }
function refs(common, until) {
  const all = new Map(); let n = 0;
  for (const l of (small(path.join(common, 'packed-refs'), 32 * 1024 * 1024) || '').split('\n')) {
    if (!l || l[0] === '#' || l[0] === '^') continue;
    const at = l.indexOf(' '), name = l.slice(at + 1); if (name.startsWith('refs/replace/')) unsure('replaced commits');
    if (!/^refs\/(heads|tags|remotes)\//.test(name)) continue;
    if (!SHA.test(l.slice(0, at)) || !GOOD_REF.test(name)) unsure('refs'); all.set(name, l.slice(0, at));
  }
  const walk = (dir, name, depth) => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    for (const e of ents) {
      if (++n > MAX_REFS || depth > 20 || Date.now() > until) unsure('too many');
      const f = path.join(dir, e.name), r = `${name}/${e.name}`; if (e.isDirectory()) { walk(f, r, depth + 1); continue; }
      if (e.name.endsWith('.lock') || e.name === '.DS_Store') continue;
      if (name === 'refs/replace') unsure('replaced commits'); if (!e.isFile() || !GOOD_REF.test(r)) unsure('refs');
      const x = (small(f, 4096) || '').trim(); if (x.startsWith('ref:')) { all.delete(r); continue; } // origin/HEAD: another name for a branch that is counted itself
      if (!SHA.test(x)) unsure('refs'); all.set(r, x);
    }
  };
  for (const k of ['heads', 'tags', 'remotes', 'replace']) walk(path.join(common, 'refs', k), `refs/${k}`, 0);
  return all;
}

// where the project's git folder is, as git would find it from here
function find(cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    const g = path.join(d, '.git'); let st = null; try { st = fs.statSync(g); } catch (e) { if (isThere(g)) unsure('broken .git'); }
    if (st) {
      let dir = g; if (st.isFile()) { const m = (small(g, 8192) || '').match(/^gitdir: ([^\n\0]+?)\s*$/); if (!m) unsure('.git file'); dir = path.resolve(d, m[1]); }
      dir = fs.realpathSync(dir); const to = small(path.join(dir, 'commondir'), 8192); // a worktree shares the main project's branches
      return { root: d, dir, common: to == null ? dir : fs.realpathSync(path.resolve(dir, to.trim())) };
    }
    if (isThere(path.join(d, 'HEAD')) && isThere(path.join(d, 'objects'))) unsure('a git folder without files');
    if (d === path.dirname(d)) unsure('no project');
  }
}

// our own git folder for this project → a function that runs git in it
function opener(from, { bin, until, home, stateDir, mine }) {
  if (Object.keys(process.env).some((k) => /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)$/.test(k))) unsure('git is pointed elsewhere');
  const cwd = fs.realpathSync(from), { root, dir, common } = find(cwd), state = fs.realpathSync(stateDir);
  if ((state + '/').startsWith(root + '/')) unsure('our folder is in the project');
  const set = settings(small(path.join(common, 'config'), 256 * 1024) || ''); if (!set || set.some((x) => OTHER(...x))) unsure('settings');
  const format = set.find(([s, k]) => s === 'extensions' && k === 'objectformat')?.[2].toLowerCase(); if (format && !/^sha(1|256)$/.test(format)) unsure('format');
  if (isThere(path.join(common, 'info', 'grafts'))) unsure('grafts');
  if (fs.lstatSync(path.join(dir, 'HEAD')).isSymbolicLink()) unsure('HEAD');
  const head = small(path.join(dir, 'HEAD'), 4096).trim(), on = head.match(/^ref: (refs\/heads\/.+)$/)?.[1]; if (on ? !GOOD_REF.test(on) : !SHA.test(head)) unsure('HEAD');
  const all = refs(common, until), shallow = small(path.join(common, 'shallow'), 1024 * 1024); if (shallow && !shallow.trim().split('\n').every((x) => SHA.test(x))) unsure('shallow');
  const ignore = ownIgnore(home), info = ['exclude', 'attributes'].map((f) => [f, small(path.join(common, 'info', f), 256 * 1024)]);

  const own = fs.mkdtempSync(path.join(state, OURS)); mine.push(own); // 0700, and gone when the tool call is judged
  const put = (f, text) => fs.writeFileSync(path.join(own, f), text, { mode: 0o600, flag: 'wx' }); for (const d of ['objects', 'refs', 'info']) fs.mkdirSync(path.join(own, d), { mode: 0o700 });
  const copied = set.filter(([s, k, v]) => s === 'core' && COPY.test(k) && /^(true|false|input)$/i.test(v)).map(([, k, v]) => `\t${k} = ${v}\n`).join('');
  put('config', `[core]\n\trepositoryformatversion = ${format === 'sha256' ? 1 : 0}\n\tbare = false\n\tfsmonitor = false\n\tuntrackedCache = false\n\tcommitGraph = false\n\thooksPath = /dev/null\n\tattributesFile = /dev/null\n\texcludesFile = "${path.join(own, 'ignore').replace(/["\\]/g, '\\$&')}"\n${copied}${format === 'sha256' ? '[extensions]\n\tobjectFormat = sha256\n' : ''}`);
  put('HEAD', `${head}\n`); put('packed-refs', [...all].map(([n, c]) => `${c} ${n}\n`).join('')); put('ignore', ignore); if (shallow) put('shallow', shallow); for (const [f, x] of info) if (x) put(path.join('info', f), x);

  // nothing of the agent's environment; no PATH, no other settings, no network
  const env = { HOME: own, XDG_CONFIG_HOME: own, PATH: path.join(own, 'none'), LC_ALL: 'C', GIT_DIR: own, GIT_WORK_TREE: root, GIT_INDEX_FILE: path.join(dir, 'index'), GIT_OBJECT_DIRECTORY: path.join(common, 'objects'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0' };
  const run = (at) => (...args) => {
    const left = until - Date.now(); if (left < 20) return null;
    const r = spawnSync(bin, ['--no-pager', ...args], { cwd: at, env, encoding: 'utf8', timeout: left, killSignal: 'SIGKILL', maxBuffer: MAX_OUT, stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 && !r.error ? r.stdout : null;
  };
  // a name git would look up in its own folder first (.git/main), which isn't copied
  const hidden = (name) => name && !/^(HEAD$|refs\/)/.test(name) && [dir, common, path.join(common, 'refs')].some((d) => isThere(path.join(d, name)));
  return Object.assign(run(cwd), { top: run(root), root, atTop: cwd === root, on: on ? on.slice(11) : null, has: (r) => all.has(r), hidden });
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
const REF = /^(?!-)[\w./@^~{}+-]{1,200}$/;
const SCRAP = /(^|\/)(\.DS_Store|\.eslintcache|[^/]*\.(pyc|tsbuildinfo))$/; // made again by themselves
const KEYS = /(^|\/)\.env(\.(?!(example|sample|template|dist)$)[^/]*)?$/;

// q: { kind, cwd, … } → undefined (can't tell) | null (nothing would be lost) | 'what would be lost'
const LOOK = {
  // tracked changes; to: the commit it goes to (its new files can overwrite files git doesn't know); moves: the branch goes along; rm: git rm
  changes(git, { paths = [], to, moves, rm }) {
    const s = status(git, 'no', false, paths), flags = git.top('ls-files', '-v', '-s'); if (!s || flags == null) return undefined;
    if (/^[a-zS] /m.test(flags) || (rm && /^\S 160000 /m.test(flags))) return undefined; // files git was told not to look at; a project inside this one
    if (paths.length && git('ls-files', '--error-unmatch', '--', ...paths) == null) return undefined; // the shell may read that name in another way
    const files = s.map((x) => x.file), out = [];
    if (to && !/^(HEAD|@)$/.test(to)) {
      if (!REF.test(to) || git.hidden(to.replace(/[~^@].*$/, ''))) return undefined;
      const at = !moves && git.has(`refs/heads/${to}`) ? `refs/heads/${to}` : to; // checkout means the branch, also when a tag has the same name
      if (git('rev-parse', '--verify', '--quiet', `${at}^{commit}`) == null) return undefined;
      const added = git('diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--diff-filter=A', 'HEAD', at, '--'); if (added == null) return undefined;
      for (const f of list(added)) if (!files.includes(f) && isThere(path.join(git.root, f))) files.push(f);
      if (moves) {
        const n = here(git, 'HEAD', [at], git.on); if (n === undefined) return undefined;
        if (n) out.push(`takes ${commits(n)} off this branch that no other branch has`);
      }
    }
    if (files.length) out.unshift(`throws away your changes in ${named(files)}`);
    return out.length ? out.join(', and ') : null;
  },
  branches(git, { names }) {
    let n = 0;
    for (const b of names) { if (!REF.test(b) || !git.has(`refs/heads/${b}`)) return undefined; const k = here(git, `refs/heads/${b}`, [], b); if (k === undefined) return undefined; n += k; }
    // two branches deleted together can be each other's only copy
    return n ? `deletes ${commits(n)} that no other branch has` : names.length > 1 ? undefined : null;
  },
  untracked(git, { deep: d, x, X, paths }) {
    const deep = d || paths.length > 0 || !git.atTop; // git clean goes into a folder it is given, or runs in, without -d
    const s = status(git, deep ? 'all' : 'normal', x || X, paths.length ? paths : ['.']); if (!s) return undefined;
    const files = s.filter(({ xy, file }) => (deep || !file.endsWith('/')) && (xy === '??' ? !X : xy === '!!' && !SCRAP.test(file) && !file.split('/').some((p) => REMADE.test(p)))).map((v) => v.file);
    return files.length ? `deletes ${named(files)} that git has no copy of` : null;
  },
  // a folder inside the project: only work that is gone for good, and not what the agent just made itself
  folder(git, { paths, now = Date.now() }) {
    const s = status(git, 'all', true, paths.map((p) => (p.startsWith('/') ? p : `./${p}`))); if (!s) return undefined;
    const old = (f) => { try { const t = fs.lstatSync(path.join(git.root, f)); return now - (t.birthtimeMs > 0 ? t.birthtimeMs : t.mtimeMs) > OLD; } catch { return false; } };
    const files = s.filter(({ xy, file }) => (xy === '??' ? !SCRAP.test(file) && !file.split('/').some((p) => REMADE.test(p)) && old(file) : xy === '!!' ? KEYS.test(file) && old(file) : xy[1] !== 'D' && xy !== 'D ')).map((v) => v.file);
    return files.length ? `deletes work that git has no copy of, in ${named(files)}` : null;
  },
};
// how many commits only this one leads to; but: the branch that moves or goes
function here(git, ref, also, but) {
  const n = git('rev-list', '--count', ref, '--not', ...also, ...(but ? [`--exclude=${but}`] : []), '--branches', '--tags', '--remotes', '--');
  return n == null ? undefined : +n;
}

// one looker for one tool call: all its questions share the time. close() takes its folders away again
function looker({ home = os.homedir(), stateDir, bin = PLACES.find((p) => fs.existsSync(p)), budget = BUDGET } = {}) {
  let until = 0; const open = new Map(), mine = [];
  const gone = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} };
  const look = (q) => {
    try {
      if (!bin || !stateDir || !q.cwd || !LOOK[q.kind]) return undefined;
      if (!until) { // what a hook that was stopped halfway left behind
        until = Date.now() + budget; for (const f of fs.readdirSync(stateDir)) if (f.startsWith(OURS) && Date.now() - fs.lstatSync(path.join(stateDir, f)).mtimeMs > 3600e3) gone(path.join(stateDir, f));
      }
      if (!open.has(q.cwd)) { open.set(q.cwd, null); open.set(q.cwd, opener(q.cwd, { bin, until, home, stateDir, mine })); }
      const git = open.get(q.cwd); return git ? LOOK[q.kind](git, q) : undefined;
    } catch { return undefined; }
  };
  look.close = () => { for (const d of mine.splice(0)) gone(d); open.clear(); };
  return look;
}

module.exports = { looker };
