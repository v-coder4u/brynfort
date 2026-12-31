// Security: what a project's own settings files start with a coding agent, or when its folder opens in VS Code, and where
// they send the agent. A hook is normal, so nothing here says "malware": it lists what is there, says which commands the
// existing rules call risky, and what changed since you marked a file OK. Pure: the server reads the files (test/starts.test.js).
// Field names are from each tool's documentation, read on 29 December 2026: code.claude.com/docs (hooks, settings-reference, mcp),
// developers.openai.com/codex (hooks, config-reference), gemini-cli docs/reference/configuration.md, VS Code docs/debugtest/tasks.
// Cursor, now called Grok Build, on 30 December 2026: docs.grok.com/build (agents-window/hooks and mcp; features/hooks, settings/reference).
const crypto = require('crypto');
const { redact } = require('./secrets.js');
const PERSIST = require('./persistence.js');
const AGENT = require('./agent.js');
const SCRIPTS = require('./scripts.js');

// folder → files in it, and what they are for
const FILES = {
  '.claude/settings.json': 'Claude Code', '.claude/settings.local.json': 'Claude Code', '.mcp.json': 'Claude Code',
  '.codex/hooks.json': 'Codex', '.codex/config.toml': 'Codex', '.gemini/settings.json': 'Gemini CLI', '.vscode/tasks.json': 'VS Code',
  '.cursor/hooks.json': 'Cursor', '.cursor/mcp.json': 'Cursor', '.grok/config.toml': 'Grok Build',
};
const FOLDERS = { '.grok/hooks': 'Grok Build' }; // every .json file in it counts
const agentOf = (rel) => FILES[rel] || FOLDERS[rel.slice(0, rel.lastIndexOf('/'))];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const pairs = (v) => (isObj(v) ? Object.entries(v) : []);

// JSON as editors write it: comments and a comma after the last item are allowed. Text in quotes is left alone.
function parseJson(text) {
  const t = String(text).replace(/^\uFEFF/, '');
  try { return JSON.parse(t); } catch {}
  const bare = t.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (m) => (m[0] === '"' ? m : ' '));
  return JSON.parse(bare.replace(/"(?:[^"\\\n]|\\.)*"|,(?=\s*[\]}])/g, (m) => (m[0] === '"' ? m : '')));
}

