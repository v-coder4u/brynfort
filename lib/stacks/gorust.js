// Go & Rust. Pure: takes ps and the cache sizes Brynfort already measured.
// Memory goes to the language servers (gopls, rust-analyzer: one per open editor window, and big on large
// workspaces) and to builds (rustc and the linker peak high); disk goes to Rust's target/ folders and Go's caches.
const { fmt, plural, worst, GB, MB } = require('./common.js');

const LS = /(^|\/)(gopls|rust-analyzer)(\s|$)/;
const BUILD = /(^|\/)(cargo|rustc|go|cc1|ld|ld64|lld|link)(\s|$)/;
const lsName = (c) => (String(c).match(LS) || [])[2];

function judge({ procs, caches, gopath, installed }) {
  const mine = (procs || []).filter((p) => p.mine);
  const servers = mine.filter((p) => LS.test(p.command));
  const builds = mine.filter((p) => BUILD.test(p.command) && /(cargo|rustc|go build|go test|go run)/.test(p.command));
  const rustTargets = (caches || []).filter((c) => /Rust build output/.test(c.kind)), goCaches = (caches || []).filter((c) => /Go build cache|Cargo registry/.test(c.kind));
  const card = { id: 'gorust', name: 'Go & Rust', found: !!installed || servers.length > 0 || builds.length > 0 || rustTargets.length > 0 || goCaches.length > 0 || !!gopath, items: [], ro: [] };
  for (const name of ['rust-analyzer', 'gopls']) {
    const list = servers.filter((p) => lsName(p.command) === name);
    if (!list.length) continue;
    const rss = list.reduce((a, p) => a + p.rss, 0);
    card.items.push({ text: `${plural(list.length, `${name} instance`)} use ${fmt(rss)}.`, mb: rss, lv: rss > 3 * GB ? 'warn' : '',
      sub: `${list.length > 1 ? 'Each open editor window runs its own: close the windows you aren\'t using. ' : ''}${name === 'rust-analyzer' ? 'On big workspaces, rust-analyzer.cargo.buildScripts.enable and procMacro.enable false, or opening one crate instead of the whole workspace, cut it a lot.' : 'In a monorepo, open the module you work on, or set "build.directoryFilters" to skip folders.'}` });
    for (const p of list.sort((a, b) => b.rss - a.rss).filter((p) => p.rss >= 1.5 * GB).slice(0, 2))
      card.items.push({ text: `${name} ${p.pid}: ${fmt(p.rss)}`, sub: 'Your editor starts it again by itself; restarting often gives memory back.', mb: p.rss, fix: { id: `kill:${p.pid}`, label: 'Restart it', confirm: `Stop ${name} (${fmt(p.rss)})? Your editor starts a fresh one; code intelligence pauses for a moment.` } });
  }
  if (builds.length) {
    const rss = builds.reduce((a, p) => a + p.rss, 0);
    if (rss >= 500 * MB) card.items.push({ text: `A build is running: ${fmt(rss)} now.`, sub: 'rustc and the linker peak at the end. With little memory, fewer jobs help (cargo build -j 2, GOMAXPROCS=2 go build).', mb: rss });
  }
  const tsize = rustTargets.reduce((a, c) => a + (c.size || 0), 0);
  if (tsize >= GB) card.items.push({ text: `Rust build output (target/) in ${plural(rustTargets.length, 'project')}: ${fmt(tsize)}.`, sub: `Biggest: ${rustTargets.sort((a, b) => b.size - a.size).slice(0, 3).map((c) => `${c.project} ${fmt(c.size)}`).join(', ')}. cargo builds it again when needed. Clear it under Disk & caches.`, link: 'caches' });
  const gsize = goCaches.reduce((a, c) => a + (c.size || 0), 0);
  if (gsize >= GB) card.items.push({ text: `Go and Cargo caches: ${fmt(gsize)}.`, sub: goCaches.map((c) => `${c.kind} ${fmt(c.size)}`).join(', ') + '. Clear them under Disk & caches.', link: 'caches' });
  if (gopath) card.items.push({ text: 'Go\'s module cache is read-only on disk, so it can\'t be deleted like a folder.', sub: 'Go downloads modules again when needed.', copy: { label: 'Copy command', text: 'go clean -modcache' }, quiet: true });
  card.on = servers.length + builds.length > 0; card.use = [...new Set([...servers, ...builds])].reduce((a, p) => a + p.rss, 0);
  card.ro = [[servers.length, 'language servers'], [fmt(servers.reduce((a, p) => a + p.rss, 0)), 'they use'], [fmt(tsize + gsize), 'build output & caches']];
  card.lv = worst(card.items);
  const w = card.items.find((i) => i.lv === 'warn');
  card.say = w ? w.text : servers.length ? `${plural(servers.length, 'language server')} running, ${fmt(servers.reduce((a, p) => a + p.rss, 0))} in all.` : 'No Go or Rust language servers running.';
  return card;
}

module.exports = { judge, lsName };
