// iOS & Android: what the process list, `xcrun simctl … -j` and an emulator's settings file say. Pure.
// What couldn't be read is null, never an empty list: "not known" and "none" are two answers.
'use strict';
const { plain } = require('../identity.js');
const { GB, MB } = require('../stacks/common.js');

const UUID = /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;
const json = (text) => { try { const j = JSON.parse(String(text || '')); return j && typeof j === 'object' ? j : null; } catch { return null; } };
const runtimeName = (id) => plain(String(id || '').replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, '').replace(/^(iOS|watchOS|tvOS|xrOS|visionOS)-(\d+)-(\d+)(?:-(\d+))?$/, (m, os, a, b, c) => `${os.replace('xrOS', 'visionOS')} ${a}.${b}${c ? '.' + c : ''}`));
// `simctl list devices …`: { devices: { <runtime>: [{ udid, name, state }] } }
function devices(text) {
  const j = json(text); if (!j || !j.devices || typeof j.devices !== 'object') return null;
  return Object.entries(j.devices).flatMap(([rt, l]) => (Array.isArray(l) ? l : []).filter((d) => UUID.test(d?.udid)).map((d) => ({ udid: d.udid, name: plain(d.name) || 'A simulator', runtime: runtimeName(rt), state: d.state })));
}
const parseBooted = (text) => devices(text)?.filter((d) => d.state === 'Booted').map(({ udid, name, runtime }) => ({ udid, name, runtime })) ?? null;
const parseGone = (text) => devices(text)?.map(({ udid, name }) => ({ udid, name })) ?? null;
// `simctl runtime list`: { <id>: { identifier, version, platformIdentifier, sizeBytes, lastUsedAt?, deletable } }
const OS = { iphonesimulator: 'iOS', watchsimulator: 'watchOS', appletvsimulator: 'tvOS', xrsimulator: 'visionOS' };
function parseRuntimes(text) {
  const j = json(text); if (!j) return null;
  return Object.values(j).filter((r) => UUID.test(r?.identifier)).map((r) => { const os = String(r.platformIdentifier || '').replace(/^com\.apple\.platform\./, ''), used = Date.parse(r.lastUsedAt);
    return { id: r.identifier, name: plain(`${OS[os] || os} ${r.version || ''}`), size: +r.sizeBytes || 0, lastUsed: Number.isFinite(used) ? used : null, deletable: r.deletable !== false }; });
}

