// "Why is it slow?": a few plain rules over what Brynfort already measured. Pure: no I/O, nothing sent, nothing run.
// The page (served at /diagnose.js) and lib/ask.js use the same code. Tests: test/diagnose.test.js.
//
// diagnose({ snap, hist, events }) → { say, since?, measured: [..], cause: { word: 'likely'|'possible'|'unknown', text },
//                                      notCause: [..], acts: [{ label, act, danger?, gives?, cpu?, about? }], tone }
//   snap: what /api/stats sends · hist: [{ t, mem, cpu, press, avail, io? }], a reading every 5 s, oldest first
//   events: lib/observe.js [{ t, k, id, name, mb? }], or nothing: when a program started is then read from its age
// measured and notCause are pieces of a sentence. Words: measured = read directly · likely = a symptom, and a cause that
// fits it in time and size · possible = only one of the two · unknown = no rule fits, which is a valid answer.
// The rules, most direct first:
//   memory   little is free AND memory is really moving to and from the disk (little free alone slows nothing)
//   cpu      the processor was busy for two minutes
//   swap     memory is moving to and from the disk with enough free: often one app coming back
//   java     a Java app is out of heap and spends its time cleaning up
//   disk     the disk is almost full
//   core     one program keeps a whole processor core busy
//   low      little is free, but nothing shows that it slows anything: said, never called the cause (new: only since a moment)
//
// check({ before, after, at, act }) → { word: 'helped'|'no'|'unsure', say }: what changed after someone pressed a button.
(function (root) {
  const MB = 2 ** 20, GB = 2 ** 30, MIN = 60000;
  const SWAP_BUSY = MB;       // bytes a second to and from the disk that a person can notice (the same number as in lib/ask.js)
  const CPU_BUSY = 70, CPU_CALM = 50, DISK_LOW = 10 * GB, DISK_FINE = 25 * GB;
  const HELD = 2 * MIN;       // shorter than this is a moment, not a reason
  const LOOKBACK = 25 * MIN;  // what started longer than this before it began isn't blamed for it
  const GAP = 35000;          // readings further apart than this: asleep or off in between
  const BIG = 300 * MB;

  const fmt = (b) => (b >= GB ? `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1).replace(/\.0$/, '')} GB` : `${Math.max(0, Math.round(b / MB))} MB`);
  // names come from other programs: one short line of plain characters. The page still escapes them.
  const nameOf = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 60) || 'A program';
  const num = (x) => (Number.isFinite(x) ? x : null);
  const arr = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
  const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const secsOf = (e) => { const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(e || '').trim()); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + +m[3] * 60 + +m[4] : null; };

  const AGENT = /^(Claude Code|Other AI agents)$/, OTHER = / \+ other apps$/;
  const KEEP = /postgres|redis|valkey|mysql|maria|mongo|database|docker|container|\bVMs?\b|virtual ?machine|orbstack|colima|podman|kube|minikube/i; // data or many programs at once live in these
  const BROWSER = /chrome|brave|edge|\barc\b|chromium|safari|firefox/i;
  const servers = (d) => [...arr(d.services), ...arr(d.detected)].filter((s) => s.running && s.rss > 0);
  const sessions = (d) => [...arr(d.claude), ...arr(d.agents)];
  const keeps = (s) => KEEP.test(`${s.name} ${s.kind || ''} ${s.memGroup || ''} ${s.cmd || ''} ${s.group || ''}`);

  // the readings since the last gap. The first two minutes after a gap are left out: waking up is busy by itself.
  // Never across a gap or a clock that was set back; nothing when the newest reading doesn't belong to this moment.
  function unbroken(hist, now) {
    const h = arr(hist).filter((p) => num(p.t) != null); let i = h.length - 1;
    if (i < 0 || Math.abs(now - h[i].t) > GAP) return { run: [], short: h.length > 0 };
    while (i > 0 && h[i].t - h[i - 1].t > 0 && h[i].t - h[i - 1].t <= GAP) i--;
    const run = i > 0 ? h.slice(i).filter((p) => p.t - h[i].t >= HELD) : h;
    return { run, short: !run.length || run[run.length - 1].t - run[0].t < HELD - 10000 };
  }
  // how long something has held until now: { since, all } or null. One odd reading doesn't break it; missing ones
  // (null) say nothing, and too many of them mean it isn't known. all: true for as far back as the readings go.
  function heldSince(run, val, ok, least = HELD - 10000) {
    let from = null, bad = 0, off = 0, seen = 0, gone = 0, i = run.length - 1;
    for (; i >= 0; i--) {
      const v = num(val(run[i]));
      if (v == null) { gone++; continue; }
      if (ok(v)) { from = run[i].t; bad = 0; seen++; } else if (from == null || ++bad > 1 || ++off > 1 + seen / 8) break;
    }
    if (from == null || run[run.length - 1].t - from < least || gone > seen) return null;
    return { since: from, all: i < 0 };
  }

  // what this computer says about itself, with every "not known" kept as null
  function read(input) {
    const d = input.snap || {}, m = d.mem || {}, now = num(d.t) || 0, total = m.total > 0 ? m.total : null;
    const { run, short } = unbroken(input.hist, now), none = !arr(input.hist).length;
    const pct = m.freePct >= 0; // hist says the same two ways: press (the system's own number), or avail
    const freeOf = (p) => (pct ? (num(p.press) == null ? null : 100 - p.press) : total && num(p.avail) != null ? (100 * p.avail) / total : null);
    const free = pct ? m.freePct : total && num(m.used) != null ? (100 * (total - m.used)) / total : null;
    const T = d.thresholds || {}, warn = T.warnFreePct > 0 ? T.warnFreePct : 25, crit = T.criticalFreePct > 0 ? T.criticalFreePct : 12;
    const io = m.swapIO && num(m.swapIO.perSec) != null && m.swapIO.secs >= 40 ? m.swapIO : null;
    const r = { d, m, now, total, run, short: short && !none, none, freeOf, free, warn, crit, io, cpu: num(d.cpu && d.cpu.avg), cores: (d.cpu && arr(d.cpu.cores).length) || (d.cpu && d.cpu.cores && d.cpu.cores.length) || null };
    const held = (now_, val, ok) => (!now_ ? null : none ? { since: null, all: false } : heldSince(run, val, ok));
    r.low = held(free != null && free < warn, freeOf, (v) => v < warn);
    // older servers don't keep the rate with each reading: then the last whole minute has to do
    const kept = run.some((p) => num(p.io) != null);
    r.moving = io && io.perSec >= SWAP_BUSY ? (kept ? heldSince(run, (p) => p.io, (v) => v >= SWAP_BUSY) : (none || run.length) && io.secs >= 55 ? { since: null, all: false } : null) : null; // no readings since waking up: not known
    r.busy = held(r.cpu != null && r.cpu >= CPU_BUSY, (p) => p.cpu, (v) => v >= CPU_BUSY - 10);
    if (r.busy && !none) { const last = run.filter((p) => now - p.t <= HELD && num(p.cpu) != null).map((p) => p.cpu); if (last.reduce((a, b) => a + b, 0) / last.length < CPU_BUSY) r.busy = null; }
    return r;
  }

  // what started or grew in the 25 minutes before it began, biggest first: [{ name, mb (bytes), text, server?, proc?, agent? }]
  function suspects(r, events, began) {
    const { d, now } = r, out = [], from = began - LOOKBACK, to = began + 30000;
    const ev = arr(events).filter((e) => e.k === 'start' && num(e.t) != null && e.t <= now);
    // its age says when it started; an event says so too, also for a saved server that was restarted
    const startOf = (x) => { const s = secsOf(x.etime); if (s != null) return now - s * 1000; const e = [...ev].reverse().find((e) => e.id != null && (e.id === x.id || e.id === `svc:${x.id}`) || (e.name && e.name === x.name)); return e ? e.t : null; };
    const fits = (t) => t != null && t >= from && t <= to;
    const inServer = new Set(), svs = servers(d);
    const consider = (name, x, extra) => {
      const t = startOf(x), tr = x.trend || {}, grew = ['leak', 'rising'].includes(tr.kind) ? num(tr.grew) : null;
      if (fits(t) && x.rss >= BIG) out.push({ name, mb: x.rss, at: t, text: `${name} started at ${clock(t)} (+${fmt(x.rss)})`, ...extra });
      else if (grew >= BIG) out.push({ name, mb: grew, grew: true, text: `${name} grew by ${fmt(grew)} in ${Math.round(tr.span)} min`, ...extra });
    };
    for (const s of svs) { for (const p of s.pids || []) inServer.add(p); consider(nameOf(s.name), s, { server: s }); }
    for (const c of sessions(d)) { inServer.add(c.pid); consider(`a ${nameOf(c.agent || 'Claude')} session`, c, { agent: c }); }
    // other programs: one that was started by itself (the parent is the system), so an app's hundredth helper isn't "new"
    const seen = new Set();
    for (const p of [...arr(d.top), ...arr(d.leaks)]) {
      if (inServer.has(p.pid) || seen.has(p.pid) || AGENT.test(p.group)) continue; seen.add(p.pid);
      const grows = arr(d.leaks).includes(p) || (p.trend && p.trend.kind === 'leak');
      if (p.ppid === 1 || grows) consider(nameOf(p.name), p.ppid === 1 ? p : { ...p, etime: null, id: null, name: null }, { proc: p });
    }
    // apps that events know and the lists above don't
    // a running server or agent was looked at above, under a slightly different name: never name it twice
    const known = (e, name) => /^agent:/.test(e.id || '') || svs.some((s) => nameOf(s.name) === name || (s.label && nameOf(s.label) === name));
    for (const e of ev) {
      const name = nameOf(e.name), mb = (num(e.mb) || 0) * MB;
      if (!fits(e.t) || mb < BIG || out.some((o) => o.name === name) || known(e, name) || arr(events).some((x) => x.k === 'exit' && x.t >= e.t && (x.id === e.id || x.name === e.name))) continue;
      out.push({ name, mb, at: e.t, text: `${name} started at ${clock(e.t)} (+${fmt(mb)})` });
    }
    return out.sort((a, b) => b.mb - a.mb);
  }

  // ---------- buttons: only kinds the page has already, each still asks first and is checked again by the server ----------
  const go = (label, page) => ({ label, act: { do: 'go', page } });
  const upTo = (b) => `gives back up to about ${fmt(b)}`;
  function serverAct(s, restart, about) {
    if (s.unsure || keeps(s)) return null;
    const name = nameOf(s.name), again = restart && s.managed;
    return { label: `${again ? 'Restart' : 'Stop'} ${name}`, danger: !again, act: { do: again ? 'restart' : 'stop', id: s.id, name }, gives: s.rss, cpu: num(s.cpu), about, note: about === 'cpu' ? '' : `${again ? 'Restarting' : 'Stopping'} ${name} ${upTo(s.rss)}.` };
  }
  function memoryActs(r, blamed) {
    const { d } = r, acts = [], add = (a) => { if (a && !acts.some((x) => x.label === a.label)) acts.push(a); };
    for (const b of blamed) {
      if (b.server) add(serverAct(b.server, b.grew, 'memory'));
      else if (b.agent) { if (!b.agent.agent) add({ label: 'Copy /compact', act: { do: 'copy', text: '/compact' }, note: 'Paste /compact into that Claude session to shorten it. Brynfort leaves the session running.' }); }
      else if (b.proc && b.proc.mine && !keeps(b.proc) && !BROWSER.test(`${b.proc.group} ${b.proc.name}`)) add({ label: `Stop ${b.name}`, danger: true, act: { do: 'kill', pid: b.proc.pid, name: b.name }, gives: b.proc.rss, about: 'memory', note: `Stopping ${b.name} ${upTo(b.proc.rss)}. Save your work in it first.` });
    }
    const left = arr(d.orphans).reduce((a, p) => a + (p.rss || 0), 0);
    if (left > 0) add({ label: 'Stop leftovers', act: { do: 'free' } });
    if (d.platform !== 'linux' && arr(d.groups).some((g) => BROWSER.test(g.name) && !/safari|firefox|playwright/i.test(g.name) && g.rss > GB)) add({ label: 'Show tabs', act: { do: 'tabs' } });
    if (!acts.length) add({ label: 'What can I close?', act: { do: 'ask', q: 'What can I close?' } });
    return [...acts.slice(0, 3), go('Apps & processes', 'processes')];
  }

  // ---------- pieces of sentences ----------
  const pc = (x) => `${Math.round(x)}%`;
  const minutes = (r, h) => (h && h.since ? Math.max(2, Math.round((r.now - h.since) / MIN)) : null);
  const movingText = (r) => { const n = minutes(r, r.moving); return `${fmt(r.io.perSec)} a second is being moved to and from the disk${n ? `, for ${r.moving.all ? 'at least ' : ''}${n} minutes` : ', over the last minute'}`; };
  const cpuText = (r) => { const n = minutes(r, r.busy); return `the processor is ${pc(r.cpu)} busy${n ? `, for ${r.busy.all ? 'at least ' : ''}${n} minutes` : ''}`; };
  const started = (r, h) => (!h || !h.since ? '' : h.all ? ` It has been like this for at least ${minutes(r, h)} minutes.` : ` It started about ${clock(h.since)}.`);
  // ruled out only when it was measured and is clearly fine; in between, nothing is said about it
  function ruledOut(r) {
    const out = [], k = r.d.disk;
    if (r.free != null && r.free >= r.warn && r.io && r.io.perSec < SWAP_BUSY) out.push(`memory (${pc(r.free)} free, and next to nothing is moving to the disk)`);
    if (r.cpu != null && r.cpu < CPU_CALM && !r.run.some((p) => r.now - p.t <= MIN && p.cpu >= CPU_BUSY)) out.push(`the processor (${pc(r.cpu)})`);
    if (k && k.avail >= DISK_FINE) out.push(`disk space (${fmt(k.avail)} free)`);
    return out;
  }

  // ---------- the rules: each gives an answer, or null ----------
  const RULES = {
    memory(r, events) {
      if (!r.low || !r.moving) return null;
      const h = r.low, began = h.since || r.now, found = suspects(r, events, began);
      // big enough to matter: at least half of what is missing to be out of "tight", and 3% of all memory
      const need = r.total ? Math.max(0.03 * r.total, (r.total * Math.max(0, r.warn - r.free)) / 200) : BIG;
      const top = found.filter((f, i) => i < 2 && (i === 0 || f.mb >= 0.4 * found[0].mb)), sum = top.reduce((a, f) => a + f.mb, 0);
      const biggest = arr(r.d.groups).filter((g) => !OTHER.test(g.name) && g.rss >= BIG).sort((a, b) => b.rss - a.rss).slice(0, 3).map((g) => `${nameOf(g.name)} (${fmt(g.rss)})`);
      const cause = top.length ? { word: sum >= need ? 'likely' : 'possible', text: `${list(top.map((f) => f.text))}.` }
        : { word: 'possible', text: `Everything together: nothing big was seen starting or growing just before it.${biggest.length ? ` Using the most now: ${list(biggest)}.` : ''}` };
      return { say: `Your ${r.pc} is short of memory.${started(r, h)}`, since: h.since, measured: [`${pc(r.free)} of memory is free`, movingText(r)], cause, acts: memoryActs(r, top), tone: r.free < r.crit ? 'bad' : 'warn' };
    },
    cpu(r) {
      if (!r.busy) return null;
      const { d } = r, gs = arr(d.groups).filter((g) => g.cpu > 0).sort((a, b) => b.cpu - a.cpu), all = gs.reduce((a, g) => a + g.cpu, 0), acts = [];
      const cores = (c) => (c >= 150 ? `about ${Math.round(c / 100)} processor cores` : c >= 80 ? 'about one processor core' : 'less than one processor core');
      let cause = { word: 'possible', text: 'Many programs together: no single one uses most of it.' };
      let g = gs[0];
      if (g && OTHER.test(g.name)) { const p = arr(d.top).filter((x) => x.group === g.name).sort((a, b) => b.cpu - a.cpu)[0]; g = p ? { name: p.name, cpu: p.cpu } : null; }
      if (g && g.cpu >= 80 && g.cpu >= 0.4 * all) {
        const near = gs.find((x) => x.name !== g.name && !OTHER.test(x.name) && x.cpu >= 0.8 * g.cpu), one = (x) => `${nameOf(x.name)} is using ${cores(x.cpu)}`;
        cause = { word: 'likely', text: `${near ? `${one(g)}, and ${one(near)}` : one(g)}.` };
        const s = servers(d).filter((s) => s.cpu >= 0.5 * g.cpu && s.cpu >= 80).sort((a, b) => b.cpu - a.cpu)[0];
        if (s) { cause.text += ` Most of that is ${nameOf(s.name)}.`; const a = serverAct(s, true, 'cpu'); if (a) acts.push(a); }
        if (AGENT.test(g.name)) acts.push(go('Coding agents', 'agents')); else if (KEEP.test(g.name)) acts.push(go('Stacks', 'stacks'));
      }
      const wait = r.cores && d.cpu.load && d.cpu.load[0] > 1.5 * r.cores ? [`about ${Math.round(d.cpu.load[0])} tasks want to run, and ${r.cores} can at once`] : [];
      return { say: `The processor is very busy, so programs wait their turn.${started(r, r.busy)}`, since: r.busy.since, measured: [cpuText(r), ...wait], cause, acts: [...acts, go('Apps & processes', 'processes')], tone: 'warn' };
    },
    swap(r) {
      if (!r.moving || r.free == null || r.free < r.warn) return null;
      return { say: 'Memory is being moved to and from the disk, which is much slower than memory.', since: r.moving.since, measured: [movingText(r), `${pc(r.free)} of memory is free`],
        cause: { word: 'possible', text: 'An app you hadn\'t used for a while is coming back from the disk. That can make it slow for a few minutes, and then it passes.' }, acts: [go('Apps & processes', 'processes')], tone: 'warn' };
    },
    java(r) {
      const j = arr(r.d.jvms).find((x) => x.lv === 'bad'); if (!j) return null;
      const name = nameOf(j.name);
      return { say: `${name} is slow: its Java memory is full.`, measured: [`${name}: ${String(j.say || '').replace(/\.$/, '').slice(0, 200)}`], cause: { word: 'likely', text: `${name} needs a larger heap limit, or holds on to too much. This slows that app, not your whole ${r.pc}.` },
        acts: [...(j.saved && j.server ? [{ label: `Restart ${name}`, act: { do: 'restart', id: j.server, name } }] : []), go('Java', 'servers')], tone: 'warn' };
    },
    disk(r) {
      const k = r.d.disk; if (!k || !(k.total > 0) || !(k.avail >= 0) || k.avail >= DISK_LOW) return null;
      return { say: 'The disk is almost full.', measured: [`${fmt(k.avail)} of ${fmt(k.total)} is free on the disk`], cause: { word: 'possible', text: 'With under 10 GB free, saving files, updates and moving memory to the disk can become slow or fail.' }, acts: [go('See what uses it', 'disk'), go('Caches', 'caches')], tone: k.avail < 3 * GB ? 'bad' : 'warn' };
    },
    core(r) {
      // one look can't tell how long. So it must be ten minutes old, and the whole processor was never less busy than one
      // full core makes it (which doesn't prove it was this program: hence "possible").
      const { d } = r; if (!r.cores || !r.run.length || r.now - r.run[0].t < 9 * MIN) return null;
      const floor = median(r.run.map((p) => p.cpu).filter((c) => num(c) != null)); if (floor == null || floor < 80 / r.cores) return null;
      const p = arr(d.top).filter((x) => x.cpu >= 90 && secsOf(x.etime) >= 600).sort((a, b) => b.cpu - a.cpu)[0]; if (!p) return null;
      const s = servers(d).find((x) => (x.pids || []).includes(p.pid)), name = nameOf(s ? s.name : p.name), a = s && serverAct(s, true, 'cpu');
      return { say: `${name} keeps a whole processor core busy.`, measured: [`${name} uses ${p.cpu >= 150 ? `about ${Math.round(p.cpu / 100)} cores` : 'about one core'} of ${r.cores}`], cause: { word: 'possible', text: `${name} may be working hard or be stuck. That makes it slow itself; the rest of your ${r.pc} still has room.` }, acts: [...(a ? [a] : []), go('Apps & processes', 'processes')], tone: 'warn' };
    },
  };
  const CANT = (r) => `Brynfort can't see everything: it could be heat, the network or the other end of it, a website, or an app waiting for something.`;

  function diagnose(input) {
    const r = read(input || {}); r.pc = r.d.platform === 'linux' ? 'computer' : 'Mac';
    if (!r.d.mem) return { say: 'Brynfort is still taking its first readings.', measured: [], cause: { word: 'unknown', text: 'Ask again in a minute.' }, notCause: [], acts: [], tone: '' };
    const events = (input || {}).events, hits = Object.keys(RULES).map((k) => [k, RULES[k](r, events)]).filter(([, x]) => x);
    const notCause = ruledOut(r);
    if (hits.length) {
      const [, x] = hits[0], next = hits[1] && hits[1][1];
      const rule = hits[0][0], out = { ...x, rule, notCause: ['core', 'java'].includes(rule) ? notCause.filter((n) => !/^the processor/.test(n)) : notCause };
      if (!(out.since > 0)) delete out.since;
      if (next) out.measured = [...x.measured, ...next.measured.slice(0, 1)]; // the second thing that was measured, not a third
      return out;
    }
    const measured = [...(r.free != null ? [`${pc(r.free)} of memory is free`] : []), ...(r.cpu != null ? [`the processor is ${pc(r.cpu)} busy`] : [])];
    if (r.low) return { rule: 'low', say: `Memory is low, but nothing shows that it is slowing your ${r.pc} now.`, ...(r.low.since ? { since: r.low.since } : {}), measured,
      cause: { word: 'unknown', text: `${r.io ? 'Next to nothing is being moved to the disk, and low memory alone doesn\'t slow things down.' : 'Brynfort can\'t tell yet whether memory is being moved to the disk. Ask again in a minute.'} ${CANT(r)}` }, notCause, acts: memoryActs(r, []), tone: r.free < r.crit ? 'bad' : 'warn' };
    if (r.short) return { rule: 'short', say: 'Too soon to say: Brynfort has less than two minutes of readings in a row.', measured, cause: { word: 'unknown', text: `The first minutes after your ${r.pc} wakes up or Brynfort starts are always busy. Ask again in a few minutes.` }, notCause: [], acts: [go('Apps & processes', 'processes')], tone: '' };
    if (r.free != null && r.free < r.warn) return { rule: 'new', say: 'Memory got tight only just now, so it is too soon to say whether that is why.', measured,
      cause: { word: 'unknown', text: `Ask again in two minutes. ${CANT(r)}` }, notCause, acts: memoryActs(r, suspects(r, events, r.now)), tone: r.free < r.crit ? 'bad' : 'warn' };
    return { rule: 'none', say: 'Nothing I can measure explains it.', measured, cause: { word: 'unknown', text: CANT(r) }, notCause, acts: [go('Apps & processes', 'processes')], tone: 'ok' };
  }

  // ---------- did it help? ----------
  // before: the snapshot when the button was pressed · after: one about a minute later · at: when it was done
  // act: the button ({ act, gives: bytes, cpu, about }). It says what changed. It credits the button only when the
  // amount fits what was stopped, and says so when something else moved as well.
  function check({ before, after, at, act = {} } = {}) {
    const cant = (why) => ({ word: 'unsure', say: `Can't tell: ${why}.` });
    if (!before || !after || !before.mem || !after.mem || !(after.t - at >= 25000) || !(at - before.t > -5000)) return cant('there aren\'t enough readings from after it');
    const pct = before.mem.freePct >= 0 && after.mem.freePct >= 0, total = after.mem.total;
    if (!(total > 0)) return cant('memory couldn\'t be read');
    const hist = [...arr(before.hist).filter((p) => p.t <= before.t), ...arr(after.hist).filter((p) => p.t > before.t)]; // stopping can take seconds: "before" ends at the press
    if (hist.some((p, i) => i && before.t - p.t < HELD && (p.t <= hist[i - 1].t || p.t - hist[i - 1].t > GAP)) || after.t - before.t > 10 * MIN) return cant('the readings have a gap, as after sleep');
    const free = (p) => (pct ? (num(p.press) == null ? null : 100 - p.press) : num(p.avail) == null ? null : (100 * p.avail) / total);
    const now = (s) => (pct ? s.mem.freePct : (100 * (total - s.mem.used)) / total);
    const pick = (f, from, to) => hist.filter((p) => p.t > from && p.t <= to).map(f).filter((v) => num(v) != null);
    const pair = (f, b0, a0) => {
      const b = pick(f, before.t - HELD, before.t), a = pick(f, Math.max(at + 25000, after.t - 40000), after.t);
      const mid = b.length >= 3 ? median(b) : b0;
      return { was: mid, is: a.length >= 3 ? median(a) : a0, wobble: b.length >= 3 ? median(b.map((x) => Math.abs(x - mid))) * 1.5 + 0.5 : 1 };
    };
    const m = pair(free, now(before), now(after)), c = pair((p) => p.cpu, num(before.cpu && before.cpu.avg), num(after.cpu && after.cpu.avg));
    const what = act.act || {}, name = nameOf(what.name);
    // is it really gone?
    if (what.do === 'stop' && servers(after).some((s) => s.id === what.id)) return cant(`${name} is still running`);
    if (what.do === 'kill' && [...arr(after.top), ...sessions(after)].some((p) => p.pid === what.pid)) return cant(`${name} is still running`);
    // what else moved: app groups, without the one the button was about
    const own = arr(before.top).find((p) => p.pid === what.pid), sv = [...arr(before.services), ...arr(before.detected)].find((s) => s.id === what.id);
    const mine = new Set([own && own.group, sv && sv.memGroup, ...arr(before.top).filter((p) => sv && (sv.pids || []).includes(p.pid)).map((p) => p.group)].filter(Boolean));
    const gB = new Map(arr(before.groups).map((g) => [g.name, g])), gA = new Map(arr(after.groups).map((g) => [g.name, g]));
    const others = (k) => [...new Set([...gB.keys(), ...gA.keys()])].filter((n) => !mine.has(n)).map((n) => ({ name: nameOf(n), by: ((gA.get(n) || {})[k] || 0) - ((gB.get(n) || {})[k] || 0) })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by));

    if (act.about === 'cpu') {
      if (c.was == null || c.is == null) return cant('the processor couldn\'t be read');
      const fell = c.was - c.is, cores = arr(after.cpu.cores).length || 1, from = `the processor went from ${pc(c.was)} to ${pc(c.is)} busy`;
      if (fell < Math.max(10, 2 * c.wobble)) return { word: 'no', say: `It didn't help: the processor was ${pc(c.was)} busy, and is ${pc(c.is)} now.` };
      const could = num(act.cpu) != null ? act.cpu / cores : 0;
      if (fell > 1.5 * could + 2 * c.wobble + 5) return cant(`${from}, which is more than ${name} was using, so something else changed too`);
      return { word: 'helped', say: `That helped: ${from}.` };
    }
    const gain = m.is - m.was, bytes = (gain * total) / 100, fits = act.gives > 0 && bytes <= 1.5 * act.gives + ((2 * m.wobble + 1) * total) / 100;
    const from = `${pc(m.was)} to ${pc(m.is)} free`, o = others('rss').find((x) => Math.abs(x.by) >= Math.max(BIG, 0.5 * Math.max(Math.abs(bytes), 0)) && (gain > 0 ? x.by < 0 : x.by > 0));
    const ioB = before.mem.swapIO && before.mem.swapIO.perSec, ioA = after.mem.swapIO && after.mem.swapIO.perSec;
    const stopped = ioB >= SWAP_BUSY && num(ioA) != null && ioA < SWAP_BUSY / 5, still = ioA >= SWAP_BUSY;
    if (gain >= Math.max(2, 2 * m.wobble)) {
      if (o) return cant(`something else changed. It went from ${from}, but ${o.name} also gave back ${fmt(-o.by)}`);
      if (!fits) return cant(`something else changed. It went from ${from}, which is more than ${name} was using`);
      return { word: 'helped', say: `That helped: ${from}${stopped ? ', and memory stopped moving to and from the disk' : still ? '. Memory is still moving to and from the disk' : ''}.` };
    }
    if (o) return cant(`something else changed. ${o.name} took ${fmt(o.by)} meanwhile, and ${pc(m.is)} is free now`);
    if (stopped) return cant(`memory stopped moving to and from the disk, but no more of it is free (${pc(m.is)}), so that may be a coincidence`);
    return { word: 'no', say: `It didn't help: ${pc(m.was)} was free before, and ${pc(m.is)} is now.` };
  }

  const api = { diagnose, check, SWAP_BUSY, RULES: Object.keys(RULES) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Diagnose = api;
})(typeof self !== 'undefined' ? self : this);
