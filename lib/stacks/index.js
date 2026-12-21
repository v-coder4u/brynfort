// The Stacks page: one card per kind of development, shown when Brynfort finds it on this computer or the person
// picked it in Settings ("What do you build with?"), and hidden when they hid it. Pure.
const { fmt, plural } = require('./common.js');

const LIST = [
  { id: 'java', name: 'Java' }, { id: 'node', name: 'JavaScript & Node' }, { id: 'python', name: 'Python & ML' },
  { id: 'docker', name: 'Docker' }, { id: 'kube', name: 'Kubernetes' }, { id: 'mobile', name: 'iOS & Android' }, { id: 'gorust', name: 'Go & Rust' },
];
const IDS = LIST.map((s) => s.id);

// prefs: { [id]: 'show' | 'hide' }; anything else means "when found"
function shown(card, prefs) {
  const p = prefs?.[card.id];
  return p === 'show' || (p !== 'hide' && !!card.found);
}

// Java and Node have their detail on the Servers page: here, a summary that points there
function javaCard(jvms, installed) {
  const list = jvms || [], bad = list.filter((j) => j.lv !== 'ok');
  return { id: 'java', name: 'Java', found: !!installed || list.length > 0, lv: bad.some((j) => j.lv === 'bad') ? 'bad' : bad.length ? 'warn' : 'ok', link: list.length ? { page: 'servers', label: 'Heap, GC and threads' } : undefined,
    say: !list.length ? 'No Java running.' : bad.length ? `${bad[0].name}: ${bad[0].say}` : `${plural(list.length, 'JVM')} running, all healthy.`,
    ro: list.length ? [[list.length, 'JVMs'], [fmt(list.reduce((a, j) => a + j.rss, 0)), 'they use'], [fmt(list.reduce((a, j) => a + j.heap.used, 0)), 'heap in use']] : [],
    items: list.slice(0, 4).map((j) => ({ text: `${j.name}: heap ${fmt(j.heap.used)} of ${fmt(j.heap.max)}, ${j.threads.live} threads`, sub: j.say, lv: j.lv === 'ok' ? '' : j.lv, mb: j.rss })) };
}
function nodeCard(servers, procs, installed) {
  const node = (servers || []).filter((s) => s.running && (s.kind === 'node' || /next|vite|node|nuxt|nest|remix|astro|svelte|angular|webpack/i.test(s.name)));
  const ts = (procs || []).filter((p) => p.mine && /tsserver|typescript\/lib\/tsserver|eslintServer|vscode-eslint/.test(p.command));
  const tsRss = ts.reduce((a, p) => a + p.rss, 0), items = [];
  for (const s of node.slice(0, 4)) items.push({ text: `${s.name}: ${fmt(s.rss)}${s.capMb ? ` (limit ${s.capMb} MB)` : ''}`, sub: s.capMb ? '' : 'No memory limit: save it on Servers to start it with --max-old-space-size.', mb: s.rss });
  if (tsRss >= 800 * 2 ** 20) items.push({ text: `TypeScript and ESLint language servers use ${fmt(tsRss)} (${plural(ts.length, 'process', 'processes')}).`, sub: 'One per editor window. In VS Code, "TypeScript: Restart TS Server" gives memory back; typescript.tsserver.maxTsServerMemory caps it.', mb: tsRss, lv: tsRss > 3 * 2 ** 30 ? 'warn' : '' });
  return { id: 'node', name: 'JavaScript & Node', found: !!installed || node.length > 0 || ts.length > 0, lv: items.some((i) => i.lv === 'warn') ? 'warn' : 'ok', link: { page: 'servers', label: 'Dev servers' },
    say: node.length ? `${plural(node.length, 'JavaScript server')} running, ${fmt(node.reduce((a, s) => a + s.rss, 0))} in all.` : 'No JavaScript dev servers running.',
    ro: [[node.length, 'servers'], [fmt(node.reduce((a, s) => a + s.rss, 0)), 'they use'], [fmt(tsRss), 'editor helpers']], items };
}

module.exports = { LIST, IDS, shown, javaCard, nodeCard };
