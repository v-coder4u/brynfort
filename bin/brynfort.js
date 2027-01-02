#!/usr/bin/env node
// brynfort          start Brynfort in the background (if needed) and open the dashboard
// brynfort run        run the server in this terminal
// brynfort install    start at login + menu-bar icon (+ hooks for the coding agents you have)
// brynfort uninstall  undo install (asks for your password; --manual prints the steps instead)
// brynfort protection [on|off]   the security check for coding agents: show it, or turn it on or off (off asks for your password)
// brynfort hooks [claude|codex|gemini|cursor|all]   connect a coding agent (default claude; add --remove to disconnect: asks for your password)
// brynfort status [--json]            memory, dev servers and agent sessions in the terminal
// brynfort guard [--check] -- <cmd>   run <cmd> only if it isn't risky and memory allows (exit 2 if held back; --force skips the memory check only)
// brynfort doctor [--json]            check the setup and say what to fix
// brynfort security status | scan (--file P | --folder P | --downloads | --apps | --quick | --full) [--json]
//                 | incidents [--all] [--json] | incident <id> reviewed|false-positive|ignored|resolved [reason]
//                 | quarantine list | quarantine add <incident-id> | quarantine restore <id>
//                 | skip [list | add P | remove P] | trust-developer <incident-id> | trust-developer --remove <team>
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, execFileSync } = require('child_process');

const APP = path.resolve(__dirname, '..');
const STATE = require('../lib/state-dir.js').stateDir(APP);
const PORT = +process.env.PORT || (() => { try { return +JSON.parse(fs.readFileSync(path.join(STATE, 'config.json'), 'utf8')).port; } catch { return 0; } })() || 7777;
const URL = `http://localhost:${PORT}`;

const LINUX = process.platform === 'linux';
if (process.platform !== 'darwin' && !LINUX) { console.error('Brynfort runs on macOS and Linux.'); process.exit(1); }
const UNIT = path.join(os.homedir(), '.config', 'systemd', 'user', 'devmon.service');

