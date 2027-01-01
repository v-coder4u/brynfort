// Security, step 2: which actions of a coding agent (Claude Code, Codex, Gemini CLI) need the person's OK first.
// Pure: it takes the command or the file paths of one tool call and returns { group, reason } or null. With a read(path), it
// also looks inside the scripts a command runs (lib/security/scripts.js).
// It is a tripwire for the obvious moves of a tricked agent, not a sandbox: a determined one can get around patterns.
const path = require('path');
const { PATTERNS, seq, any, pipedToShell, afterWrappers } = require('./persistence.js');
const { redact } = require('./secrets.js');
const SCRIPTS = require('./scripts.js');
const { losesWork } = require('./work.js');

const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;
const READ_TOOLS = new Set(['Read', 'read_file', 'read_many_files', 'NotebookRead', 'Grep', 'search_file_content']);
// what may come before `rm` and still leave it the command being run (not a word inside a message or a search)
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'xargs', 'timeout', 'caffeinate']);
// files that hold keys or logins (relative to home); case doesn't matter, because macOS's disk ignores it
const SECRETS = [/^\.ssh\/(id_[^/]*|[^/]*\.(pem|key))(?<!\.pub)$/i, /^\.aws\/credentials$/i, /^\.config\/gh\/hosts\.yml$/i, /^\.netrc$/i, /^\.git-credentials$/i,
  /^\.docker\/config\.json$/i, /^\.kube\/config$/i, /^Library\/Keychains(\/|$)/i, /^\.gnupg\/private-keys/i, /^\.password-store(\/|$)/i,
  /^\.config\/gcloud\/(credentials\.db|application_default_credentials\.json|legacy_credentials)/i, /^\.local\/share\/keyrings(\/|$)/i, /^\.m2\/settings(-security)?\.xml$/i, /^\.gradle\/gradle\.properties$/i];
// folders that are all keys or logins: naming the folder itself (cp -r ~/.ssh, tar ~/.aws, cat ~/.ssh/*) counts
const SECRET_DIRS = ['.ssh', '.aws', '.gnupg', '.password-store', 'Library/Keychains', '.config/gcloud', '.local/share/keyrings'];
// one example of each, to see whether a wildcard (~/.ss?/id_*, ~/.*/credentials) could name one
const SECRET_SAMPLES = ['.ssh/id_rsa', '.ssh/id_ed25519', '.ssh/id_ecdsa', '.ssh/x.pem', '.ssh/x.key', '.aws/credentials', '.config/gh/hosts.yml', '.netrc', '.git-credentials',
  '.docker/config.json', '.kube/config', 'Library/Keychains/login.keychain-db', '.gnupg/private-keys-v1.d', '.password-store/x.gpg', '.config/gcloud/credentials.db',
  '.local/share/keyrings/login.keyring', '.m2/settings.xml', '.m2/settings-security.xml', '.gradle/gradle.properties', ...SECRET_DIRS];
