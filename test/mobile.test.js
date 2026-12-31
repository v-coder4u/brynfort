// iOS & Android: the card (lib/stacks/mobile.js), what it reads (lib/mobile/read.js) and its buttons (lib/mobile/act.js).
// Made-up lists only: no simulator, emulator, xcrun or adb is started.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), M = require('../lib/stacks/mobile.js'), GB = 2 ** 30, MB = 2 ** 20;
const lib = (f) => { try { return require(`../lib/mobile/${f}.js`); } catch { return {}; } }, R = lib('read'), A = lib('act');
const U = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE', U2 = 'BBBBBBBB-BBBB-4CCC-8DDD-EEEEEEEEEEEE', RT = 'com.apple.CoreSimulator.SimRuntime.iOS-26-1';
const P = (pid, command, rss = 100 * MB, x = {}) => ({ pid, ppid: 1, command, rss, cpu: 0, etime: '02:14:09', mine: true, born: [1000, 2000], ...x });
const dev = (id) => `/Users/me/Library/Developer/CoreSimulator/Devices/${id}/data`, root = '/Library/Developer/CoreSimulator/Volumes/iOS_23B86/Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 26.1.simruntime/Contents/Resources/RuntimeRoot';
const sim = (id, pid) => [P(pid, `launchd_sim ${dev(id)}/var/run/launchd_bootstrap.plist`, 10 * MB), P(pid + 1, `${root}/usr/libexec/backboardd`, 200 * MB, { ppid: pid }), P(pid + 2, `${root}/System/Library/CoreServices/SpringBoard.app/SpringBoard`, 300 * MB, { ppid: pid })];
const EMU = '/Users/me/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64 -avd Pixel_8 -netdelay none';
const booted = [{ udid: U, name: 'iPhone 17', runtime: 'iOS 26.1' }], judge = (x) => M.judge({ procs: [], booted: [], runtimes: [], xcode: true, android: true, total: 16 * GB, ...x });
const words = (c) => [c.say, ...c.items.flatMap((i) => [i.text, i.sub, i.fix?.label, i.fix?.confirm, i.copy?.text])].filter(Boolean).join('\n'), fixes = (c) => c.items.filter((i) => i.fix).map((i) => i.fix.id);

