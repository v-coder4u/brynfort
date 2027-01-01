// Security, step 2b: commands that lose work or data that is hard to get back: uncommitted changes, git history on a server, the project
// folder, databases, volumes, cloud resources. An honest mistake by an agent, not an attack, so it has its own switch
// (config.guardWork). Pure: it reads the command line as typed and never runs anything. A caller can pass `look`
// (at-risk.js), which knows the project's real git state; without it, or when it can't tell, the words alone decide.
// It keeps the quotes, unlike agent.js: `git commit -m "undo git reset --hard"` is one word here, not a command.
// With `read`, it also looks inside the shell scripts, npm scripts, Makefiles and .sql files the line runs (parts.js: which part).
// Unsure always means ask: a question is only left out when it is certain that nothing is lost, or that a part can't run.
// Not looked into: programs in other languages, aliases, and tools that aren't named below.
const DBC = require('./db-commands.js'); // redis-cli lines, and which database a command is for
const DBM = require('./mydb-commands.js');
const path = require('path');
const SCRIPTS = require('./scripts.js');
const PARTS = require('./parts.js');

const MAX = 128 * 1024, MAX_PARTS = 400, MAX_SCRIPT_PARTS = 70000, MAX_MS = 2000, MAX_DEPTH = 5;
// no regex: /\/+$/ takes minutes on a very long row of slashes
const trim = (x) => { let e = x.length; while (e > 1 && x[e - 1] === '/') e--; return x.slice(0, e); };
const base = (w) => path.posix.basename(w || '');

