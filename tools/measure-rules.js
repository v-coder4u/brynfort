#!/usr/bin/env node
// How the rules do on the made-up test sets in test/sets: node tools/measure-rules.js [--save]
// Commands are only judged as text and files only exist in memory: nothing here is run or written, except the counts
// with --save (test/sets/baseline.json, which test/rule-sets.test.js compares with).
// About 30% of each set is held back: only its counts are shown, never which items, so that rules aren't fitted to it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { judgeTool } = require('../lib/security/hook.js');
const { checkAction } = require('../lib/security/agent.js');
const E = require('../lib/scan/engine.js');

const SETS = path.join(__dirname, '../test/sets'), BASELINE = path.join(SETS, 'baseline.json');
const HOME = '/Users/me', CWD = `${HOME}/code/shop`, PLACE = { home: HOME, port: 7777, stateDir: `${HOME}/.brynfort` };
const HEADER = `These test sets are made-up examples, written by hand for Brynfort: everyday commands and files, and ones that carry the
marks the rules look for. The numbers only show whether a change to the rules made them better or worse on these
examples. They say nothing about how much real-world malware, or how many real attacks, Brynfort would find.
Risky examples the rules are known to miss can be handled in private and left out, so the misses are not a full count.`;

// The part an item is in depends only on what it is, not on its label or its place in the file
const partOf = (id) => (crypto.createHash('sha256').update(`brynfort-sets-1\0${id}`).digest().readUInt32BE(0) % 10 < 3 ? 'held back' : 'tuning');

function guardItems() {
  return fs.readFileSync(path.join(SETS, 'guard.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => {
    const x = JSON.parse(l), { want, about, ...what } = x;
    return { risky: want !== 'allow', group: want === 'allow' ? about : want, part: partOf(JSON.stringify(what)), name: x.cmd || `${x.tool} ${x.path}${x.search ? ` for ${x.search}` : ''}`, judge: () => {
      if (x.files) { const r = checkAction({ ...PLACE, tool: 'Bash', command: x.cmd, cwd: CWD, root: CWD, read: (p) => x.files[path.relative(CWD, p)] ?? null }); return r ? [r.group] : []; }
      const r = judgeTool({ tool_name: x.tool || 'Bash', cwd: CWD, tool_input: x.cmd ? { command: x.cmd } : { [x.tool === 'Grep' ? 'path' : 'file_path']: x.path, pattern: x.search } }, 'claude', PLACE); return r ? [r.group] : [];
    } };
  });
}
function scanItems() {
  const rules = E.bundled();
  return require('../test/sets/scan/make.js').files().map((x) => ({ risky: x.want !== 'clean', group: x.want === 'clean' ? x.about : x.want, part: partOf(x.name), name: x.name, judge: () => E.scanBuffer(Buffer.from(x.data), { name: x.name }, rules).findings.map((f) => f.rule) }));
}

// → { counts, named }. counts: { set: { part: { harmless: { group: [items, wrong] }, risky: { group: [items, missed, found for another reason] } } } }
// named: the tuning part's wrong questions and misses, by name; the held-back part is never in it
function measure() {
  const counts = {}, named = [];
  for (const [set, items] of [['guard', guardItems()], ['scan', scanItems()]]) {
    counts[set] = { tuning: { harmless: {}, risky: {} }, 'held back': { harmless: {}, risky: {} } };
    for (const x of items) {
      const said = x.judge(), row = (counts[set][x.part][x.risky ? 'risky' : 'harmless'][x.group] ||= x.risky ? [0, 0, 0] : [0, 0]);
      const other = x.risky && said.length > 0 && !said.includes(x.group), bad = x.risky ? !said.length : said.length > 0;
      row[0]++; if (bad) row[1]++; if (other) row[2]++;
      if ((bad || other) && x.part === 'tuning') named.push({ set, kind: other ? 'found for another reason' : x.risky ? 'missed' : 'wrong question', group: x.group, said, name: x.name });
    }
  }
  return { counts, named };
}
// what got worse than the recorded counts, in words. A changed number of items is said too: then the counts can't be compared
function worse(now, base) {
  const out = [];
  for (const set of new Set([...Object.keys(now), ...Object.keys(base)])) for (const part of ['tuning', 'held back']) for (const kind of ['harmless', 'risky']) {
    const a = now[set]?.[part]?.[kind] || {}, b = base[set]?.[part]?.[kind] || {};
    for (const g of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[g] || [0, 0, 0], y = b[g] || [0, 0, 0], at = `${set}, ${part} part, ${g}`;
      if (x[0] !== y[0]) out.push(`${at}: ${x[0]} items, recorded with ${y[0]}`);
      else if (x[1] > y[1]) out.push(`${at}: ${x[1]} ${kind === 'risky' ? 'missed' : 'wrong questions'}, was ${y[1]}`);
      else if (x[2] > y[2]) out.push(`${at}: ${x[2]} found for another reason, was ${y[2]}`);
    }
  }
  return out;
}
const sum = (rows, i) => Object.values(rows).reduce((n, r) => n + r[i], 0);
const TITLE = { guard: 'The coding-agent guard (commands and file changes)', scan: 'The file scanner (files built in memory)' };

function report({ counts, named }) {
  const out = [HEADER], one = (s) => s.replace(/\n/g, '⏎').replace(/[^\P{C}\n]/gu, '·').slice(0, 170);
  for (const [set, parts] of Object.entries(counts)) {
    out.push('', `== ${TITLE[set]}`);
    for (const [part, { harmless, risky }] of Object.entries(parts)) {
      out.push('', `${part === 'tuning' ? 'Tuning part' : 'Held-back part (counts only)'}: ${sum(harmless, 0)} harmless, ${sum(harmless, 1)} wrong questions; ${sum(risky, 0)} risky, ${sum(risky, 1)} missed, ${sum(risky, 2)} found for another reason`);
      for (const [g, r] of Object.entries(harmless)) out.push(`  harmless  ${g.padEnd(34)} ${String(r[0]).padStart(4)}   wrong ${r[1]}`);
      for (const [g, r] of Object.entries(risky)) out.push(`  risky     ${g.padEnd(34)} ${String(r[0]).padStart(4)}   missed ${r[1]}${r[2] ? `, for another reason ${r[2]}` : ''}`);
      if (part === 'tuning') for (const x of named.filter((n) => n.set === set)) out.push(`  - ${x.kind} (${x.group}${x.said.length ? `, said ${x.said.join(', ')}` : ''}): ${one(x.name)}`);
    }
  }
  return out.join('\n');
}

if (require.main === module) {
  const r = measure(); console.log(report(r));
  if (process.argv.includes('--save')) { fs.writeFileSync(BASELINE, JSON.stringify(r.counts, null, 1).replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, n) => `[${n.replace(/\s+/g, ' ')}]`) + '\n'); console.log(`\nSaved the counts in ${path.relative(process.cwd(), BASELINE)}`); }
}
module.exports = { measure, report, worse, guardItems, scanItems, partOf, HEADER, BASELINE, SETS };
