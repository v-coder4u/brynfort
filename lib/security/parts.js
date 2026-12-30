// Which parts of a shell script or Makefile a command reaches, for the lost-work rules (work.js) alone: `./dev.sh start`
// doesn't run the `reset)` branch. A part is left out only when it is certain that it can't run. The script is read with a
// small shell parser; whatever that doesn't know, or can't follow (eval, source, set --, a command in a variable…),
// means the whole script is judged. So a mistake here should be a question too many, never one too few.
// Pure: text in, text out. The rules against attacks don't use this file; they always read the whole script.

const unsure = () => { throw new Error('unsure'); };
const NAME = /^[A-Za-z_][\w:.+-]*$/, SET_TO = /^[A-Za-z_]\w*\+?=/;
const RESERVED = /(?:if|then|elif|else|fi|while|until|for|select|do|done|case|esac|function|time|\{|\}|!)(?=[\s;&|()<>]|$)/y;
const ENDS = new Set(['then', 'elif', 'else', 'fi', 'do', 'done', 'esac', '}']);
const COUNTS = /\(\([\w\s$#+\-*/%=<>!&|?:,;{}[\]]*\)\)/y; // (( i < 3 )): nothing in it can run a command
const TESTS = /\[\[\s[^\n]*?\s\]\](?=[\s;&|)]|$)/y;

// → { cmds, cases, ifs, loops, fns, notes }, all with their place in the text. Throws when it isn't sure
function parse(src) {
  const cmds = [], cases = [], ifs = [], loops = [], fns = [], notes = [], docs = []; let i = 0, fn = null, may = 0, tick = false, waiting = [];
  const at = (re) => { re.lastIndex = i; const m = re.exec(src); return m ? m[0] : null; };
  const gap = () => { for (;;) { if (src[i] === ' ' || src[i] === '\t') i++; else if (src[i] === '\\' && src[i + 1] === '\n') i += 2; else if (src[i] === '#') { const e = src.indexOf('\n', i); notes.push([i, e < 0 ? src.length : e]); i = e < 0 ? src.length : e; } else return; } };
  const newline = () => {
    i++; for (const d of waiting.splice(0)) {
      const from = i; for (;;) { if (i >= src.length) unsure(); let e = src.indexOf('\n', i); if (e < 0) e = src.length; const l = src.slice(i, e); i = Math.min(e + 1, src.length); if ((d.tabs ? l.replace(/^\t+/, '') : l) === d.end) break; }
      docs.push([from, i]); if (i >= src.length) return;
    }
  };
  const lines = () => { for (;;) { gap(); if (src[i] === '\n') newline(); else return; } };
  const inside = (close) => { const was = [may, tick]; may++; tick = close === '`'; list(); if (src[i] !== close) unsure(); i++; [may, tick] = was; }; // $( … ), ` … `
  function dollar(quoted) {
    const c = src[i + 1];
    if (c === '(' && src[i + 2] === '(') { i++; const m = at(COUNTS); if (!m) unsure(); i += m.length; }
    else if (c === '(') { i += 2; inside(')'); }
    else if (c === '{') {
      for (i += 2; src[i] !== '}'; ) {
        if (i >= src.length || src[i] === '\n' || (quoted && src[i] === "'")) unsure();
        if (src[i] === '\\') i += 2; else if (src[i] === '"') double(); else if (src[i] === "'") single(); else if (src[i] === '$') dollar(quoted); else if (src[i] === '`') back(); else i++;
      }
      i++;
    } else if (c === "'" && !quoted) { for (i += 2; src[i] !== "'"; i++) { if (i >= src.length) unsure(); if (src[i] === '\\') i++; } i++; }
    else i++;
  }
  const single = () => { const e = src.indexOf("'", i + 1); if (e < 0) unsure(); i = e + 1; };
  const back = () => { const e = src.indexOf('`', i + 1); if (tick || e < 0 || src.slice(i, e).includes('\\')) unsure(); i++; inside('`'); };
  function double() { for (i++; src[i] !== '"'; ) { if (i >= src.length) unsure(); if (src[i] === '\\') i += 2; else if (src[i] === '$') dollar(true); else if (src[i] === '`') back(); else i++; } i++; }
  function word() {
    const s = i;
    for (; i < src.length; ) {
      const c = src[i];
      if (/[\s;&|)]/.test(c) || (tick && c === '`')) break;
      if (c === '<' || c === '>') { if (src[i + 1] !== '(') break; i += 2; inside(')'); }
      else if (c === '(') { if (!/^\w+\+?=$/.test(src.slice(s, i))) break; i++; for (lines(); src[i] !== ')'; lines()) if (!word()) unsure(); i++; } // A=(a b)
      else if (c === '\\') i += 2; else if (c === "'") single(); else if (c === '"') double(); else if (c === '$') dollar(false); else if (c === '`') back(); else i++;
    }
    if (i > src.length) unsure();
    return i > s ? src.slice(s, i) : null;
  }
  const must = (x) => { gap(); if (at(RESERVED) !== x) unsure(); i += x.length; };
  // > file, 2>&1, <<EOF; true when there was one
  function redirect() {
    const m = at(/&>>?|<<<|<<-?|[<>]&|<>|>>|>\||[<>](?!\()/y); if (!m) return false;
    i += m.length; gap(); const w = word(); if (!w) unsure();
    if (/^<<-?$/.test(m)) { const end = w.replace(/^\\/, '').replace(/^(['"])(.*)\1$/, '$2'); if (!/^[\w.-]+$/.test(end)) unsure(); waiting.push({ end, tabs: m === '<<-' }); }
    return true;
  }
  const after = () => { for (gap(); ; gap()) { if (/\d/.test(src[i]) && /^\d+[<>]/.test(src.slice(i, i + 4))) i++; else if (!redirect()) return; } };
  function body(name, s) { // a function: its own $1, and it runs only when called
    if (!NAME.test(name)) unsure(); const f = { name, s, up: fn }, was = [fn, may]; fn = f; may = 0; fns.push(f); lines(); f.from = i; if (!compound()) unsure(); after(); f.e = i; [fn, may] = was;
  }
  function simple() {
    const s = i, words = []; let doc = false, r;
    for (;;) {
      gap(); const c = src[i];
      if (i >= src.length || c === '\n' || c === ';' || c === ')' || c === '|' || (c === '&' && src[i + 1] !== '>') || (tick && c === '`')) break;
      if (c === '(') { if (words.length !== 1) unsure(); i++; gap(); if (src[i] !== ')') unsure(); i++; return body(words[0], s); }
      const was = waiting.length; if ((r = redirect())) { doc ||= waiting.length > was; continue; }
      const w = word(); if (!w) unsure(); if (/^\d+$/.test(w) && /[<>]/.test(src[i] || '')) continue; words.push(w); // 2>…
    }
    if (i === s) unsure();
    cmds.push({ words, s, e: i, fn, may: may > 0 || src[i] === '|' && src[i + 1] !== '|' || src[i] === '&' && src[i + 1] !== '&', doc });
  }
  const loop = (close) => { may++; list(); must(close); may--; };
  function compound() {
    if (src[i] === '(') { if (src[i + 1] === '(') { const m = at(COUNTS); if (!m) unsure(); i += m.length; return true; } i++; may++; list(); if (src[i] !== ')') unsure(); i++; may--; return true; }
    if (src.startsWith('[[', i)) { const m = at(TESTS); if (!m || /\$\(|`/.test(m) || m.split('"').length % 2 === 0 || m.split("'").length % 2 === 0) unsure(); i += m.length; return true; }
    const s = i, r = at(RESERVED); if (!r || ENDS.has(r)) return false; i += r.length;
    if (r === '{') { list(); must('}'); }
    else if (r === '!' || r === 'time') { gap(); command(); }
    else if (r === 'function') { gap(); const n = word(); gap(); if (src[i] === '(') { i++; gap(); if (src[i] !== ')') unsure(); i++; } body(n || '', s); }
    else if (r === 'while' || r === 'until') { list(); must('do'); loop('done'); }
    else if (r === 'for' || r === 'select') {
      const l = { s, name: null, words: null, fn }; gap();
      if (src.startsWith('((', i)) { const m = at(COUNTS); if (!m) unsure(); i += m.length; }
      else { l.name = word(); lines(); if (src.startsWith('in', i) && /\s/.test(src[i + 2] || '')) { i += 2; l.words = []; for (gap(); src[i] !== ';' && src[i] !== '\n'; gap()) { const w = word(); if (!w) unsure(); l.words.push(w); } } }
      for (;;) { lines(); if (src[i] === ';') i++; else break; }
      must('do'); loop('done'); l.e = i; if (r === 'for' && l.name) loops.push(l);
    } else if (r === 'if') {
      const n = { s, fn, arms: [] };
      for (;;) { const c = i; list(); const e = i; must('then'); const b = i; may++; list(); may--; n.arms.push({ when: src.slice(c, e), s: b, e: i }); const x = at(RESERVED); if (x === 'elif') { i += 4; continue; } if (x === 'else') { i += 4; may++; list(); may--; } must('fi'); break; }
      ifs.push(n);
    } else if (r === 'case') {
      const n = { s, fn, parts: [] }; gap(); n.on = word(); lines(); if (!n.on || !/^in\s/.test(src.slice(i, i + 3))) unsure(); i += 2;
      for (;;) {
        lines(); if (at(RESERVED) === 'esac') { i += 4; break; }
        const from = i; if (src[i] === '(') i++; const pats = []; do { if (pats.length) i++; gap(); const w = word(); if (!w) unsure(); pats.push(w); gap(); } while (src[i] === '|'); if (src[i] !== ')') unsure(); i++;
        const b = i; may++; list(); may--; n.parts.push({ pats, from, s: b, e: i });
        if (src.startsWith(';;', i)) { if (src[i + 2] === '&') unsure(); i += 2; } else if (at(RESERVED) !== 'esac') unsure(); // ;;& and ;& go on to the next part
      }
      cases.push(n);
    }
    return true;
  }
  function command() { if (compound()) after(); else { if (ENDS.has(at(RESERVED))) unsure(); simple(); } }
  function list() {
    let maybe = false;
    for (;;) {
      gap(); const c = src[i];
      if (i >= src.length || c === ')' || (tick && c === '`')) return;
      if (c === '\n') { newline(); continue; }
      if (c === ';') { if (src[i + 1] === '&') unsure(); if (src[i + 1] === ';') return; i++; maybe = false; continue; }
      if (c === '&' && src[i + 1] !== '>') { maybe = src[i + 1] === '&'; i += maybe ? 2 : 1; lines(); continue; }
      if (c === '|') { maybe = true; i += src[i + 1] === '|' || src[i + 1] === '&' ? 2 : 1; lines(); continue; }
      if (ENDS.has(at(RESERVED))) return;
      if (maybe) may++; command(); if (maybe) may--; if (src[i] !== '|' && src[i] !== '&') maybe = false;
    }
  }
  list(); if (i < src.length || waiting.length) unsure();
  return { cmds, cases, ifs, loops, fns, notes, docs };
}

// case patterns with * and ?, in one pass: a regular expression could be made to take minutes
function matches(p, s) {
  let i = 0, j = 0, star = -1, from = 0;
  while (j < s.length) { if (p[i] === '*') { star = i++; from = j; } else if (i < p.length && (p[i] === '?' || p[i] === s[j])) { i++; j++; } else if (star >= 0) { i = star + 1; j = ++from; } else return false; }
  while (p[i] === '*') i++; return i === p.length;
}
const PLAIN_ARG = /^[\w.,:=@%+/-]*$/;
const literal = (w) => w.replace(/^(["'])([^"'\\$`]*)\1$/, '$2');
// can the pattern match this value? Not a plain one ([a-z], $X, @(a|b)): it can
const could = (p, v) => { const q = /^["']/.test(p), x = literal(p); return !/^[\w.,:=@%+/*? -]*$/.test(x) || (q && /[*?]/.test(x)) || matches(x, v); };

const CHANGES = new Set(['eval', 'source', '.', 'alias', 'shopt', 'setopt', 'unsetopt', 'emulate', 'enable', 'hash', 'autoload', 'zmodload', 'bind', 'complete', 'fc', 'coproc', 'exec_env']);
const SET_OK = /^([-+][A-Za-z]+|pipefail|errexit|nounset|xtrace|errtrace|verbose)$/;
const ALWAYS = /^(command_not_found_handler?|TRAP\w+|precmd|preexec|chpwd|zshexit|periodic)$/; // the shell calls these by itself
const ITSELF = /\$\{?(0|BASH_SOURCE|BASH_ARGV0|ZSH_SCRIPT|_)(?!\w)/, FOLDER_OF = /\b(dirname|realpath|readlink(\s+-f)?)\s+(--\s+)?"?\$(0|\{0\}|BASH_SOURCE|\{BASH_SOURCE(\[0\])?\})"?|\$\{(0|BASH_SOURCE(\[0\])?)%\/\*\}/g;
const ALL_ARGS = /^"\$(@|\{@\})"$/;

// text: a script; args: what it is started with (null = not known) → { text: without the parts that can't run, fns: the
// functions it has, name → body }. Taken-out parts leave empty lines, so line numbers stay.
function reached(text, args) {
  const whole = { text, fns: new Map() };
  let t; try { t = parse(text); } catch { return whole; } // also "too deep"
  for (const f of t.fns) whole.fns.set(f.name, text.slice(f.from, f.e));
  if (!args || !args.every((a) => PLAIN_ARG.test(a))) return whole;
  let code = text; if (t.notes.length) { let at = 0; code = ''; for (const [s, e] of t.notes) { if (s < at) continue; code += text.slice(at, s) + ' '.repeat(e - s); at = e; } code += text.slice(at); }

  for (const c of t.cmds) {
    let k = 0; while (SET_TO.test(c.words[k] || '')) k++;
    while (/^(command|builtin)$/.test(c.words[k])) { k++; while (/^-/.test(c.words[k] || '')) k++; }
    const raw = text.slice(c.s, c.e), w = c.words[k], rest = c.words.slice(k + 1), says = /^(echo|printf|cat|\[|test)$/.test(w);
    if (ITSELF.test(raw.replace(FOLDER_OF, '')) && !(says && !/\$\(|`/.test(raw))) return whole; // it starts itself again
    if (c.doc && w !== 'cat' && t.docs.some(([a, b]) => ITSELF.test(text.slice(a, b)))) return whole;
    if (w === undefined) continue;
    if (/^[\w./:+@%~,[\]-]+$/.test(w)) {
      if (w.startsWith('-') || CHANGES.has(w)) return whole;
      if (w === 'set' && !rest.every((x) => SET_OK.test(x))) return whole; // set -- a b: other arguments
      if (w === 'trap' && /[$`\\]|\b(set|shift|eval|source)\b|(^|[\s;'"])\.\s/.test(rest.join(' '))) return whole;
      if (/^(export|declare|typeset|local|readonly)$/.test(w) && rest.some((x) => /^[-+]\w*[fnx]/.test(x))) return whole;
    } else if (/^"?\$(@|\*|1|\{[1@*]\})"?$/.test(w)) { if (c.fn || args.some((a) => CHANGES.has(a) || /^(set|shift|command|builtin|trap)$/.test(a))) return whole; } // "$@": the function that is named
    else if (!/^"[^"]*\/[^"]*"$/.test(w)) return whole; // a command in a variable; "$DIR/x" is a file
  }

  const blank = (s, all) => { let at = 0, out = ''; for (const [a, b] of all.sort((x, y) => x[0] - y[0])) { if (b <= at) continue; out += s.slice(at, Math.max(a, at)) + s.slice(Math.max(a, at), b).replace(/[^\n]/g, ' '); at = b; } return out + s.slice(at); };
  // where a function could be named: not in a pattern, a here-document, or what a program is given (a command made from text is `whole` above)
  const has = new Set(t.fns.map((f) => f.name)), names = blank(code, [...t.cases.flatMap((c) => c.parts.map((p) => [p.from, p.s])), ...t.docs, ...t.cmds.filter((c) => /^[\w./-]+$/.test(c.words[0]) && !has.has(c.words[0]) && !/^(trap|command|builtin)$/.test(c.words[0])).map((c) => [c.s, c.e])].filter(([a, b]) => !/[`(]/.test(text.slice(a, b).replace(/^\(/, ''))));
  const count = new Map(); for (const m of names.matchAll(/[\w:.+-]+/g)) count.set(m[0], (count.get(m[0]) || 0) + 1);
  // main "$@": called once, with the script's own arguments
  for (const f of t.fns) f.main = !f.up && count.get(f.name) === 2 && !args.includes(f.name) && t.cmds.some((c) => !c.fn && c.words.length === 2 && c.words[0] === f.name && ALL_ARGS.test(c.words[1]));
  const own = (f) => !f || f.main, moves = /\bshift\b/.test(code), each = [...args, ''];
  const bare = new Map(); for (const m of code.matchAll(/(\$\{[!#]?|\$)?\b([A-Za-z_]\w*)(?=(:?=)?)/g)) if (!m[1] || (m[1] === '${' && m[3])) bare.set(m[2], (bare.get(m[2]) || 0) + 1);
  const given = new Map(); for (const c of t.cmds) { const n = c.words.at(-1)?.match(/^([A-Za-z_]\w*)=/)?.[1]; if (n) given.set(n, c); } // one place at most, or it isn't used
  // every value $1, ${1:-help} or $cmd can have at this place; null = not known
  function values(word, at, fn, deep = 0) {
    const m = word.match(/^"?\$(?:(\w+)|\{(\w+)(?::-("?)([\w.-]*)\3)?\})"?$/); if (!m || deep > 4 || !own(fn)) return null;
    const name = m[1] || m[2], or = (v) => [...new Set(v.map((x) => x || m[4] || ''))];
    if (/^\d+$/.test(name)) return /^[1-9]$/.test(name) ? or(moves ? each : [args[name - 1] || '']) : null;
    // a variable: named once without its $, so nothing else can give it a value
    if (bare.get(name) !== 1) return null;
    const l = t.loops.find((x) => x.name === name); if (l) return l.fn === fn && at > l.s && at < l.e && (!l.words || (l.words.length === 1 && ALL_ARGS.test(l.words[0]))) ? or(moves ? each : args.length ? args : ['']) : null;
    const c = given.get(name); if (!c || c.e > at || c.may || c.fn !== fn || !(c.words.length === 1 || (c.words.length === 2 && /^(local|readonly|export)$/.test(c.words[0])))) return null;
    const v = values(c.words.at(-1).slice(name.length + 1), c.s, fn, deep + 1); return v && or(v);
  }
  const dead = [];
  for (const c of t.cases) {
    let left = values(c.on, c.s, c.fn); if (!left) continue;
    for (const p of c.parts) { if (!left.some((v) => p.pats.some((x) => could(x, v)))) dead.push([p.s, p.e]); else left = left.filter((v) => !p.pats.some((x) => /^[\w.,:=@%+/*?-]+$/.test(x) && matches(x, v))); }
  }
  for (const n of t.ifs) for (const a of n.arms) {
    const m = a.when.match(/^\s*(?:\[\s+(\S+)\s+==?\s+(\S+)\s+\]|\[\[\s+(\S+)\s+==?\s+(\S+)\s+\]\])\s*;?\s*$/), v = m && values(m[1] || m[3], n.s, n.fn), x = m && literal(m[2] || m[4]);
    if (v && /^[\w.:=@%+/-]+$/.test(x) && !v.includes(x)) dead.push([a.s, a.e]);
  }
  // functions that nothing names any more
  let live = blank(names, dead);
  for (let again = true, n = 0; again && n < 20; n++) {
    again = false; const uses = new Map(); for (const m of live.matchAll(/[\w:.+-]+/g)) { const u = uses.get(m[0]) || [0, 0]; if (!u[0]++) u[1] = m.index; uses.set(m[0], u); }
    const gone = []; for (const f of t.fns) {
      if (f.gone || ALWAYS.test(f.name) || args.includes(f.name)) continue;
      let k = uses.get(f.name)?.[0] || 0; for (const m of k > 1 && k < 50 ? live.slice(f.s, f.e).matchAll(/[\w:.+-]+/g) : []) if (m[0] === f.name) k--; // its own name, and calls to itself
      if (k <= 0 || uses.get(f.name)?.[0] === 1) { f.gone = again = true; gone.push([f.s, f.e]); }
    }
    dead.push(...gone.map((x) => [...x])); live = blank(live, gone);
  }
  return { text: blank(text, dead), fns: whole.fns };
}

// ---------- values ----------
// A variable that is given a value in more than one place can be any of them: the text once for each value.
function versions(text, args) {
  const vals = new Map(); for (const m of text.matchAll(/(?<![\w$-])([A-Za-z_]\w*)=("[^"`\n]*"|'[^'\n]*'|[^\s;&|()"'`]*)(?=[\s;&|)]|$)/g)) { const v = m[2].replace(/^(['"])(.*)\1$/, '$2'), l = vals.get(m[1]) || []; if (v && v.length < 1000 && !v.includes('$(') && !l.includes(v)) l.push(v); vals.set(m[1], l); }
  for (const k of ['HOME', 'PATH', 'IFS']) vals.delete(k);
  const most = Math.min(text.length > 32768 ? 2 : 6, Math.max(0, ...[...vals.values()].map((v) => v.length))), out = [text];
  for (let k = 0; k < most && out.at(-1).length < 1e6; k++) out.push(text.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (x, a, b) => { const v = vals.get(a || b); return v?.length ? v[Math.min(k, v.length - 1)] : x; }));
  if (args?.length) for (const x of [...out]) out.push(filled(x, args));
  return [...new Set(out)];
}
const quote = (a) => (/^[\w./:=@%+,~$*-]+$/.test(a) ? a : `'${a.replace(/'/g, "'\\''")}'`);
// $1 and "$@" as what they are
const filled = (s, args) => s.replace(/"\$(?:\{[@*]\}|[@*])"|\$(?:\{[@*]\}|[@*])/g, () => args.map(quote).join(' ')).replace(/\$(?:([1-9])|\{([1-9])(?::?-([^}"$]*))?\})/g, (x, a, b, or) => args[(a || b) - 1] || (or ?? ''));

// ---------- make ----------
// the targets and settings of a make command: [{ dir, file, targets, vars }]; null = it only prints
function makeRun(args) {
  let dir = null, file = null; const targets = [], vars = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i], m = a.match(/^(?:--(directory|file|makefile)=|-([Cf])(?=.))(.*)$/);
    if (/^--(just-print|dry-run|recon)$/.test(a) || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a) && !/^-[Cf]/.test(a)) return null;
    if (m) { if (m[1] === 'directory' || m[2] === 'C') dir = dir ? `${dir}/${m[3]}` : m[3]; else file = m[3]; }
    else if (/^(-C|--directory)$/.test(a)) { const d = args[++i] || ''; dir = dir ? `${dir}/${d}` : d; } else if (/^(-f|--file|--makefile)$/.test(a)) file = args[++i];
    else if (/^-[jlo]$/.test(a)) { if (/^\d+$/.test(args[i + 1] || '')) i++; } else if (a.startsWith('-')) continue;
    else if (/^[\w.-]+[:+?]?=/.test(a)) vars.push(a); else targets.push(a);
  }
  return { dir, file, targets, vars };
}
// what these targets run → { lines: [{ n, s }], more: [other makefiles it reads] }. Anything special in the file: every recipe in it. null = too long to read
const SPECIAL = /^[ \t]*(-?include|sinclude|ifn?eq|ifn?def|else|endif|define|vpath|override|undefine|load|export[ \t]*$)\b|\$[({](eval|call|foreach|if|or|and|file|value|guile)\b|^[ \t]*\.(SECONDEXPANSION|ONESHELL|DEFAULT|DEFAULT_GOAL|RECIPEPREFIX|SHELLFLAGS)\b|^SHELL\b|^(?:GNU)?[Mm]akefile[^=\n]*:|^[^\t#:=\n]+:(?!:{0,2}=)[^=\n;]*[:+?]?=/m; // the last: x: FLAGS = …, but not B := …
const LONG = 4000;
function makeParts(text, { targets, vars }) {
  const src = String(text).replace(/\r\n?/g, '\n').split('\n'), rows = [], more = [];
  for (let i = 0; i < src.length; i++) { const n = i + 1, l = []; for (; /(^|[^\\])(\\\\)*\\$/.test(src[i].slice(-200)) && i + 1 < src.length; i++) l.push(src[i].slice(0, -1)); rows.push({ n, l: [...l, src[i]].map((x, k) => (k ? x.trim() : x)).join(' ') }); } // a line that goes on
  const val = new Map(), rules = new Map(), loose = new Set(), all = [], always = []; let cur = null, first = null, def = null, every = rows.some((r) => r.l.length > LONG || SPECIAL.test(r.l));
  if (rows.some((r) => r.l.length > LONG && /[$:=]/.test(r.l))) return null; // no person wrote that line
  const give = (k, v) => { const l = val.get(k) || []; if (!l.includes(v) && l.length < 6) l.push(v); val.set(k, l); };
  for (const x of vars) { const m = x.match(/^([\w.-]+)[:+?]?=(.*)$/s); give(m[1], m[2]); }
  const recipe = (n, s) => { const x = { n, s: s.trim().replace(/^[@+-]+\s*/, '') }; all.push(x); for (const r of cur || []) r.lines.push(x); };
  const prefix = src.some((l) => /^\s*\.RECIPEPREFIX/.test(l));
  for (const { n, l } of rows) {
    for (const m of l.matchAll(/\$[({]shell\s+/g)) { let d = 1, e = m.index + m[0].length; const s = e; for (; e < l.length && d; e++) { if (/[({]/.test(l[e])) d++; else if (/[)}]/.test(l[e])) d--; } always.push({ n, s: l.slice(s, d ? e : e - 1) }); } // runs when the file is read
    if (def) { if (/^\s*endef\b/.test(l)) def = null; else all.push({ n, s: l.trim().replace(/^[@+-]+\s*/, '') }); continue; }
    if (l.startsWith('\t')) { recipe(n, l); if (!cur) every = true; continue; }
    if (prefix && /^\S/.test(l)) all.push({ n, s: l.slice(1).trim() });
    const inc = l.match(/^\s*(?:-?include|sinclude)\s+([^#]*)/); if (inc) { more.push(...inc[1].trim().split(/\s+/)); continue; }
    const d = l.match(/^\s*(?:override\s+)?define\s+(\S+)/); if (d) { def = d[1]; continue; }
    const sh = l.match(/^\s*[\w.-]+\s*!=\s*(.*)$/); if (sh) { always.push({ n, s: sh[1] }); continue; }
    const v = l.match(/^\s*(?:(?:export|override)\s+)*([\w.-]+)\s*(\+|::?:?|\?)?=\s*(.*?)\s*(?:#.*)?$/); if (v) { if (v[2] === '?') loose.add(v[1]); if (v[2] === '+') for (const o of [...(val.get(v[1]) || [''])]) give(v[1], `${o} ${v[3]}`.trim()); else give(v[1], v[3]); continue; }
    const own = l.match(/^[^#=:]+::?\s*(?:(?:export|override|private)\s+)*([\w.-]+)\s*[:+?]?=\s*(.*)$/); if (own) { give(own[1], own[2]); continue; } // x: FLAGS = …
    const m = l.match(/^([^\s#:=][^:=#]*)::?(?!=)\s*([^#;]*)(;.*)?/); if (!m) { if (l.trim() && !l.startsWith('#')) { cur = null; if (!/^\s*(export|unexport)\b/.test(l)) every = true; } continue; }
    cur = m[1].trim().split(/\s+/).map((name) => { if (!name.startsWith('.') && !name.includes('%')) first ||= name; const r = rules.get(name) || { deps: [], lines: [] }; r.deps.push(...m[2].replace(/\|/g, ' ').trim().split(/\s+/).filter(Boolean)); rules.set(name, r); return r; });
    if (m[3]) recipe(n, m[3].slice(1));
  }
  let out = [], seen = new Set(); const stack = targets.length ? [...targets] : first ? [first] : [];
  if (!stack.length || stack.some((t) => !rules.has(t))) every = true;
  // $(BUILD)/app → the names it can be; null = not certain (a function, a value from outside, too many values)
  const names = (t) => {
    let l = [t];
    for (let d = 0; d < 4 && l.some((x) => x.includes('$')); d++) {
      const next = []; for (const x of l) { const m = x.match(/\$[({]([\w.-]+)[)}]/); if (!m) { if (x.includes('$')) return null; next.push(x); continue; } const v = val.get(m[1]); if (!v || v.length > 5 || loose.has(m[1])) return null; for (const y of v) next.push(x.slice(0, m.index) + y + x.slice(m.index + m[0].length)); }
      if (next.length > 200 || next.some((x) => x.length > LONG)) return null; l = next;
    }
    return l.every((x) => /^[\w./ \t%+@-]*$/.test(x)) ? l.flatMap((x) => x.split(/\s+/).filter(Boolean)) : null;
  };
  // rules named by a pattern or a value: is this target one of theirs? Then all recipes count
  const vague = every ? [] : [...rules.keys()].filter((k) => /[%$]/.test(k)).flatMap((k) => names(k) || ['%']);
  const theirs = (t) => vague.some((p) => (p.includes('%') ? matches(p.replace('%', '*'), t) : p === t));
  if (['GNUmakefile', 'makefile', 'Makefile'].some(theirs)) every = true; // make would make its own file first
  while (!every && stack.length) {
    const t = stack.pop(); if (seen.has(t)) continue; seen.add(t); if (seen.size > 5000) { every = true; break; }
    if (t.includes('$')) { const l = names(t); if (l) stack.push(...l); else every = true; continue; }
    if (t.includes('%') || theirs(t)) { every = true; break; }
    const r = rules.get(t); if (r) { stack.push(...r.deps); out.push(...r.lines); }
  }
  if (every) out = all;
  const lines = []; const fill = (s, k) => { for (let d = 0; d < 4 && s.length < LONG; d++) s = s.replace(/\$[({]([\w.-]+)[)}]/g, (x, n) => { if (n === 'MAKE') return 'make'; const v = val.get(n); return v ? v[Math.min(k, v.length - 1)] : n === 'HOME' ? '$HOME' : x; }); return s; };
  for (const x of [...always, ...out]) { const s = x.s.replace(/\$\$/g, '\u0002'), done = new Set(); for (let k = 0; k < 6; k++) { const y = fill(s, k).replace(/\u0002/g, '$').replace(/^[@+-]+\s*/, ''); if (!done.has(y)) { done.add(y); lines.push({ n: x.n, s: y }); } if (!s.includes('$')) break; } }
  return { lines, more };
}

module.exports = { reached, versions, filled, makeRun, makeParts, PLAIN_ARG };
