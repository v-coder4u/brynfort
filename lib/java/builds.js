// Gradle's and Kotlin's build helpers: is one working, quiet, or can't that be told? Pure. They stay after a build, up to
// 3 hours, and stopping one in the middle of a build makes that build fail. So "quiet" needs time without any sign of work.
'use strict';
const { sameProc } = require('../identity.js');
const { kindOfLine } = require('./kinds.js');
const QUIET_MS = 5 * 60e3, BUSY_MS = 60e3, CPU = 2, CPU_HOME = 5;
// Gradle's helper goes into the project's folder for a build, and back to its own (…/daemon/<version>) when the build ends, also one
// an IDE started. In its own folder it still wakes up now and then, so there only work that lasts counts: 5% over a minute
const atHome = (dir) => (dir ? /\/daemon\/\d[\w.+-]*$/.test(dir) : null), homeOf = (s, now) => (s.homeAt != null && now - s.homeAt <= 150e3 ? s.home : null);
const toLook = (seen, now, all = false) => [...seen.values()].filter((s) => s.k.kind === 'gradle' && (all || s.homeAt == null || now - s.homeAt >= 55e3)).map((s) => s.p.pid);

// seen: pid → { p, since, busyAt, last, home, cpu }, changed in place. list: ps rows. dirs: pid → its folder now, for those just looked up
function follow(seen, list, now, dirs = null) {
  const mine = list.filter((p) => p.mine).map((p) => ({ p, k: kindOfLine(p.command) })).filter((x) => x.k.build), ids = new Set();
  const starts = mine.some((x) => x.k.kind === 'gradle-run'), kids = new Set(mine.filter((x) => !x.k.helper).map((x) => x.p.ppid)); let any = starts;
  for (const { p, k } of [...mine].sort((a, b) => (a.k.kind === 'kotlin') - (b.k.kind === 'kotlin'))) {
    if (!k.helper) continue; ids.add(p.pid);
    let s = seen.get(p.pid); if (!s || !sameProc(s.p, p) || now - s.last > 60e3 || now < s.last) s = { since: now, busyAt: null, cpu: [] }; // a new one, or the computer slept: watch it again from here
    if (dirs?.has(p.pid)) { s.home = atHome(dirs.get(p.pid)); s.homeAt = now; }
    s.cpu = [...(s.cpu || []).filter((x) => now - x[0] < 60e3), [now, p.cpu]]; const home = k.kind === 'gradle' ? homeOf(s, now) : null, works = home === true && s.cpu.length > 2 ? s.cpu.reduce((a, x) => a + x[1], 0) / s.cpu.length >= CPU_HOME : p.cpu >= CPU;
    if (works || home === false || kids.has(p.pid) || any) { s.busyAt = now; if (k.kind === 'gradle') any = true; }
    seen.set(p.pid, Object.assign(s, { p, k, last: now }));
  }
  for (const pid of seen.keys()) if (!ids.has(pid)) seen.delete(pid);
  return seen;
}
const stateOf = (s, now) => (s.busyAt != null && now - s.busyAt < BUSY_MS ? 'busy' : now - Math.max(s.since, s.busyAt ?? 0) >= QUIET_MS ? 'quiet' : 'unknown');
const gradleVersion = (command) => (String(command).match(/gradle-(?:launcher-|daemon-main-)?(\d+\.\d+(?:\.\d+)?)/) || [])[1] || null;
function view(seen, now) {
  return [...seen.values()].map((s) => { const state = stateOf(s, now), min = Math.floor((now - Math.max(s.since, s.busyAt ?? 0)) / 60e3), v = s.k.kind === 'gradle' ? gradleVersion(s.p.command) : null;
    return { pid: s.p.pid, kind: s.k.kind, name: v ? `Gradle ${v} build helper` : s.k.name, rss: s.p.rss, state, min, java: (s.p.command.match(/^(\/.*?\/bin\/java)\s/) || [])[1] || '', xmx: (s.p.command.match(/\s-Xmx(\d+[kmgKMG]?)\b/) || [])[1] || '', version: v,
      say: state === 'busy' ? 'Working now. Stopping it would break the build.' : state === 'quiet' ? `No build seen for ${min} min. The next build starts it again, a little slower.` : 'Brynfort hasn\'t watched it long enough to know whether it is working.' }; }).sort((a, b) => b.rss - a.rss);
}
// why there is more than one, only from what their own lines say
function whySeveral(list) {
  const g = list.filter((x) => x.kind === 'gradle'); if (g.length < 2) return '';
  const many = (k) => new Set(g.map((x) => x[k]).filter(Boolean)).size > 1, why = [...(many('version') ? ['different Gradle versions'] : []), ...(many('java') ? ['a different Java'] : []), ...(many('xmx') ? ['different memory settings'] : [])];
  return why.length ? `They can't be shared: ${why.length > 1 ? `${why.slice(0, -1).join(', ')} and ${why.at(-1)}` : why[0]}.` : 'Why there are several can\'t be seen from here. Often the first one was busy, or its options differ.';
}
module.exports = { toLook, follow, stateOf, view, whySeveral, QUIET_MS };
