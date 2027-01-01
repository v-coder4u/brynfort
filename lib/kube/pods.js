// What the pods of a local cluster say, and which need a look. Pure. Only fixed fields are asked for: never a pod's environment,
// where passwords often are. Kubernetes' own marks are facts ("OOMKilled"); how old they are counts, and what isn't known is said.
'use strict';
const { bytes, fmt, plural, MB } = require('../stacks/common.js');
const { plain } = require('../identity.js');
const { redact } = require('../security/secrets.js');
const HOUR = 36e5, MIN = 6e4;

const PODS = ['get', 'pods', '-A', '--request-timeout=6s', '-o', 'jsonpath={range .items[*]}{.metadata.namespace}{"\\t"}{.metadata.name}{"\\t"}{.metadata.labels.pod-template-hash}{"\\t"}{.metadata.ownerReferences}{"\\t"}{.status}{"\\t"}{.spec.resources}{range .spec.containers[*]}{"\\t"}c{"\\t"}{.name}{"\\t"}{"\\t"}{.resources}{end}{range .spec.initContainers[*]}{"\\t"}i{"\\t"}{.name}{"\\t"}{.restartPolicy}{"\\t"}{.resources}{end}{"\\n"}{end}'];
const NODES = ['get', 'nodes', '--request-timeout=6s', '-o', 'jsonpath={range .items[*]}{.metadata.name}{"\\t"}{.status.capacity.memory}{"\\t"}{.status.conditions}{"\\n"}{end}'];
const TOP = ['top', 'pods', '-A', '--containers', '--no-headers', '--request-timeout=6s'];

