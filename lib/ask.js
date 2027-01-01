// Ask Brynfort: answers a typed question ("why is my Mac slow?", "is it safe to clear gradle?", "what's on port
// 3000?") from Brynfort's own readings. Rules only, no AI and nothing sent anywhere: the question is matched to one
// of a few kinds by its words, and the answer is built from the snapshot the page already has. Pure, so the page
// (served at /ask.js) and the tests use the same code.
//
// answer(question, ctx) → null for an empty question, else
//   { say, lines: [{ text, sub? }], acts: [{ label, act, danger? }], tone: ok|warn|bad|'' }
// ctx: { d: the /api/stats snapshot, caches: the /api/caches list or null, secTotal: findings to look at or null
//        (not scanned), mac: true on macOS }
// An act is a description the page turns into a button ({ do: 'restart', id, name } …). Nothing here runs anything:
// every act is a button the person still presses, and the page's own confirmations still apply.
(function (root) {
  const MB = 2 ** 20, GB = 2 ** 30;
  const fmt = (b) => {
    if (b == null || !Number.isFinite(b)) return '—';
    if (b >= GB) { const v = b / GB; return `${v >= 10 ? v.toFixed(1) : v.toFixed(2)}`.replace(/\.?0+$/, '') + ' GB'; }
    return `${Math.round(b / MB)} MB`;
  };
  const availOf = (d) => (d.mem.freePct >= 0 ? d.mem.total * d.mem.freePct / 100 : d.mem.total - d.mem.used);
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const words = (q) => q.toLowerCase().replace(/[^a-z0-9.:+\-/ ]/g, ' ').split(/\s+/).filter(Boolean);
  const STOP = new Set('a an the is are was it its my me i you your what whats which who how much many does do did can could should would will to of in on for and or with using use used take taking eat eating hog hogging this that there why when where much memory ram up out off be safe okay ok clear delete remove start stop run restart kill quit close open show go please tell about'.split(' '));

  // memory moving to or from the disk faster than this (bytes a second, over the last minute) can be felt. A choice, not a
  // measurement. How much sits there says nothing: swap nobody touches costs no time
  const SWAP_BUSY = MB;
  // the levels the page uses (thresholds from the server)
  function level(d) {
    const T = d.thresholds || { warnFreePct: 25, criticalFreePct: 12, warnMinutes: 20, criticalMinutes: 5 };
    const m = d.mem, ml = d.forecast && d.forecast.minutesLeft;
    if ((m.freePct >= 0 && m.freePct < T.criticalFreePct) || (ml != null && ml < T.criticalMinutes)) return 'bad';
    if ((m.freePct >= 0 && m.freePct < T.warnFreePct) || (ml != null && ml < T.warnMinutes)) return 'warn';
    return 'ok';
  }
  const servers = (d) => [...(d.services || []), ...(d.detected || [])];
  const sessions = (d) => [...(d.claude || []), ...(d.agents || [])];
  const OTHER = / \+ other apps$/;
  const isAgent = (p) => /^(Claude Code|Other AI agents)$/.test(p.group);
  const home = (p) => String(p || '').replace(/^\/(Users|home)\/[^/]+/, '~');
  const leaking = (d) => servers(d).filter((s) => s.running && s.trend && s.trend.kind === 'leak');
  const growing = (d) => (d.leaks || []).filter((p) => !isAgent(p));

  // ---------- plain meanings of the words Brynfort uses ----------
  // [what it matches, the name, its meaning: one sentence, or a list of lines]
  const GLOSSARY = [
    [/memory parts|parts of (my )?memory|where (is )?my memory|available memory|\bavailable\b/, 'Where your memory is', [
      'Your apps: what your programs, browser tabs and dev servers hold right now.',
      'Kept by the system: its own share. Nothing you close frees it.',
      'Squeezed to fit: memory packed smaller to make room. A lot of it means memory is tight.',
      'Ready to reuse: files you opened recently, kept in case you open them again, and handed to any app that needs room.',
      'Empty: not holding anything.',
      'Available, the number in the gauge, is what apps can still get: the empty part, what is ready to reuse, and a little apps can hand back. Below 25% memory is getting tight; below 12% it is critical.']],
    [/disk.*memory|memory.*disk space|free disk|disk space/, 'Disk space and memory', 'Disk is storage, not memory, but the two meet: when memory is full, the system moves some of it onto the disk (swap). That needs free disk space. With under about 10 GB free, the system closes apps sooner instead.'],
    [/\bswap\b|spill|moved to disk/, 'Swap (moved to disk)', 'When memory is full, the system takes what you haven\'t used lately and parks it on the disk, like moving papers off a full desk into a drawer. The disk is much slower than memory, so things feel slow while a lot is moving there and back. What just sits there costs no time.'],
    [/compress|squeez/, 'Squeezed to fit (compressed memory)', 'Before using the disk, the system packs memory smaller to fit more in. It costs a little processor time. A lot of it means memory is tight.'],
    [/\bwired\b|kept by|system.*own/, 'Kept by the system (wired)', 'Memory the system itself needs and can\'t hand to anything else. Nothing you close frees it.'],
    [/ready to reuse|file.?backed|cached files|inactive/, 'Ready to reuse', 'Files you opened recently, kept in memory in case you open them again. The system hands this memory to any app that needs it, so it counts as free.'],
    [/\bcaches?\b/, 'Cache', 'A copy a tool keeps so it doesn\'t have to build or download something again. Caches take up disk space, not memory. Clearing one frees disk, and the tool makes it again when it needs it.'],
    [/\bleaks?\b|leaking/, 'Memory leak', 'A program that keeps taking memory and never gives it back. Brynfort calls it a leak when memory climbs in a steady line for many minutes without levelling off. Restarting the program gives the memory back.'],
    [/pressure/, 'Memory pressure', 'How hard the system has to work to find memory: packing it smaller, moving it to the disk. Brynfort shows it as how much is free.'],
    [/\bcpu\b|processor|\bload\b|cores?/, 'Processor (CPU)', 'How busy the processor is. 100% on one program means it uses a whole core. When more programs want to run than there are cores, they wait their turn and things feel slow.'],
    [/\bxmx\b|\bheap\b|max-old-space/, 'Heap limit (Xmx)', 'The most memory a Java or Node program may use for its own objects, set when it starts. The whole program takes more than that. For Node, Brynfort sets it from a server\'s limit.'],
    [/\blimit\b|\bcap\b/, 'Limit', 'The most memory one dev server may use. For Node it limits the JavaScript heap of each process, so the whole server can take more.'],
    [/\bjetsam\b|\boom\b|killed for memory/, 'Killed for memory', 'When memory runs out completely, the system ends programs to survive. Brynfort records each one under What crashed, with what was using memory at the time.'],
    [/\bguard\b/, 'The guard', 'Brynfort checks what a coding agent is about to do. When memory is low it holds back builds and test runs; at any time it asks before risky actions like running downloaded code or reading your keys.'],
    [/\/?compact\b/, '/compact', 'A Claude Code command. The session summarises its conversation so far and lets go of the rest, which shrinks its memory.'],
    [/leftover|orphan/, 'Leftovers', 'Test runners or test browsers whose parent program has ended. Nothing uses them any more, so stopping them is safe.'],
    [/launch ?agent|launch ?daemon|login item|starts? (by )?itself/, 'Starts by itself', 'Programs set to start when you log in or on a timetable. Apps use them for updaters; malware uses them to come back after a restart. Brynfort\'s Security page checks them.'],
    [/quarantine/, 'Quarantine', 'Where Brynfort moves something you disable, so it can\'t run. Nothing is deleted, and Restore puts it back.'],
    [/profile/, 'Work profile', 'A named set of dev servers. Picking one stops the servers not in it, then starts the rest one at a time.'],
    [/\brss\b|resident/, 'Memory (RSS)', 'What a program holds in memory right now. Memory two programs share is counted in both, so totals can add up to more than you have.'],
  ];
  function glossary(q) {
    if (!/^(what('?s| is| are| does| do)|whats|explain|meaning|define|what'?s the difference)\b/.test(q) && !/\bmean(s|ing)?\b/.test(q)) return null;
    if (/\b(using|use|eating|taking|hogging|holding|on port|running|crashed|happened|leaking|growing)\b/.test(q)) return null; // a question about now, not about a word
    const g = GLOSSARY.find(([re]) => re.test(q));
    return g && { say: g[1] + '.', lines: (Array.isArray(g[2]) ? g[2] : [g[2]]).map((text) => ({ text })), acts: [], tone: '' };
  }

  // ---------- what's going on: the status, biggest first ----------
  function status(d, ctx, why) {
    const lv = level(d), m = d.mem, out = { lines: [], acts: [], tone: lv === 'ok' ? 'ok' : lv };
    const avail = m.freePct >= 0 ? m.total * m.freePct / 100 : m.total - m.used;
    const ml = d.forecast && d.forecast.minutesLeft;
    out.say = lv === 'bad' ? `Memory is critical: ${fmt(avail)} free of ${fmt(m.total)}.` : lv === 'warn' ? `Memory is getting tight: ${fmt(avail)} free of ${fmt(m.total)}.` : `Memory looks fine: ${fmt(avail)} free of ${fmt(m.total)}.`;
    if (ml != null) out.say += ` At this rate it runs out in about ${Math.round(ml)} min.`;
    const apps = (d.groups || []).filter((g) => !OTHER.test(g.name)).slice(0, 3);
    if (apps.length) out.lines.push({ text: `Using the most: ${apps.map((g) => `${g.name} ${fmt(g.rss)}`).join(', ')}.` });
    for (const s of leaking(d).slice(0, 2)) { out.lines.push({ text: `${s.name} is leaking memory.`, sub: s.trend.say }); if (s.managed) out.acts.push({ label: `Restart ${s.name}`, act: { do: 'restart', id: s.id, name: s.name } }); }
    for (const p of growing(d).filter((p) => !servers(d).some((s) => (s.pids || []).includes(p.pid))).slice(0, 1)) out.lines.push({ text: `${p.name} keeps growing (${fmt(p.rss)}).`, sub: p.trend && p.trend.say });
    const big = sessions(d).filter((c) => c.rss > 1.5 * GB).sort((a, b) => b.rss - a.rss)[0];
    if (big) { out.lines.push({ text: `A ${big.agent || 'Claude'} session in ${home(big.cwd)} holds ${fmt(big.rss)}.`, sub: big.agent ? 'Starting a fresh session gives it back.' : 'Type /compact in it to shrink it.' }); if (!big.agent) out.acts.push({ label: 'Copy /compact', act: { do: 'copy', text: '/compact' } }); }
    const io = m.swapIO, swapping = !!io && io.perSec >= SWAP_BUSY;
    if (swapping) out.lines.push({ text: `Memory is being moved to and from the disk: ${fmt(io.perSec)} a second over the last ${io.secs >= 55 ? 'minute' : `${io.secs} s`}.`, sub: 'The disk is much slower than memory, so this can make things feel slow. Closing something big helps.' });
    else if (m.swapUsed > m.total * 0.15) out.lines.push(parked(m));
    const cpu = d.cpu && d.cpu.avg;
    if (why && cpu >= 70) out.lines.push({ text: `The processor is ${cpu}% busy.`, sub: 'Programs are waiting their turn: that feels slow too, even with memory free.' });
    if ((d.orphans || []).length) { out.lines.push({ text: `${plural(d.orphans.length, 'leftover test process', 'leftover test processes')} still hold ${fmt(d.orphans.reduce((a, p) => a + p.rss, 0))}.` }); out.acts.push({ label: 'Stop leftovers', act: { do: 'free' } }); }
    if (why && lv === 'ok' && !(cpu >= 70) && !swapping && (io || m.swapUsed <= m.total * 0.15)) out.lines.push({ text: 'Memory isn\'t the problem right now.', sub: 'If it still feels slow, look at the processor on the Overview, or at what\'s busy under Apps & processes.' });
    if (lv !== 'ok' && !out.acts.some((a) => a.act.do === 'free')) out.acts.push({ label: 'Free memory now', act: { do: 'free' } });
    out.acts.push({ label: 'Apps & processes', act: { do: 'go', page: 'processes' } });
    return out;
  }

  // ---------- why is it slow? (lib/diagnose.js, loaded beside this file as /diagnose.js) ----------
  // The same result, as lines. Without it (a page newer than the server that sends it) the plain status answers.
  const DIAG = () => (typeof module !== 'undefined' && module.exports ? require('./diagnose.js') : root.Diagnose);
  function whySlow(d, ctx) {
    const D = DIAG(); if (!D) return status(d, ctx, true);
    const r = D.diagnose({ snap: d, hist: d.hist || [], events: ctx.events || d.changes || [] }), m = d.mem, lines = [];
    const and = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
    if (r.measured.length) lines.push({ text: `Measured: ${and(r.measured)}.` });
    const word = { likely: 'Likely cause: ', possible: 'Possible cause: ', unknown: '' }[r.cause.word], first = r.acts[0];
    lines.push({ text: word + r.cause.text, ...(first && first.note ? { sub: first.note } : {}) });
    if (r.notCause.length) lines.push({ text: `Not the cause: ${and(r.notCause)}.` });
    if (m.swapUsed > m.total * 0.15 && !(m.swapIO && m.swapIO.perSec >= SWAP_BUSY)) lines.push(parked(m));
    return { say: r.say, lines, acts: r.acts, tone: r.tone, why: true };
  }
  const parked = (m) => ({ text: `${fmt(m.swapUsed)} of memory is parked on the disk (swap).`, sub: m.swapIO ? 'It isn\'t being used now, so it isn\'t what slows things down. An app you haven\'t used for a while may be slow to come back.' : 'Brynfort can\'t tell yet whether it is being used: ask again in a minute.' });

  // ---------- what could go: biggest wins first ----------
  function closable(d) {
    const out = { say: '', lines: [], acts: [], tone: '' }, items = [];
    for (const s of leaking(d)) items.push({ mb: s.rss, text: `Restart ${s.name}: it's leaking (${fmt(s.rss)}).`, act: s.managed ? { label: `Restart ${s.name}`, act: { do: 'restart', id: s.id, name: s.name } } : null });
    for (const c of sessions(d).filter((c) => c.idleMin >= 60)) items.push({ mb: c.rss, text: `A ${c.agent || 'Claude'} session in ${home(c.cwd)}: idle ${c.idleMin >= 120 ? Math.round(c.idleMin / 60) + ' h' : c.idleMin + ' min'}, ${fmt(c.rss)}.`, sub: 'You can resume it later from Recent Claude sessions.', act: { label: 'Stop session', danger: true, act: { do: 'kill', pid: c.pid, name: `${c.agent || 'Claude'} session` } } });
    for (const c of sessions(d).filter((c) => c.idleMin < 60 && c.rss > 1.5 * GB && !c.agent)) items.push({ mb: c.rss / 2, text: `Compact the Claude session in ${home(c.cwd)} (${fmt(c.rss)}).`, act: { label: 'Copy /compact', act: { do: 'copy', text: '/compact' } } });
    // leftovers cost nothing to stop: ranked as if they freed twice as much
    if ((d.orphans || []).length) items.push({ mb: 2 * d.orphans.reduce((a, p) => a + p.rss, 0), text: `${plural(d.orphans.length, 'leftover test process', 'leftover test processes')} (${fmt(d.orphans.reduce((a, p) => a + p.rss, 0))}): nothing uses them.`, act: { label: 'Stop leftovers', act: { do: 'free' } } });
    const browser = (d.groups || []).find((g) => /chrome|brave|edge|arc|chromium/i.test(g.name) && g.rss > GB);
    if (browser && ctx_mac) items.push({ mb: browser.rss / 2, text: `Close tabs in ${browser.name} (${fmt(browser.rss)}).`, act: { label: 'Show tabs', act: { do: 'tabs' } } });
    for (const s of servers(d).filter((s) => s.running && !s.unsure && !(s.trend && s.trend.kind === 'leak')).sort((a, b) => b.rss - a.rss).slice(0, 2)) items.push({ mb: s.rss / 3, text: `Stop ${s.name} if you aren't using it (${fmt(s.rss)}).`, act: { label: `Stop ${s.name}`, danger: true, act: { do: 'stop', id: s.id, name: s.name } } });
    items.sort((a, b) => b.mb - a.mb);
    if (!items.length) { out.say = 'Nothing stands out to close.'; out.lines.push({ text: 'No leaks, idle sessions or leftovers. The biggest apps are under Apps & processes.' }); out.acts.push({ label: 'Apps & processes', act: { do: 'go', page: 'processes' } }); return out; }
    out.say = `${plural(Math.min(items.length, 5), 'thing')} you could close, biggest win first.`;
    for (const it of items.slice(0, 5)) { out.lines.push({ text: it.text, sub: it.sub }); if (it.act) out.acts.push(it.act); }
    return out;
  }
  let ctx_mac = true;

  // ---------- caches: one by name, or all of them ----------
  const COST = { safe: 'Safe to clear: it\'s rebuilt on its own and you hardly notice.', rebuild: 'Safe, but the next build or start is slower once while it\'s rebuilt.', download: 'Safe, but the next install downloads it again from the internet.', custom: 'A folder you added yourself: whatever uses it has to recreate it.' };
  function cacheAnswer(q, ctx) {
    const list = ctx.caches;
    if (!list) return { say: 'Brynfort is still measuring your caches.', lines: [{ text: 'Ask again in a moment, or open Disk & caches.' }], acts: [{ label: 'Caches', act: { do: 'go', page: 'caches' } }], tone: '' };
    const ws = words(q).filter((w) => w.length >= 3 && !STOP.has(w) && !/^caches?$/.test(w));
    const hit = list.filter((c) => ws.some((w) => `${c.kind} ${c.path} ${c.project}`.toLowerCase().includes(w)));
    if (hit.length) {
      const c = hit.sort((a, b) => b.size - a.size)[0], i = list.indexOf(c);
      return { say: c.advice ? `${c.kind}: ${c.advice.label}. ${c.advice.why}` : `${c.kind}: ${COST[c.cost] || COST.custom}`, tone: c.advice ? (c.advice.verdict === 'clear' ? 'ok' : 'warn') : c.cost === 'download' ? 'warn' : 'ok',
        lines: [{ text: c.what || '', sub: c.after ? `If you clear it: ${c.after}` : '' }, { text: `${fmt(c.size)} at ${home(c.path)}.` }].filter((l) => l.text),
        acts: [...(c.advice && c.advice.verdict === 'busy' ? [] : [{ label: `Clear ${fmt(c.size)}`, danger: true, act: { do: 'clear', i } }]), { label: 'All caches', act: { do: 'go', page: 'caches' } }] };
    }
    if (ws.length && /safe|clear|delete|remove/.test(q)) return { say: `Brynfort doesn't see a cache called "${ws.join(' ')}".`, lines: [{ text: 'Disk & caches lists every cache it found, with what clearing each one costs.' }], acts: [{ label: 'Caches', act: { do: 'go', page: 'caches' } }], tone: '' };
    const by = (k) => list.filter((c) => c.cost === k).reduce((a, c) => a + c.size, 0), tot = list.reduce((a, c) => a + c.size, 0);
    const rec = list.filter((c) => c.advice && c.advice.verdict === 'clear');
    return { say: `Your caches take ${fmt(tot)} of disk space, not memory.`, tone: '',
      lines: [...rec.slice(0, 5).map((c) => ({ text: `OK to clear: ${c.kind}${c.project === '~' ? '' : ` (${c.project})`}, ${fmt(c.size)}.`, sub: c.advice.why })),
        { text: `${fmt(by('safe'))} comes back on its own; ${fmt(by('rebuild'))} makes the next build slower once; ${fmt(by('download'))} would be downloaded again.` },
        { text: 'Clearing a cache only helps when the disk is getting full.', sub: (ctx.d && ctx.d.disk) ? `You have ${fmt(ctx.d.disk.avail)} free.` : '' }],
      acts: [{ label: 'Caches', act: { do: 'go', page: 'caches' } }] };
  }

  // ---------- leaks ----------
  function leaks(d) {
    const svs = servers(d).filter((s) => s.running && s.trend && ['leak', 'rising'].includes(s.trend.kind));
    const procs = growing(d).filter((p) => !svs.some((s) => (s.pids || []).includes(p.pid)));
    const calm = servers(d).filter((s) => s.running && s.trend && ['settled', 'bursty'].includes(s.trend.kind));
    if (!svs.length && !procs.length) return { say: 'Nothing is leaking.', tone: 'ok', lines: [{ text: calm.length ? `${calm.map((s) => s.name).join(', ')} grew earlier but ${calm.length > 1 ? 'have' : 'has'} levelled off or ${calm.length > 1 ? 'go' : 'goes'} up and down with work. That's normal.` : 'Memory across your servers and programs is steady.' }], acts: [] };
    const out = { say: '', lines: [], acts: [], tone: svs.some((s) => s.trend.kind === 'leak') ? 'bad' : 'warn' };
    const n = svs.filter((s) => s.trend.kind === 'leak').length;
    out.say = n ? `${n === 1 ? `${svs.find((s) => s.trend.kind === 'leak').name} is` : `${n} servers are`} leaking memory.` : 'Something is climbing, but that alone doesn\'t make it a leak.';
    for (const s of svs) { out.lines.push({ text: `${s.name}: ${fmt(s.rss)}`, sub: s.trend.say }); if (s.managed) out.acts.push({ label: `Restart ${s.name}`, act: { do: 'restart', id: s.id, name: s.name } }); }
    for (const p of procs.slice(0, 3)) { out.lines.push({ text: `${p.name}: ${fmt(p.rss)}`, sub: p.trend && p.trend.say }); out.acts.push({ label: `Stop ${p.name}`, danger: true, act: { do: 'kill', pid: p.pid, name: p.name } }); }
    return out;
  }

  // ---------- crashes ----------
  function crashes(d) {
    const ev = (d.events || []).filter((e) => e.kind !== 'restart').slice(0, 3);
    if (!ev.length) return { say: 'Nothing has crashed recently.', tone: 'ok', lines: [{ text: 'Brynfort records a session or server that disappears while memory is tight, and anything the system ends for memory.' }], acts: [] };
    const ago = (t) => { const m = Math.round((d.t - t) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
    const out = { say: ev[0].likely ? `${ev[0].title.replace(/ \(.*\)$/, '')} ${ago(ev[0].t)}, most likely because memory ran out.` : `${ev[0].title} ${ago(ev[0].t)}.`, lines: [], acts: [], tone: ev[0].likely ? 'bad' : 'warn' };
    for (const e of ev) out.lines.push({ text: `${e.title}, ${ago(e.t)}`, sub: [e.why && e.why.summary, e.why && e.why.advice && e.why.advice[0]].filter(Boolean).join(' · ') || e.reason || '' });
    out.acts.push({ label: 'What crashed', act: { do: 'go', page: 'agents' } });
    return out;
  }

  // ---------- one port ----------
  function port(n, d) {
    const lp = (d.ports || []).find((x) => x.port === n);
    const p = (d.top || []).find((x) => (x.ports || []).map(String).includes(String(n))) || (lp && { pid: lp.pid, name: lp.name, group: lp.group, rss: lp.rss, command: lp.dir ? home(lp.dir) : '' });
    const s = servers(d).find((x) => x.port === n || (x.ports || []).includes(n));
    if (!p && !s) return { say: `Nothing Brynfort can see is listening on port ${n}.`, tone: '', lines: [{ text: 'It only sees programs you run yourself, plus the biggest ones.' }], acts: d.ports ? [{ label: 'All ports', act: { do: 'go', page: 'ports' } }] : [] };
    const out = { say: s ? `${s.name} is on port ${n}.` : `${p.name} is on port ${n}.`, tone: '', lines: [], acts: [] };
    if (s) { out.lines.push({ text: `${fmt(s.rss)}${s.cwd ? ` · ${home(s.cwd)}` : ''}`, sub: s.trend && s.trend.say }); if (s.managed) out.acts.push({ label: 'Restart', act: { do: 'restart', id: s.id, name: s.name } }); out.acts.push({ label: 'Stop', danger: true, act: { do: 'stop', id: s.id, name: s.name } }); }
    else { out.lines.push({ text: `PID ${p.pid} · ${p.group} · ${fmt(p.rss)}`, sub: p.command }); out.acts.push({ label: 'Stop', danger: true, act: { do: 'kill', pid: p.pid, name: p.name } }); }
    out.acts.push({ label: `Open localhost:${n}`, act: { do: 'open', url: `http://localhost:${n}` } });
    if (d.ports) out.acts.push({ label: 'All ports', act: { do: 'go', page: 'ports' } });
    return out;
  }

  // ---------- start / stop / restart by name ----------
  const score = (name, ws, exact = []) => { const n = name.toLowerCase(), ex = exact.map((e) => String(e || '').toLowerCase());
    return ws.reduce((a, w) => a + (ex.includes(w) ? 10 * w.length : n.includes(w) ? w.length : 0), 0); };
  function command(verb, rest, d) {
    const ws = words(rest).filter((w) => !STOP.has(w) && w.length >= 2);
    if (!ws.length) return null;
    if (verb === 'start') {
      const phrase = rest.toLowerCase().replace(/^(the|my)\s+/, '').replace(/\s+(profile|servers?)$/, '').trim();
      const prof = (d.profiles || []).map((p) => [p.name.toLowerCase() === phrase ? 1000 : score(p.name, ws), p]).sort((a, b) => b[0] - a[0])[0];
      const sv = servers(d).filter((s) => !s.detected).map((s) => [score(`${s.name} ${s.label || ''} ${s.id}`, ws, [s.label, s.id]), s]).sort((a, b) => b[0] - a[0])[0];
      if (prof && prof[0] > 0 && (!sv || prof[0] > sv[0])) return { say: `Start the "${prof[1].name}" profile?`, lines: [{ text: prof[1].services.length ? `Starts ${prof[1].services.join(', ')} one at a time, and stops the servers not in it.` : 'Stops all your servers.' }], acts: [{ label: `Start ${prof[1].name}`, act: { do: 'profile', id: prof[1].id, name: prof[1].name } }], tone: '' };
      if (sv && sv[0] > 0) return sv[1].running ? { say: `${sv[1].name} is already running.`, lines: [{ text: fmt(sv[1].rss) }], acts: [{ label: 'Restart', act: { do: 'restart', id: sv[1].id, name: sv[1].name } }], tone: 'ok' }
        : { say: `Start ${sv[1].name}?`, lines: [{ text: sv[1].capMb ? `With a ${sv[1].capMb} MB limit. Brynfort checks first that it fits in the memory you have.` : 'Brynfort checks first that it fits in the memory you have.' }], acts: [{ label: `Start ${sv[1].name}`, act: { do: 'start', id: sv[1].id, name: sv[1].name } }], tone: '' };
      return { say: `Brynfort doesn't have a saved server or profile called "${ws.join(' ')}".`, lines: [{ text: 'Servers you start yourself show up on the Servers page; Save one there and Brynfort can start it.' }], acts: [{ label: 'Servers', act: { do: 'go', page: 'servers' } }], tone: '' };
    }
    const sv = servers(d).filter((s) => s.running).map((s) => [score(`${s.name} ${s.label || ''}`, ws, [s.label, s.id]), s]).sort((a, b) => b[0] - a[0])[0];
    if (sv && sv[0] > 0) {
      const s = sv[1];
      if (verb === 'restart') return s.managed ? { say: `Restart ${s.name}?`, lines: [{ text: `${fmt(s.rss)} now. Restarting gives back what it has built up.` }], acts: [{ label: `Restart ${s.name}`, act: { do: 'restart', id: s.id, name: s.name } }], tone: '' }
        : { say: `Brynfort didn't start ${s.name}, so it can't restart it.`, lines: [{ text: 'Stop it, then start it again where you started it, or Save it on the Servers page so Brynfort can.' }], acts: [{ label: 'Stop', danger: true, act: { do: 'stop', id: s.id, name: s.name } }], tone: '' };
      return { say: `Stop ${s.name}?`, lines: [{ text: `Gives back ${fmt(s.rss)}.` }], acts: [{ label: `Stop ${s.name}`, danger: true, act: { do: 'stop', id: s.id, name: s.name } }], tone: '' };
    }
    if (verb !== 'restart') {
      const g = (d.groups || []).filter((x) => !OTHER.test(x.name)).map((x) => [score(x.name, ws), x]).sort((a, b) => b[0] - a[0])[0];
      const p = (d.top || []).filter((x) => x.mine).map((x) => [score(x.name, ws), x]).sort((a, b) => b[0] - a[0] || b[1].rss - a[1].rss)[0];
      if (p && p[0] > 0) return { say: `Stop ${p[1].name}?`, lines: [{ text: `PID ${p[1].pid} · ${fmt(p[1].rss)}${g && g[0] > 0 && g[1].count > 1 ? ` · one of ${g[1].count} ${g[1].name} processes (${fmt(g[1].rss)} in all)` : ''}`, sub: 'Stop asks it to quit, so it can save its work.' }], acts: [{ label: `Stop ${p[1].name}`, danger: true, act: { do: 'kill', pid: p[1].pid, name: p[1].name } }, { label: 'Apps & processes', act: { do: 'go', page: 'processes' } }], tone: '' };
    }
    return { say: `Nothing running matches "${ws.join(' ')}".`, lines: [], acts: [{ label: 'Apps & processes', act: { do: 'go', page: 'processes' } }], tone: '' };
  }

  // ---------- one app, by name ----------
  function app(q, d) {
    const ws = words(q).filter((w) => w.length >= 3 && !STOP.has(w));
    if (!ws.length) return null;
    const g = (d.groups || []).map((x) => [score(x.name, ws), x]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0] || b[1].rss - a[1].rss)[0];
    const p = (d.top || []).map((x) => [score(x.name, ws), x]).filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0] || b[1].rss - a[1].rss)[0];
    if (!g && !p) return null;
    const share = (b) => Math.round(100 * b / d.mem.total);
    if (g && (!p || g[0] >= p[0])) {
      const x = g[1], tops = (d.top || []).filter((t) => t.group === x.name).slice(0, 3);
      const out = { say: `${x.name} is using ${fmt(x.rss)}, ${share(x.rss)}% of your memory.`, lines: [], acts: [], tone: share(x.rss) > 40 ? 'warn' : '' };
      if (x.count > 1) out.lines.push({ text: `Across ${plural(x.count, 'process', 'processes')}${tops.length ? `; the biggest: ${tops.map((t) => `${t.name} ${fmt(t.rss)}`).join(', ')}` : ''}.` });
      const t = tops.find((t) => t.trend && ['leak', 'rising'].includes(t.trend.kind) && !isAgent(t));
      if (t) out.lines.push({ text: `${t.name} is ${t.trend.kind === 'leak' ? 'leaking' : 'rising'}.`, sub: t.trend.say });
      if (/chrome|brave|edge|arc|chromium/i.test(x.name) && ctx_mac) out.acts.push({ label: 'Show tabs', act: { do: 'tabs' } });
      if (/^Claude Code$/.test(x.name)) out.acts.push({ label: 'Coding agents', act: { do: 'go', page: 'agents' } });
      out.acts.push({ label: 'Apps & processes', act: { do: 'go', page: 'processes' } });
      return out;
    }
    const x = p[1];
    return { say: `${x.name} is using ${fmt(x.rss)}.`, tone: '', lines: [{ text: `PID ${x.pid} · ${x.group}${x.ports && x.ports.length ? ` · port ${x.ports.join(', ')}` : ''}`, sub: x.trend && !isAgent(x) ? x.trend.say : '' }],
      acts: x.mine ? [{ label: `Stop ${x.name}`, danger: true, act: { do: 'kill', pid: x.pid, name: x.name } }, { label: 'Memory chart', act: { do: 'hist', pid: x.pid } }] : [{ label: 'Memory chart', act: { do: 'hist', pid: x.pid } }] };
  }

  // ---------- the pages, by what they're about ----------
  function disk(d, ctx) {
    const k = d.disk, lv = k.avail < 10 * GB ? 'bad' : k.avail < 25 * GB ? 'warn' : 'ok';
    const tot = ctx.caches ? ctx.caches.reduce((a, c) => a + c.size, 0) : null;
    return { say: `${fmt(k.avail)} free of ${fmt(k.total)}.`, tone: lv,
      lines: [{ text: lv === 'ok' ? 'Plenty, including room for the system to move memory onto the disk when memory is full.' : 'Getting low: the system needs free disk to move memory onto when memory is full.' },
        ...(tot ? [{ text: `Caches take ${fmt(tot)} of it.`, sub: 'Clearing them frees disk, not memory.' }] : [])],
      acts: [{ label: 'See what uses it', act: { do: 'go', page: 'disk' } }, ...(tot ? [{ label: 'Caches', act: { do: 'go', page: 'caches' } }] : [])] };
  }
  function security(ctx) {
    const n = ctx.secTotal;
    if (n == null) return { say: 'Brynfort hasn\'t checked yet.', tone: '', lines: [{ text: 'A scan looks at what starts by itself, what\'s running, and what a bad link leaves behind. Nothing changes until you choose.' }], acts: [{ label: 'Scan now', act: { do: 'scan' } }] };
    return n ? { say: `${plural(n, 'thing')} to look at.`, tone: 'warn', lines: [{ text: 'Each one says why it was flagged and what to do. Nothing has been changed.' }], acts: [{ label: 'Security', act: { do: 'go', page: 'security' } }] }
      : { say: 'Nothing suspicious found.', tone: 'ok', lines: [{ text: 'From the last scan of what starts by itself, running programs and what a bad link leaves behind.' }], acts: [{ label: 'Scan again', act: { do: 'scan' } }] };
  }
  function agents(d) {
    const all = sessions(d);
    if (!all.length) return { say: 'No coding agent sessions are running.', tone: '', lines: [], acts: [{ label: 'Recent sessions', act: { do: 'go', page: 'agents' } }] };
    const tot = all.reduce((a, c) => a + c.rss, 0), big = [...all].sort((a, b) => b.rss - a.rss)[0];
    return { say: `${plural(all.length, 'session')} using ${fmt(tot)}.`, tone: big.rss > 2 * GB ? 'warn' : '',
      lines: all.sort((a, b) => b.rss - a.rss).slice(0, 4).map((c) => ({ text: `${c.agent || 'Claude'} in ${home(c.cwd)}: ${fmt(c.rss)}`, sub: c.idleMin >= 30 ? `idle ${c.idleMin >= 120 ? Math.round(c.idleMin / 60) + ' h' : c.idleMin + ' min'}` : 'active' })),
      acts: [...(big.rss > 1.5 * GB && !big.agent ? [{ label: 'Copy /compact', act: { do: 'copy', text: '/compact' } }] : []), { label: 'Coding agents', act: { do: 'go', page: 'agents' } }] };
  }
  // the network right now (per app lives on the Network page: it takes a second to measure)
  function network(d) {
    const n = d.net, r = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB/s` : b >= 1e3 ? `${Math.round(b / 1e3)} KB/s` : `${Math.round(b)} B/s`);
    return { say: n.down > 2e6 || n.up > 1e6 ? `Busy: downloading ${r(n.down)}, uploading ${r(n.up)}.` : `Quiet: downloading ${r(n.down)}, uploading ${r(n.up)}.`, tone: '',
      lines: [{ text: 'Which apps use it, and who is connected to your dev servers, is on the Network page.' }], acts: [{ label: 'Network', act: { do: 'go', page: 'network' } }] };
  }
  // Java apps (d.jvms, lib/jvm.js): the one that needs a look first, then the rest in a line each
  function jvm(q, d) {
    const list = d.jvms || [], acts = [{ label: 'Java', act: { do: 'go', page: 'servers' } }];
    if (!list.length) return { say: 'No Java program was found running.', tone: '', lines: [{ text: 'When a Spring Boot app, Gradle or anything else on a JVM runs, Brynfort shows its heap, garbage collection and threads on the Servers page.' }], acts };
    const order = (j) => ({ bad: 0, warn: 1, ok: 2 })[j.lv] ?? 3, sorted = [...list].sort((a, b) => order(a) - order(b) || b.rss - a.rss), top = sorted[0];
    const lines = [...top.notes, ...top.tips].map((text) => ({ text }));
    if (/xmx|more than|outside|off.?heap|so much/.test(q)) {
      const j = list.filter((x) => !x.unread).sort((a, b) => b.rss - a.rss)[0];
      if (j) lines.unshift({ text: `-Xmx limits only the heap. ${j.name} uses ${fmt(j.rss)} in all: ${fmt(j.heap.committed)} heap and ${fmt(j.offHeap || 0)} outside it, for classes (metaspace ${fmt(j.meta.committed)}), the stacks of ${j.threads.live} threads, compiled code and buffers. Expect a Java app to use 1.3–2× its heap.` });
    }
    for (const j of sorted.slice(1, 4)) lines.push({ text: `${j.name}: ${j.say}` });
    if (top.saved && top.lv === 'bad') acts.unshift({ label: `Restart ${top.name}`, act: { do: 'restart', id: top.server, name: top.name } });
    return { say: `${list.length > 1 ? `${top.name}: ` : ''}${top.say}`, tone: top.lv === 'ok' ? 'ok' : top.lv, lines, acts };
  }
  // a stack's card from the Stacks page (ctx.stacks, lib/stacks/): its sentence and what it found
  const STACK_WORDS = [['kube', /kubernetes|\bk8s\b|\bpods?\b|kubectl|minikube|\bk3d\b|oomkilled/], ['docker', /docker|containers?|orbstack|colima|podman/],
    ['localai', /ollama|llama|lm studio|\bmlx\b|\bllms?\b|local (ai|models?)|ai models?/], ['python', /python|jupyter|notebook|kernels?|pytest|pytorch|\btorch\b|\bml\b|training/], ['mobile', /simulators?|emulators?|xcode|android|\bios\b|gradle daemon/],
    ['gorust', /\brust\b|cargo|rust-analyzer|golang|\bgo (build|test|modules?)\b|gopls|clangd|c\+\+/]];
  function stack(id, ctx) {
    const v = ctx && ctx.stacks, c = v && [...v.cards, ...(v.others || [])].find((x) => x.id === id);
    const acts = [{ label: 'Stacks', act: { do: 'go', page: 'stacks' } }];
    if (!v) return { say: 'Opening Stacks: Brynfort looks at your tools there.', lines: [], acts, tone: '', auto: { do: 'go', page: 'stacks' } };
    if (!c || !c.items) return { say: c && !c.found ? `Brynfort didn't find ${c.name} on this computer.` : 'That stack is hidden.', lines: [{ text: 'Choose which stacks show in Settings → Stacks.' }], acts: [...acts, { label: 'Settings', act: { do: 'settings' } }], tone: '' };
    return { say: c.say, tone: c.lv === 'ok' ? 'ok' : c.lv || '', lines: c.items.filter((i) => !i.quiet).slice(0, 5).map((i) => ({ text: i.text, sub: i.sub })), acts };
  }
  // "how much memory should Docker get?", "best practices for Postgres on 8 GB" → the tips of lib/guide/, as the Stacks page has them
  const GUIDES = [['kube', 'Kubernetes', /kubernetes|\bk8s\b|\bpods?\b|minikube|\bk3d\b|kubectl/], ['docker', 'Docker', /docker|containers?|colima|orbstack|podman/], ['java', 'Java', /\bjava\b|\bjvm\b|\bxmx\b|\bheap\b|gradle|spring/], ['node', 'JavaScript & Node', /\bnode(\.?js)?\b|javascript|typescript|next\.?js|\bvite(st)?\b|\bjest\b|turborepo|old-space/], ['postgres', 'Postgres', /postgres|\bpg\b|shared_buffers|work_mem/], ['redis', 'Redis', /redis|valkey|maxmemory/], ['localai', 'local AI models', /ollama|llama|lm studio|\bmlx\b|\bllms?\b|local (ai|models?)|ai models?/], ['python', 'Python', /python|jupyter|notebook|pytest|pytorch|\btorch\b/],
    ['mobile', 'iOS & Android', /simulators?|emulators?|xcode|android|\bios\b/], ['gorust', 'Go, Rust & C++', /\brust\b|cargo|golang|gopls|\bgo (build|test|modules?|programs?)\b|clangd|c\+\+/], ['mysql', 'MySQL', /mysql|innodb/], ['mariadb', 'MariaDB', /mariadb/], ['mongodb', 'MongoDB', /mongo(db)?\b|wiredtiger/]];
  const WANTS_GUIDE = /best (practi[cs]es?|settings?|way|config\w*)|(good|smart) (settings?|habits?|practi[cs]es?)|how (much|many) .*\bshould\b|should .*\b(give|get|have|set|allow)\b|recommend|\btun(e|ing)\b|optimi[sz]e|\b(on|for|with) (a |an |my )?\d+ ?gb\b/;
  function advice(q, ctx) {
    const hit = GUIDES.find(([, , re]) => re.test(q)), acts = [{ label: 'Stacks', act: { do: 'go', page: 'stacks' } }]; if (!hit) return null;
    const [id, name] = hit, dbs = (ctx && ctx.dbs) || {}, g = !['postgres', 'redis', 'mysql', 'mariadb', 'mongodb'].includes(id) ? ((ctx && ctx.stacks && [...ctx.stacks.cards].find((c) => c.id === id)) || {}).guide : (dbs[id] || (dbs.more || {})[id] || {}).guide;
    if (!g) return { say: `Smart settings for ${name} are in its row on Stacks.`, lines: [], acts, tone: '' };
    const l = [...g.tips.filter((t) => t.ok === false), ...g.tips.filter((t) => t.ok == null)].slice(0, 4);
    return { say: `${g.title}: ${name}.`, tone: '', lines: [...(l.length ? l : g.tips.slice(0, 4)).map((t) => ({ text: t.text, sub: t.sub + (t.now ? ` Here now: ${t.now}.` : '') })), { text: 'All tips, with settings to copy, are in its row on Stacks.' }], acts };
  }
  // the weekly report (d.week, lib/weekly.js): already in words, so it is passed through
  function week(d) {
    const w = d.week, acts = [{ label: 'History', act: { do: 'go', page: 'history' } }];
    if (!w || !w.days) return { say: 'No week to report yet.', tone: '', lines: [{ text: 'Brynfort keeps a short log of each day: how long memory was tight, crashes, and what the guard held back. The report fills in from today.' }], acts };
    return { say: w.say, tone: w.crashes ? 'bad' : w.tightMin >= 1 ? '' : 'ok', lines: w.lines.map((text) => ({ text })), acts };
  }
  // what agents' commands really needed (d.costs, measured by the server), and whether one fits now
  function costs(q, d) {
    const list = d.costs || [], avail = availOf(d), crit = (d.thresholds || {}).criticalFreePct ?? 12;
    const after = (c) => (100 * (avail - c.mb * MB)) / d.mem.total, fits = (c) => c.mb < 150 || after(c) >= crit;
    const acts = [{ label: 'What commands cost', act: { do: 'go', page: 'history' } }];
    if (!list.length) return { say: 'Nothing measured yet.', tone: '', lines: [{ text: 'When a coding agent runs a build, a test run or a server, Brynfort follows it and notes the most memory it needed. From then on the guard goes by that, per project.' }], acts };
    const one = [...list].sort((a, b) => b.key.length - a.key.length).find((c) => q.includes(c.key.toLowerCase()))
      || list.find((c) => q.split(/\s+/).some((w) => w.length > 2 && c.key.toLowerCase().split(' ').slice(0, 2).includes(w) && !/^(run|test|npm|npx|the|can|now|does)$/.test(w)));
    const line = (c) => ({ text: `${c.key}${c.where ? ` in ${c.where}` : ''}: up to ${fmt(c.mb * MB)}`, sub: fits(c) ? 'fits now' : `wouldn't fit now: about ${Math.max(0, Math.round(after(c)))}% would be left` });
    if (one) {
      const ok = fits(one);
      return { say: `${one.key} needed up to ${fmt(one.mb * MB)}${one.runs > 1 ? ` (usually ${fmt(one.typical * MB)}, ${one.runs} runs)` : ' the one time Brynfort saw it'}. ${ok ? `With ${fmt(avail)} available, it fits now.` : `With ${fmt(avail)} available, it would leave about ${Math.max(0, Math.round(after(one)))}% free: make room first.`}`,
        tone: ok ? 'ok' : 'bad', lines: list.filter((c) => c !== one && c.key === one.key).map(line), acts: ok ? acts : [{ label: 'What can I close?', act: { do: 'ask', q: 'What can I close?' } }, ...acts] };
    }
    const bad = list.filter((c) => !fits(c));
    return { say: `${plural(list.length, 'command')} measured${bad.length ? `; ${bad.length} wouldn't fit right now` : ', and all of them fit right now'}.`, tone: bad.length ? 'warn' : '', lines: list.slice(0, 5).map(line), acts };
  }
  function serverList(d) {
    const run = servers(d).filter((s) => s.running);
    if (!run.length) return { say: 'No dev servers are running.', tone: '', lines: [], acts: [{ label: 'Servers', act: { do: 'go', page: 'servers' } }] };
    const KIND = { leak: 'leaking', rising: 'rising', settled: 'levelled off', bursty: 'up and down with work', flat: 'steady', new: 'just started' };
    return { say: `${plural(run.length, 'server')} running, using ${fmt(run.reduce((a, s) => a + s.rss, 0))}.`, tone: leaking(d).length ? 'bad' : '',
      lines: run.map((s) => ({ text: `${s.name}${s.port ? ` on :${s.port}` : ''}: ${fmt(s.rss)}${s.trend ? `, ${KIND[s.trend.kind]}` : ''}` })),
      acts: [{ label: 'Servers', act: { do: 'go', page: 'servers' } }] };
  }

  const PAGES = { stacks: /stacks?|tech|tools|docker|databases?|containers?|postgres|redis/, overview: /overview|home|dashboard/, servers: /servers?/, ports: /ports?/, network: /network|internet|wi-?fi|bandwidth|traffic/, agents: /agents?|sessions?|claude/, disk: /disk|storage/, caches: /caches?/, security: /security/, processes: /process(es)?|apps?/, history: /history|timeline|log|learned|learning|suggestions?/ };
  const PAGE_NAMES = { processes: 'Apps & processes', servers: 'Servers & ports', disk: 'Disk & caches' }; // ports and caches are cards there (index.html MOVED)
  // nothing matched: the page shows the questions it can answer (catalog) under this
  const HELP = { say: 'Brynfort can\'t answer that one. Pick one of the questions below.', tone: '', lines: [], acts: [], help: true };

  function answer(question, ctx) {
    const q = String(question || '').toLowerCase().replace(/[’']/g, '\'').replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '');
    if (!q) return null;
    const d = ctx && ctx.d; if (!d || !d.mem) return { say: 'Brynfort is still taking its first readings.', lines: [], acts: [], tone: '' };
    ctx_mac = ctx.mac !== false;
    let m;
    if (/^(help|\?|what can (you|i) ask)/.test(q)) return HELP;
    const g = glossary(q); if (g) return g;
    if ((m = q.match(/\bport\s*(\d{2,5})\b|localhost:(\d{2,5})|^:?(\d{4,5})$/))) return port(+(m[1] || m[2] || m[3]), d);
    if ((m = q.match(/^(?:go to|open|show( me)?|take me to)\s+(?:the\s+)?(\w+)(?: page)?$/)) && Object.keys(PAGES).find((k) => PAGES[k].test(m[2]))) {
      const k = Object.keys(PAGES).find((p) => PAGES[p].test(m[2])); return { say: `Opening ${PAGE_NAMES[k] || cap(k)}.`, lines: [], acts: [{ label: 'Open', act: { do: 'go', page: k } }], tone: '', auto: { do: 'go', page: k } };
    }
    if (/^(open )?settings$/.test(q)) return { say: 'Opening Settings.', lines: [], acts: [{ label: 'Settings', act: { do: 'settings' } }], tone: '', auto: { do: 'settings' } };
    if (WANTS_GUIDE.test(q)) { const r = advice(q, ctx); if (r) return r; }
    if (/\bcommands? (cost|need)|what (do|does|did) (my |the )?(commands?|builds?|tests?) (cost|need)|heaviest (commands?|builds?)|how much (memory |ram )?(does|did|will|would) .+ need|^can i (run|build|test)\b|\bcosts?\b/.test(q)) return costs(q, d);
    if (/\bweek(ly)?\b|how was my (day|week)|\breport\b/.test(q)) return week(d);
    if ((m = q.match(/^(start|launch|run|boot|spin up)\s+(.+)/))) { const r = command('start', m[2], d); if (r) return r; }
    if ((m = q.match(/^(restart|reboot|reload)\s+(.+)/))) { const r = command('restart', m[2], d); if (r) return r; }
    if ((m = q.match(/^(stop|kill|quit|end|shut down)\s+(.+)/)) && !/^(what|which|some|something)\b/.test(m[2])) { const r = command('stop', m[2], d); if (r) return r; }
    if (/\bcaches?\b|safe to (clear|delete|remove)|can i (clear|delete|remove)|\b(clear|delete|remove)\b/.test(q)) return cacheAnswer(q, ctx);
    { const hit = STACK_WORDS.find(([, re]) => re.test(q)); if (hit && !/\b(port|cache|clear|delete)\b/.test(q) && !(hit[0] === 'docker' && !(ctx && ctx.stacks) && /databases?/.test(q))) return stack(hit[0], ctx); }
    if (/\bjava\b|\bjvm\b|\bheap\b|garbage|\bgc\b|\bthreads?\b|\bxmx\b|outofmemory/.test(q)) return jvm(q, d);
    if (/\bleak|\bgrowing\b|\bgrow(s|n)?\b|\bclimb/.test(q)) return leaks(d);
    if (/crash|died|\bkilled\b|disappear|what happened|went wrong|\bquit on me/.test(q)) return crashes(d);
    if ((m = q.match(/^how much (?:memory |ram )?(?:is|are|does) (.+?) (?:using|use|take|taking|holding)$/)) && !/^(my |the )?(mac|computer|system|everything)$/.test(m[1])) { const r = app(m[1], d); if (r) return r; }
    if (/\bclose\b|free (up )?(some )?(memory|ram|space)?|what can i (stop|close|quit|kill)|make (some )?room|reclaim|get (memory|ram) back/.test(q)) return closable(d);
    if (/slow|lag|sluggish|freez|beach ?ball|\bhang|\bstuck\b|tight|pressure|swap|why .*(memory|ram|fan|hot)|(using|eating|hogging|taking|holding) (the most |all |my |so much )?(memory|ram)|what.*(using|eating|hogging).*(memory|ram)|^status|how('s| is) (my |the )?(mac|computer|machine|memory|ram|system)|health|^memory$|^ram$|how much (memory|ram)/.test(q))
      return /slow|lag|sluggish|freez|beach|hang|stuck|fan|hot/.test(q) ? whySlow(d, ctx) : status(d, ctx, false);
    if (/\b(network|internet|bandwidth|wi-?fi|download(ing)?|upload(ing)?|traffic)\b/.test(q) && d.net) return network(d);
    if (/\bdisk\b|storage|\bspace\b|\bfull\b|\bssd\b/.test(q)) return disk(d, ctx);
    if (/secur|malware|virus|hack|suspicious|threat|\bscan\b|infected|bad link|(is|am) (my (mac|computer|machine)|i) safe/.test(q)) return security(ctx);
    if (/\bclaude\b|\bagents?\b|\bcodex\b|\bgemini\b|\bsessions?\b|compact/.test(q) && !/how much is claude/.test(q)) return agents(d);
    if (/\bservers?\b|\bprofiles?\b|what'?s running/.test(q)) return serverList(d);
    return app(q, d) || HELP;
  }

  // shown before anything is typed: picked from what's going on, then the usual questions
  function suggestions(ctx) {
    const d = ctx && ctx.d, out = [];
    if (d && d.mem) {
      const lv = level(d);
      if (lv !== 'ok') out.push('Why is memory tight?', 'What can I close?');
      if (leaking(d).length || growing(d).length) out.push('What is leaking?');
      if ((d.events || []).some((e) => e.likely && d.t - e.t < 24 * 3600e3)) out.push('What crashed?');
      if (d.disk && d.disk.avail < 25 * GB) out.push('Which caches can I clear?');
    }
    for (const s of ['Why is my Mac slow?', 'What can I close?', 'Is it safe to clear the npm cache?', 'What is swap?', 'What is on port 3000?']) if (!out.includes(s)) out.push(s);
    return out.slice(0, 5);
  }

  // every kind of question Brynfort answers, grouped by topic and filled in with this machine's own servers, caches
  // and ports, so the person picks from what works instead of guessing. Each one gets a real answer (tested).
  function catalog(ctx) {
    const d = (ctx && ctx.d) || {}, run = servers(d).filter((s) => s.running), out = [];
    const add = (topic, qs) => { const list = [...new Set(qs.filter(Boolean))]; if (list.length) out.push({ topic, qs: list }); };
    const short = (s) => s.name.replace(/ \(.*\)$/, '') || s.label; // "shop-web (Next.js)" → "shop-web"
    add('Memory', ['Why is my Mac slow?', 'What can I close?', 'What is leaking?', 'What crashed?', 'How was my week?', 'How much memory is Chrome using?']);
    add('Servers', ['Which servers are running?',
      ...run.filter((s) => s.managed).slice(0, 2).map((s) => `Restart ${short(s)}`),
      ...servers(d).filter((s) => !s.running && !s.detected).slice(0, 1).map((s) => `Start ${short(s)}`),
      ...(d.profiles || []).filter((p) => p.services && p.services.length).slice(0, 2).map((p) => `Start ${p.name}`),
      ...[...new Set(run.flatMap((s) => (s.ports && s.ports.length ? s.ports : s.port ? [s.port] : [])))].slice(0, 2).map((n) => `What is on port ${n}?`)]);
    const big = ((ctx && ctx.caches) || []).slice().sort((a, b) => b.size - a.size).slice(0, 2);
    add('Disk and caches', ['How much disk space do I have?', 'Which caches can I clear?', ...big.map((c) => `Is it safe to clear ${c.kind.replace(/ caches?$/i, '').replace(/ \(.*\)$/, '')}?`)]);
    if (d && d.net) add('Network', ['What is using my network?']);
    add('Your stacks', ['How is Docker doing?', 'How much memory should Docker get?', 'What are smart settings for Postgres?', 'Are my Kubernetes pods OK?', 'What are my Jupyter kernels using?', 'Which simulators are running?', 'How much is rust-analyzer using?']);
    if (d && (d.jvms || []).length) add('Java', ['How is my Java heap?', 'Why does my Java app use more than -Xmx?']);
    add('Coding agents', ['How are my coding agent sessions?', 'What do my commands cost?', ...((d && d.costs || []).length ? [`Can I run ${d.costs[0].key} now?`] : []), 'What does /compact do?']);
    add('Security', ['Is my Mac safe?']);
    add('What does it mean?', ['What is swap?', 'What is squeezed to fit?', 'What is kept by the system?', 'What is ready to reuse?', 'What is a cache?', 'What is a memory leak?', 'What is the guard?']);
    return out;
  }
  // the catalog questions that share a word with what's typed (for "related" under an answer, and after HELP)
  const FILLER = new Set('the what whats how are can does for and you its this that with which who why when where much many is my me'.split(' '));
  function related(q, ctx, max = 6) {
    // verbs like "restart" or "clear" are what someone looks for here, so only the filler words are ignored
    const ws = words(q).filter((w) => w.length >= 3 && !FILLER.has(w));
    const all = catalog(ctx).flatMap((g) => g.qs);
    if (!ws.length) return [];
    return all.map((x) => [ws.reduce((a, w) => a + (x.toLowerCase().includes(w) ? 1 : 0), 0), x]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, max).map(([, x]) => x);
  }

  const api = { SWAP_BUSY, answer, suggestions, catalog, related, GLOSSARY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ask = api;
})(typeof self !== 'undefined' ? self : this);
