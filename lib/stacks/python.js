// Python & ML. Pure: takes the process list (ps) and the cache sizes Brynfort already measured.
// What usually eats memory: Jupyter kernels left open (each keeps every variable of its notebook), pytest-xdist
// starting a worker per core, and training or inference scripts (on Apple silicon, PyTorch's GPU memory is the
// same memory as everything else).
const { fmt, plural, worst, progName, GB, MB } = require('./common.js');

const isPy = (c) => /(^|\/)(python[\d.]*|pytest|py\.test|jupyter[\w-]*|ipython|uvicorn|gunicorn|celery)(\s|$)/.test(c) || /\/(\.?venv|site-packages)\//.test(c) && /python/.test(c);
const KERNEL = /ipykernel_launcher|ipykernel\b|-m ipykernel/;
const NOTEBOOK = /jupyter[-_ ](lab|notebook|server)|jupyterlab|notebook\.app|jupyter_server/;
const PYTEST = /(^|\/|-m )(pytest|py\.test)(\s|$)/;
const SERVER = /uvicorn|gunicorn|manage\.py runserver|flask run|streamlit|celery/;

function judge({ procs, caches, installed }) {
  const mine = (procs || []).filter((p) => p.mine && isPy(p.command));
  const card = { id: 'python', name: 'Python & ML', found: !!installed || mine.length > 0 || (caches || []).some((c) => /pip|uv cache|Hugging Face|mypy|ruff/.test(c.kind)), items: [], ro: [] };
  const kernels = mine.filter((p) => KERNEL.test(p.command)), notebooks = mine.filter((p) => NOTEBOOK.test(p.command) && !KERNEL.test(p.command));
  const pytests = mine.filter((p) => PYTEST.test(p.command));
  const byPid = new Map(mine.map((p) => [p.pid, p]));
  const workersOf = (t) => mine.filter((p) => p.ppid === t.pid && p !== t);
  const kids = new Set(pytests.flatMap((t) => workersOf(t).map((w) => w.pid)));
  const total = mine.reduce((a, p) => a + p.rss, 0);
  card.on = mine.length > 0; card.use = total;
  card.ro = [[fmt(total), 'Python uses'], [mine.length, 'processes'], [kernels.length, 'notebook kernels']];
  // notebook kernels: each holds its notebook's variables until the kernel is shut down
  if (kernels.length) {
    const rss = kernels.reduce((a, p) => a + p.rss, 0), idle = kernels.filter((p) => p.cpu < 1);
    card.items.push({ text: `${plural(kernels.length, 'Jupyter kernel')} hold ${fmt(rss)}.`, sub: 'A kernel keeps every variable of its notebook (data frames, models) until it is shut down, even when the tab is closed. Shut down the ones you are done with (Kernel → Shut Down), or stop them here.', lv: rss > 2 * GB ? 'warn' : '', mb: rss });
    for (const p of [...idle].sort((a, b) => b.rss - a.rss).slice(0, 4).filter((p) => p.rss >= 150 * MB))
      card.items.push({ text: `Kernel ${p.pid}: ${fmt(p.rss)}, not busy now`, sub: `Running for ${p.etime}. Its notebook loses its variables; the code and outputs stay.`, mb: p.rss, fix: { id: `kill:${p.pid}`, label: 'Stop kernel', confirm: `Stop Jupyter kernel ${p.pid} (${fmt(p.rss)})? Its notebook loses its variables.` } });
  }
  // pytest-xdist: a worker per core, each a full Python with your app imported
  for (const t of pytests.filter((t) => !kids.has(t.pid))) {
    const w = workersOf(t);
    if (w.length >= 3) {
      const rss = w.reduce((a, p) => a + p.rss, 0) + t.rss, half = Math.max(2, Math.floor(w.length / 2));
      card.items.push({ text: `pytest is running ${w.length} workers using ${fmt(rss)}.`, sub: `pytest-xdist starts one per core with -n auto. -n ${half} uses about half the memory and is often nearly as fast.`, mb: rss, lv: rss > 3 * GB ? 'warn' : '', copy: { label: `Copy: -n ${half}`, text: `pytest -n ${half}` } });
    }
  }
  // big scripts: training, inference, notebooks' heavy lifting
  for (const p of mine.filter((p) => p.rss >= 1.5 * GB && !KERNEL.test(p.command) && !kids.has(p.pid) && (!byPid.has(p.ppid) || SERVER.test(p.command))).sort((a, b) => b.rss - a.rss).slice(0, 3))
    card.items.push({ text: `${progName(p.command)} uses ${fmt(p.rss)}.`, sub: /torch|train|infer|model|llm|diffus|transformers/i.test(p.command) ? 'Models live in the same memory as everything else on Apple silicon (MPS). A smaller batch size, half precision (float16/bfloat16) or a quantized model needs less.' : 'If it keeps growing, it may be holding on to data it no longer needs.', mb: p.rss, lv: p.rss > 4 * GB ? 'warn' : '' });
  if (notebooks.length && !kernels.length) card.items.push({ text: `Jupyter is running with no kernels (${fmt(notebooks.reduce((a, p) => a + p.rss, 0))}).` });
  // disk: what Brynfort's cache scan found for Python
  const py = (caches || []).filter((c) => /pip|uv cache|Hugging Face|mypy|ruff|Python/.test(c.kind));
  const disk = py.reduce((a, c) => a + (c.size || 0), 0);
  if (disk >= GB) card.items.push({ text: `Python caches take ${fmt(disk)} of disk: ${py.sort((a, b) => b.size - a.size).slice(0, 3).map((c) => `${c.kind} ${fmt(c.size)}`).join(', ')}.`, sub: 'Downloads and models come back when needed. Clear them under Disk & caches.', link: 'caches' });
  card.lv = worst(card.items);
  const top = card.items.find((i) => i.lv === 'warn');
  card.say = !mine.length ? 'No Python running.' : top ? top.text : `${plural(mine.length, 'Python process', 'Python processes')} using ${fmt(total)}.`;
  return card;
}

module.exports = { judge, isPy };