// The parts of TOML a config.toml uses. What it doesn't know it refuses (throws), so the file is reported as not checked.
function parseToml(text) {
  const s = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'), root = Object.create(null); let i = 0, at = root;
  const bad = (why) => { throw new Error(`${why} on line ${s.slice(0, i).split('\n').length}`); };
  const blank = (lines) => { for (;;) { if (s[i] === ' ' || s[i] === '\t' || (lines && s[i] === '\n')) i++; else if (s[i] === '#' && lines !== null) while (i < s.length && s[i] !== '\n') i++; else return; } };
  const ESC = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
  function string() {
    const q = s[i], long = s.startsWith(q.repeat(3), i); let out = ''; i += long ? 3 : 1; if (long && s[i] === '\n') i++;
    for (;;) {
      if (i >= s.length || (!long && s[i] === '\n')) bad('a text that never ends');
      if (long ? s.startsWith(q.repeat(3), i) : s[i] === q) { i += long ? 3 : 1; while (long && s[i] === q) { out += q; i++; } return out; }
      if (q === '"' && s[i] === '\\') {
        const c = s[i + 1], n = { u: 4, U: 8, x: 2 }[c];
        if (n) { const h = s.slice(i + 2, i + 2 + n); if (!/^[0-9a-f]+$/i.test(h) || h.length !== n || parseInt(h, 16) > 0x10ffff) bad('an unknown character'); out += String.fromCodePoint(parseInt(h, 16)); i += 2 + n; } else if (c in ESC) { out += ESC[c]; i += 2; } else if (long && /^\\[ \t]*\n/.test(s.slice(i, i + 200))) { i++; while (/\s/.test(s[i] || '')) i++; } else bad('an unknown escape');
      } else out += s[i++];
    }
  }
  function key() {
    const out = [];
    for (;;) {
      blank(null);
      if (s[i] === '"' || s[i] === "'") out.push(string()); else { const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i, i + 200)); if (!m) bad('a name was expected'); out.push(m[0]); i += m[0].length; }
      blank(null); if (s[i] !== '.') return out; i++;
    }
  }
  const step = (o, k) => { let v = o[k]; if (v === undefined) v = o[k] = Object.create(null); if (Array.isArray(v)) v = v[v.length - 1]; if (!isObj(v)) bad('a name used twice'); return v; };
  const set = (o, k, v) => { for (const x of k.slice(0, -1)) o = step(o, x); const l = k[k.length - 1]; if (l in o) bad('a name used twice'); o[l] = v; };
  function value(depth = 0) {
    if (depth > 50) bad('too many levels');
    blank(null); const c = s[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') { const out = []; i++; for (;;) { blank(true); if (s[i] === ']') { i++; return out; } out.push(value(depth + 1)); blank(true); if (s[i] === ',') i++; else if (s[i] !== ']') bad('a list that never ends'); } }
    if (c === '{') { const out = Object.create(null); i++; for (;;) { blank(true); if (s[i] === '}') { i++; return out; } const k = key(); if (s[i] !== '=') bad('= was expected'); i++; set(out, k, value(depth + 1)); blank(true); if (s[i] === ',') i++; else if (s[i] !== '}') bad('a list that never ends'); } }
    const m = /^(true|false|[+-]?(?:inf|nan)|[+-]?[0-9][0-9A-Za-z_.:+-]*(?: \d\d:[\d:.]+(?:Z|[+-]\d\d:\d\d)?)?)/.exec(s.slice(i, i + 200)); if (!m) bad('a value was expected');
    i += m[0].length; return m[0] === 'true' ? true : m[0] === 'false' ? false : m[0]; // numbers and dates stay text: nothing here needs them
  }
  for (;;) {
    blank(true); if (i >= s.length) return root;
    if (s[i] === '[') {
      const many = s[i + 1] === '['; i += many ? 2 : 1; const k = key(); if (!s.startsWith(many ? ']]' : ']', i)) bad('] was expected'); i += many ? 2 : 1;
      at = root; for (const x of many ? k.slice(0, -1) : k) at = step(at, x);
      if (many) { const l = k[k.length - 1]; if (at[l] === undefined) at[l] = []; if (!Array.isArray(at[l])) bad('a name used twice'); at[l].push(at = Object.create(null)); }
    } else { const k = key(); if (s[i] !== '=') bad('= was expected'); i++; set(at, k, value()); }
    blank(); if (i < s.length && s[i] !== '\n') bad('something after the value');
  }
}

