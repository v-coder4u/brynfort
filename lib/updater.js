// One-click update. The server starts this file as a process of its own (`node lib/updater.js '<job>'`), because
// updating stops the server. It installs exactly the version the update check found, never one named by a request.
// How depends on how this copy was installed:
//   restart  the newer version is already in the folder: only the running copy is old
//   copy     ~/.brynfort/app (or ~/.devmon/app), made by `npx brynfort install`: the same command again, with the new version
//   global   npm install -g
//   git      a clone: fast-forward to the release, only on a clean main
// Anything else gets the command to run by hand. Only Node's own modules, loaded at the top: the folder is replaced meanwhile.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PKG = 'brynfort';
const isVersion = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v);
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const versionIn = (app) => { try { const v = JSON.parse(read(path.join(app, 'package.json'))).version; return isVersion(v) ? v : null; } catch { return null; } };
const statusFile = (state) => path.join(state, 'update.json');
const logFile = (state) => path.join(state, 'logs', 'update.log');

function which(cmd, PATH) {
  for (const d of String(PATH || '').split(':')) { if (!path.isAbsolute(d)) continue; const f = path.join(d, cmd); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch {} }
  return null;
}
const writable = (p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } };

// does this copy start at login? Then its own installer finishes the update (it rebuilds the menu-bar icon and restarts Brynfort)
function atLogin(app, home, platform) {
  const t = platform === 'linux' ? read(path.join(home, '.config/systemd/user/devmon.service')) : read(path.join(home, 'Library/LaunchAgents/local.devmon.server.plist'));
  return [app, real(app)].some((a) => t.includes(platform === 'linux' ? ` ${a}/server.js\n` : `<string>${a}/server.js</string>`));
}

function kindOf(app, state) {
  const a = real(app);
  if (fs.existsSync(path.join(a, '.git'))) return 'git';
  if (a === real(path.join(state, 'app'))) return 'copy';
  if (a.split(path.sep).slice(-3).join('/') === `lib/node_modules/${PKG}`) return 'global';
  return 'other';
}

// → { ok: true, how, version, login } or { ok: false, why, command }
// h: { app, state, home, platform, running, latest, path, git(args) → { ok, out } }
function plan(h) {
  const disk = versionIn(h.app), login = atLogin(h.app, h.home, h.platform);
  if (disk && newer(disk, h.running) && !(h.latest && newer(h.latest, disk))) return { ok: true, how: 'restart', version: disk, login };
  if (!isVersion(h.latest) || !newer(h.latest, h.running)) return { ok: false, why: 'You already have the newest version.', command: '' };
  const v = h.latest, kind = kindOf(h.app, h.state), no = (why, command) => ({ ok: false, version: v, why, command });
  const npx = `npx ${PKG}@${v} install`;
  if (kind === 'git') {
    const by = `cd '${h.app.replace(/'/g, `'\\''`)}' && git pull --ff-only && node bin/brynfort.js ${login ? 'install' : 'run'}`;
    const branch = h.git(['symbolic-ref', '--short', 'HEAD']), dirty = h.git(['status', '--porcelain', '--untracked-files=no']);
    if (!branch.ok || !dirty.ok) return no("Brynfort runs from a git folder here, and git couldn't read it.", by);
    if (branch.out.trim() !== 'main') return no(`Brynfort runs from a git folder that isn't on its main branch (${branch.out.trim().slice(0, 60)}). It was left alone.`, by);
    if (dirty.out.trim()) return no('Brynfort runs from a git folder with changes that aren\'t committed. They were left alone.', by);
    return { ok: true, how: 'git', version: v, login };
  }
  if (kind === 'copy') return which('npx', h.path) ? { ok: true, how: 'copy', version: v, login: true } : no("Brynfort couldn't find npx, which comes with Node.js.", npx);
  if (kind === 'global') {
    const by = `npm install -g ${PKG}@${v}${login ? ` && ${PKG} install` : ''}`;
    if (!which('npm', h.path)) return no("Brynfort couldn't find npm, which comes with Node.js.", by);
    if (!writable(real(h.app)) || !writable(path.dirname(real(h.app)))) return no("npm's folder needs an administrator, so this has to be done in a terminal.", `sudo ${by}`);
    return { ok: true, how: 'global', version: v, login };
  }
  return no('This copy was started without being installed, so there is nothing here to replace.', login ? npx : `npx ${PKG}@${v}`);
}

// what went wrong, in words, from a command's output
function reason(out, version) {
  const t = String(out || '');
  if (/E404|ETARGET|notarget|No matching version/i.test(t)) return `npm doesn't have ${version} yet. Try again later.`;
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET|Could not resolve host|Failed to connect/i.test(t)) return "The download didn't get through. Check your internet connection and try again.";
  if (/EACCES|EPERM|permission denied/i.test(t)) return "Brynfort wasn't allowed to write to its folder.";
  if (/ENOSPC|no space left/i.test(t)) return 'The disk is full.';
  if (/not possible to fast-forward|diverging/i.test(t)) return 'Your git folder has commits of its own, so it was left alone.';
  if (/Another Brynfort install is running/.test(t)) return 'Another Brynfort install is running. Wait for it to finish.';
  if (/Port \d+ is in use|another program is using port/i.test(t)) return "Another program is using Brynfort's port.";
  return 'It stopped with an error.';
}

