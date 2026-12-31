// Which programs are JavaScript ones, and what is each for? From its own program and script, not from a word somewhere in
// the line: a folder called vite-notes or `vim tsserver.js` says nothing. Pure.
'use strict';
const OTHER_PAGE = new Set(['Claude Code', 'Other AI agents', 'MCP servers', 'Docker / VMs', 'Playwright browsers']); // shown elsewhere
const RUNTIMES = { node: 'Node', nodejs: 'Node', bun: 'Bun', bunx: 'Bun', deno: 'Deno' };
// a program's name at the end of its path. The path can have spaces, so what comes before the first option counts too
const base = (s) => s.split('/').pop();
function programs(command) { const c = String(command || '').trim(), first = base(c.split(/\s/)[0]); return c[0] === '/' ? [first, base(c.split(/\s-/)[0]).split(/\s/)[0]] : [first]; }
const EDITOR = /^\/.*(Helper \(Plugin\)|\/(code|code-insiders|codium|cursor|windsurf))\s+(-|\/)/; // the editor's own Node, on macOS and Linux
function runtimeOf(command) {
  const c = String(command || '').trim(); if (/^(next-server|npm|pnpm|yarn|npx)(\s|$)/.test(c)) return 'Node'; // Node programs that gave themselves a name
  for (const n of programs(c)) { const k = n.replace(/^node\d[\d.]*$/, 'node'); if (Object.hasOwn(RUNTIMES, k)) return RUNTIMES[k]; }
  return null;
}
// a package's program: node_modules/vitest/…, node_modules/.bin/vitest (also in pnpm's folders)
const pkg = (names) => new RegExp(`node_modules/(\\.bin/)?(${names})(/|\\.[cm]?js|\\s|$)`);
const EDIT = [
  [/typescript\/lib\/_?tsserver\.js(\s|$)/, 'TypeScript', 'server'], [/typescript\/lib\/typingsInstaller\.js(\s|$)/, 'TypeScript', 'part'], [/(typescript-language-server|vtsls)(\/|\s|$)/, 'TypeScript', 'server'], [/\/eslintServer\.js(\s|$)/, 'ESLint', 'server'],
];
const TESTS = [
  [/^\S*node\S* \(vitest( \d+)?\)/, 'Vitest'], [pkg('vitest|tinypool'), 'Vitest'], [pkg('jest|jest-cli|jest-worker'), 'Jest'],
  [/node_modules\/playwright\/lib\/(worker|common)\/|node_modules\/(playwright|@playwright\/test)\/cli\.js test(\s|$)|node_modules\/\.bin\/playwright test(\s|$)/, 'Playwright tests'], [pkg('mocha'), 'Mocha'], [/^\S*node(\s+-[\w-]+(=\S+)?)*\s+--test(\s|$)/, 'Node tests'],
];
const BUILDS = [
  [/node_modules\/typescript\/(bin\/tsc|lib\/_?tsc\.js)(\s|$)|node_modules\/\.bin\/tsc(\s|$)/, 'TypeScript compiler'], [pkg('webpack|webpack-cli|webpack-dev-server'), 'webpack'], [pkg('vite'), 'Vite'], [pkg('rollup'), 'Rollup'], [pkg('parcel'), 'Parcel'], [pkg('nodemon'), 'nodemon'],
  [pkg('tsx|ts-node|ts-node-dev'), 'TypeScript runner'], [pkg('concurrently'), 'concurrently'], [pkg('nx'), 'Nx'], [pkg('turbo'), 'Turborepo'], [/node_modules\/(next\/dist\/bin\/next|\.bin\/next) build(\s|$)/, 'Next.js build'],
];
const NATIVE = { esbuild: 'esbuild', turbo: 'Turborepo', tsgo: 'TypeScript' }; // part of the JavaScript tools, but not JavaScript themselves

// → { use: 'editor' | 'test' | 'build' | 'other', name, runtime, stays? } or null when it isn't one of them. stays: meant to run by itself
function kindOf(p) {
  const c = String(p?.command || ''); if (!c || OTHER_PAGE.has(p.group)) return null;
  const runtime = runtimeOf(c), inEditor = !runtime && EDITOR.test(c), hit = (l) => l.find(([re]) => re.test(c));
  if (runtime || inEditor) {
    const e = hit(EDIT); if (e) return { use: 'editor', name: e[1], runtime: runtime || 'Node', part: e[2] === 'part' }; if (inEditor) return null;
    const t = hit(TESTS); if (t) return { use: 'test', name: t[1], runtime }; const b = hit(BUILDS); return b ? { use: 'build', name: b[1], runtime } : { use: 'other', name: runtime, runtime };
  }
  const n = programs(c).find((x) => Object.hasOwn(NATIVE, x)); if (!n) return null;
  if (n === 'tsgo') return { use: / --lsp(\s|$)/.test(c) ? 'editor' : 'build', name: NATIVE.tsgo, runtime: null };
  return { use: 'build', name: NATIVE[n], runtime: null, stays: n === 'turbo' && /\sdaemon(\s|$)/.test(c) };
}
const FRAMEWORKS = new Set(['Next.js', 'Nuxt', 'Astro', 'Remix', 'SvelteKit', 'Angular', 'Vite', 'webpack', 'React Native', 'Storybook', 'NestJS', 'Bun', 'Deno', 'Node']);
// is this server a JavaScript one? Its kind says so, or one of its own processes does and nothing else is known of it
const isServer = (s, byPid) => s.kind === 'node' || (s.kind !== 'java' && (!s.fw || FRAMEWORKS.has(s.fw)) && (s.pids || []).some((pid) => runtimeOf(byPid.get(pid)?.command)));

// the heap limit a command itself sets, in MB
const heapMb = (command) => { const m = String(command || '').match(/\s--max[-_]old[-_]space[-_]size[= ](\d+)(?=\s|$)/); return m && +m[1] > 0 ? +m[1] : null; };
const local = (host) => /^(127\.\d+\.\d+\.\d+|::1|localhost|::ffff:127\.\d+\.\d+\.\d+)$/i.test(String(host || '').replace(/^\[|\]$/g, ''));
// the port a debugger was asked for in the command: "--inspect", "--inspect-brk=0.0.0.0:9230"
function debugPort(command) { const m = String(command || '').match(/\s--inspect(?:-brk|-wait|-port)?(?:=(\S+))?(?=\s|$)/); if (!m) return null; const n = (m[1] || '').match(/(?:^|:)(\d{1,5})$/); return n ? +n[1] || null : runtimeOf(command) === 'Bun' ? 6499 : 9229; }
// held: port → [{ pid, host }]. Debug ports of these processes that other devices can reach
function openDebug(list, held) {
  const js = new Map(list.filter((p) => runtimeOf(p.command)).map((p) => [p.pid, p])), out = [];
  for (const [port, hs] of Object.entries(held || {})) for (const h of hs) { const p = js.get(h.pid); if (p && !local(h.host) && (+port === 9229 || debugPort(p.command) === +port) && !out.some((x) => x.pid === p.pid && x.port === +port)) out.push({ pid: p.pid, port: +port, asked: debugPort(p.command) === +port }); }
  return out;
}
module.exports = { kindOf, runtimeOf, isServer, heapMb, local, debugPort, openDebug };
