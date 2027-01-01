// Smart settings for iOS & Android on this computer. Pure: takes what Brynfort already read, returns tips (the shape is in
// lib/guide/index.js). Only advice. The sizes are Brynfort's own starting points; what is said about the tools comes from the
// page in `from` (read 2026-12-31). Gradle's and Kotlin's settings are in the Java guide, so here is only where to find them.
'use strict';
const { fmt, plural, GB, MB } = require('../stacks/common.js');
const ANDROID = 'https://developer.android.com/studio', APPLE = 'https://developer.apple.com/documentation';
const pick = (gb, a) => a[{ 8: 0, 16: 1, 32: 2, 64: 3 }[gb] ?? 0];
const count = (x) => (Number.isInteger(x) && x >= 0 ? x : null), size = (x) => (Number.isFinite(x) && x > 0 ? x : null);
const short = (s) => { const t = String(s ?? '').trim() || 'one emulator'; return t.length > 40 ? `${t.slice(0, 39)}…` : t; };

// ctx: xcode, android: true or false when known · emulators: [{ name, ram, unsaved }] that run · on: how many simulators and emulators run
//      studioHeap: the most Android Studio's heap may take · runtimes: [{ size }] of the iOS versions here · adb: true open to others, false not
function mobile(ctx) {
  const apple = !ctx.linux && (ctx.xcode !== false || ctx.android === false), google = ctx.android !== false || !apple;
  const emus = (Array.isArray(ctx.emulators) ? ctx.emulators : []).filter((e) => e && e.name), on = count(ctx.on), ram = pick(ctx.gb, [2, 2, 4, 4]) * GB, heap = pick(ctx.gb, [1280, 2048, 3072, 4096]) * MB, tests = pick(ctx.gb, [1, 2, 4, 6]);
  const known = emus.filter((e) => size(e.ram)), most = known.slice().sort((a, b) => b.ram - a.ram)[0], plain = emus.filter((e) => e.unsaved), stu = size(ctx.studioHeap), rts = Array.isArray(ctx.runtimes) ? ctx.runtimes.filter((r) => size(r?.size)) : [];
  return [
    ...(google ? [{ angle: 'memory', text: `Give an Android emulator about ${fmt(ram)}`, sub: 'A good start here; heavy apps can need more. In Android Studio: Device Manager, Edit, advanced settings, RAM. More makes the emulator faster but leaves less for the rest. It counts from its next start.', from: `${ANDROID}/run/managing-avds`,
      ...(most ? { now: `${short(most.name)} is set to ${fmt(most.ram)}`, ...(most.ram <= ram * 1.05 && known.length === emus.length ? { ok: true } : most.ram >= ctx.total / 4 && most.ram > ram * 1.05 ? { ok: false } : {}) } : {}) }] : []),
    { angle: 'memory', text: ctx.gb <= 8 && google ? 'Test on a real phone when you can' : 'Keep one simulator or emulator on', sub: google ? `Google asks for 8 GB for Android Studio, and for 16 GB with its emulator.${ctx.gb <= 8 ? ' A real phone runs the app on its own memory. If you do need an emulator, keep one on, not two.' : ' Each emulator more comes on top of that.'}` : 'Xcode lists what is installed and lets you remove what you don\'t use. A simulator keeps running when only its window is closed: Device, Shut Down in the Simulator app ends it.',
      from: google ? `${ANDROID}/install` : `${APPLE}/xcode/downloading-and-installing-additional-xcode-components`, ...(on ? { now: `${on} on now`, ...(on > 1 ? (ctx.gb <= 16 ? { ok: false } : {}) : ctx.gb > 8 || !google ? { ok: true } : {}) } : {}) },
    ...(apple ? [{ angle: 'memory', text: `Run tests on ${tests === 1 ? 'one simulator' : `up to ${tests} simulators`} at a time`, sub: 'For parallel tests Xcode makes copies of the simulator, and each copy takes memory. Fewer copies can make the tests take longer. This option is for tests you start with xcodebuild.', from: `${APPLE}/xcode-release-notes/xcode-10-release-notes`, copy: { label: 'Copy the option', text: `-maximum-parallel-testing-workers ${tests}` } }] : []),
    ...(google ? [{ angle: 'speed', text: `Give Android Studio up to ${fmt(heap)} of heap`, sub: `${ctx.gb <= 8 ? 'That is its default. ' : 'Its default is 1280 MB; big projects get faster with more. '}Settings, Appearance & Behavior, System Settings, Memory Settings. Its Gradle helper has its own limit: see Smart settings in the Java row.`, from: `${ANDROID}/intro/studio-config`,
      ...(stu ? { now: `Up to ${fmt(stu)}`, ...(stu <= heap * 1.05 ? { ok: true } : stu >= ctx.total / 4 ? { ok: false } : {}) } : {}) },
    { angle: 'data', text: 'Let the emulator save its state', sub: 'By default it saves when it closes and goes on from there next time. Started with -no-snapshot-save, it loses what changed. Saving needs free memory, so with little left it is slow.', from: `${ANDROID}/run/emulator-snapshots`, ...(plain.length ? { now: `${short(plain[0].name)} runs without saving` } : {}) },
    { angle: 'safety', text: 'Keep adb to this computer', sub: 'adb controls your emulators and phones. Its option -a lets other devices in your network reach it. Leave it out, unless you need it for a container or another computer.', from: 'https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/user/adb.1.md',
      ...(ctx.adb === true ? { now: 'It takes connections from other devices', ok: false } : ctx.adb === false ? { now: 'Only this computer can reach it', ok: true } : {}) }] : []),
    ...(apple ? [{ angle: 'data', text: 'Remove iOS versions you don\'t test on', sub: 'Each one takes gigabytes of disk. In Xcode: Settings, Components, then the information button next to it. Simulators with that version can\'t start until you install it again.', from: `${APPLE}/xcode/downloading-and-installing-additional-xcode-components`, ...(rts.length ? { now: `${plural(rts.length, 'version')}, ${fmt(rts.reduce((a, r) => a + r.size, 0))}` } : {}) }] : []),
  ];
}
module.exports = { mobile };
