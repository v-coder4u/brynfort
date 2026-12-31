// Python & ML (lib/stacks/python.js, lib/python/jobs.js): which processes belong together, and nothing said that wasn't seen.
// Made-up process lists, written the way ps prints them.
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const PY = require('../lib/stacks/python.js');
const MB = 2 ** 20, GB = 2 ** 30;
const P = (pid, command, rss, extra = {}) => ({ pid, ppid: 1, command, rss, cpu: 0, etime: '01:00:00', mine: true, group: '', ...extra });
const MAC = '/opt/homebrew/Cellar/python@3.12/3.12.16/Frameworks/Python.framework/Versions/3.12/Resources/Python.app/Contents/MacOS/Python'; // read from a real process on macOS
const SPAWN = `${MAC} -c from multiprocessing.spawn import spawn_main; spawn_main(tracker_fd=5, pipe_handle=7) --multiprocessing-fork`;
const TRACKER = `${MAC} -c from multiprocessing.resource_tracker import main;main(6)`;
const EXECNET = '/u/.venv/bin/python -u -c import sys;exec(eval(sys.stdin.readline()))';
const said = (c) => c.items.map((i) => `${i.text} / ${i.sub || ''}`).join('\n'), row = (c, re) => c.items.find((i) => re.test(i.text));
const judge = (procs, more = {}) => PY.judge({ procs, caches: [], installed: true, total: 16 * GB, ...more });

test('a kernel is not called idle from one look: no Stop button without a watched quiet time', () => {
  const k = P(101, 'python3 -m ipykernel_launcher -f /x/kernel-1.json', 2.3 * GB), c = judge([k]);
  assert.ok(!c.items.some((i) => i.fix), 'one CPU sample proves nothing'); assert.doesNotMatch(said(c), /not busy/);
});

test('Python as macOS shows it (…/Python.app/Contents/MacOS/Python) is counted', () => {
  assert.equal(PY.isPy(`${MAC} train.py`), true); const c = judge([P(1, `${MAC} /Users/me/ml/train.py`, 3 * GB)]);
  assert.equal(c.on, true); assert.equal(c.use, 3 * GB); assert.match(said(c), /train\.py/);
});

test('a program that only has python in its arguments is not Python', () => {
  for (const x of ['vim /w/python', 'tail -f /var/log/celery', 'node /w/jupyter server.js', '/bin/zsh -c /opt/bin/python x.py', 'less notes/python']) assert.equal(PY.isPy(x), false, x);
  for (const x of ['python3 a.py', '.venv/bin/python a.py', '/Users/me/My Project/.venv/bin/python a.py', '/usr/bin/python3.12 -m http.server', 'gunicorn: master [shop.wsgi]', '[celeryd: celery@mac:MainProcess] -active-']) assert.equal(PY.isPy(x), true, x);
});

test('programs a test run starts are not called pytest-xdist workers', () => {
  const kids = [11, 12, 13].map((pid) => P(pid, '/u/.venv/bin/python fake_server.py', 300 * MB, { ppid: 10 }));
  assert.doesNotMatch(said(judge([P(10, '/u/.venv/bin/python -m pytest', 200 * MB), ...kids])), /worker|xdist|-n /);
});

test('a worker process belongs to its program, by its program\'s name', () => {
  const c = judge([P(100, `${MAC} train.py`, 1 * GB), P(102, TRACKER, 20 * MB, { ppid: 100 }), ...[103, 104].map((pid) => P(pid, SPAWN, 2 * GB, { ppid: 100 }))]);
  assert.doesNotMatch(said(c), /\bfrom\b uses|^from/m); assert.match(row(c, /train\.py/).text, /5 GB/); assert.match(said(c), /2 worker processes/); assert.equal(c.items.filter((i) => i.mb).length, 1);
});

