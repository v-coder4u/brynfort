#!/usr/bin/env node
// Adds Brynfort's hooks to an AI coding agent's settings (or removes them with --remove):
//   claude  ~/.claude/settings.json   heavy-command guard, low-memory note, status line
//   codex   ~/.codex/hooks.json       heavy-command guard, low-memory note (Codex asks you to trust new hooks in /hooks)
//   gemini  ~/.gemini/settings.json   heavy-command guard, low-memory note
//   cursor  ~/.cursor/hooks.json      heavy-command guard (the Cursor app, now called Grok Build; its hooks can't add a note)
// Keeps everything else in the file, writes a .bak copy first, and is safe to run more than once.
// Usage: node install-hooks.js [claude|codex|gemini|cursor|all] [--remove]
//   all = every agent installed on this machine (remove: every agent Brynfort is connected to)
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = __dirname;
const home = os.homedir();
const GUARD_WAIT = 30; // seconds an agent waits for the guard; pretool.sh gives up after 20 and answers by itself
// Claude Code's version, read from where it is installed (nothing is run): [2, 1, 358], or null when that doesn't show it
function claudeVersion() {
  const nums = (s) => { const m = String(s).match(/(\d+)\.(\d+)\.(\d+)/); return m && m.slice(1).map(Number); };
  if (process.env.BRYNFORT_CLAUDE_VERSION) return nums(process.env.BRYNFORT_CLAUDE_VERSION);
  for (const d of new Set([...String(process.env.PATH || '').split(':').filter(path.isAbsolute), path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])) {
    let real; try { real = fs.realpathSync(path.join(d, 'claude')); } catch { continue; }
    const i = real.lastIndexOf('/@anthropic-ai/claude-code/');
    if (i >= 0) { try { return nums(JSON.parse(fs.readFileSync(real.slice(0, i) + '/@anthropic-ai/claude-code/package.json', 'utf8')).version); } catch { return null; } }
    const v = real.match(/\/claude(?:-code[^/]*)?\/(?:versions\/)?(\d+\.\d+\.\d+)(?:\/|$)/); return v ? nums(v[1]) : null; // the native installer and Homebrew
  }
  return null;
}
// PreSkillShellCommand came with 2.1.332; an older version shows a warning at every start when the settings name it
const seesSkills = (v) => v[0] !== 2 ? v[0] > 2 : v[1] !== 1 ? v[1] > 1 : v[2] >= 332;
// Each agent's file, event names and hook-entry shape, from its documentation. Paths are read on every call,
// so environment overrides set after loading this module (as the tests do) are respected.
const AGENTS = {
  claude: {
    name: 'Claude Code',
    file: () => process.env.CLAUDE_SETTINGS || path.join(home, '.claude', 'settings.json'),
    guard: { event: 'PreToolUse', matcher: 'Bash|Read|Edit|MultiEdit|Write|NotebookEdit|Grep' }, // file tools too: the security check reads their paths
    skill: { event: 'PreSkillShellCommand', matcher: 'Bash' }, // commands written into a skill: they run while it loads, and PreToolUse isn't called for them
    prompt: { event: 'UserPromptSubmit' },
    entry: (command, kind) => ({ type: 'command', command, timeout: kind === 'guard' ? GUARD_WAIT : 5 }), // seconds
    statusLine: true,
    done: 'They apply to new Claude sessions.',
  },
  codex: {
    name: 'Codex',
    file: () => process.env.CODEX_HOOKS || path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json'),
    guard: { event: 'PreToolUse', matcher: 'Bash|apply_patch' },
    prompt: { event: 'UserPromptSubmit' },
    entry: (command, kind) => ({ type: 'command', command, timeout: kind === 'guard' ? GUARD_WAIT : 5 }), // seconds
    done: 'Codex runs new hooks only after you trust them: open Codex and run /hooks.',
  },
  gemini: {
    name: 'Gemini CLI',
    file: () => process.env.GEMINI_SETTINGS || path.join(home, '.gemini', 'settings.json'),
    guard: { event: 'BeforeTool', matcher: 'run_shell_command|read_file|read_many_files|write_file|replace|search_file_content' },
    prompt: { event: 'BeforeAgent' },
    entry: (command, kind) => ({ name: `brynfort-${kind}`, type: 'command', command, timeout: (kind === 'guard' ? GUARD_WAIT : 5) * 1000 }), // milliseconds
    done: 'They apply to new Gemini CLI sessions (see /hooks panel).',
  },
  // cursor.com/docs/hooks, read 1 January 2027. Its hooks stand in the list directly, without a group around them.
  // beforeShellExecution can ask the person; preToolUse takes "ask" but doesn't act on it, so file tools can only be refused.
  // beforeReadFile isn't used: it would hand over the whole file, and the path is enough
  cursor: {
    name: 'Cursor',
    file: () => process.env.CURSOR_HOOKS || path.join(home, '.cursor', 'hooks.json'),
    guard: { event: 'beforeShellExecution' },
    files: { event: 'preToolUse', matcher: 'Read|Write|Delete|Grep' },
    flat: true,
    entry: (command) => ({ command, timeout: GUARD_WAIT }), // seconds
    done: 'Cursor loads them by itself; Customize → Hooks shows them.',
  },
};

