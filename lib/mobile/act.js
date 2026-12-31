// iOS & Android: the buttons. Each looks again right before it acts, and does only what was offered.
// d: { run(cmd, args, ms), list(): processes now, held(true): port → [{ pid, host }] now, adb(): path or null, alive(pid), wait: ms }
//
// An emulator is closed with `adb -s emulator-<port> emu kill`, never with a signal to its process. With -s and a number, adb
// talks to that emulator directly (client/console.cpp in its source), so this doesn't start adb's background server.
'use strict';
const { sameProc } = require('../identity.js');
const R = require('./read.js');
const no = (msg) => ({ ok: false, msg }), first = (r) => String(r.err || '').split('\n').find((l) => l.trim())?.slice(0, 200) || 'no reason given';
const BOOTED = ['simctl', 'list', 'devices', 'booted', '-j'], GONE = ['simctl', 'list', 'devices', 'unavailable', '-j'], RUNTIMES = ['simctl', 'runtime', 'list', '-j'];

async function closeEmulator(d, was) {
  const p = (await d.list()).find((x) => x.pid === was.pid), e = p && R.emulatorOf(p.command), adb = d.adb();
  if (!e || !p.mine || p.command !== was.command || !sameProc(was, p)) return no('That emulator isn\'t running any more.');
  const other = 'Nothing was done. Close its window, or stop it in Android Studio\'s Device Manager.', port = R.consolePort(p.pid, await d.held(true));
  if (!adb || !port) return no(`Brynfort couldn't tell how to reach this emulator. ${other}`);
  const to = ['-s', `emulator-${port}`, 'emu'], who = await d.run(adb, [...to, 'avd', 'name'], 8000);
  if (!who.ok || !who.out.split(/\r?\n/).some((l) => l.trim() === e.name)) return no(`The emulator didn't confirm its name. ${other}`);
  const r = await d.run(adb, [...to, 'kill'], 20000); if (!r.ok) return no(`The emulator didn't take it: ${first(r)}`);
  const wait = d.wait ?? 15000, end = Date.now() + wait;
  while (d.alive(p.pid)) { if (Date.now() >= end) return { ok: true, msg: `${e.name} was asked to close. It hasn't ended yet.` }; await new Promise((go) => setTimeout(go, Math.min(500, wait))); }
  return { ok: true, msg: `Closed ${e.name}.` };
}
// udids: the simulators the page offered
async function shutdown(d, udids) {
  const list = await d.list(), l = await d.run('xcrun', BOOTED, 8000), on = l.ok ? R.parseBooted(l.out) : null; if (!on || !list.length) return no('Brynfort couldn\'t look again, so nothing was done.');
  const now = on.filter((x) => udids.includes(x.udid)); if (!now.length) return no('It isn\'t running any more.');
  const sims = R.simulators(list); if (now.some((x) => sims.get(x.udid.toUpperCase())?.tests || /^Clone \d+ of /.test(x.name)) || (udids.length > 1 && R.testRun(list))) return no('Tests run on it now, so nothing was done.');
  const bad = []; for (const x of now) { const r = await d.run('xcrun', ['simctl', 'shutdown', x.udid], 60000); if (!r.ok) bad.push(`${x.name}: ${first(r)}`); }
  return bad.length ? no(bad.join('. ')) : { ok: true, msg: `Shut down ${now.map((x) => x.name).join(', ')}.` };
}
async function removeGone(d, udids) {
  const l = await d.run('xcrun', GONE, 8000), gone = l.ok ? R.parseGone(l.out) : null; if (!gone) return no('Brynfort couldn\'t look again, so nothing was removed.');
  const now = gone.filter((x) => udids.includes(x.udid)); if (!now.length) return no('They can be used again, or are gone already. Nothing was removed.');
  const r = await d.run('xcrun', ['simctl', 'delete', ...now.map((x) => x.udid)], 120000);
  return r.ok ? { ok: true, msg: `Removed ${now.length === 1 ? 'one simulator' : `${now.length} simulators`}.` } : no(first(r));
}
module.exports = { closeEmulator, shutdown, removeGone, BOOTED, GONE, RUNTIMES };