test('nothing from inside a command line is shown but a program\'s name', () => {
  const c = judge([P(201, `${MAC} -c API_KEY='sk-live-0123456789';import train`, 3 * GB), P(202, `${MAC} -W ignore -X dev train.py --token hf_secretsecret`, 3 * GB)]);
  assert.doesNotMatch(JSON.stringify(judge([P(203, "python3 -c API_KEY='sk-live-0123456789';import train", 3 * GB)])), /sk-live|API_KEY/); // 0.16.0 showed this one
  assert.doesNotMatch(JSON.stringify(c), /sk-live|API_KEY|hf_secret/); assert.match(said(c), /train\.py/); assert.doesNotMatch(said(c), /^ignore/m);
});

// ---------- what is said, once it is known ----------
const J = require('../lib/python/jobs.js'), AI = require('../lib/stacks/localai.js');
const NOW = Date.parse('2026-12-31T12:00:00Z'), every5s = (min, from = NOW) => Array.from({ length: min * 12 + 1 }, (_, i) => from - (min * 12 - i) * 5000);

test('quiet needs watching: a gap, an unknown process or a fresh start is never "quiet for long"', () => {
  const last = new Map([[1, NOW - 50 * 60e3], [2, NOW - 20 * 60e3]]), q = (tree, times) => J.quiet(tree, (p) => last.get(p) ?? null, () => true, times, NOW);
  assert.deepEqual(q([1], every5s(55)), { min: 50, worked: true }); assert.equal(q([1, 2], every5s(55)).min, 20, 'work in something it started counts');
  assert.deepEqual(q([1], every5s(5)), { min: 5, worked: false }); assert.equal(q([1, 9], every5s(55)), null); assert.equal(q([1], []), null);
  assert.equal(q([1], [...every5s(40, NOW - 10 * 60e3), ...every5s(3)]).min, 3, 'the computer slept in between'); assert.equal(q([1], every5s(40, NOW - 5 * 60e3)), null, 'not looked at lately');
});

test('a kernel: Stop only after 15 quiet minutes, and the question says what is lost', () => {
  const k = P(101, 'python3 -m ipykernel_launcher -f /x/k.json', 2.5 * GB), at = (q) => judge([k], { quiet: () => q, folder: () => 'study' }), r = (q) => row(at(q), /^Kernel 101/);
  assert.equal(r({ min: 43, worked: true }).fix.id, 'kill:101'); assert.match(r({ min: 43, worked: true }).fix.confirm, /Every variable in its notebook is lost/); assert.match(r({ min: 43, worked: true }).sub, /43 minutes.*may still wait/); assert.match(r({ min: 43 }).text, /in study: 2\.5 GB/);
  for (const q of [null, { min: 14, worked: true }, { min: 0, worked: true }, { min: 3, worked: false }]) assert.equal(r(q).fix, undefined, JSON.stringify(q));
  assert.match(r({ min: 3, worked: false }).sub, /hasn't watched it for long/); assert.match(r(null).sub, /can't tell yet/); assert.equal(at({ min: 43 }).lv, 'warn'); assert.equal(at(null).lv, 'ok');
});

test('pytest-xdist workers, seen by how they start; what fewer would save is counted from them', () => {
  const run = (n) => judge([P(10, '/u/.venv/bin/python /u/.venv/bin/pytest -n auto', 200 * MB), ...Array.from({ length: n }, (_, i) => P(11 + i, EXECNET, 400 * MB, { ppid: 10 }))]), it = row(run(8), /pytest/);
  assert.match(it.text, /8 workers using 3\.3 GB/); assert.match(it.sub, /With 4, about 1\.6 GB less/); assert.equal(it.copy.text, 'pytest -n 4'); assert.doesNotMatch(it.sub, /nearly as fast/); assert.equal(row(run(2), /pytest/).copy, undefined);
  assert.match(said(judge([P(10, 'python -m pytest', 9), P(11, '[pytest-xdist running] tests/test_a.py::test_b', 9, { ppid: 10 })])), /1 worker/);
});

