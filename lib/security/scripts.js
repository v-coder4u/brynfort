// Which files a command line runs, and what is in them, so the agent guard can judge `bash setup.sh`, `npm run setup` or
// `make install` by what they do. Pure: files come from the caller's read(path) → text or null (test/scripts.test.js).
const path = require('path');

const SHELL = /^(sh|bash|zsh|dash|ksh)$/;
const CODE = /^(python[\d.]*|node|nodejs|ruby|perl|php|deno|bun|tsx|ts-node)$/;
const NPM = /^(npm|pnpm|yarn|bun)$/;
// a value taken as the next word by these flags, so it isn't the script (`bash -o pipefail x.sh`, `node -r dotenv x.js`)
const TAKES = { shell: /^[-+][a-zA-Z]*[oO]$|^--(rcfile|init-file)$/, code: /^(-r|--require|--import|--loader|--env-file|-W|-X)$/ };

// the options of the shell itself: those before the script's name
function shellOwn(args) {
  let i = 0; for (; i < args.length && /^[-+]./.test(args[i]) && args[i] !== '--'; i++) if (TAKES.shell.test(args[i])) i++;
  return args.slice(0, i);
}

// t: the words of one part of a command line (wrappers like sudo already peeled), from: what is piped or fed into it
// → [{ path, kind: 'shell' | 'code' | 'auto' }] | [{ npm: [names], dir }] | [{ make: target, file, dir }]
function runs(t, fed) {
  if (!t.length) return [];
  const prog = path.posix.basename(t[0]), args = t.slice(1);
  const first = (takes) => { for (let i = 0; i < args.length; i++) { const a = args[i]; if (takes.test(a)) { i++; continue; } if (a === '--') return args[i + 1]; if (/^[<>|&]/.test(a)) return undefined; if (!/^[-+]/.test(a)) return a; } };
  if (prog === 'source' || t[0] === '.') return args[0] ? [{ path: args[0], kind: 'shell' }] : [];
  if (SHELL.test(prog)) {
    const own = shellOwn(args); // in `bash x.sh -c`, -c goes to the script
    if (own.some((a) => /^-[a-zA-Z]*c$/.test(a))) return []; // its text is judged already
    const f = own.includes('-s') ? null : first(TAKES.shell); if (f) return [{ path: f, kind: 'shell' }]; // -s: the script comes in on stdin
    const into = args.join(' ').match(/(?:^|\s)<\s*([^<(\s]+)/); // bash < setup.sh
    return into ? [{ path: into[1], kind: 'shell' }] : (fed || []).map((p) => ({ path: p, kind: 'shell' })); // cat setup.sh | bash
  }
  if (NPM.test(prog)) {
    let dir = null; const w = [];
    for (let i = 0; i < args.length; i++) { const a = args[i]; if (/^(--prefix|--cwd|-C|--dir)$/.test(a)) dir = args[++i]; else if (/^--(prefix|cwd|dir)=/.test(a)) dir = a.split('=')[1]; else if (a === '--') break; else if (!a.startsWith('-')) w.push(a); }
    const [cmd, name] = w, off = args.includes('--ignore-scripts');
    if (cmd === 'run' || cmd === 'run-script') return name ? [{ npm: [`pre${name}`, name, `post${name}`], dir }] : [];
    if (cmd === 'test' || cmd === 't' || cmd === 'start' || cmd === 'stop' || cmd === 'restart') { const n = cmd === 't' ? 'test' : cmd; return [{ npm: [`pre${n}`, n, `post${n}`], dir }]; }
    // installing runs the project's own install scripts (what its packages run isn't looked into)
    if ((!cmd && prog === 'yarn') || /^(install|i|ci|add)$/.test(cmd || '')) return off ? [] : [{ npm: ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'], dir }];
    if (prog === 'bun' && cmd && /[./]/.test(cmd)) return [{ path: cmd, kind: 'code' }];
    return cmd && prog !== 'npm' ? [{ npm: [`pre${cmd}`, cmd, `post${cmd}`], dir }] : []; // yarn setup, pnpm setup
  }
  if (CODE.test(prog)) {
    if (args.some((a) => /^(-c|-e|-m|-p|--eval|--print|--test|eval|test)$/.test(a))) return [];
    const f = first(TAKES.code); return f && f !== 'run' ? [{ path: f, kind: 'code' }] : [];
  }
  if (prog === 'make' || prog === 'gmake') {
    let dir = null, file = null; const targets = [];
    for (let i = 0; i < args.length; i++) { const a = args[i]; if (a === '-C') dir = args[++i]; else if (a === '-f') file = args[++i]; else if (/^-[jlo]$/.test(a)) { if (/^\d+$/.test(args[i + 1] || '')) i++; } else if (/^(-n|--dry-run|--just-print)$/.test(a)) return []; else if (!a.startsWith('-') && !a.includes('=')) targets.push(a); }
    return (targets.length ? targets : [null]).map((make) => ({ make, file, dir }));
  }
  return t[0].includes('/') && !/^\w+:\/\//.test(t[0]) ? [{ path: t[0], kind: 'auto' }] : [];
}

// what a file is, from its first line and name: shell, code, or null (a compiled program, a document)
function kindOf(file, text, said) {
  if (text.includes('\0')) return null;
  const bang = text.match(/^#!\s*(\S+)(?:\s+(?:-\S+\s+)*(\S+))?/), prog = bang ? path.posix.basename(/\/env$/.test(bang[1]) ? bang[2] || '' : bang[1]) : '';
  if (SHELL.test(prog)) return 'shell';
  if (CODE.test(prog)) return 'code';
  if (/\.(sh|bash|zsh|command)$/i.test(file)) return 'shell';
  if (/\.(py|m?js|cjs|ts|rb|pl|php)$/i.test(file)) return 'code';
  return said === 'auto' ? 'shell' : said; // no first line: the shell that starts it runs it
}

// a shell script as numbered command lines: comments, here-documents that are only text, and messages it prints are dropped;
// a line that goes on (\, |, &&, ||) is joined. Line numbers are the file's own.
function shellLines(text) {
  const src = String(text).replace(/\r\n?/g, '\n').split('\n'), out = [];
  for (let i = 0; i < src.length; i++) {
    const n = i + 1; let l = src[i];
    if (/^\s*(#|$)/.test(l)) continue;
    while (i + 1 < src.length && (/(^|[^\\])\\$/.test(l) || /(\||&&)\s*$/.test(l))) l = l.replace(/\\$/, ' ') + ' ' + src[++i].replace(/^\s*#.*$/, '').trim();
    const doc = l.match(/<<-?\s*\\?(['"]?)(\w+)\1/);
    if (doc && !/<<</.test(l)) {
      const body = []; let e = i + 1; while (e < src.length && src[e].trim() !== doc[2]) body.push(src[e++]);
      const start = i + 2; i = Math.min(e, src.length - 1);
      // text for a shell is commands; for a file or a message it's only text
      if (/(^|[\s;&|(])(sudo\s+)?(\S*\/)?(ba|z|da|k)?sh\b[^|]*<<|\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(l)) for (const x of shellLines(body.join('\n'))) out.push({ n: start + x.n - 1, s: x.s });
    }
    l = l.replace(/(^|\s)#(?![^'"]*['"]\s*$).*$/, '$1'); // `cmd # why`, not a # inside quotes
    // what it only prints: no pipe, redirect or command inside the message
    if (/^\s*(echo|printf|log|info|warn|error|die|fail|say|print)\s/.test(l) && !/[|>`]|\$\(/.test(l.replace(/'[^']*'|"[^"`$]*"/g, '').replace(/\d?>&\d\b/g, ''))) { const rest = l.replace(/'[^']*'|"[^"]*"/g, '').match(/(;|&&|\|\|)(.*)$/); if (!rest) continue; l = rest[2]; }
    if (l.trim()) out.push({ n, s: l.trim() });
  }
  return out;
}

// NAME=value given once with a plain value → so `rm -rf "$DIR"` is judged by what DIR is
function constants(lines) {
  const m = new Map(), short = (v) => (v.length > 4096 ? null : v); // a=$a$a; again and again doubles each time
  for (const l of lines) for (const a of l.matchAll(/(?:^|[;&|]\s*|\b(?:export|local|readonly)\s+)([A-Za-z_]\w*)=/g)) {
    const v = l.slice(a.index + a[0].length).match(/^("[^"]*"|'[^']*'|[^\s;&|()"'`]*)(?=[\s;&|)]|$)/); // X=$(mktemp) and X="$A"/b have no plain value
    const val = v && v[1].replace(/^(['"])(.*)\1$/, '$2'), self = new RegExp(`\\$\\{${a[1]}\\}|\\$${a[1]}(?!\\w)`, 'g');
    // given again: only a value built on the one before (c=cu; c=${c}rl → curl) stays known
    if (m.has(a[1])) m.set(a[1], val != null && m.get(a[1]) != null && self.test(val) ? short(val.replace(self, () => m.get(a[1]))) : null);
    else m.set(a[1], val ?? null);
  }
  m.delete('HOME'); m.delete('PATH'); m.delete('IFS');
  const val = (name, d = 0) => { const v = m.get(name); return v == null || /\$\(|`/.test(v) ? null : d > 4 ? null : v.replace(/\$\{(\w+)\}|\$(\w+)/g, (x, a, b) => (a || b) === 'HOME' ? x : val(a || b, d + 1) ?? x); };
  return (s) => s.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (x, a, b) => val(a || b) || x);
}
// $(dirname "$0"), ${0%/*} and $(cd … && pwd) → folders
const placed = (s, dir) => s.replace(/\$\(\s*dirname\s+(--\s+)?["']?\$\{?(0|BASH_SOURCE(\[0\])?)\}?["']?\s*\)|\$\{(0|BASH_SOURCE(\[0\])?)%\/\*\}/g, dir).replace(/\$\(\s*cd\s+(--\s+)?["']?([^"'()&;]+?)["']?\s*(>\/dev\/null\s*(2>&1)?\s*)?&&\s*pwd(\s+-P)?\s*\)/g, '$2');

// the npm scripts of these names → [{ name, s }]
function npmScripts(text, names) {
  let j; try { j = JSON.parse(text); } catch { return []; }
  return names.filter((n) => j && j.scripts && Object.hasOwn(j.scripts, n) && typeof j.scripts[n] === 'string').map((name) => ({ name, s: j.scripts[name] }));
}
// the recipe lines a make target runs, with the targets it needs first → [{ n, s }]
function makeLines(text, target) {
  const rules = new Map(), vars = []; let cur = null, first = null;
  String(text).split('\n').forEach((l, i) => {
    if (l.startsWith('\t')) { if (cur) for (const r of cur) r.lines.push({ n: i + 1, s: l.trim().replace(/^[@+-]+\s*/, '').replace(/\$\$/g, '\u0001') }); return; }
    const v = l.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*[:?]?=\s*(.*?)\s*(#.*)?$/); if (v) { vars.push([v[1], v[2]]); return; }
    const m = l.match(/^([^\s#:=][^:=#]*)::?(?!=)\s*([^#=]*)/); if (!m) { if (l.trim() && !l.startsWith('#')) cur = null; return; }
    cur = m[1].trim().split(/\s+/).map((name) => { if (!name.startsWith('.')) first ||= name; const r = rules.get(name) || { deps: [], lines: [] }; r.deps.push(...m[2].split('|').join(' ').trim().split(/\s+/).filter(Boolean)); rules.set(name, r); return r; });
  });
  const fill = (s) => { for (let k = 0; k < 4; k++) s = s.replace(/\$[({](\w+)[)}]/g, (x, n) => vars.find(([a]) => a === n)?.[1] ?? (n === 'HOME' ? '$HOME' : x)); return s.replace(/\u0001/g, '$'); };
  const out = [], seen = new Set(), go = (name) => { if (seen.has(name) || seen.size > 40) return; seen.add(name); const r = rules.get(name); if (!r) return; r.deps.forEach(go); out.push(...r.lines.map((x) => ({ n: x.n, s: fill(x.s) }))); };
  go(target || first); return out;
}

module.exports = { runs, shellOwn, kindOf, shellLines, constants, placed, npmScripts, makeLines };
