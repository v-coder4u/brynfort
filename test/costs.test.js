const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/costs.js');

const MB = 2 ** 20;

test('keyOf groups a command by its program and subcommand', () => {
  const k = (c) => C.keyOf(c)?.key ?? null;
  assert.equal(k('npm run build'), 'npm run build');
  assert.equal(k('cd web && NODE_ENV=production npm run build -- --watch'), 'npm run build');
  assert.equal(k('./mvnw -q -DskipTests package'), 'mvnw package');
  assert.equal(k('./gradlew test --info'), 'gradlew test');
  assert.equal(k('pytest tests/test_api.py -x'), 'pytest');
  assert.equal(k('pytest tests/test_other.py'), 'pytest');
  assert.equal(k('DEVMON_FORCE=1 npx vitest run'), 'npx vitest run');
  assert.equal(k('npx next build 2>&1 | tail -20'), 'npx next build');
  assert.equal(k('cd foo'), null);
  assert.equal(C.keyOf('./gradlew build').word, 'gradlew');
});

test('cdOf finds the folder a command starts by moving to', () => {
  assert.equal(C.cdOf('cd web && npm test'), 'web');
  assert.equal(C.cdOf("cd '/a b/c' && npm test"), '/a b/c');
  assert.equal(C.cdOf('npm test'), null);
});

test('etimeSec reads ps elapsed times', () => {
  assert.equal(C.etimeSec('00:07'), 7);
  assert.equal(C.etimeSec('01:02:03'), 3723);
  assert.equal(C.etimeSec('2-00:00:10'), 172810);
  assert.equal(C.etimeSec('?'), null);
});

// one agent (pid 100) running `npm run build`, whose shell (200) starts node (201) and a worker (202)
const shell = (pid, etime, cmd = "/bin/zsh -c source ~/.claude/snap.sh && eval 'npm run build'") => ({ pid, ppid: 100, rss: 3 * MB, etime, command: cmd });

test('step follows the shell an agent started for the command and keeps its peak', () => {
  const t0 = 1_000_000_000_000, w = [{ agentPid: 100, t: t0, key: 'npm run build', word: 'npm', project: '/p', heavy: true }];
  const tree = (mb) => [
    { pid: 100, ppid: 1, rss: 400 * MB, etime: '10:00', command: 'claude' },
    { pid: 99, ppid: 100, rss: 50 * MB, etime: '09:00', command: 'node mcp-server.js' }, // an older child: not this command
    shell(200, '00:04'),
    { pid: 201, ppid: 200, rss: mb * MB, etime: '00:03', command: 'node next build' },
    { pid: 202, ppid: 201, rss: 100 * MB, etime: '00:02', command: 'node worker' },
  ];
  assert.deepEqual(C.step(w, tree(600), t0 + 5000), []);
  assert.equal(w[0].root, 200);
  assert.deepEqual(C.step(w, tree(1300).map((p) => (p.pid === 200 ? { ...p, etime: '00:09' } : p)), t0 + 10000), []);
  const done = C.step(w, tree(0).filter((p) => p.pid < 200), t0 + 15000); // it ended
  assert.equal(done.length, 1); assert.equal(done[0].mb, 1403); assert.equal(done[0].key, 'npm run build');
  assert.equal(w.length, 0);
});

test('step leaves alone shells that started before the command, and drops one too quick to see', () => {
  const t0 = 2_000_000_000_000, w = [{ agentPid: 100, t: t0, key: 'npm run build', word: 'npm', project: '/p' }];
  C.step(w, [shell(300, '01:00')], t0 + 5000); // started a minute before the hook: another command
  assert.equal(w[0].root, undefined);
  assert.deepEqual(C.step(w, [], t0 + 30000), []); // never seen: dropped quietly
  assert.equal(w.length, 0);
});

