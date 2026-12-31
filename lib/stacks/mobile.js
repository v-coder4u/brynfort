// Mobile: iOS simulators, Android emulators, Xcode and Flutter's helpers. Gradle and Kotlin build helpers are in the Java row,
// Metro in the JavaScript one. Pure: takes what lib/mobile/read.js made of ps, simctl and each emulator's settings; null = not known.
const { fmt, plural, worst, GB } = require('./common.js');
const R = require('../mobile/read.js');

const DAY = 864e5, names = (l) => `${l.slice(0, 5).map((x) => x.name).join(', ')}${l.length > 5 ? ` and ${l.length - 5} more` : ''}`;
const FILES = [['Xcode DerivedData', 'Xcode\'s build files'], ['CocoaPods cache', 'CocoaPods downloads'], ['Dart/Flutter packages', 'Flutter packages']];
// close: pids of the emulators Brynfort can reach by their own number; elsewhere: pids another row counts; total: this computer's memory
function judge({ procs, booted = [], runtimes = [], gone = [], avdRam, close, elsewhere, caches, adbOpen, total, now = Date.now(), xcode, android }) {
  const mine = (procs || []).filter((p) => p.mine), sum = (l) => l.reduce((a, p) => a + (p.rss || 0), 0), big = (b) => b >= Math.max(3 * GB, (total || 0) / 4);
  const seen = R.simulators(mine), counted = new Set([...seen.values()].flatMap((s) => s.pids)), card = { id: 'mobile', name: 'iOS & Android', items: [], ro: [] }, add = (i) => card.items.push(i);
  // ---- iOS simulators ----
  const extra = [...seen.values()].filter((s) => s.kind !== 'sim'), copies = extra.filter((s) => s.kind === 'test'), previews = extra.filter((s) => s.kind === 'preview'), testing = copies.length > 0 || R.testRun(mine), dark = booted == null;
  const sims = dark ? [...seen.values()].filter((s) => s.kind === 'sim').map((s) => ({ ...s, name: 'A simulator' })) : booted.map((d) => ({ apps: new Set(), rss: null, ...seen.get(d.udid.toUpperCase()), ...d })); let ends = 0;
  for (const s of sims.sort((a, b) => (b.rss || 0) - (a.rss || 0))) {
    const tests = s.tests || /^Clone \d+ of /.test(s.name), can = !dark && !tests, apps = [...s.apps].slice(0, 3); if (can) ends++;
    add({ text: `${s.name}${s.runtime ? ` (${s.runtime})` : ''}${s.rss == null ? '' : `: ${fmt(s.rss)}`}`, mb: s.rss || 0, lv: big(s.rss) ? 'warn' : '',
      sub: [s.rss == null && 'Its memory couldn\'t be read.', tests ? 'Tests run on it now. Shutting it down would make them fail.' : apps.length ? `${apps.join(', ')} ${apps.length > 1 ? 'are' : 'is'} open in it.` : 'No app of yours was seen open in it.', testing && !tests && 'A test run is going on, and it may use this one.',
        s.etime && `On for ${s.etime}.`, !tests && 'It keeps running when only its window is closed.', dark && 'Xcode didn\'t say which one it is.'].filter(Boolean).join(' '),
      ...(can ? { fix: { id: `sim-shutdown:${s.udid}`, label: 'Shut down', confirm: `Shut down ${s.name}? What isn't saved in its open apps is lost.${testing ? ' A test run is going on: if it uses this simulator, it fails.' : ''}` } } : {}) });
  }
  if (sims.length > 1) add({ text: `${plural(sims.length, 'simulator')} are on at once.`, sub: 'Each one runs a whole system. For most work one is enough.', lv: big(sum(sims)) ? 'warn' : '',
    ...(ends === sims.length && !testing ? { fix: { id: 'sim-shutdown-all', label: 'Shut down all', confirm: `Shut down ${names(sims)}? What isn't saved in their open apps is lost.` } } : {}) });
  if (copies.length) add({ text: `${plural(copies.length, 'test copy', 'test copies')} of a simulator: ${fmt(sum(copies))}`, mb: sum(copies), lv: big(sum(copies)) ? 'warn' : '', sub: 'Xcode makes them to run tests side by side. Fewer at once take less memory: see Smart settings.' });
  if (previews.length) add({ text: `Xcode's previews: ${fmt(sum(previews))}`, mb: sum(previews), sub: 'A simulator of Xcode\'s own. It draws SwiftUI previews.' });
  const window = mine.filter((p) => !counted.has(p.pid) && /CoreSimulator\.framework|Simulator\.app\/Contents\/MacOS\//.test(p.command));
  // ---- Android emulators ----
  const emus = mine.map((p) => ({ ...p, e: R.emulatorOf(p.command) })).filter((p) => p.e).sort((a, b) => b.rss - a.rss);
  for (const p of emus) {
    const { name, unsaved } = p.e, ram = p.e.ram || avdRam?.[name], can = !!close?.has(p.pid);
    add({ text: `Android emulator ${name}: ${fmt(p.rss)}`, mb: p.rss, lv: big(p.rss) ? 'warn' : '',
      sub: `${ram ? `It is set to ${fmt(ram)} of memory${total ? `, ${Math.round((100 * ram) / total)}% of this computer's` : ''}. ` : ''}${unsaved ? 'It was started without saving its state. ' : ''}${can ? 'Close it when you aren\'t testing on it.' : 'When you don\'t need it, close its window or stop it in Android Studio\'s Device Manager.'}`,
      ...(can ? { fix: { id: `emu-close:${p.pid}`, label: 'Close', confirm: `Close the emulator ${name}? ${unsaved ? 'It was started without saving its state, so what changed since then can be lost.' : 'Emulators save their state when they close, unless that is switched off. If it is, what changed since the start can be lost.'}` } } : {}) });
  }
  // ---- Xcode, Android Studio, Flutter ----
  const part = (k) => mine.filter((p) => R.xcodePart(p.command) === k), [ide, code, build, service] = ['app', 'code', 'build', 'service'].map(part), studio = mine.filter((p) => R.isStudio(p.command)), here = studio.filter((p) => !elsewhere?.has(p.pid)), flutter = mine.filter((p) => R.isFlutter(p.command)), xc = sum(ide) + sum(code) + sum(build) + sum(service);
  if (ide.length) add({ text: `Xcode: ${fmt(sum(ide))}`, mb: sum(ide), sub: 'The app itself, without its helpers.' });
  if (code.length) add({ text: `Xcode's code helper: ${fmt(sum(code))}`, mb: sum(code), sub: 'SourceKit. It gives code suggestions and marks mistakes while you type.' });
  if (build.length) add({ text: `Xcode's tools are building: ${fmt(sum(build))}`, mb: sum(build), sub: 'These programs end when the build ends.' });
  if (service.length) add({ text: `Xcode's build helper: ${fmt(sum(service))}`, mb: sum(service), sub: 'It plans the builds. That it runs doesn\'t mean a build is going on.' });
  if (studio.length) add({ text: `Android Studio: ${fmt(sum(studio))}`, mb: sum(studio), sub: here.length ? 'Its Gradle and Kotlin build helpers are in the Java row.' : 'It is counted in the Java row, not in the total here.' });
  if (flutter.length) add({ text: `${plural(flutter.length, 'Flutter and Dart helper')}: ${fmt(sum(flutter))}`, mb: sum(flutter), sub: 'They check your code in the editor, and build the app while "flutter run" is on.' });
  if (adbOpen) add({ text: 'adb takes connections from other devices.', sub: 'adb controls your emulators and connected phones. Started with -a, it can be reached from your network. If you didn\'t mean this, stop it. The next adb command without -a starts it for this computer only.', lv: 'warn', copy: { label: 'Copy: stop adb', text: 'adb kill-server' } });
  // ---- disk ----
  const inUse = new Set(sims.map((s) => s.runtime)), idle = (runtimes || []).filter((r) => r.deletable && r.size >= GB && !inUse.has(r.name)), old = dark ? [] : idle.filter((r) => r.lastUsed != null && now - r.lastUsed > 90 * DAY), unsure = idle.filter((r) => r.lastUsed == null), size = (l) => fmt(l.reduce((a, r) => a + r.size, 0));
  if (old.length) add({ text: `Not used for 90 days: ${names(old)} for simulators, ${size(old)}.`, sub: 'Without it, simulators with that version can\'t start until Xcode downloads it again. You can also remove it in Xcode: Settings, Components.', copy: { label: 'Copy command', text: old.map((r) => `xcrun simctl runtime delete ${r.id}`).join(' && ') } });
  if (unsure.length) add({ text: `${names(unsure)} for simulators: ${size(unsure)} of disk.`, sub: 'When it was last used isn\'t known. Xcode lists these versions under Settings, Components.' });
  if (gone?.length && runtimes) { const [it, its] = gone.length === 1 ? ['it', 'its'] : ['them', 'their'];
    add({ text: `${plural(gone.length, 'simulator')} can't start: ${its} system version isn't installed.`, sub: `Removing ${it} frees disk space, but the apps and data in ${it} go too. To keep ${it}, install that version in Xcode.`, fix: { id: 'sim-delete-unavailable', label: 'Remove', confirm: `Remove ${names(gone)}? The apps and data in ${it} are deleted. This can't be undone.` } }); }
  const files = FILES.map(([k, n]) => [n, (caches || []).filter((c) => c.kind === k).reduce((a, c) => a + c.size, 0)]).filter(([, b]) => b >= GB);
  if (files.length) add({ text: `${files.map(([n, b]) => `${n} ${fmt(b)}`).join(', ')} on disk.`, sub: 'They are made or downloaded again when needed, and the next build takes longer. Clear them under Disk & caches.', link: 'caches' });

  const programs = sims.length + emus.length + extra.length, tools = xc + sum(studio) + sum(flutter) > 0;
  card.found = !!(xcode || android) || programs > 0 || tools; card.on = programs > 0 || tools; card.use = sum([...seen.values()]) + sum(window) + sum(emus) + xc + sum(here) + sum(flutter); if (dark) card.unread = true;
  card.ro = [[sims.length, 'simulators booted'], [emus.length, 'emulators'], [fmt(card.use), 'they use']];
  if (card.on) card.tiles = [['Simulators', String(sims.length), sims.length ? 'on now' : 'none is on'], ['Emulators', String(emus.length), emus.length ? 'on now' : 'none is on'], ['Xcode', xc ? fmt(xc) : 'Not open', xc ? 'with its helpers' : ''], ['All of this', fmt(card.use), total ? `${Math.round((100 * card.use) / total)}% of this computer's memory` : '']];
  if (seen.size) card.foot = 'A simulator is many programs. What they share is counted more than once, so it really takes less than the number here.';
  card.lv = worst(card.items); const w = card.items.find((i) => i.lv === 'warn');
  card.say = w ? w.text : dark ? 'A simulator is on, but Xcode didn\'t say which one.' : programs ? `${[sims.length && plural(sims.length, 'simulator'), emus.length && plural(emus.length, 'emulator'), copies.length && plural(copies.length, 'test copy', 'test copies'), previews.length && 'Xcode\'s previews'].filter(Boolean).join(' and ')} running.` : 'No simulators or emulators running.';
  return card;
}

module.exports = { ...R, judge };