// Linux: a systemd user service instead of the macOS LaunchAgent + menu-bar icon
async function linuxInstall() {
  const INST = require(path.join(APP, 'lib', 'instance.js'));
  if (!INST.lock(STATE, process.pid)) { console.error('Another Brynfort install is running. Wait for it to finish.'); process.exitCode = 1; return; }
  process.on('exit', () => INST.unlock(STATE, process.pid));
  const app = persistentApp(), lin = require(path.join(app, 'lib', 'linux.js'));
  fs.mkdirSync(path.join(STATE, 'logs'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(UNIT), { recursive: true });
  fs.writeFileSync(UNIT, lin.systemdUnit(process.execPath, path.join(app, 'server.js'), STATE));
  const version = require(path.join(app, 'package.json')).version;
  const r = await lin.startUnit({
    systemctl: (args) => execFileSync('systemctl', ['--user', ...args], { stdio: 'inherit' }),
    running: async () => { try { return (await Promise.race([api('/api/stats'), new Promise((res) => setTimeout(res, 3000))]))?.version || 'starting'; } catch (e) { return e.code === 'not-devmon' ? 'other' : null; } },
    // asked only after running() proved it is Brynfort; one listener, and yours, or nothing is stopped
    pids: () => { const m = INST.system(PORT, STATE), l = m.listeners(), w = l.length === 1 ? m.who(l[0]) : null; return w && w.uid === m.uid ? l : []; },
    kill: (pid) => process.kill(pid, 'SIGTERM'),
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  }, version);
  if (!r.ok) {
    console.error(r.why === 'other' ? `Installed, but another program is using port ${PORT}, so Brynfort can't start. Find it with: ss -Htlnp 'sport = :${PORT}'`
      : r.why === 'old' ? 'Installed, but an older Brynfort is still running. Quit it, then run: systemctl --user restart devmon.service'
      : 'Installed, but Brynfort is not answering yet. See why with: systemctl --user status devmon.service');
    process.exitCode = 1; return;
  }
  console.log(`Brynfort ${version} is running.`);
  await require(path.join(app, 'lib', 'consent.js')).fromInstaller(require(path.join(app, 'claude', 'install-hooks.js')), PORT);
  console.log('Done. Brynfort starts at login (the menu-bar icon and browser tabs are macOS-only).');
  // the plain URL would open on the lock screen: `brynfort` signs the browser in
  console.log(`To open it, run: ${APP.includes(`${path.sep}_npx${path.sep}`) ? 'npx brynfort' : 'brynfort'}`);
}
function linuxUninstall() {
  try { execFileSync('systemctl', ['--user', 'disable', '--now', 'devmon.service'], { stdio: 'inherit' }); } catch {}
  fs.rmSync(UNIT, { force: true });
  try { execFileSync('systemctl', ['--user', 'daemon-reload']); } catch {}
  console.log(require(path.join(APP, 'claude', 'install-hooks.js')).all(true).msg);
  console.log('Brynfort will no longer start at login.');
}

const listening = () => new Promise((res) => {
  const s = net.connect(PORT, '127.0.0.1', () => { s.end(); res(true); });
  s.on('error', () => res(false));
});

// npx runs from a temporary cache that npm may delete, so anything that must last (login items, Claude hooks) uses a copy in the settings folder (~/.brynfort/app).
function persistentApp() {
  if (!APP.includes(`${path.sep}_npx${path.sep}`)) return APP;
  const dest = path.join(STATE, 'app');
  require(path.join(APP, 'lib', 'instance.js')).swapIn(dest, (to) => {
    for (const f of ['server.js', 'index.html', 'install.sh', 'uninstall.sh', 'start.sh', 'package.json', 'LICENSE', 'bin', 'lib', 'claude', 'menubar'])
      if (fs.existsSync(path.join(APP, f))) fs.cpSync(path.join(APP, f), path.join(to, f), { recursive: true });
  });
  console.log(`Copied Brynfort to ${dest}`);
  return dest;
}

// ---------- brynfort status / brynfort guard: the dashboard's data for terminals, scripts and any tool without hooks ----------
// every call is signed with Brynfort's key and its answer checked for Brynfort's proof (lib/auth.js), so a program that took
// the port while Brynfort was down can't answer for it
const call = require(path.join(APP, 'lib', 'auth.js')).client(STATE, PORT);
const api = async (p, body) => {
  const r = await call(p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-DevMon': '1' }, body: JSON.stringify(body) });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
};
const why = (e) => (e.code === 'no-key' ? `Brynfort's key isn't in ${path.join(STATE, 'token')}: start Brynfort (it makes one), or set DEVMON_HOME to the folder it runs with.`
  : e.code === 'not-devmon' ? `Something other than Brynfort is answering on port ${PORT}. Find it with: lsof -nP -iTCP:${PORT} -sTCP:LISTEN`
  : e.code === 'locked' ? `Brynfort refused this terminal's key (${path.join(STATE, 'token')}). Was it started with another DEVMON_HOME? Restart it.`
  : `Brynfort isn't running (${URL}). Start it with: brynfort`);
const size = (b) => b >= 2 ** 30 ? (b / 2 ** 30).toFixed(1) + ' GB' : Math.round(b / 2 ** 20) + ' MB';

async function status(json) {
  let s;
  try { s = await api('/api/stats'); } catch (e) { console.error(why(e)); process.exit(1); }
  const th = s.thresholds, f = s.forecast || {}, m = s.mem;
  const lvl = m.freePct < th.criticalFreePct || (f.minutesLeft != null && f.minutesLeft < th.criticalMinutes) ? 'critical'
    : m.freePct < th.warnFreePct || (f.minutesLeft != null && f.minutesLeft < th.warnMinutes) ? 'tight' : 'ok';
  const servers = [...s.services.filter((v) => v.running), ...s.detected].map((v) => ({ name: v.name, port: (v.ports || [v.port]).filter(Boolean).join(','), memory: v.rss || 0 }));
  const sessions = [...s.claude.map((c) => ({ ...c, agent: 'Claude Code' })), ...(s.agents || [])].map((c) => ({ agent: c.agent, pid: c.pid, folder: c.cwd, memory: c.rss, idleMin: c.idleMin }));
  if (json) {
    console.log(JSON.stringify({ level: lvl, freePct: m.freePct, used: m.used, total: m.total, minutesLeft: f.minutesLeft ?? null, servers, sessions, groups: s.groups.slice(0, 8).map((g) => ({ name: g.name, memory: g.rss, count: g.count })) }, null, 2));
    return;
  }
  const col = process.stdout.isTTY ? (n, t) => `\x1b[${n}m${t}\x1b[0m` : (n, t) => t;
  const lc = lvl === 'ok' ? 32 : lvl === 'tight' ? 33 : 31;
  // the dashboard's one memory number: available (what apps can still get), never a separate "used" that disagrees
  const avail = m.freePct >= 0 ? m.total * m.freePct / 100 : m.total - m.used;
  console.log(`${col(lc, '●')} Memory ${col(1, lvl)}: ${m.freePct >= 0 ? `${m.freePct}% available · ` : ''}${size(avail)} of ${size(m.total)}${f.minutesLeft != null ? col(31, ` · runs out in ~${Math.round(f.minutesLeft)} min`) : ''}`);
  console.log(`  Top: ${s.groups.filter((g) => !/ \+ other apps$/.test(g.name)).slice(0, 5).map((g) => `${g.name} ${size(g.rss)}`).join(' · ')}`);
  console.log(servers.length ? `  Servers: ${servers.map((v) => `${v.name}${v.port ? ' :' + v.port : ''} ${size(v.memory)}`).join(' · ')}` : '  Servers: none running');
  if (sessions.length) console.log(`  Agents: ${sessions.map((c) => `${c.agent} ${size(c.memory)}${c.idleMin >= 20 ? ` (idle ${c.idleMin} min)` : ''}`).join(' · ')}`);
  console.log(`  ${URL}`);
}

// the agent guard's rules (lib/security/agent.js, pure) without the server; null = nothing risky, or the user turned them off
function localSecurity(command) {
  let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(STATE, 'config.json'), 'utf8')) || {}; } catch {}
  if (cfg.guardSecurity === false) return null;
  const HOOK = require(path.join(APP, 'lib', 'security', 'hook.js'));
  const r = require(path.join(APP, 'lib', 'security', 'agent.js')).checkAction({ tool: undefined, command, paths: [], real: (p) => HOOK.realInHome(p, os.homedir()), read: HOOK.readScript, home: os.homedir(), port: PORT, stateDir: STATE, work: cfg.guardWork !== false, root: HOOK.projectOf(process.cwd(), os.homedir()), cwd: process.cwd() });
  return r ? `Brynfort: this command ${require(path.join(APP, 'lib', 'security', 'secrets.js')).redact(r.reason)}. Not run.${r.tip ? ` ${require(path.join(APP, 'lib', 'security', 'secrets.js')).redact(r.tip)}.` : ''} If you meant it, run it yourself without brynfort guard; --force skips only the memory check.` : null;
}

