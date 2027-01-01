// Python & ML. Pure: takes the process list (ps) and the cache sizes Brynfort already measured. Which processes belong
// together is in lib/python/jobs.js. What usually takes memory: notebook kernels left open (each keeps every variable of its
// notebook), test runs with many workers, and training scripts. Programs that run AI models (MLX too) have their own card, localai.js.
const { fmt, plural, worst, GB, MB } = require('./common.js');
const J = require('../python/jobs.js');
const QUIET = 15; // minutes without work before a kernel may be offered for stopping: its variables are lost
const dur = (m) => (m >= 60 ? 'an hour or more' : plural(m, 'minute'));

// procs: null when the list couldn't be read. total: the computer's memory. quiet(pids) → { min, worked } (J.quiet), or null;
// folder(pid) → the name of its folder, or ''; at: pid → { ports, open } (J.reach), or null when ports couldn't be read
function judge({ procs, caches, installed, total = 0, quiet = () => null, folder = () => '', at = null, apple = false }) {
  const card = { id: 'python', name: 'Python & ML', found: !!installed, items: [], ro: [] };
  const list = J.jobs(procs).filter((j) => j.kind !== 'mlx'), py = (caches || []).filter((c) => /pip|uv cache|Hugging Face|mypy|ruff|Python/.test(c.kind)), big = (rss, part) => total > 0 && rss >= total * part;
  card.found ||= list.length > 0 || py.length > 0; const sum = (l) => l.reduce((a, j) => a + j.rss, 0), use = sum(list), count = list.reduce((a, j) => a + j.all.length, 0);
  card.on = procs ? list.length > 0 : null; card.use = procs ? use : null; if (!procs) card.unread = true;
  const kernels = list.filter((j) => j.kind === 'kernel').map((j) => { const q = quiet(j.tree); return { ...j, min: q?.min ?? null, worked: !!q?.worked }; }).sort((a, b) => b.rss - a.rss), still = kernels.filter((k) => k.min >= QUIET), inDir = (j) => { const f = folder(j.p.pid); return f ? ` in ${f}` : ''; };
  // open to the network: before anything about memory
  for (const j of list) {
    const open = at ? [...new Set(j.all.flatMap((p) => at.get(p.pid)?.open || []))] : [];
    if (j.kind === 'notebook' && open.length) { const none = J.tokenOf(j.p.command) === 'none';
      card.items.push({ text: `Jupyter${inDir(j)} is open to other devices${none ? ', without a token' : ''}.`, lv: none ? 'bad' : 'warn', sub: `Port ${open.join(', ')}. ${none ? 'Anyone who reaches it can run programs as you.' : 'Whoever gets in can run programs as you. Brynfort can\'t see if it asks for a token or password.'} If only you use it, start it on this computer only. A firewall may already block others.`, copy: { label: 'Copy: this computer only', text: 'jupyter lab --ip=127.0.0.1' } }); }
    const dbg = at ? J.debugPorts(j, at) : []; if (dbg.length) card.items.push({ text: `A Python debugger${inDir(j)} is open to other devices.`, lv: 'bad', sub: `Port ${dbg.join(', ')}. Anyone who reaches it can run code in that program. Start it on this computer only. A firewall may already block others.`, copy: { label: 'Copy the option', text: `--listen 127.0.0.1:${dbg[0]}` } });
  }
  // notebook kernels
  if (kernels.length) card.items.push({ text: `${plural(kernels.length, 'Jupyter kernel')} ${kernels.length === 1 ? 'holds' : 'hold'} ${fmt(sum(kernels))}.`, sub: 'A kernel keeps every variable of its notebook (tables, models) until it is shut down, also after you close the tab. In Jupyter: Kernel, Shut Down.', lv: big(sum(still), 1 / 8) && sum(still) >= GB ? 'warn' : '', mb: sum(kernels) });
  for (const k of kernels.slice(0, 8)) {
    const what = k.min == null ? 'Brynfort can\'t tell yet if it is working.' : k.min >= QUIET ? `No processor work seen for ${dur(k.min)}. It may still wait for something, such as a download or the graphics chip.` : !k.worked ? 'No work seen, but Brynfort hasn\'t watched it for long yet.' : k.min < 1 ? 'Working now, or a moment ago.' : `Worked ${plural(k.min, 'minute')} ago.`;
    card.items.push({ text: `Kernel ${k.p.pid}${inDir(k)}: ${fmt(k.rss)}`, sub: `${what} Open for ${k.p.etime}.${envSay(k)}`, mb: k.rss,
      ...(k.min >= QUIET && k.rss >= 100 * MB ? { fix: { id: `kill:${k.p.pid}`, label: 'Stop kernel', confirm: `Stop Jupyter kernel ${k.p.pid}${inDir(k)} (${fmt(k.rss)})? Every variable in its notebook is lost, and Brynfort can't see if results were saved. The notebook file stays. Jupyter may start an empty kernel in its place.` } } : {}) });
  }
  if (kernels.length > 8) card.items.push({ text: `${plural(kernels.length - 8, 'more kernel')}, together: ${fmt(sum(kernels.slice(8)))}`, sub: '' });
  // test runs with workers of pytest-xdist, known by the way it starts them
  for (const j of list.filter((x) => x.kind === 'pytest' && x.tests?.length)) {
    const n = j.tests.length, half = Math.max(2, Math.floor(n / 2)), less = Math.round((j.tests.reduce((a, p) => a + p.rss, 0) / n) * (n - half));
    card.items.push({ text: `pytest${inDir(j)} is running ${plural(n, 'worker')} using ${fmt(j.rss)}.`, sub: n > half ? `Each worker loads your project again. With ${half}, about ${fmt(less)} less, going by what they hold now. The tests may take longer.` : 'Each worker loads your project again.', mb: j.rss, lv: big(j.rss, 1 / 3) ? 'warn' : '', ...(n > half ? { copy: { label: `Copy: -n ${half}`, text: `pytest -n ${half}` } } : {}) });
  }
  // everything else that holds memory, biggest first
  const rest = list.filter((j) => j.kind !== 'kernel' && !(j.kind === 'pytest' && j.tests?.length)).sort((a, b) => b.rss - a.rss), show = rest.filter((j, i) => j.rss >= 100 * MB && i < 6), more = rest.slice(show.length);
  for (const j of show) {
    const w = j.workers.length, heavy = j.kind === 'script' && j.rss >= 1.5 * GB, copies = j.workers.some((p) => p.command === j.p.command), kind = { notebook: 'The Jupyter program itself, without its kernels.', helper: 'Helps your editor with Python.', xdist: 'A pytest worker whose test run was not found.' }[j.kind];
    const parts = [kind, w ? `${plural(w, j.kind === 'server' ? 'worker' : 'worker process', j.kind === 'server' ? 'workers' : 'worker processes')} included.` : '', w && copies ? 'Memory they share is counted more than once.' : '', `Open for ${j.p.etime}.`, envSay(j).trim(), heavy ? `Smaller batches${w ? ', fewer data workers' : ''} or half precision (bfloat16) can lower it.${apple ? ' If it uses the graphics chip, it may hold more than this.' : ''}` : ''];
    card.items.push({ text: `${j.name}${inDir(j)}: ${fmt(j.rss)}`, sub: parts.filter(Boolean).join(' '), mb: j.rss, lv: heavy && big(j.rss, 1 / 2) ? 'warn' : '' });
  }
  if (more.length) card.items.push({ text: `${plural(more.length, 'smaller Python program')}, together: ${fmt(sum(more))}`, sub: '' });
  // disk: what Brynfort's cache scan found for Python
  const disk = py.reduce((a, c) => a + (c.size || 0), 0);
  if (disk >= GB) card.items.push({ text: `Python caches take ${fmt(disk)} of disk: ${[...py].sort((a, b) => b.size - a.size).slice(0, 3).map((c) => `${c.kind} ${fmt(c.size)}`).join(', ')}.`, sub: 'Downloads and public models come back when needed. Clear them under Disk & caches.', link: 'caches' });
  card.ro = procs ? [[fmt(use), 'Python uses'], [count, 'processes'], [kernels.length, 'notebook kernels']] : [];
  if (list.length) card.tiles = [['Running', String(list.length), `${list.length === 1 ? 'program' : 'programs'}, ${plural(count, 'process', 'processes')}`], ['They use', `about ${fmt(use)}`, 'in all'], ['Notebook kernels', String(kernels.length), !kernels.length ? 'open now' : still.length ? `${still.length} without work for ${QUIET} minutes` : kernels.some((k) => !k.worked) ? 'not watched long enough' : 'all worked lately']];
  if (list.length) card.foot = `Brynfort reads program names and sizes, not your notebooks or data.${apple ? ' On Apple silicon the graphics chip shares this memory, and some of what it holds for a model may be missing here.' : ''}`;
  card.lv = worst(card.items); const top = card.items.find((i) => i.lv === 'bad') || card.items.find((i) => i.lv === 'warn');
  card.say = !procs ? 'Brynfort couldn\'t read which programs are running.' : !list.length ? 'No Python running.' : top ? top.text : `${plural(list.length, 'Python program')} using about ${fmt(use)}.`;
  return card;
}
const envSay = (j) => { const e = J.envOf(j.p.command); return e ? ` Environment: ${e}.` : ''; };

module.exports = { judge, isPy: J.isPy, QUIET };
