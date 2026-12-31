'use strict';
// lib/guide/apps.js: the tips for Docker and Java
const test = require('node:test');
const assert = require('node:assert');
const { docker, java } = require('../lib/guide/apps.js');
const GB = 2 ** 30, SIZES = [8, 16, 32, 64];
const HOSTS = ['docs.docker.com', 'docs.orbstack.dev', 'colima.run', 'docs.podman.io', 'docs.rancherdesktop.io', 'docs.oracle.com', 'docs.gradle.org', 'kotlinlang.org', 'openjdk.org'];
const HARM = /\b(prune|rm|rmi|down|stop|kill|pkill|restart|delete|remove|reset|drop|password|secret)\b|--volumes/i;
const base = (gb, more = {}) => ({ total: gb * GB, cpus: 10, linux: false, gb, ...more });
const at = (tips, re) => { const t = tips.filter((x) => re.test(x.text)); assert.equal(t.length, 1, String(re)); return t[0]; };
const FULL = { vm: 8 * GB, app: 'Docker Desktop', running: 5, bare: 3, noCheck: 2, open: ['db', 'cache'], heaps: [{ name: 'shop', max: 4 * GB }, { name: 'api', max: GB }], helpers: [{ name: 'Gradle 8.5 build helper', xmx: '2g' }, { name: 'Kotlin build helper', xmx: '' }], debugOpen: ['shop'] };
const NONE = { vm: null, app: '', running: 0, bare: 0, noCheck: 0, open: [], heaps: [], helpers: [], debugOpen: [] };
const NULLS = Object.fromEntries(Object.keys(FULL).map((k) => [k, null]));
const ODD = { vm: NaN, app: 7, running: -1, bare: 9, noCheck: 'x', open: 'db', heaps: [null, { max: NaN }, {}], helpers: [null, {}, { name: null, xmx: 'lots' }], debugOpen: 'shop' };
const LONG = { ...FULL, app: 'x'.repeat(200), open: Array(20).fill('n'.repeat(200)), debugOpen: [null, undefined, '', 'a', 'b'], helpers: Array(9).fill({ name: 'h'.repeat(200), xmx: '512m' }) };