// brynfort guard [--check] [--force] -- <command...>: exit 2 with the reason when it's risky (always checked, even when
// Brynfort is off) or memory is too low for it (needs Brynfort running; --force skips this part); otherwise run it
async function guard(args) {
  const i = args.indexOf('--');
  const opts = i < 0 ? args.filter((a) => a.startsWith('--')) : args.slice(0, i);
  const argv = i < 0 ? args.filter((a) => !a.startsWith('--')) : args.slice(i + 1);
  if (!argv.length) { console.error('Usage: brynfort guard [--check] [--force] -- <command> [args...]'); process.exit(64); }
  // several words keep their borders: git commit -m "a; b" is one command, not two
  const command = argv.length === 1 ? argv[0] : require(path.join(APP, 'lib', 'security', 'hook.js')).quoted(argv);
  // The security rules are checked here, on this machine, every time: with --force, and when Brynfort isn't running or
  // something else holds its port. A guard that runs whatever it's given when the server can't be reached would run
  // `rm -rf ~/Library` the moment Brynfort is down. Only the memory check below needs the server, and only it fails open.
  const sec = localSecurity(command);
  if (sec) { console.error(sec); process.exit(2); }
  if (!opts.includes('--force')) {
    let d = null;
    try { d = await api('/api/claude/pretool?agent=cli', { tool_input: { command } }); } catch { /* Brynfort not running, or not really Brynfort: the memory check can't run */ }
    const reason = d && d.hookSpecificOutput && d.hookSpecificOutput.permissionDecision === 'deny' && d.hookSpecificOutput.permissionDecisionReason;
    if (reason) { console.error(reason); process.exit(2); }
  }
  if (opts.includes('--check')) process.exit(0);
  // one argument = a shell command line ("npm run build && npm test"); several = run as given
  const child = argv.length === 1 ? spawn(argv[0], { stdio: 'inherit', shell: true }) : spawn(argv[0], argv.slice(1), { stdio: 'inherit' });
  child.on('error', (e) => { console.error(e.message); process.exit(127); });
  child.on('exit', (code, sig) => process.exit(sig ? 128 + (os.constants.signals[sig] || 1) : code));
}

