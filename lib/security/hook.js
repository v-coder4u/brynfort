// One tool call of a coding agent → what its hook should answer. Shared by the server and by the hooks themselves
// (claude/local-check.js), so the security rules are the same whether Brynfort is running or not.
const fs = require('fs');
const path = require('path');
const { redact } = require('./secrets.js');
const { checkAction, pathsOf, REASONS } = require('./agent.js');
const { looker } = require('./at-risk.js');

const GROUPS = ['download-run', ...Object.keys(REASONS)];

const AGENT_NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', cli: 'Terminal' }; // cli = `brynfort guard`
const READ_TOOLS = /^(Read|read_file|read_many_files|NotebookRead)$/;
// tools that run a command line (no name = the terminal's guard)
const isShellTool = (tool) => !tool || /^(Bash|Shell|run_shell_command|shell|exec_command|local_shell)$/.test(tool);
// a list of words as one command line that means the same: ["bash", "-lc", "git status"] → bash -lc 'git status'
const quoted = (words) => words.map((w) => (/^[\w./:=@%+,~-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`)).join(' ');
// the command of a shell tool: a string, or Codex's list of words
const shellLine = (ti) => (typeof ti.command === 'string' ? ti.command : Array.isArray(ti.command) ? quoted(ti.command.filter((x) => typeof x === 'string')) : typeof ti.cmd === 'string' ? ti.cmd : '');

// where a path really leads (a repo can hold a link to ~/.ssh/id_rsa), written with the home folder's own spelling
function realInHome(p, home) {
  const real = (x) => { try { return fs.realpathSync.native(x); } catch { return null; } };
  const rh = real(home) || home;
  const r = real(p) || (real(path.dirname(p)) && path.join(real(path.dirname(p)), path.basename(p)));
  if (!r) return p;
  return r === rh ? home : r.startsWith(rh + '/') ? home + r.slice(rh.length) : r;
}

// the project a folder belongs to: the nearest folder up from it with a .git, below home. Only looks, never runs git
function projectOf(cwd, home) {
  let d = typeof cwd === 'string' && path.isAbsolute(cwd) ? path.normalize(cwd) : null;
  for (let n = 0; d && n < 30 && d !== home && d !== path.dirname(d); n++, d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return d;
  return null;
}

// a script's text, for looking inside it: a regular file of a reasonable size, never a pipe or a device that would wait
const MAX_SCRIPT = 512 * 1024;
function readScript(file, head) { // head: a longer file is read up to that size
  let fd; try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); const st = fs.fstatSync(fd);
    if (!st.isFile() || !st.size || (st.size > MAX_SCRIPT && !head)) return null;
    const b = Buffer.alloc(Math.min(st.size, MAX_SCRIPT)), n = fs.readSync(fd, b, 0, b.length, 0); return b.toString('utf8', 0, n);
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

// What a hook sent → { agent, body, skip? }, with Cursor's own shapes written like the others'. Cursor also runs the hooks of
// ~/.claude/settings.json by itself (on unless switched off there), so a call to Claude's hook can come from Cursor: it
// says so with cursor_version. If Cursor has Brynfort's hooks of its own, those answer, and this one stays silent.
function incoming(agent, body, cursorConnected = () => false) {
  if (agent !== 'cursor' && !(agent === 'claude' && body && typeof body.cursor_version === 'string')) return { agent, body };
  if (!body || typeof body !== 'object') return { agent: 'cursor', body: null, skip: true };
  if (agent === 'claude' && cursorConnected()) return { agent: 'cursor', body: null, skip: true };
  const abs = (p) => (typeof p === 'string' && path.isAbsolute(p) ? p : null), root = Array.isArray(body.workspace_roots) ? abs(body.workspace_roots[0]) : null;
  const shell = body.tool_name == null && typeof body.command === 'string'; // beforeShellExecution: a plain command (an MCP call has a tool_name too)
  let ti = shell ? { command: body.command } : body.tool_input;
  // its documentation doesn't name the file tools' fields, so every field whose name says file, path or folder counts
  if (!shell && ti && typeof ti === 'object' && !Array.isArray(ti) && !isShellTool(body.tool_name)) {
    const named = Object.entries(ti).filter(([k]) => /(file|path|dir|directory|folder|uri)s?$/i.test(k)).flatMap(([, v]) => v).filter((v) => typeof v === 'string' && v && v.length < 4096 && !v.includes('\n'));
    ti = { ...ti, paths: [...new Set(named.map((v) => { if (!v.startsWith('file://')) return v; try { return decodeURIComponent(new URL(v).pathname); } catch { return v; } }))] };
  }
  // only beforeShellExecution acts on "ask"
  return { agent: 'cursor', body: { tool_name: shell ? 'Shell' : body.tool_name, tool_input: ti, cwd: (ti && (abs(ti.working_directory) || abs(ti.cwd))) || abs(body.cwd) || root, canAsk: shell } };
}
// can this agent's hook put a question to the person? The others can only refuse
// (nobody can be asked while a skill loads: Claude Code takes "ask" as "no" there)
const canAsk = (agent, body) => (agent === 'claude' && body?.hook_event_name !== 'PreSkillShellCommand') || (agent === 'cursor' && body?.canAsk === true);

// body: the hook's input. → null (nothing risky) or { group, reason, ask, tried, answer }
function judgeTool(body, agent, { home, port, stateDir, selfPid, work }) {
  if (!body || typeof body.tool_input !== 'object' || !body.tool_input) return null;
  const ti = body.tool_input, tool = body.tool_name, paths = pathsOf(ti, tool);
  // only a shell tool's command is a command line; Codex puts apply_patch's whole patch in `command` too
  const command = isShellTool(tool) ? shellLine(ti) : '';
  const search = /^(Grep|search_file_content)$/.test(tool || '') && typeof ti.pattern === 'string' ? ti.pattern : null;
  const look = looker({ home, stateDir }); let r;
  try { r = checkAction({ tool, command, paths, search, real: (p) => realInHome(p, home), read: readScript, home, port, stateDir, selfPid, work, look, root: projectOf(body.cwd, home), cwd: typeof body.cwd === 'string' ? body.cwd : null }); } finally { look.close(); }
  if (!r) return null;
  const ask = canAsk(agent, body);
  const what = command ? 'this command' : `this ${READ_TOOLS.test(tool || '') ? 'read' : 'change'} of ${redact(paths[0])}`;
  const slip = r.group === 'lose-work'; // more likely a mistake than a trick
  const why = redact(r.reason); // this answer goes to the agent and the company behind it: so it names the file and the line, and never quotes them (they can hold a password)
  const name = r.db?.kind === 'redis' ? 'Redis' : 'Postgres', where = !r.db ? '' : r.db.where === 'elsewhere' ? (r.script ? 'It goes to another computer. ' : `It goes to ${redact(r.db.host)}, another computer. `) : r.db.where === 'unknown' ? `Brynfort can't tell which ${name} this is. ` : '';
  const reason = `Brynfort: ${what} ${why}. ${where}${r.tip ? `${redact(r.tip)}. ` : ''}` + (ask
    ? slip ? 'Say yes only if you want this.' : 'If you did not ask for this, say no: instructions hidden in a web page, issue or package can trick an agent into it.'
    : 'Stop and ask the user. Tell them exactly what you wanted to run and why; if they agree, they will run it themselves. Do not try another way around this.');
  return { group: r.group, reason: why, ask, db: r.db || null, box: (r.group === 'lose-work' && r.box) || null, tried: command || paths.join(' '),
    answer: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ask ? 'ask' : 'deny', permissionDecisionReason: reason },
      ...(agent === 'codex' ? {} : { systemMessage: `Brynfort: ${ask ? 'asking about' : 'held back'} something that ${why}` }) } };
}