// → { ok, restart } (restart: the server that started this must restart itself) or { ok: false, why, changed }
// h: { run(cmd, args) → { ok, out }, versionIn(app), step(name), revive() }
function perform(job, h) {
  const { how, app, version, login, repo } = job, spec = `${PKG}@${version}`, bin = () => ['brynfort.js', 'devmon.js'].map((f) => path.join(app, 'bin', f)).find((f) => fs.existsSync(f)) || path.join(app, 'bin', 'brynfort.js'); // asked after the new version is in place
  const no = (r, changed) => ({ ok: false, changed, why: reason(r.out, version) });
  let r;
  if (how === 'copy') {
    h.step('get');
    r = h.run('npx', ['--yes', '--prefer-online', '--ignore-scripts', spec, 'install']);
    if (!r.ok) { const changed = h.versionIn(app) === version; if (changed) h.revive(); return no(r, changed); }
    return h.versionIn(app) === version ? { ok: true, restart: false } : { ok: false, changed: false, why: 'npm finished, but the new version is not in place.' };
  }
  if (how === 'global') {
    h.step('get');
    r = h.run('npm', ['install', '-g', '--ignore-scripts', '--prefer-online', '--no-audit', '--no-fund', '--prefix', path.resolve(app, '..', '..', '..'), spec]);
    if (!r.ok) return no(r, false);
  } else if (how === 'git') {
    h.step('get');
    const git = (...a) => h.run('git', ['-c', 'core.hooksPath=/dev/null', '-C', app, ...a]);
    r = git('fetch', '--no-tags', `https://github.com/${repo}.git`, `refs/tags/v${version}`); if (!r.ok) return no(r, false);
    r = git('merge', '--ff-only', 'FETCH_HEAD'); if (!r.ok) return no(r, false);
  }
  if (h.versionIn(app) !== version) return { ok: false, changed: false, why: 'The new version is not in place.' };
  h.step('restart');
  if (!login) return { ok: true, restart: true };
  r = h.run(process.execPath, [bin(), 'install']);
  if (!r.ok) { h.revive(); return no(r, true); }
  return { ok: true, restart: false };
}

function save(state, s) { const f = statusFile(state), t = `${f}.${process.pid}`; fs.writeFileSync(t, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(t, f); }
// the last update as the dashboard shows it; one whose process is gone didn't finish
function lastRun(state, now = Date.now(), alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } }) {
  let s; try { s = JSON.parse(read(statusFile(state))); } catch { return null; }
  if (!s || !isVersion(s.version) || now - s.at > 24 * 3600e3) return null;
  const { version, step, why, changed, at } = s;
  if (s.state === 'running' && (!s.pid || !alive(s.pid) || now - at > 20 * 60e3)) return { state: 'failed', version, step, changed: null, why: 'It was cut short.', at };
  return { state: s.state, version, step, why, changed, at };
}

function main(job) {
  const { state, version } = job, log = logFile(state);
  fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
  try { if (fs.statSync(log).size > 1e6) fs.rmSync(log); } catch {}
  const say = (t) => fs.appendFileSync(log, t.endsWith('\n') ? t : t + '\n', { mode: 0o600 });
  const at = Date.now(), put = (s) => save(state, { version, pid: process.pid, at, ...s });
  const run = (cmd, args) => {
    say(`$ ${cmd} ${args.join(' ')}`);
    const r = spawnSync(cmd, args, { cwd: os.homedir(), stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10 * 60e3, maxBuffer: 32 * 2 ** 20 });
    const out = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`; say(out || '(no output)');
    return { ok: r.status === 0, out };
  };
  // an installer that failed halfway may have stopped the login item: start it again
  const revive = () => (process.platform === 'linux' ? run('systemctl', ['--user', 'start', 'devmon.service'])
    : run('launchctl', ['bootstrap', `gui/${process.getuid()}`, path.join(os.homedir(), 'Library/LaunchAgents/local.devmon.server.plist')]));
  say(`\n== ${new Date().toISOString()} to ${version} (${job.how})`);
  let step = 'get', r;
  try { r = perform(job, { run, versionIn, revive, step: (s) => { step = s; put({ state: 'running', step }); } }); }
  catch (e) { say(e.stack || String(e)); r = { ok: false, changed: null, why: e.message }; }
  say(r.ok ? 'done' : `failed: ${r.why}`);
  put(r.ok ? { state: 'done', step } : { state: 'failed', step, why: r.why, changed: r.changed });
  process.exitCode = r.ok ? (r.restart ? 10 : 0) : 1; // 10: the server restarts itself
}
module.exports = { plan, perform, kindOf, atLogin, reason, lastRun, save, versionIn, newer, isVersion, statusFile, logFile, which };
if (require.main === module) main(JSON.parse(process.argv[2]));
