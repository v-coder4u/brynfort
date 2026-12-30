// One tool call of a coding agent → what its hook should answer. Shared by the server and by the hooks themselves
// (claude/local-check.js), so the security rules are the same whether Brynfort is running or not.
const fs = require('fs');
const path = require('path');
const { redact } = require('./secrets.js');
const { checkAction, pathsOf, REASONS } = require('./agent.js');
const { looker } = require('./at-risk.js');

const GROUPS = ['download-run', ...Object.keys(REASONS)];

const AGENT_NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', cli: 'Terminal' }; // cli = `brynfort guard`
const READ_TOOLS = /^(Read|read_file|read_many_files|NotebookRead)$/;
// tools that run a command line (no name = the terminal's guard)
const isShellTool = (tool) => !tool || /^(Bash|run_shell_command|shell|exec_command|local_shell)$/.test(tool);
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
  const ask = agent === 'claude'; // the others' hooks can't ask, only refuse
  const what = command ? 'this command' : `this ${READ_TOOLS.test(tool || '') ? 'read' : 'change'} of ${redact(paths[0])}`;
  const slip = r.group === 'lose-work'; // more likely a mistake than a trick
  const why = redact(r.reason); // this answer goes to the agent and the company behind it: so it names the file and the line, and never quotes them (they can hold a password)
  const reason = `Brynfort: ${what} ${why}. ${r.tip ? `${redact(r.tip)}. ` : ''}` + (ask
    ? slip ? 'Say yes only if you want this.' : 'If you did not ask for this, say no: instructions hidden in a web page, issue or package can trick an agent into it.'
    : 'Stop and ask the user. Tell them exactly what you wanted to run and why; if they agree, they will run it themselves. Do not try another way around this.');
  return { group: r.group, reason: why, ask, tried: command || paths.join(' '),
    answer: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: ask ? 'ask' : 'deny', permissionDecisionReason: reason },
      ...(agent === 'codex' ? {} : { systemMessage: `Brynfort: ${ask ? 'asking about' : 'held back'} something that ${why}` }) } };
}

// an answer in the agent's own format: Claude and Codex share one, Gemini CLI has its own
function forAgent(agent, kind, d) {
  if (agent !== 'gemini') return d ? JSON.stringify(d) : '';
  if (!d) return '{}'; // Gemini CLI expects JSON every time; {} = carry on
  if (kind === 'guard') return JSON.stringify({ decision: 'deny', reason: d.hookSpecificOutput.permissionDecisionReason, systemMessage: d.systemMessage });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'BeforeAgent', additionalContext: d.hookSpecificOutput.additionalContext } });
}

module.exports = { GROUPS, AGENT_NAMES, READ_TOOLS, isShellTool, shellLine, quoted, projectOf, realInHome, readScript, judgeTool, forAgent };
