// Security, step 4: keys and tokens in text, which .env files count, and who can read a file. Pure.
// A key found here never leaves this module whole: callers only ever get the masked form.
// redact() is for text Brynfort keeps (commands, log lines): it hides what looks like a key or password.

// [id, name, pattern, where to replace it]. Every pattern starts with a fixed prefix and has bounded parts, so a
// long line is judged in time that grows with its length.
const RULES = [
  ['aws', 'AWS access key', /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/g, 'https://console.aws.amazon.com/iam/home#/security_credentials'],
  ['github', 'GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36}\b|github_pat_[A-Za-z0-9_]{60,})/g, 'https://github.com/settings/tokens'],
  ['slack', 'Slack token', /\bxox[abposre]-[A-Za-z0-9-]{10,}/g, 'https://api.slack.com/apps'],
  ['npm', 'npm token', /\bnpm_[A-Za-z0-9]{36}\b/g, 'https://docs.npmjs.com/revoking-access-tokens'],
  ['gitlab', 'GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/g, 'https://gitlab.com/-/user_settings/personal_access_tokens'],
  ['huggingface', 'Hugging Face token', /\bhf_[A-Za-z]{34}\b/g, 'https://huggingface.co/settings/tokens'],
  ['stripe', 'Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}/g, 'https://dashboard.stripe.com/apikeys'],
  ['google', 'Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g, 'https://console.cloud.google.com/apis/credentials'],
  ['anthropic', 'Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/g, 'https://console.anthropic.com/settings/keys'],
  // project keys are long and carry - and _; older keys are 48 letters and digits (CSS like sk-toggleable__label is neither)
  ['openai', 'OpenAI API key', /\bsk-(?:proj-|svcacct-|admin-)[A-Za-z0-9_-]{40,}|\bsk-(?!ant-)[A-Za-z0-9]{40,}\b/g, 'https://platform.openai.com/api-keys'],
  ['private-key', 'Private key', /-----BEGIN (?:(?:RSA|EC|DSA|OPENSSH|PGP|ENCRYPTED) )?PRIVATE KEY(?: BLOCK)?-----/g, null],
];
// documentation examples, templates and filler ("AKIAIOSFODNN7EXAMPLE", "sk_live_your_key_here", "ghp_xxxx…")
const isPlaceholder = (s) => /example|xxxx|your[_-]|<|>|\.\.\.|changeme|dummy|placeholder|redacted|0123456|1234567|abcdefg/i.test(s) || /(.)\1{7,}/.test(s);
// A private key header counts only when the key itself follows: the next line that isn't blank or a "Name: value"
// header (encrypted PEMs) is base64. The rest may be on the same line with \n escapes (keys inside JSON or strings).
function keyBodyFollows(lines, i, after) {
  const cap = (x) => x.slice(0, 4096); // a key body is short: never read far, so long lines stay quick
  const rest = [cap(after), ...lines.slice(i + 1, i + 6).map(cap)].join('\n').replace(/(?:\\r)?\\n/g, '\n');
  for (const l of rest.split('\n').map((x) => x.trim().replace(/^["'`]/, ''))) {
    if (!l || /^[A-Za-z-]+: /.test(l)) continue;
    return /^[A-Za-z0-9+/=]{40,}/.test(l);
  }
  return false;
}
const mask = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;

function findSecrets(text) {
  const out = [], lines = String(text || '').split('\n');
  lines.forEach((l, i) => {
    for (const [rule, name, re, rotate] of RULES) {
      if (rule === 'private-key') { // one per line is enough, and checking each header would be slow on long lines
        const m = re.exec(l); re.lastIndex = 0;
        if (m && keyBodyFollows(lines, i, l.slice(m.index + m[0].length))) out.push({ rule, name, line: i + 1, col: m.index, masked: mask(m[0]), rotate });
        continue;
      }
      for (const m of l.matchAll(re))
        if (!isPlaceholder(m[0])) out.push({ rule, name, line: i + 1, col: m.index, masked: mask(m[0]), rotate });
    }
  });
  return out.sort((a, b) => a.line - b.line || a.col - b.col).map(({ col, ...x }) => x);
}
// ---- text Brynfort saves ----
// Hides keys and passwords in a command or a log line before it is stored, and leaves the rest readable. Unlike
// findSecrets it would rather hide too much: a value is hidden because of where it stands (after --password, in a
// header, in a web address), whatever it looks like. A value read from somewhere else ($TOKEN, $(cat f)) is no secret
// in itself and stays. Call it BEFORE cutting text short: half a key isn't recognised any more.
// Every pattern starts at something fixed or bounded, so time grows with the length of the text.
const HIDDEN = '•••', MAX_REDACT = 16 << 10; // callers keep a few hundred characters, or the last 4,000 of a log
const Q = `'[^'\\n]*'?|"(?:[^"\\\\\\n]|\\\\[^\\n])*"?`; // a quoted text, also one that was cut off
const VALUE = `(?:${Q})(?:[^\\s'"&;|,:)}\\]]+)?|[^\\s'"&;|]+(?:${Q}|[^\\s'"&;|]+)*`;
const KEY_WORD = '(?:token|secret|passw(?:or)?d|passphrase|passcode|pwd|credentials?|(?:api|access|auth|account|private|encryption|signing|session|master|service|anon|storage|license)[_-]?key|(?<!public|primary|foreign|sort|cache|partition)[_-]key|_auth)';
const SECRET_NAME = `(?<![A-Za-z0-9])[A-Za-z0-9_.-]{0,60}?${KEY_WORD}\\d{0,3}(?:[_-](?!file\\b|path\\b|dir\\b)[A-Za-z0-9]{1,20}){0,2}`;
const IS = `\\\\{0,3}["']?\\s{0,3}(?:\\]\\s{0,3})?(?::=|==|=>|[:=])\\s{0,3}(?:\\\\{1,3}(?=["']))?`; // =, :, "]=, :=
const hide = (v) => {
  const q = /^['"]/.test(v) ? v[0] : '', body = q ? v.slice(1, v.length > 1 && v.endsWith(q) ? -1 : undefined) : v;
  if (!body || (q && /^\s/.test(body)) || (q !== "'" && /^\$[A-Za-z_{(]/.test(body)) || /^\$\{\{/.test(body)) return v; // nothing, the end of a quote ("password:" src), or a value from elsewhere
  return `${q}${HIDDEN}${q}`;
};
const keep1 = (m, before, v) => before + hide(v);
const after = (before, flags = 'g', value = VALUE) => [new RegExp(`(${before})(${value})`, flags), keep1];
const tool = (names, flag) => after(`\\b(?:${names})\\b[^\\n|;&]{0,300}?\\s${flag}`);
const HIDE = [
  // Authorization: <scheme> <anything up to the end of the header>; the scheme stays, and so does $TOKEN
  [/(\b(?:proxy-)?authorization\\?["']?\s{0,3}[:=]\s{0,3}\\?["']?)([^"'\n|]+)/gi, (m, before, v) => {
    const [, scheme = '', rest] = /^((?:bearer|basic|token|digest|negotiate|bot|api-?key|aws4-hmac-sha256)\s{1,3})?([\s\S]*)$/i.exec(v);
    return !rest.trim() || /^\$[A-Za-z_{(]/.test(rest) ? m : `${before}${scheme}${HIDDEN}`;
  }],
  [/(\bbearer\s{1,3})([A-Za-z0-9._~+/=-]{8,})/gi, keep1],
  [/(\b(?:set-)?cookie["']?:\s{0,3}["']?)([^"'\n]+)/gi, keep1],
  after('\\bcurl\\b[^\\n|;&]{0,300}?\\s-b\\s{0,3}', 'g', `${Q}|[^\\s'"=]+=[^\\s'"]+`),
  // https://name:password@host (the password may hold an @), and a long token on its own before the @
  [/(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s\/:@'"]{0,200}:)([^\s\/'"]+)(?=@)/gi, keep1],
  [/(\bhttps?:\/\/)([A-Za-z0-9_-]{16,})(?=@)/gi, keep1],
  // …?token=, &sig=, and addresses that are secret themselves
  [/([?&](?:key|sig|signature|auth|code|session|sid|pass|x-amz-signature)=)([^\s&'"#]+)/gi, keep1],
  [/(\/bot\d{5,}:)([A-Za-z0-9_-]+)/g, keep1],
  [/(discord(?:app)?\.com\/api\/webhooks\/\d+\/)([A-Za-z0-9_-]+)/gi, keep1],
  [/(hooks\.slack\.com\/(?:services|workflows|triggers)\/)([A-Za-z0-9_\/-]+)/gi, keep1],
  // keys known by how they start, beyond the ones in RULES, and signed web tokens
  [/()(\b(?:sk_test_|rk_test_|whsec_|pypi-|sk-or-v1-|gsk_|xapp-|xai-|dckr_pat_|hv[sb]\.|GOCSPX-|ya29\.|shp(?:at|ss|ca|pa)_|SG\.|glrt-|dop_v1_|lin_api_|figd_|sbp_|r8_)[A-Za-z0-9_.-]{12,})/g, keep1],
  [/()(\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?)/g, keep1],
  // password: >- with the value on the next line; name: API_KEY / value: … (lists of settings)
  [new RegExp(`(${SECRET_NAME}["']?:\\s{0,3}[|>][+-]?[ \\t]{0,3}\\n[ \\t]{1,20})([^\\n]+)`, 'gi'), keep1],
  after(`\\b(?:name|key)\\\\?["']?\\s{0,3}[:=]\\s{0,3}\\\\?["']?${SECRET_NAME}\\\\?["']?\\s{0,3},?\\s{0,20}\\\\?["']?value\\\\?["']?\\s{0,3}[:=]\\s{0,3}(?:\\\\{1,3}(?=["']))?`, 'gi'),
  // API_TOKEN=…, password: …, "secret": "…", environ["API_KEY"] = "…"; "pass" only where it can't be a word ("pass: 12")
  after(SECRET_NAME + IS, 'gi'),
  after(`(?<![A-Za-z0-9])(?:[A-Za-z0-9]{1,20}[_.-]){0,4}pass(?:\\\\?["']\\]?\\s{0,3}[:=]\\s{0,3}(?:\\\\{1,3}(?=["']))?|\\s{0,2}=\\s{0,3}|:(?=\\S))`, 'gi'),
  // Java: -Djavax.net.ssl.keyStorePass=…, -Dsonar.login=…
  after('-D[A-Za-z0-9_.-]{1,60}[a-z]Pass='), after('-Dsonar\\.(?:login|token)='),
  // --password …, "--password", "…", set some_token …, PASSWORD '…'
  after(`(?:^|[\\s"'])--?(?:[a-z0-9]{1,20}-){0,3}(?:password|passwd|passphrase|pass|token|secret|api-?key|access-?key|secret-?key|private-?key|cookie)(?:\\s{1,3}(?!-)|["'],\\s{0,3})`, 'gi'),
  after(`\\bset\\s{1,3}${SECRET_NAME}\\s{1,3}(?![-=])`, 'gi'),
  after('\\b(?:password|identified\\s{1,3}by)\\s{1,3}', 'gi', "'[^'\\n]*'?"),
  // curl -u name:…  (docker run -u 1000:1000 is no password)
  [/((?:^|\s)(?:-[a-zA-Z]{0,6}u|--user|--proxy-user)[ =]{0,3}["'][^:'"\n]{1,200}:)([^'"\n]+)/g, keep1],
  [/((?:^|\s)(?:-[a-zA-Z]{0,6}u|--user|--proxy-user)[ =]{0,3}([^\s:'"]{1,200}):["']?)([^\s'"]+)/g, (m, before, who, v) => (/^\d+$/.test(who) && /^\d+$/.test(v) ? m : before + hide(v))],
  tool('mysql|mysqldump|mysqladmin|mariadb|mariadb-dump', '-p(?=\\S)'),
  tool('mongosh|mongo|mongodump|mongorestore|twine|influx|cqlsh|sshpass', '-p\\s{0,3}'),
  tool('redis-cli|valkey-cli', '-a\\s{0,3}'),
  after('\\b(?:requirepass|masterauth)\\s{1,3}', 'gi'),
  after(`\\b(?:redis|valkey)-cli\\b[^\\n|;&]{0,300}?\\sauth\\s{1,3}`, 'gi', '[^\\n|;&]+'), // a name may come first: both go
  after('\\b(?:docker|podman|helm|az|oc)\\b[^\\n|;&]{0,200}?\\slogin\\b[^\\n|;&]{0,300}?\\s-p\\s{0,3}'),
  after('\\bvault\\s{1,3}login\\s{1,3}(?!-|\\w+=)'),
  tool('security\\s{1,3}(?:add-(?:generic|internet)-password|unlock-keychain|set-keychain-password)', '-[wp]\\s{1,3}(?!-)'),
  [/(\btemporary password is generated for [^\s:]{1,120}:\s{1,3})[^\n]+/gi, (m, before) => before + HIDDEN], // whatever signs it has: MySQL writes root's first password into its log
  after('\\b_authToken\\s{1,3}'),
  // echo … | sudo -S, echo … | docker login --password-stdin, sudo -S <<< …
  [new RegExp(`(\\b(?:echo|printf)\\s{1,3}(?:-n\\s{1,3})?)(${Q}|[^\\s'"&;|]+)(?=\\s{0,3}\\|[^\\n]{0,200}?(?:\\bsudo\\s[^\\n|;&]{0,40}-S|--password-stdin))`, 'g'), keep1],
  after('\\bsudo\\b[^\\n|;&]{0,200}?<<<\\s{0,3}'),
];
function redact(text) {
  let s = String(text ?? '');
  if (s.length > MAX_REDACT) { let n = MAX_REDACT; while (n > 0 && !/\s/.test(s[n - 1])) n--; s = s.slice(0, n); } // no half key at the cut
  // a private key: everything from its first line to its last, or to the end when that is missing
  for (let at = 0; (at = s.indexOf('-----BEGIN ', at)) >= 0;) {
    const m = /^-----BEGIN [A-Z ]{0,40}PRIVATE KEY[A-Z ]{0,10}-----/.exec(s.slice(at, at + 90)); if (!m) { at += 11; continue; }
    const from = at + m[0].length, end = s.indexOf('-----END ', from);
    s = s.slice(0, from) + HIDDEN + (end < 0 ? '' : s.slice(end)); at = from;
  }
  // its first line was cut away: hide the lines of key text above its last line
  for (let at = 0; (at = s.indexOf('-----END ', at)) >= 0; at += 9) {
    if (!/^-----END [A-Z ]{0,40}PRIVATE KEY/.test(s.slice(at, at + 70))) continue;
    let from = at;
    while (from > 0) { const a = s.lastIndexOf('\n', from - 2) + 1; if (from - a > 102 || !(from === at ? /^[A-Za-z0-9+/=]{4,100}\r?\n$/ : /^[A-Za-z0-9+/=]{20,100}\r?\n$/).test(s.slice(a, from))) break; from = a; }
    if (from < at) { s = `${s.slice(0, from)}${HIDDEN}\n${s.slice(at)}`; at = from + HIDDEN.length + 1; }
  }
  for (const [rule, , re] of RULES) if (rule !== 'private-key') s = s.replace(re, HIDDEN);
  for (const [re, by] of HIDE) s = s.replace(re, by);
  return s.replace(/(\b(?:OLD)?PWD=)•••/g, '$1…'); // the folder you are in, not a password
}
const isEnvFile = (name) => /^\.env(\.[\w.-]+)?$/.test(name) && !/\.(example|sample|template|dist|defaults?)$/i.test(name);
// group or others have any access (a key file should be 600, ~/.ssh 700)
const othersCanRead = (mode) => (mode & 0o077) !== 0;

module.exports = { findSecrets, redact, HIDDEN, isPlaceholder, mask, isEnvFile, othersCanRead, RULES };
