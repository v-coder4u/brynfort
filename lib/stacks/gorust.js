// Go, Rust and C++. Pure: takes ps, the cache sizes Brynfort already measured, and what the server read about a few of them.
// Memory goes to the language servers (gopls, rust-analyzer, clangd) and to builds; disk goes to Rust's target/ folders and
// Go's caches. Which process is what: lib/gorust/procs.js.
const { fmt, plural, worst, GB, MB } = require('./common.js');
const { plain } = require('../identity.js');
const { look, listenOf, isPrivate } = require('../gorust/procs.js');

const LANG = { Go: 'Go', Rust: 'Rust', C: 'C or C++' }, FEWER = { Go: 'go build -p 2', Rust: 'cargo build -j 2', C: 'ninja -j 2 or make -j2' };
const LIGHTER = { 'rust-analyzer': 'On a big project, opening only the part you work on helps.', gopls: 'In a big repository, open the module you work on, or leave folders out with "build.directoryFilters".', clangd: 'It reads the whole project in the background. "Background: Skip" under Index in a .clangd file turns that off, but then it finds less across files.' };
const sum = (l, f) => l.reduce((a, x) => a + (f(x) || 0), 0);
const folder = (dir) => plain(String(dir || '').replace(/\/+$/, '').split('/').pop(), 40);

