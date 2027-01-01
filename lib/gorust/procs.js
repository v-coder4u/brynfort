// Go, Rust, C and C++ programs in a process list: language servers, builds, debuggers, and your own programs. Pure.
// What a process is comes from the program itself (the first word), never from words in its arguments. Each process is counted
// once: a build is everything cargo or go started, except the program they run for you at the end.
'use strict';
// ps doesn't mark where a program's path ends; this is the one usual folder name with a space
const exeOf = (command) => String(command || '').trim().replace(/Application Support\//g, 'Application_Support/').split(/\s+/)[0];
const argsOf = (command) => String(command || '').trim().replace(/Application Support\//g, 'Application_Support/').split(/\s+/).slice(1);
const baseOf = (exe) => exe.split('/').pop();

const CARGO_BUILDS = /^(build|b|check|c|test|t|run|r|bench|clippy|doc|d|rustdoc|rustc|install|nextest|fix)$/, GO_BUILDS = /^(build|test|install|run|vet|generate)$/;
const GO_TOOL = /\/pkg\/tool\/[a-z0-9]+_[a-z0-9]+\/[a-z0-9]+$/;
const C_TOOL = /^((clang|clang\+\+|gcc|g\+\+|cc|c\+\+)(-[\d.]+)?|cc1|cc1plus|collect2|ld|ld64|ld-classic|ld\.lld|ld64\.lld|lld|mold)$/;
// cargo's and go's own folders for what they built: target/debug/api, target/<platform>/release/api, …/go-build123/b001/exe/api
const BUILT = /(?:^|\/)target\/(?:[\w.-]+\/)?(?:debug|release)\/(?:examples\/)?([^/]+)$|\/go-build\d+\/b\d+\/exe\/([^/]+)$|(?:^|\/)(__debug_bin\d*)$/;

// the first word after a program's options: "+nightly build -r" → "build"
const subOf = (args) => args.find((a) => !/^[+-]/.test(a)) || '';
function kindOf(command) {
  const exe = exeOf(command), base = baseOf(exe), args = argsOf(command);
  if (/^rust-analyzer-proc-macro-srv$/.test(base)) return { k: 'ls-part', name: 'rust-analyzer' };
  const ls = /^rust-analyzer(-\d[\w.-]*)?$/.test(base) ? 'rust-analyzer' : base === 'gopls' || base === 'clangd' ? base : null;
  if (ls) return args[0] === 'proc-macro' || args[0] === '**' || (ls === 'gopls' && args.some((a) => /^--?remote(=|$)/.test(a))) ? { k: 'ls-part', name: ls, shares: args[0] !== '**' && ls === 'gopls' } : { k: 'ls', name: ls };
  if (base === 'dlv') return { k: 'dlv', sub: subOf(args) };
  if (base === 'cargo') return { k: 'driver', lang: 'Rust', sure: CARGO_BUILDS.test(subOf(args)) };
  if (base === 'go') return args[0] === '**' ? { k: 'part' } : { k: 'driver', lang: 'Go', sure: GO_BUILDS.test(subOf(args)), run: subOf(args) === 'run' };
  if (/^(rustc|clippy-driver|rustdoc)$/.test(base)) return { k: 'tool', lang: 'Rust' };
  if (GO_TOOL.test(exe)) return { k: 'tool', lang: 'Go' };
  const app = exe.match(BUILT); if (app) return { k: 'app', name: app[1] || app[2] || app[3] };
  if (C_TOOL.test(base)) return { k: 'tool', lang: 'C' };
  if (/^(ninja|g?make)$/.test(base) || (base === 'cmake' && args.includes('--build'))) return { k: 'starter' };
  if (/^(air|cargo-watch|watchexec|bacon)$/.test(base)) return { k: 'watcher', name: base };
  if (/^(Xcode|xcodebuild|XCBBuildService|SWBBuildService|sourcekit-lsp|swift-(build|driver|frontend|package))$/.test(base)) return { k: 'apple' }; // the iOS row's
  return null;
}

// → { servers: [{ name, main: [p], rss, shared }], builds: [{ lang, rss, by }], apps: [{ p, name, by }], debuggers: [p], use }
// by: 'rust-analyzer' when that started the build, else ''. apart: it builds in a folder of its own
function look(procs) {
  const mine = (procs || []).filter((p) => p.mine), byPid = new Map(mine.map((p) => [p.pid, p])), kinds = new Map(mine.map((p) => [p.pid, kindOf(p.command)])), kids = new Map();
  for (const p of mine) kids.set(p.ppid, [...(kids.get(p.ppid) || []), p]);
  const above = (p) => { const l = [], seen = new Set([p.pid]); for (let x = byPid.get(p.ppid); x && !seen.has(x.pid); x = byPid.get(x.ppid)) { seen.add(x.pid); l.push(x); } return l; };
  const near = (p, f) => above(p).find((x) => kinds.get(x.pid) && f(kinds.get(x.pid))), is = (...ks) => (k) => ks.includes(k.k);
  // air builds to tmp/main, a name that says something only below air
  for (const p of mine) if (!kinds.get(p.pid) && /(^|\/)tmp\/main$/.test(exeOf(p.command)) && near(p, (k) => k.name === 'air')) kinds.set(p.pid, { k: 'app', name: 'main' });
  const of = (...ks) => mine.filter((p) => ks.includes(kinds.get(p.pid)?.k)), used = new Set(), take = (l) => l.reduce((a, p) => { if (used.has(p.pid)) return a; used.add(p.pid); return a + p.rss; }, 0);
  // everything below, but not your own program, which is no part of the build
  const tree = (root) => { const out = [], todo = [root], seen = new Set(); while (todo.length) { const p = todo.pop(); if (seen.has(p.pid) || (p !== root && is('app')(kinds.get(p.pid) || {}))) continue; seen.add(p.pid); out.push(p); todo.push(...(kids.get(p.pid) || [])); } return out; };

  const apps = of('app').map((p) => ({ p, name: kinds.get(p.pid).name, by: kinds.get((near(p, is('watcher')) || {}).pid)?.name || '' })), builds = [], byStarter = new Map();
  for (const p of of('driver', 'tool')) {
    const k = kinds.get(p.pid); if (near(p, is('driver')) || (k.k === 'tool' && near(p, is('tool'))) || near(p, is('apple', 'app'))) continue;
    if (k.lang === 'C') { const top = above(p).filter((x) => is('starter')(kinds.get(x.pid) || {})).at(-1), key = top ? top.pid : 'alone'; byStarter.set(key, [...(byStarter.get(key) || (top ? [top] : [])), ...tree(p)]); continue; }
    const t = tree(p), works = t.some((x) => kinds.get(x.pid)?.k === 'tool'); if (!works && (!k.sure || (k.run && above(p) && apps.some((a) => above(a.p).includes(p))))) continue; // it only answers a question, or waits for the program it runs
    builds.push({ lang: k.lang, rss: take(t), apart: t.some((x) => /\s--target-dir[= ]/.test(x.command)), by: near(p, is('ls'))?.pid ? kinds.get(near(p, is('ls')).pid).name : '' });
  }
  for (const l of byStarter.values()) builds.push({ lang: 'C', rss: take(l), by: '' });

  const servers = ['rust-analyzer', 'gopls', 'clangd'].map((name) => {
    const all = of('ls', 'ls-part').filter((p) => kinds.get(p.pid).name === name && !near(p, is('apple'))), main = all.filter((p) => kinds.get(p.pid).k === 'ls' && !near(p, (k) => k.k === 'ls' && k.name === name));
    return { name, main: main.sort((a, b) => b.rss - a.rss), shared: all.some((p) => kinds.get(p.pid).shares), rss: take(all) };
  }).filter((s) => s.rss > 0 || s.main.length);
  const debuggers = of('dlv').filter((p) => kinds.get(p.pid).sub !== 'connect'), waiting = of('driver').filter((p) => apps.some((a) => above(a.p).includes(p))), watchers = of('watcher').filter((p) => apps.some((a) => above(a.p).includes(p)));
  take(debuggers); take(waiting); take(watchers); take(apps.map((a) => a.p));
  return { servers, builds, apps: apps.sort((a, b) => b.p.rss - a.p.rss), debuggers, use: mine.reduce((a, p) => a + (used.has(p.pid) ? p.rss : 0), 0) };
}

// Delve's --listen value: { host, port }, or null when it wasn't given (then it takes 127.0.0.1 and a free port)
function listenOf(command) {
  const m = argsOf(command).join(' ').match(/(?:^|\s)(?:--listen|-l)[= ](\S+)/), a = m && m[1].match(/^(.*):(\d+)$/); return a ? { host: a[1].replace(/^\[|\]$/g, ''), port: a[2] } : null;
}
const isPrivate = (host) => /^(localhost|127(\.\d+){3}|::1)$/i.test(host);
module.exports = { kindOf, look, listenOf, isPrivate };