// ---------- brynfort security: the file scanner, incidents and quarantine from a terminal ----------
// names come from scanned files and archives: control characters would let them drive the terminal (erase lines, set the clipboard)
const plain = (s) => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f]/g, '?');
const home = os.homedir(), short = (p) => plain(p && p.startsWith(home + '/') ? '~' + p.slice(home.length) : p);
const when = (t) => (t ? new Date(t).toLocaleString() : 'never');
const SEV_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
async function security(args) {
  const [sub, ...rest] = args, json = rest.includes('--json');
  const usage = (msg) => { if (msg) console.error(msg); console.error('Usage: brynfort security status | scan (--file PATH | --folder PATH | --downloads | --apps | --quick | --full) [--json] | incidents [--all] [--json] | incident ID ACTION [reason] | quarantine list | quarantine add INCIDENT | quarantine restore ID | skip [list | add PATH | remove PATH] | trust-developer INCIDENT | trust-developer --remove TEAM'); process.exit(2); };
  let ping; try { ping = await api('/api/security/scan-files'); } catch (e) { console.error(why(e)); process.exit(2); }
  if (sub === 'scan') {
    const flags = { '--file': 'file', '--folder': 'folder', '--downloads': 'downloads', '--apps': 'apps', '--quick': 'quick', '--full': 'full' };
    const flag = rest.find((a) => flags[a]); if (!flag) usage('Say what to scan.');
    const kind = flags[flag], p = ['file', 'folder'].includes(kind) ? rest[rest.indexOf(flag) + 1] : undefined;
    if (['file', 'folder'].includes(kind) && (!p || p.startsWith('--'))) usage(`${flag} needs a path.`);
    const r = await api('/api/security/scan-files', { kind, path: p ? path.resolve(p) : undefined });
    if (!r.ok) { console.error(plain(r.msg)); process.exit(2); }
    let v;
    for (;;) {
      await new Promise((res) => setTimeout(res, 400));
      v = (await api('/api/security/scan-files')).job;
      if (v && v.id === r.job && v.status !== 'running') break;
      if (!json && process.stderr.isTTY && v) process.stderr.write(`\r\x1b[KScanned ${v.scanned} of ${v.files} files${v.current ? `: ${v.current.slice(-60)}` : ''}`);
    }
    if (!json && process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    if (json) console.log(JSON.stringify(v, null, 2));
    else {
      const found = [...v.found].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity));
      for (const f of found) {
        console.log(`${f.severity.toUpperCase().padEnd(8)} ${short(f.path)}${f.member ? ` ▸ ${plain(f.member)}` : ''}  ${plain(f.rule)}`);
        console.log(`         ${plain(f.title)}`);
        for (const e of f.evidence.slice(0, 3)) console.log(`         · ${plain(e)}`);
        if (f.incident) console.log(`         incident ${f.incident}: ${f.cantMove ? plain(f.cantMove) : `brynfort security quarantine add ${f.incident}`}`);
      }
      const secs = ((v.endedAt - v.startedAt) / 1000).toFixed(1);
      console.log(`${found.length ? `Found ${found.length} thing${found.length > 1 ? 's' : ''} to look at${v.foundMore ? `, and ${v.foundMore} more in the incident history` : ''}.` : 'Nothing found.'} Checked ${v.scanned} file${v.scanned === 1 ? '' : 's'} (${v.scanned - (v.cached || 0)} read now, ${v.cached || 0} unchanged since an earlier scan) and skipped ${v.skipped} by type in ${secs} s${v.status === 'cancelled' ? '; the scan was cancelled' : ''}.`);
      const p = v.partly || {}, PART = { closed: `disk image${p.closed === 1 ? ' or archive' : 's or archives'} of a kind Brynfort can't open`, inside: "with something inside it couldn't look at", big: 'so big that only the start was searched' };
      for (const k of Object.keys(PART)) if (p[k]) { const eg = (v.partlyList || []).find((x) => x.why === k); console.log(`Only in part: ${p[k]} ${PART[k]}${eg ? `, e.g. ${plain(eg.path)}` : ''}.`); }
      if (v.errorCount) console.log(`${v.errorCount} couldn't be read, e.g. ${short(v.errors[0].path)}: ${plain(v.errors[0].error)}`);
      if (v.notChecked) console.log(`Not checked: ${plain(v.notChecked)}.`);
    }
    process.exit(v.found.length ? 1 : 0);
  }
  if (sub === 'incidents') {
    const v = await api('/api/security/incidents'), items = rest.includes('--all') ? v.items : v.items.filter((i) => i.status === 'open');
    const more = rest.includes('--all') ? v.total - v.items.length : v.open - items.length; // the server sends the newest 500
    if (more > 0) console.error(`${more} older ${rest.includes('--all') ? '' : 'open '}incident${more === 1 ? ' is' : 's are'} not listed here. Open Brynfort → Security to see what still needs a look.`);
    if (json) { console.log(JSON.stringify({ ...v, items }, null, 2)); return; }
    if (!items.length) console.log(rest.includes('--all') ? 'No incidents yet.' : 'No open incidents. (--all shows reviewed and closed ones too.)');
    for (const i of items) console.log(`${i.id}  ${when(i.at)}  ${i.severity.padEnd(8)} ${i.status.padEnd(14)} ${plain(i.rule || i.category)}  ${short(i.path) || ''}`);
    if (!v.chain.ok) console.log(`Warning: the incident log was changed outside Brynfort (line ${v.chain.brokenAt}).`);
    return;
  }
  if (sub === 'incident') {
    const [id, action, ...why] = rest.filter((a) => a !== '--json'); if (!id || !action) usage();
    const r = await api('/api/security/incident', { id, action, reason: why.join(' ') }); console.log(plain(r.msg)); process.exit(r.ok ? 0 : 1);
  }
  if (sub === 'skip') {
    const [what, p] = rest.filter((a) => a !== '--json');
    if (!what || what === 'list') {
      const x = ping.exclusions;
      if (json) { console.log(JSON.stringify(x, null, 2)); return; }
      console.log(x.skip.length ? `Skipped by automatic scans:\n${x.skip.map((s) => `  ${plain(s)}`).join('\n')}` : 'Automatic scans skip nothing you chose.');
      if (x.devs.length) console.log(`Trusted developers:\n${x.devs.map((d) => `  ${plain(d.name)} (${d.team})`).join('\n')}`);
      if (x.files) console.log(`${x.files} file${x.files === 1 ? '' : 's'} marked "not a problem".`);
      return;
    }
    if ((what === 'add' || what === 'remove') && p) { const r = await api('/api/security/scan-skip', { path: p.startsWith('~') ? p : path.resolve(p), remove: what === 'remove' }); console.log(plain(r.msg)); process.exit(r.ok ? 0 : 1); }
    usage();
  }
  if (sub === 'trust-developer') {
    const i = rest.indexOf('--remove'), r = i >= 0 ? await api('/api/security/trust-developer', { remove: rest[i + 1] }) : rest[0] ? await api('/api/security/trust-developer', { id: rest[0] }) : usage();
    console.log(plain(r.msg)); process.exit(r.ok ? 0 : 1);
  }
  if (sub === 'quarantine') {
    const [what, id] = rest;
    if (what === 'list' || !what) {
      const q = (await api('/api/security')).quarantine;
      if (json) { console.log(JSON.stringify(q, null, 2)); return; }
      if (!q.length) console.log('Quarantine is empty.');
      for (const r of q) console.log(`${r.qid}  ${when(r.at)}  ${short(r.from)}${r.rule ? `  (${plain(r.rule)})` : ''}`);
      return;
    }
    if (what === 'add' && id) { const r = await api('/api/security/quarantine-file', { id }); console.log(plain(r.msg)); process.exit(r.ok ? 0 : 1); }
    if (what === 'restore' && id) { const r = await api('/api/security/restore', { qid: id }); console.log(plain(r.msg)); process.exit(r.ok ? 0 : 1); }
    usage();
  }
  if (sub === 'status' || !sub) {
    const [inc, sec, cfg] = await Promise.all([api('/api/security/incidents'), api('/api/security'), api('/api/config')]);
    const j = ping.job, e = ping.engine;
    const rows = [
      ['On-demand file scanning', `active (rules ${e.version}: ${e.rules} rules, ${e.hashes} known-bad hash${e.hashes === 1 ? '' : 'es'})`],
      ['Real-time file protection', 'not available (needs the optional helper planned for a later release)'],
      ['Coding-agent guard', cfg.guardSecurity === false ? 'off' : 'on'],
      ['Rule updates', 'off: bundled rules only, no internet'],
      ['Last file scan', j ? `${j.kind}, ${when(j.endedAt || j.startedAt)}, ${j.status}, ${j.found.length} found` : 'never'],
      ['Open incidents', `${inc.open} (of ${inc.total})`],
      ['Incident log', inc.chain.ok ? 'intact' : `changed outside Brynfort at line ${inc.chain.brokenAt}`],
      ['Quarantine', `${sec.quarantine.length} item${sec.quarantine.length === 1 ? '' : 's'}`],
    ];
    if (json) console.log(JSON.stringify(Object.fromEntries(rows), null, 2));
    else for (const [k, v] of rows) console.log(`${k.padEnd(27)} ${v}`);
    return;
  }
  usage();
}