test('servers: gunicorn and celery masters with their workers are one program', () => {
  const c = judge([P(20, 'gunicorn: master [shop.wsgi]', 50 * MB), ...[21, 22, 23].map((p) => P(p, 'gunicorn: worker [shop.wsgi]', 200 * MB, { ppid: 20 })), P(30, '/u/.venv/bin/python /u/.venv/bin/celery -A shop worker', 100 * MB), P(31, '/u/.venv/bin/python /u/.venv/bin/celery -A shop worker', 100 * MB, { ppid: 30 }), P(40, `${MAC} /u/.venv/bin/uvicorn app:app --workers 2`, 60 * MB), P(41, TRACKER, 9 * MB, { ppid: 40 }), ...[42, 43].map((p) => P(p, SPAWN, 150 * MB, { ppid: 40 }))]);
  assert.match(row(c, /^gunicorn/).sub, /^3 workers/); assert.match(row(c, /^gunicorn/).text, /650 MB/); assert.match(row(c, /^celery/).sub, /^1 worker included.*counted more than once/); assert.match(row(c, /^uvicorn/).sub, /^2 workers/); assert.match(row(c, /^uvicorn/).sub, /Environment: \.venv/); assert.equal(c.tiles[0][1], '3');
});

test('Jupyter or a debugger open to other devices, and the token is never shown', () => {
  const lab = (args) => P(50, `${MAC} /u/.venv/bin/jupyter-lab ${args}`, 100 * MB), held = (host) => J.reach({ 8888: [{ pid: 50, host }] }), see = (args, host) => judge([lab(args)], { at: held(host) });
  const secret = see('--ip=0.0.0.0 --IdentityProvider.token=abc123secret', '*'); assert.equal(secret.lv, 'warn'); assert.match(secret.say, /Jupyter is open to other devices\.$/); assert.doesNotMatch(JSON.stringify(secret), /abc123/);
  const none = see('--ip=0.0.0.0 --ServerApp.token= --no-browser', '0.0.0.0'); assert.equal(none.lv, 'bad'); assert.match(none.say, /without a token/); assert.equal(see("--NotebookApp.token='' --ServerApp.password=argon2:x", '*').lv, 'warn', 'a password is set');
  for (const h of ['127.0.0.1', '::1', 'fe80::1%lo0'.replace('fe80::1', '::1')]) assert.equal(see('', h).lv, 'ok', h); assert.equal(see('', '192.168.1.5').lv, 'warn'); assert.equal(judge([lab('--ip=0.0.0.0')]).lv, 'ok', 'ports not read: nothing is claimed');
  const app = P(60, `${MAC} app.py`, 90 * MB), dbg = P(61, `${MAC} /u/.venv/lib/python3.12/site-packages/debugpy/adapter --for-server 50001 --host 0.0.0.0 --port 5678 --server-access-token deadbeef`, 30 * MB, { ppid: 60 });
  const d = judge([app, dbg], { at: J.reach({ 5678: [{ pid: 61, host: '*' }], 8000: [{ pid: 60, host: '*' }] }) }); assert.equal(d.lv, 'bad'); assert.match(d.items[0].sub, /^Port 5678\./); assert.doesNotMatch(JSON.stringify(d), /deadbeef/); assert.equal(judge([app], { at: J.reach({ 8000: [{ pid: 60, host: '*' }] }) }).lv, 'ok', 'a web server is no debugger');
});

