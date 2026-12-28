const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../lib/network.js');

// real macOS output (addresses changed)
const NETSTAT = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                       3021935     0 5378231733  3021935     0 5378231733     0
lo0        16384 127           127.0.0.1        3021935     - 5378231733  3021935     - 5378231733     -
gif0*      1280  <Link#2>                             0     0          0        0     0          0     0
en0        1500  <Link#11>   aa:bb:cc:dd:ee:ff  9000000     0 8000000000  4000000     0  600000000     0
en0        1500  192.168.1     192.168.1.20     9000000     - 8000000000  4000000     -  600000000     -
utun0      1500  <Link#15>                         1200     0     500000     1300     0     400000     0
bridge0    1500  <Link#12>   36:65:ea:b2:87:00        0     0          0        0     0          0     0`;

test('netstat: Wi-Fi/Ethernet bytes, this Mac (lo0) apart, a VPN not counted twice', () => {
  assert.deepEqual(N.parseNetstat(NETSTAT), { down: 8000000000, up: 600000000, local: 5378231733, by: N.parseNetstat(NETSTAT).by });
  assert.deepEqual(N.parseNetstat(NETSTAT).by.en0, [8000000000, 600000000, 0]);
  const later = N.parseNetstat(NETSTAT.replace('8000000000  4000000     0  600000000', '8010000000  4000000     0  601000000'));
  const seen = new Map(); assert.equal(N.moved(seen, N.parseNetstat(NETSTAT).by).down, 0, 'the first reading is only a starting point');
  assert.deepEqual(N.moved(seen, later.by), { down: 10000000, up: 1000000, local: 0 });
});

test('/proc/net/dev on Linux', () => {
  const t = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1000 10 0 0 0 0 0 0 1000 10 0 0 0 0 0 0
  eth0: 5000 50 0 0 0 0 0 0 7000 60 0 0 0 0 0 0
docker0: 99 1 0 0 0 0 0 0 99 1 0 0 0 0 0 0`;
  assert.deepEqual(N.parseProcNetDev(t), { down: 5000, up: 7000, local: 1000, by: { lo: [0, 0, 1000], eth0: [5000, 7000, 0] } });
});

test('nettop lines: names with spaces and dots keep their pid', () => {
  const t = ',bytes_in,bytes_out,\nGoogle Chrome H.897,68737466,2518569,\n2.1.346.6260,130034,103373,\nsyslogd.374,0,2948,';
  assert.deepEqual(N.parseNettop(t), [{ pid: 897, name: 'Google Chrome H', in: 68737466, out: 2518569 }, { pid: 6260, name: '2.1.346', in: 130034, out: 103373 }, { pid: 374, name: 'syslogd', in: 0, out: 2948 }]);
});

test('connections from lsof (IPv4 and IPv6) and ss', () => {
  const l = `COMMAND     PID            USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME
Google      897 dev   32u  IPv6 0x56      0t0  TCP [2401:4900::1]:60238->[2606:4700:90c2::1]:443 (ESTABLISHED)
Google      897 dev   39u  IPv4 0xad      0t0  TCP 127.0.0.1:53072->127.0.0.1:3000 (ESTABLISHED)
node      41877 dev   21u  IPv4 0xae      0t0  TCP 127.0.0.1:3000->127.0.0.1:53072 (ESTABLISHED)`;
  const c = N.parseLsofTcp(l);
  assert.equal(c.length, 3);
  assert.deepEqual(c[0], { pid: 897, local: ['2401:4900::1', 60238], remote: ['2606:4700:90c2::1', 443] });
  assert.deepEqual(N.visitors(c, [3000, 4321]), { 3000: 1, 4321: 0 }, 'the browser tab on :3000 counts once; the server side is not a visitor');
  const s = N.parseSsTcp('0 0 10.0.0.2:5432 10.0.0.3:51234 users:(("postgres",pid=12,fd=4))');
  assert.deepEqual(s, [{ pid: 12, local: ['10.0.0.2', 5432], remote: ['10.0.0.3', 51234] }]);
  assert.equal(N.scopeOf('127.0.0.1'), 'local'); assert.equal(N.scopeOf('::1'), 'local'); assert.equal(N.scopeOf('192.168.1.4'), 'lan');
  assert.equal(N.scopeOf('172.20.0.1'), 'lan'); assert.equal(N.scopeOf('172.40.0.1'), 'internet'); assert.equal(N.scopeOf('2606:4700::1'), 'internet');
});

test('apps: Brynfort\'s names, speeds from the last watch, today\'s total, and who they talk to', () => {
  const procs = new Map([[897, { name: 'Chrome Helper', group: 'Chrome' }], [898, { name: 'Google Chrome', group: 'Chrome' }]]);
  const out = N.apps({ used: [{ name: 'Chrome', down: 20000, up: 1000 }, { name: 'curl', down: 50, up: 0 }], secs: 10, measured: true, today: [{ name: 'Chrome', down: 9e6, up: 1e6 }],
    conns: [{ pid: 897, local: ['a', 1], remote: ['2606:4700::1', 443] }, { pid: 898, local: ['a', 2], remote: ['2606:4700::1', 443] }, { pid: 898, local: ['a', 3], remote: ['127.0.0.1', 3000] }], procs });
  assert.deepEqual(out.map((a) => a.name), ['Chrome', 'curl']);
  const c = out[0]; assert.deepEqual([c.down, c.up, c.totalIn, c.totalOut, c.measured], [2000, 100, 9e6, 1e6, true]);
  assert.deepEqual([c.conns, c.internet, c.local], [3, 1, 1]); assert.equal(out[1].conns, 0);
});

test('an app name loses the path ps glued on', () => {
  const out = N.apps({ conns: [{ pid: 5, local: ['127.0.0.1', 1], remote: ['127.0.0.1', 7777] }], procs: new Map([[5, { name: 'DevMonBar /Users/dev/devmon…', group: 'macOS + other apps' }]]), now: 1 });
  assert.equal(out[0].name, 'DevMonBar'); assert.equal(out[0].local, 1);
});

test('an interface that drops out, dips or is new never counts its lifetime as traffic', () => {
  const seen = new Map(), step = (by) => N.moved(seen, by).down;
  assert.equal(step({ en0: [300e9, 30e9, 0], en5: [100, 5, 0] }), 0);
  assert.equal(step({ en5: [200, 5, 0] }), 100);                       // en0 missing from one reading
  assert.equal(step({ en0: [300e9 + 50, 30e9, 0], en5: [200, 5, 0] }), 50); // back: only what is new
  assert.equal(step({ en0: [0, 0, 0] }), 0);                            // reads as nothing for a moment
  assert.equal(step({ en0: [300e9 + 70, 30e9, 0] }), 20);
  assert.equal(step({ en0: [1000, 0, 0] }), 0);                         // really reset
  assert.equal(step({ en0: [1500, 0, 0] }), 500);                       // and counts on from there
  assert.equal(step({ en9: [80e9, 1, 0] }), 0);                         // plugged in later
});