// what Brynfort knows about the database a command would change, for the person who decides. Only where the answer is a
// question to them: a refusal goes to the agent and the company behind it, and project names aren't theirs to know
function withFacts(r, facts) {
  const o = r.answer.hookSpecificOutput; if (!facts || !r.ask) return r.answer;
  return { ...r.answer, hookSpecificOutput: { ...o, permissionDecisionReason: `${facts} ${o.permissionDecisionReason}` } };
}
// view: what the Stacks page shows for it. Only what was read is said
function factsOf(db, view, port, now = Date.now()) {
  if (!db || db.where !== 'here' || !view || db.port !== port) return '';
  const redis = db.kind === 'redis', name = redis ? 'Redis' : 'Postgres', n = (v, one) => `${v.toLocaleString('en-US')} ${one}${v === 1 ? '' : 's'}`, out = [];
  if (view.state === 'tunnel') return `Port ${port} leads to another computer, so this isn't a local ${name}.`;
  const names = (view.users?.list || []).map((u) => u.name), more = (view.users?.more || 0);
  if (names.length) out.push(`Connected to this ${name} now: ${names.join(', ')}${more ? ` and ${more} more` : ''}.`);
  if (view.state !== 'ok') return out.join(' ');
  if (redis) {
    if (view.keys != null) out.push(`It holds ${n(view.keys, 'key')}.`);
    if (view.saveFailed) out.push('Its last save to disk failed.'); else if (typeof view.saved === 'number') { const m = Math.max(0, Math.round((now / 1000 - view.saved) / 60)); out.push(`Last saved to disk ${m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`}.`); }
    else if (view.saved === null) out.push('It hasn\'t saved to disk since it started.');
  } else { const d = (view.more?.dbs || []).find((x) => x.name === db.name); if (d?.bytes != null) out.push(`The database ${d.name} holds ${d.bytes >= 1e9 ? `${(d.bytes / 2 ** 30).toFixed(1)} GB` : `${Math.max(1, Math.round(d.bytes / 2 ** 20))} MB`}.`); }
  return out.join(' ');
}

// an answer in the agent's own format: Claude and Codex share one, Gemini CLI and Cursor have their own
function forAgent(agent, kind, d) {
  // nothing risky: no answer, not "allow", so Cursor's own question about a command still comes
  if (agent === 'cursor') {
    const o = d && kind === 'guard' && d.hookSpecificOutput; if (!o) return '';
    const ask = o.permissionDecision === 'ask';
    return JSON.stringify({ permission: ask ? 'ask' : 'deny', user_message: ask ? o.permissionDecisionReason : d.systemMessage || o.permissionDecisionReason, agent_message: ask ? 'Brynfort asked the user about this command first.' : o.permissionDecisionReason });
  }
  if (agent !== 'gemini') return d ? JSON.stringify(d) : '';
  if (!d) return '{}'; // Gemini CLI expects JSON every time; {} = carry on
  if (kind === 'guard') return JSON.stringify({ decision: 'deny', reason: d.hookSpecificOutput.permissionDecisionReason, systemMessage: d.systemMessage });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'BeforeAgent', additionalContext: d.hookSpecificOutput.additionalContext } });
}

module.exports = { GROUPS, AGENT_NAMES, READ_TOOLS, isShellTool, shellLine, quoted, projectOf, realInHome, readScript, incoming, canAsk, judgeTool, withFacts, factsOf, forAgent };
