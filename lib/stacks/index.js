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

module.exports = { LIST, IDS, shown, javaCard, nodeCard: require('./node.js').nodeCard };
