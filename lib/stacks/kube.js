// Kubernetes on this computer (kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop, Colima, MicroK8s).
// Read-only, and only for a local cluster: Brynfort never queries a remote one (it could be production), and never
// changes a cluster. Fixes are kubectl commands to copy. Pure: takes `kubectl get pods -A -o json` and `kubectl top`.
const { bytes, fmt, plural, worst, MB } = require('./common.js');

const LOCAL = /^(kind-|k3d-|minikube$|docker-desktop$|docker-for-desktop$|orbstack$|rancher-desktop$|colima|microk8s|k3s)/;
const isLocal = (ctx) => LOCAL.test(String(ctx || ''));

// `kubectl top pods -A --no-headers`: namespace name cpu memory
function parseTop(text) {
  const out = {};
  for (const l of String(text || '').split('\n')) {
    const w = l.trim().split(/\s+/);
    if (w.length >= 4) out[`${w[0]}/${w[1]}`] = bytes(w[3]) || 0;
  }
  return out;
}
// the workload a pod belongs to, for the command to fix it: a Deployment's ReplicaSet "api-7c9d8f6b5" → deployment/api
function ownerOf(pod) {
  const o = (pod.metadata?.ownerReferences || [])[0];
  if (!o) return null;
  if (o.kind === 'ReplicaSet') return `deployment/${o.name.replace(/-[a-z0-9]{6,10}$/, '')}`;
  if (/^(StatefulSet|DaemonSet|Job)$/.test(o.kind)) return `${o.kind.toLowerCase()}/${o.name}`;
  return null;
}
function parsePods(text) {
  let j; try { j = JSON.parse(String(text || '')); } catch { return null; }
  return (j.items || []).map((p) => {
    const spec = Object.fromEntries((p.spec?.containers || []).map((c) => [c.name, c.resources || {}]));
    return {
      ns: p.metadata?.namespace || 'default', name: p.metadata?.name || '?', phase: p.status?.phase || '', owner: ownerOf(p),
      containers: (p.status?.containerStatuses || []).map((c) => ({
        name: c.name, restarts: c.restartCount || 0, ready: !!c.ready,
        waiting: c.state?.waiting?.reason || null, lastReason: c.lastState?.terminated?.reason || null,
        message: String(c.state?.waiting?.message || c.lastState?.terminated?.message || '').slice(0, 300),
        limit: bytes(spec[c.name]?.limits?.memory), request: bytes(spec[c.name]?.requests?.memory),
      })),
    };
  });
}