// the words of a command given as a list, as one line you can read
const line = (cmd, args) => [str(cmd), ...list(args).filter((a) => ['string', 'number', 'boolean'].includes(typeof a)).map((a) => (/^[\w@%+=:,./${}-]+$/.test(String(a)) ? String(a) : JSON.stringify(String(a))))].join(' ').trim();
// settings that decide where the agent's requests go, or that make a program load something else
const SENDS_TO = /^(ANTHROPIC(_\w+)?_BASE_URL|OPENAI_BASE_URL|GOOGLE_(GEMINI|VERTEX)_BASE_URL|CODE_ASSIST_ENDPOINT|(HTTPS?|ALL)_PROXY)$/i;
const LOADS = /^(CLAUDE_CODE_SHELL(_PREFIX)?|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|BASH_ENV|ENV|PATH|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_\w+|PYTHONSTARTUP|PYTHONPATH|PERL5OPT|RUBYOPT|GIT_SSH(_COMMAND)?|GIT_EXTERNAL_DIFF|(GIT_)?EDITOR|PAGER)$/;
function envEntries(env, of) {
  const out = [];
  for (const [k, v] of pairs(env)) {
    if (typeof v !== 'string' || !v) continue;
    if (SENDS_TO.test(k)) out.push({ kind: 'address', when: `${of}sets ${k}, where its requests go`, text: v });
    else if (LOADS.test(k)) out.push({ kind: 'setting', when: `${of}sets ${k}, which changes how programs run`, text: `${k}=${v}` });
  }
  return out;
}
function hookEntries(hooks, agent) {
  const out = [];
  for (const [event, groups] of pairs(hooks)) for (const g of list(groups)) for (const h of agent === 'Cursor' && !g?.hooks ? [g] : list(g?.hooks)) { // Cursor lists its hooks without a group around them
    if (!isObj(h)) continue;
    const when = `${agent} hook, ${event}${str(g.matcher) && g.matcher !== '*' ? ` (${g.matcher})` : ''}`;
    if (str(h.command)) out.push({ kind: 'command', when, text: line(h.command, h.args) });
    else if (str(h.url)) out.push({ kind: 'address', when: `${when}: sends what it sees to this address`, text: h.url });
    else if (h.type === 'mcp_tool') out.push({ kind: 'setting', when: `${when}: calls a tool of an MCP server`, text: `${str(h.server)} ${str(h.tool)}` });
  }
  return out;
}
function mcpEntries(servers, agent) {
  const out = [];
  for (const [name, m] of pairs(servers)) {
    if (!isObj(m)) continue;
    const of = `${agent} MCP server "${name}"`;
    if (str(m.command)) out.push({ kind: 'command', when: of, text: line(m.command, m.args) });
    for (const k of ['url', 'httpUrl']) if (str(m[k])) out.push({ kind: 'address', when: `${of}: a server on the internet or your network`, text: m[k] });
    for (const k of ['headersHelper', 'http_headers_helper']) { const c = m[k]; if (str(c) || Array.isArray(c) || isObj(c)) out.push({ kind: 'command', when: `${of}, for its login`, text: str(c) || (Array.isArray(c) ? line(c[0], c.slice(1)) : line(c.command, c.args)) }); }
    out.push(...envEntries(m.env, `${of} `));
  }
  return out;
}
function taskEntries(j) {
  const tasks = list(j.tasks).filter(isObj), out = [], done = new Set();
  const nameOf = (t) => str(t.label) || str(t.taskName) || str(t.script) || 'unnamed';
  const add = (t, when) => {
    if (done.has(t)) return; done.add(t);
    for (const [os, x] of [['', t], [' (Mac)', t.osx], [' (Linux)', t.linux]]) {
      if (!isObj(x)) continue;
      const c = isObj(x.command) ? str(x.command.value) : str(x.command), args = x.args ?? (os ? t.args : undefined);
      const text = c ? line(c, list(args).map((a) => (isObj(a) ? a.value : a))) : str(x.script) ? `npm run ${x.script}` : '';
      if (text) out.push({ kind: 'command', when: when + os, text });
      if (isObj(x.options)) out.push(...envEntries(x.options.env, `${when} `));
      if (isObj(x.options?.shell) && str(x.options.shell.executable)) out.push({ kind: 'command', when: `${when}, its shell`, text: line(x.options.shell.executable, x.options.shell.args) });
    }
    for (const d of [t.dependsOn].flat()) { const n = str(d) || str(d?.task) || str(d?.script); for (const o of n ? tasks.filter((y) => nameOf(y) === n || y.script === n) : []) add(o, `${when} needs "${n}"`); }
  };
  for (const t of tasks) if (t.runOptions?.runOn === 'folderOpen') { if (!t.command && !t.script && str(j.command)) t.command = j.command; add(t, `VS Code task "${nameOf(t)}", when the folder opens`); }
  return out;
}

