// Mobile: iOS simulators, Android emulators, and the Gradle and Kotlin daemons Android builds leave behind.
// Pure: takes ps, `xcrun simctl list devices booted -j`, `xcrun simctl runtime list -j` and each AVD's RAM setting.
const { fmt, plural, worst, GB, MB } = require('./common.js');

const runtimeName = (id) => String(id || '').replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, '').replace(/^(iOS|watchOS|tvOS|xrOS|visionOS)-(\d+)-(\d+)(?:-(\d+))?$/, (m, os, a, b, c) => `${os} ${a}.${b}${c ? '.' + c : ''}`);
function parseBooted(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch { return []; }
  return Object.entries(j.devices || {}).flatMap(([rt, list]) => (list || []).filter((d) => d.state === 'Booted' && /^[0-9A-F-]{36}$/i.test(d.udid)).map((d) => ({ udid: d.udid, name: d.name, runtime: runtimeName(rt) })));
}
// Xcode 15+: { "<id>": { identifier, version, platformIdentifier, sizeBytes, lastUsedAt?, deletable } }
// `xcrun simctl list devices unavailable -j`: how many simulators belong to a runtime that's gone
function countUnavailable(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch { return 0; }
  return Object.values(j.devices || {}).reduce((a, list) => a + (list || []).length, 0);
}
function parseRuntimes(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch { return []; }
  return Object.values(j || {}).filter((r) => r && r.identifier && /^[0-9A-F-]{36}$/i.test(r.identifier)).map((r) => ({
    id: r.identifier, name: `${String(r.platformIdentifier || '').replace(/^com\.apple\.platform\./, '').replace('iphonesimulator', 'iOS').replace('watchsimulator', 'watchOS').replace('appletvsimulator', 'tvOS').replace('xrsimulator', 'visionOS')} ${r.version || ''}`.trim(),
    size: +r.sizeBytes || 0, lastUsed: r.lastUsedAt ? Date.parse(r.lastUsedAt) : null, deletable: r.deletable !== false }));
}
const avdOf = (cmd) => (String(cmd).match(/(?:-avd\s+|\s@)([\w.-]+)/) || [])[1] || null;
const gradleVersion = (cmd) => (String(cmd).match(/gradle-(\d+\.\d+(?:\.\d+)?)/) || [])[1] || null;

