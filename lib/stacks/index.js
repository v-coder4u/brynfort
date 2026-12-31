// The Stacks page: one card per kind of development, shown when Brynfort finds it on this computer or the person
// picked it in Settings ("What do you build with?"), and hidden when they hid it. Pure.
const { fmt, plural } = require('./common.js');

const LIST = [
  { id: 'java', name: 'Java' }, { id: 'node', name: 'JavaScript & Node' }, { id: 'python', name: 'Python & ML' }, { id: 'localai', name: 'Local AI models' },
  { id: 'docker', name: 'Docker' }, { id: 'kube', name: 'Kubernetes' }, { id: 'mobile', name: 'iOS & Android' }, { id: 'gorust', name: 'Go, Rust & C++' },
];
const IDS = LIST.map((s) => s.id);

// prefs: { [id]: 'show' | 'hide' }; anything else means "when found"
function shown(card, prefs) {
  const p = prefs?.[card.id];
  return p === 'show' || (p !== 'hide' && !!card.found);
}

// Java and Node have their detail on the Servers page: here, a summary that points there
function javaCard(jvms, installed, builds = [], why = '', more = []) {
  const list = jvms || [], read = list.filter((j) => !j.unread), dark = list.length - read.length, bad = read.filter((j) => j.lv === 'bad' || j.lv === 'warn'), odd = more.find((i) => i.lv === 'warn'), held = builds.reduce((a, x) => a + x.rss, 0), quiet = builds.filter((x) => x.state === 'quiet'), ids = new Set(builds.map((x) => x.pid));
  const sum = (f) => fmt(read.reduce((a, j) => a + f(j), 0)), apps = list.filter((j) => !ids.has(j.pid));
  const seen = new Set(list.map((j) => j.pid)), all = list.reduce((a, j) => a + j.rss, 0) + builds.reduce((a, x) => a + (seen.has(x.pid) ? 0 : x.rss), 0); // a helper can be in both lists
  return { id: 'java', name: 'Java', on: list.length + builds.length > 0, use: all, found: !!installed || more.length > 0 || list.length > 0 || builds.length > 0, lv: bad.some((j) => j.lv === 'bad') ? 'bad' : bad.length || odd ? 'warn' : 'ok', link: list.length ? { page: 'servers', label: 'Heap, GC and threads' } : undefined, ...(list.length && !read.length ? { unread: true } : {}),
    say: bad.length ? `${bad[0].name}: ${bad[0].say}` : odd ? odd.text : list.length ? `${plural(list.length, 'Java program')} running${dark ? `, ${dark} not readable` : ''}.${quiet.length ? ` ${plural(quiet.length, 'build helper')} quiet.` : ''}` : builds.length ? `${plural(builds.length, 'build helper')} running.` : 'No Java program was found running.',
    ro: list.length ? [[list.length, 'JVMs'], [fmt(list.reduce((a, j) => a + j.rss, 0)), 'they use'], [read.length ? sum((j) => j.heap.used) : 'unknown', 'heap in use']] : [],
    ...(list.length ? { tiles: [['Running', String(list.length), dark ? `${dark} not readable` : list.length === 1 ? 'Java program' : 'Java programs'], ['They use', fmt(list.reduce((a, j) => a + j.rss, 0)), 'in all, heap and the rest'], ['Heap in use', read.length ? sum((j) => j.heap.used) : 'unknown', read.length ? `of up to ${sum((j) => j.heap.max)}` : ''], ['Build helpers', builds.length ? fmt(held) : 'None', builds.length ? `${quiet.length} of ${builds.length} quiet` : 'running now']] } : {}),
    items: [...apps.slice(0, 6).map((j) => ({ text: `${j.name}: ${fmt(j.rss)}`, sub: `${j.say}${j.unread ? '' : ` ${j.threads.live} threads.`}`, lv: j.lv === 'warn' || j.lv === 'bad' ? j.lv : '', mb: j.rss })), ...(apps.length > 6 ? [{ text: `${apps.length - 6} more`, sub: 'All of them are on the Servers page.' }] : []),
      ...(builds.length > 1 ? [{ text: `${plural(builds.length, 'build helper')} hold ${fmt(held)}.`, sub: `${why ? `${why} ` : ''}They stay up to 3 hours after a build; org.gradle.daemon.idletimeout in gradle.properties makes that shorter.` }] : []),
      ...builds.slice(0, 8).map((x) => ({ text: `${x.name}: ${fmt(x.rss)}`, sub: x.say, mb: x.rss, ...(x.state === 'quiet' ? { fix: { id: `helper:${x.pid}`, label: 'Stop', confirm: `Stop this ${x.name}? No build was seen for ${x.min} min. If one runs all the same, it would fail.` } } : {}) })), ...more] };
}
function nodeCard(servers, procs, installed) {
  const node = (servers || []).filter((s) => s.running && (s.kind === 'node' || /next|vite|node|nuxt|nest|remix|astro|svelte|angular|webpack/i.test(s.name)));
  const ts = (procs || []).filter((p) => p.mine && /tsserver|typescript\/lib\/tsserver|eslintServer|vscode-eslint/.test(p.command));
  const tsRss = ts.reduce((a, p) => a + p.rss, 0), items = [];
  for (const s of node.slice(0, 4)) items.push({ text: `${s.name}: ${fmt(s.rss)}${s.capMb ? ` (limit ${s.capMb} MB)` : ''}`, sub: s.capMb ? '' : 'No memory limit: save it on Servers to start it with --max-old-space-size.', mb: s.rss });
  if (tsRss >= 800 * 2 ** 20) items.push({ text: `TypeScript and ESLint language servers use ${fmt(tsRss)} (${plural(ts.length, 'process', 'processes')}).`, sub: 'One per editor window. In VS Code, "TypeScript: Restart TS Server" gives memory back; typescript.tsserver.maxTsServerMemory caps it.', mb: tsRss, lv: tsRss > 3 * 2 ** 30 ? 'warn' : '' });
  return { id: 'node', name: 'JavaScript & Node', on: node.length + ts.length > 0, use: node.reduce((a, s) => a + s.rss, 0) + tsRss, found: !!installed || node.length > 0 || ts.length > 0, lv: items.some((i) => i.lv === 'warn') ? 'warn' : 'ok', link: { page: 'servers', label: 'Dev servers' },
    say: node.length ? `${plural(node.length, 'JavaScript server')} running, ${fmt(node.reduce((a, s) => a + s.rss, 0))} in all.` : 'No JavaScript dev servers running.',
    ro: [[node.length, 'servers'], [fmt(node.reduce((a, s) => a + s.rss, 0)), 'they use'], [fmt(tsRss), 'editor helpers']], items };
}

module.exports = { LIST, IDS, shown, javaCard, nodeCard };