const AUTHORIZE = require(path.join(APP, 'lib', 'security', 'authorize.js'));
// the security check for coding agents. Turning it off takes a person's password; the change goes through Brynfort when
// it runs (it keeps the settings in memory), else into config.json.
async function protection(to) {
  const file = path.join(STATE, 'config.json'), read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  if (to !== 'on' && to !== 'off') {
    console.log(`The security check for coding agents is ${read().guardSecurity === false ? 'off' : 'on'}.`);
    for (const e of AUTHORIZE.entries(STATE).slice(0, 5)) console.log(`  ${new Date(e.at).toLocaleString()}  ${e.title}: ${e.action}${(e.evidence || []).length ? ` (${e.evidence.join(', ')})` : ''}`);
    return;
  }
  if (to === 'off' && !AUTHORIZE.authorize('turn the security check off', STATE, 'rules').ok) process.exit(1);
  let r = null; try { r = await api('/api/security/protection', { on: to === 'on' }); } catch {}
  if (!r) {
    if (await listening()) { console.error(`Something is on port ${PORT} and didn't answer as Brynfort, so nothing was changed.`); process.exit(1); }
    const c = { ...read(), guardSecurity: to === 'on' }, tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(STATE, { recursive: true, mode: 0o700 }); fs.writeFileSync(tmp, JSON.stringify(c, null, 2), { mode: 0o600 }); fs.renameSync(tmp, file);
    r = { ok: true, msg: `The security check is ${to}.` };
  }
  console.log(r.msg); process.exit(r.ok ? 0 : 1);
}