test('every tip keeps the contract, for every size, system and reading', () => {
  for (const [id, part] of Object.entries({ docker, java })) for (const gb of SIZES) for (const linux of [false, true]) for (const more of [{}, FULL, NONE, NULLS, ODD, LONG, ...['OrbStack', 'Colima', 'Podman', 'Rancher Desktop'].map((app) => ({ ...FULL, app }))]) {
    const ctx = Object.freeze(base(gb, { ...more, linux })), tips = part(ctx);
    assert.ok(tips.length >= 5 && tips.length <= 7, `${id}: ${tips.length}`);
    assert.deepEqual([...new Set(tips.map((t) => t.angle))].sort(), ['data', 'memory', 'safety', 'speed']);
    assert.equal(tips[0].angle, 'memory');
    assert.equal(new Set(tips.map((t) => t.text)).size, tips.length);
    for (const t of tips) {
      assert.deepEqual(Object.keys(t).filter((k) => !['angle', 'text', 'sub', 'from', 'now', 'ok', 'copy'].includes(k)), []);
      assert.ok(t.text.length <= 70, `${t.text.length}: ${t.text}`); assert.ok(t.sub.length > 20 && t.sub.length <= 220, `${t.sub.length}: ${t.sub}`);
      const url = new URL(t.from); assert.equal(url.protocol, 'https:'); assert.ok(HOSTS.includes(url.hostname), t.from);
      if ('ok' in t) { assert.equal(typeof t.ok, 'boolean'); assert.ok(t.now, 'ok needs a reading'); }
      if ('now' in t) assert.ok(typeof t.now === 'string' && t.now && t.now.length <= 160, t.now);
      if ('copy' in t) { assert.ok(t.copy.label && t.copy.text); assert.doesNotMatch(t.copy.text, HARM); }
      assert.doesNotMatch([t.text, t.sub, t.now, t.copy?.label, t.copy?.text].filter((x) => x !== undefined).join('\n'), /NaN|undefined|null|Infinity|\[object|\u2014/);
    }
  }
});

test('nothing known or nothing running: no reading and no verdict', () => {
  for (const part of [docker, java]) for (const more of [{}, NONE, NULLS, ODD]) for (const t of part(base(16, more))) { assert.ok(!('now' in t), t.now); assert.ok(!('ok' in t), t.text); }
});

test('sizes grow with the computer', () => {
  const nums = (part, re, from = (t) => t.copy.text) => SIZES.map((gb) => { const [, n, u] = from(at(part(base(gb, { app: 'Colima' })), re)).match(/(\d+)\s*([mg]?)/i); return n * (/g/i.test(u) ? 1024 : 1); });
  const grows = (l) => l.every((x, i) => !i || x >= l[i - 1]) && l[3] > l[0];
  assert.deepEqual(nums(docker, /Give Docker about/), [2, 4, 8, 12]);
  assert.deepEqual(nums(docker, /container's memory/), [512, 1024, 2048, 3072]);
  assert.deepEqual(nums(java, /each app's heap/), [512, 1024, 2048, 4096]);
  assert.ok(grows(nums(java, /helper to/))); assert.ok(grows(nums(java, /at once/))); assert.ok(grows(nums(java, /helper after/)));
  for (const cpus of [1, 2, 4, 16]) for (const gb of SIZES) { const n = +at(java({ ...base(gb), cpus }), /at once/).copy.text.split('=')[1]; assert.ok(n >= 1 && n <= cpus); }
});

test('the virtual machine: fits, half of the computer, or a choice in between', () => {
  const vm = (gb, size, app = 'Docker Desktop') => at(docker(base(gb, { vm: size * GB, app })), /Give Docker about/);
  assert.equal(vm(16, 4).ok, true); assert.equal(vm(16, 2).ok, true); assert.equal(vm(16, 7.7).ok, false);
  assert.equal(vm(16, 6).ok, undefined); assert.match(vm(16, 6).now, /up to 6 GB/);
  assert.equal(vm(16, 8, 'OrbStack').ok, undefined); assert.match(vm(16, 8, 'OrbStack').copy.text, /memory_mib 4096$/);
  assert.equal(vm(16, 8).copy, undefined); assert.match(vm(32, 8, 'Colima').copy.text, /^colima start --memory 8$/);
});

test('native Linux has no virtual machine to set; Docker Desktop on Linux does', () => {
  for (const gb of SIZES) for (const more of [{}, { ...FULL, vm: null, app: '' }]) assert.doesNotMatch(JSON.stringify(docker(base(gb, { ...more, linux: true }))), /virtual machine|colima|orb config/i);
  assert.ok(at(docker(base(16, { linux: true, app: 'Docker Desktop', vm: 8 * GB })), /Give Docker about/).now);
});

test('containers: limits, health checks and open ports', () => {
  const tip = (re, more) => at(docker(base(16, { running: 3, ...more })), re);
  assert.equal(tip(/container's memory/, { bare: 0 }).ok, true); assert.equal(tip(/container's memory/, { bare: 1 }).ok, undefined); assert.match(tip(/container's memory/, { bare: 1 }).now, /^1 of 3 running has no limit$/);
  assert.equal(tip(/container's memory/, { bare: 3 }).ok, false); assert.equal(tip(/container's memory/, { bare: 0, running: 1 }).now, 'The one running has a limit');
  assert.equal(tip(/health checks/, { noCheck: 0 }).ok, true); assert.equal(tip(/health checks/, { noCheck: 2 }).ok, undefined); assert.ok(tip(/health checks/, { noCheck: 2 }).now);
  assert.equal(tip(/ports/, { open: [] }).ok, true); assert.equal(tip(/ports/, { open: ['db'] }).ok, false); assert.match(tip(/ports/, { open: ['a', 'b', 'c', 'd', 'e'] }).now, /a, b, c and 2 more$/);
});

test('Java: heaps, build helpers and debug ports', () => {
  const heap = (...l) => at(java(base(16, { heaps: l.map((g, i) => ({ name: `app${i}`, max: g && g * GB })) })), /each app's heap/);
  assert.equal(heap(1, 0.5).ok, true); assert.equal(heap(4).ok, undefined); assert.match(heap(4).now, /app0 may use up to 4 GB/);
  assert.equal(heap(4, 4, 4).ok, false); assert.match(heap(4, 4, 4).now, /3 apps may use up to 12 GB together/); assert.equal(heap(4, null).now, undefined);
  assert.match(at(java(base(32)), /each app's heap/).sub, /8 GB here/);
  const help = (...l) => at(java(base(16, { helpers: l.map((xmx) => ({ name: 'Gradle', xmx })) })), /helper to/);
  assert.equal(help('2g').ok, true); assert.equal(help('2048M', '512m').ok, true); assert.equal(help('4g').ok, undefined); assert.equal(help('4g', '4096m').ok, false);
  assert.equal(help('1g', '').ok, undefined); assert.match(help('1g', '').now, /up to 1 GB, and 1 more$/); assert.equal(help('').now, undefined);
  const debug = (more) => at(java(base(16, more)), /debug port/).ok, heaps = [{ name: 'a', max: GB }];
  assert.equal(debug({ debugOpen: ['a'] }), false); assert.equal(debug({ debugOpen: [], heaps }), true); assert.equal(debug({ debugOpen: [] }), undefined); assert.equal(debug({ heaps }), undefined);
});

test('Docker Desktop: one of its modes needs 4 GB, said where less is suggested', () => {
  const vm = (gb, app) => docker({ total: gb * 2 ** 30, gb, cpus: 8, linux: false, app })[0].sub;
  assert.match(vm(8, 'Docker Desktop'), /VMM mode needs 4 GB/); assert.doesNotMatch(vm(16, 'Docker Desktop'), /VMM/); assert.doesNotMatch(vm(8, 'Colima'), /VMM/);
});
