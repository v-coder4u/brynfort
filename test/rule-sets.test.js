// The made-up test sets (test/sets) and the recorded results: a change to the guard's or the scanner's rules may not make
// them worse. To see which examples: node tools/measure-rules.js. After adding examples, or to keep a better result: --save.
// Commands are judged as text and files are built in memory: nothing is run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const M = require('../tools/measure-rules.js');
const { GROUPS } = require('../lib/security/hook.js');
const E = require('../lib/scan/engine.js');

const guard = M.guardItems(), scan = M.scanItems(), result = M.measure();

test('no worse than the recorded results', () => {
  assert.deepEqual(M.worse(result.counts, JSON.parse(fs.readFileSync(M.BASELINE, 'utf8'))), []);
});

test('worse is noticed: a new wrong question, a new miss, an example taken away', () => {
  const at = (wrong, missed, n = 9) => ({ guard: { tuning: { harmless: { git: [n, wrong] }, risky: { wipe: [4, missed, 0] } }, 'held back': { harmless: {}, risky: {} } } });
  assert.deepEqual(M.worse(at(1, 1), at(1, 1)), []);
  assert.deepEqual(M.worse(at(0, 0), at(1, 1)), [], 'better is fine');
  assert.match(M.worse(at(2, 1), at(1, 1)).join(), /git: 2 wrong questions, was 1/);
  assert.match(M.worse(at(1, 2), at(1, 1)).join(), /wipe: 2 missed, was 1/);
  assert.match(M.worse(at(0, 0, 8), at(1, 1)).join(), /8 items, recorded with 9/);
});

test('every label is a real one, every group and every bundled rule has examples, and nothing is there twice', () => {
  for (const x of guard) if (x.risky) assert.ok(GROUPS.includes(x.group), x.group);
  for (const g of GROUPS) for (const part of ['tuning', 'held back']) assert.ok(guard.some((x) => x.risky && x.group === g && x.part === part), `${g}: none in the ${part} part`);
  for (const r of E.bundled().rules.rules) assert.ok(scan.some((x) => x.group === r.name), `${r.name} has no example`);
  assert.equal(new Set(scan.map((x) => x.name)).size, scan.length);
  const lines = fs.readFileSync(path.join(M.SETS, 'guard.jsonl'), 'utf8').trim().split('\n').map((l) => { const { want, about, ...x } = JSON.parse(l); return JSON.stringify(x); });
  assert.equal(new Set(lines).size, lines.length);
});

test('about 30% is held back, and the report never names those', () => {
  for (const set of [guard, scan]) { const n = set.filter((x) => x.part === 'held back').length / set.length; assert.ok(n > 0.2 && n < 0.4, String(n)); }
  const held = new Set([...guard, ...scan].filter((x) => x.part === 'held back').map((x) => x.name));
  assert.deepEqual(result.named.filter((x) => held.has(x.name)).length, 0);
  assert.ok(M.report(result).startsWith(M.HEADER));
  assert.match(M.HEADER, /made-up[\s\S]*say nothing about how much real-world malware/);
});

test('addresses in the commands are reserved ones', () => {
  for (const x of guard) for (const m of x.name.matchAll(/(?:\w:\/\/(?:[\w.-]+(?::\w+)?@)?|\b\w+@)([\w-]+(?:\.[\w-]+)+)(?=[:/\s'"]|$)/g)) {
    if (/^(\d+\.\d+\.\d+|latest)$/.test(m[1])) continue; // a package's version
    assert.match(m[1], /^(127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.\d+|(.+\.)?example\.(com|net|org))$/, x.name);
  }
});