async function main() {
  const [cmd = 'start', ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'start': {
      if (!(await listening())) {
        fs.mkdirSync(path.join(STATE, 'logs'), { recursive: true, mode: 0o700 });
        const out = fs.openSync(path.join(STATE, 'logs', 'server.log'), 'a');
        spawn(process.execPath, [path.join(APP, 'server.js')], { detached: true, stdio: ['ignore', out, out] }).unref();
        for (let i = 0; i < 30 && !(await listening()); i++) await new Promise((r) => setTimeout(r, 200));
      }
      // A one-time code signs this browser in. It goes into a private page that forwards to the dashboard, and only that
      // file's name is passed to the browser: a code on the command line could be read and used first by another account.
      let target = URL, page = null;
      try {
        const c = await api('/api/login-code', {});
        if (c && /^[0-9a-f]{32}$/.test(c.code)) {
          page = path.join(STATE, `open-${process.pid}-${Date.now()}.html`);
          const to = `${URL}/#login=${c.code}`;
          fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${to}"><title>Brynfort</title><script>location.replace(${JSON.stringify(to)})</script>`, { mode: 0o600, flag: 'wx' });
          target = page;
        }
      } catch (e) { if (e.code === 'not-devmon') { console.error(why(e)); process.exit(1); } }
      console.log(`Brynfort → ${URL}`);
      const opener = spawn(process.env.DEVMON_OPENER || (LINUX ? 'xdg-open' : 'open'), [target], { stdio: 'ignore' });
      opener.on('error', () => {});
      if (page) { await new Promise((r) => { opener.on('exit', r); opener.on('error', r); }); await new Promise((r) => setTimeout(r, 3000)); try { fs.unlinkSync(page); } catch {} } // the browser has read it by now
      break;
    }
    case 'run': require(path.join(APP, 'server.js')).start(); break;
    case 'install':
      if (LINUX) { await linuxInstall(); break; }
      { // under npx the app is copied into place first, so look at the port before that (install.sh looks again)
        const INST = require(path.join(APP, 'lib', 'instance.js')), look = await INST.stopOwn(INST.system(PORT, STATE), { check: true });
        if (!look.ok) { console.error(INST.explain(look, PORT)); process.exit(3); }
        if (!INST.lock(STATE, process.pid)) { console.error('Another Brynfort install is running. Wait for it to finish.'); process.exit(4); }
        process.on('exit', () => INST.unlock(STATE, process.pid));
        const r = require('child_process').spawnSync('/bin/sh', [path.join(persistentApp(), 'install.sh')], { stdio: 'inherit', env: { ...process.env, DEVMON_INSTALL_PID: String(process.pid) } });
        process.exitCode = r.status ?? 1;
      }
      break;
    case 'uninstall':
      if (args.includes('--manual')) { console.log(AUTHORIZE.BY_HAND); break; }
      if (LINUX) { if (!AUTHORIZE.authorize('uninstall Brynfort', STATE, 'all').ok) process.exit(1); linuxUninstall(); } else process.exitCode = require('child_process').spawnSync('/bin/sh', [path.join(APP, 'uninstall.sh')], { stdio: 'inherit' }).status ?? 1;
      break;
    case 'hooks': {
      const remove = args.includes('--remove'), agent = args.find((a) => !a.startsWith('-')) || 'claude';
      if (remove && !AUTHORIZE.authorize(`disconnect the guard from ${agent}`, STATE, `agent:${agent}`).ok) process.exit(1);
      const ih = require(path.join(remove ? APP : persistentApp(), 'claude', 'install-hooks.js'));
      const r = agent === 'all' ? ih.all(remove) : ih(remove, undefined, agent);
      console.log(r.msg); process.exit(r.ok ? 0 : 1);
    }
    case 'protection': return protection(args[0]);
    case 'status': return status(args.includes('--json'));
    case 'guard': return guard(args);
    case 'security': return security(args);
    case 'doctor': {
      const doc = require(path.join(APP, 'lib', 'doctor.js'));
      const list = await doc.checks({ stateDir: STATE, port: PORT, appDir: APP, hooksStatus: require(path.join(APP, 'claude', 'install-hooks.js')).status() });
      console.log(args.includes('--json') ? JSON.stringify(list, null, 2) : doc.print(list));
      process.exit(list.some((x) => x.level === 'fail') ? 1 : 0);
    }
    default:
      console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
