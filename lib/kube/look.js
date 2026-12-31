// Runs kubectl for the Kubernetes row, only while the Stacks page is open (at most every 15 s). One look is `config view` (files
// only) and, for a cluster that is surely here, pods and their memory; the nodes at most once a minute. It only reads.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const W = require('./where.js'), P = require('./pods.js');
const { fileProblem } = require('../databases/postgres.js');

// the usual homes first, PATH last: a project can put its own folder there
function find(home, PATH) {
  const dirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', '/Applications/Docker.app/Contents/Resources/bin', path.join(home, '.orbstack/bin'), path.join(home, '.rd/bin'), ...String(PATH || '').split(':').filter((d) => path.isAbsolute(d))];
  const file = dirs.map((d) => path.join(d, 'kubectl')).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  return file ? { file, bad: !!fileProblem(file, undefined, /^kubectl(\.\S+)?$/) } : null;
}
const exec = (file, args, env, timeout) => new Promise((res) => execFile(file, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 16 << 20, env }, (e, out, err) => res({ ok: !e, late: !!e?.killed, out: String(out || ''), err: String(err || '') })));
// is nothing there, or can it only not be seen who? A connection to this computer that is closed at once, nothing is asked
const probe = (host, port) => new Promise((res) => { const c = net.connect({ host, port }), done = (v) => { clearTimeout(t); c.destroy(); res(v); }, t = setTimeout(() => done('unsure'), 1500); c.once('connect', () => done('open')); c.once('error', (e) => done(e.code === 'ECONNREFUSED' ? 'nobody' : 'unsure')); });
const hooks = { find, run: exec, probe, ifaces: () => os.networkInterfaces() };

const NODE = { of: '', t: 0, list: null };
// → { installed: false } | { installed, at: decide()'s, pods, nodes, top, topWhy, late }. pods null: it didn't answer
async function look({ home, vars, procs, held }) {
  const k = hooks.find(home, vars.PATH); if (!k) return { installed: false };
  if (k.bad) return { installed: true, at: { ok: false, state: 'unsafe', on: null, say: 'Other people can change the kubectl on this computer, so Brynfort doesn\'t run it.', sub: '' } };
  const env = W.env(vars, home), v = await hooks.run(k.file, W.VIEW, env, 4000), seen = W.decide(v.ok ? W.readView(v.out) : null, { ifaces: hooks.ifaces(), held, procs });
  const at = seen.state === 'nobody' && (await hooks.probe(seen.at.host, seen.at.port)) !== 'nobody' ? W.hidden(seen) : seen; if (!at.ok) return { installed: true, at };
  const ask = (a) => hooks.run(k.file, [...at.args, ...a], env, 9000), key = at.args.join(' '), old = NODE.of !== key || Date.now() - NODE.t > 60e3;
  const [pods, top, nodes] = await Promise.all([ask(P.PODS), ask(P.TOP), old ? ask(P.NODES) : null]);
  if (nodes) Object.assign(NODE, { of: key, t: nodes.ok ? Date.now() : 0, list: nodes.ok ? P.readNodes(nodes.out) : null });
  return { installed: true, at, pods: pods.ok ? P.readPods(pods.out) : null, late: pods.late, nodes: NODE.list, top: top.ok ? P.parseTop(top.out) : null, topWhy: top.ok ? '' : /metrics api not available/i.test(top.err) ? 'none' : 'failed' };
}
module.exports = { look, hooks, find, reset: () => { NODE.of = ''; } };