let PORT = 7777;
// Claude keeps its original commands (no argument); other agents pass their name so Brynfort answers in their format.
// A port other than 7777 adds a DEVMON=... prefix so the scripts reach the right server; a settings folder of its own
// (DEVMON_HOME) adds DEVMON_HOOK_KEY_FILE=..., because the agent doesn't have Brynfort's environment and the hooks need
// the key in that folder to be believed (lib/auth.js).
const q = (f, agent) => (process.env.DEVMON_HOME ? `DEVMON_HOOK_KEY_FILE=${JSON.stringify(path.join(process.env.DEVMON_HOME, 'hook-key'))} ` : '')
  + (PORT !== 7777 ? `DEVMON=http://127.0.0.1:${PORT} ` : '') + JSON.stringify(path.join(DIR, f)) + (agent && agent !== 'claude' ? ` ${agent}` : '');
// ours = this folder's scripts, or Brynfort's scripts from any other install (a clone named devmon* or brynfort*, ~/.brynfort/app, ~/.devmon/app, a global npm or npx copy)
const ours = (cmd) => typeof cmd === 'string' && /claude\/(statusline|pretool|prompt)\.sh"?( \w+)?$/.test(cmd) &&
  (cmd.includes(DIR) || /(?:devmon|brynfort)[^/"]*\/(app\/)?claude\/(statusline|pretool|prompt)\.sh/.test(cmd));

// a matcher covers ours when it is '*' or empty (every tool), or lists at least every tool ours does
const covers = (m, ours) => m === '*' || m === '' || m == null || ours.split('|').every((t) => String(m).split('|').includes(t));
const entriesOf = (m) => (m?.hooks ? m.hooks : m?.command ? [m] : []); // a group's hooks, or Cursor's hook itself
// the matcher of our current guard entry, if the user widened it by hand (kept when reconnecting)
const ourMatcher = (s, A) => ((s.hooks && s.hooks[(A.files || A.guard).event]) || []).find((m) => entriesOf(m).some((h) => ours(h?.command)))?.matcher;
function install(remove, port, agent = 'claude') {
  const A = AGENTS[agent];
  if (!A) return { ok: false, msg: `Unknown agent "${agent}". Use one of: ${Object.keys(AGENTS).join(', ')}` };
  const FILE = A.file();
  PORT = +port || +process.env.PORT || portFromConfig() || 7777;
  let s = {};
  if (fs.existsSync(FILE)) {
    const text = fs.readFileSync(FILE, 'utf8');
    try { s = JSON.parse(text); } catch { return { ok: false, msg: `${FILE} isn't valid JSON; fix it first.` }; }
    // the .bak is your file before Brynfort: connecting again must not replace it with one that already has our hooks
    if (!fs.existsSync(FILE + '.bak') || !text.split('\n').some((l) => /claude\/(statusline|pretool|prompt)\.sh/.test(l) && (l.includes(DIR) || /(?:devmon|brynfort)[^/"]*\/(app\/)?claude\//.test(l)))) fs.writeFileSync(FILE + '.bak', text, { mode: fs.statSync(FILE).mode & 0o777 });
  }
  s.hooks ||= {};
  if (A.flat) s.version ||= 1;
  const on = A.files || A.guard; // the entry with a matcher
  const keep = ourMatcher(s, A), matcher = keep != null && covers(keep, on.matcher) ? keep : on.matcher;
  const v = A.skill && claudeVersion(), skills = A.skill && (v ? seesSkills(v) : ((s.hooks && s.hooks[A.skill.event]) || []).some((m) => entriesOf(m).some((h) => ours(h?.command)))); // version unknown: as it was
  const events = [A.guard, A.files, A.skill, A.prompt].filter(Boolean).map((x) => x.event);
  // drop our old entries (wherever this folder was), then add the current ones
  for (const ev of events) {
    s.hooks[ev] = A.flat ? (s.hooks[ev] || []).filter((m) => !ours(m?.command)) : (s.hooks[ev] || []).map((m) => ({ ...m, hooks: (m.hooks || []).filter((h) => !ours(h.command)) }))
      .filter((m) => m.hooks.length);
  }
  const otherStatus = A.statusLine && s.statusLine && !ours(s.statusLine.command);
  if (!remove && A.flat) {
    s.hooks[A.guard.event].push(A.entry(q('pretool.sh', agent)));
    s.hooks[A.files.event].push({ ...A.entry(q('pretool.sh', agent)), matcher });
  } else if (!remove) {
    s.hooks[A.guard.event].push({ matcher, hooks: [A.entry(q('pretool.sh', agent), 'guard')] });
    if (skills) s.hooks[A.skill.event].push({ matcher: A.skill.matcher, hooks: [A.entry(q('pretool.sh', agent), 'guard')] });
    s.hooks[A.prompt.event].push({ hooks: [A.entry(q('prompt.sh', agent), 'prompt')] });
    if (A.statusLine && !otherStatus) s.statusLine = { type: 'command', command: q('statusline.sh'), refreshInterval: 10 };
  } else if (A.statusLine && !otherStatus) delete s.statusLine;
  for (const ev of events) if (!s.hooks[ev].length) delete s.hooks[ev];
  if (!Object.keys(s.hooks).length) delete s.hooks;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // whole or not at all, through a link if the file is one (dotfiles), keeping its permissions
  let real = FILE, mode = 0o600; try { real = fs.realpathSync(FILE); mode = fs.statSync(real).mode & 0o777; } catch {}
  const tmp = `${real}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode }); fs.renameSync(tmp, real);
  const note = otherStatus && !remove ? ' Your own status line was kept; Brynfort\'s was not added.' : '';
  return { ok: true, msg: (remove ? `Removed Brynfort from ${A.name}.` : `${A.name} hooks installed. ${A.done}`) + note };
}

// Which of Brynfort's hooks each agent has, and whether the agent looks installed (its settings folder exists)
function status() {
  const out = {};
  for (const [id, A] of Object.entries(AGENTS)) {
    const file = A.file(), on = A.files || A.guard;
    let t = ''; try { t = fs.readFileSync(file, 'utf8'); } catch {}
    const has = (f) => t.split('\n').some((line) => line.includes(`claude/${f}`) && (line.includes(DIR) || /(?:devmon|brynfort)[^/"]*\/(app\/)?claude\//.test(line)));
    // Brynfort scripts this agent runs that no longer exist (e.g. the folder was moved or an npx copy was cleaned up)
    let cmds = [], files = false, skills = false;
    try { const j = JSON.parse(t); files = (j.hooks?.[on.event] || []).some((m) => covers(m.matcher, on.matcher) && entriesOf(m).some((h) => ours(h.command))); skills = !!A.skill && (j.hooks?.[A.skill.event] || []).some((m) => covers(m.matcher, A.skill.matcher) && entriesOf(m).some((h) => ours(h.command))); cmds = [...Object.values(j.hooks || {}).flat().flatMap((m) => entriesOf(m).map((h) => h.command)), j.statusLine && j.statusLine.command]; } catch {}
    const missing = [...new Set(cmds.filter(ours).map((c) => (c.match(/"([^"]+\.sh)"/) || [])[1]).filter(Boolean))].filter((p) => !fs.existsSync(p));
    const v = A.skill && !skills ? claudeVersion() : null;
    out[id] = { name: A.name, present: fs.existsSync(path.dirname(file)), guard: has('pretool.sh'), files, prompt: A.prompt ? has('prompt.sh') : null, // null: its hooks can't do this
      ...(A.skill ? { skills: skills || (!v ? null : seesSkills(v) ? false : 'update') } : {}), // null: can't tell; 'update': Claude Code is too old for it
      ...(A.statusLine ? { statusLine: has('statusline.sh') } : {}), missing };
  }
  return out;
}

// the same config.json the server uses (see STATE_DIR in server.js)
function portFromConfig() {
  const app = path.dirname(DIR);
  const dir = require('../lib/state-dir.js').stateDir(app, process.env, home);
  try { return +JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).port || 0; } catch { return 0; }
}

// every agent that is installed here (has a settings folder); on remove, every agent Brynfort is connected to
function installAll(remove, port) {
  const msgs = Object.entries(status()).filter(([, a]) => (remove ? a.guard || a.prompt || a.statusLine : a.present)).map(([id]) => install(remove, port, id));
  if (!msgs.length) return { ok: true, msg: remove ? 'Brynfort was not connected to any coding agent.' : 'No supported coding agent found (Claude Code, Codex, Gemini CLI, Cursor).' };
  return { ok: msgs.every((r) => r.ok), msg: msgs.map((r) => r.msg).join('\n') };
}

module.exports = install;
module.exports.all = installAll;
module.exports.status = status;
// exactly the commands install() writes, for the check that must not take a look-alike for Brynfort (lib/security/starts.js)
module.exports.commands = (port) => { const was = PORT; PORT = +port || 7777; try { return [q('statusline.sh'), ...Object.entries(AGENTS).flatMap(([a, A]) => [q('pretool.sh', a), ...(A.prompt ? [q('prompt.sh', a)] : [])])]; } finally { PORT = was; } };
module.exports.AGENTS = Object.keys(AGENTS);
module.exports.files = () => Object.fromEntries(Object.entries(AGENTS).map(([id, A]) => [id, A.file()]));
if (require.main === module) {
  const agent = process.argv.slice(2).find((a) => !a.startsWith('-')) || 'claude';
  const remove = process.argv.includes('--remove');
  // disconnecting turns the guard off: a person and their password only (lib/security/authorize.js)
  if (remove) {
    const app = path.dirname(DIR), state = require('../lib/state-dir.js').stateDir(app, process.env, home);
    if (!require('../lib/security/authorize.js').authorize(`disconnect the guard from ${agent}`, state, `agent:${agent}`).ok) process.exit(1);
  }
  const r = agent === 'all' ? installAll(remove) : install(remove, undefined, agent);
  console.log(r.msg); process.exit(r.ok ? 0 : 1);
}