test('not read is unknown, not zero; a list without Python is none', () => {
  for (const X of [PY, AI]) { const c = X.judge({ procs: null, installed: true }); assert.deepEqual([c.on, c.use, c.unread], [null, null, true]); assert.match(c.say, /couldn't read/); assert.deepEqual([X.judge({ procs: [], installed: true }).on, X.judge({ procs: [] }).found], [false, false]); }
});

// ---------- AI models on this computer ----------
const SERVE = P(70, '/Applications/Ollama.app/Contents/Resources/ollama serve', 80 * MB), RUN = P(71, '/Applications/Ollama.app/Contents/Resources/ollama runner --model /u/.ollama/models/blobs/sha256-1 --port 50000', 900 * MB, { ppid: 70 });
const PS = (...m) => AI.readPs(JSON.stringify({ models: m })), M = (o = {}) => ({ name: 'qwen3:8b', size: 6 * GB, size_vram: 6 * GB, expires_at: new Date(NOW + 4 * 60e3).toISOString(), context_length: 4096, ...o });
const ai = (procs, more = {}) => AI.judge({ procs, total: 16 * GB, apple: true, ...more }, NOW);

test('Ollama: the loaded model, until when, and its own number when the process shows less', () => {
  const c = ai([SERVE, RUN], { loaded: PS(M()) }); assert.equal(c.use, 6 * GB); assert.match(c.say, /1 model loaded, holding at least 6 GB/); const r = row(c, /^qwen3:8b: 6 GB/); assert.match(r.sub, /leaves memory in 4 minutes if nobody uses it/); assert.equal(r.copy.text, 'ollama stop qwen3:8b');
  assert.equal(ai([SERVE, RUN], { loaded: PS(M()), apple: false }).use, 980 * MB, 'a separate graphics card has its own memory');
  assert.match(said(ai([SERVE], { loaded: PS(M({ expires_at: '2318-01-01T00:00:00Z' })) })), /until you unload it/); assert.match(said(ai([SERVE], { loaded: PS(M({ size_vram: 3 * GB })) })), /50% of it is outside the graphics memory/);
  assert.equal(row(ai([SERVE], { loaded: PS(M({ name: 'x; rm y' })) }), /^x; rm y/).copy, undefined, 'an odd name never goes into a command');
  assert.match(said(ai([SERVE], { loaded: null })), /didn't say which models/); assert.equal(ai([SERVE], { loaded: null }).tiles[2][1], 'unknown'); assert.match(ai([SERVE], { loaded: [] }).say, /no model loaded/); for (const x of ['', '{}', '<html>', '{"models":3}']) assert.equal(AI.readPs(x), null);
  assert.equal(ai([SERVE, RUN], { loaded: PS(M({ size: 10 * GB, size_vram: 10 * GB })) }).lv, 'warn');
});

test('llama.cpp, LM Studio and MLX: the model by name, never a key, and each counted in one card only', () => {
  const l = P(80, '/opt/homebrew/bin/llama-server -m /u/My Models/qwen3-8b-q4.gguf --api-key topsecret -c 8192', 5 * GB), s = P(81, 'llama-server -hf ggml-org/gemma-3-4b-it-GGUF --sleep-idle-seconds 300', 3 * GB), x = P(82, `${MAC} -m mlx_lm.server --model mlx-community/Qwen3-4B-4bit`, 2 * GB), lm = P(83, '/Applications/LM Studio.app/Contents/MacOS/LM Studio', GB);
  const c = ai([l, s, x, lm, P(84, 'vim ollama', MB), P(85, 'tail -f /u/llama-server.log', MB)]); assert.equal(c.use, 11 * GB); assert.doesNotMatch(JSON.stringify(c), /topsecret/); assert.match(row(c, /^qwen3-8b-q4\.gguf: 5 GB/).sub, /keeps its model until you stop it/); assert.match(row(c, /gemma-3-4b/).sub, /after 5 quiet minutes/); assert.match(said(c), /mlx-community\/Qwen3-4B-4bit: 2 GB/); assert.match(said(c), /can't see which models/); assert.equal(c.tiles[2][1], 'unknown');
  assert.equal(judge([x]).on, false, 'MLX is in the other card'); assert.equal(AI.modelOf('llama-server --api-key k'), '');
  const o = ai([SERVE], { loaded: [], at: J.reach({ 11434: [{ pid: 70, host: '*' }] }) }); assert.equal(o.lv, 'warn'); assert.match(o.say, /Ollama is open to other devices/);
});