test('two commands a few seconds apart each get their own shell', () => {
  const t0 = 3_000_000_000_000;
  const w = [{ agentPid: 100, t: t0, key: 'npm run build', word: 'npm', project: '/p' }, { agentPid: 100, t: t0 + 4000, key: 'npm test', word: 'npm', project: '/p' }];
  C.step(w, [shell(400, '00:06'), shell(401, '00:02', "/bin/zsh -c eval 'npm test'")], t0 + 6000);
  assert.equal(w.find((x) => x.key === 'npm run build').root, 400);
  assert.equal(w.find((x) => x.key === 'npm test').root, 401);
});

test('record, estimate and judge: plan for the high one of the last three', () => {
  const s = C.empty(), t = Date.now();
  for (const mb of [900, 1400, 1100, 1000]) C.record(s, { key: 'npm run build', project: '/p', heavy: true, mb, secs: 40 }, t);
  const e = C.estimate(s, '/p', 'npm run build');
  assert.equal(e.mb, 1400); assert.equal(e.runs, 4); assert.equal(e.counted, 3);
  assert.equal(C.estimate(s, '/other', 'npm run build'), null); // per project
  // 8 GB Mac, 1.2 GB available: 1.4 GB would leave nothing → doesn't fit
  assert.equal(C.judge(e, { availMb: 1200, totalMb: 8192, criticalFreePct: 12 }).fits, false);
  assert.equal(C.judge(e, { availMb: 3000, totalMb: 8192, criticalFreePct: 12 }).fits, true);
  // a small heavy-named command fits even when memory is tight
  C.record(s, { key: 'npm test', project: '/p', heavy: true, mb: 120, secs: 5 }, t);
  assert.equal(C.judge(C.estimate(s, '/p', 'npm test'), { availMb: 700, totalMb: 8192, criticalFreePct: 12 }).fits, true);
  assert.match(C.say(e), /^`npm run build` needed up to 1.4 GB the last 3 times/);
});

test('record skips small everyday commands and keeps the store bounded and clean', () => {
  const s = C.empty();
  assert.equal(C.record(s, { key: 'git status', project: '/p', mb: 20, secs: 1 }, 1), false);
  assert.equal(C.record(s, { key: 'node script', project: '/p', mb: 300, secs: 9 }, 1), true);
  for (let i = 0; i < 12; i++) C.record(s, { key: 'node script', project: '/p', mb: 300 + i, secs: 9 }, 2 + i);
  assert.equal(s.cmds['/p|node script'].runs.length, 8);
  const back = C.clean(JSON.parse(JSON.stringify({ ...s, cmds: { ...s.cmds, bad: { key: 5 }, worse: null } })));
  assert.deepEqual(Object.keys(back.cmds), ['/p|node script']);
  assert.deepEqual(C.clean('nonsense'), C.empty());
});

// ---- the server: watch → learn → decide ----
const { loadServer, fakeSnapshot, tempDir } = require('./helpers');
const fs = require('node:fs');
const path = require('node:path');

