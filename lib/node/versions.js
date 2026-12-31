// Which Node does a project ask for, and which one runs? Reads a few small files by name and starts nothing: of
// package.json only engines.node and volta.node are used. What isn't written out plainly is unknown.
'use strict';
const fs = require('fs'), path = require('path');
const { plain } = require('../identity.js');
const small = (f, max = 256 << 10) => { try { const s = fs.lstatSync(f); return s.isFile() && s.size <= max ? fs.readFileSync(f, 'utf8') : null; } catch { return null; } };
const LTS = { hydrogen: 18, iron: 20, jod: 22, krypton: 24, lithium: 26 };
// Only versions whose support had already ended when this was written: such a date can't move any more. For the others
// nothing is said, so an old Brynfort never claims something that changed. nodejs/Release schedule.json, read 2026-12-31
const ENDED = { 12: '30 April 2022', 14: '30 April 2023', 16: '11 September 2023', 17: '1 June 2022', 18: '30 April 2025', 19: '1 June 2023', 20: '30 April 2026', 21: '1 June 2024', 23: '1 June 2025', 25: '1 June 2026' };

const num = (s) => { const m = String(s).trim().match(/^v?(\d{1,3})(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/); return m ? [+m[1], ...[m[2], m[3]].map((x) => (x == null || /[xX*]/.test(x) ? null : +x))] : null; };
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2], low = (v) => v.map((x) => x ?? 0);
const next = (v) => (v[1] == null ? [v[0] + 1, 0, 0] : v[2] == null ? [v[0], v[1] + 1, 0] : [v[0], v[1], v[2] + 1]); // the first version after "20", "20.1", "20.1.3"
// one part of a range → does it hold? null: not understood
function part(s, v) {
  const m = s.match(/^(>=|<=|>|<|=|\^|~)?(.*)$/), n = num(m[2]); if (/^[*xX]$/.test(s)) return true; if (!n) return null; const from = low(n), end = next(n);
  switch (m[1]) {
    case '>=': return cmp(v, from) >= 0; case '<': return cmp(v, from) < 0; case '>': return cmp(v, end) >= 0; case '<=': return cmp(v, end) < 0;
    case '^': return n[0] > 0 ? cmp(v, from) >= 0 && v[0] === n[0] : null; case '~': return cmp(v, from) >= 0 && cmp(v, n[1] == null ? [n[0] + 1, 0, 0] : [n[0], n[1] + 1, 0]) < 0;
    default: return cmp(v, from) >= 0 && cmp(v, end) < 0;
  }
}
// npm's ranges, the plain ones: ">=20.9", "^20 || >=22", "18.x", "18 - 22". → true, false, or null
function fits(range, version) {
  const v = num(version), text = String(range || '').trim().slice(0, 200); if (!v || v.includes(null) || !text) return null; const alts = text.split('||').map((a) => a.trim().replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2').replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/).map((p) => part(p, v)));
  const each = alts.map((l) => (l.includes(false) ? false : l.includes(null) ? null : true)); return each.includes(true) ? true : each.includes(null) ? null : false;
}
const first = (text, re) => { const m = String(text || '').match(re); return m ? m[1] : null; };
// a version manager's file: "v20.11", "lts/iron". "lts/*" and "node" move on by themselves, so they are unknown
const pin = (s) => { const t = String(s || '').trim().replace(/^v(?=\d)/, ''), lts = t.match(/^lts\/([a-z]+)$/i); return lts ? (Object.hasOwn(LTS, lts[1].toLowerCase()) ? String(LTS[lts[1].toLowerCase()]) : null) : num(t) ? t : null; };
const FILES = [['.nvmrc', (t) => first(t, /^\s*([^\s#]+)/m)], ['.node-version', (t) => first(t, /^\s*([^\s#]+)/m)], ['.tool-versions', (t) => first(t, /^\s*nodejs\s+(\S+)/m)], ['mise.toml', (t) => first(t, /^\s*node\s*=\s*"([^"\n]+)"/m)]];
// looked for in the project's folder and above it, up to the top of its repository (never above `home`)
function wanted(dir, home) {
  let pack = null; try { pack = JSON.parse(small(path.join(dir, 'package.json'), 1 << 20) || 'null'); } catch {}
  const said = (range, file) => (range ? { range: plain(range, 40), file } : null);
  for (let d = dir, i = 0; i < 5 && d.startsWith(home + path.sep); i++, d = path.dirname(d)) {
    for (const [file, read] of FILES) { const t = small(path.join(d, file), 4096), v = t && pin(read(t)); if (v) return said(v, file); }
    if (d === dir) { const v = typeof pack?.volta?.node === 'string' && pin(pack.volta.node); if (v) return said(v, 'package.json'); }
    if (fs.existsSync(path.join(d, '.git'))) break;
  }
  return said(typeof pack?.engines?.node === 'string' ? pack.engines.node.trim() : null, 'package.json');
}
// The version of a running Node from where its program is: ~/.nvm/versions/node/v20.11.0/bin/node. Otherwise from the header
// file Node installs next to itself, but only if that is older than the process: an update since then changed the file, not the program
function running(exe, startedAt) {
  const file = String(exe || ''), m = file.match(/\/v?(\d+\.\d+\.\d+)(?:_\d+)?\/(?:installation\/)?bin\/node$/); if (m) return m[1]; if (!/\/bin\/node$/.test(file) || !(startedAt > 0)) return null;
  const h = path.join(path.dirname(file), '../include/node/node_version.h'); try { if (Math.max(fs.statSync(h).ctimeMs, fs.statSync(file).ctimeMs) >= startedAt) return null; } catch { return null; }
  const t = small(h), n = ['MAJOR', 'MINOR', 'PATCH'].map((k) => first(t, new RegExp(`^#define NODE_${k}_VERSION (\\d+)`, 'm'))); return n.every(Boolean) ? n.join('.') : null;
}
// lsof -d txt -Fpn → pid → the node program it runs
function exesOf(out) { const map = new Map(); let pid = 0; for (const l of String(out || '').split('\n')) { if (l[0] === 'p') pid = +l.slice(1); else if (l[0] === 'n' && pid && !map.has(pid) && /\/bin\/node$/.test(l)) map.set(pid, l.slice(1)); } return map; }

// list: [{ name, runs: '20.11.0' or null, wants: { range, file } or null }] → items for the card
function judge(list) {
  const out = [];
  for (const { name, runs, wants } of list) {
    if (!runs) continue; const end = ENDED[+runs.split('.')[0]];
    if (wants && fits(wants.range, runs) === false) out.push({ lv: '', text: `${name} asks for Node ${wants.range}, but runs on ${runs}.`, sub: `Its ${wants.file} says so. It can still work, but may behave differently than for others in the project. Switch to that version, then start it again.` });
    if (end) out.push({ lv: '', text: `${name} runs on Node ${runs}, which gets no more updates.`, sub: `The Node project stopped fixing Node ${runs.split('.')[0]} on ${end}, security faults too. Check that your project works with a newer one, then switch.` });
  }
  return out;
}
module.exports = { fits, wanted, running, exesOf, judge, ENDED };
