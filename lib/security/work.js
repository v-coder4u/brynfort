// Security, step 2b: commands that lose work or data for good: uncommitted changes, git history on a server, the project
// folder, databases, volumes, cloud resources. An honest mistake by an agent, not an attack, so it has its own switch
// (config.guardWork). Pure: it reads the command line as typed and never runs anything.
// It keeps the quotes, unlike agent.js: `git commit -m "undo git reset --hard"` is one word here, not a command.
// Not looked into: what is in scripts and .sql files, aliases, and tools that aren't named below.
const path = require('path');

const MAX = 128 * 1024, MAX_PARTS = 400, MAX_DEPTH = 5;
// no regex: /\/+$/ takes minutes on a very long row of slashes
const trim = (x) => { let e = x.length; while (e > 1 && x[e - 1] === '/') e--; return x.slice(0, e); };
const base = (w) => path.posix.basename(w || '');

// ---------- reading a command line ----------
// <<EOF … EOF is taken out first: its text may hold any quote or bracket. The words keep a mark that leads to it.
function takeDocs(text) {
  const docs = [], out = [], src = text.split('\n'), last = new Map(src.map((l, i) => [l.trim(), i])); // the last line of each text
  for (let i = 0; i < src.length; i++) {
    const ends = [...src[i].matchAll(/(?<!<)<<-?[ \t]*\\?(['"]?)(\w+)\1/g)].slice(0, 20);
    let at = i, l = src[i];
    for (const m of ends) {
      if (!(last.get(m[2]) > at)) break; // no end line: not one of these
      let e = at + 1; while (src[e].trim() !== m[2]) e++;
      l = l.replace(m[0], () => ` \u0001${docs.length}\u0001 `); docs.push(src.slice(at + 1, e).join('\n')); at = e;
    }
    out.push(l); i = at;
  }
  return { text: out.join('\n'), docs };
}
// where the ) of a $( ends; quotes and inner brackets are stepped over
function closing(s, i) {
  for (let n = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return s.length; i = e; }
    else if (c === '(') n++;
    else if (c === ')' && !--n) return i;
  }
  return s.length;
}
// → { list: [{ words, fed }], inner: [the text of each $(…) and `…`] }; fed: the part before pipes into this one
function read(s) {
  const list = [], inner = [];
  let words = [], w = null, fed = false;
  const word = () => { if (w != null) words.push(w); w = null; };
  const end = (pipe) => { word(); if (words.length) list.push({ words, fed }); words = []; fed = pipe; };
  const sub = (i) => { const e = closing(s, i + 2); inner.push(s.slice(i + 2, e)); w = (w ?? '') + '$()'; return e; };
  const tick = (i) => { let e = s.indexOf('`', i + 1); if (e < 0) e = s.length; inner.push(s.slice(i + 1, e)); w = (w ?? '') + '$()'; return e; };
  for (let i = 0; i < s.length && list.length < MAX_PARTS; i++) {
    const c = s[i];
    if (c === '\\') { if (s[i + 1] !== '\n') w = (w ?? '') + (s[i + 1] ?? ''); i++; }
    else if (c === "'") { let e = s.indexOf("'", i + 1); if (e < 0) e = s.length; w = (w ?? '') + s.slice(i + 1, e); i = e; }
    else if (c === '"') {
      w ??= '';
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\') w += s[++i] ?? '';
        else if (s[i] === '$' && s[i + 1] === '(') i = sub(i);
        else if (s[i] === '`') i = tick(i);
        else w += s[i];
      }
    } else if (c === '$' && s[i + 1] === '(') i = sub(i);
    else if (c === '`') i = tick(i);
    else if (c === '#' && w == null) { const e = s.indexOf('\n', i); if (e < 0) break; i = e - 1; }
    else if (c === ' ' || c === '\t' || c === '\r') word();
    else if (c === '>' && s[i + 1] === '&' || c === '&' && s[i + 1] === '>') { w = (w ?? '') + c + s[++i]; } // 2>&1, &>file
    else if (c === '|') { const two = s[i + 1] === '|'; if (two || s[i + 1] === '&') i++; end(!two); }
    else if (c === ';' || c === '&' || c === '\n' || c === '(' || c === ')') end(false);
    else w = (w ?? '') + c;
  }
  end(false);
  return { list, inner };
}

// ---------- what really runs ----------
const WRAP = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'xargs', 'timeout', 'caffeinate', '{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
const SHELL = /^(sh|bash|zsh|dash|ksh|fish)$/;
// past sudo -u root, A=1, timeout 5m, npx --yes, bundle exec, uv run…
function peel(w) {
  let i = 0;
  for (let n = 0; n < 40 && i < w.length; n++) {
    const x = w[i], b = base(x), nx = w[i + 1];
    if (/^\w+=/.test(x)) i++;
    else if (WRAP.has(b)) { i++; while (i < w.length && (w[i].startsWith('-') || /^\d+[smhd]?$/.test(w[i]))) i += /^-[unILPsk]$/.test(w[i]) ? 2 : 1; }
    else if (/^(npx|bunx|pnpx)$/.test(b)) { i++; while (w[i]?.startsWith('-')) i += /^(-p|--package)$/.test(w[i]) ? 2 : 1; }
    else if (/^(npm|pnpm|yarn|bun)$/.test(b) && /^(exec|dlx|x)$/.test(nx || '')) { i += 2; while (w[i]?.startsWith('-')) i++; }
    else if (/^(pnpm|yarn|bun)$/.test(b) && /^(prisma|supabase|sequelize|typeorm|knex|wrangler|vercel|firebase|cdk|sst|serverless|sls)$/.test(nx || '')) i++;
    else if ((b === 'bundle' && nx === 'exec') || (/^(uv|poetry|pipenv|rye|pdm)$/.test(b) && nx === 'run')) i += 2;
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
const STASH = 'To keep them, run git stash first';

function git(w) {
  let i = 1;
  while (w[i]?.startsWith('-')) i += /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(w[i]) ? 2 : 1;
  const cmd = w[i], all = w.slice(i + 1), cut = all.indexOf('--'), a = cut < 0 ? all : all.slice(0, cut), p = plain(a), dry = has(a, 'n', '--dry-run');
  switch (cmd) {
    case 'reset': return has(a, '', '--hard') ? lose('throws away changes you haven’t committed', STASH) : null;
    case 'checkout':
      if (has(a, 'p', '--patch')) return null;
      return has(a, 'f', '--force') || (cut >= 0 && all.length > cut + 1) || p.some((x) => x === '.' || x.startsWith('./')) ? lose('throws away changes you haven’t committed', STASH) : null;
    case 'switch': return has(a, 'f', '--force', '--discard-changes') ? lose('throws away changes you haven’t committed', STASH) : null;
    case 'restore': return has(a, 'p', '--patch') || (has(a, 'S', '--staged') && !has(a, 'W', '--worktree')) || !(p.length || cut >= 0) ? null : lose('throws away changes you haven’t committed', STASH);
    case 'rm': return has(a, 'f', '--force') && !has(a, '', '--cached') && !dry ? lose('deletes files even if they have changes you haven’t committed', STASH) : null;
    case 'clean': return has(a, 'f', '--force') && !dry && !has(a, 'i', '--interactive') ? lose('deletes files git doesn’t track, which git can’t bring back', 'git clean -n lists them without deleting') : null;
    case 'stash': return p[0] === 'clear' || p[0] === 'drop' ? lose(`deletes ${p[0] === 'clear' ? 'all your stashed changes' : 'stashed changes'}`) : null;
    case 'branch': return has(a, 'D') || (has(a, 'd', '--delete') && has(a, 'f', '--force')) ? lose('deletes a branch even if its commits were never merged') : null;
    case 'worktree': return p[0] === 'remove' && has(a, 'f', '--force') ? lose('deletes a worktree with its uncommitted changes') : null;
    case 'reflog': return p[0] === 'expire' || p[0] === 'delete' ? lose('deletes the log git uses to bring back lost commits') : null;
    case 'gc': return a.some((x) => /^--prune=(now|all)$/.test(x)) ? lose('deletes commits that could still be brought back') : null;
    case 'filter-branch': case 'filter-repo': return lose('rewrites the history of the whole repository', 'Make a copy of the folder first');
    case 'push':
      if (dry) return null;
      if (has(a, 'f', '--force') || p.some((x) => x.startsWith('+'))) return lose('overwrites the branch on the server, so commits there can be lost', '--force-with-lease refuses when someone else has pushed');
      if (has(a, '', '--mirror', '--prune')) return lose('can delete branches on the server');
      return has(a, 'd', '--delete') || p.slice(1).some((x) => /^:./.test(x)) ? lose('deletes a branch or tag on the server') : null;
    default: return null;
  }
}

// folders that are made again by a build, or are only temporary
const REMADE = /^(node_modules|dist|build|out|target|coverage|tmp|temp|\.?cache|caches|deriveddata|\.next|\.nuxt|\.turbo|\.parcel-cache|\.svelte-kit|\.vite|\.output|\.gradle|\.pytest_cache|\.mypy_cache|\.ruff_cache|__pycache__|\.venv|venv|\.tox|pods|\.npm|\.pnpm-store|test-results|playwright-report)$/i;
const TEMP = /^(\/private)?\/(tmp|var\/folders|var\/tmp)(\/|$)/;
const remade = (p) => TEMP.test(p) || p.split('/').some((x) => REMADE.test(x));
// what deleting this path, from this folder, would lose; null = nothing special
function folder(x, cwd, home, start) {
  if (x.includes('$')) return null; // a value only the shell knows
  const all = /^(\.\/)?(\*|\.\*|\{,\.\}\*)$/.test(x), full = x.startsWith('/') ? path.posix.normalize(x) : cwd ? path.posix.join(cwd, x) : null;
  if (all || /^\.\/?$/.test(x)) return cwd && remade(cwd) ? null : 'deletes everything in the folder it runs in';
  if (base(trim(x)) === '.git') return full && TEMP.test(full) ? null : 'deletes the project’s git history';
  if (!full || !start) return null;
  const f = full.replace(/\/(\*)?$/, '') || '/';
  if (remade(f)) return null;
  if (f === start || start.startsWith(f + '/')) return 'deletes the whole project folder';
  return f.startsWith(home + '/') && !f.startsWith(start + '/') && !/[*?[]/.test(f) ? 'deletes a folder outside the project it works in' : null;
}
function files(w, ctx) {
  const prog = base(w[0]), args = w.slice(1), tip = 'Commit or copy what you need first';
  if (prog === 'rm') {
    if (!args.some((a) => a === '--recursive' || /^-[a-zA-Z]*[rR]/.test(a))) return null;
    for (const x of plain(args)) { const r = folder(x, ctx.cwd, ctx.home, ctx.start); if (r) return lose(r, tip); }
  } else if (args.some((a, i) => a === '-delete' || (/^-exec(dir)?$/.test(a) && base(args[i + 1]) === 'rm')) && !args.some((a) => /^-(i?name|i?path|i?regex|i?wholename|newer.*|[acm](time|min)|size|empty|user|perm)$/.test(a))) {
    const at = []; for (const a of args) { if (/^-[HLP]$/.test(a)) continue; if (/^[-(!]/.test(a)) break; at.push(a); }
    for (const x of at.length ? at : ['.']) { const r = folder(x, ctx.cwd, ctx.home, ctx.start); if (r) return lose(r, tip); }
  }
  return null;
}

const SQL = /^(psql|pgcli|mysql|mycli|mariadb|sqlite3|litecli|duckdb|sqlcmd|usql|cockroach|clickhouse(-client)?|turso)$/;
const BACKUP = 'Make a backup first, and check which database it is connected to';
// SQL statements, without comments and text in quotes; each is judged by how it starts
function sql(text) {
  const s = text.replace(/^[ \t]*[\\.].*$/gm, '').replace(/\/\*[\s\S]*?(\*\/|$)/g, ' ').replace(/--(?=\s|$).*$/gm, '').replace(/'[^']*('|$)/g, "''");
  for (const one of s.split(';')) {
    const q = one.trim().replace(/^(-c|-e|-Q|-q|--command=|--execute=)\s*/, '');
    const m = q.match(/^drop\s+(database|schema|table|keyspace)\b/i); if (m) return lose(`deletes a whole database ${/table/i.test(m[1]) ? 'table' : m[1].toLowerCase() === 'schema' ? 'schema' : ''}`.trim(), BACKUP);
    if (/^truncate\s+[\w"`[]/i.test(q)) return lose('deletes every row of a database table', BACKUP);
    if (/^delete\s+from\s/i.test(q) && !/\b(where|using|limit)\b/i.test(q)) return lose('deletes every row of a database table', BACKUP);
    if (/^update\s+\S+\s+set\s/i.test(q) && !/\b(where|limit)\b/i.test(q)) return lose('changes every row of a database table', BACKUP);
    if (/^alter\s+table\s/i.test(q) && /\sdrop\s+column\b/i.test(q)) return lose('deletes a column of a database table', BACKUP);
  }
  return null;
}
// tools that empty or drop a database in one command: [program, the rest of the line]
const DB_TOOLS = [
  [/^dropdb$/, /./], [/^mysqladmin$/, /(^| )drop( |$)/], [/^(redis|valkey)-cli$/, /(^| )flush(all|db)( |$)/i],
  [/^prisma$/, /^migrate reset\b|^db push\b.* --(force-reset|accept-data-loss)\b/], [/^(rails|rake)$/, /(^| )db:(drop|reset|purge|truncate_all|migrate:reset)\b/],
  [/^artisan$/, /^(migrate:(fresh|reset|refresh)|db:wipe)\b/], [/^(manage\.py|django-admin)$/, /^(flush|reset_db)\b/], [/^supabase$/, /^db reset\b/],
  [/^sequelize(-cli)?$/, /^db:(drop|migrate:undo:all)\b/], [/^typeorm\S*$/, /^schema:drop\b/], [/^knex$/, /^migrate:rollback\b.* --all\b/], [/^alembic$/, /^downgrade base\b/],
  [/^flyway$/, /(^| )clean( |$)/], [/^liquibase$/, /(^| )drop-?all\b/i], [/^dotnet$/, /^ef database drop\b/], [/^mix$/, /^ecto\.(drop|reset)\b/], [/^firebase$/, /^(firestore:delete|database:remove)\b/],
];
const LOCAL = /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)([:/]|$)/;

function services(w) {
  const prog = base(w[0]), a = w.slice(1), p = plain(a), line = a.join(' '), op = p.find((x) => /^(delete|destroy|purge|remove|rm)$/.test(x));
  if (has(a, '', '--dry-run', '--dryrun') && !/^--dry-run=none$/.test(a.find((x) => x.startsWith('--dry-run')) || '')) return null;
  const cloud = lose('deletes something in your cloud account', 'Check the account and the name first'), infra = lose('deletes the servers and data this project set up', 'Look at the plan first');
  switch (prog) {
    case 'docker': case 'podman': case 'docker-compose': case 'podman-compose': {
      const down = a.indexOf('down');
      if (down >= 0 && (prog.endsWith('compose') || p[0] === 'compose' || a.includes('compose')) && has(a.slice(down + 1), 'v', '--volumes')) return lose('deletes the project’s Docker volumes, with the databases in them', 'Without -v, the containers stop and the data stays');
      if (p[0] === 'volume' && /^(rm|remove|prune)$/.test(p[1] || '')) return lose('deletes Docker volumes, with the data in them');
      return p[0] === 'system' && p[1] === 'prune' && has(a, '', '--volumes') ? lose('deletes unused Docker volumes, with the data in them') : null;
    }
    case 'terraform': case 'tofu': case 'terragrunt': return p.includes('destroy') || (p.includes('apply') && has(a, '', '-destroy', '--destroy')) ? infra : null;
    case 'pulumi': return p[0] === 'destroy' || p[0] === 'down' || (p[0] === 'stack' && p[1] === 'rm') ? infra : null;
    case 'cdk': case 'cdktf': return p[0] === 'destroy' ? infra : null;
    case 'sst': case 'serverless': case 'sls': return p[0] === 'remove' ? infra : null;
    case 'kubectl': case 'oc': {
      const d = a.indexOf('delete'); if (d < 0) return null;
      return has(a, '', '--all') || /^(ns|namespaces?|pvc|pv|persistentvolume(claim)?s?|crds?|customresourcedefinitions?)([/,]|$)/.test(plain(a.slice(d + 1))[0] || '') ? lose('deletes parts of a Kubernetes cluster, with their data', 'Check which cluster it is: kubectl config current-context') : null;
    }
    case 'aws': {
      const e = a.findIndex((x) => x.startsWith('--endpoint-url')); if (e >= 0 && LOCAL.test(a[e].split('=')[1] || a[e + 1] || '')) return null; // LocalStack
      if (p.includes('s3') && (p.includes('rb') || (p.includes('rm') && has(a, '', '--recursive')) || (p.includes('sync') && has(a, '', '--delete')))) return lose('deletes files in your cloud storage', '--dryrun shows what it would delete');
      return p.some((x) => /^(delete|terminate|purge)-[a-z]/.test(x)) ? cloud : null;
    }
    case 'gsutil': return (p.includes('rm') && has(a, 'r', '--recursive')) || p.includes('rb') ? lose('deletes files in your cloud storage') : null;
    case 'gcloud': return p[0] === 'storage' && op === 'rm' ? (has(a, 'r', '--recursive') ? lose('deletes files in your cloud storage') : null) : op === 'delete' ? cloud : null;
    case 'az': return op === 'delete' || op === 'purge' ? cloud : null;
    case 'doctl': case 'fly': case 'flyctl': case 'wrangler': return op && op !== 'remove' && op !== 'rm' ? cloud : null;
    case 'vercel': return p[0] === 'remove' || p[0] === 'rm' ? cloud : null;
    case 'heroku': return /^(apps:destroy|destroy|addons:destroy|pg:reset)$/.test(p[0] || '') ? cloud : null;
    case 'netlify': return p[0] === 'sites:delete' ? cloud : null;
    case 'gh':
      if ((p[0] === 'repo' || p[0] === 'release') && p[1] === 'delete') return lose(`deletes a ${p[0] === 'repo' ? 'repository' : 'release'} on GitHub`);
      return p[0] === 'api' && /(^| )(-X ?|--method[ =])DELETE\b/i.test(line) ? lose('deletes something on GitHub') : null;
    case 'npm': return p[0] === 'unpublish' ? lose('takes a published version off npm') : null;
    default: return DB_TOOLS.some(([prg, rest]) => prg.test(prog) && rest.test(line)) ? lose('empties or deletes a database', BACKUP) : null;
  }
}

const HELP = (w) => w.includes('--help') || w.at(-1) === '-h';
// one part of the line: the words it runs, and the text piped or written into it
function judge(words, stdin, docs, ctx, depth) {
  const text = [stdin], w = peel(words.filter((x) => { const m = /^\u0001(\d+)\u0001$/.exec(x); if (m) text.push(docs[m[1]] || ''); return !m; }));
  if (!w.length || HELP(w)) return null;
  const prog = base(w[0]), input = text.filter(Boolean).join('\n'), again = (s) => (depth < MAX_DEPTH && s ? line(s, ctx, depth + 1) : null);
  if (SHELL.test(prog)) {
    const c = w.findIndex((x, i) => i > 0 && /^-[a-zA-Z]*c$/.test(x)); if (c > 0) return again(w[c + 1]);
    return plain(w.slice(1)).length ? null : again(input); // bash <<EOF
  }
  if (prog === 'eval') return again(w.slice(1).join(' '));
  if (/^(brynfort|devmon)(\.js)?$/.test(prog) && w[1] === 'guard') {
    const k = w.indexOf('--'), rest = k > 0 ? w.slice(k + 1) : w.slice(2).filter((x) => !x.startsWith('--')); if (w.slice(2, k > 0 ? k : undefined).includes('--check')) return null;
    return rest.length === 1 ? again(rest[0]) : depth < MAX_DEPTH ? judge(rest, '', docs, ctx, depth + 1) : null;
  }
  if (prog === 'ssh') { // what it runs on the other computer
    let i = 1; while (w[i]?.startsWith('-')) i += /^-[bcDEeFIiJLlmOopQRSWw]$/.test(w[i]) ? 2 : 1;
    const rest = w.slice(i + 1).join(' '); return depth < MAX_DEPTH ? line(rest || input, { ...ctx, cwd: null, start: null }, depth + 1) : null;
  }
  if (/^(docker|podman|docker-compose|podman-compose|kubectl|oc)$/.test(prog)) { // docker exec db psql -c …
    const e = w.findIndex((x) => x === 'exec' || x === 'run'), k = e < 0 ? -1 : w.findIndex((x, i) => i > e && (SQL.test(base(x)) || SHELL.test(base(x)) || /^(dropdb|mongosh?|mysqladmin|(redis|valkey)-cli|rails|rake|artisan|manage\.py)$/.test(base(x))));
    if (k > 0) return depth < MAX_DEPTH ? judge(w.slice(k), input, docs, { ...ctx, cwd: null, start: null }, depth + 1) : null;
  }
  if (prog === 'git') return git(w);
  if (prog === 'rm' || prog === 'find') return files(w, ctx);
  if (SQL.test(prog) || (prog === 'wrangler' && w.includes('d1'))) { for (const x of [...w.slice(1), input]) { const r = x && sql(x.replace(/^--(command|execute|eval)=/, '')); if (r) return r; } return prog === 'wrangler' ? services(w) : null; }
  if (/^mongo(sh)?$/.test(prog)) return /\bdropDatabase\s*\(|\.drop\s*\(\s*\)|\.deleteMany\s*\(\s*(\{\s*\})?\s*\)/.test(`${w.join(' ')}\n${input}`) ? lose('empties or deletes a database', BACKUP) : null;
  return services(w);
}
function line(raw, ctx, depth = 0) {
  const { text, docs } = takeDocs(raw), { list, inner } = read(text);
  let { cwd } = ctx, said = '';
  for (const { words, fed } of list) {
    const w = words.map((x) => x.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, ctx.home));
    const r = judge(w, fed ? said : '', docs, { ...ctx, cwd }, depth); if (r) return r;
    // what this part prints, for the part it pipes into: echo "DROP …" | psql, cat <<EOF | psql
    said = /^(echo|printf|cat)$/.test(base(w[0])) ? w.slice(1).map((x) => { const m = /^\u0001(\d+)\u0001$/.exec(x); return m ? docs[m[1]] : x; }).filter((x) => !/^-[neE]+$/.test(x)).join(' ') : '';
    if (/^(cd|pushd)$/.test(w[0])) { const to = w[1] || ctx.home; cwd = to.includes('$') ? null : to.startsWith('/') ? path.posix.normalize(to) : cwd ? path.posix.join(cwd, to) : null; }
  }
  if (depth < MAX_DEPTH) for (const s of inner) { const r = line(s.replace(/\u0001(\d+)\u0001/g, ''), { ...ctx, cwd }, depth + 1); if (r) return r; }
  return null;
}

// command: as typed. cwd: the agent's folder. → null | { group: 'lose-work', reason, tip? }
function losesWork(command, { home, cwd }) {
  const s = String(command || ''); if (!s || s.length > MAX) return null;
  const at = typeof cwd === 'string' && cwd.startsWith('/') ? trim(cwd) : null;
  // an agent in home itself has no project to be outside of
  return line(s, { home, cwd: at, start: at && at !== home && at !== '/' ? at : null });
}

module.exports = { losesWork };
