// What a startup item really runs, so that "I trust this" covers its program and scripts too, not only the file that
// starts it. Reads files only; nothing is run. What can't be followed is said (partly): a name only the PATH knows, a
// folder in a variable, an npm or make target. A script that starts other scripts is followed no further than itself.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { runs } = require('./scripts.js');

const SYSTEM = /^\/(?:System|bin|sbin|usr\/(?:bin|sbin|lib|libexec|share))\//; // needs an administrator to change
const SYSTEM_BIN = ['/bin', '/usr/bin', '/usr/sbin', '/sbin'];
const PEEL = /^(?:env|nohup|nice|ionice|sudo|doas|caffeinate|arch|time|g?timeout|flock|setsid|stdbuf|xargs|exec|command|builtin|eval)$/; // these run what follows
const WORD = /^(?:if|then|else|elif|do|while|until|!|\{|\(|\[\[?)$/;
const QUIET = /^(?:cd|echo|printf|tee|export|set|unset|alias|test|true|false|fi|done|esac|read|local|return|exit|shift|trap|wait|umask|ulimit|setopt|autoload|bindkey|typeset|declare|\]\]?|\}|\))$/;
const SCRIPT = /\.(?:sh|bash|zsh|fish|command|py|js|mjs|cjs|ts|rb|pl|php|lua|scpt|applescript|jar)$/i;
const MAX = 20;

// a command line → its commands, each a list of words. What a command writes to is left out; what it reads is `fed`.
function commandsOf(line) {
  const out = []; let words = [], fed = [], w = null, to = null;
  const end = () => { if (w === null) return; if (to === '<') fed.push(w); else if (!to) words.push(w); w = null; to = null; };
  const next = () => { end(); to = null; if (words.length) out.push({ words, fed }); words = []; fed = []; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') { w = (w ?? '') + (line[++i] ?? ''); continue; }
    if (c === "'" || c === '"') { let s = ''; for (i++; i < line.length && line[i] !== c; i++) s += c === '"' && line[i] === '\\' && /["\\$`]/.test(line[i + 1] || '') ? line[++i] : line[i]; w = (w ?? '') + s; continue; }
    if (c === '#' && w === null) { while (i < line.length && line[i] !== '\n') i++; next(); continue; }
    if (/\s/.test(c)) { if (c === '\n') next(); else end(); continue; }
    if (c === '>' || c === '<') { if (w !== null && /^\d$|^&$/.test(w)) w = null; end(); to = c; while (/[<>&|]/.test(line[i + 1] || '')) i++; continue; }
    if (c === '&' && line[i + 1] === '>') continue;
    if (/[;&|()`]/.test(c)) { next(); continue; }
    w = (w ?? '') + c;
  }
  next(); return out;
}

// item → { files: Set of paths, partly }
function follow(item, home) {
  const got = { files: new Set(), partly: false }, st = (p) => { try { return fs.statSync(p); } catch { return null; } };
  const full = (w, dir) => {
    const p = w.replace(/^~(?=\/|$)/, home).replace(/^\$(?:HOME\b|\{HOME\})/, home);
    if (/[$*?]/.test(p)) return null;
    return path.isAbsolute(p) ? path.normalize(p) : dir ? path.resolve(dir, p) : null;
  };
  const add = (w, dir) => { const p = full(w, dir); if (!p || got.files.size >= MAX) got.partly = true; else if (!p.startsWith('/dev/')) got.files.add(p); };
  const one = (words, fed, at, depth) => {
    let t = [...words], peeled = false;
    for (;;) {
      while (t.length && (WORD.test(t[0]) || /^\w+\+?=/.test(t[0]))) t.shift();
      if (!t.length || !PEEL.test(path.basename(t[0]))) break;
      peeled = true; t.shift(); while (t.length && (/^-/.test(t[0]) || /^\d+[smhd]?$/.test(t[0]))) t.shift();
    }
    const extra = (list) => { for (const w of list) { const p = full(w, at.dir), s = p && !SYSTEM.test(p) && st(p); if (s && s.isFile() && (SCRIPT.test(p) || s.mode & 0o111)) add(p); } };
    if (!t.length) return;
    if (t[0] === 'cd') { at.dir = full(t[1] || '~', at.dir); if (!at.dir) got.partly = true; return; }
    if (QUIET.test(t[0])) return;
    const base = path.basename(t[0]).replace(/^nodejs$/, 'node').replace(/^(python|perl|php|ruby|lua|node)[\d.]+$/, '$1'), prog = [base === path.basename(t[0]) ? t[0] : path.join(path.dirname(t[0]), base), ...t.slice(1)];
    if (t[0].includes('/')) add(t[0], at.dir); else if (t[0] !== '.' && t[0] !== 'source' && !SYSTEM_BIN.some((d) => st(path.join(d, t[0])))) got.partly = true;
    const c = /^(?:ba|z|da|k|fi)?sh$/.test(base) ? t.findIndex((a, i) => i && /^-[a-zA-Z]*c$/.test(a)) : -1;
    if (c > 0) { if (depth < 3) text(t[c + 1] || '', { ...at }, depth + 1); else got.partly = true; return; }
    for (const r of runs(prog, fed)) { if (r.path) { if (r.path !== prog[0]) add(r.path, at.dir); } else got.partly = true; }
    for (const a of t.slice(1)) { const m = /^--?[\w-]+=(.+)$/.exec(a); if (m && SCRIPT.test(m[1])) add(m[1], at.dir); }
    if (peeled || SYSTEM.test(t[0]) || !t[0].includes('/')) extra(t.slice(1));
  };
  const text = (line, at, depth) => { for (const x of commandsOf(line)) one(x.words, x.fed, at, depth); };
  const at = { dir: item.dir || (/^cron/.test(item.kind || '') ? home : null) };
  if (path.isAbsolute(String(item.program || ''))) add(item.program);
  if (item.args && item.args.length) one(item.args.map(String), [], at, 0); else text(String(item.command || item.text || '').replace(/^[-@:+!]+(?=\/)/, ''), at, 0);
  return got;
}

const known = new Map(); // file identity → hash, so an unchanged file is read once
async function mark(file) {
  const why = (e) => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'missing' : e.code === 'EACCES' || e.code === 'EPERM' ? 'unreadable' : null); // null: no answer, which is not "changed"
  let st; try { st = await fs.promises.stat(file); } catch (e) { return why(e); }
  if (!st.isFile()) return 'other';
  if (st.uid === 0 && !(st.mode & 0o022) && SYSTEM.test(file)) return 'system';
  const key = [file, st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join('|'); if (known.has(key)) return known.get(key);
  try {
    const h = crypto.createHash('sha256'); for await (const part of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(part);
    const v = h.digest('hex'); if (known.size > 500) known.clear(); known.set(key, v); return v;
  } catch (e) { return why(e); }
}
async function runsOf(item, home) {
  const { files, partly } = follow(item, home), marks = {};
  for (const f of files) { const m = await mark(f); if (m) marks[f] = m; }
  return { marks, partly };
}
// the files that aren't what they were when the item was trusted. One that is gone runs nothing: what it was is kept,
// so whatever takes its place later is compared with that.
const changedFiles = (was, now) => Object.keys(now).filter((f) => was[f] && was[f] !== now[f] && now[f] !== 'missing');
const merged = (was, now) => { const out = { ...was }; for (const f of Object.keys(now)) if (now[f] !== 'missing' || !out[f]) out[f] = now[f]; return out; };

const filesOf = (item, home) => [...follow(item, home).files];

module.exports = { commandsOf, follow, filesOf, runsOf, changedFiles, merged };