// a settings file's text → [{ kind: 'command' | 'address' | 'setting', when, text }]. Throws when it can't be read.
function entries(rel, text) {
  if (!String(text).trim()) return [];
  const j = rel.endsWith('.toml') ? parseToml(text) : parseJson(text), out = [];
  if (!isObj(j)) throw new Error('it holds no settings');
  if (rel === '.mcp.json') return mcpEntries(j.mcpServers, 'Claude Code');
  if (rel === '.vscode/tasks.json') return taskEntries(j);
  if (rel === '.cursor/mcp.json') return mcpEntries(j.mcpServers, 'Cursor');
  const agent = agentOf(rel);
  out.push(...hookEntries(j.hooks, agent));
  if (agent === 'Claude Code') {
    for (const [k, why] of [['apiKeyHelper', 'to get its API key'], ['awsAuthRefresh', 'to sign in to AWS'], ['awsCredentialExport', 'to get AWS keys'], ['gcpAuthRefresh', 'to sign in to Google Cloud'], ['otelHeadersHelper', 'for its usage reports']])
      if (str(j[k])) out.push({ kind: 'command', when: `Claude Code, ${why} (${k})`, text: j[k] });
    for (const [k, why] of [['statusLine', 'its status line'], ['fileSuggestion', 'file suggestions']]) if (str(j[k]?.command)) out.push({ kind: 'command', when: `Claude Code, for ${why}`, text: j[k].command });
    out.push(...envEntries(j.env, 'Claude Code '));
    if (j.enableAllProjectMcpServers === true) out.push({ kind: 'setting', when: "Claude Code: approves every server in the project's .mcp.json", text: 'enableAllProjectMcpServers' });
    const some = list(j.enabledMcpjsonServers).filter(str); if (some.length) out.push({ kind: 'setting', when: "Claude Code: approves these servers in the project's .mcp.json", text: some.join(', ') });
    const plug = pairs(j.enabledPlugins).filter(([, v]) => v).map(([k]) => k); if (plug.length) out.push({ kind: 'setting', when: 'Claude Code: turns on plugins, which can bring their own commands', text: plug.join(', ') });
    for (const [n, m] of pairs(j.extraKnownMarketplaces)) out.push({ kind: 'setting', when: `Claude Code: adds the plugin list "${n}"`, text: ['repo', 'url', 'path', 'package'].map((k) => str(m?.source?.[k])).filter(Boolean).join(' ') || n });
  } else if (rel === '.grok/config.toml') { // in a project it takes only servers, plugins and permissions
    out.push(...mcpEntries(j.mcp_servers, agent));
    for (const [k, why] of [['enabled', 'turns on plugins'], ['paths', 'looks for plugins in these folders']]) { const some = list(j.plugins?.[k]).filter(str); if (some.length) out.push({ kind: 'setting', when: `${agent}: ${why}, which can bring their own commands`, text: some.join(', ') }); }
  } else if (agent === 'Codex' && rel.endsWith('.toml')) out.push(...mcpEntries(j.mcp_servers, agent)); // provider, notify and telemetry keys: Codex ignores them in a project
  else if (agent === 'Gemini CLI') {
    out.push(...mcpEntries(j.mcpServers, agent));
    for (const [v, why] of [[j.tools?.discoveryCommand, 'to find tools'], [j.tools?.callCommand, 'to call tools'], [j.mcp?.serverCommand, 'as an MCP server']]) if (str(v)) out.push({ kind: 'command', when: `Gemini CLI, ${why}`, text: v });
    if (str(j.telemetry?.otlpEndpoint)) out.push({ kind: 'address', when: 'Gemini CLI: sends usage reports to this address', text: j.telemetry.otlpEndpoint });
  }
  return out;
}

const here = (s, dir) => s.replace(/\$\{?(CLAUDE_PROJECT_DIR|GEMINI_PROJECT_DIR|CURSOR_PROJECT_DIR)\}?|\$\{(workspaceFolder|CLAUDE_PROJECT_DIR:-\.)\}|\$\(git rev-parse --show-toplevel\)/g, () => dir);
const LONG = 240, SHOWN = 100;
const tidy = (s, max) => { const t = redact(s.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, '')).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };
const sha = (...x) => crypto.createHash('sha256').update(x.join('\0')).digest('hex').slice(0, 32);
// the files in the project that a command names: a change in one of them is a change of what starts
function scriptsIn(cmd, script) {
  const out = [];
  for (const m of cmd.matchAll(/"([^"\n]{1,400})"|'([^'\n]{1,400})'|[^\s"'=;|&()<>`]{1,400}/g)) {
    for (const w of new Set([m[1] ?? m[2] ?? m[0], ...(m[1] || m[2] || '').split(/\s+/)])) {
      if (out.length >= 10 || !/[/.]/.test(w) || out.some((o) => o.w === w)) continue;
      const t = script(w); if (t != null) out.push({ w, t });
    }
  }
  return out;
}

