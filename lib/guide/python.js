// Smart settings for Python & ML and for AI models on this computer. Pure: takes what Brynfort already read, returns tips (the
// shape is in lib/guide/index.js). Only advice. Every "good start" number is Brynfort's own; defaults and rules come from the
// page in `from` (read 2026-12-31).
'use strict';
const { fmt, plural, GB } = require('../stacks/common.js');
const JUP = 'https://jupyter-server.readthedocs.io/en/latest', OLL = 'https://docs.ollama.com';
const pick = (gb, a) => a[{ 8: 0, 16: 1, 32: 2, 64: 3 }[gb] ?? 0], count = (x) => (Number.isInteger(x) && x >= 0 ? x : null), size = (x) => (Number.isFinite(x) && x > 0 ? x : null);
const mins = (s) => (s % 3600 === 0 ? plural(s / 3600, 'hour') : s >= 60 ? plural(Math.round(s / 60), 'minute') : plural(s, 'second'));

// ctx: kernels (how many are open), cull (seconds, from Jupyter's own command), tests (workers of the biggest pytest run),
// jupyter / debug: { running, open } with the ports other devices can reach, or null when that isn't known
function python(ctx) {
  const cpus = count(ctx.cpus) || 4, n = Math.max(1, Math.min(cpus, pick(ctx.gb, [2, 4, 8, 16]))), load = Math.max(1, Math.min(cpus, pick(ctx.gb, [1, 2, 4, 8]))), cull = size(ctx.cull), tests = count(ctx.tests), kernels = count(ctx.kernels), idle = pick(ctx.gb, [3600, 7200, 14400, 14400]);
  const reach = (x) => (x?.running && Array.isArray(x.open) ? { now: x.open.length ? `Open to other devices on port ${x.open.slice(0, 3).join(', ')}` : 'Only this computer can reach it', ok: !x.open.length } : {});
  return [
    { angle: 'memory', text: `Let Jupyter end kernels after ${mins(idle)} without use`, sub: 'By default a kernel stays until you shut it down. This ends quiet ones and their variables are lost, so save results first. Kernels with an open tab stay.', from: `${JUP}/other/full-config.html`,
      ...(cull ? { now: `Set to ${mins(cull)}`, ok: true } : kernels ? { now: `${plural(kernels, 'kernel')} open` } : {}), copy: { label: 'Copy command', text: `jupyter lab --MappingKernelManager.cull_idle_timeout=${idle}` } },
    { angle: 'memory', text: `Run tests with ${plural(n, 'worker')}`, sub: `With pytest-xdist, -n auto starts one for each processor core${count(ctx.cpus) ? `, up to ${cpus} here` : ''}. Each is a whole Python with your project loaded. Fewer need less memory, but the run can take longer.`, from: 'https://pytest-xdist.readthedocs.io/en/stable/distribution.html',
      ...(tests ? { now: `${plural(tests, 'worker')} running`, ...(tests <= n ? { ok: true } : tests >= n * 2 ? { ok: false } : {}) } : {}), copy: { label: 'Copy command', text: `pytest -n ${n}` } },
    { angle: 'memory', text: 'Load models in half precision', sub: 'The weights need about 2 GB for each billion parameters in bfloat16, and 4 GB in float32. A model of 3 billion: about 6 GB instead of 12. Training needs much more than the weights.', from: 'https://huggingface.co/docs/transformers/main/en/llm_tutorial_optimization', copy: { label: 'Copy the option', text: 'dtype=torch.bfloat16' } },
    { angle: 'speed', text: `Start with ${plural(load, 'data loader worker')}`, sub: 'PyTorch uses none by default and loads data in the main program. Each worker is one more process and can grow to hold your data again. Add more only if training waits for data.', from: 'https://docs.pytorch.org/docs/stable/data.html', copy: { label: 'Copy the option', text: `num_workers=${load}` } },
    { angle: 'safety', text: 'Keep Jupyter on this computer', sub: 'Whoever gets into Jupyter can run programs as you. By default it listens only here and asks for a token. Keep both, and don\'t start it with 0.0.0.0 or an empty token.', from: `${JUP}/operators/security.html`, ...reach(ctx.jupyter), copy: { label: 'Copy command', text: 'jupyter lab --ip=127.0.0.1' } },
    { angle: 'safety', text: 'Keep the debugger on this computer', sub: 'Anyone who reaches a debugpy port can run code in your program. With only a port number it listens here; 0.0.0.0 opens it to every network.', from: 'https://github.com/microsoft/debugpy#readme', ...reach(ctx.debug), copy: { label: 'Copy the option', text: '--listen 127.0.0.1:5678' } },
    { angle: 'data', text: 'Save checkpoints during long training', sub: 'If memory runs out, everything not saved is lost. A checkpoint with the model and the optimizer lets you go on from there.', from: 'https://docs.pytorch.org/tutorials/beginner/saving_loading_models.html', copy: { label: 'Copy an example', text: 'torch.save({"epoch": epoch, "model": model.state_dict(), "optimizer": optimizer.state_dict()}, "checkpoint.pt")' } },
  ];
}

