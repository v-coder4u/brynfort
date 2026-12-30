// What a redis-cli line, or a database command line, would do: judged as text, never run. Used by work.js.
//   redis(words, input) → null | { group, reason, tip } · asksAll(words): lists every key · target(words, env) → which database
'use strict';
const path = require('path');
const base = (p) => path.posix.basename(String(p || ''));
const REDIS = /^((redis|valkey|keydb)-cli|iredis|rdcli)$/;
const TIP = 'Check which Redis it is connected to, and save its data first';
const lose = (reason, tip = TIP) => ({ group: 'lose-work', reason, tip }), access = (reason) => ({ group: 'db-access', reason, tip: 'Check which database it is connected to' });
const VALUE = /^(-[hpsarindDtu]|-X|--(user|pass|tls-ciphers|tls-ciphersuites|cacert|cacertdir|cert|key|sni|pattern|quoted-pattern|count|memkeys-samples|functions-rdb|rdb))$/;
// its own options first, then the command: "GET flushall" is a key's name, not a command
function split(w) {
  const o = { cmd: [], host: '', port: '', scan: false, pattern: '', evalFile: '' }; let i = 1;
  for (; i < w.length; i++) {
    const x = w[i], v = w[i + 1];
    if (/^(<|\d*>)/.test(x)) { if (/^(<|\d*>>?)$/.test(x)) i++; continue; }
    if (!x.startsWith('-')) break;
    if (x === '-h') o.host = v || ''; else if (x === '-p') o.port = v || ''; else if (x === '-u' || x === '--uri') o.url = v || ''; else if (x === '-s') o.socket = true; else if (x === '--scan') o.scan = true; else if (/^--(quoted-)?pattern$/.test(x)) o.pattern = v || '';
    else if (x === '--eval') { o.evalFile = v || ''; i++; break; } else if (x === '--cluster') { if (v === 'call') { o.host = String(w[i + 2] || '').replace(/:\d+$/, ''); i += 2; } else return o; i++; break; }
    if (VALUE.test(x) || x === '--uri') i++;
  }
  o.cmd = o.evalFile ? [] : w.slice(i).filter((x, k, all) => !/^(<|\d*>)/.test(x) && !/^(<|\d*>>?)$/.test(all[k - 1] || ''));
  return o;
}
const FLUSH_CALL = /\bp?call\s*\(\s*['"]\s*flush(all|db)\b/i;
function one(c) {
  const [a = '', b = '', ...rest] = c, A = a.toUpperCase(), B = b.toUpperCase(), more = rest.map((x) => x.toLowerCase());
  if (A === 'FLUSHALL') return lose('empties every database in a Redis, for every app that uses it');
  if (A === 'FLUSHDB') return lose('empties a Redis database');
  if (A === 'SHUTDOWN' && c.slice(1).some((x) => /^nosave$/i.test(x))) return lose('stops Redis without saving, so its newest data is lost');
  if ((A === 'REPLICAOF' || A === 'SLAVEOF') && b && !(B === 'NO' && /^one$/i.test(rest[0] || ''))) return lose('turns a Redis into a copy of another one, which discards its own data');
  if (/^EVAL(_RO)?$/.test(A) && FLUSH_CALL.test(b)) return lose('runs a script that empties a Redis database');
  if (A === 'CONFIG' && B === 'SET') for (let i = 0; i < more.length; i += 2) {
    const k = more[i], v = more[i + 1] ?? '';
    if ((k === 'protected-mode' && v === 'no') || (k === 'requirepass' && !v) || k === 'bind') return access('opens a Redis to other people or computers');
    if (k === 'dir' || k === 'dbfilename') return access('changes where a Redis writes its files');
  }
  if (A === 'MODULE' && /^LOAD(EX)?$/.test(B)) return access('loads program code into a Redis');
  if (A === 'ACL' && B === 'SETUSER' && more.some((x) => /^(nopass|\+@all|allcommands)$/.test(x))) return access('gives a Redis user every right, or no password');
  return null;
}
// simple words of one line of redis-cli input
const wordsOf = (l) => [...l.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
// raw protocol too (--pipe): "*1\r\n$8\r\nFLUSHALL" has the word on a line of its own
function lines(text) { let n = 0; for (const l of String(text || '').split(/\\r\\n|\r?\n/)) { n++; const r = one(wordsOf(l)); if (r) return { ...r, n }; } return null; }
function redis(w, input) { const o = split(w); return one(o.cmd) || (o.cmd.length && !/^-$/.test(o.cmd[0]) ? null : lines(input)); }
const every = (p) => !p || /^\*+$/.test(p);
const asksAll = (w) => { if (!REDIS.test(base(w[0]))) return false; const o = split(w); return (o.scan && every(o.pattern)) || (/^keys$/i.test(o.cmd[0] || '') && every(o.cmd[1])); };
const deletesFed = (w) => REDIS.test(base(w[0])) && /^(del|unlink)$/i.test(split(w).cmd[0] || '');

const LOCAL = /^(localhost|127(\.\d+){3}|::1|\[::1\]|0\.0\.0\.0)$/i;
// → { kind, where: 'here' | 'elsewhere' | 'unknown', host, port, name }. "here" is the port on this computer, which can still be a tunnel
function target(w, env, away) {
  const prog = base(w[0]), kind = REDIS.test(prog) ? 'redis' : /^(psql|pgcli|dropdb|pg_restore)$/.test(prog) ? 'postgres' : null; if (!kind) return null;
  let host = '', port = '', name = '', url = '';
  if (kind === 'redis') { const o = split(w); ({ host, port } = o); url = o.url || ''; }
  else {
    w.forEach((x, i) => { const v = w[i + 1] || '', m = x.match(/^--(host|port|dbname)=(.*)$/) || x.match(/^-([hpd])(.+)$/), k = m ? m[1][0] : /^(-[hpd]|--(host|port|dbname))$/.test(x) ? x.replace(/^-+/, '')[0] : ''; if (!k || !i) return; const y = m ? m[2] : v; if (k === 'h') host = y; else if (k === 'p') port = y; else name = y; });
    // psql NAME: the first word that isn't an option or an option's value
    if (/^(psql|pgcli)$/.test(prog) && !name) name = w.slice(1).find((x, i, all) => !/^[-<>]/.test(x) && !/^(-[cfhpUdvPoFRTL]|--(command|file|host|port|username|set|variable|output)|<|>)$/.test(all[i - 1] || '')) || '';
    if (prog === 'dropdb' && !name) name = w.slice(1).filter((x, i, all) => !x.startsWith('-') && !/^(-[hpU]|--(host|port|username))$/.test(all[i - 1] || '')).at(-1) || '';
    url = [name].find((x) => /^postgres(ql)?:\/\//.test(x)) || '';
    if (env.some((x) => /^PG(HOST|HOSTADDR|PORT|SERVICE)=/.test(x)) || /=/.test(url ? '' : name)) return { kind, where: 'unknown' };
  }
  const u = url.match(/^\w+:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/?]*)(?::(\d+))?(?:\/([^?]*))?/); if (u) [, host, port = '', name = ''] = u; else if (url) return { kind, where: 'unknown' };
  if (away || /[$`]/.test(`${host}${port}${name}`)) return { kind, where: 'unknown' };
  return { kind, where: !host || host.startsWith('/') || LOCAL.test(host) ? 'here' : 'elsewhere', host: host.replace(/[^\w.:-]/g, '').slice(0, 80), port: +port || (kind === 'redis' ? 6379 : 5432), name: name.replace(/[^\w.-]/g, '').slice(0, 63) };
}
// a database named for tests, on this computer: made to be emptied
const forTests = (t) => !!t && t.kind === 'postgres' && t.where === 'here' && /(^|[_-])tests?($|[_-])/i.test(t.name || '');
module.exports = { REDIS, FLUSH_CALL, split, redis, lines, asksAll, deletesFed, target, forTests, access };