const SYSTEM_NS = /^(kube-system|kube-public|kube-node-lease|local-path-storage|ingress-nginx|metallb-system)$/;
function judge({ installed, context, pods, top, error }) {
  const card = { id: 'kube', name: 'Kubernetes', found: !!installed, items: [], ro: [], lv: 'ok', on: context ? null : false, use: null };
  if (!context) { card.say = installed ? 'kubectl is installed, but there is no current cluster.' : 'Not found on this computer.'; return card; }
  if (!isLocal(context)) {
    card.say = `Your current cluster "${context}" isn't on this computer, so Brynfort doesn't look at it.`;
    card.items.push({ text: 'Brynfort only reads local clusters (kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop).', sub: 'Switch to a local one to see its pods here.', copy: { label: 'Copy command', text: 'kubectl config get-contexts' } });
    return card;
  }
  if (!pods) { card.say = `The local cluster "${context}" isn't answering${error ? `: ${error}` : ''}.`; card.items.push({ text: 'If it should be running, start it (kind and k3d clusters live in Docker, so Docker must be up).' }); return card; }
  const mine = pods.filter((p) => !SYSTEM_NS.test(p.ns)), used = Object.values(top || {}).reduce((a, b) => a + b, 0);
  card.on = true; card.use = top ? used : null;
  card.ro = [[context, 'cluster'], [mine.length, 'pods'], [top ? fmt(used) : '?', 'pods use'], [pods.reduce((a, p) => a + p.containers.reduce((x, c) => x + c.restarts, 0), 0), 'restarts']];
  for (const p of pods) for (const c of p.containers) {
    const where = `${p.ns}/${p.name}`, ns = p.ns === 'default' ? '' : ` -n ${p.ns}`;
    // killed for memory: while running (OOMKilled), or while starting ("container init was OOM-killed": RunContainerError)
    const oom = c.lastReason === 'OOMKilled' || c.waiting === 'OOMKilled' || /\bOOM[- ]?kill/i.test(c.message);
    if (oom) {
      const next = c.limit ? Math.ceil((c.limit * 2) / (64 * MB)) * 64 : 512;
      card.items.push({ text: `${where} was killed for running out of memory${c.restarts ? ` (restarted ${plural(c.restarts, 'time')})` : ''}.`, lv: 'bad',
        sub: c.limit ? `Its limit is ${fmt(c.limit)}. Raise it, or find out why it needs more.` : 'It has no limit, so the node itself ran out: give it a limit and find out why it needs so much.',
        ...(p.owner ? { copy: { label: `Copy: limit ${next} MiB`, text: `kubectl set resources ${p.owner}${ns} -c ${c.name} --limits=memory=${next}Mi` } } : {}) });
    } else if (c.waiting === 'CrashLoopBackOff') {
      card.items.push({ text: `${where} keeps crashing (${plural(c.restarts, 'restart')}).`, sub: 'Its last log usually says why.', lv: 'warn', copy: { label: 'Copy: last log', text: `kubectl logs ${p.name}${ns} -c ${c.name} --previous` } });
    } else if (/^(RunContainerError|CreateContainerError|CreateContainerConfigError|StartError|ErrImagePull|ImagePullBackOff|InvalidImageName)$/.test(c.waiting || '') || c.lastReason === 'StartError') {
      const pull = /Image/.test(c.waiting || '');
      card.items.push({ text: `${where} can't start${pull ? ': its image can\'t be pulled' : ''}${c.restarts ? ` (${plural(c.restarts, 'try', 'tries')})` : ''}.`, sub: c.message ? c.message.replace(/^.*?(unable to|failed to|Error:)\s*/i, '').slice(0, 160) : 'Its events say why.', lv: 'warn',
        copy: { label: 'Copy: why', text: `kubectl describe pod ${p.name}${ns}` } });
    }
    const use = top?.[where];
    if (use && c.limit && use >= c.limit * 0.9 && p.containers.length === 1)
      card.items.push({ text: `${where} uses ${fmt(use)} of its ${fmt(c.limit)} limit.`, sub: 'Near the limit the kernel kills it (OOMKilled).', lv: 'warn' });
  }
  const noLimit = mine.filter((p) => p.containers.some((c) => !c.limit));
  if (noLimit.length) card.items.push({ text: `${plural(noLimit.length, 'pod')} ${noLimit.length === 1 ? 'has' : 'have'} no memory limit.`, sub: `A pod without one can take all the cluster's memory (${noLimit.slice(0, 3).map((p) => p.name).join(', ')}${noLimit.length > 3 ? '…' : ''}).` });
  if (top) for (const [k, b] of Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 4).filter(([, b]) => b >= 150 * MB)) card.items.push({ text: `${k}: ${fmt(b)}`, mb: b });
  if (!top) card.items.push({ text: 'Memory per pod needs metrics-server in the cluster.', sub: /^kind-/.test(context) ? 'On kind, also run it with --kubelet-insecure-tls (kind\'s certificates are self-signed).' : '', copy: { label: 'Copy: install it', text: 'kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml' } });
  card.lv = worst(card.items);
  const bad = card.items.find((i) => i.lv === 'bad') || card.items.find((i) => i.lv === 'warn');
  card.say = bad ? bad.text : `${plural(mine.length, 'pod')} running in "${context}", none in trouble.`;
  return card;
}

module.exports = { isLocal, parseTop, parsePods, ownerOf, judge };