// What fits: a model file of up to about 40% of the memory. The rest is for the text it works on, the system and your programs.
// The examples are download sizes from Ollama's library, all 4-bit: qwen3 4b 2.5 GB, 8b 5.2 GB, 14b 9.3 GB, 32b 20 GB.
const FITS = { 8: ['3 GB', '4 billion parameters: 2.5 GB'], 16: ['6 GB', '8 billion parameters: 5.2 GB'], 32: ['12 GB', '14 billion parameters: 9.3 GB'], 64: ['25 GB', '32 billion parameters: 20 GB'] };
// an Ollama setting, the way its page says to set it
const ollamaSet = (linux, k, v) => (linux ? { label: 'Copy the service line', text: `Environment="${k}=${v}"` } : { label: 'Copy command', text: `launchctl setenv ${k} "${v}"` });
// ctx: running (names), loaded (what Ollama said: [{ size, gpu }]) or null, open: ports others can reach, or null
function localai(ctx) {
  const [file, eg] = FITS[ctx.gb] || FITS[8], keep = pick(ctx.gb, ['1m', '5m', '15m', '30m']), max = pick(ctx.gb, [1, 1, 2, 3]), context = pick(ctx.gb, [4096, 8192, 16384, 32768]), l = Array.isArray(ctx.loaded) && ctx.loaded.length ? ctx.loaded : null, how = ctx.linux ? 'Goes in Ollama\'s service file' : 'For the Ollama app';
  const sum = l && l.every((m) => size(m?.size)) ? l.reduce((a, m) => a + m.size, 0) : null, onGpu = l && l.every((m) => size(m?.size) && Number.isFinite(m.gpu)) ? l.every((m) => m.gpu >= m.size) : null, big = l && l.every((m) => count(m?.context)) ? Math.max(...l.map((m) => m.context)) : null;
  const open = Array.isArray(ctx.open) && ctx.running?.length ? ctx.open : null;
  return [
    { angle: 'memory', text: `Choose model files of up to about ${file}`, sub: `For example, one with ${eg} in 4-bit. In memory it needs more than its file, and long texts add to that. A rough start that leaves room for your other programs, not a promise.`, from: 'https://ollama.com/library/qwen3/tags',
      ...(sum ? { now: `Ollama holds ${fmt(sum)} for ${plural(l.length, 'model')}`, ...(sum <= ctx.total * 0.45 ? { ok: true } : sum >= ctx.total * 0.6 ? { ok: false } : {}) } : {}) },
    { angle: 'memory', text: keep === '5m' ? 'Let Ollama unload after 5 quiet minutes' : `Let Ollama unload after ${keep === '1m' ? 'a quiet minute' : `${parseInt(keep)} quiet minutes`}`, sub: `5 minutes is its default. Shorter gives memory back sooner, longer saves loading the model again. ${how}, and counts once Ollama starts again. A program can ask for another time.`, from: `${OLL}/faq`, copy: ollamaSet(ctx.linux, 'OLLAMA_KEEP_ALIVE', keep) },
    { angle: 'memory', text: `Keep at most ${plural(max, 'model')} loaded`, sub: `Without a limit, Ollama may keep 3 for each graphics chip if they fit in free memory. ${how}, and counts once Ollama starts again.`, from: `${OLL}/faq`, ...(l ? { now: `${plural(l.length, 'model')} loaded`, ...(l.length <= max ? { ok: true } : {}) } : {}), copy: ollamaSet(ctx.linux, 'OLLAMA_MAX_LOADED_MODELS', max) },
    { angle: 'memory', text: `Start with a context of ${context.toLocaleString('en-US')} tokens`, sub: 'The context is how much text the model works with at once. More takes more memory, also when you use little of it. Coding agents can need far more than this.', from: `${OLL}/context-length`, ...(big ? { now: `Up to ${big.toLocaleString('en-US')} tokens`, ...(big <= context ? { ok: true } : {}) } : {}), copy: ollamaSet(ctx.linux, 'OLLAMA_CONTEXT_LENGTH', context) },
    { angle: 'memory', text: 'Let llama.cpp and LM Studio unload too', sub: 'llama-server keeps its model until you stop it, unless you add this option. LM Studio waits 60 minutes for models that a program asked for, and keeps those you loaded yourself.', from: 'https://github.com/ggml-org/llama.cpp/tree/master/tools/server#readme', copy: { label: 'Copy the llama-server option', text: '--sleep-idle-seconds 300' } },
    { angle: 'speed', text: 'Keep the whole model on the graphics chip', sub: 'A part that doesn\'t fit there runs on the processor, which is slower. This command shows the split. A smaller model or a shorter context helps.', from: `${OLL}/context-length`, ...(onGpu == null ? {} : { now: onGpu ? 'All of it is there' : 'A part of it is not', ok: onGpu }), copy: { label: 'Copy command', text: 'ollama ps' } },
    { angle: 'safety', text: 'Keep model servers on this computer', sub: 'Ollama and llama-server listen only here by default. Ollama asks for no password on this address, so with 0.0.0.0 anyone in your network can use it.', from: `${OLL}/api/authentication`, ...(open ? { now: open.length ? `Open to other devices on port ${open.slice(0, 3).join(', ')}` : 'Only this computer can reach them', ok: !open.length } : {}), copy: ollamaSet(ctx.linux, 'OLLAMA_HOST', '127.0.0.1:11434') },
    { angle: 'data', text: 'Know which models run in the cloud', sub: 'Ollama also offers models that run on its own servers, and then your text goes there. This setting turns them off. It counts once Ollama starts again.', from: `${OLL}/faq`, copy: ollamaSet(ctx.linux, 'OLLAMA_NO_CLOUD', 1) },
  ];
}
module.exports = { python, localai };