// ---------- reading a command line ----------
// <<EOF … EOF is taken out first: its text may hold any quote or bracket. The words keep a mark that leads to it.
// is this place in a line inside quotes, as text? In "$( … )" it isn't: commands start again there
function quoted(l, at) {
  let q = ''; for (let i = 0; i < at; i++) { const c = l[i]; if (c === '\\' && q !== "'") i++; else if (q === '"' && (c === '`' || (c === '$' && l[i + 1] === '('))) q = ''; else if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; }
  return !!q;
}
function takeDocs(text) {
  const docs = [], out = [], src = text.split('\n'), last = new Map(src.map((l, i) => [l.trim(), i])); // the last line of each text
  for (let i = 0; i < src.length; i++) {
    const ends = !src[i].includes('<<') ? [] : [...src[i].matchAll(/(?<!<)<<(?!<)-?[ \t]*\\?(['"]?)(\w+)\1/g)].slice(0, 20).filter((m) => !quoted(src[i], m.index));
    let at = i, l = src[i];
    for (const m of ends) {
      if (!(last.get(m[2]) > at)) break; // no end line: not one of these
      let e = at + 1; while (src[e].trim() !== m[2]) e++;
      l = l.replace(m[0], () => ` \u0001${docs.length}\u0001 `); docs.push(src.slice(at + 1, e).join('\n')); at = e;
    }
    out.push(l); for (; i < at; i++) out.push(''); // the lines keep their numbers
  }
  return { text: out.join('\n'), docs };
}
// where the ) of a $( ends; quotes and inner brackets are stepped over
function closing(s, i) {
  const st = ['('];
  for (; i < s.length; i++) {
    const c = s[i], q = st[st.length - 1] === '"';
    if (c === '\\') i++;
    else if (c === '"') { if (q) st.pop(); else st.push('"'); }
    else if (c === '(' && (!q || s[i - 1] === '$')) st.push('(');
    else if (q) continue;
    else if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return s.length; i = e; }
    else if (c === ')') { st.pop(); if (!st.length) return i; }
  }
  return s.length;
}
// → { list: [{ words, fed, pre, post }], inner: [the text of each $(…) and `…`] }; fed: the part before pipes into this one;
// pre and post: what stands before and after it (; && || | & and so on)
function read(s, most = MAX_PARTS) {
  const list = [], inner = [];
  let words = [], w = null, fed = false, lvl = 0, start = 0, pre = ';';
  const word = () => { if (w != null) words.push(w); w = null; };
  const end = (pipe, sep = ';') => { word(); if (words.length) list.push({ words, fed, lvl, at: start, pre, post: sep }); if (words.length || sep !== '\n' || !/[&|]/.test(pre)) pre = sep; words = []; fed = pipe; };
  // a heredoc inside keeps its mark in the word: psql -c "$(cat <<EOF …)"
  const sub = (i) => { const e = closing(s, i + 2), text = s.slice(i + 2, e); inner.push(text); w = (w ?? '') + '$()' + (text.match(/\u0001\d+\u0001/g) || []).join(''); return e; };
  const tick = (i) => { let e = s.indexOf('`', i + 1); if (e < 0) e = s.length; inner.push(s.slice(i + 1, e)); w = (w ?? '') + '$()'; return e; };
  for (let i = 0; i < s.length && list.length < most; i++) {
    const c = s[i]; if (w == null && !words.length) start = i;
    if (c === '\\') { if (s[i + 1] !== '\n') w = (w ?? '') + (s[i + 1] ?? ''); i++; }
    else if (c === "'") { let e = s.indexOf("'", i + 1); if (e < 0) e = s.length; w = (w ?? '') + s.slice(i + 1, e); i = e; }
    else if (c === '"') {
      w ??= '';
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\') { const n = s[++i] ?? ''; w += /[$"\\`\n]/.test(n) ? n : '\\' + n; }
        else if (s[i] === '$' && s[i + 1] === '(') i = sub(i);
        else if (s[i] === '`') i = tick(i);
        else w += s[i];
      }
    } else if (c === '$' && s[i + 1] === "'") { let e = i + 2; while (e < s.length && s[e] !== "'") e += s[e] === '\\' ? 2 : 1; w = (w ?? '') + '$' + s.slice(i + 2, e); i = e; } // $'it\'s'
    else if (c === '$' && s[i + 1] === '(') i = sub(i);
    else if (c === '`') i = tick(i);
    else if (c === '#' && w == null) { const e = s.indexOf('\n', i); if (e < 0) break; i = e - 1; }
    else if (c === ' ' || c === '\t' || c === '\r') word();
    else if (c === '>' && s[i + 1] === '&' || c === '&' && s[i + 1] === '>') { w = (w ?? '') + c + s[++i]; } // 2>&1, &>file
    else if (c === '|') { const two = s[i + 1] === '|'; if (two || s[i + 1] === '&') i++; end(!two, two ? '||' : '|'); }
    else if (c === '&' && s[i + 1] === '&') { i++; end(false, '&&'); }
    else if (c === ';' || c === '&' || c === '\n' || c === '(' || c === ')') { end(false, c); if (c === '(') lvl++; else if (c === ')' && lvl) lvl--; }
    else w = (w ?? '') + c;
  }
  end(false);
  return { list, inner };
}

// ---------- what really runs ----------
const WRAP = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'cross-env', 'cross-env-shell', 'setsid', 'stdbuf', 'xargs', 'timeout', 'gtimeout', 'caffeinate', '{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const SHELL = /^(sh|bash|zsh|dash|ksh|fish)$/;
// past sudo -u root, A=1, timeout 5m, npx --yes, bundle exec, uv run…
function peel(w) {
  let i = 0; w = [...w];
  const bare = () => { if (w[i]) w[i] = w[i].replace(/(?<=.)@[^/]*$/, ''); }; // prisma@latest
  for (let n = 0; n < 40 && i < w.length; n++) {
    const x = w[i], b = base(x), nx = w[i + 1];
    if (/^\w+=/.test(x)) i++;
    else if (WRAP.has(b)) { i++; while (i < w.length && (w[i].startsWith('-') || /^\d+[smhd]?$/.test(w[i]))) i += (b === 'sudo' ? /^(-[a-zA-Z]*[ugpCDRT]|--user|--group)$/ : /^-[unILPskd]$/).test(w[i]) ? 2 : 1; }
    else if (/^(dotenv|dotenv-cli|doppler|aws-vault|op|infisical)$/.test(b) && w.indexOf('--', i) > 0) i = w.indexOf('--', i) + 1;
    else if (b === 'sail') i++;
    else if (/^(npx|bunx|pnpx)$/.test(b)) { i++; while (w[i]?.startsWith('-')) i += /^(-p|--package)$/.test(w[i]) ? 2 : 1; bare(); }
    else if (/^(npm|pnpm|yarn|bun)$/.test(b) && /^(-|workspace$)/.test(nx || '')) { let j = i + 1; while (/^(-|workspace$)/.test(w[j] || '')) j += /^(--filter|-F|-C|--dir|--cwd|--prefix|-w|--workspace|workspace)$/.test(w[j]) && !(b === 'pnpm' && w[j] === '-w') ? 2 : 1; w.splice(i + 1, j - i - 1); }
    else if (/^(npm|pnpm|yarn|bun)$/.test(b) && /^(exec|dlx|x)$/.test(nx || '')) { i += 2; while (w[i]?.startsWith('-')) i++; bare(); }
    else if (/^(pnpm|yarn|bun)$/.test(b) && nx === 'run') w.splice(i + 1, 1);
    else if (/^(pnpm|yarn|bun)$/.test(b) && /^(prisma|supabase|sequelize|typeorm|knex|wrangler|vercel|firebase|cdk|sst|serverless|sls)$/.test(nx || '')) i++;
    else if ((b === 'bundle' && nx === 'exec') || (/^(uv|poetry|pipenv|rye|pdm)$/.test(b) && nx === 'run')) { i += 2; while (w[i]?.startsWith('-')) i += /^(--env-file|--with|--group|--extra|-p|--python|--project|--directory|--package)$/.test(w[i]) ? 2 : 1; }
    else if (/^python[\d.]*$/.test(b) && nx === '-m') i += 2;
    else if (/^(python[\d.]*|php|ruby)$/.test(b) && /(^|\/)(manage\.py|artisan|rails|rake)$/.test(nx || '')) i++;
    else break;
  }
  return w.slice(i);
}

// ---------- the rules ----------
const lose = (reason, tip) => ({ group: 'lose-work', reason, ...(tip ? { tip } : {}) });
// a short flag, alone or among others (-fd), or its long name
const has = (args, short, ...long) => args.some((a) => (short && /^-[a-zA-Z]+$/.test(a) && a.includes(short)) || long.includes(a.split('=')[0]));
const plain = (args) => args.filter((a) => !a.startsWith('-'));
const STASH = 'To keep them, run git stash -u first (-u also saves new files)', CHANGES = 'throws away changes you haven’t committed';

// what would really be lost, if that can be known: nothing (null), or a reason that names it. Otherwise r, from the words alone
const VAGUE = /[$`{}\u0001]/, ODD = /[$`{}\u0001<>()!|;&\\\n^]/; // a value only the shell knows; signs a shell can read in more than one way
function real(r, q, ctx, args = []) {
  if (!r || !ctx.look || !ctx.cwd || !ctx.quiet || args.some((x) => ODD.test(x.replace(/^[\w./@-]+[~^]\d*$/, '')))) return r;
  const got = ctx.look({ cwd: ctx.cwd, ...q });
  return got === undefined ? r : got === null ? null : lose(got, r.tip);
}
const only = (args, re) => args.every((x) => !x.startsWith('-') || re.test(x));
// the look for a git command that throws changes away; null = this form isn't looked into
function changesAt(cmd, a, p, rest) {
  if (cmd === 'reset') return p.length < 2 && !rest && only(a, /^(--hard|-q|--quiet)$/) ? { kind: 'changes', to: p[0], moves: true } : null;
  if (cmd === 'rm') return only(a, /^(-[rfq]+|--force|--quiet)$/) ? { kind: 'changes', rm: true, paths: [...p, ...(rest || [])] } : null;
  if (cmd === 'restore') return only(a, /^(-[SWq]+|--staged|--worktree|--quiet)$/) ? { kind: 'changes', paths: [...p, ...(rest || [])] } : null;
  if (!only(a, /^(-[fq]+|--force|--quiet|--discard-changes)$/)) return null;
  if (rest?.length) return p.every((x) => x === 'HEAD') ? { kind: 'changes', paths: rest } : null;
  if (has(a, 'f', '--force', '--discard-changes')) return p.length < 2 ? { kind: 'changes', to: p[0] } : null;
  return p.length === 1 || p[0] === 'HEAD' ? { kind: 'changes', paths: p.filter((x) => x !== 'HEAD') } : null;
}
function git(w, ctx) {
  if (/^(-C|-c$|--git-dir|--work-tree)/.test(w[1] || '')) ctx = { ...ctx, stashed: false }; // the stash was in another folder
  const r = gitRule(w, ctx); if (!r || !ctx.look) return r;
  let i = 1, cwd = ctx.cwd; for (; w[i]?.startsWith('-'); i++) { if (w[i] === '-C' && cwd && w[i + 1] && !ODD.test(w[i + 1]) && !w[i + 1].split('/').includes('..')) cwd = path.posix.resolve(cwd, w[++i]); else if (!/^(--no-pager|-P)$/.test(w[i])) return r; }
  const cmd = w[i], all = w.slice(i + 1), cut = all.indexOf('--'), a = cut < 0 ? all : all.slice(0, cut), rest = cut < 0 ? null : all.slice(cut + 1), p = plain(a); let q = null;
  if (/^(reset|checkout|switch|restore|rm)$/.test(cmd)) q = changesAt(cmd, a, p, rest);
  else if (cmd === 'clean' && only(a, /^(-[fdxXq]+|--force|--quiet)$/) && a.join('').replace(/--force/g, 'f').replace(/--quiet/g, '').split('f').length === 2) q = { kind: 'untracked', deep: has(a, 'd'), x: has(a, 'x'), X: has(a, 'X'), paths: [...p, ...(rest || [])] };
  else if (cmd === 'branch' && !rest && p.length && only(a, /^(-[Dq]+|--quiet)$/)) q = { kind: 'branches', names: p };
  return q ? real(r, { ...q, cwd }, { ...ctx, cwd }, all) : r;
}
function gitRule(w, ctx) {
  let i = 1;
  while (w[i]?.startsWith('-')) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(w[i]) ? 2 : 1;
  const cmd = w[i], all = w.slice(i + 1), cut = all.indexOf('--'), a = cut < 0 ? all : all.slice(0, cut), p = plain(a), dry = has(a, 'n', '--dry-run');
  switch (cmd) {
    case 'reset': {
      if (!has(a, '', '--hard')) return null;
      const moves = p.some((x) => !/^(HEAD|@)$/.test(x)); // to another commit: the branch can lose commits too, and a stash doesn't keep those
      if (ctx.stashed) return moves ? lose('can take commits off this branch that aren’t pushed', 'git branch backup keeps them') : null;
      return moves ? lose(`${CHANGES}, and can take unpushed commits off this branch`, 'To keep them, run git stash -u and git branch backup first') : lose(CHANGES, STASH);
    }
    case 'checkout':
      if (has(a, 'p', '--patch') || ctx.stashed || (has(a, '', '--ours', '--theirs') && !p.includes('.') && !all.slice(cut + 1).includes('.'))) return null; // --ours, --theirs with a file: settling a merge
      return has(a, 'f', '--force') || (cut >= 0 && all.length > cut + 1) || (!has(a, 'b', '--orphan') && !has(a, 'B') && !has(a, 't', '--track') && p.length > 1) || p.some((x) => x === '.' || x.startsWith('./') || x.endsWith('/') || (!has(a, 'b', '--orphan') && !has(a, 'B') && /\.(m?[jt]sx?|cjs|json|lock|ya?ml|toml|md|py|rb|go|rs|java|kt|swift|php|c|h|cc|cpp|cs|css|scss|html|vue|svelte|sql|sh|txt|xml|env|prisma|mod|sum)$/i.test(x))) ? lose(CHANGES, STASH) : null;
    case 'switch': return has(a, 'f', '--force', '--discard-changes') && !ctx.stashed ? lose(CHANGES, STASH) : null;
    case 'restore': return ctx.stashed || has(a, 'p', '--patch', '--ours', '--theirs') || (has(a, 'S', '--staged') && !has(a, 'W', '--worktree')) || !(p.length || cut >= 0) ? null : lose(CHANGES, STASH);
    case 'rm': return has(a, 'f', '--force') && !has(a, '', '--cached') && !dry ? lose('deletes files even if they have changes you haven’t committed', STASH) : null;
    case 'clean': return has(a, 'f', '--force') && !dry && !has(a, 'i', '--interactive') ? lose('deletes files git doesn’t track, which git can’t bring back', 'git clean -n lists them without deleting') : null;
    case 'stash': return p[0] === 'clear' || p[0] === 'drop' ? lose(`deletes ${p[0] === 'clear' ? 'all your stashed changes' : 'stashed changes'}`) : null;
    case 'branch': return has(a, 'D') || (has(a, 'd', '--delete') && has(a, 'f', '--force')) ? lose('deletes a branch even if its commits were never merged') : null;
    case 'worktree': return p[0] === 'remove' && has(a, 'f', '--force') ? lose('deletes a worktree with its uncommitted changes') : null;
    case 'update-ref': return has(a, 'd', '--delete') && !dry ? lose('deletes a branch or tag even if its commits were never merged') : null;
    case 'reflog': return (p[0] === 'expire' || p[0] === 'delete') && !dry ? lose('deletes entries from the log git uses to bring back lost commits') : null;
    case 'gc': return a.some((x) => /^--prune=(now|all)$/.test(x)) ? lose('deletes commits that could still be brought back') : null;
    case 'filter-branch': case 'filter-repo': return has(a, '', '--analyze') || dry ? null : lose('rewrites the history of the whole repository', 'Do this in a fresh clone, not in your only copy');
    case 'push':
      if (dry) return null;
      if (has(a, 'f', '--force') || p.some((x) => x.startsWith('+'))) return lose('overwrites a branch or tag on the server, so commits there can be lost', 'Safer: git push --force-with-lease --force-if-includes. It stops if the server has commits you don’t have yet');
      if (has(a, '', '--mirror')) return lose('can overwrite and delete branches on the server');
      if (has(a, '', '--prune')) return lose('can delete branches on the server');
      return has(a, 'd', '--delete') || p.slice(1).some((x) => /^:./.test(x)) ? lose('deletes a branch or tag on the server') : null;
    default: return null;
  }
}

// folders that are made again by a build, or are only temporary
const REMADE = /^(node_modules|dist|build|out|target|coverage|tmp|temp|\.?cache|caches|deriveddata|\.next|\.nuxt|\.turbo|\.parcel-cache|\.svelte-kit|\.vite|\.output|\.gradle|\.pytest_cache|\.mypy_cache|\.ruff_cache|__pycache__|\.venv|venv|\.tox|pods|\.npm|\.pnpm-store|test-results|playwright-report|\.expo|\.terraform|\.nx|\.angular)$/i;
const TEMP = /^(\/private)?\/(tmp|var\/folders|var\/tmp)(\/|$)/;
const CACHES = /^(\.cargo\/(registry|git)|go\/pkg|\.m2\/repository|\.nuget\/packages|\.bun\/install)(\/|$)/;
const remade = (p, start) => TEMP.test(p) || (start && (p + '/').startsWith(start + '/') ? p.slice(start.length) : p).split('/').some((x) => REMADE.test(x));
const GIT_GONE = 'deletes a folder’s git history';
// what deleting this path, from this folder, would lose; null = nothing special
function folder(x, { cwd, home, start, made, from }) {
  if (x.includes('$')) return null; // a value only the shell knows
  const all = /^(\.\/)?(\*\/?|\.\*|\{,\.\}\*|\{\*,[^/]*\}|\{\.\*,\*\})$/.test(x), full = x.startsWith('/') ? path.posix.normalize(x) : cwd ? path.posix.join(cwd, x) : null;
  if (all || /^\.\/?$/.test(x)) return (cwd && remade(cwd, start)) || (start && !cwd) ? null : 'can delete everything in the folder it runs in';
  if (base(trim(x.replace(/\/\*$/, ''))) === '.git') return made && full && from && path.posix.dirname(trim(full.replace(/\/\*$/, ''))) !== from ? null : // a template cloned by the same line
     (full && TEMP.test(full)) || (start && !full) ? null : GIT_GONE;
  if (!full || !start) return null;
  const f = full.replace(/\/(\*)?$/, '') || '/';
  if (remade(f, start) || (f.startsWith(home + '/') && CACHES.test(f.slice(home.length + 1)))) return null;
  if (f === start || start.startsWith(f + '/')) return 'deletes the whole project folder';
  return !f.startsWith(start + '/') && !/[*?[]/.test(f) ? 'deletes a folder outside the project it works in' : null;
}
function files(w, ctx) {
  const prog = base(w[0]), args = w.slice(1), tip = 'Push your commits, or copy the folder somewhere else first', only = args.filter((x, i) => !/^(!|-not)$/.test(args[i - 1] || ''));
  if (prog === 'rm') {
    if (!args.some((a) => a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a))) return null;
    for (const x of plain(args)) { const r = folder(x, ctx); if (r) return lose(r, tip); }
    // a folder inside the project: only when it holds work that would be gone for good
    const mine = ctx.start && ctx.cwd ? plain(args).filter((x) => { const f = trim(path.posix.resolve(ctx.cwd, x)); return !VAGUE.test(x) && f.startsWith(ctx.start + '/') && !f.slice(ctx.start.length).split('/').some((s) => REMADE.test(s)); }) : [];
    if (mine.length) { const got = ctx.look && ctx.quiet ? ctx.look({ kind: 'folder', cwd: ctx.cwd, paths: mine }) : null; if (got) return lose(got, 'Commit them first, or move the folder instead'); }
  } else if (args.some((a, i) => a === '-delete' || (/^-exec(dir)?$/.test(a) && base(args[i + 1]) === 'rm')) && !args.some((a, i) => /^-x?type$/.test(a) && args[i + 1] === 'l') && !only.some((a) => /^-(i?name|i?path|i?regex|i?wholename|newer.*|[acm](time|min)|size|empty|user|perm)$/.test(a))) {
    const at = []; for (const a of args) { if (/^-[HLP]$/.test(a)) continue; if (/^[-(!]/.test(a)) break; at.push(a); }
    for (const x of at.length ? at : ['.']) { const r = folder(x, ctx); if (r) return lose(r, tip); }
  }
  return null;
}

const SQL = /^(psql|pgcli|mysqlsh|mysql|mycli|mariadb|sqlite3|litecli|duckdb|sqlcmd|usql|cockroach|clickhouse(-client)?|turso)$/;
const BACKUP = 'Make a backup first, and check which database it is connected to';
// SQL statements, without comments and text in quotes; each is judged by how it starts
const NAMED = /\$([A-Za-z_]\w*|)\$([\s\S]*?)(\$\1\$|$)/g; // $$…$$ or $body$…$body$: a text
function flat(q) { let d = 0, out = '', from = 0; for (let i = 0; i < q.length; i++) { if (q[i] === '(') { if (!d++) out += `${q.slice(from, i)} () `; } else if (q[i] === ')' && d && !--d) from = i + 1; } return d ? out : out + q.slice(from); } // a WHERE inside ( … ) belongs to something else. One pass
const ALWAYS = /\bwhere\s+(\(\s*)*(true|(\d+)\s*=\s*\4|''\s*=\s*'')(\s*\))*\s*(returning\b[\s\S]*)?$/i; // where true: every row
function sql(text) {
  const nl = (x) => x.replace(/[^\n]+/g, ' '), made = new Set(); let at = 0;
  const open = text.replace(/^[ \t]*[\\.].*$/gm, '').replace(/\/\*[\s\S]*?(\*\/|$)/g, nl).replace(/--(?=\s|$).*$/gm, '');
  // DO $$ … $$ runs its text at once; a function's text only waits to be called
  for (const m of open.matchAll(/(?:^|;)\s*(?:-c\s*)?do\s+(?:language\s+\w+\s+)?\$([A-Za-z_]\w*|)\$([\s\S]*?)(\$\1\$|$)/gi)) { const r = sql(m[2].replace(/\b(begin|then|loop|else)\b/gi, ';').replace(/\bend\b/gi, ';')); if (r) return { ...r, n: open.slice(0, m.index).split('\n').length + r.n - 1 }; }
  let s = open.replace(NAMED, nl).replace(/'[^']*('|$)/g, (x) => `''${nl(x)}`);
  // tried, then undone: only what is between that BEGIN and its ROLLBACK
  if (/(^|;)\s*rollback\s*;?\s*$/i.test(s.slice(-200))) { const b = [...s.matchAll(/(?:^|;)\s*(?:-c\s*)?(begin|start\s+transaction)\b/gi)].at(-1); if (b && !/(^|;)\s*(commit|end)\b/i.test(s.slice(b.index + b[0].length))) s = s.slice(0, b.index); }
  for (const one of s.split(';')) {
    const from = at + one.length - one.trimStart().length; at += one.length + 1;
    const r = statement(one.trim().replace(/^(-c|-e|-Q|-q|--command=|--execute=)\s*/, ''), made); if (r) return { ...r, n: s.slice(0, from).split('\n').length };
  }
  return null;
}
function statement(q, made, depth = 0) {
  if (depth > 5) return null;
  const again = (x) => statement(x.trim(), made, depth + 1);
  const own = q.match(/^create\s+(temp(?:orary)?\s+)?(?:unlogged\s+)?(?:table|schema|database)\s+(if\s+not\s+exists\s+)?([\w."`[\]]+)/i); if (own) { if (own[1] || !own[2]) made.add(own[3].toLowerCase()); return null; } // IF NOT EXISTS: it may be an old one, with data
  const ex = q.match(/^explain\s+(?:\([^)]*\banalyze\b(?!\s+(?:false|off|0))[^)]*\)|(?:verbose\s+)?analyze(?:\s+verbose)?)\s+/i); if (ex) return again(q.slice(ex[0].length)); // ANALYZE really runs it
  if (/^with\s/i.test(q)) {
    let d = 0, from = 0; const parts = []; for (let i = 0; i < q.length; i++) { if (q[i] === '(') { if (!d++) from = i + 1; } else if (q[i] === ')' && d && !--d) parts.push(q.slice(from, i)); }
    for (const x of parts) if (/^\s*(delete|update|with)\s/i.test(x)) { const r = again(x); if (r) return r; }
    const main = flat(q).match(/\(\)\s+((?:delete|update)\s[\s\S]*)$/i); return main ? again(main[1]) : null;
  }
  const m = q.match(/^drop\s+(database|schema|table|keyspace)\b(?:\s+if\s+exists)?\s*([\w."`[\]]*)/i); if (m && made.has(m[2].toLowerCase())) return null; // made a few lines up
  if (m) return lose({ table: 'deletes a database table and its data', schema: 'deletes a database schema' }[m[1].toLowerCase()] || 'deletes a whole database', BACKUP);
  const top = flat(q), some = (re) => re.test(top) && !ALWAYS.test(q);
  if (/^drop\s+owned\s+by\b/i.test(q)) return lose('deletes every table one database user owns', BACKUP);
  if (/^drop\s+(extension|type|domain)\b[\s\S]*\scascade\s*$/i.test(q)) return lose('deletes every database column that uses it', BACKUP);
  if (/^truncate\s+[\w"`[]/i.test(q)) return lose('deletes every row of a database table', BACKUP);
  if (/^delete\s+(?!from\b)\S[\w.`*,\s]*?\sfrom\s/i.test(q) && !some(/\b(where|using|limit|join)\b/i)) return lose('deletes every row of a database table', BACKUP); // MySQL: DELETE t FROM t
  if (/^delete\s+from\s/i.test(q) && !some(/\b(where|using|limit)\b/i)) return lose('deletes every row of a database table', BACKUP);
  if (/^update\s+(only\s+)?\S+(\s+(as\s+)?(?!set\b)\w+)?\s+set\s/i.test(q) && !some(/\b(where|limit)\b/i)) return lose('changes every row of a database table', BACKUP);
  if (/^alter\s+table\s/i.test(q) && /\sdrop\s+(?!(constraint|index|key|primary|foreign|check|default|not|expression|identity|partition)\b)/i.test(q)) return lose('deletes a column of a database table', BACKUP);
  if (/^alter\s+system\s+(re)?set\b/i.test(q)) return DBC.access('changes the settings of a whole database server');
  if (/^(create|alter)\s+(role|user)\s[\s\S]*\ssuperuser\b/i.test(q)) return DBC.access('makes a database user an administrator');
  if (/^grant\s+(?!usage\b|connect\b|select\b|execute\b)[\s\S]*\sto\s+public\b/i.test(q)) return DBC.access('gives every database user more rights');
  if (/^alter\s+table\s[\s\S]*\sdisable\s+row\s+level\s+security\b/i.test(q)) return DBC.access('turns off the rules for who may see which rows');
  if (/^copy\s[\s\S]*\s(to|from)\s+program\b/i.test(top)) return DBC.access('starts a program on the database server');
  return null;
}
// tools that empty or drop a database in one command: [program, the rest of the line]
const DB_TOOLS = [
  [/^dropdb$/, /./], [/^mysqladmin$/, /(^| )drop( |$)/], [/^pg_restore$/, /^(?=.*(^| )(--clean|-(?!F)[a-zA-Z]*c[a-zA-Z]*)( |$))(?=.*(^| )(-d|--dbname))/],
  [/^(mvnw?|mvnd|gradlew?)$/, /(^| )(flyway:clean|liquibase:drop-?all|(:[\w-]+)*:?(flywayClean|(liquibase)?dropAll))( |$)/i],
  [/^prisma$/, /^migrate reset\b|^db push\b.* --force-reset\b/], [/^(rails|rake)$/, /(^| )db:(drop|reset|purge|truncate_all|migrate:reset)\b/],
  [/^artisan$/, /^(migrate:(fresh|reset|refresh)|db:wipe)\b/], [/^(manage\.py|django-admin)$/, /^(flush|reset_db)\b|^migrate \S+ zero\b/], [/^supabase$/, /^db reset\b/],
  [/^sequelize(-cli)?$/, /^db:(drop|migrate:undo:all)\b/], [/^typeorm\S*$/, /^schema:drop\b/], [/^knex$/, /^migrate:rollback\b.* --all\b/], [/^alembic$/, /(^| )downgrade base\b/],
  [/^flyway$/, /(^| )clean( |$)/], [/^liquibase$/, /(^| )drop-?all\b/i], [/^dotnet$/, /^ef database drop\b/], [/^mix$/, /^ecto\.(drop|reset)\b/],
];
const LOCAL = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)([:/]|$)/;

// flags that take the next word as their value, before the subcommand; -f/-p mean a file and a project in Compose
const DOCKER_VALUE = /^(-c|-H|-l|-n|-a|--(config|context|host|log-level|tls(ca)?cert|tlskey|connection|identity|url|root|runroot|storage-driver|storage-opt|cgroup-manager|namespace|address|data-root|snapshotter|tmpdir))$/, COMPOSE_VALUE = /^(-f|-p|--(file|project-name|profile|env-file|project-directory|parallel|ansi|progress))$/;
const flagged = (a, value) => { let i = 0; while (i < a.length && a[i].startsWith('-')) i += value.test(a[i]) ? 2 : 1; return i; };
// -v, --volumes, -fv; not --volumes=false
const volumes = (a, short = 'v', long = '--volumes') => a.some((x) => (/^-[a-zA-Z]+$/.test(x) && x.includes(short)) || (x.split('=')[0] === long && !/=(false|0|f)$/i.test(x)));
const NAMED_TEST = /(^|[^a-z])(test|tests|testing|e2e|ci)([^a-z]|$)/i, UNNAMED = 'deletes the containers with their volumes that have no name; a database may keep its data there';
function docker(prog, all) {
  const lead = prog.endsWith('compose') ? [] : all.slice(0, flagged(all, DOCKER_VALUE)), far = lead.some((x) => /^(-H|-c|--host|--context)/.test(x)), box = (r, what, names, project) => (far ? r : { ...r, box: { what, names, project } }); // what it would take, for the question
  let a = all.slice(lead.length), compose = prog.endsWith('compose'); if (!compose && a[0] === 'compose') { compose = true; a = a.slice(1); }
  if (compose) {
    const k = flagged(a, COMPOSE_VALUE), sub = a[k], rest = a.slice(k + 1), project = a.slice(0, k).map((x, i, l) => (/^(-p|--project-name)$/.test(l[i - 1] || '') ? x : (x.match(/^--project-name=(.+)/) || [])[1])).find(Boolean) || '', named = a.slice(0, k).some((x, i, l) => (/^(-f|--file|-p|--project-name)$/.test(l[i - 1] || '') && NAMED_TEST.test(x.split('/').pop())) || (/^--(file|project-name)=/.test(x) && NAMED_TEST.test(x.split('/').pop())));
    if (named) return null; // docker-compose.test.yml, -p shop-test
    if (sub === 'down' && volumes(rest)) return box(lose('deletes the project’s Docker volumes, with the data in them, such as databases', 'Without -v, the containers are removed but named volumes stay'), 'project', [], project);
    return (sub === 'rm' && volumes(rest)) || (sub === 'up' && volumes(rest, 'V', '--renew-anon-volumes')) ? lose(UNNAMED, 'Without that flag, the volumes stay') : null;
  }
  const [one, two] = a, rest = a.slice(1);
  if (one === 'volume' && /^(rm|remove|prune)$/.test(two || '')) return box(lose('deletes Docker volumes, with the data in them'), 'volumes', two === 'prune' ? [] : plain(a.slice(2)));
  if (one === 'system' && two === 'prune' && volumes(rest, '\0')) return lose('deletes unused Docker volumes that have no name, with the data in them');
  if (prog === 'podman' && ((one === 'system' && two === 'reset') || (one === 'machine' && /^(rm|reset)$/.test(two || '')))) return lose('deletes every container, image and volume of Podman, with the data in them');
  const rm = one === 'rm' || one === 'remove' ? rest : one === 'container' && /^(rm|remove)$/.test(two || '') ? a.slice(2) : null;
  return rm && volumes(rm) ? box(lose(UNNAMED, 'Without -v, the volumes stay'), 'containers', plain(rm)) : null;
}
// the virtual machine that Docker runs in on a Mac: everything in it goes at once
function machine(prog, a) {
  const all = lose('deletes a whole virtual machine, with every container, image and volume in it');
  if (prog === 'colima') { const p = a.filter((x, i) => !x.startsWith('-') && !/^(-p|--profile)$/.test(a[i - 1] || '')); return p[0] === 'delete' ? all : null; }
  const p = plain(a); if (prog === 'limactl') return /^(delete|remove|rm|factory-reset)$/.test(p[0] || '') || (p[0] === 'disk' && /^(delete|remove|rm)$/.test(p[1] || '')) ? all : null;
  return /^(reset|delete|rm)$/.test(p[0] || '') ? all : null;
}
function services(w, env) {
  const prog = base(w[0]), a = w.slice(1), p = plain(a), line = a.join(' '), op = p.find((x) => /^(delete|destroy|purge|remove|rm)$/.test(x));
  if (has(a, '', '--dry-run', '--dryrun') && !/^--dry-run=none$/.test(a.find((x) => x.startsWith('--dry-run')) || '')) return null;
  const cloud = lose('deletes something in your cloud account', 'Check the account and the name first'), gone = 'deletes the servers this project set up, and often their data';
  const infra = lose(gone, 'Read what it lists before you say yes');
  // a test database or a cloud on this computer
  const test = env.some((x) => /^(RAILS|RACK|MIX|NODE|APP)_ENV=test(ing)?$/.test(x));
  switch (prog) {
    case 'docker': case 'podman': case 'nerdctl': case 'docker-compose': case 'podman-compose': return docker(prog, a);
    case 'colima': case 'limactl': case 'orb': case 'orbctl': return machine(prog, a);
    case 'terraform': case 'tofu': case 'terragrunt': return p.includes('destroy') || (p.includes('apply') && has(a, '', '-destroy', '--destroy')) ? lose(gone, `${prog} plan -destroy shows what it would delete`) : null;
    case 'pulumi':
      if (p[0] === 'stack' && p[1] === 'rm') return lose('deletes Pulumi’s record and settings for a stack; servers that still exist keep running');
      return (p[0] === 'destroy' || p[0] === 'down') && !has(a, '', '--preview-only') ? lose(gone, 'pulumi destroy --preview-only shows what it would delete') : null;
    case 'cdk': case 'cdktf': return p[0] === 'destroy' ? infra : null;
    case 'sst': case 'serverless': case 'sls': return p[0] === 'remove' ? infra : null;
    case 'kubectl': case 'oc': {
      const d = a.indexOf('delete'); if (d < 0) return null;
      const big = /^(ns|namespaces?|pvc|pv|persistentvolume(claim)?s?|crds?|customresourcedefinitions?)([/,]|$)/.test(plain(a.slice(d + 1).filter((x, i, r) => !/^(-n|--namespace|--context|-l|--selector|--grace-period|--timeout)$/.test(r[i - 1] || '')))[0] || ''), which = 'Check which cluster it is: kubectl config current-context';
      return big ? lose('deletes part of a Kubernetes cluster, and maybe its data', which) : has(a, '', '--all') ? lose('deletes everything of one kind in a Kubernetes namespace', which) : null;
    }
    case 'aws': {
      if (env.some((x) => /^AWS_ENDPOINT_URL/.test(x) && LOCAL.test(x.split('=')[1]))) return null;
      const e = a.findIndex((x) => x.startsWith('--endpoint-url')); if (e >= 0 && LOCAL.test(a[e].split('=')[1] || a[e + 1] || '')) return null; // LocalStack
      if (p.includes('s3')) {
        const dry = 'Add --dryrun to see what it would delete';
        if (p.includes('rb')) return has(a, '', '--force') ? lose('deletes a storage bucket and the files in it') : null; // without --force only an empty one
        if (p.includes('rm') && has(a, '', '--recursive')) return lose('deletes files in your cloud storage', dry);
        if (p.includes('sync') && has(a, '', '--delete')) return lose('deletes files in the destination that aren’t in the source', dry);
      }
      return a.some((x, i) => /^(delete|terminate|purge)-[a-z]/.test(x) && !a[i - 1]?.startsWith('-')) ? cloud : null;
    }
    case 'gsutil': return (p.includes('rm') && has(a, 'r', '--recursive')) ? lose('deletes files in your cloud storage') : null;
    case 'gcloud': return p[0] === 'storage' && op === 'rm' ? (has(a, 'r', '--recursive') || line.includes('**') ? lose('deletes files in your cloud storage') : null) : op === 'delete' ? cloud : null;
    case 'az': return op === 'delete' || op === 'purge' ? cloud : null;
    case 'doctl': case 'fly': case 'flyctl': case 'wrangler': return op && op !== 'remove' && op !== 'rm' ? cloud : null;
    case 'vercel': return /^(remove|rm)$/.test(p[0] === 'project' ? p[1] : p[0]) ? cloud : null;
    case 'heroku': return /^(apps:destroy|destroy|addons:destroy|pg:reset)$/.test(p[0] || '') ? cloud : null;
    case 'netlify': return p[0] === 'sites:delete' ? cloud : null;
    case 'gh':
      if ((p[0] === 'repo' || p[0] === 'release') && p[1] === 'delete') return lose(`deletes a ${p[0] === 'repo' ? 'repository' : 'release'} on GitHub`);
      return p[0] === 'api' && /(^| )(-X ?|--method[ =])DELETE\b/i.test(line) ? lose('deletes something on GitHub') : null;
    case 'npm': return p[0] === 'unpublish' ? lose('removes a version or the whole package from npm; that version number can’t be used again') : null;
    case 'firebase': return /^(firestore:delete|database:remove)$/.test(p[0] || '') ? lose('deletes data from your Firebase database') : null;
    case 'prisma': if (/^db push\b.* --accept-data-loss\b/.test(line)) return lose('can delete columns or tables that have data in them', BACKUP); // falls through
    default: return !test && DB_TOOLS.some(([prg, rest]) => prg.test(prog) && rest.test(line)) ? lose('empties or deletes a database', BACKUP) : null;
  }
}

// a part that changes no files and nothing the next part goes by: what was true before the line is still true after it
const CALM = /^(cd|pwd|echo|true|:|ls|exit)$/, CALM_GIT = /^(status|log|diff|show|rev-parse)$/, SHELL_VARS = /^(GIT_\w*|CDPATH|HOME|PWD|OLDPWD|PATH|IFS|ENV|BASH_\w*|ZDOTDIR|SHELLOPTS)\+?=/;
function calm(words) {
  if (words.some((x) => x.includes('$()') || (x.includes('>') && !/^(\d*>&\d|(\d*|&)>>?\/dev\/null)$/.test(x)))) return false;
  if (/^\w+=/.test(words[0])) return words.length === 1 && !SHELL_VARS.test(words[0]);
  const w = words; if (w[0] === 'set') return w.slice(1).every((x) => /^(-[euxo]+|pipefail)$/.test(x));
  return CALM.test(w[0]) || (w[0] === 'git' && CALM_GIT.test(w[1] === '-C' ? w[3] : w[1]) && !w.some((x) => /^--(output|ext-diff)/.test(x)));
}
const HELP = (all) => { const e = all.indexOf('--'), w = e < 0 ? all : all.slice(0, e); return w.includes('--help') || w.at(-1) === '-h' || (w.length === 2 && w[1] === '--version'); }; // not after --, where it is a file's name
// one part of the line: the words it runs, and the text piped or written into it
function judge(words, stdin, docs, ctx, depth) {
  const text = [stdin], w = peel(words.filter((x, i) => !/^(\d*|&)>>?\|?(&\d|&-|[^\s=]*)$/.test(x) && !/^(\d*|&)>>?$/.test(words[i - 1] || '')).filter((x) => { const m = /^\u0001(\d+)\u0001$/.exec(x); if (m) text.push(docs[m[1]] || ''); return !m; }));
  const env = [...ctx.env, ...words.filter((x) => /^\w+=/.test(x))];
  for (let i = 0; i < w.length; i++) if (w[i].includes('\u0001')) w[i] = w[i].replace(/\u0001(\d+)\u0001/g, (_, n) => { text.push(docs[n] || ''); return ''; });
  const here = w.findIndex((x) => x.startsWith('<<<')); if (here > 0) { text.push(w[here].slice(3) || w[here + 1] || ''); w.splice(here, w[here].length > 3 ? 1 : 2); } // psql <<< "…"
  if (!w.length) return null;
  const prog = base(w[0]), input = text.filter(Boolean).join('\n'), again = (s) => (depth < MAX_DEPTH && s ? line(s, ctx, depth + 1) : null);
  const inScript = opened(words, w, ctx, depth) || called(w, ctx, depth); if (inScript) return inScript; // before --help: a script can do anything with that word
  if (ctx.script && /^(run-s|run-p|npm-run-all2?|concurrently)$/.test(prog)) for (const x of w.slice(1)) { const r = again(prog === 'concurrently' && !x.startsWith('npm:') ? x : x.startsWith('-') ? '' : `npm run ${x.replace(/^npm:/, '')}`); if (r) return r; }
  if (prog === 'rm' && !ctx.away && (has(w.slice(1), 'r', '--recursive') || has(w.slice(1), 'R'))) { // Maven's and Gradle's own folders at home: more than downloads
    const at = plain(w.slice(1)).filter((x) => x.length < 300).map((x) => x.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, ctx.home || '~').replace(/\/+$/, '')), hit = (re) => at.some((x) => ctx.home && x.startsWith(ctx.home + '/') && re.test(x.slice(ctx.home.length + 1)));
    if (hit(/^\.gradle$/)) return lose('deletes Gradle’s folder in your home, with its settings and logins', 'Without its downloads only: rm -rf ~/.gradle/caches');
    if (hit(/^\.m2(\/repository)?$/)) return lose('deletes Maven’s local repository, with anything you installed there yourself', 'The rest is downloaded again; what mvn install put there is not');
  }
  if (/^(pkill|killall)$/.test(prog) && !ctx.away && !w.some((x) => /^-(0|l)$/.test(x)) && plain(w.slice(1)).some((x) => /^(\S*\/)?java$/.test(x))) return lose('ends every Java program on this computer, also an IDE or a build that is working', 'End only the one you mean, by its number');
  if (SHELL.test(prog)) {
    const c = 1 + SCRIPTS.shellOwn(w.slice(1)).findIndex((x) => /^-[a-zA-Z]*c$/.test(x)); if (c > 0) return again(w[c + 1] === '$()' ? input : w[c + 1]);
    return plain(w.slice(1)).length ? null : again(input); // bash <<EOF
  }
  if (prog === 'su') { const c = w.indexOf('-c'); return c > 0 && depth < MAX_DEPTH && w[c + 1] ? line(w[c + 1], { ...ctx, quiet: false }, depth + 1) : null; }
  if (prog === 'heroku' && w[1] === 'run') return depth < MAX_DEPTH ? judge(w.slice(2), input, docs, { ...ctx, cwd: null, start: null }, depth + 1) : null;
  if (prog === 'trap') return again(w.slice(1).find((x) => !x.startsWith('-')));
  if (prog === 'eval') return again(w.slice(1).join(' '));
  if (/^(brynfort|devmon)(\.js)?$/.test(prog) && w[1] === 'guard') {
    const k = w.indexOf('--'), rest = k > 0 ? w.slice(k + 1) : w.slice(2).filter((x) => !x.startsWith('--')); if (w.slice(2, k > 0 ? k : undefined).includes('--check')) return null;
    return rest.length === 1 ? again(rest[0]) : depth < MAX_DEPTH ? judge(rest, '', docs, ctx, depth + 1) : null;
  }
  if (prog === 'ssh') { // what it runs on the other computer
    let i = 1; while (w[i]?.startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(w[i]) ? 2 : 1;
    i++; while (/^-[tTqnvA]+$/.test(w[i] || '')) i++;
    const rest = w.slice(i).join(' '); return depth < MAX_DEPTH ? line(/^(\S*\/)?(ba|z|da|k)?sh(\s+-\w+)*$/.test(rest) && input ? input : rest || input, { ...ctx, cwd: null, start: null, away: true, feed: ctx.feed || ctx.cwd }, depth + 1) : null;
  }
  if (/^(docker|podman|nerdctl|docker-compose|podman-compose|kubectl|oc)$/.test(prog)) { // docker exec db psql -c …
    const e = w.findIndex((x) => x === 'exec' || x === 'run'), k = e < 0 ? -1 : w.findIndex((x, i) => i > e && (SQL.test(base(x)) || SHELL.test(base(x)) || /^(dropdb|pg_restore|mongosh?|mysqladmin|mongorestore|mongoimport|mariadb-admin|mysqlimport|mariadb-import|(redis|valkey|keydb)-cli|rails|rake|artisan|manage\.py|npx|npm|pnpm|yarn|bunx|bundle|alembic|prisma|php|python[\d.]*|poetry|uv|mix|dotnet)$/.test(base(x))));
    if (k > 0) return depth < MAX_DEPTH ? judge(w.slice(k), input, docs, { ...ctx, cwd: null, start: null, away: true, feed: ctx.feed || ctx.cwd }, depth + 1) : null;
  }
  if (HELP(w)) return null;
  if (prog === 'git') { const k = w[1] === 'submodule' ? w.indexOf('foreach') : -1; return k > 0 ? (depth < MAX_DEPTH ? line(w.slice(k + 1).filter((x, i) => i || x !== '--recursive').join(' '), { ...ctx, quiet: false, stashed: false }, depth + 1) : null) : git(w, ctx); }
  if (prog === 'find' && depth < MAX_DEPTH) for (let i = 1; i < w.length; i++) if (/^-(exec|ok)(dir)?$/.test(w[i]) && base(w[i + 1]) !== 'rm') { // what it starts, for files only find knows
    let e = i + 1; while (e < w.length && w[e] !== ';' && w[e] !== '+') e++; const r = judge(w.slice(i + 1, e), '', docs, { ...ctx, quiet: false }, depth + 1); if (r) return r;
  }
  if (prog === 'rm' || prog === 'find') return files(w, ctx);
  if (prog === 'sqlite3' && plain(w.slice(1)).some((x) => x === ':memory:' || TEMP.test(x))) return null;
  if (prog === 'wrangler' && w.includes('--local')) return null;
  if (prog === 'psql' || prog === 'pgcli') {
    let r = null; for (const x of [...w.slice(1), input]) if ((r = x && sql(x.replace(/^--(command|execute|eval)=/, '')))) break;
    r ||= sqlFiles(w, ctx); const t = r && DBC.target(w, env, ctx.away); return r && r.group === 'lose-work' && DBC.forTests(t) ? null : r && { ...r, db: t };
  }
  const dbTool = DBM.tool(prog, w); if (dbTool) return lose(dbTool, BACKUP);
  if (SQL.test(prog) || (prog === 'wrangler' && w.includes('d1'))) { const my = DBM.MYSQL.test(prog) ? DBM.text : String; for (const x of [...w.slice(1), input]) { const r = x && sql(my(x.replace(/^--(command|execute|eval)=/, ''))); if (r) return r; } const f = sqlFiles(w, ctx, my); if (f) return f; return prog === 'wrangler' ? services(w, env) : prog === 'turso' && /^db destroy\b/.test(w.slice(1).join(' ')) ? lose('empties or deletes a database', BACKUP) : null; }
  if (/^mongo(sh)?$/.test(prog)) { for (const x of [...w.slice(1), input]) { const r = x && DBM.mongo(x); if (r) return lose(r.reason, BACKUP); } return mongoFiles(w, ctx); }
  if (DBC.REDIS.test(prog)) {
    const r = DBC.redis(w, input) || (ctx.allKeys && DBC.deletesFed(w) ? lose('deletes every key of a Redis database', BACKUP) : null) || redisFiles(w, ctx); return r && { ...r, db: DBC.target(w, env, ctx.away) };
  }
  let r = services(w, env); if (r?.box) { const { box, ...rest } = r; r = ctx.away || env.some((x) => /^(DOCKER|CONTAINER)_(HOST|CONTEXT|CONNECTION)=/.test(x)) ? rest : { ...rest, box: { ...box, cwd: ctx.cwd || null } }; }
  const t = r && DBC.target(w, env, ctx.away); return t ? (DBC.forTests(t) ? null : { ...r, db: t }) : r;
}
// ---------- inside the files it runs ----------
const MAX_FILES = 60, TOO_LONG = lose('is too long for Brynfort to check', 'Look at what it does first');
const loaded = (f, key, ctx, head) => { if (!f || ctx.seen.has(key) || ctx.seen.size >= MAX_FILES) return null; ctx.seen.add(key); const x = ctx.read(f, head); return typeof x === 'string' && !x.includes('\0') ? x.slice(0, MAX) : null; };
const from = (p, dir) => (!p || VAGUE.test(p) ? null : path.posix.resolve(dir, p));
// a name from the project, in the question: short, and without signs that change how it reads
const shown = (x) => x.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '?').slice(0, 60);
// the file and the line, never the line's own words: they can hold a password, and the question goes to the agent
const within = (r, name, n) => ({ ...r, script: name, ...(n ? { line: n } : {}), reason: `runs ${name}, which ${r.reason}${n ? ` (line ${n})` : ''}` });
const TESTS = /(^|[^a-z])(tests?|pretest|posttest|e2e|ci)([^a-z]|$)/i;
// one script: its text, the folder it runs in, its arguments (null = not known: all of it counts)
function script(text, name, { args, dir, cwd, numbered = true, testing }, ctx, depth) {
  const live = PARTS.reached(text, args), known = args && args.every((a) => PARTS.PLAIN_ARG.test(a) || !VAGUE.test(a)) ? args : null;
  const own = new Set([...text.matchAll(/\b(\w+)=["']?(?:\$\(|`)\s*mktemp\b/g)].map((m) => m[1])); // folders it makes for itself
  for (const v of PARTS.versions(live.text, known)) {
    if (v.length > 1e6) return within(TOO_LONG, name, 0);
    const all = v.split('\n'), set = SCRIPTS.constants(all), s = all.map((x) => set(SCRIPTS.placed(x, dir))).join('\n'); if (s.length > 1e6) return within(TOO_LONG, name, 0);
    const r = line(s, { ...ctx, cwd, script: true, own, fns: live.fns, stashed: false, testing: testing || ctx.testing || TESTS.test(name) }, depth + 1); if (r) return r.script ? r : within(r, name, numbered ? r.n : 0);
  }
  return null;
}
// a script's own function that passes its arguments on: run() { "$@"; }; run git push --force
function called(w, ctx, depth) {
  const body = ctx.fns?.get(w[0]); if (!body || w.length < 2 || depth >= MAX_DEPTH || !/\$\{?[1-9@*]/.test(body) || ctx.calls.n++ > 200) return null;
  return line(PARTS.filled(body, w.slice(1)), { ...ctx, quiet: false }, depth + 1);
}
const MORE_NPM = { publish: ['prepublishOnly', 'prepack', 'prepare', 'postpack', 'publish', 'postpublish'], pack: ['prepack', 'prepare', 'postpack'], version: ['preversion', 'version', 'postversion'], restart: ['prestop', 'stop', 'poststop', 'prestart', 'start', 'poststart'] };
for (const x of ['update', 'up', 'uninstall', 'remove', 'link', 'rebuild', 'dedupe', 'install-test', 'it', 'cit', 'clean-install']) MORE_NPM[x] = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare', 'pretest', 'test', 'posttest'];
// what npm run x, npm publish … start in this folder: [{ dirs, names, args }]
function npmRuns(t, x) {
  const a = t.slice(1), i = a.findIndex((y, k) => !y.startsWith('-') && !/^(--prefix|--cwd|-C|--dir|-w|--workspace|--filter|-F)$/.test(a[k - 1] || '')), cmd = i < 0 ? '' : a[i], runs = /^(run|run-script|rum|urn)$/.test(cmd);
  const spaces = a.filter((y, k) => /^(-w|--workspace|--filter|-F|workspace)$/.test(a[k - 1] || '')).concat(a.flatMap((y) => y.match(/^--(?:workspace|filter)=(.+)$/)?.[1] || []));
  let k = i, name = cmd; if (cmd === 'workspace') { k = i + 2; name = a[k]; if (name === 'run') name = a[++k]; } else if (runs) { do k++; while (a[k]?.startsWith('-') || /^(-w|--workspace|--filter|-F|--prefix|-C|--dir|--cwd)$/.test(a[k - 1] || '')); name = a[k]; }
  const rest = a.slice(k + 1), cut = rest.indexOf('--'), args = cut < 0 ? rest : [...rest.slice(0, cut), ...rest.slice(cut + 1)];
  const names = [...new Set([...(x?.npm || []), ...(Object.hasOwn(MORE_NPM, cmd) && !a.includes('--ignore-scripts') ? MORE_NPM[cmd] : []), ...(name && (runs || cmd === 'workspace' || (base(t[0]) !== 'npm' && !Object.hasOwn(MORE_NPM, cmd) && !/^(install|i|ci|add|exec|dlx|x)$/.test(cmd))) ? [`pre${name}`, name, `post${name}`] : [])])];
  return { names, main: runs || cmd === 'workspace' || !Object.hasOwn(MORE_NPM, cmd) ? name : null, args, dir: x?.dir, dirs: spaces.flatMap((s) => { const q = s.replace(/^[{.]*\/?|[}.]+$/g, ''), last = q.split('/').pop(); return [q, last, `packages/${last}`, `apps/${last}`]; }) };
}
function opened(words, w, ctx, depth) {
  const here = ctx.cwd || (ctx.script && ctx.start); if (!ctx.read || !here || depth >= MAX_DEPTH) return null; // cd "$X"; ./a.sh: most likely the project's
  // npm --prefix web run x: peel() drops the folder
  const k = words.findIndex((x) => /^(npm|pnpm|yarn|bun)$/.test(base(x))), t = k >= 0 && words.slice(0, k).every((x) => WRAP.has(base(x)) || /^(-|\w+=)/.test(x)) ? words.slice(k) : w[0] && base(w[0]) === 'node' && w[1] === '--run' ? ['npm', 'run', ...w.slice(2)] : w;
  const more = words.some((x) => /^(xargs|parallel)$/.test(base(x))), state = `${ctx.cwd} ${!!ctx.testing} ${!!ctx.quiet}`; // xargs adds arguments that aren't on the line
  if (/^(npm|pnpm|yarn|bun)$/.test(base(t[0]))) {
    const x = npmRuns(t, SCRIPTS.runs(t, ctx.fedFiles).find((y) => y.npm)), dir = x.dir ? from(x.dir, here) : here; if (!dir || !x.names.length) return null;
    const near = [dir]; if (!x.dir && ctx.start) for (let d = dir; d.startsWith(`${ctx.start}/`); ) near.push(d = path.posix.dirname(d)); // npm looks upward for package.json
    for (const [at, first] of [[near, true], ...x.dirs.map((d) => [[from(d, near.at(-1))], false])]) for (const d of at) {
      const f = d && path.posix.join(d, 'package.json'), text = loaded(f, `${f} ${JSON.stringify([x.names, x.args, more])} ${state}`, ctx); if (!text) continue;
      let quiet = ctx.quiet, names = x.names; if (x.main && /[*$`]/.test(x.main)) try { const like = x.main.includes('$') || x.main.includes('`') ? /./ : new RegExp(`^${x.main.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')}$`); names = Object.keys(JSON.parse(text).scripts || {}).filter((n) => like.test(n)); } catch {} // any script it could be
      for (const s of SCRIPTS.npmScripts(text, names)) {
        const add = s.name === x.main && x.args.length ? ` ${x.args.map((a) => (/^[\w./:=@%+,~$-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`)).join(' ')}` : '';
        const r = script(s.s + add + (more ? ' "$@"' : ''), `the "${shown(s.name)}" script in package.json`, { args: null, dir: d, cwd: d, numbered: false, testing: TESTS.test(s.name) }, { ...ctx, quiet }, depth); if (r) return r; quiet = false;
      }
      if (first) break;
    }
    return null;
  }
  if (/^g?make$/.test(base(t[0]))) {
    const x = PARTS.makeRun(t.slice(1)), dir = x && (x.dir ? from(x.dir, here) : here); if (!dir) return null;
    const names = x.file ? [x.file] : ['GNUmakefile', 'makefile', 'Makefile']; let found = false;
    for (let i = 0; i < names.length && i < 20 && (!found || i >= (x.file ? 1 : 3)); i++) {
      const f = from(names[i], dir), text = loaded(f, `${f} ${JSON.stringify([x.targets, x.vars])} ${state}`, ctx); if (!text) continue;
      const m = PARTS.makeParts(text, more || found ? { targets: ['\0'], vars: x.vars } : x); if (!m) return within(TOO_LONG, shown(base(f)), 0);
      const testing = ctx.testing || (x.targets.length > 0 && x.targets.every((y) => TESTS.test(y)));
      for (const l of m.lines) { const r = line(l.s, { ...ctx, cwd: dir, script: true, own: new Set(), fns: null, stashed: false, quiet: false, testing }, depth + 1); if (r) return r.script ? r : within(r, shown(base(f)), l.n); } // each line starts in the same folder again
      if (!found) { found = true; while (names.length < 3) names.push(''); i = Math.max(i, 2); } names.push(...m.more); // an included file: all of it
    }
    return null;
  }
  for (const x of SCRIPTS.runs(t, ctx.fedFiles)) {
    if (!x.path) continue;
    const f = from(x.path, here), i = t.indexOf(x.path), sourced = t[0] === 'source' || t[0] === '.'; if (!f || (sourced && ctx.home && path.posix.dirname(f) === ctx.home && base(f).startsWith('.'))) continue; // source ~/.zshrc
    // bash -s reset < x.sh, and a file that is read into this shell: its arguments aren't the words after its name
    const args = more || sourced || i < 0 || t[i - 1] === '<' || t.slice(0, i).includes('-s') || t.slice(i + 1).some((a) => /[<>]/.test(a)) ? null : t.slice(i + 1);
    const text = loaded(f, `${f} ${JSON.stringify(args)} ${state}`, ctx); if (!text || SCRIPTS.kindOf(f, text, x.kind) !== 'shell') continue;
    const r = script(text, shown(base(f)), { args, dir: path.posix.dirname(f), cwd: ctx.cwd }, ctx, depth); if (r) return r;
  }
  return null;
}
// the files a program is fed from: its own computer may be another one (docker exec, ssh), but "< x" and "cat x |" are read here
const fedTo = (w, ctx) => { const at = ctx.cwd || ctx.feed; return [...ctx.fedFiles, ...w.flatMap((x, i) => (x === '<' && w[i + 1] ? [w[i + 1]] : /^<(?![<(&])./.test(x) ? [x.slice(1)] : []))].map((f) => [f, at]); };
function redisFiles(w, ctx) {
  if (!ctx.read || !(ctx.cwd || ctx.feed)) return null;
  const ev = DBC.split(w).evalFile, list = [...fedTo(w, ctx).map((f) => [f, false]), ...(ev && ctx.cwd ? [[[ev, ctx.cwd], true]] : [])];
  for (const [at, lua] of list.slice(0, MAX_FILES)) {
    const f = from(...at), text = loaded(f, f, ctx, true); if (!text) continue;
    const r = lua ? (DBC.FLUSH_CALL.test(text) ? lose('empties a Redis database', BACKUP) : null) : DBC.lines(text); if (r) return within(r, shown(base(f)), r.n || 0);
  }
  return null;
}
function mongoFiles(w, ctx) {
  if (!ctx.read || !(ctx.cwd || ctx.feed)) return null;
  for (const at of [...fedTo(w, ctx), ...(ctx.cwd ? DBM.scripts(w).map((f) => [f, ctx.cwd]) : [])].slice(0, MAX_FILES)) {
    const f = from(...at), text = loaded(f, f, ctx, true), r = text && DBM.mongo(text); if (r) return within(lose(r.reason, BACKUP), shown(base(f)), r.n);
  }
  return null;
}
// psql -f x.sql, mysql < x.sql, cat x.sql | psql, sqlite3 db ".read x.sql"
function sqlFiles(w, ctx, my = String) {
  if (!ctx.read || !(ctx.cwd || ctx.feed)) return null;
  const files = fedTo(w, ctx);
  if (ctx.cwd) w.forEach((x, i) => { const m = x.match(/^(?:--file=|-f(?=[^=])|-i(?=\S+\.sql$)|<(?![<(]))(.+)$/); if (m) files.push([m[1], ctx.cwd]); else if (/^(-f|--file|-i|<|\.read)$/.test(x) && w[i + 1]) files.push([w[i + 1], ctx.cwd]); else for (const y of x.matchAll(LOADS)) files.push([y[1], ctx.cwd]); });
  for (let i = 0; i < files.length && i < MAX_FILES; i++) {
    const f = from(...files[i]), text = loaded(f, f, ctx, true); if (!text) continue;
    const r = sql(my(text)); if (r) return within(r, shown(base(f)), r.n);
    for (const y of text.matchAll(LOADS)) files.push([y[1], ctx.cwd], [y[1], path.posix.dirname(f)]);
  }
  return null;
}
const LOADS = /^\s*(?:\\ir?|\\include|\\\.|\.read|source)\s+['"]?([^\s'";]+)/gim;
// in a script the same words often mean less: a test's own database, a folder the script made for itself, a website's branch
function tame(r, w, { cwd, mine }, ctx) {
  if (!ctx.script || r.script) return false;
  const made = (x) => { const v = x?.match(/^\$\{?(\w+)/)?.[1]; return !!v && ctx.own?.has(v); }, at = w[1] === '-C' ? made(w[2]) : !cwd && mine;
  return (/database|Docker volumes|with their volumes/.test(r.reason) && !!ctx.testing) || /outside the project/.test(r.reason) || (/haven’t committed|git doesn’t track|this branch/.test(r.reason) && at)
    || (/on the server/.test(r.reason) && w[1] === 'push' && plain(w.slice(3)).length > 0 && plain(w.slice(2)).slice(1).every((x) => /(^|[+:/])gh-pages$/.test(x)));
}
const OPEN = /^(if|while|until|for|case|select|\{|\[\[)$/, SHUT = /^(fi|done|esac|\}|\]\])$/, INNER = /^(then|else|elif|do|!|function)$/;
// git stash that keeps everything: not some files, not only a part
const stashes = (w) => { if (w[0] !== 'git' || w[1] !== 'stash') return false; const a = w.slice(/^(push|save)$/.test(w[2] || '') ? 3 : 2).filter((x) => !x.includes('>')); return a.every((x, i) => /^(-[uaq]+|--include-untracked|--all|--quiet|-m|--message(=.*)?|-[uaq]*m)$/.test(x) || /^(-[uaq]*m|--message)$/.test(a[i - 1] || '') || w[2] === 'save' && !x.startsWith('-')); };
function line(raw, ctx, depth = 0) {
  const { text, docs } = takeDocs(raw), { list, inner } = read(text, ctx.script ? MAX_SCRIPT_PARTS : MAX_PARTS);
  let { cwd, stashed, made, quiet, mine } = ctx, said = '', files = [], env = ctx.env, block = 0, allKeys = false, soft = false, softStash = false; const outer = [];
  for (const { words, fed, lvl, at, pre, post } of list) {
    if (ctx.script && Date.now() > ctx.until) return TOO_LONG; // the hook has 5 seconds, and no answer would let it through
    while (outer.length > lvl) cwd = outer.pop(); // a cd inside ( … ) ends with it
    while (outer.length < lvl) outer.push(cwd);
    if (pre !== '&&') { if (soft) quiet = false; if (softStash) stashed = false; soft = softStash = false; } // a && cd b; c: b may never have been entered
    if (OPEN.test(words[0]) || SHUT.test(words[0]) || INNER.test(words[0])) quiet = false;
    const w = words.map((x) => x.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, ctx.home)).map((x) => (cwd ? x.replace(/^\$PWD(?=\/|$)/, () => cwd) : x));
    const start = base(w[0]), bare = /^(git|rm|find)$/.test(start) || SHELL.test(start) || (start === words[0] ? !WRAP.has(start) && !/^\w+=/.test(start) : true); // sudo -D, env -C and A=b change where, or how, it runs
    const r = judge(w, fed ? said : '', docs, { ...ctx, env, fedFiles: fed ? files : [], allKeys: fed && allKeys && words.some((x) => base(x) === 'xargs'), cwd, mine, stashed, made, quiet: quiet && bare && !fed && !words.some((x) => /^GIT_\w+=/.test(x) || base(x) === 'xargs') }, depth); if (r && !tame(r, w, { cwd, mine }, ctx)) return r.script ? r : { ...r, n: text.slice(0, at).split('\n').length };
    if (OPEN.test(words[0])) block++; else if (SHUT.test(words[0]) && block) block--;
    if (w[0] === 'export') env = [...env, ...w.slice(1)];
    files = base(w[0]) === 'cat' ? plain(w.slice(1)).filter((x) => !/[<>\u0001]/.test(x)) : fed ? files : [];
    allKeys = DBC.asksAll(peel(w)) || (fed && allKeys && /^(tr|sort|uniq)$/.test(base(w[0])));
    quiet = quiet && calm(w);
    if (stashes(w) && !block && !/^(\|\|?|&)$/.test(pre) && !/^(\|\|?|&)$/.test(post)) { softStash = pre === '&&' && !stashed; stashed = true; } else if (w[0] === 'git' && w[1] === 'stash' && /^(pop|apply|clear|drop|branch)$/.test(w[2] || '')) stashed = false;
    if (/\bclone\b|\bcreate\b|\bcreate-|\bdegit\b/.test(w.slice(0, 5).join(' '))) made = true;
    // what this part prints, for the part it pipes into: echo "DROP …" | psql, cat <<EOF | psql
    said = /^(echo|printf|cat)$/.test(base(w[0])) ? w.slice(1).map((x) => { const m = /^\u0001(\d+)\u0001$/.exec(x); return m ? docs[m[1]] : x; }).filter((x) => !/^-[neE]+$/.test(x)).join(' ').replace(/\\n/g, '\n') : '';
    const go = w.some((x) => /(^|@|\/)(cd|pushd|popd|chdir)(@|$)/.test(x)) ? peel(w).filter((x) => !x.includes('>')) : [];
    if (/^(cd|pushd|popd|chdir)$/.test(go[0])) {
      if (!/^(cd|pushd)$/.test(w[0]) || /^(\|\|?|&)$/.test(pre) || /^[|&]$/.test(post) || go.length > 2 || /^(-.*|)$/.test(go[1] ?? '.')) quiet = false; else if (pre === '&&') soft = true;
    }
    if (/^(cd|pushd)$/.test(w[0])) {
      const to = w[1] || ctx.home; if (/^(\/|~|\.\.|-|\$)/.test(to)) stashed = false; // maybe another project
      mine = /^\$/.test(to) ? !!ctx.own?.has(to.match(/^\$\{?(\w+)/)?.[1]) : to.startsWith('/') ? false : mine;
      cwd = to.includes('$') ? null : to.startsWith('/') ? path.posix.normalize(to) : cwd ? path.posix.join(cwd, to) : null; if (cwd?.length > 4096) cwd = null;
    }
  }
  if (depth < MAX_DEPTH) for (const s of new Set(inner)) { const r = line(s.replace(/\u0001(\d+)\u0001/g, ''), { ...ctx, cwd, mine, quiet: false }, depth + 1); if (r) return r; }
  return null;
}

// command: as typed. cwd: the agent's folder. root: the project it belongs to (the nearest folder with .git), if known. → null | { group: 'lose-work', reason, tip? }
function losesWork(command, { home, cwd, root, look, read: open }) {
  // a longer line is judged by its start; \u0001 is this file's own mark
  const s = String(command || '').slice(0, MAX).replace(/\u0001/g, '').replace(/\$\(pwd\)|`pwd`|\$\{PWD\}/g, '$PWD'); if (!s) return null;
  const at = typeof cwd === 'string' && cwd.startsWith('/') && cwd.length < 4096 ? trim(cwd) : null, top = (at && root) || at;
  // an agent in home itself has no project to be outside of
  const r = line(s, { home, look, read: open, seen: new Set(), calls: { n: 0 }, until: Date.now() + MAX_MS, env: [], fedFiles: [], quiet: true, cwd: at, from: at, start: top && top !== home && top !== '/' ? top : null });
  if (r) delete r.n; return r;
}

module.exports = { losesWork, REMADE };
