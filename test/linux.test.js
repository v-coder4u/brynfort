// Linux parsers, tested against real-format output so they run on any OS (the CI Linux job also runs the live server).
const test = require('node:test');
const assert = require('node:assert/strict');
const linux = require('../lib/linux.js');
const { loadServer } = require('./helpers');

const MEMINFO = `MemTotal:       16303428 kB
MemFree:          912344 kB
MemAvailable:    4075856 kB
Buffers:          201112 kB
Cached:          3611240 kB
SwapCached:        51200 kB
Active:          9120012 kB
Inactive:        4801224 kB
AnonPages:       9688532 kB
Mapped:           901288 kB
Shmem:            612004 kB
KReclaimable:     410880 kB
Slab:             720332 kB
SReclaimable:     410880 kB
SUnreclaim:       309452 kB
KernelStack:       29184 kB
PageTables:       118220 kB
SwapTotal:       4194300 kB
SwapFree:        2097148 kB
Zswap:            204800 kB
Zswapped:         819200 kB
HugePages_Total:       0
Hugepagesize:       2048 kB
`;

test('reads memory from /proc/meminfo', () => {
  const m = linux.parseMeminfo(MEMINFO), KB = 1024;
  assert.equal(m.total, 16303428 * KB);
  assert.equal(m.used, (16303428 - 4075856) * KB);
  assert.equal(m.freePct, 25); // MemAvailable / MemTotal
  assert.equal(m.app, 9688532 * KB);
  assert.equal(m.wired, (309452 + 29184 + 118220) * KB);
  assert.equal(m.cached, (3611240 + 201112 + 410880 - 612004) * KB);
  assert.equal(m.swapUsed, (4194300 - 2097148) * KB);
  assert.equal(m.compressed, 204800 * KB);
  assert.equal(m.compressedStored, 819200 * KB);
});

test('copes with old kernels that have no MemAvailable', () => {
  const m = linux.parseMeminfo('MemTotal: 1000 kB\nMemFree: 200 kB\nCached: 100 kB\nBuffers: 50 kB\n');
  assert.equal(m.freePct, 35);
});

test('reads listening ports and their pids from ss', () => {
  const ss = `LISTEN 0      511          0.0.0.0:3000       0.0.0.0:*    users:(("node",pid=41210,fd=22))
LISTEN 0      100     [::ffff:127.0.0.1]:8080             *:*    users:(("java",pid=52001,fd=45))
LISTEN 0      4096       127.0.0.53%lo:53         0.0.0.0:*
LISTEN 0      511               [::]:3000          [::]:*    users:(("node",pid=41210,fd=23))
LISTEN 0      128          127.0.0.1:7777       0.0.0.0:*    users:(("node",pid=900,fd=18),("node",pid=901,fd=18))
`;
  assert.deepEqual(linux.parseSs(ss), { 41210: ['3000'], 52001: ['8080'], 900: ['7777'], 901: ['7777'] });
});

test('finds processes the OOM killer took', () => {
  const log = `Dec 09 23:41:02 box kernel: node invoked oom-killer: gfp_mask=0x140cca(GFP_HIGHUSER_MOVABLE|__GFP_COMP), order=0, oom_score_adj=0
Dec 09 23:41:02 box kernel: Out of memory: Killed process 41210 (node) total-vm:14720328kB, anon-rss:3120004kB, file-rss:0kB, shmem-rss:0kB, UID:1000 pgtables:9000kB oom_score_adj:0
Dec 09 23:41:05 box kernel: Memory cgroup out of memory: Killed process 52001 (java) total-vm:9000000kB, anon-rss:2000000kB, file-rss:0kB
Dec 09 23:41:06 box kernel: oom_reaper: reaped process 41210 (node), now anon-rss:0kB, file-rss:0kB, shmem-rss:0kB`;
  const kills = linux.parseOomKills(log);
  assert.deepEqual(kills.map((k) => [k.pid, k.name]), [[41210, 'node'], [52001, 'java'], [41210, 'node']]);
});

