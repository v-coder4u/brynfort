// lib/guide/python.js: the tips for Python & ML and for AI models on this computer. And the server's part: what it asks, and when
'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), http = require('node:http');
const { python, localai } = require('../lib/guide/python.js'), { loadServer } = require('./helpers.js');
const GB = 2 ** 30, MB = 2 ** 20, SIZES = [8, 16, 32, 64], base = (gb, more = {}) => ({ total: gb * GB, cpus: 8, linux: false, gb, ...more }), at = (tips, re) => { const t = tips.filter((x) => re.test(x.text)); assert.equal(t.length, 1, String(re)); return t[0]; };
const HOSTS = ['jupyter-server.readthedocs.io', 'pytest-xdist.readthedocs.io', 'huggingface.co', 'docs.pytorch.org', 'github.com', 'docs.ollama.com', 'ollama.com'];
const FULL = { kernels: 3, cull: 3600, tests: 8, jupyter: { running: true, open: [8888] }, debug: { running: true, open: [] }, running: [1], loaded: [{ size: 6 * GB, gpu: 5 * GB, context: 40960 }], open: [11434] };
const NONE = { kernels: 0, cull: 0, tests: 0, jupyter: null, debug: null, running: [], loaded: null, open: null }, ODD = { kernels: 'x', cull: NaN, tests: -1, jupyter: { running: true }, debug: {}, running: null, loaded: [null, {}, { size: 'big' }], open: 'all', cpus: 0 };

