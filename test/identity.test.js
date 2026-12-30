// Who is who: a process number that was given to another program never joins the two, and names stay the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../lib/identity.js');

const T0 = 1_800_000_000_000;
const P = (pid, started, command = 'node a.js', extra = {}) => ({ pid, command, born: [started - 1000, started], rss: 100 * 2 ** 20, cpu: 1, mine: true, group: '', ...extra });
const list = (at, ...ps) => Object.assign(ps, { at });

test('a process keeps its key; a reused number gets another one', () => {
  let mono = 0; const f = I.follow(new Map(), () => mono);
  f.see(list(T0, P(7, T0 - 60000)), T0); const k = f.key(7);
  mono += 5000; f.see(list(T0 + 5000, P(7, T0 - 60000 + 300)), T0 + 5000);
  assert.equal(f.key(7), k, 'ps gives whole seconds: a small difference is the same process');
  assert.equal(f.first.get(7).at, T0);
  mono += 5000; f.see(list(T0 + 10000, P(7, T0 + 8000)), T0 + 10000);
  assert.notEqual(f.key(7), k, 'same number, same command, started later: another program');
  assert.equal(f.first.get(7).at, T0 + 10000);
  mono += 5000; f.see(list(T0 + 15000), T0 + 15000);
  assert.equal(f.key(7), null); assert.equal(f.first.size, 0);
});

test('Linux: the exact start decides, whatever the clock says', () => {
  assert.ok(I.sameProc(P(7, T0, 'a', { tick: '55' }), P(7, T0 + 9e6, 'a', { tick: '55' })));
  assert.ok(!I.sameProc(P(7, T0, 'a', { tick: '55' }), P(7, T0, 'a', { tick: '56' })));
  assert.ok(!I.sameProc({ pid: 7 }, { pid: 7 }), 'no start known: not called the same');
});

test('the clock is set back an hour: nothing looks new, but a reused number still does', () => {
  let mono = 0; const f = I.follow(new Map(), () => mono), H = 3600e3;
  f.see(list(T0, P(7, T0 - 60000, 'node a.js'), P(8, T0 - 60000, 'node b.js')), T0);
  const [a, b] = [f.key(7), f.key(8)];
  mono += 5000; const now = T0 + 5000 - H; // ps counts back from the new clock
  f.see(list(now, P(7, T0 - 60000 - H, 'node a.js'), P(8, now - 1000, 'node b.js')), now);
  assert.equal(f.key(7), a); assert.notEqual(f.key(8), b);
  assert.equal(f.startedBy(P(7, T0 - 60000 - H), now - 2 * H), false, 'times from before it started prove nothing');
});

test('apps: the app itself, its helpers, and what is not an app', () => {
  const name = (c, linux) => { const a = I.appOf(c, linux); return a && `${a.name}${a.main ? '' : ' (helper)'}`; };
  assert.equal(name('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --restore-last-session'), 'Google Chrome');
  assert.equal(name('/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Versions/1/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer'), 'Google Chrome (helper)');
  assert.equal(name('/System/Applications/Notes.app/Contents/MacOS/Notes'), 'Notes');
  assert.equal(name('/Users/me/Applications/My Tools/Foo.app/Contents/MacOS/foo'), 'Foo');
  for (const c of ['/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder', '/Users/me/Library/Google/Updater/Updater.app/Contents/MacOS/Updater', '/bin/ls /Applications/Foo.app/Contents/MacOS/x', 'node /Applications/Foo.app/Contents/MacOS/x',
    '/Users/me/bin/run --key=abc /Users/me/Foo.app/Contents/MacOS/x', '/Users/me/run --key abc Foo.app/Contents/MacOS/x', '/usr/libexec/logd', '', null]) assert.equal(name(c), null, c);
  assert.equal(name('/usr/lib/postgresql/16/bin/postgres -D /data', true), 'Postgres'); assert.equal(name('postgres: writer process', true), 'Postgres (helper)');
  assert.equal(name('/opt/google/chrome/chrome', true), 'Google Chrome'); assert.equal(name('/opt/google/chrome/chrome --type=renderer', true), 'Google Chrome (helper)');
  assert.ok(I.plain('a\u202Eb\n\u0007c'.repeat(50)).length <= 60); assert.doesNotMatch(I.plain('a\u202Eb\nc'), /[\u202E\n]/);
});

test('servers and agents: stable ids without the folder in them, and a tab is part of its app', () => {
  const a = I.serverOf({ detected: true, label: 'web', project: '/Users/me/secret-client/web' }), b = I.serverOf({ detected: true, label: 'web', project: '/Users/me/other/web' });
  assert.equal(a.name, 'web'); assert.notEqual(a.id, b.id); assert.doesNotMatch(a.id, /secret|Users/);
  assert.equal(I.agentOf('Claude Code', '/Users/me/shop').name, 'Claude Code in shop'); assert.equal(I.agentOf('Codex', null).id, 'agent:codex');
  const chrome = '/Applications/Google Chrome.app/Contents/', l = [P(1, T0, chrome + 'MacOS/Google Chrome'), P(2, T0, chrome + 'Frameworks/H.app/Contents/MacOS/H'), P(3, T0, 'node server.js'), P(4, T0, '/Applications/Lone.app/Contents/PlugIns/x')];
  const { all, owner } = I.entities(l, { servers: [{ id: 'web', name: 'web', pids: [3], rss: 5e8, cpu: 2 }], keyOfPid: (pid) => `k${pid}` });
  assert.deepEqual([...all.keys()], ['svc:web', 'app:Google Chrome'], 'a helper alone is not an app that runs');
  assert.equal(Math.round(all.get('app:Google Chrome').mb), 200); assert.deepEqual(all.get('app:Google Chrome').keys, ['k1']); assert.equal(owner.get(2).id, 'app:Google Chrome');
});