function judge({ procs, booted, runtimes, avdRam, now = Date.now(), xcode, android, unavailable = 0 }) {
  const mine = (procs || []).filter((p) => p.mine);
  const card = { id: 'mobile', name: 'iOS & Android', found: !!(xcode || android) || mine.some((p) => /CoreSimulator|qemu-system|GradleDaemon/.test(p.command)), items: [], ro: [] };
  // iOS simulators: every process under a booted device's folder belongs to it
  const sims = (booted || []).map((d) => ({ ...d, rss: mine.filter((p) => p.command.includes(`/Devices/${d.udid}/`)).reduce((a, p) => a + p.rss, 0) }));
  const simRss = sims.reduce((a, s) => a + s.rss, 0) + mine.filter((p) => /CoreSimulator\.framework|Simulator\.app\//.test(p.command) && !sims.some((s) => p.command.includes(s.udid))).reduce((a, p) => a + p.rss, 0);
  for (const s of sims.sort((a, b) => b.rss - a.rss))
    card.items.push({ text: `${s.name} (${s.runtime}) is booted: ${fmt(s.rss)}.`, sub: 'A booted simulator keeps its apps and services running even with its window closed.', mb: s.rss, fix: { id: `sim-shutdown:${s.udid}`, label: 'Shut down', confirm: `Shut down the ${s.name} simulator?` } });
  if (sims.length > 1) card.items.push({ text: `${plural(sims.length, 'simulator')} booted at once.`, sub: 'Usually one is enough while you work.', lv: simRss > 3 * GB ? 'warn' : '', fix: { id: 'sim-shutdown-all', label: 'Shut down all', confirm: 'Shut down every booted simulator?' } });
  // Android emulators: qemu with -avd <name>; the RAM it was configured with is what it takes
  const emus = mine.filter((p) => /qemu-system|emulator64|\/emulator\s/.test(p.command) && avdOf(p.command));
  for (const e of emus.sort((a, b) => b.rss - a.rss)) {
    const name = avdOf(e.command), ram = avdRam?.[name];
    card.items.push({ text: `Android emulator ${name}: ${fmt(e.rss)}.`, mb: e.rss,
      sub: ram && ram >= 3 * GB ? `It is set to ${fmt(ram)} of RAM; 2 GB runs most apps. Change it in Android Studio → Device Manager → Edit → Memory.` : 'Close it when you aren\'t testing on it; it starts again in seconds with Quick Boot.',
      lv: e.rss > 3 * GB ? 'warn' : '', fix: { id: `kill:${e.pid}`, label: 'Close', confirm: `Close the ${name} emulator? Quick Boot saves its state.` } });
  }
  // Gradle and Kotlin daemons: one per Gradle version and JDK, each a JVM that stays after the build
  const daemons = mine.filter((p) => /GradleDaemon|KotlinCompileDaemon|kotlin-daemon/.test(p.command));
  if (daemons.length) {
    const rss = daemons.reduce((a, p) => a + p.rss, 0), versions = [...new Set(daemons.map((p) => gradleVersion(p.command)).filter(Boolean))];
    card.items.push({ text: `${plural(daemons.length, 'Gradle/Kotlin daemon')} hold ${fmt(rss)}${versions.length > 1 ? ` (Gradle ${versions.join(', ')})` : ''}.`,
      sub: `They stay after a build to make the next one faster; the next build starts one again.${versions.length > 1 ? ' Projects on different Gradle versions each keep their own.' : ''} Set org.gradle.daemon.idletimeout in gradle.properties to have them leave sooner.`,
      mb: rss, lv: rss > 2 * GB ? 'warn' : '', fix: { id: 'stop-daemons', label: 'Stop daemons', confirm: `Stop ${plural(daemons.length, 'Gradle/Kotlin daemon')}? A build running now would fail.` } });
  }
  // simulator runtimes: gigabytes each, often for iOS versions nobody tests any more
  const old = (runtimes || []).filter((r) => r.deletable && r.size >= GB && (!r.lastUsed || now - r.lastUsed > 90 * 864e5));
  if (old.length) {
    const size = old.reduce((a, r) => a + r.size, 0);
    card.items.push({ text: `${plural(old.length, 'simulator runtime')} not used for 90 days take ${fmt(size)}: ${old.map((r) => r.name).join(', ')}.`, sub: 'Delete the ones you no longer test on. Xcode downloads them again if you need them.', copy: { label: 'Copy command', text: old.map((r) => `xcrun simctl runtime delete ${r.id}`).join(' && ') } });
  }
  if (xcode && unavailable > 0) card.items.push({ text: `${plural(unavailable, 'simulator')} for iOS versions that are no longer installed.`, sub: 'They can\'t run any more. Removing them is safe and frees their disk.', fix: { id: 'sim-delete-unavailable', label: 'Remove', confirm: `Remove ${plural(unavailable, 'simulator')} whose iOS version is no longer installed?` } });
  const emuRss = emus.reduce((a, p) => a + p.rss, 0);
  card.ro = [[sims.length, 'simulators booted'], [emus.length, 'emulators'], [fmt(simRss + emuRss), 'they use'], [daemons.length, 'build daemons']];
  card.lv = worst(card.items);
  const w = card.items.find((i) => i.lv === 'warn');
  card.say = w ? w.text : sims.length || emus.length ? `${plural(sims.length + emus.length, 'simulator or emulator', 'simulators and emulators')} running, ${fmt(simRss + emuRss)} in all.` : 'No simulators or emulators running.';
  return card;
}

module.exports = { parseBooted, parseRuntimes, countUnavailable, avdOf, gradleVersion, runtimeName, judge };