test('every tip keeps the contract, on every size', () => {
  for (const part of [python, localai]) for (const gb of SIZES) for (const linux of [false, true]) for (const more of [{}, FULL, NONE, ODD]) {
    const tips = part(Object.freeze(base(gb, { ...more, linux }))); assert.deepEqual([...new Set(tips.map((t) => t.angle))].sort(), ['data', 'memory', 'safety', 'speed']); assert.equal(new Set(tips.map((t) => t.text)).size, tips.length);
    for (const t of tips) {
      assert.ok(t.text.length <= 70, t.text); assert.ok(t.sub.length > 20 && t.sub.length <= 220, `${t.sub.length}: ${t.sub}`); assert.ok(HOSTS.includes(new URL(t.from).hostname), t.from); if ('ok' in t) assert.ok(t.now, 'ok needs a reading');
      assert.doesNotMatch(JSON.stringify(t), /NaN|undefined|null|Infinity|\[object|\u2014/); if (more === NONE || !Object.keys(more).length) assert.ok(!('now' in t) && !('ok' in t), t.text); if (linux) assert.doesNotMatch(t.copy?.text || '', /launchctl/);
    }
  }
});
test('numbers grow with the computer and never pass its processors', () => {
  const n = (part, re) => SIZES.map((gb) => +at(part(base(gb)), re).copy.text.match(/(\d+)"?$/)[1]);
  assert.deepEqual(n(python, /^Run tests/), [2, 4, 8, 8]); assert.deepEqual(n(python, /data loader/), [1, 2, 4, 8]); assert.deepEqual(n(localai, /models? loaded/), [1, 1, 2, 3]); assert.deepEqual(n(localai, /context/), [4096, 8192, 16384, 32768]);
  assert.match(at(python(base(64, { cpus: 1 })), /^Run tests/).copy.text, /-n 1$/);
});
test('the model size is about 40% of the memory, and its example fits in it', () => {
  for (const gb of SIZES) { const t = at(localai(base(gb)), /^Choose model/), file = +t.text.match(/(\d+) GB/)[1], eg = +t.sub.match(/: ([\d.]+) GB/)[1]; assert.ok(file <= gb * 0.4 && file >= gb * 0.35, String(gb)); assert.ok(eg < file); }
  const ok = (gb, size) => at(localai(base(gb, { loaded: [{ size: size * GB, gpu: size * GB }] })), /^Choose model/).ok; assert.equal(ok(16, 6), true); assert.equal(ok(16, 8), undefined); assert.equal(ok(16, 11), false);
});
test('what is set now, only from what was read', () => {
  const p = python(base(16, FULL)), l = localai(base(16, FULL)); assert.equal(at(p, /^Let Jupyter/).ok, true); assert.equal(at(p, /^Run tests/).ok, false); assert.equal(at(p, /^Keep Jupyter/).ok, false); assert.equal(at(p, /^Keep the debugger/).ok, true); assert.equal(at(l, /^Keep the whole/).ok, false); assert.equal(at(l, /^Keep model servers/).ok, false); assert.equal(at(l, /context/).ok, undefined);
});

// ---------- the server ----------
const S = loadServer('guide-python'), P = (pid, command, rss = 100 * MB, extra = {}) => ({ pid, ppid: 1, command, rss, cpu: 0, etime: '01:00:00', mine: true, group: '', born: [1000, 2000], ...extra });
const KERNEL = P(910001, 'python3 -m ipykernel_launcher -f /x/k.json', 700 * MB), SERVE = P(910002, '/usr/local/bin/ollama serve');
test('nothing is asked when no such program runs, and only Ollama\'s own port on this computer when it does', async () => {
  const was = { ...S._pyHooks }, ports = S._dbHooks.ports, asked = []; S._pyHooks.linux = false; S._pyHooks.foot = async (l) => { asked.push(['foot', l]); return new Map([[KERNEL.pid, 2 * GB]]); }; S._pyHooks.ollama = async (p) => { asked.push(['ollama', p]); return '{"models":[]}'; }; S._dbHooks.ports = async () => { asked.push(['ports']); return {}; };
  try {
    const other = [P(5, 'node x.js')]; await S.realPy(other); await S.localaiCard(other, true); await S.pythonCard(other, [], true); assert.deepEqual(asked, []);
    assert.equal((await S.realPy([KERNEL]))[0].rss, 2 * GB); assert.equal(KERNEL.rss, 700 * MB, 'the shared list stays as it is'); assert.deepEqual(asked, [['foot', [KERNEL.pid]]]);
    S._held({ 11500: [{ pid: SERVE.pid, host: '127.0.0.1' }], 11434: [{ pid: 777, host: '127.0.0.1' }] }); assert.match((await S.localaiCard([SERVE], true)).say, /no model loaded/); assert.deepEqual(asked.filter((x) => x[0] === 'ollama'), [['ollama', 11500]]);
    S._held({ 11434: [{ pid: SERVE.pid, host: '192.168.1.5' }] }); assert.equal((await S.localaiCard([SERVE], true)).tiles[2][1], 'unknown'); assert.equal(asked.filter((x) => x[0] === 'ollama').length, 1);
    S.saveSettings({ stacks: { localai: 'hide' } }); S._held({ 11434: [{ pid: SERVE.pid, host: '*' }] }); await S.localaiCard([SERVE], true); assert.equal(asked.filter((x) => x[0] === 'ollama').length, 1, 'hidden: not asked'); S.saveSettings({ stacks: {} });
  } finally { Object.assign(S._pyHooks, was); S._dbHooks.ports = ports; }
});
test('the question to Ollama is one GET without anything in it, with a time and a size limit', async () => {
  const seen = []; let answer = (res) => res.end('{"models":[]}'); const srv = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { seen.push([q.method, q.url, b]); answer(r); }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  try {
    assert.equal(await S.getOllama(port), '{"models":[]}'); assert.deepEqual(seen, [['GET', '/api/ps', '']]);
    answer = (r) => { r.statusCode = 302; r.setHeader('location', 'http://127.0.0.1:1/'); r.end(); }; assert.equal(await S.getOllama(port), null); answer = (r) => r.end('x'.repeat(400000)); assert.equal(await S.getOllama(port), null);
    answer = () => {}; const t = Date.now(); assert.equal(await S.getOllama(port), null); assert.ok(Date.now() - t < 4000);
  } finally { srv.closeAllConnections(); srv.close(); } assert.equal(await S.getOllama(port), null, 'nobody there');
});
test('stopping a kernel looks again first', async () => {
  const was = S._stopHooks.list; let list = [KERNEL]; S._stopHooks.list = async () => list;
  try {
    assert.match((await S.stopKernel(KERNEL)).msg, /left alone/, 'never watched'); const now = Date.now(); for (let i = 20 * 12; i >= 0; i--) S._watched(now - i * 5000);
    S.noteActivity({ ...KERNEL, cpu: 9 }, now - 18 * 60e3); list = [{ ...KERNEL, cpu: 40 }]; assert.match((await S.stopKernel(KERNEL)).msg, /left alone/, 'working now'); list = [KERNEL, P(910009, 'python3 -c x', MB, { ppid: KERNEL.pid })]; assert.match((await S.stopKernel(KERNEL)).msg, /left alone/, 'something new in it');
    list = []; assert.match((await S.stopKernel(KERNEL)).msg, /isn't running/); const kill = process.kill, sent = []; process.kill = (...a) => { sent.push(a); }; try { list = [KERNEL]; assert.equal((await S.stopKernel(KERNEL)).ok, true); assert.deepEqual(sent, [[KERNEL.pid, 'SIGTERM']]); } finally { process.kill = kill; }
  } finally { S._stopHooks.list = was; }
});
