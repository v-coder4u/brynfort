// Turning Brynfort's protection off, from a terminal: only for a person at this computer.
//   1. nothing an AI agent started may do it (caller.js)
//   2. it needs a real terminal
//   3. the operating system asks for your account's password. Brynfort never sees it, and a prompt alone is not proof.
// Every try, allowed or refused, goes into <state>/protection.jsonl (chained like the incident log).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const C = require('./caller.js');
const INC = require('./incidents.js');

const LINUX = process.platform === 'linux';
const logFile = (stateDir) => path.join(stateDir, 'protection.jsonl');
// scope: what the yes covers, and nothing else: 'rules' (the security check), 'agent:claude' (disconnecting that agent; agent:all) or 'all' (uninstall)
function record(stateDir, { what, ok, by, why, scope }) {
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    return INC.add(logFile(stateDir), { category: 'protection', source: 'cli', severity: ok ? 'info' : by ? 'high' : 'low', title: what, key: ok ? 'allowed' : 'refused', rule: scope,
      action: ok ? 'allowed: you gave your password' : `refused: ${why}`, evidence: by ? [`asked by ${by}`] : [] });
  } catch { return null; }
}

// what the checks read; tests replace these
const system = {
  env: () => process.env,
  tree: () => { const r = spawnSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 2 ** 26 }); return r.status === 0 ? C.parseTree(r.stdout) : new Map(); },
  pid: () => process.pid,
  tty: () => !!(process.stdin.isTTY && process.stdout.isTTY),
  // the system's own password check, by full path and for the account this runs as (never $USER)
  password: () => {
    const user = os.userInfo().username;
    const [cmd, args] = LINUX ? ['/bin/su', [user, '-c', 'true']] : ['/usr/bin/dscl', ['/Search', '-authonly', user]];
    if (!fs.existsSync(cmd)) return { ok: false, missing: true };
    return { ok: spawnSync(cmd, args, { stdio: 'inherit' }).status === 0 };
  },
  root: () => process.getuid && process.getuid() === 0,
  say: (s) => console.error(s),
};

const BY_HAND = `To do it by hand instead:
  1. Remove the entries that name brynfort or devmon "claude/pretool.sh", "prompt.sh" and "statusline.sh" from
     ~/.claude/settings.json, ~/.codex/hooks.json, ~/.gemini/settings.json and ~/.cursor/hooks.json
  2. ${LINUX ? 'systemctl --user disable --now devmon.service' : 'launchctl bootout gui/$(id -u)/local.devmon.server; launchctl bootout gui/$(id -u)/local.devmon.bar'}
  3. ${LINUX ? 'rm ~/.config/systemd/user/devmon.service' : 'rm ~/Library/LaunchAgents/local.devmon.server.plist ~/Library/LaunchAgents/local.devmon.bar.plist'}`;

// what: "uninstall Brynfort", … ; scope: see record() → { ok } or { ok: false, why }
function authorize(what, stateDir, scope, s = system) {
  const no = (why, by, tell) => { record(stateDir, { what, ok: false, by, why, scope }); s.say(`Brynfort: not done. ${tell}`); return { ok: false, why }; };
  const known = C.agentInEnv(s.env()), who = known ? { agent: known } : C.whoStarted(s.tree(), s.pid());
  if (who.agent) return no('an AI agent asked', who.agent, `This turns protection off, and ${who.agent} started it. Run it yourself, in your own terminal.`);
  if (who.unknown) return no('could not tell who asked', null, `Brynfort couldn't tell which program started this, so it can't be sure it was you.\n${BY_HAND}`);
  if (!s.tty()) return no('no terminal', null, `This turns protection off, so it needs you at a terminal to give your password.\n${BY_HAND}`);
  if (s.root()) { record(stateDir, { what, ok: true, scope }); return { ok: true }; } // root can do anything here already
  s.say(`To ${what}, enter the password you log in to this computer with. The system checks it; Brynfort doesn't see it.`);
  const p = s.password();
  if (!p.ok) return no(p.missing ? 'no password check on this system' : 'wrong or no password', null, `The password wasn't accepted.\n${BY_HAND}`);
  record(stateDir, { what, ok: true, scope });
  return { ok: true };
}
// does this entry's yes cover that change? change: 'rules' or 'agent:<id>'
const covers = (e, change) => e.key === 'allowed' && (e.rule === 'all' || e.rule === change || (e.rule === 'agent:all' && change.startsWith('agent:')));
// newest first, also when two were written in the same millisecond
const entries = (stateDir) => INC.list(logFile(stateDir)); // the last one written first
module.exports = { authorize, record, covers, entries, logFile, BY_HAND, system };

// for uninstall.sh: node authorize.js "<what>" <state dir>
if (require.main === module) process.exit(authorize(process.argv[2] || 'turn protection off', process.argv[3] || require('../state-dir.js').homeState(), 'all').ok ? 0 : 1);