test('a simulator\'s system programs count too: they run from the iOS version\'s own folder', () => {
  const c = judge({ procs: sim(U, 10), booted }); assert.equal(c.use, 510 * MB); assert.match(words(c), /iPhone 17 \(iOS 26\.1\)[^\n]*510 MB/);
});
test('Xcode didn\'t answer: which simulator runs is unknown, not "none"', () => {
  assert.equal(M.parseBooted(null), null); assert.equal(M.parseBooted('xcrun: error'), null); assert.deepEqual(M.parseBooted('{"devices":{}}'), []);
  const c = judge({ procs: sim(U, 10), booted: null }); assert.equal(c.on, true); assert.equal(c.unread, true); assert.equal(c.use, 510 * MB); assert.doesNotMatch(words(c), /No simulator/); assert.deepEqual(fixes(c), []);
});
test('a runtime whose last use isn\'t known is not called old', () => {
  const rt = (x) => M.parseRuntimes(JSON.stringify({ a: { identifier: U, version: '18.0', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 7 * GB, deletable: true, ...x } })), now = Date.parse('2026-12-31');
  for (const x of [{}, { lastUsedAt: 'soon' }]) { const c = judge({ runtimes: rt(x), now }); assert.doesNotMatch(words(c), /90 days|runtime delete/); assert.match(words(c), /isn't known/); }
  const c = judge({ runtimes: rt({ lastUsedAt: '2026-01-01T00:00:00Z' }), now }); assert.match(words(c), /90 days/); assert.match(words(c), /runtime delete/);
  assert.doesNotMatch(words(judge({ runtimes: rt({ lastUsedAt: '2026-01-01T00:00:00Z', version: '26.1' }), booted, procs: sim(U, 10), now })), /runtime delete/, 'one that runs now is in use');
  assert.equal(M.parseRuntimes('no'), null);
});
test('removing simulators says that their apps and data go too, and is offered only when the list of iOS versions could be read', () => {
  const gone = [{ udid: U, name: 'iPhone 14' }, { udid: U2, name: 'iPad' }], c = judge({ gone }), f = c.items.find((i) => i.fix?.id === 'sim-delete-unavailable');
  assert.doesNotMatch(words(c), /safe/i); assert.match(f.sub, /data/); assert.match(f.fix.confirm, /iPhone 14, iPad/); assert.match(f.fix.confirm, /can't be undone/); assert.deepEqual(fixes(judge({ gone, runtimes: null })), []);
});
test('an emulator: no promise that its state is saved, no "seconds", no size without a source', () => {
  const c = judge({ procs: [P(5, EMU, 3.4 * GB)], avdRam: { Pixel_8: 4 * GB }, close: new Set([5]) }), t = words(c);
  assert.doesNotMatch(t, /Quick Boot saves its state|in seconds|most apps/); assert.match(t, /set to 4 GB/); assert.deepEqual(fixes(c), ['emu-close:5']); assert.match(t, /can be lost/);
  const no = judge({ procs: [P(5, EMU)], close: new Set() }); assert.deepEqual(fixes(no), []); assert.match(words(no), /Device Manager/);
  assert.match(words(judge({ procs: [P(5, `${EMU} -no-snapshot-save`)], close: new Set([5]) })), /started without saving/);
});
test('only the emulator itself counts, not a shell or a search with its name', () => {
  const c = judge({ procs: [P(5, EMU, GB), P(6, 'sh -c /Users/me/Library/Android/sdk/emulator/emulator -avd Pixel_8'), P(7, 'grep qemu-system -avd Pixel_8')] }); assert.equal(c.use, GB); assert.equal(c.items.filter((i) => /^Android emulator/.test(i.text)).length, 1);
  assert.equal(R.emulatorOf(EMU).name, 'Pixel_8'); assert.equal(R.emulatorOf('/opt/my sdk/emulator/emulator @Pix.el-1').name, 'Pix.el-1'); assert.equal(R.emulatorOf('/opt/homebrew/bin/qemu-system-aarch64 -m 4096'), null);
  assert.equal(R.emulatorOf(`${EMU} -memory 3072`).ram, 3 * GB); assert.equal(R.emulatorOf(EMU).ram, null); assert.equal(R.ramOf('hw.ramSize=2048\n'), 2 * GB); assert.equal(R.ramOf('hw.ramSize = 2G'), 2 * GB); assert.equal(R.ramOf('x=1'), null);
});
test('a big emulator is a warning only when it is big for this computer', () => {
  const at = (total) => judge({ total: total * GB, procs: [P(5, EMU, 3.4 * GB)] }).lv; assert.equal(at(8), 'warn'); assert.equal(at(64), 'ok');
});
test('tests that run are seen: no button that would break them', () => {
  const run = P(20, `${dev(U)}/Containers/Bundle/Application/X/ShopUITests-Runner.app/ShopUITests-Runner`), c = judge({ procs: [...sim(U, 10), run], booted }); assert.match(words(c), /Tests run/); assert.deepEqual(fixes(c), []);
  const two = [...booted, { udid: U2, name: 'iPad', runtime: 'iOS 26.1' }], d = judge({ procs: [...sim(U, 10), ...sim(U2, 30), run], booted: two }); assert.deepEqual(fixes(d), [`sim-shutdown:${U2}`]);
  const e = judge({ procs: [...sim(U, 10), ...sim(U2, 30), P(50, '/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild test -scheme Shop')], booted: two }); assert.match(words(e), /A test run is going on/); assert.ok(!fixes(e).includes('sim-shutdown-all'));
});
test('an app that is open in a simulator is named; without one nobody is called idle', () => {
  assert.match(words(judge({ procs: [...sim(U, 10), P(20, `${dev(U)}/Containers/Bundle/Application/X/Shop.app/Shop`)], booted })), /Shop is open in it/);
  assert.match(words(judge({ procs: sim(U, 10), booted })), /No app of yours was seen/);
});
test('the copies Xcode makes for parallel tests are counted, and Brynfort leaves them alone', () => {
  const x = `/Users/me/Library/Developer/XCTestDevices/${U2}/data`, c = judge({ procs: [P(60, `launchd_sim ${x}/var/run/launchd_bootstrap.plist`, GB), P(61, `${root}/usr/libexec/backboardd`, GB, { ppid: 60 })] });
  assert.equal(c.use, 2 * GB); assert.match(words(c), /1 test copy/); assert.deepEqual(fixes(c), []); assert.equal(c.on, true);
});
test('Xcode, its code helper and builds; git and python from its folder are not Xcode', () => {
  const X = '/Applications/Xcode.app/Contents', c = judge({ procs: [P(1, `${X}/MacOS/Xcode`, GB), P(2, `${X}/SharedFrameworks/SourceKit.framework/Versions/A/XPCServices/com.apple.dt.SKAgent.xpc/Contents/MacOS/SourceKitService`, 900 * MB), P(3, `${X}/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/swift-frontend -c a.swift`, 300 * MB), P(4, `${X}/Developer/usr/bin/git status`, 50 * MB)] }), t = words(c);
  assert.match(t, /Xcode: 1 GB/); assert.match(t, /code helper: 900 MB/); assert.match(t, /building/i); assert.equal(c.use, GB + 1200 * MB);
});
test('Android Studio is counted once: here only when the Java row doesn\'t have it', () => {
  const s = P(9, '/Applications/Android Studio.app/Contents/MacOS/studio', 2 * GB); assert.equal(judge({ procs: [s], elsewhere: new Set([9]) }).use, 0); assert.match(words(judge({ procs: [s], elsewhere: new Set([9]) })), /Java row/); assert.equal(judge({ procs: [s] }).use, 2 * GB);
});
test('Flutter\'s helpers', () => {
  const c = judge({ procs: [P(1, '/Users/me/flutter/bin/cache/dart-sdk/bin/dart language-server --protocol=lsp', GB), P(2, '/Users/me/flutter/bin/cache/dart-sdk/bin/dartaotruntime /x/frontend_server_aot.dart.snapshot', 500 * MB)] }); assert.match(words(c), /2 Flutter and Dart helpers/); assert.equal(c.use, GB + 500 * MB);
});
test('adb that takes connections from other devices is a warning', () => {
  assert.equal(judge({ adbOpen: true }).lv, 'warn'); assert.match(words(judge({ adbOpen: true })), /other devices/); assert.equal(judge({ adbOpen: false }).lv, 'ok');
  const held = { 5037: [{ pid: 7, host: '*' }] }; assert.equal(R.adbOpen([P(7, 'adb -a nodaemon server')], held), true); assert.equal(R.adbOpen([P(7, '/opt/homebrew/bin/adb -L tcp:5037 fork-server server --reply-fd 4')], { 5037: [{ pid: 7, host: '127.0.0.1' }] }), false); for (const [l, h] of [[[P(7, 'node x')], held], [[], {}]]) assert.equal(R.adbOpen(l, h), null, 'no server seen');
});
test('names from Xcode are plain text and short', () => {
  const [d] = M.parseBooted(JSON.stringify({ devices: { [RT]: [{ udid: U, name: `a\u202e\n${'x'.repeat(300)}`, state: 'Booted' }] } })); assert.ok(d.name.length <= 60); assert.doesNotMatch(d.name, /[\n\u202e]/);
});
test('disk: only what the cache scan already has', () => {
  assert.match(words(judge({ caches: [{ kind: 'Xcode DerivedData', size: 9 * GB }] })), /Xcode's build files[^\n]*9 GB/); assert.doesNotMatch(words(judge({ caches: [] })), /build files/);
});

// ---------- the buttons ----------
const held = (pid, port = 5554) => ({ [port]: [{ pid, host: '127.0.0.1' }], [port + 1]: [{ pid, host: '127.0.0.1' }] });
function deps(o = {}) {
  const calls = [], st = { list: [P(5, EMU)], held: held(5), name: 'Pixel_8', booted: { [RT]: [{ udid: U, name: 'iPhone 17', state: 'Booted' }] }, gone: { [RT]: [{ udid: U, name: 'iPhone 14' }] }, gonePid: true, ...o };
  return { st, calls, did: () => calls.filter((c) => /shutdown|delete|emu kill/.test(c)), adb: () => ('adb' in st ? st.adb : '/x/adb'), list: async () => st.list, held: async () => st.held, wait: 5, alive: () => !st.gonePid,
    run: async (cmd, a) => { calls.push(`${cmd} ${a.join(' ')}`); const k = a.join(' '); if (/avd name/.test(k)) return { ok: true, out: `${st.name}\r\nOK\r\n`, err: '' };
      if (/list devices booted/.test(k)) return st.fail ? { ok: false, out: '', err: 'x' } : { ok: true, out: JSON.stringify({ devices: st.booted }), err: '' }; if (/list devices unavailable/.test(k)) return { ok: true, out: JSON.stringify({ devices: st.gone }), err: '' }; return { ok: true, out: 'OK', err: '' }; } };
}
test('closing an emulator asks that one emulator, by its own number, and never starts adb\'s server', async () => {
  const d = deps(), r = await A.closeEmulator(d, P(5, EMU)); assert.equal(r.ok, true); assert.deepEqual(d.calls, ['/x/adb -s emulator-5554 emu avd name', '/x/adb -s emulator-5554 emu kill']);
});
test('nothing is closed when it is another emulator, another process, or can\'t be told', async () => {
  for (const o of [{ name: 'Tablet' }, { name: '' }, { list: [] }, { list: [P(5, EMU, 1, { born: [900000, 901000] })] }, { list: [P(5, 'node x')] }, { held: {} }, { held: held(6) }, { held: { 5554: [{ pid: 5, host: '127.0.0.1' }] } }, { held: { ...held(5), ...held(5, 5560) } }, { adb: null }]) {
    const d = deps(o), r = await A.closeEmulator(d, P(5, EMU)); assert.equal(r.ok, false, JSON.stringify(o)); assert.deepEqual(d.did(), []); }
});
test('an emulator that needs time to close isn\'t called closed', async () => { const r = await A.closeEmulator(deps({ gonePid: false }), P(5, EMU)); assert.equal(r.ok, true); assert.match(r.msg, /asked/i); });
test('shutting down: only the ones offered, only when still on, never under a test that started since', async () => {
  let d = deps({ list: sim(U, 10) }); assert.equal((await A.shutdown(d, [U, U2])).ok, true); assert.deepEqual(d.did(), [`xcrun simctl shutdown ${U}`]);
  d = deps({ list: [...sim(U, 10), P(20, `${dev(U)}/x/ATests-Runner.app/ATests-Runner`)] }); assert.equal((await A.shutdown(d, [U])).ok, false); assert.deepEqual(d.did(), []);
  for (const o of [{ fail: true, list: sim(U, 10) }, { booted: {}, list: sim(U, 10) }, { list: [] }]) { d = deps(o); assert.equal((await A.shutdown(d, [U])).ok, false); assert.deepEqual(d.did(), []); }
});
test('removing: exactly the simulators that were named, and only those still without their iOS version', async () => {
  let d = deps(); assert.equal((await A.removeGone(d, [U, U2])).ok, true); assert.deepEqual(d.did(), [`xcrun simctl delete ${U}`]);
  d = deps({ gone: { [RT]: [{ udid: U2, name: 'new' }] } }); assert.equal((await A.removeGone(d, [U])).ok, false); assert.deepEqual(d.did(), []);
});

// ---------- the server's part ----------
const { loadServer } = require('./helpers.js'), S = loadServer('mobile');
function hooks(t, o) { const was = { ...S._mobHooks }, d = deps(o); S.MOB.t = 0; S.NEXT_FIXES.clear(); Object.assign(S._mobHooks, { run: d.run, adb: d.adb, list: d.list, held: d.held, alive: d.alive, wait: 5, xcode: () => o.xcode ?? true }); t.after(() => { for (const k of Object.keys(S._mobHooks)) delete S._mobHooks[k]; Object.assign(S._mobHooks, was); S.MOB.t = 0; S.NEXT_FIXES.clear(); }); return d; }
test('looking never runs adb, and every button on the card has its action', async (t) => {
  const list = [P(5, EMU), ...sim(U, 10)], d = hooks(t, { list }), c = await S.mobileCard(list);
  assert.ok(!d.calls.some((x) => /adb/.test(x))); assert.ok(d.calls.every((x) => /^xcrun simctl (list|runtime list)/.test(x)), d.calls.join()); assert.deepEqual(fixes(c).map((x) => `mobile:${x}`).sort(), [...S.NEXT_FIXES.keys()].sort()); assert.ok(fixes(c).includes('emu-close:5')); assert.ok(c.guide.tips.length > 4);
  assert.equal((await S.NEXT_FIXES.get('mobile:emu-close:5')()).ok, true); assert.deepEqual(d.did(), ['/x/adb -s emulator-5554 emu kill']);
});
test('what is installed is asked once in 10 minutes, and Xcode isn\'t asked at all without Xcode', async (t) => {
  const d = hooks(t, { list: [] }); await S.mobileCard([]); const n = d.calls.length; await S.mobileCard([]); assert.equal(n, 2); assert.equal(d.calls.length, 2, 'the made-up runtime list is readable JSON or this asks again');
  const e = hooks(t, { list: [], xcode: false }); await S.mobileCard([]); assert.equal(e.calls.length, 0);
});
test('without a way to reach the emulator there is no button', async (t) => {
  const list = [P(5, EMU)]; for (const o of [{ adb: null }, { held: {} }]) { hooks(t, { list, ...o }); assert.deepEqual(fixes(await S.mobileCard(list)).filter((x) => /emu/.test(x)), []); }
});

// ---------- Smart settings ----------
const G = require('../lib/guide/index.js'), guide = (gb, x = {}) => G.guide('mobile', { total: gb * GB, cpus: 8, linux: false, ...x }), tip = (g, re) => g.tips.find((t) => re.test(t.text));
test('tips for every size: official pages, short, and no verdict without a reading', () => {
  for (const gb of [8, 16, 32, 64]) for (const x of [{}, { linux: true }, { xcode: true, android: false }, { xcode: false, android: true }, { emulators: [null, {}], on: -1, runtimes: 'x', studioHeap: NaN, adb: null }]) {
    const g = guide(gb, x); assert.ok(g.tips.length >= 3 && g.tips.length <= 7, String(g.tips.length)); assert.doesNotMatch(JSON.stringify(g), /undefined|NaN|null|—/);
    for (const t of g.tips) { assert.ok(t.text.length <= 70, t.text); assert.ok(t.sub.length <= 240, `${t.sub.length} ${t.sub}`); assert.match(t.from, /^https:\/\/(developer\.android\.com|developer\.apple\.com|android\.googlesource\.com)\//); assert.equal(t.ok, undefined); assert.equal(t.now, undefined); }
  }
  assert.doesNotMatch(JSON.stringify(guide(16, { linux: true })), /xcodebuild|In Xcode/); assert.doesNotMatch(JSON.stringify(guide(16, { xcode: true, android: false })), /emulator about|adb/); assert.doesNotMatch(JSON.stringify(guide(16, { xcode: false, android: true })), /xcodebuild|In Xcode/);
});
test('what is set here is compared only when it was read', () => {
  const ram = (gb, n, more = []) => tip(guide(gb, { emulators: [{ name: 'Pixel', ram: n && n * GB }, ...more] }), /Android emulator/);
  assert.equal(ram(8, 2).ok, true); assert.equal(ram(8, 4).ok, false); assert.equal(ram(16, 3).ok, undefined); assert.equal(ram(64, 6).ok, undefined); assert.equal(ram(8, null).now, undefined); assert.equal(ram(8, 2, [{ name: 'b', ram: null }]).ok, undefined, 'one unknown: no praise');
  assert.equal(tip(guide(16, { on: 2 }), /Keep one/).ok, false); assert.equal(tip(guide(64, { on: 2 }), /Keep one/).ok, undefined); assert.equal(tip(guide(16, { on: 1 }), /Keep one/).ok, true);
  assert.equal(tip(guide(16, { adb: true }), /adb/).ok, false); assert.equal(tip(guide(16, { studioHeap: 2 * GB }), /Studio/).ok, true); assert.equal(tip(guide(16, { studioHeap: 5 * GB }), /Studio/).ok, false);
});
