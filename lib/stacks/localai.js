// AI models that run on this computer: Ollama, llama.cpp, LM Studio and MLX. Pure. A card of its own and not a part of Python:
// most of these programs aren't Python, and what matters is another question: which model is held in memory, and until when.
// Only Ollama is asked which models are loaded (server.js askOllama): one GET /api/ps to its port on this computer, while it
// runs and the page is open. It carries no prompt, loads nothing and doesn't keep a model longer.
const { fmt, plural, worst, GB, MB } = require('./common.js');
const { kindOf } = require('../python/jobs.js');
const START = '^(?:(?:[^\\s/]*/)*|/(?:(?! [-/])[^\\n])*?/(?:bin|Resources|MacOS|build|lib)/)', cut = (s) => { const t = String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '').trim(); return t.length > 60 ? `${t.slice(0, 59)}…` : t; };
const OLLAMA = new RegExp(`${START}(?:ollama|ollama_llama_server)(?=\\s|$)|/Ollama\\.app/Contents/`), SERVE = new RegExp(`${START}ollama serve(?=\\s|$)`), LLAMA = new RegExp(`${START}llama-(?:server|cli|run|mtmd-cli|simple-chat)(?=\\s|$)`), LMS = /^\/[^\n]*?\/LM Studio\.app\/Contents\/|^\/[^\s]*\/\.lmstudio\//;
const programOf = (c) => (OLLAMA.test(c) ? 'ollama' : LMS.test(c) ? 'lmstudio' : LLAMA.test(c) ? 'llama' : kindOf(c)?.kind === 'mlx' ? 'mlx' : null);
const NAME = { ollama: 'Ollama', llama: 'llama.cpp', lmstudio: 'LM Studio', mlx: 'MLX' };

// the model a command line names, by its file or its name on Hugging Face: never another option (one of them can be a key)
function modelOf(command) {
  const m = String(command || '').replace(/\s-m\s+mlx_\S+/, '').match(/\s(?:-m|--model|-hf|-hfr|--hf-repo)[ =]((?:(?! -)[^\n])+?)(?=\s-|$)/); if (!m) return ''; const v = (m[1].match(/^.*?\.gguf(?=\s|$)/) || [m[1]])[0].trim();
  return cut(/^[/~.]/.test(v) ? v.split('/').filter(Boolean).pop() : v.split(/\s/)[0]);
}
const sleepsAfter = (c) => +(String(c).match(/--sleep-idle-seconds[ =](\d+)/) || [])[1] || 0;

// Ollama's answer → [{ name, size, gpu, until: ms | null, context }], or null when it isn't one
function readPs(text) {
  let j; try { j = JSON.parse(text); } catch { return null; } if (!Array.isArray(j?.models)) return null; const num = (x) => (Number.isFinite(x) && x >= 0 && x < 2 ** 50 ? x : null);
  return j.models.slice(0, 20).filter((m) => m && typeof m === 'object').map((m) => { const t = Date.parse(m.expires_at); return { name: cut(m.name || m.model || 'a model'), size: num(m.size), gpu: num(m.size_vram), until: Number.isFinite(t) ? t : null, context: num(m.context_length) }; });
}
const YEAR = 365 * 864e5, leaves = (m, now) => (m.until == null ? 'When it leaves memory is unknown.' : m.until - now > 5 * YEAR ? 'It stays in memory until you unload it.' : m.until <= now ? 'It is in use, or just leaving memory.' : `It leaves memory in ${m.until - now < 90e3 ? 'about a minute' : m.until - now < 90 * 60e3 ? `${Math.round((m.until - now) / 60e3)} minutes` : `${Math.round((m.until - now) / 36e5)} hours`} if nobody uses it.`);

// programs: from procs, grouped, each with everything it started
function programs(procs) {
  const mine = (procs || []).filter((p) => p.mine), kids = new Map(), out = new Map(), used = new Set(); for (const p of mine) kids.set(p.ppid, [...(kids.get(p.ppid) || []), p]);
  const add = (id, p) => { if (used.has(p.pid)) return; used.add(p.pid); const g = out.get(id) || { id, name: NAME[id], rss: 0, all: [], roots: [] }; g.rss += p.rss; g.all.push(p); out.set(id, g); for (const k of kids.get(p.pid) || []) add(id, k); };
  const hits = mine.map((p) => ({ p, id: programOf(p.command) })).filter((x) => x.id), is = new Map(hits.map((x) => [x.p.pid, x.id])); // Ollama can start a llama-server: what starts first owns the rest
  for (const top of [true, false]) for (const { p, id } of hits) if (!is.has(p.ppid) === top) { const seen = used.has(p.pid); add(id, p); if (!seen) out.get(id).roots.push(p); }
  return [...out.values()];
}
const serveOf = (procs) => (procs || []).find((p) => p.mine && SERVE.test(p.command)) || null;