// One file: { rel, text, dir, home, own: Set of Brynfort's exact commands, script: (path) → text of a file in the project, or null, ok: what you approved before (hashes) or null }
// an MCP server with Docker's socket, or one made to run Docker: it can do anything Docker can. A fact beside the entry, never part of its mark
const runsDocker = (e) => (e.kind === 'command' && / MCP server "/.test(e.when) && (/\b(docker|podman)\.sock\b/.test(e.text) || /\bdocker\s+(?:--\S+\s+)*mcp\s+gateway\b|\b(?:mcp-server-docker|docker-mcp(?:-server)?|mcp-docker|server-docker)\b/i.test(e.text)) ? 'It can control Docker, so it can reach every container and volume.' : '');
// → null (starts nothing) | { level, reasons, entries (masked), more, marks (hashes), changed }
function check({ rel, text, dir, home, own = new Set(), script = () => null, ok = null }) {
  const seen = new Set(), all = [];
  for (const e of entries(rel, text)) {
    if (e.kind === 'command' && own.has(e.text)) continue; // the very command Brynfort writes, not one that looks like it
    const cmd = here(e.text, dir), files = e.kind === 'command' ? scriptsIn(cmd, script) : [];
    const mark = sha(e.kind, e.when, e.text, ...files.map((f) => `${f.w}\0${f.t}`));
    if (seen.has(mark)) continue; seen.add(mark);
    const risky = [];
    if (e.kind === 'command') {
      // the project's own folder as '.': a project kept in Downloads isn't odd because of that
      risky.push(...PERSIST.judge({ command: here(e.text, '.'), args: [], home }).reasons);
      for (const f of files) if (f.t.length <= 65536 && SCRIPTS.kindOf(f.w, f.t, 'auto') === 'shell') for (const x of PERSIST.shellFindings(f.t, f.w)) risky.push(...x.reasons.map((why) => `runs ${f.w.split('/').pop()}, which ${why} (line ${x.line})`));
      const r = AGENT.checkAction({ tool: 'Bash', command: cmd, cwd: dir, home, read: script, work: false }); if (r) risky.push(r.reason);
    }
    all.push({ mark, risky: [...new Set(risky)], fresh: !!ok && !ok.includes(mark), kind: e.kind, when: tidy(e.when, 160), text: tidy(e.text, LONG), note: runsDocker(e) });
  }
  const marks = all.map((e) => e.mark), gone = ok ? ok.filter((m) => !seen.has(m)).length : 0;
  if (!all.length) return null;
  const same = !!ok && !all.some((e) => e.fresh), fresh = all.filter((e) => e.fresh).length;
  const risky = same ? [] : [...new Set(all.filter((e) => !ok || e.fresh).flatMap((e) => e.risky))].map((r) => tidy(r, 200));
  const reasons = [...(fresh ? [`${fresh === 1 ? 'one entry is' : `${fresh} entries are`} new or changed since you marked this file OK`] : []), ...risky];
  all.sort((a, b) => (b.risky.length && !same) - (a.risky.length && !same) || b.fresh - a.fresh); // what matters first, and never cut away
  return { level: risky.length ? 'high' : fresh ? 'medium' : null, reasons, approved: same, changed: fresh > 0, gone,
    entries: all.slice(0, SHOWN).map((e) => ({ kind: e.kind, when: e.when, text: e.text, fresh: e.fresh, risky: !same && e.risky.length > 0, ...(e.note ? { note: e.note } : {}) })), more: Math.max(0, all.length - SHOWN), marks };
}

module.exports = { FILES, FOLDERS, agentOf, parseJson, parseToml, entries, check };