const time = (s) => { const t = Date.parse(s || ''); return Number.isFinite(t) ? t : null; };
const ago = (t, now) => { const s = Math.max(0, now - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
// what a command may name: only what Kubernetes itself allows, so nothing from a cluster can add an option or a second command
const isName = (s) => /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(String(s || ''));

// the workload that made a pod, for the command to change it. A Deployment's ReplicaSet carries its hash as a label: without it, it isn't one
function ownerOf(pod) {
  const l = pod.metadata?.ownerReferences || [], o = l.find((x) => x.controller) || l[0]; if (!o) return null;
  const hash = pod.metadata?.labels?.['pod-template-hash'], kind = String(o.kind || ''), name = String(o.name || '');
  if (kind === 'ReplicaSet') return hash && name.endsWith(`-${hash}`) ? `deployment/${name.slice(0, -hash.length - 1)}` : `replicaset/${name}`;
  return /^(StatefulSet|DaemonSet|Job)$/.test(kind) ? `${kind.toLowerCase()}/${name}` : null;
}
function podOf(p) {
  const st = p.status || {}, all = [];
  const add = (kind, name, res, s) => {
    const cap = res?.limits?.memory, done = s?.state?.terminated || null, last = done || s?.lastState?.terminated || null;
    all.push({ kind, name: String(name || ''), restarts: Number.isInteger(s?.restartCount) ? s.restartCount : null, running: !!s?.state?.running, waiting: s?.state?.waiting?.reason || null, message: plain(redact(String(s?.state?.waiting?.message || '').slice(0, 2000)), 300),
      last: last && { reason: String(last.reason || ''), code: last.exitCode ?? null, at: time(last.finishedAt) }, bare: cap == null || String(cap) === '0', limit: bytes(cap) || null });
  };
  const at = (l, name) => (l || []).find((x) => x.name === name);
  for (const c of p.spec?.containers || []) add('app', c.name, c.resources, at(st.containerStatuses, c.name));
  for (const c of p.spec?.initContainers || []) add(c.restartPolicy === 'Always' ? 'side' : 'init', c.name, c.resources, at(st.initContainerStatuses, c.name));
  for (const s of st.ephemeralContainerStatuses || []) add('debug', s.name, null, s);
  const cond = (type) => (st.conditions || []).find((x) => x.type === type), sched = cond('PodScheduled'), gone = cond('DisruptionTarget');
  return { ns: String(p.metadata?.namespace || 'default'), name: String(p.metadata?.name || '?'), phase: String(st.phase || ''), owner: ownerOf(p), limit: bytes(p.spec?.resources?.limits?.memory) || null, containers: all,
    stuck: st.phase === 'Pending' && sched?.status === 'False' && sched.reason === 'Unschedulable' ? { at: time(sched.lastTransitionTime), message: String(sched.message || '') } : null,
    evicted: st.phase === 'Failed' && st.reason === 'Evicted' ? { at: time(gone?.lastTransitionTime), memory: /low on resource: memory/i.test(st.message || '') } : null };
}
const J = (s) => (s ? JSON.parse(s) : undefined);
// PODS' lines → pods, or null when it isn't that. A tab inside JSON is written \t, so tabs only stand between fields
function readPods(text) {
  try {
    return String(text ?? '').split('\n').filter(Boolean).map((l) => {
      const w = l.split('\t'), spec = { resources: J(w[5]), containers: [], initContainers: [] }; if (w.length < 10 || (w.length - 6) % 4) throw new Error('form');
      for (let i = 6; i < w.length; i += 4) spec[w[i] === 'i' ? 'initContainers' : 'containers'].push({ name: w[i + 1], restartPolicy: w[i + 2], resources: J(w[i + 3]) });
      return podOf({ metadata: { namespace: w[0], name: w[1], labels: { 'pod-template-hash': w[2] }, ownerReferences: J(w[3]) }, status: J(w[4]), spec });
    });
  } catch { return null; }
}
function parsePods(text) { try { const j = JSON.parse(String(text || '')); return Array.isArray(j.items) ? j.items.map(podOf) : null; } catch { return null; } }
function readNodes(text) {
  try { const l = String(text ?? '').split('\n').filter(Boolean).map((x) => { const [name, mem, c] = x.split('\t'), is = (t) => (J(c) || []).find((y) => y.type === t)?.status; return { name: plain(name, 60), mem: bytes(mem) || null, tight: is('MemoryPressure') === 'True', ready: is('Ready') == null ? null : is('Ready') === 'True' }; }); return l.length ? l : null; } catch { return null; }
}
// `kubectl top pods -A --containers --no-headers`: namespace pod container cpu memory → "ns/pod" → { mem, of: { container: bytes } }
function parseTop(text) {
  const out = {};
  for (const l of String(text || '').split('\n')) {
    const w = l.trim().split(/\s+/), b = bytes(w.at(-1)); if (w.length < 4 || w.length > 5 || b == null) continue;
    const e = (out[`${w[0]}/${w[1]}`] ||= { mem: 0, of: {} }); e.mem += b; if (w.length === 5) e.of[w[2]] = b;
  }
  return Object.keys(out).length ? out : null;
}

const CANT = /^(RunContainerError|CreateContainerError|CreateContainerConfigError|StartError|ErrImagePull|ImagePullBackOff|InvalidImageName)$/;
// → [{ lv, text, sub, copy?, rank }], the worst first. context: put into every command, because the current one can change
function troubles(pods, { context, top = null, room = null }, now = Date.now()) {
  const out = [], k = `kubectl --context ${context}`, gone = [];
  for (const p of pods) {
    const where = `${plain(p.ns, 60)}/${plain(p.name, 80)}`, ns = p.ns === 'default' ? '' : ` -n ${p.ns}`, safe = isName(p.ns) && isName(p.name);
    const add = (rank, lv, text, sub, copy) => out.push({ rank, lv, text, sub, ...(copy ? { copy: { label: copy[0], text: copy[1] } } : {}) }), why = safe ? ['Copy: why', `${k} describe pod ${p.name}${ns}`] : null;
    if (p.evicted) { if (p.evicted.memory && (p.evicted.at == null || now - p.evicted.at < 24 * HOUR)) gone.push({ ...p.evicted, where, why }); continue; }
    if (p.stuck && !(p.stuck.at && now - p.stuck.at < MIN)) {
      const mem = /insufficient memory/i.test(p.stuck.message), cpu = /insufficient cpu/i.test(p.stuck.message);
      add(1, 'warn', `${where} waits: ${mem ? 'the cluster has too little memory left for what it asks' : cpu ? 'the cluster has too little processor time left for what it asks' : 'the cluster has no place for it'}.`, mem || cpu ? 'Kubernetes counts what pods ask for (their requests), not what they really use. Ask for less, or stop a pod you don\'t need.' : 'Its events say why.', why);
    }
    for (const c of p.containers) {
      const part = c.kind === 'app' ? '' : c.kind === 'init' ? ` (its first step ${plain(c.name)})` : c.kind === 'side' ? ` (its helper ${plain(c.name)})` : ` (its debug container ${plain(c.name)})`, who = `${where}${part}`, again = c.restarts ? ` It restarted ${plural(c.restarts, 'time')} in all.` : '';
      const starting = !!c.waiting && /\bOOM[- ]?kill/i.test(c.message), killed = c.last?.reason === 'OOMKilled', stuck = starting || (killed && !!c.waiting), age = c.last?.at == null ? null : now - c.last.at;
      const fixed = c.kind === 'app' && safe && isName(c.name) && /^(deployment|statefulset|daemonset)\//.test(p.owner || '') && isName(p.owner.split('/')[1]);
      if (stuck || (killed && (age == null || age < 24 * HOUR))) {
        const next = c.limit ? Math.ceil((c.limit * 2) / (64 * MB)) * 64 : 0, fits = next && (!room || next * MB < room), lv = stuck || (age != null && age < HOUR) ? 'bad' : '';
        add(lv ? 0 : 7, lv, `${who} ${stuck ? 'runs out of memory and can\'t stay up' : `ran out of memory ${age == null ? 'at an unknown time' : ago(c.last.at, now)}`}.`, `${c.limit ? `Its limit is ${fmt(c.limit)}. First find out why it needs more.${fixed && fits ? ' If that is normal, twice as much is a first try, not a measured need. The command starts it again.' : next && !fits ? ' Twice as much is more than the cluster has.' : ''}` : c.bare && !p.limit ? 'It has no limit of its own, so most likely the cluster itself was short of memory.' : 'The limit it reached couldn\'t be read.'}${again}`,
          fixed && fits ? [`Copy: limit ${next} MiB`, `${k} set resources ${p.owner}${ns} -c ${c.name} --limits=memory=${next}Mi`] : why);
      } else if (c.waiting === 'CrashLoopBackOff') add(2, 'warn', `${who} keeps ending and is started again${c.restarts ? ` (${plural(c.restarts, 'restart')})` : ''}.`, `${c.last?.code == null ? '' : `Its last exit code was ${c.last.code}. `}Its last log usually says why.`, safe && isName(c.name) ? ['Copy: last log', `${k} logs ${p.name}${ns} -c ${c.name} --previous`] : null);
      else if (CANT.test(c.waiting || '')) add(3, 'warn', `${who} can't start${/Image/.test(c.waiting) ? ': its image can\'t be pulled' : ''}.`, c.message ? c.message.replace(/^.*?(unable to|failed to|Error:)\s*/i, '').slice(0, 160) : 'Its events say why.', why);
      const use = top?.[`${p.ns}/${p.name}`]?.of[c.name]; if (c.running && c.limit && use >= c.limit * 0.9) add(4, 'warn', `${who} uses ${fmt(use)} of its ${fmt(c.limit)} limit.`, 'Above the limit Kubernetes can end it (OOMKilled).');
    }
  }
  if (gone.length) { const at = Math.max(...gone.map((g) => g.at ?? 0)), new1 = at && now - at < HOUR; out.push({ rank: new1 ? 1 : 7, lv: new1 ? 'warn' : '', text: gone.length === 1 ? `${gone[0].where} was ended because the cluster was short of memory.` : `${gone.length} pods were ended because the cluster was short of memory.`, sub: `${at ? `The last one ${ago(at, now)}. ` : 'When is unknown. '}Kubernetes calls this evicted. Fewer pods, or more memory for the cluster, helps.`, ...(gone[0].why ? { copy: { label: gone[0].why[0], text: gone[0].why[1] } } : {}) }); }
  return out.sort((a, b) => a.rank - b.rank);
}
module.exports = { PODS, NODES, TOP, ownerOf, readPods, parsePods, readNodes, parseTop, troubles, isName };