// loaded: Ollama's models, or null when it didn't answer. at: pid → { ports, open }, null when ports couldn't be read. apple: the graphics chip shares the memory
function judge({ procs, loaded = null, total = 0, at = null, apple = false, installed = false }, now = Date.now()) {
  const list = programs(procs), card = { id: 'localai', name: 'Local AI models', found: !!installed || list.length > 0, items: [], ro: [], on: procs ? list.length > 0 : null, use: null }; if (!procs) card.unread = true;
  const ol = list.find((g) => g.id === 'ollama'), serve = serveOf(procs), models = ol && serve ? loaded : ol ? null : [], says = models && models.length && models.every((m) => m.size != null) ? models.reduce((a, m) => a + m.size, 0) : null;
  // on Apple silicon a model's memory can be missing from its process: then what Ollama says itself counts
  if (ol && apple && says > ol.rss) { ol.rss = says; ol.told = true; }
  const use = list.reduce((a, g) => a + g.rss, 0); if (procs) card.use = use;
  for (const g of list) { const open = at ? [...new Set(g.all.flatMap((p) => at.get(p.pid)?.open || []))] : []; if (!open.length) continue; const key = g.id === 'llama' && g.roots.every((p) => /--api-key(-file)?[ =]\S/.test(p.command));
    card.items.push({ text: `${g.name} is open to other devices.`, lv: 'warn', sub: `Port ${open.slice(0, 3).join(', ')}. ${key ? 'It was started with a key.' : g.id === 'ollama' ? 'It asks for no password, so anyone who reaches it can use your models and your memory.' : 'Brynfort can\'t see if it asks for a key.'} A firewall may already block others. If only you use it, let it listen on 127.0.0.1.` }); }
  if (total > 0 && use >= total / 2) card.items.push({ text: `Programs for local AI hold ${fmt(use)} of this computer's ${fmt(total)}.`, sub: 'If other programs get slow, unload the model or choose a smaller one.', lv: 'warn', mb: use });
  if (ol && models) for (const m of models) { const part = m.size > 0 && m.gpu != null && m.gpu < m.size ? 1 - m.gpu / m.size : 0;
    card.items.push({ text: m.size == null ? m.name : `${m.name}: ${fmt(m.size)}`, mb: m.size || 0, sub: `Loaded by Ollama. ${leaves(m, now)}${m.context ? ` Room for ${m.context.toLocaleString('en-US')} tokens of text.` : ''}${part >= 0.01 ? ` ${Math.round(part * 100)}% of it is outside the graphics memory, which is slower.` : ''}`, ...(/^[A-Za-z0-9][\w.:/-]*$/.test(m.name) ? { copy: { label: 'Copy: unload it', text: `ollama stop ${m.name}` } } : {}) }); }
  if (ol && !models) card.items.push({ text: `Ollama: ${fmt(ol.rss)}`, mb: ol.rss, sub: 'It didn\'t say which models are loaded.', copy: { label: 'Copy: list them', text: 'ollama ps' } });
  if (ol && models && !models.length) card.items.push({ text: `Ollama: ${fmt(ol.rss)}`, mb: ol.rss, sub: 'No model is loaded.' });
  for (const g of list.filter((x) => x.id === 'llama' || x.id === 'mlx')) for (const p of g.roots.slice(0, 5)) { const m = modelOf(p.command), s = sleepsAfter(p.command), prog = g.id === 'llama' ? p.command.match(LLAMA)[0].split('/').pop() : 'MLX';
    const rss = treeRss(p, g.all); card.items.push({ text: `${m || prog}: ${fmt(rss)}`, mb: rss, sub: `${m ? `Run by ${prog}. ` : 'Which model it holds isn\'t in its command. '}${s ? `It unloads the model after ${s < 120 ? plural(s, 'quiet second') : `${Math.round(s / 60)} quiet minutes`}.` : g.id === 'llama' && prog === 'llama-server' ? 'Unless a setting says otherwise, it keeps its model until you stop it.' : ''} Open for ${p.etime}.` }); }
  const lm = list.find((g) => g.id === 'lmstudio'); if (lm) card.items.push({ text: `LM Studio: ${fmt(lm.rss)}`, mb: lm.rss, sub: 'The app and any model it holds. Brynfort can\'t see which models are loaded. LM Studio shows them, and so does this command.', copy: { label: 'Copy: list them', text: 'lms ps' } });
  const known = list.every((g) => g.id === 'ollama') && models;
  if (list.length) {
    card.tiles = [['Running', String(list.length), list.length === 1 ? 'program' : 'programs'], ['They hold', `${apple ? 'at least ' : 'about '}${fmt(use)}`, total > 0 ? `of ${fmt(total)}` : ''], ['Models loaded', known ? String(models.length) : 'unknown', known ? 'by Ollama' : models?.length ? `${models.length} by Ollama, the rest unknown` : 'not every program says it']];
    card.foot = `Brynfort never reads or sends prompts.${apple ? ' On Apple silicon the graphics chip shares this memory, and some of what it holds may be missing here.' : ' Memory on a separate graphics card is not counted here.'}`;
  }
  card.ro = procs ? [[fmt(use), 'they hold'], [list.length, 'programs']] : []; card.lv = worst(card.items); const top = card.items.find((i) => i.lv === 'warn');
  card.say = !procs ? 'Brynfort couldn\'t read which programs are running.' : !list.length ? 'No program for local AI is running.' : top ? top.text : known && models.length ? `${plural(models.length, 'model')} loaded, holding ${apple ? 'at least' : 'about'} ${fmt(use)}.` : `${list.map((g) => g.name).join(' and ')} ${list.length > 1 ? 'are' : 'is'} running${known ? ', with no model loaded' : ''}.`;
  return card;
}
function treeRss(p, all) { let n = 0; const todo = [p], seen = new Set(); while (todo.length) { const x = todo.pop(); if (seen.has(x.pid)) continue; seen.add(x.pid); n += x.rss; for (const k of all) if (k.ppid === x.pid) todo.push(k); } return n; }

module.exports = { judge, programs, programOf, modelOf, readPs, serveOf };