test('the guard learns what a command needed and decides by it', () => {
  const m = loadServer('costs');
  const proj = tempDir('proj'); fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  const body = (command) => ({ tool_name: 'Bash', tool_input: { command }, cwd: proj });
  const GB8 = 8 * 2 ** 30;
  // 1. memory fine: `npm run build` runs, and Brynfort starts watching it
  m.setSnapshot(fakeSnapshot({ freePct: 60, total: GB8 }));
  assert.equal(m.preToolDecision(body('npm run build'), 4242, 'claude'), null);
  assert.equal(m.WATCHES.length, 1);
  const t0 = m.WATCHES[0].t;
  // 2. the sampler sees Claude's shell for it, peaking at 1.5 GB, then it ends
  const ps = (mb, etime) => [{ pid: 4242, ppid: 1, rss: 300 * MB, etime: '10:00', command: 'claude' },
    { pid: 5000, ppid: 4242, rss: 2 * MB, etime, command: "/bin/zsh -c eval 'npm run build'" }, { pid: 5001, ppid: 5000, rss: mb * MB, etime, command: 'node build' }];
  m.safeCosts(ps(800, '00:04'), t0 + 5000);
  m.safeCosts(ps(1500, '00:09'), t0 + 10000);
  const top = m.safeCosts([], t0 + 15000);
  assert.equal(top.length, 1); assert.equal(top[0].key, 'npm run build'); assert.equal(top[0].mb, 1502);
  assert.ok(fs.existsSync(path.join(process.env.DEVMON_HOME, 'data', 'command-costs.json')));
  // 3. now memory looks fine (30% of 8 GB = 2.4 GB) but 1.5 GB would leave ~11%: Claude asks first, with the real number
  m.setSnapshot(fakeSnapshot({ freePct: 30, total: GB8 }));
  const asked = m.preToolDecision(body('npm run build'), 4242, 'claude');
  assert.equal(asked.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(asked.hookSpecificOutput.permissionDecisionReason, /`npm run build` needed up to 1\.5 GB the one time Brynfort saw it run/);
  // Codex can't ask: held back
  assert.equal(m.preToolDecision(body('npm run build'), 4242, 'codex').hookSpecificOutput.permissionDecision, 'deny');
  // 4. in another project the name is all Brynfort knows: the old rule (memory fine → no block)
  m.setSnapshot(fakeSnapshot({ freePct: 30, total: GB8 }));
  const other = m.preToolDecision({ ...body('npm run build'), cwd: tempDir('other') }, 0, 'codex');
  assert.ok(other == null || other.hookSpecificOutput.permissionDecision !== 'deny');
  m.resetCosts();
});

test('a command Brynfort measured as small runs even when memory is tight', () => {
  const m = loadServer('costs-small');
  const proj = tempDir('proj2'); fs.writeFileSync(path.join(proj, 'package.json'), '{}');
  m.loadCosts(); // the store as the server keeps it
  C.record(m.loadCosts(), { key: 'npm test', project: proj, heavy: true, mb: 120, secs: 6 }, Date.now());
  // 14% of 8 GB (~1.1 GB): by its name alone "a JS test run" needs 1.2 GB, so it would be held back
  m.setSnapshot(fakeSnapshot({ freePct: 14, total: 8 * 2 ** 30 }));
  assert.equal(m.preToolDecision({ tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: proj }, 0, 'claude'), null);
  // without the measurement (another project), the name rule still holds it back at the same 14%
  assert.equal(m.preToolDecision({ tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: tempDir('p3') }, 0, 'claude').hookSpecificOutput.permissionDecision, 'deny');
  m.resetCosts();
});

test('listening ports: owned by a server, macOS\'s own, and Brynfort itself', () => {
  const m = loadServer('ports');
  const list = [
    { pid: 10, ppid: 1, rss: 30 * MB, etime: '1-00:00:00', command: '/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter', name: 'ControlCenter', group: 'macOS + other apps', mine: true },
    { pid: 20, ppid: 1, rss: 300 * MB, etime: '10:00', command: 'node next dev', name: 'node', group: 'Node (other)', mine: true },
    { pid: process.pid, ppid: 1, rss: 60 * MB, etime: '05:00', command: 'node server.js', name: 'node', group: 'Node (other)', mine: true },
  ];
  const pm = { 10: ['5000', '7000', '5000'], 20: ['3000'], [process.pid]: ['7777'] };
  const web = { id: 'web', name: 'web (Next.js)', pids: [20], rss: 900 * MB, project: '/code/web' };
  const out = m.listening(list, pm, [web], []);
  assert.deepEqual(out.map((p) => p.port), [3000, 5000, 7000, 7777]);
  const by = Object.fromEntries(out.map((p) => [p.port, p]));
  assert.equal(by[3000].server.id, 'web'); assert.equal(by[3000].rss, 900 * MB); assert.equal(by[3000].dir, '/code/web');
  assert.equal(by[5000].sys, true); assert.equal(by[3000].sys, false);
  assert.equal(by[7777].self, true);
});