// ---- processes ----
// the program itself, without its options: a folder with a space in its name stays whole, but `sh -c /…/emulator` is a shell
const program = (command) => String(command || '').split(/\s[-@]/)[0];
// an Android emulator → { name, ram: bytes from -memory or null, unsaved: started without saving its state }, else null
function emulatorOf(command) {
  const c = String(command || ''), exe = program(c); if (!/(^|\/)(qemu-system-[\w-]+|emulator(64)?(-[\w-]+)?)$/.test(exe) || (/\s/.test(exe) && (!exe.startsWith('/') || /\s\//.test(exe)))) return null;
  const name = (c.match(/\s(?:-avd\s+|@)([\w.-]+)/) || [])[1]; if (!name) return null; const mb = +(c.match(/\s-memory\s+(\d{3,6})(\s|$)/) || [])[1];
  return { name, ram: mb ? mb * MB : null, unsaved: /\s-no-snapshot(-save)?(\s|$)/.test(c) };
}
// config.ini of an emulator: hw.ramSize=2048, 2048M or 2G
function ramOf(text) { const m = String(text || '').match(/^hw\.ramSize\s*=\s*(\d+)\s*([MG]?)/mi); return m && +m[1] ? +m[1] * (m[2].toUpperCase() === 'G' ? GB : MB) : null; }

const TESTS = /-Runner\.app\/|\/XCTRunner(\s|$)|\/xctest(\s|$)/;
const testRun = (procs) => procs.some((p) => p.mine && /^(\S*\/)?xcodebuild\s(.*\s)?test(-without-building)?(\s|$)/.test(p.command));
// every simulator that runs, from the processes alone: its first program names its folder, and the system's own programs are its children
// → udid → { rss, n, kind: 'sim' | 'test' | 'preview', tests, apps, etime, pids }
function simulators(procs) {
  const mine = procs.filter((p) => p.mine), kids = new Map(), out = new Map(), seen = new Set();
  for (const p of mine) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const add = (s, p) => {
    if (seen.has(p.pid)) return; seen.add(p.pid); s.pids.push(p.pid); s.rss += p.rss; s.n++; if (TESTS.test(p.command)) s.tests = true;
    const app = p.command.match(/\/Containers\/Bundle\/Application\/[^/]+\/([^/]+)\.app\/(?!PlugIns\/|Frameworks\/|Extensions\/)/); if (app && !TESTS.test(p.command)) s.apps.add(plain(app[1], 40));
    if (p.pid > 1) for (const k of kids.get(p.pid) || []) add(s, k); // everything is a child of 1
  };
  for (const p of mine) {
    const m = p.command.match(/\/(CoreSimulator\/Devices|XCTestDevices|Previews\/Simulator Devices)\/([0-9A-Fa-f-]{36})\//); if (!m || !UUID.test(m[2])) continue;
    const id = m[2].toUpperCase(); if (!out.has(id)) out.set(id, { rss: 0, n: 0, kind: { X: 'test', P: 'preview' }[m[1][0]] || 'sim', tests: false, apps: new Set(), etime: '', pids: [] });
    if (/^(\S*\/)?launchd_sim\s/.test(p.command)) out.get(id).etime = p.etime || '';
    add(out.get(id), p);
  }
  return out;
}
// Xcode's own parts. git, python and other tools that only live in its folder are not among them
function xcodePart(command) {
  const c = (String(command || '').match(/^\/.*?\/Xcode[^/]*\.app\/Contents\/(.*)$/) || [])[1]; if (!c) return null;
  if (/^MacOS\/Xcode(\s|$)/.test(c)) return 'app';
  if (/^[^\s]*\/(SourceKitService|sourcekit-lsp)(\s|$)/.test(c)) return 'code';
  if (/^[^\s]*\/(XCBBuildService|SWBBuildService)(\s|$)/.test(c)) return 'service';
  return /^[^\s]*\/(swift-frontend|swift-driver|swiftc|clang|ld|actool|ibtool|ibtoold|xcodebuild)(\s|$)/.test(c) ? 'build' : null;
}
const isStudio = (command) => /^\/.*\/Android Studio[^/]*\.app\/Contents\/MacOS\/studio(\s|$)|^\/\S*\/android-studio\/bin\/studio(\s|$)/.test(command);
const isFlutter = (command) => /^(\S*\/)?dart(aotruntime|vm)?\s/.test(command) && /\slanguage-server(\s|$)|analysis_server|frontend_server|flutter_tools/.test(command);

// ---- adb ----
const isAdb = (command) => /^(\S*\/)?adb(\s|$)/.test(String(command || '')), ANY = /^(\*|0\.0\.0\.0|\[?::\]?)$/;
// held: port → [{ pid, host }]. adb's server is for this computer only, unless it was started with -a. true, false, or null: no server seen
function adbOpen(procs, held) { const l = (held?.[5037] || []).filter((h) => procs.some((p) => p.pid === h.pid && isAdb(p.command))); return l.length ? l.some((h) => ANY.test(h.host)) : null; }
// an emulator listens on an even port from 5554 for its controls, and on the next one for adb. Not exactly one such pair: null
function consolePort(pid, held) {
  const has = (n) => (held?.[n] || []).some((h) => h.pid === pid), l = Object.keys(held || {}).map(Number).filter((n) => n >= 5554 && n <= 5682 && n % 2 === 0 && has(n) && has(n + 1));
  return l.length === 1 ? l[0] : null;
}
module.exports = { runtimeName, parseBooted, parseGone, parseRuntimes, emulatorOf, ramOf, testRun, simulators, xcodePart, isStudio, isFlutter, isAdb, adbOpen, consolePort };
