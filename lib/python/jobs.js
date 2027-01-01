// Python processes, told apart: what is a notebook kernel, a server, a test run, a script, or only a helper of one of them.
// Pure: takes the process list (ps). A command line can hold a token or code, so nothing leaves here but a program's name.
'use strict';
// a program at the start of a command line, not a word somewhere in it. macOS shows Python as …/Python.app/Contents/MacOS/Python
const NAMES = 'python[\\d.]*t?|pypy[\\d.]*|pytest|py\\.test|jupyter[\\w-]*|ipython3?|uvicorn|gunicorn|hypercorn|celery|streamlit|flask|mlx_lm[\\w.]*|mlx_vlm[\\w.]*';
const IS = new RegExp(`^(?:(?:[^\\s/]*/)*|/(?:(?! [-/])[^\\n])*?/(?:bin|shims|MacOS)/)(${NAMES})(?=:?\\s|:|$)`, 'i');
const TITLE = /^\[?(gunicorn|celeryd|pytest-xdist)\b[:\s]/; // names that these programs give themselves
const isPy = (c) => IS.test(String(c || '')) || TITLE.test(String(c || ''));

// what it runs: { tool: a name such as "train.py" or "uvicorn", rest: what follows it, code?: true for python -c, path }
function read(command) {
  const c = String(command || ''), t = TITLE.exec(c); if (t) return { tool: t[1] === 'celeryd' ? 'celery' : t[1], rest: c.slice(t[0].length), path: '' };
  const m = IS.exec(c); if (!m) return null; const rest = c.slice(m[0].length).trim();
  if (!/^(python|pypy)/i.test(m[1])) return { tool: m[1], rest, path: m[0] };
  const words = rest.split(/\s+/).filter(Boolean); let i = 0;
  for (; i < words.length && /^-./.test(words[i]); i++) {
    const w = words[i], tail = words.slice(i + 1);
    if (/^-[A-Za-z]*m$/.test(w)) return { tool: tail[0] || '', rest: tail.slice(1).join(' '), module: true, path: m[0] };
    if (/^-[A-Za-z]*c$/.test(w)) return { tool: '', rest: tail.join(' '), code: true, path: m[0] };
    if (/^(-W|-X|--check-hash-based-pycs)$/.test(w)) i++; // these take the next word
  }
  const left = words.slice(i).join(' '), file = (/^[/.]/.test(left) && (left.match(/^(?:(?! -)[^\n])*?\.pyw?(?=\s|$)/) || [])[0]) || words[i] || '';
  return { tool: file.split('/').pop(), rest: left.slice(file.length).trim(), script: true, file, path: m[0] };
}
const TOOL = [
  ['kernel', /^(ipykernel_launcher|ipykernel|ipykernel\.\w+|ipykernel_launcher\.py)$/], ['notebook', /^(jupyter([-_](lab|notebook|server|labhub)|hub-singleuser)?|jupyterlab|notebook|jupyter_server)$/],
  ['pytest', /^(pytest|py\.test)$/], ['mlx', /^mlx_(lm|vlm)([._]\w+)?$/], ['server', /^(uvicorn|gunicorn|hypercorn|celery|streamlit|flask|fastapi|gradio|daphne|waitress-serve|http\.server)$/],
  ['helper', /^(pylsp|jedi-language-server|ruff-lsp|pyright[\w-]*|basedpyright[\w-]*)$/],
];
const cut = (s) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);
function kindOf(command) { const k = look(command); return k && { ...k, name: cut(k.name) }; }
function look(command) {
  const r = read(command); if (!r) return null; const tool = r.tool.replace(/^(.+)\.py$/, (s, x) => (/^(ipykernel_launcher|pytest)$/.test(x) ? x : s));
  if (tool === 'pytest-xdist') return { kind: 'xdist', name: 'pytest worker' };
  if (r.code) {
    if (/multiprocessing\.resource_tracker/.test(r.rest)) return { kind: 'tracker', name: 'helper' }; if (/multiprocessing\.forkserver/.test(r.rest)) return { kind: 'forkserver', name: 'worker' };
    if (/multiprocessing\.spawn|--multiprocessing-fork/.test(r.rest)) return { kind: 'worker', name: 'worker' }; if (/exec\(eval\(sys\.stdin\.readline\(\)\)\)/.test(r.rest)) return { kind: 'xdist', name: 'pytest worker' }; // how pytest-xdist starts its workers (execnet)
    return { kind: 'script', name: 'Python code without a file' };
  }
  if (/\/debugpy\/adapter(\/|\s|$)/.test(`${r.file || ''} `)) return { kind: 'debugger', name: 'Python debugger' };
  if (tool === 'launcher' && /\/debugpy\/launcher$/.test(r.file || '')) { const at = r.rest.match(/(?:^|\s)--\s+(?:-m\s+)?(\S+)/); return { kind: 'script', name: at && !at[1].startsWith('-') ? at[1].split('/').pop() : 'A debugged program' }; }
  if (tool === 'debugpy') return { kind: 'script', name: (r.rest.match(/(?:^|\s)((?:[^\s=]*\/)?[\w-]+\.py)(?=\s|$)/) || [])[1]?.split('/').pop() || 'A debugged program', debug: true };
  if (tool === 'manage.py' && /^runserver\b/.test(r.rest)) return { kind: 'server', name: 'Django' };
  if (tool === 'coverage' && /(^|\s)-m (pytest|py\.test)\b/.test(r.rest)) return { kind: 'pytest', name: 'pytest' };
  if (/\/(\.vscode[\w-]*|\.cursor[\w-]*)\/extensions\//.test(r.file || '') && !/ipykernel/.test(r.file)) return { kind: 'helper', name: 'Editor helper' };
  const hit = TOOL.find(([, re]) => re.test(tool)); return { kind: hit ? hit[0] : 'script', name: tool || 'Python' };
}
// the environment its program or script lies in, only when the path says so: ".venv", "ml" (conda, pyenv)
function envOf(command) {
  const r = read(command); if (!r) return ''; const at = [r.path, r.file || ''].map((s) => s.match(/(?:^|\/)([^/]+)\/bin\/[^/]+$/) && s).filter(Boolean);
  for (const s of at) { const m = s.match(/\/(?:envs|\.virtualenvs|virtualenvs|\.pyenv\/versions)\/([^/]+)\/bin\//) || s.match(/(?:^|\/)(\.?v?env[\w.-]*)\/bin\//); if (m) return m[1]; } return '';
}

// Jobs: a program with everything Python it started. A kernel is always one of its own, also under its Jupyter.
// → [{ p, kind, name, all: [rows], workers: [rows], rss, tree: every pid below it, also not Python }]
function jobs(list) {
  const all = list || [], byPid = new Map(all.map((p) => [p.pid, p])), py = new Map(), kids = new Map(), jobs = new Map();
  for (const p of all) { const k = p.mine && kindOf(p.command); if (k) py.set(p.pid, { p, ...k }); if (p.ppid !== p.pid) kids.set(p.ppid, [...(kids.get(p.ppid) || []), p]); }
  const rootOf = (x) => { let at = x, up = byPid.get(x.p.ppid); if (x.kind === 'kernel') return x; for (let i = 0; up && i < 12; i++) { const y = py.get(up.pid); if (y && y !== at) { at = y; if (y.kind === 'kernel') break; } up = up.ppid === up.pid ? null : byPid.get(up.ppid); } return at; };
  for (const x of py.values()) { const r = rootOf(x), j = jobs.get(r.p.pid) || { ...r, all: [], workers: [], rss: 0 }; j.all.push(x.p); j.rss += x.p.rss; jobs.set(r.p.pid, j); if (x !== r && isWorker(x, py, r)) j.workers.push(x.p); if (x.kind === 'xdist') (j.tests ||= []).push(x.p); if (x.kind === 'debugger') (j.debuggers ||= []).push(x.p); }
  for (const j of jobs.values()) j.tree = below(j.p.pid, kids);
  return [...jobs.values()];
}
// a worker says so itself, or is a copy of its program (a fork has the same command line)
function isWorker(x, py, root) {
  const up = py.get(x.p.ppid); if (x.kind === 'worker' || x.kind === 'xdist') return true; if (x.kind === 'forkserver') return up?.kind === 'forkserver';
  return !!up && (x.p.command === root.p.command || (x.name === root.name && /^(gunicorn|celery)$/.test(x.name)));
}
function below(pid, kids) { const out = [], todo = [pid], seen = new Set(); while (todo.length) { const at = todo.pop(); if (seen.has(at)) continue; seen.add(at); out.push(at); for (const k of kids.get(at) || []) todo.push(k.pid); } return out; }

// ---- quiet: { min: minutes since anything of it used the processor, worked: whether that was seen at all }, or null ----
// Brynfort looks every 5 seconds. A gap of more than a minute (the computer slept, Brynfort was off) starts the count again.
function watchedFrom(times) { let from = null; for (let i = times.length - 1; i >= 0; i--) { if (from != null && from - times[i] > 60e3) break; from = times[i]; } return from; }
function quiet(tree, lastActive, worked, times, now) {
  const from = watchedFrom(times); if (from == null || now - times[times.length - 1] > 60e3) return null; let at = from, saw = false;
  for (const pid of tree) { const t = lastActive(pid); if (t == null) return null; if (t >= at) { at = t; saw = worked(pid); } }
  return { min: Math.max(0, Math.floor((now - at) / 60e3)), worked: saw };
}

// ---- who can reach it ----
// held: port → [{ pid, host }] (every address something listens on). → Map pid → { ports, open: those other devices can reach }
const LOCAL = /^(127\.|::1$|localhost$|::ffff:127\.)/i;
function reach(held) {
  const out = new Map(); for (const [port, l] of Object.entries(held || {})) for (const h of l || []) { const x = out.get(h.pid) || { ports: [], open: [] }; if (!x.ports.includes(+port)) x.ports.push(+port); if (!LOCAL.test(String(h.host || '').replace(/%.*$/, '')) && !x.open.includes(+port)) x.open.push(+port); out.set(h.pid, x); } return out;
}
// Jupyter started with an empty token and no password: 'none'. Otherwise 'unknown': a settings file can say either. Never the token itself
function tokenOf(command) { const c = String(command || ''); return /\.token=(?:''|"")?(?=\s|$)/.test(c) && !/password=[^\s'"]/.test(c) ? 'none' : 'unknown'; }
// a debugger's port: its helper program's, or the one in "debugpy --listen"
function debugPorts(j, at) {
  const own = (j.debuggers || (j.kind === 'debugger' ? [j.p] : [])).flatMap((p) => at.get(p.pid)?.open || []), m = j.debug && j.p.command.match(/--listen[ =](?:(\S+):)?(\d+)(?=\s|$)/), open = j.all.flatMap((p) => at.get(p.pid)?.open || []);
  return [...new Set([...own, ...(m && open.includes(+m[2]) ? [+m[2]] : [])])];
}
module.exports = { isPy, read, kindOf, envOf, jobs, watchedFrom, quiet, reach, tokenOf, debugPorts };
