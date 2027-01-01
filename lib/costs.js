// Smarter, step 4: what each command really costs. Pure. When a coding agent runs a shell command, the hook tells the
// server (a "watch"); the agent starts a fresh shell for it (`/bin/zsh -c …`, `bash -lc …`) as its own child, and the
// sampler follows that shell's whole process tree every 5 seconds and keeps its peak. The last runs of each command,
// per project, go into data/command-costs.json; the guard then decides by what the command really needed here, not by
// a guess from its name: a small one runs even when memory is tight, a heavy one is held back even when it looks fine.
const { redact } = require('./security/secrets.js');
const MB = 2 ** 20;
const KEEP_RUNS = 8, MAX_CMDS = 300, WATCH_MAX_MS = 20 * 60e3, FIND_MS = 25e3, SLACK_MS = 3000;
// worth remembering: anything the built-in list calls heavy (so a small one can run later), and anything that used this
const WORTH_MB = 150;

// these hand the work to a program that was there before (a build helper, Docker's virtual machine): what they use themselves says little
const elsewhere = (prog) => /^(docker|docker-compose|podman|podman-compose|nerdctl|gradlew?|mvnd)$/.test(prog);

const empty = () => ({ v: 1, cmds: {} });
const fmt = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.round(mb)} MB`);

// a command line → the short form runs are grouped by: the program and its subcommand ("npm run build", "mvn package",
// "gradlew test", "npx vitest run"), never file names or flags, so `pytest a.py` and `pytest b.py` count together
const SKIP_SEG = /^(cd|export|source|\.|echo|printf|set|unset|pushd|popd|true|false|:|sleep|test|\[)(\s|$)/;
const WORD = /^[A-Za-z][\w:.@-]*$/;
// `cd web && npm test`: the folder it really runs in (agents often start with one), or null
function cdOf(cmd) {
  const m = String(cmd || '').match(/^\s*cd\s+("([^"]+)"|'([^']+)'|(\S+))\s*(&&|;)/);
  return m ? (m[2] || m[3] || m[4]) : null;
}
// cargo and go: what is done, never which test or package. A release build is another build: it can need far more
const SHORT = { b: 'build', c: 'check', t: 'test', r: 'run', d: 'doc' };
function buildKey(prog, args) {
  const end = args.indexOf('--'), own = end < 0 ? args : args.slice(0, end), at = own.findIndex((a) => /^[a-z][\w-]*$/.test(a)); if (at < 0) return prog;
  const sub = prog === 'cargo' && Object.hasOwn(SHORT, own[at]) ? SHORT[own[at]] : own[at], next = /^(mod|work|tool|nextest)$/.test(sub) && /^[a-z][\w-]*$/.test(own[at + 1] || '') ? ` ${own[at + 1]}` : '';
  return `${prog} ${sub}${next}${prog === 'cargo' && own.some((a) => a === '--release' || a === '-r') ? ' --release' : ''}`.slice(0, 60);
}
function keyOf(cmd) {
  const line = redact(cmd).replace(/\b(?:BRYNFORT|DEVMON)_FORCE=1\s*/g, '');
  const seg = line.split(/&&|\|\||;|\||\n/).map((x) => x.trim()).find((x) => x && !SKIP_SEG.test(x));
  if (!seg) return null;
  const toks = seg.split(/\s+/);
  while (toks.length && /^[A-Za-z_]\w*=/.test(toks[0])) toks.shift(); // FOO=bar before the program
  while (toks.length && /^(sudo|time|nice|nohup|exec|command|env)$/.test(toks[0])) toks.shift();
  if (!toks.length) return null;
  const prog = toks[0].replace(/^['"]|['"]$/g, '').split('/').pop();
  if (!WORD.test(prog)) return null;
  if (prog === 'cargo' || prog === 'go') return { key: buildKey(prog, toks.slice(1)), word: prog };
  const words = [], max = /^(npm|pnpm|yarn|bun|npx|pnpx|bunx|deno|uv|poetry|python3?)$/.test(prog) ? 3 : 2;
  for (const t of toks.slice(1)) {
    if (t === '--') break;
    if (t.startsWith('-')) continue; // a flag: skip it, keep looking for the subcommand
    if (!WORD.test(t) || (t.length >= 20 && /\d/.test(t)) || /^(login|auth)$/.test(words.at(-1)) || /\.(js|ts|tsx|jsx|py|rb|go|rs|java|kt|json|ya?ml|sh|txt|md)$/i.test(t) || words.length >= max) break;
    words.push(t);
  }
  return { key: [prog, ...words].join(' ').slice(0, 60), word: prog };
}

// ps's elapsed time ([[dd-]hh:]mm:ss) → seconds
function etimeSec(e) {
  const m = String(e || '').match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + +m[3] * 60 + +m[4] : null;
}
const SHELL = /^(\S*\/)?(zsh|bash|sh|dash|fish)\s+-\w*c\b/;

// one sampler step: find each watch's shell, follow its tree, and hand back the runs that ended
// watches: [{ agentPid, t, key, word, project, heavy, root?, peak?, started?, seen? }] (changed in place)
// list: ps rows [{ pid, ppid, rss (bytes), etime, command }]
function step(watches, list, now) {
  const kids = new Map(), byPid = new Map();
  for (const p of list) { byPid.set(p.pid, p); if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const treeRss = (pid) => { let sum = 0; const stack = [pid], seen = new Set(); while (stack.length) { const x = stack.pop(); if (seen.has(x)) continue; seen.add(x); const p = byPid.get(x); if (p) sum += p.rss; for (const k of kids.get(x) || []) stack.push(k.pid); } return sum; };
  const claimed = new Set(watches.map((w) => w.root).filter(Boolean));
  // the newest watch first claims the newest shell, so two commands from one agent a few seconds apart don't swap
  for (const w of [...watches].sort((a, b) => b.t - a.t)) {
    if (w.root) continue;
    const found = (kids.get(w.agentPid) || [])
      .map((p) => ({ p, start: etimeSec(p.etime) == null ? null : now - etimeSec(p.etime) * 1000 }))
      .filter(({ p, start }) => !claimed.has(p.pid) && SHELL.test(p.command) && p.command.includes(w.word) && start != null && start >= w.t - SLACK_MS && start <= w.t + FIND_MS)
      .sort((a, b) => a.start - b.start)[0];
    if (found) { w.root = found.p.pid; w.started = found.start; claimed.add(found.p.pid); }
  }
  const done = [], keep = [];
  for (const w of watches) {
    const run = () => ({ key: w.key, project: w.project, heavy: !!w.heavy, mb: Math.round(w.peak / MB), secs: Math.max(1, Math.round(((w.seen || now) - (w.started || w.t)) / 1000)) });
    if (!w.root) { if (now - w.t <= FIND_MS) keep.push(w); continue; } // not seen yet; gone too fast to measure is dropped
    if (!byPid.has(w.root)) { if (w.peak) done.push(run()); continue; } // it ended
    w.peak = Math.max(w.peak || 0, treeRss(w.root)); w.seen = now;
    if (now - w.t >= WATCH_MAX_MS) { done.push({ ...run(), still: true }); continue; } // a server that keeps running: its peak so far
    keep.push(w);
  }
  watches.splice(0, watches.length, ...keep);
  return done;
}

const idOf = (project, key) => `${project || ''}|${key}`;
function record(store, run, now) {
  if (!run || !run.key || !(run.mb > 0) || (!run.heavy && run.mb < WORTH_MB)) return false;
  const id = idOf(run.project, run.key);
  const c = (store.cmds[id] ||= { key: run.key, project: run.project || '', runs: [] });
  c.runs.push({ t: now, mb: run.mb, s: run.secs }); if (c.runs.length > KEEP_RUNS) c.runs.splice(0, c.runs.length - KEEP_RUNS);
  const ids = Object.keys(store.cmds);
  if (ids.length > MAX_CMDS) ids.sort((a, b) => lastT(store.cmds[a]) - lastT(store.cmds[b])).slice(0, ids.length - MAX_CMDS).forEach((x) => delete store.cmds[x]);
  return true;
}
const lastT = (c) => c.runs[c.runs.length - 1]?.t || 0;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };

// what to expect next time: the most of the last three runs (memory a build needs can vary; plan for the high one)
function estimate(store, project, key) {
  const c = store && store.cmds[idOf(project, key)];
  if (!c || !c.runs.length) return null;
  const last = c.runs.slice(-3);
  return { key: c.key, project: c.project, mb: Math.max(...last.map((r) => r.mb)), typical: median(c.runs.map((r) => r.mb)), runs: c.runs.length, counted: last.length, secs: median(c.runs.map((r) => r.s)), lastT: lastT(c) };
}

// would it fit? afterPct: what free memory would be with it running
function judge(est, { availMb, totalMb, criticalFreePct }) {
  if (!est) return null;
  const afterPct = (100 * (availMb - est.mb)) / totalMb;
  return { afterPct, fits: est.mb < WORTH_MB || afterPct >= criticalFreePct };
}
// the sentence the guard and the page use
function say(est) {
  const times = est.runs === 1 ? 'the one time Brynfort saw it run' : `the last ${est.counted} times`;
  const usual = est.runs >= 3 && est.typical < est.mb * 0.8 ? ` (usually ${fmt(est.typical)})` : '';
  return `\`${est.key}\` needed up to ${fmt(est.mb)} ${times}${usual}`;
}

// the heaviest, for the page
function top(store, n = 12) {
  return Object.values(store.cmds).map((c) => estimate(store, c.project, c.key)).filter(Boolean).sort((a, b) => b.mb - a.mb).slice(0, n);
}
function clean(raw) {
  const out = empty();
  if (!raw || typeof raw.cmds !== 'object' || !raw.cmds) return out;
  for (const [id, c] of Object.entries(raw.cmds)) {
    if (!c || typeof c.key !== 'string' || !Array.isArray(c.runs) || !(keyOf(c.key)?.key === c.key)) continue; // also drops names an older version kept a key in
    const runs = c.runs.filter((r) => r && Number.isFinite(r.t) && Number.isFinite(r.mb) && r.mb > 0).map((r) => ({ t: r.t, mb: r.mb, s: Number.isFinite(r.s) ? r.s : 0 })).slice(-KEEP_RUNS);
    if (runs.length) out.cmds[id] = { key: c.key.slice(0, 60), project: typeof c.project === 'string' ? c.project : '', runs };
  }
  return out;
}

module.exports = { elsewhere, empty, clean, keyOf, cdOf, etimeSec, step, record, estimate, judge, say, top, fmt, WORTH_MB, WATCH_MAX_MS };