// procs: ps rows, null = couldn't be read. dirs: pid → the folder a language server works in. opens: pid → its ports that other
// devices can reach, for those where that could be read. mods: size of Go's downloaded modules, null = not known. measured: were
// the cache folders measured yet
function judge({ procs, caches, gopath, installed, dirs = {}, opens = {}, mods = null, go = false, measured = true, total = 0 }) {
  const dark = !procs, { servers, builds, apps, debuggers, use } = look(procs), rustTargets = (caches || []).filter((c) => /Rust build output/.test(c.kind)), goCaches = (caches || []).filter((c) => /Go build cache|Cargo registry/.test(c.kind));
  const running = servers.length + builds.length + apps.length + debuggers.length > 0, high = total > 0 ? Math.max(2 * GB, total / 4) : 3 * GB;
  const card = { id: 'gorust', name: 'Go, Rust & C++', found: !!installed || running || rustTargets.length > 0 || goCaches.length > 0 || !!gopath, items: [], ro: [] };

  for (const p of debuggers) {
    const said = listenOf(p.command), seen = opens[p.pid], port = seen ? seen[0] : said && !isPrivate(said.host) ? said.port : null; if (!port) continue;
    card.items.push({ text: `The Delve debugger on port ${port} takes connections from other devices.`, lv: 'warn', sub: 'Delve asks for no password: whoever reaches it can run any program as you. Start it again with 127.0.0.1, unless you debug from another computer.', copy: { label: 'Copy the option', text: `--listen=127.0.0.1:${/^\d+$/.test(port) ? port : 2345}` } });
  }
  for (const s of servers) {
    const n = s.main.length, big = s.main.filter((p) => p.rss >= 1.5 * GB).slice(0, 2);
    const several = n > 1 ? `Usually each editor window or project has its own. Close the ones you don't use.${s.name === 'gopls' ? ' Editors can also share one: see Smart settings.' : ''} ` : s.shared && n ? 'Your editors share one. ' : '';
    card.items.push({ text: `${n > 1 ? `${n} copies of ` : ''}${s.name}: ${fmt(s.rss)}`, mb: s.rss, lv: s.rss > high ? 'warn' : '', sub: `${several}${s.rss >= GB ? LIGHTER[s.name] : ''}`.trim() });
    for (const p of big) {
      const at = folder(dirs[p.pid]);
      card.items.push({ text: `${s.name} ${at ? `in ${at}` : p.pid}: ${fmt(p.rss)}`, mb: p.rss, sub: 'Closing its editor window gives this back for good. After a stop it reads the project again and can grow as big.',
        fix: { id: `kill:${p.pid}`, label: 'Stop', confirm: `Stop ${s.name}${at ? ` in ${at}` : ''} (${fmt(p.rss)})? Hints and errors in that editor pause. VS Code starts it again by itself, but only a few times. In another editor you may have to restart it yourself.` } });
    }
  }
  const checks = builds.filter((b) => b.by), yours = builds.filter((b) => !b.by);
  if (checks.length) card.items.push({ text: `rust-analyzer is checking your code: ${fmt(sum(checks, (b) => b.rss))}`, mb: sum(checks, (b) => b.rss), sub: `It runs cargo when you save.${checks.every((b) => b.apart) ? ' It has its own build folder, so yours doesn\'t wait for it.' : `${yours.some((b) => b.lang === 'Rust') ? ' Yours may be waiting for it.' : ' In the same project, your own cargo command can have to wait for it.'} Smart settings has a way around that.`}` });
  for (const lang of ['Rust', 'Go', 'C']) {
    const l = yours.filter((b) => b.lang === lang), rss = sum(l, (b) => b.rss); if (rss < 100 * MB) continue;
    card.items.push({ text: `${LANG[lang]} build${l.length > 1 ? 's' : ''} running: ${fmt(rss)}`, mb: rss, sub: `That is now; it changes while it builds.${lang === 'Rust' ? ' Linking comes at the end.' : ''} If memory gets tight, run fewer jobs at once: ${FEWER[lang]}.` });
  }
  if (apps.length) card.items.push({ text: `${plural(apps.length, 'program')} ${apps.length === 1 ? 'runs' : 'run'} from a build folder.`, mb: sum(apps, (a) => a.p.rss), link: 'servers', sub: `${apps.slice(0, 4).map((a) => `${plain(a.name, 40)} ${fmt(a.p.rss)}${a.by ? ` (${a.by})` : ''}`).join(', ')}${apps.length > 4 ? ` and ${apps.length - 4} more` : ''}. ${apps.length === 1 ? 'It keeps running until you stop it.' : 'They keep running until you stop them.'}` });

  const tsize = sum(rustTargets, (c) => c.size), gsize = sum(goCaches, (c) => c.size);
  if (tsize >= GB) card.items.push({ text: `Rust build output (target/) in ${plural(rustTargets.length, 'project')}: ${fmt(tsize)}`, sub: `Biggest: ${[...rustTargets].sort((a, b) => b.size - a.size).slice(0, 3).map((c) => `${plain(c.project, 40)} ${fmt(c.size)}`).join(', ')}. cargo builds it again. If you still use a program from target/release, copy it out first. Clear it under Disk & caches.`, link: 'caches' });
  if (gsize >= GB) card.items.push({ text: `Go and Cargo caches: ${fmt(gsize)}`, sub: goCaches.map((c) => `${c.kind} ${fmt(c.size)}`).join(', ') + '. Clear them under Disk & caches.', link: 'caches' });
  if (go && mods >= GB) card.items.push({ text: `Go's downloaded modules: ${fmt(mods)}`, sub: 'This removes all of them, for every project. You then need the internet to build, and access to private ones. Not while a build runs.', copy: { label: 'Copy command', text: 'go clean -modcache' } });

  const held = sum(servers, (s) => s.rss), n = sum(servers, (s) => Math.max(1, s.main.length));
  card.on = dark ? null : running; card.use = dark ? null : use;
  card.ro = [[dark ? 'unknown' : n, 'language servers'], [dark ? 'unknown' : fmt(held), 'they use'], [measured ? fmt(tsize + gsize) : 'unknown', 'build output & caches']];
  card.lv = worst(card.items);
  const w = card.items.find((i) => i.lv === 'warn');
  card.say = dark ? 'Brynfort couldn\'t check which programs are running.' : w ? w.text : [n ? `${plural(n, 'language server')} running, ${fmt(held)} in all.` : '', builds.length ? 'A build is running.' : '', !n && !builds.length && apps.length ? card.items.find((i) => i.link === 'servers').text : ''].filter(Boolean).join(' ') || (debuggers.length ? 'A debugger is running.' : 'No language server or build is running.');
  return card;
}

module.exports = { judge };