test('parses Linux ps output, where the user column is the numeric uid', () => {
  const { parsePs } = loadServer('linux-ps');
  const ps = `      1       0       1 12345   0.0    3-02:11:09     0 /sbin/init splash
  41210    4100   41210 812344  12.5       01:12:40  1000 node /home/me/app/node_modules/.bin/next dev -p 3000
  52001    4100   52001 1480000  3.1    1-00:00:01  1000 java -Xmx1024m -jar target/app.jar
   7777    4100    7777 210000   0.4          05:00  1001 /usr/bin/python3 -m http.server 9000`;
  const list = parsePs(ps, '1000');
  assert.equal(list.length, 4);
  const next = list.find((p) => p.pid === 41210);
  assert.equal(next.rss, 812344 * 1024);
  assert.equal(next.group, 'Next.js');
  assert.equal(next.mine, true);
  assert.equal(list.find((p) => p.pid === 7777).mine, false); // another user's process
  assert.equal(list.find((p) => p.pid === 1).mine, false);
});

test('the systemd unit restarts Brynfort and marks it supervised', () => {
  const unit = linux.systemdUnit('/usr/bin/node', '/home/me/.devmon/app/server.js', '/home/me/.devmon');
  assert.match(unit, /^ExecStart=\/usr\/bin\/node \/home\/me\/\.devmon\/app\/server\.js$/m);
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, /^KillMode=process$/m, 'a restart must not stop the dev servers Brynfort started');
  assert.match(unit, /^Environment=DEVMON_SUPERVISED=1$/m);
  assert.match(unit, /^WantedBy=default\.target$/m);
});

// a made-up machine: what runs, and what each systemctl call does to it. Nothing real is started or stopped.
function machine({ service = null, stray = null, other = false, installs = '2.0.0', stubborn = false, broken = false }) {
  const m = { service, stray, calls: [], killed: [] };
  m.h = {
    systemctl: (a) => { m.calls.push(a[0]); if (a[0] === 'stop') m.service = null; if (a[0] === 'start' && !m.stray && !other && !broken) m.service = installs; },
    running: async () => (other ? 'other' : m.stray || m.service),
    pids: () => (m.stray ? [4242] : []),
    kill: (pid) => { m.killed.push(pid); if (!stubborn) m.stray = null; },
    sleep: async () => {},
  };
  return m;
}
test('install runs the new version, whatever was running before', async () => {
  for (const [what, was] of [['nothing', {}], ['the old service', { service: '1.0.0' }], ['a copy started by hand', { stray: '1.0.0' }], ['both', { service: '1.0.0', stray: '1.0.0' }]]) {
    const m = machine(was);
    assert.deepEqual(await linux.startUnit(m.h, '2.0.0'), { ok: true }, what);
    assert.equal(m.service, '2.0.0', what);
    assert.deepEqual(m.killed, was.stray ? [4242] : [], what);
    assert.deepEqual(m.calls, ['daemon-reload', 'enable', 'stop', 'start'], 'the new unit is loaded before anything is stopped');
  }
});
test('install says so when the new version is not what runs, and never stops another program', async () => {
  const o = machine({ other: true });
  assert.deepEqual(await linux.startUnit(o.h, '2.0.0'), { ok: false, why: 'other' }); assert.deepEqual(o.killed, []);
  assert.deepEqual(await linux.startUnit(machine({ stray: '1.0.0', stubborn: true }).h, '2.0.0'), { ok: false, why: 'old' });
  assert.deepEqual(await linux.startUnit(machine({ installs: 'starting' }).h, '2.0.0'), { ok: false, why: 'silent' });
  assert.deepEqual(await linux.startUnit(machine({ broken: true }).h, '2.0.0'), { ok: false, why: 'silent' });
});

test('dev servers run in the person\'s own shell when it fits, else bash, else sh', () => {
  const has = (...l) => (x) => l.includes(x);
  assert.equal(linux.loginShell('/usr/bin/zsh', has('/usr/bin/zsh', '/bin/bash')), '/usr/bin/zsh');
  assert.equal(linux.loginShell('/bin/bash', has('/bin/bash')), '/bin/bash');
  for (const own of ['/usr/bin/fish', '/usr/sbin/nologin', '', null, '/bin/zsh']) assert.equal(linux.loginShell(own, has('/usr/bin/fish', '/usr/sbin/nologin', '/bin/bash')), '/bin/bash', String(own));
  assert.equal(linux.loginShell('/bin/zsh', has('/bin/sh')), '/bin/sh', 'a small container');
});

test('swap traffic from /proc/vmstat: pages in and out, in bytes; null without the counters', () => {
  const { parseSwapMoved } = require('../lib/linux.js');
  assert.equal(parseSwapMoved('nr_free_pages 9\npswpin 10\npswpout 5\n'), 15 * 4096);
  assert.equal(parseSwapMoved('pswpin 1\npswpout 1\n', 65536), 131072);
  assert.equal(parseSwapMoved('nr_free_pages 9\n'), null);
});