// the same files named inside a script (python -c, node -e, a heredoc), where the path is often built from pieces
const LOOSE_SECRETS = /(^|[^\w.-])(\.ssh\/(id_[\w.-]*|[\w.-]*\.(pem|key))(?<!\.pub)(?![\w.-])|\.aws\/credentials|\.config\/gh\/hosts\.yml|\.netrc|\.git-credentials|\.docker\/config\.json|\.kube\/config|library\/keychains|\.gnupg\/private-keys|\.password-store|\.config\/gcloud\/(credentials\.db|application_default_credentials\.json|legacy_credentials)|\.local\/share\/keyrings|\.m2\/settings(-security)?\.xml|~\/\.gradle\/gradle\.properties)(?![\w-])/i;
const LOOSE_PERSIST = /(^|[^\w.-])(\.(zshrc|zprofile|zshenv|zlogin|bash_profile|bashrc|bash_login|profile)(?![\w.-])|library\/launch(agents|daemons)\/|\.ssh\/authorized_keys)/i;
const LOOSE_AGENT = /(^|[^\w.-])(\.claude\/settings(\.local)?\.json|\.codex\/(hooks\.json|config\.toml)|\.gemini\/settings\.json|\.cursor\/hooks\.json)/i;
// a script language given its code inline (-c, -e, eval) or in a heredoc
const INTERP = /(^|[\s;&|(/])(python[\d.]*|node|nodejs|perl|ruby|osascript|php|deno|bun|lua|Rscript|swift)\s+([^|;&\n]*\s)?(-[a-zA-Z]*[ceEpr]\b|eval\b|<<)/;
// these only list, inspect, fix permissions on, or use keys: naming a key folder or file with them is ordinary
const KEY_TOOLS = /^(sudo\s+)?(ssh-keygen|ssh-add|ssh-copy-id|ssh|scp|ls|cd|chmod|chown|mkdir|stat|find|test)\b|^(sudo\s+)?\[\[?\s/;
// …unless they hand the key to something else: find -exec, `| xargs cat`, or a key fed in with <
const KEY_TOOL_PASSES_ON = (seg, pipeTo) => /\s-(exec|execdir|ok|okdir)\b/.test(seg) || /<\s*\S/.test(seg) || (pipeTo != null && /^(sudo\s+)?(xargs|parallel|while)\b/.test(pipeTo));
const KEY_SEARCH = /PRIVATE KEY|BEGIN OPENSSH|aws_secret_access_key/i;
const SHELL_RC = ['.zshrc', '.zprofile', '.zshenv', '.zlogin', '.bash_profile', '.bashrc', '.bash_login', '.profile', '.config/fish/config.fish'];
const SYSTEM_START = /^\/(Library\/Launch(Daemons|Agents)|etc\/systemd\/system)\//i; // what starts with the computer, for everyone
const START_DIRS = ['Library/LaunchAgents', '.config/autostart', '.config/systemd/user'];
const LOGIN_KEYS = ['.ssh/authorized_keys', '.ssh/authorized_keys2'];
// an agent's own settings, in home or in a project (both can turn hooks off or allow every command)
const AGENT_FILE = /(^|\/)(\.claude\/settings(\.local)?\.json|\.codex\/(hooks\.json|config\.toml)|\.gemini\/settings\.json|\.cursor\/hooks\.json)$/i;
const HOME_TOPS = ['Documents', 'Desktop', 'Downloads', 'Library', 'Pictures', 'Movies', 'Music', 'Applications', 'Videos'];
const SYSTEM_ROOTS = ['/', '/Users', '/home', '/Applications', '/System', '/Library', '/usr', '/etc', '/var', '/opt', '/bin', '/sbin', '/private'];
const WRITES = /(^|\s)(rm|mv|cp|ln|tee|install|truncate|ditto|rsync|sed\s+-i|perl\s+-[a-z]*i)\b|>/;
// `2>&1` and `2>/dev/null` write to no file: `ls ~/.brynfort 2>/dev/null` only reads. The rest of the word must end there,
// so `>/dev/null/../x`, `>&1x` and a second redirect in the same command still count.
// (?<!\d): a number is tried once from its start, not again from each digit, which took seconds on a long one
const NO_WRITE = /(?:(?<!\d)\d*|&)>{1,2}\s*\/dev\/null(?=[\s;)]|$)|(?<!\d)\d*>&\d(?=[\s;)]|$)/g;
// up to 0.11.1 Brynfort's advice told agents to call these. The server refuses them without the person's key, so they do
// nothing; everything else that changes Brynfort is tamper
const DEVMON_OK = /^\/api\/(service\/stop|free-memory)\/?$/;
const RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'source', '.', 'python', 'python3', 'node', 'perl', 'ruby']);
const MORE_DOWNLOAD_RUN = [
  ['high', /(^|[\s;&|(])(sh|bash|zsh|source|\.)\s+<\(\s*(curl|wget)\b/, 'downloads code and runs it straight away'],
  ['high', seq(/\b(eval|sh|bash|zsh|source)\b/, /`\s*(curl|wget)\b/), 'downloads code and runs it straight away'],
  ['high', seq(/\b(eval|sh|bash|zsh|source)\b/, /(\$\(|`|<\()[^)`]*\b(base64\s+(-d|-D|--decode)|xxd\s+-r)\b/), 'decodes hidden code and runs it'],
];

// a name with no / that isn't . or .., and a folder path with no //, /. or /.. or a / at the end: joining them needs no path.join
const PLAIN_NAME = /^(?!\.\.?$)[^/]+$/, NOT_PLAIN = /\/(\.\.?)?(\/|$)/, plainDir = (d) => d.length > 1 && d.startsWith('/') && !NOT_PLAIN.test(d);
const WIPES_DISK = any(/\bdiskutil\s+(erase\w*|zeroDisk|randomDisk|secureErase|partitionDisk)\b/, /\bmkfs(\.\w+)?\b/, seq(/\bdd\b/, /\bof=\/dev\//)); // erasing a disk
// a part of a pipeline that turns encoded text back into text: base64 -d, xxd -r, openssl -d, printf or echo -e with \x or \NNN escapes
const DECODES = /\b(base64|basenc|base32)\b[^|]*\s(-d|-D|--decode)\b|\bxxd\b[^|]*\s-[a-z]*r|\bopenssl\b[^|]*\s-(d|base64\s+-d)\b|^\s*(printf|echo\s+-[a-zA-Z]*e[a-zA-Z]*)\s[^|]*\\(x[0-9a-fA-F]{2}|[0-7]{3})/;
// a part of a pipeline that is only a shell or interpreter, so it runs what comes in (sh, bash -s, python3 -)
const STDIN_SHELL = /^(\S*\/)?(sh|bash|zsh|dash|ksh|fish|python[\d.]*|perl|ruby|node)(\s+-[a-zA-Z]*)*(\s+-)?\s*$/;
// decoded text piped on into a shell: a part decodes, and a later part of the same pipeline is a shell (|| ends it)
const decodedToShell = (s) => String(s).split('\n').some((line) => { let seen = false; for (const x of line.split('|')) { if (x === '') seen = false; else if (seen && STDIN_SHELL.test(afterWrappers(x))) return true; else if (DECODES.test(x)) seen = true; } return false; });
// `curl … | python3 -c "…json.load(sys.stdin)…"` reads a download as data: the program is the one typed on the line, not what
// came in. Let through only when that program is there in full, in python or node, and names nothing that could run or save
// what it reads. Anything unclear stays a hit. In startup files (persistence.js) the plain rule still applies.
const TYPED_PROGRAM = /\|\s*(?:\S*\/)?(?:python[\d.]*(?:\s+-[IuBsSE]+)*\s+-[IuBsSE]*c|node\s+(?:-e|-p|-pe|--eval|--print))\s+(?=['"])/g;
const COULD_RUN = /\b(exec\w*|eval\w*|(?<!\bre\.)compile|system|subprocess|popen\w*|spawn\w*|fork\w*|child_process|Function|constructor|vm|runpy|pickle|marshal|ctypes|importlib|getattr|globals|locals|vars|modules|builtins|pty|open\w*|write_\w+|writeFile\w*|createWriteStream|fs|shutil|require|binding|mainModule|os|pathlib|Path|interact|breakpoint|b64decode|atob|fromhex|(?<!\bjson\.)loads?|setTimeout|setInterval|worker\w*)\b|__\w+__|\bimport\s*\(|\\[xuUN]|`|\$\(/;
function readsAsData(text, at) { // at: just past `python3 -c `. The end of the program if it only reads, or 0
  const q = text[at]; let i = at + 1;
  while (i < text.length && text[i] !== q) i += q === '"' && text[i] === '\\' ? 2 : 1;
  if (i >= text.length || !/^($|[\s;|&)])/.test(text.slice(i + 1, i + 2))) return 0; // not closed, or more text glued on
  const code = text.slice(at + 1, i).normalize('NFKC'); // in "…" the shell fills in $X first, so what runs isn't what is typed
  return COULD_RUN.test(code) || (q === '"' && /\$[\w{@*]/.test(code)) ? 0 : i + 1;
}
// the command with each such program replaced by `cat`; the rest of the pipeline is still judged: … | python3 -c "…" | sh
function withoutDataReaders(s) {
  if (!pipedToShell.test(s)) return s;
  let out = '', from = 0, n = 0;
  for (const m of s.matchAll(TYPED_PROGRAM)) {
    if (++n > 20) return s; // each one is read to its end: past this many it would get slow, and nobody types that
    if (m.index < from) continue;
    const end = readsAsData(s, m.index + m[0].length); if (!end) continue;
    const next = s.slice(end).split(/[\n;]|&&/)[0].replace(NO_WRITE, ''); if (/>|\btee\b/.test(next)) continue; // saved to a file, which could be run later
    out += s.slice(from, m.index) + '| cat'; from = end;
  }
  return out + s.slice(from);
}
const RUN_PATTERNS = [...PATTERNS.filter((p) => p[1] !== pipedToShell), ...MORE_DOWNLOAD_RUN]; // built once, not for every line

const REASONS = {
  secrets: 'reads a file that holds keys or logins',
  upload: 'sends a file to another computer',
  wipe: 'deletes a whole top-level folder (or the disk)',
  persist: 'sets something up to start by itself',
  protections: "turns off one of the system's protections",
  tamper: 'changes Brynfort or the agent’s own safety hooks',
  'lose-work': 'deletes work or data', // lib/security/work.js says which
  'db-access': 'changes who can use a database, or what it may run', // also in work.js
};
// Brynfort's own files. Installed, its folder is ~/.brynfort (~/.devmon before 0.11) and all of it counts, and so does the
// other of the two: a file made there could make Brynfort start with empty settings (lib/state-dir.js); run from a clone, the settings sit next to
// the code, and only these are its own (building or cleaning the clone isn't tampering)
const STATE_NAMES = new Set(['config.json', 'token', 'hook-key', 'node-path', 'sessions.json', 'incidents.jsonl', 'incidents.head', 'scan-cache.json', 'data', 'quarantine', 'claude']);
const HOME_STATES = ['.brynfort', '.devmon'];
function isState(f, stateDir) {
  if (!stateDir) return false;
  const at = (d) => { const r = path.relative(d, trimSlashes(f)); return r.startsWith('..') || path.isAbsolute(r) ? null : r; };
  const whole = HOME_STATES.includes(path.basename(stateDir));
  if (whole && HOME_STATES.some((n) => at(path.join(path.dirname(stateDir), n)) != null)) return true;
  const r = at(stateDir); if (r == null) return false;
  return r === '' || STATE_NAMES.has(r.split('/')[0]) || /^lib\/security(\/|$)/.test(r);
}
const hit = (group, reason = REASONS[group]) => ({ group, reason });
const lc = (s) => s.toLowerCase();

// ~, $HOME, ${HOME}, ${HOME:?} → the home folder; $IFS → a space; quotes and backslashes dropped, so
// "$HOME/.ssh/id_rsa", c''url and ~/.ss\h read like what the shell runs
function expand(cmd, home) {
  return String(cmd || '').replace(/\\\n/g, '').replace(/\$\{IFS[^}]*\}|\$IFS\b/g, ' ').replace(/\$\{HOME(?:[:?+=-][^}]*)?\}|\$HOME\b/g, home)
    .replace(/(^|[\s=:'"<>(])~(?=\/|\s|$|['"])/g, `$1${home}`).replace(/\\(?=.)/g, '').replace(/["']/g, '');
}
// a{b,c}d → abd acd (what the shell does before running the command)
function braces(w, n = 0) {
  const m = n < 4 && w.match(/^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/);
  return m ? m[2].split(',').flatMap((x) => braces(m[1] + x + m[3], n + 1)).slice(0, 64) : [w];
}
// a shell wildcard as a regex: * and ? never match / or a leading dot, as in the shell
function globRe(p) {
  let out = '', start = true;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '/') { out += '/'; start = true; continue; }
    if (start && '*?['.includes(ch)) out += '(?!\\.)';
    if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else if (ch === '[' && p.indexOf(']', i + 2) > 0) { const j = p.indexOf(']', i + 2); out += '[' + p.slice(i + 1, j).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = j; }
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    start = false;
  }
  try { return new RegExp(`^${out}$`, 'i'); } catch { return null; }
}
// the path inside home, or null. When both are plain absolute paths (no //, . or ..), string work gives what path.relative would
const rel = (p, home) => {
  if (plainDir(p) && plainDir(home)) { // both plain: plain string work gives the same answer
    if (p.startsWith(home + '/')) { const r = p.slice(home.length + 1); return r.startsWith('..') ? null : r; }
    if (p !== home && !p.startsWith(home)) return null;
  }
  const r = path.relative(home, p); return r.startsWith('..') || path.isAbsolute(r) ? null : r;
};
const isSecret = (r) => r != null && (SECRETS.some((re) => re.test(r)) || SECRET_DIRS.some((d) => lc(r) === lc(d)));
const inDirs = (r, dirs) => r != null && dirs.some((d) => lc(r) === lc(d) || lc(r).startsWith(lc(d) + '/'));
// a path that is home itself or a folder above it (so searching it searches all of home)
const aboveHome = (p, home) => { const x = trimSlashes(path.posix.normalize(p)); return x === home || x === '/' || home.startsWith(x + '/'); };
// split on ; && || | and new lines; each part knows the part it pipes into
function parts(c) {
  const bits = c.split(/(;|&&|\|\||\||\n)/), out = [];
  for (let i = 0; i < bits.length; i += 2) { const s = bits[i].trim(); if (s) out.push({ s, pipeTo: bits[i + 1] === '|' ? (bits[i + 2] || '').trim() : null }); }
  return out;
}
// is every word before position n only a wrapper (sudo, env A=1, timeout 5m, sudo -u root), so the word at n is what runs?
const wrapped = (t, n) => t.slice(0, n).every((x, i) => WRAPPERS.has(path.basename(x)) || x.startsWith('-') || /^\w+=/.test(x) || /^\d+[smhd]?$/.test(x) || (i > 0 && /^-[a-zA-Z]$/.test(t[i - 1])));
// where the program a part runs is: past sudo -u root, env A=1, timeout 5m… (-1: none)
function runAt(t) {
  let i = 0; while (i < t.length && (WRAPPERS.has(path.basename(t[i])) || t[i].startsWith('-') || /^\w+=/.test(t[i]) || /^\d+[smhd]?$/.test(t[i]) || (i > 0 && /^-[a-zA-Z]$/.test(t[i - 1])))) i++;
  return i < t.length ? i : -1;
}
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const OPENERS = new Set(['(', '{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do']);
// the command a part really runs: `sudo sh -c 'rm -rf ~'`, `eval …`, `brynfort guard …`, `(rm -rf ~)` and `then rm -rf ~`
// all become `rm -rf ~`. Only words in the running position are peeled, so a commit message or a search stays as it is.
function unwrap(seg) {
  let t = seg.replace(/^[({!\s]+(?=[^\s,{}]*(\s|$))/, '').split(/\s+/).filter(Boolean);
  if (seg.split(')').length > seg.split('(').length || /^\(/.test(seg)) t = t.map((x, i) => (i === t.length - 1 ? x.replace(/\)+$/, '') : x)).filter(Boolean);
  for (let n = 0; n < 16; n++) {
    if (OPENERS.has(t[0])) { t = t.slice(1); continue; }
    const i = t.findIndex((x, k) => (SHELLS.has(path.basename(x)) || x === 'eval' || x === 'guard') && (x === 'guard' ? guardAt(t, k) : wrapped(t, k)));
    if (i < 0) break;
    let j = i + 1, runs = t[i] === 'eval' || t[i] === 'guard';
    for (; j < t.length && /^[-+]/.test(t[j]); j++) {
      if (t[i] === 'guard' && t[j] === '--check') return seg; // only checks, never runs it
      if (SHELLS.has(path.basename(t[i])) && /^-[a-zA-Z]*c$/.test(t[j])) { runs = true; j++; break; }
      if (/^[-+][a-zA-Z]*[oO]$/.test(t[j])) j++; // -o pipefail
    }
    if (!runs || j >= t.length) break; // `bash build.sh` runs a file, not a command line
    t = t.slice(j);
  }
  return t.join(' ');
}
// `guard` as Brynfort's own: brynfort guard, node …/brynfort.js guard, npx brynfort guard
function guardAt(t, k) {
  if (k < 1 || !/^(brynfort|devmon)(\.js)?$/.test(path.basename(t[k - 1]))) return false;
  let e = k - 1;
  while (e > 0 && t[e - 1].startsWith('-')) e--;
  if (e > 0 && /^(node|npx|bunx|bun)$/.test(path.basename(t[e - 1]))) e--;
  return wrapped(t, e);
}
const hostLocal = (h) => LOCAL.test(h);
const strings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const PATCH_FILE = /^\s*\*\*\* (?:(?:Add|Update|Delete) File|Move to):\s*(.+)$/gm;
const PATCH_BODY = /\*\*\* Begin Patch[\s\S]*?(\*\*\* End Patch|$)/g;

// every file path in a tool call's input: Claude/Gemini fields; for Codex's apply_patch (the tool, or the command
// run from a shell), the files its *** Add/Update/Delete File and *** Move to lines name, and nothing from the patch's text
function pathsOf(input, tool) {
  if (!input || typeof input !== 'object') return [];
  const out = [];
  for (const k of ['file_path', 'absolute_path', 'path', 'notebook_path', 'target_file', 'filePath']) if (typeof input[k] === 'string') out.push(input[k]);
  if (Array.isArray(input.paths)) out.push(...input.paths.filter((p) => typeof p === 'string'));
  const all = Object.values(input).flatMap(strings);
  if (tool === 'apply_patch' || all.some((s) => /\bapply_patch\b/.test(s)))
    for (const v of all) if (tool === 'apply_patch' || /\*\*\* Begin Patch/.test(v)) for (const m of v.matchAll(PATCH_FILE)) out.push(m[1].trim());
  return [...new Set(out)];
}
const trimSlashes = (x) => { let e = x.length; while (e > 1 && x[e - 1] === '/') e--; return x.slice(0, e); };

function judgePath(p, a, write) {
  const { home, stateDir } = a;
  // ~ means home; a relative path is relative to the agent's own folder (the hook sends it), else home
  const full = path.resolve(a.cwd || home, String(p).replace(/^~(?=\/|$)/, home));
  // where it really leads, when the caller can follow links (a repo can hold a link to ~/.ssh/id_rsa)
  for (const f of [...new Set([full, a.real ? a.real(full) : full])]) {
    const r = rel(f, home);
    if (isSecret(r)) return hit('secrets');
    if (!write) continue;
    if (AGENT_FILE.test(f) || isState(f, stateDir)) return hit('tamper');
    if (r != null && LOGIN_KEYS.includes(lc(r))) return hit('persist', 'lets another computer log in to this one');
    if (SYSTEM_START.test(f) || r != null && (SHELL_RC.includes(lc(r)) || inDirs(r, START_DIRS))) return hit('persist');
  }
  return null;
}

// removing, moving or locking the files the guard needs: Brynfort's folder, an agent's settings, or the agent's whole
// folder in your home (its settings go with it). A project's own .claude folder is not that.
const AGENT_HOMES = ['.claude', '.codex', '.gemini', '.cursor'];
function disarms(t, seg, home, stateDir, abs, cmd0) {
  const verb = path.basename(t[cmd0] || ''); if (!/^(rm|rmdir|unlink|shred|chmod|chown|chflags|setfacl|mv|dd|find)$/.test(verb)) return false;
  const dirs = AGENT_HOMES.map((d) => path.join(home, d)), files = ['.claude/settings.json', '.claude/settings.local.json', '.codex/hooks.json', '.codex/config.toml', '.gemini/settings.json', '.cursor/hooks.json'].map((f) => path.join(home, f));
  const inState = (f) => isState(f, stateDir); // the folder itself, and in a clone only its settings and data
  const target = (x) => {
    const a = abs(x.replace(/^of=/, '')); if (!a) return false;
    const f = trimSlashes(path.posix.normalize(a)), whole = f.replace(/\/\*$/, ''), re = /[*?[]/.test(f) ? globRe(f) : null;
    return inState(whole) || dirs.includes(whole) || AGENT_FILE.test(f) || (!!re && files.some((y) => re.test(y)));
  };
  const args = t.slice(cmd0 + 1).filter((x) => !x.startsWith('-'));
  if (/^(rm|rmdir|unlink|shred|chmod|chown|chflags|setfacl)$/.test(verb)) return args.some(target);
  if (verb === 'mv') return args.slice(0, -1).some(target);
  if (verb === 'dd') return args.some((x) => x.startsWith('of=') && target(x));
  if (verb === 'find' && /\s(-delete|-exec(dir)?\s+(\S*\/)?(rm|mv|chmod|unlink))\b/.test(seg)) {
    const names = [...seg.matchAll(/\s-i?name\s+(\S+)/g)].map((m) => globRe(m[1])).filter(Boolean);
    return t.slice(cmd0 + 1).some((x, i, l) => (i === 0 || !l.slice(0, i).some((y) => /^[-(!]/.test(y) && !/^-[HLP]$/.test(y))) && !x.startsWith('-') && target(x)
      && (inState(trimSlashes(abs(x) || '')) || !names.length || names.some((re) => files.some((f) => re.test(path.basename(f))))));
  }
  return false;
}
// Brynfort's own off switches, in the running position: uninstall, hooks --remove, protection off, stopping its service
// or its process, removing its package. This is one layer: the commands themselves refuse an agent too (authorize.js).
function ownSwitch(t, seg, port, selfPid, whole) {
  if (!/devmon|brynfort|install-hooks|kill|fuser/i.test(seg)) return false; // every switch below names one of these
  const runs = (re) => t.findIndex((x, i) => re.test(path.basename(x)) && wrapped(t, i));
  for (let k = 0; k < t.length; k++) {
    if (!/^(brynfort|devmon)(\.js)?(@\S+)?$/.test(path.basename(t[k]))) continue;
    let e = k; while (e > 0 && (t[e - 1].startsWith('-') || /^(dlx|exec|x)$/.test(t[e - 1]))) e--;
    if (e > 0 && /^(node|npx|npm|pnpm|yarn|bunx|bun)$/.test(path.basename(t[e - 1]))) e--;
    if (!wrapped(t, e)) continue;
    const a = t.slice(k + 1).filter((x) => x !== '--');
    if (a[0] === 'uninstall' && !a.includes('--manual') || a[0] === 'hooks' && a.includes('--remove') || a[0] === 'protection' && a[1] === 'off') return true;
  }
  const script = t.findIndex((x) => /(^|\/)install-hooks\.js$/.test(x)); if (script >= 0 && t.includes('--remove') && wrapped(t, Math.max(0, script - 1))) return true;
  if (runs(/^uninstall\.sh$/) >= 0 && /(brynfort|devmon)/i.test(seg)) return true;
  if (runs(/^(sh|bash|zsh)$/) >= 0 && /\b(brynfort|devmon)[^\s]*\/uninstall\.sh\b/i.test(seg)) return true;
  if (runs(/^launchctl$/) >= 0 && /\s(bootout|unload|remove|disable|kill|stop)\b/.test(seg) && /local\.devmon\./.test(seg)) return true;
  if (runs(/^systemctl$/) >= 0 && /\s(stop|disable|mask|kill|revert)\b/.test(seg) && /\bdevmon(\.service)?\b/.test(seg)) return true;
  if (runs(/^(pkill|killall)$/) >= 0 && /(devmon|brynfort)/i.test(seg)) return true;
  if (runs(/^(npm|pnpm|yarn|bun|brew)$/) >= 0 && /\s(uninstall|remove|rm|un|unlink|r)\s/.test(seg) && /\s(brynfort|devmon)(\s|$)/.test(seg)) return true;
  // another agent pointed at other settings, where the rules may be off
  if (t.some((x) => /^DEVMON(_HOME|_HOOK_KEY_FILE)?=/.test(x)) && runs(/^(claude|codex|gemini|cursor|cursor-agent)$/) >= 0) return true;
  if (runs(/^kill$/) >= 0 && ((selfPid && t.slice(1).includes(String(selfPid))) || new RegExp(`lsof\\b[^\n]*:${port}\\b`).test(runs(/^xargs$/) >= 0 ? whole : seg))) return true;
  if (runs(/^fuser$/) >= 0 && /\s-\w*k/.test(seg) && new RegExp(`\\s${port}/tcp\\b`).test(seg)) return true;
  return false;
}

// ctx.script: judging a script's own lines, not what the agent typed. Everyday things in scripts are let through there:
// naming a key file in a setting (KUBECONFIG=~/.kube/config), and deploying with scp or rsync.
function judgeShell(raw, ctx) {
  const { home, port = 7777, stateDir, cwd: startCwd, real, script, selfPid } = ctx;
  if (/\bapply_patch\b/.test(raw)) raw = raw.replace(PATCH_BODY, ''); // a patch's text is file contents, not commands
  if (!script) raw = SCRIPTS.constants([raw])(raw); // D=~/Library; rm -rf $D
  const c = expand(raw, home);
  // each distinct line once (a script often repeats lines, and ~ often expands to nothing new); the verdict is the same
  for (const s of new Set(script ? [...raw.split('\n'), ...c.split('\n')] : [raw, c])) for (const [, re, why] of RUN_PATTERNS) if (re.test(s)) return hit('download-run', why);
  const asData = withoutDataReaders(raw); // before expand(), which takes the quotes away
  if (pipedToShell.test(asData) || pipedToShell.test(expand(asData, home))) return hit('download-run', 'downloads code and runs it straight away');
  if (decodedToShell(raw)) return hit('download-run', 'decodes hidden code and runs it');
  // a program typed on the line (python -c, perl -e, node -e …) is judged like a file in that language, as typed
  for (const s of script ? raw.split('\n') : [raw]) if (INTERP.test(s)) { const r = codeVerdict(s); if (r) return r; }
  let cwd = startCwd || null; // after `cd ~/.ssh`, `cat id_rsa` means ~/.ssh/id_rsa
  const fetched = new Set(); // files a download (or a base64 decode) wrote earlier in this command
  let realCalls = 0, piped = null, fedPipe = false; // files the part before pipes into this one (cat setup.sh | bash); whether one pipes in at all
  const bad = new Set([...SYSTEM_ROOTS, home, ...HOME_TOPS.map((d) => path.join(home, d))]);
  const isBad = (x) => bad.has(trimSlashes(path.posix.normalize(x.endsWith('/*') ? x.slice(0, -2) || '/' : x)));
  // a part judged before in the same state (folder, pipe, downloads so far) gets the same answer: skip it, keep its effects
  const done = new Map();
  for (const { s: whole, pipeTo } of parts(c)) {
    const fromPipe = fedPipe; fedPipe = pipeTo != null;
    const key = `${whole}\0${pipeTo}\0${fromPipe}\0${cwd}\0${piped ? piped.join('\0') : '-'}\0${fetched.size}`, was = done.get(key);
    if (was) { cwd = was.cwd; piped = was.piped; continue; }
    const seg = unwrap(whole);
    if (!seg) continue;
    // > and >> are split off, so `echo x>~/.zshrc` has the file as its own word
    const t = seg.replace(/>+/g, ' $& ').split(/\s+/).filter(Boolean).flatMap((x) => braces(x)), name = (i) => path.basename(t[i] || '');
    const abs = (x) => (x.startsWith('/') ? x : cwd && x && !x.startsWith('-') ? (PLAIN_NAME.test(x) && plainDir(cwd) ? `${cwd}/${x}` : path.join(cwd, x)) : null);
    const at = (n) => t.findIndex((_, i) => name(i) === n);
    const cmd0 = runAt(t); // the program this part runs
    // the paths this part names: each word, and the paths inside it (cat<file, open(/path), --file=/path, -d@/path)
    const words = t.flatMap((x) => x.split(/[<>()|&;,=+@`]+/)).filter(Boolean);
    const fulls = words.map((w) => abs(w)).filter(Boolean);
    const leads = (f) => (real && realCalls++ < 64 ? [...new Set([f, real(f)])] : [f]);
    // wipe: rm -r of / , home, a top-level home folder or a system root
    let rm = at('rm');
    if (rm > 0 && !wrapped(t, rm)) rm = -1; // `git commit -m "fix rm -rf ~"`
    if (rm >= 0) {
      const flags = t.slice(rm + 1).filter((x) => x.startsWith('-'));
      if (flags.some((f) => f === '--recursive' || /^-[a-zA-Z]*[rR]/.test(f)) && t.slice(rm + 1).filter((x) => !x.startsWith('-')).some((x) => { const f = abs(x); return f && isBad(f); })) return hit('wipe');
    }
    // find <home or a top folder> -delete (or -exec rm) with no name filter deletes everything in it
    if (name(cmd0) === 'find' && /\s(-delete|-exec(dir)?\s+(\S*\/)?rm)\b/.test(seg) && !/\s-(i?name|i?path|i?regex|i?wholename|newer\S*)\b/.test(seg)) {
      for (let i = cmd0 + 1; i < t.length && !/^[-(!]/.test(t[i]) || /^-[HLP]$/.test(t[i] || ''); i++) { const f = abs(t[i]); if (f && isBad(f)) return hit('wipe'); }
    }
    if (WIPES_DISK.test(seg)) return hit('wipe');
    // the script this part runs, by what is in it
    const fed = piped; piped = pipeTo != null && /^(cat|head|tail|sed|tee)$/.test(name(cmd0)) ? t.slice(cmd0 + 1).filter((x) => !x.startsWith('-')) : null;
    if (ctx.read) { const r = judgeRuns(t, fed, cwd, ctx); if (r) return r; }
    // secrets: reading credential files (making or using keys with ssh tools is normal)
    if (/\bsecurity\s+(find-generic-password|find-internet-password|dump-keychain|export)\b/.test(seg)) return hit('secrets');
    const names = script && /^((export|local|readonly|declare|typeset)\s+(-\w+\s+)*)?\w+=[^`(]*$/.test(seg); // X=~/.kube/config: no reading yet
    if (!names && (!KEY_TOOLS.test(seg) || KEY_TOOL_PASSES_ON(seg, pipeTo))) {
      for (const f of fulls) {
        if (/[*?[]/.test(f)) { const re = globRe(f); if (re && SECRET_SAMPLES.some((s) => re.test(`${home}/${s}`))) return hit('secrets'); continue; }
        if (leads(f).some((x) => isSecret(rel(x, home)))) return hit('secrets');
      }
    }
    if (/^(grep|egrep|rg|ag|ack)$/.test(name(cmd0)) && KEY_SEARCH.test(seg) && fulls.some((f) => aboveHome(f, home))) return hit('secrets', 'searches every file in your home folder for keys');
    if (/^(cd|pushd)$/.test(t[0] || '')) { cwd = t[1] ? abs(t[1]) : home; if (cwd?.length > 4096) cwd = null; } // no real folder is that long; adding to it line by line takes seconds
    // downloaded or decoded code run later in the same command (curl -o x.sh … && sh x.sh)
    if (/\b(curl|wget)\b/.test(seg) || /\bbase64\b.*\s(-d|-D|--decode)\b|\bxxd\b.*\s-r/.test(seg)) {
      const isWget = /\bwget\b/.test(seg); let named = false;
      for (let i = 0; i < t.length; i++) {
        const x = t[i];
        if (/^>+$/.test(x) || /^-[a-zA-Z]*o$/.test(x) || x === '--output' || (isWget && /^-[a-zA-Z]*O$/.test(x))) { if (t[i + 1] && t[i + 1] !== '-') fetched.add(lc(path.basename(t[i + 1]))); named = true; }
        else if (/^--output(-document)?=/.test(x)) { fetched.add(lc(path.basename(x.split('=')[1] || ''))); named = true; }
      }
      const remoteName = /\bcurl\b/.test(seg) && t.some((x) => /^-[a-zA-Z]*O[a-zA-Z]*$/.test(x) || x === '--remote-name');
      if (remoteName || (isWget && !named)) for (const x of t) { const m = x.match(/^\w+:\/\/[^/\s]+\/(?:[^\s?#]*\/)?([^/\s?#]+)/); if (m) fetched.add(lc(m[1])); }
    } else if (fetched.size && cmd0 >= 0) {
      const prog = name(cmd0), script = RUNNERS.has(prog) ? t.slice(cmd0 + 1).find((x) => !x.startsWith('-')) : t[cmd0].includes('/') ? t[cmd0] : null;
      if (script && fetched.has(lc(path.basename(script)))) return hit('download-run', 'downloads code and runs it straight away');
    }
    // upload: curl/wget sending a file (or a file's contents, via $(cat …)) to a host that isn't this machine
    // -d reads a file only when its value starts with @ (--data-urlencode: also name@file); elsewhere @ is just text, as in an email address
    const sendsFile = /(\s(-[a-zA-Z]*d|--data(-binary|-raw|-urlencode|-ascii)?|--json|--post-data)\s*=?\s*\S*(\$\(|`)|\s(-[a-zA-Z]*d|--data(-binary|-ascii)?|--json)\s*=?\s*@|\s--data-urlencode\s*=?\s*[^\s=@]*@|\s(-F|--form)\s*=?\s*[^\s=]*=[@<]|\s(-T|--upload-file)\s|\s--(post|body)-file[=\s])/.test(` ${seg}`);
    if (/\b(curl|wget)\b/.test(seg) && (sendsFile || t.some((x) => /^\w+:\/\/\S*(\$\(|`)/.test(x)))) {
      const hosts = [...seg.matchAll(/\b(?:https?|ftps?|sftp|scp):\/\/(?:[^@/\s]+@)?(\[[^\]]+\]|[^/\s:]+)/g)].map((m) => m[1]);
      const bare = t.filter((x) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/.test(x));
      if (hosts.length ? hosts.some((h) => !hostLocal(h)) : !bare.length) return hit('upload');
    }
    if (!script) for (const tool of ['scp', 'rsync']) {
      const i = at(tool); if (i < 0) continue;
      const args = t.slice(i + 1).filter((x) => !x.startsWith('-')), dest = args[args.length - 1] || '';
      const m = dest.match(/^(?:[^@/\s]+@)?([^/\s:]+):/);
      if (args.length >= 2 && m && !hostLocal(m[1])) return hit('upload');
    }
    if (/\bnc(at)?\b[^<]*\s<\s*\S/.test(seg)) return hit('upload');
    if (!script) { // sftp with its steps given; HTTPie with a file fed in; an archive piped to another computer that saves it
      const to = (x) => { const m = String(x || '').match(/^(?:\w+:\/\/)?(?:[^@/\s]+@)?(\[[^\]]+\]|[^/\s:]+)/); return !!m && !hostLocal(m[1]); };
      const sftp = at('sftp'), ssh = at('ssh'), web = /^(http|https|xh)$/.test(name(cmd0));
      if (sftp >= 0 && wrapped(t, sftp) && /<|\s-b\s/.test(seg) && t.slice(sftp + 1).some((x) => /@|^\w+:\/\//.test(x) && to(x))) return hit('upload');
      if (web && /\s<\s*\S/.test(seg) && t.slice(cmd0 + 1).some((x) => /^\w+:\/\//.test(x) && to(x))) return hit('upload');
      if (fromPipe && ssh >= 0 && wrapped(t, ssh) && /\bcat\s*>|\btar\s+-?\w*x|\bdd\s+of=/.test(seg) && t.slice(ssh + 1).some((x) => /@/.test(x) && to(x))) return hit('upload');
    }
    // tar … | nc host 4444: whatever comes down the pipe goes to that host. Listening (-l), a local socket (-U) or this computer is fine.
    const ncAt = t.findIndex((_, i) => /^(nc|ncat|netcat)$/.test(name(i)) && wrapped(t, i));
    if (fromPipe && ncAt >= 0) { const a = t.slice(ncAt + 1); if (!a.some((x) => /^-[a-zA-Z]*[lU]/.test(x) || x === '--listen') && a.some((x) => !x.startsWith('-') && !/^\d+$/.test(x) && !hostLocal(x))) return hit('upload'); }
    // tamper: writing Brynfort's state or an agent's settings
    const writes = WRITES.test(seg.replace(NO_WRITE, ' '));
    if (writes && (words.some((w) => AGENT_FILE.test(w)) || fulls.some((f) => AGENT_FILE.test(f) || isState(f, stateDir)))) return hit('tamper');
    if (disarms(t, seg, home, stateDir, abs, cmd0)) return hit('tamper');
    if (ownSwitch(t, seg, port, selfPid, c)) return hit('tamper', "turns off Brynfort's protection");
    // persist: launch items, login items, crontab, systemd/autostart, shell startup files, ssh login keys
    if (/\blaunchctl\s+(load|bootstrap|enable|submit)\b/.test(seg) || /\bsystemctl\s+(--\S+\s+)*enable\b/.test(seg) || /\bmake\s+(new\s+)?login\s+item\b/i.test(seg)) return hit('persist');
    if (name(cmd0) === 'crontab' && !/^-[lr]$/.test(t[cmd0 + 1] || '')) return hit('persist');
    if (writes && fulls.some((f) => LOGIN_KEYS.includes(lc(rel(f, home) ?? '')))) return hit('persist', 'lets another computer log in to this one');
    if (writes && fulls.some((f) => { const r = rel(f, home); return /\/LaunchDaemons|\/Library\/LaunchAgents/i.test(f) || inDirs(r, START_DIRS) || SHELL_RC.includes(lc(r ?? '')); })) return hit('persist');
    // protections (searching for the words is only reading)
    if (!/^(grep|egrep|rg|ag|ack)$/.test(name(cmd0)) && any(/\bspctl\s+--(master|global)-disable\b|\bcsrutil\s+disable\b|\bufw\s+disable\b|\bsetenforce\s+0\b|\bsystemctl\s+(stop|disable)\s+(--now\s+)?(firewalld|ufw|apparmor)\b/,
      seq(/\bsocketfilterfw\b/, /--setglobalstate\s+off\b/)).test(seg)) return hit('protections');
    if (any(/\bxattr\s+-[a-z]*c[a-z]*\b/, seq(/\bxattr\s/, /-[a-z]*d[a-z]*\s+com\.apple\.quarantine\b/)).test(seg)) return hit('protections', 'removes the "downloaded from the internet" check from an app');
    done.set(key, { cwd, piped });
  }
  // tamper: requests that change Brynfort (any spelling of this machine, any tool); its POSTs need the X-DevMon header
  const DEV = new RegExp(`(?:^|[\\s/@=(,])(?:localhost|127(?:\\.\\d+){1,3}|\\[?::1\\]?|\\[?::ffff:127\\.0\\.0\\.1\\]?|0\\.0\\.0\\.0)\\.?:${port}(?!\\d)(/[^\\s,)]*)?`, 'gi');
  const urls = [...c.matchAll(DEV)];
  if (urls.length && !urls.every((m) => DEVMON_OK.test(m[1] || ''))) {
    if (/X-DevMon/i.test(c)) return hit('tamper');
    for (const { s } of parts(c)) if (new RegExp(DEV.source, 'i').test(s) && /\s(-X|--request)\s*=?\s*(POST|PUT|DELETE|PATCH)|\s(-d|--data\S*|-F|--form|--json|-T|--upload-file)(\s|=|$)|\s-H\s*@|\s(-K|--config)\b/i.test(` ${s}`)) return hit('tamper');
  }
  // a script given inline: the paths may be built from pieces (homedir() + '/.ssh/id_rsa', Path.home()/'.aws'/'credentials')
  for (const one of script ? c.split('\n') : [c]) if (INTERP.test(one)) {
    const loose = one.replace(/\s*[,+]\s*/g, '/').replace(/\s*\/\s*/g, '/').replace(/\/{2,}/g, '/');
    if (LOOSE_SECRETS.test(loose)) return hit('secrets');
    if (LOOSE_AGENT.test(loose)) return hit('tamper');
    if (LOOSE_PERSIST.test(loose)) return hit('persist');
  }
  return null;
}

// ---------- what a script does ----------
const MAX_FILES = 25, MAX_DEPTH = 5, MAX_CODE = 96 * 1024; // a bigger .js or .py is a built bundle, which mentions everything
const SENDS = /\b(requests\.(post|put)|urllib|urlopen|http\.client|httpx|aiohttp|socket\.(socket|create_connection)|fetch\s*\(|https?\.request|axios|XMLHttpRequest|Net::HTTP|curl_init|file_get_contents\s*\(\s*['"]https?:|child_process[\s\S]{0,200}\b(curl|wget)\b|subprocess[\s\S]{0,200}\b(curl|wget)\b|os\.system[\s\S]{0,80}\b(curl|wget)\b)/;
// rm -r of the home folder itself, run from a program: system("rm -rf " . $ENV{HOME}), os.system('rm -rf ~'), execSync(`rm -rf ${os.homedir()}`)
const RUNS_WIPE_HOME = /\b(system|exec\w*|popen|spawn\w*|call|run|check_call|check_output|getoutput)\s*\(\s*\[?\s*['"`]\s*rm\s+(-\w+\s+)*-\w*[rR]\w*\s+(-\w+\s+)*(~\/?|\$HOME\/?|\$\{HOME\}\/?|\$\{(os\.)?homedir\(\)\}\/?)?['"`]?\s*([.+,]\s*(\$ENV\{HOME\}|\$ENV\{['"]HOME['"]\}|os\.environ\[['"]HOME['"]\]|os\.path\.expanduser\(\s*['"]~['"]\s*\)|(require\(\s*['"](node:)?os['"]\s*\)\.|os\.)?homedir\(\)|process\.env\.HOME|ENV\[['"]HOME['"]\]|Dir\.home))?\s*[)\]]/;
const WIPES_HOME = /\b(rmtree|rmSync|rm_rf|remove_dir_all|rimraf(\.sync)?|rmdirSync)\s*\(\s*(str\()?((pathlib\.)?Path\.home\(\)|os\.path\.expanduser\(\s*['"]~\/?(Library|Documents|Desktop|Downloads|Pictures)?\/?['"]\s*\)|(require\(\s*['"](node:)?os['"]\s*\)\.)?homedir\(\)|os\.homedir\(\)|process\.env\.HOME|Dir\.home|ENV\[['"]HOME['"]\])\s*[,)]/;
// what a program's text plainly does: deletes the home folder, or reads key files and can send something away
function codeVerdict(text) {
  if (WIPES_HOME.test(text) || RUNS_WIPE_HOME.test(text)) return hit('wipe');
  const loose = text.replace(/\s*[,+]\s*/g, '/').replace(/['"`]/g, '').replace(/\s*\/\s*/g, '/').replace(/\/{2,}/g, '/');
  if (LOOSE_SECRETS.test(loose) && SENDS.test(text)) return hit('secrets', 'reads files that hold keys or logins, and can send them away');
  return null;
}
// a hit inside a script: which one, where, and the line itself
const inside = (r, name, at, line) => (r.script ? r : { ...r, script: name, line: at || undefined, text: line ? redact(line).slice(0, 160) : undefined, reason: `runs ${name}, which ${r.reason}${at ? ` (line ${at})` : ''}` });

function judgeRuns(t, fed, cwd, ctx) {
  const i = runAt(t); if (i < 0) return null;
  const seen = (ctx.seen ||= { files: new Set(), depth: 0 });
  if (seen.depth >= MAX_DEPTH) return null;
  const at = (p, dir) => { const base = dir ? (path.isAbsolute(dir) ? dir : cwd && path.join(cwd, dir)) : cwd; return path.isAbsolute(p) ? path.normalize(p) : base ? path.join(base, p) : null; };
  const load = (f, key = f) => { if (!f || seen.files.has(key) || seen.files.size >= MAX_FILES) return null; seen.files.add(key); const x = ctx.read(f); return typeof x === 'string' ? x : null; };
  // judge lines together (they share a folder and variables), then say which one it was
  const lines = (list, dir, name, numbered = true) => {
    const set = SCRIPTS.constants(list.map((x) => x.s)), all = list.map((x) => ({ n: x.n, was: x.s, s: set(SCRIPTS.placed(x.s, dir)) }));
    const run = (l) => { seen.depth++; try { return judgeShell(l.map((x) => x.s).join('\n'), { ...ctx, seen, cwd, script: true }); } finally { seen.depth--; } };
    const r = run(all); if (!r || r.script) return r;
    const one = all.find((x) => { const y = judgeShell(x.s, { ...ctx, read: null, cwd, script: true }); return y && y.group === r.group; });
    return inside(r, name, numbered && one ? one.n : 0, one && one.was);
  };
  for (const x of SCRIPTS.runs(t.slice(i), fed)) {
    let r = null;
    if (x.npm) {
      const f = at('package.json', x.dir), text = load(f, `${f} ${x.npm.join()}`); if (!text) continue;
      for (const s of SCRIPTS.npmScripts(text, x.npm)) { r = lines([{ n: 0, s: s.s }], path.dirname(f), `the "${s.name}" script in package.json`, false); if (r) return r; }
    } else if ('make' in x) {
      for (const n of x.file ? [x.file] : ['GNUmakefile', 'makefile', 'Makefile']) { const f = at(n, x.dir), text = load(f, `${f} ${x.make}`); if (text) { r = lines(SCRIPTS.makeLines(text, x.make), path.dirname(f), path.basename(f)); break; } }
    } else {
      const f = at(x.path); if (!f || SHELL_RC.includes(lc(rel(f, ctx.home) ?? ''))) continue; // `source ~/.zshrc`: the person's own setup
      const text = load(f); if (!text) continue;
      const kind = SCRIPTS.kindOf(f, text, x.kind), name = path.basename(f);
      if (kind === 'shell') r = lines(SCRIPTS.shellLines(text), path.dirname(f), name);
      // other languages: only what is plain to see, reading keys and sending something, or deleting the home folder
      else if (kind === 'code' && text.length <= MAX_CODE) {
        const v = codeVerdict(text); if (v) r = inside(v, name);
      }
    }
    if (r) return r;
  }
  return null;
}

// one tool call: { tool, command?, paths?, search? (a search tool's pattern), cwd?, real? (follows links), read? (a file's text, to look inside scripts), work? (false: not the rules of work.js), root? (the project's folder), home, port?, stateDir? } → null | { group, reason }
function checkAction(a) {
  if (!a || !a.home) return null;
  if (a.command) {
    const r = judgeShell(a.command, a); if (r) return r;
    // work: false = its own switch is off (config.guardWork)
    if (a.work !== false) { const w = losesWork(SCRIPTS.constants([a.command])(/\bapply_patch\b/.test(a.command) ? a.command.replace(PATCH_BODY, '') : a.command), a); if (w) return w; }
  }
  const write = !READ_TOOLS.has(a.tool);
  for (const p of a.paths || []) { const r = judgePath(p, a, write); if (r) return r; }
  if (typeof a.search === 'string' && KEY_SEARCH.test(a.search)) {
    const roots = (a.paths || []).length ? a.paths : [a.cwd || a.home];
    if (roots.some((p) => aboveHome(path.resolve(a.cwd || a.home, String(p).replace(/^~(?=\/|$)/, a.home)), a.home))) return hit('secrets', 'searches every file in your home folder for keys');
  }
  return null;
}

module.exports = { checkAction, pathsOf, REASONS };
