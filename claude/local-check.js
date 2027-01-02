#!/usr/bin/env node
// The security rules when Brynfort can't be reached: pretool.sh runs this with the tool call on stdin.
// node local-check.js <agent> <state dir> <port>   → the hook's answer on stdout (nothing = carry on)
// It reads the tool call and Brynfort's settings; it never runs the command, and never fails the hook.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { judgeTool, forAgent, incoming } = require('../lib/security/hook.js');
const { redact } = require('../lib/security/secrets.js');

const [caller = 'claude', stateDir = require('../lib/state-dir.js').homeState(), port = '7777'] = process.argv.slice(2);
const data = path.join(stateDir, 'data');
let out = caller === 'gemini' ? '{}' : '';
try {
  const { agent, body, skip } = incoming(caller, JSON.parse(fs.readFileSync(0, 'utf8')), () => !!require('./install-hooks.js').status().cursor.guard);
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(stateDir, 'config.json'), 'utf8')) || {}; } catch {}
  const on = cfg.guardSecurity !== false;
  const r = on && !skip ? judgeTool(body, agent, { home: process.env.DEVMON_SEC_HOME || os.homedir(), port: +port || 7777, stateDir, work: cfg.guardWork !== false }) : null;
  if (r) {
    out = forAgent(agent, 'guard', r.answer);
    // kept for the dashboard: Brynfort adds these to its incident log when it is back (server.js absorbOffline)
    try {
      const f = path.join(data, 'offline-catches.jsonl');
      if (!(fs.existsSync(f) && fs.statSync(f).size > 200000)) fs.appendFileSync(f, JSON.stringify({ t: Date.now(), group: r.group, reason: r.reason, agent, ask: r.ask, tried: redact(r.tried).slice(0, 250) }) + '\n', { mode: 0o600 });
    } catch {}
  } else if (agent === 'claude') {
    // say it once an hour, not on every command; without a decision in it, Claude's own permission rules carry on
    const stamp = path.join(data, 'offline-notice');
    let last = 0; try { last = fs.statSync(stamp).mtimeMs; } catch {}
    if (Date.now() - last > 3600e3) {
      try { fs.writeFileSync(stamp, ''); out = JSON.stringify({ systemMessage: `Brynfort isn't running, so commands aren't held back when memory is low.${on ? ' Its security rules still apply.' : ''} Start it with: brynfort` }); } catch {}
    }
  }
} catch {}
process.stdout.write(out);
