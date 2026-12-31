// Smart settings for JavaScript & Node on this computer. Pure; the shape is in lib/guide/index.js. Only advice: Brynfort
// changes none of it. Sizes and worker counts are Brynfort's own good starts; defaults come from `from` (read 2026-12-31).
'use strict';
const { fmt, MB } = require('../stacks/common.js');
const pick = (gb, a) => a[{ 8: 0, 16: 1, 32: 2, 64: 3 }[gb] ?? 0];
const short = (s) => { const t = String(s ?? '').trim() || 'one app'; return t.length > 40 ? `${t.slice(0, 39)}…` : t; };
const names = (l) => `${l.slice(0, 3).map(short).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`;
const nums = (l) => (Array.isArray(l) ? l.filter((x) => Number.isFinite(x) && x > 0) : []);

function heapNow(ctx, want) {
  const l = (Array.isArray(ctx.limits) ? ctx.limits : []).filter((x) => x?.mb > 0); if (!l.length) return {};
  const max = Math.max(...l.map((x) => x.mb));
  return { now: l.length === 1 ? `Brynfort starts ${short(l[0].name)} with ${fmt(max * MB)}` : `Brynfort starts ${l.length} servers with up to ${fmt(max * MB)} each`, ...(max <= want * 1.05 ? { ok: true } : max * MB >= ctx.total / 2 ? { ok: false } : {}) };
}
module.exports = function node(ctx) {
  const cpus = Number.isInteger(ctx.cpus) && ctx.cpus > 0 ? ctx.cpus : null, heap = pick(ctx.gb, [1536, 3072, 4096, 8192]), ts = pick(ctx.gb, [2048, 3072, 4096, 4096]), jobs = Math.max(1, Math.min(cpus || 4, ctx.gb <= 8 ? 2 : Math.max(2, Math.floor((cpus || 4) / (ctx.gb <= 16 ? 2 : 1)) - (ctx.gb > 16 ? 2 : 0))));
  const tsNow = Math.max(0, ...nums(ctx.tsMb)), open = Array.isArray(ctx.open) ? ctx.open : null, debug = Array.isArray(ctx.debugOpen) ? ctx.debugOpen : null;
  return [
    { angle: 'memory', text: `Limit each Node process's heap to ${fmt(heap * MB)}`, sub: 'The heap is where JavaScript keeps its objects. The whole process takes more, and a dev server often has several processes. If the limit is too small, Node stops with "JavaScript heap out of memory": then give it more. For a server saved in Brynfort, set its memory limit on Servers instead.', from: 'https://nodejs.org/api/cli.html#--max-old-space-sizesize-in-mib', ...heapNow(ctx, heap), copy: { label: 'Copy the setting', text: `NODE_OPTIONS=--max-old-space-size=${heap}` } },
    { angle: 'memory', text: `Run ${jobs === 1 ? 'one test worker' : `${jobs} test workers`} at once`, sub: `Without watch mode, Vitest and Jest take one worker for each processor core but one${cpus > 1 ? `, so ${cpus - 1} here` : ''}, and each holds its own memory. Fewer keep the computer quick, but the tests can take longer. Works for both. In Playwright it is --workers.`, from: 'https://vitest.dev/config/maxworkers', copy: { label: 'Copy the option', text: `--maxWorkers=${jobs}` } },
    { angle: 'speed', text: `Let Turborepo run ${jobs === 1 ? 'one task' : `${jobs} tasks`} at once`, sub: 'It runs up to 10 by default, whatever the computer. Each can be a whole build with its own memory. Use this for builds and tests, not for "turbo dev", where every app has to keep running.', from: 'https://turborepo.dev/docs/reference/run', copy: { label: 'Copy an example', text: `turbo run build --concurrency=${jobs}` } },
    { angle: 'memory', text: `Limit VS Code's TypeScript helper to ${fmt(ts * MB)}`, sub: 'VS Code gives it a heap of up to 3 GB by default, and each window has its own. In a very big project it can need more. Older versions call it typescript.tsserver.maxTsServerMemory. Goes in settings.json.', from: 'https://github.com/microsoft/vscode/blob/main/extensions/typescript-language-features/package.json',
      ...(tsNow ? { now: `Up to ${fmt(tsNow * MB)} for each`, ...(tsNow <= ts * 1.05 ? { ok: true } : {}) } : {}), copy: { label: 'Copy the setting', text: `"js/ts.tsserver.maxMemory": ${ts}` } },
    { angle: 'safety', text: 'Keep dev servers on this computer', sub: 'Next.js listens for every device in your network unless you give it an address. Vite keeps to this computer by default. Leave it open only while you test on a phone.', from: 'https://nextjs.org/docs/app/api-reference/cli/next',
      ...(open ? { now: open.length ? `Open to other devices: ${names(open)}` : 'None is open to other devices', ok: !open.length } : {}), copy: { label: 'Copy the Next.js command', text: 'next dev -H 127.0.0.1' } },
    { angle: 'safety', text: 'Keep the debug port private', sub: 'Whoever reaches it can run any code as you. Node keeps it on this computer by default, so never write --inspect=0.0.0.0.', from: 'https://nodejs.org/learn/getting-started/debugging',
      ...(debug ? { now: debug.length ? `Open to other devices: ${names(debug)}` : 'None is open to other devices', ok: !debug.length } : {}), copy: { label: 'Copy the option', text: '--inspect=127.0.0.1:9229' } },
  ];
};
