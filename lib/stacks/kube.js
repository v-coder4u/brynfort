// Kubernetes on this computer (kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop, Colima, MicroK8s). Pure: the card.
// lib/kube/where.js decides if a cluster may be asked at all, lib/kube/pods.js reads the answers, lib/kube/look.js runs kubectl.
// Brynfort never changes a cluster: fixes are commands to copy, and each names its cluster.
const { fmt, plural, worst, MB } = require('./common.js');
const P = require('../kube/pods.js');

const SYSTEM_NS = /^(kube-system|kube-public|kube-node-lease|local-path-storage|ingress-nginx|metallb-system|kubernetes-dashboard)$/;
const METRICS = 'https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml';
// memory for each pod comes from metrics-server. How to get it depends on the tool
function metricsItem(kind, k) {
  const text = 'How much memory each pod uses is unknown: metrics-server doesn\'t answer in this cluster.', cost = 'It asks for 200 MB itself.';
  if (/^(k3d|k3s|rancher)$/.test(kind)) return { text, sub: 'K3s normally brings it along. It may still be starting, or was switched off.' };
  if (kind === 'minikube') return { text, sub: `minikube has it as an add-on. ${cost}`, copy: { label: 'Copy: switch it on', text: 'minikube addons enable metrics-server' } };
  if (kind === 'microk8s') return { text, sub: `MicroK8s has it as an add-on. ${cost}` };
  return { text, sub: `${cost} ${kind === 'kind' ? 'On kind it also needs the option --kubelet-insecure-tls, which its makers call for testing only. The command adds it.' : 'If it never gets ready, its log says why. Often it doesn\'t accept the cluster\'s own certificates.'}`,
    copy: { label: 'Copy: install it', text: `${k} apply -f ${METRICS}${kind === 'kind' ? ` && ${k} patch -n kube-system deployment metrics-server --type=json -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'` : ''}` } };
}

// d: look()'s answer
function judge(d, now = Date.now()) {
  const { installed, at, pods, nodes = null, top = null, topWhy = 'failed' } = d, card = { id: 'kube', name: 'Kubernetes', found: !!installed, items: [], ro: [], lv: 'ok', on: false, use: null };
  if (!installed) { card.say = 'Not found on this computer.'; return card; }
  if (!at.ok) {
    card.on = at.on; card.say = at.say; if (at.on == null) card.unread = true;
    if (at.sub) card.items.push({ text: at.say, sub: at.sub }); return card;
  }
  if (!pods) { card.on = null; card.unread = true; card.say = `The local cluster "${at.context}" ${d.late ? 'didn\'t answer in time' : 'gave no answer Brynfort could read'}, so how it is doing is unknown.`; card.items.push({ text: 'It may still be starting.', sub: 'A cluster needs a minute or more after its start.' }); return card; }
  const mine = pods.filter((p) => !SYSTEM_NS.test(p.ns)), run = mine.filter((p) => p.phase === 'Running'), live = pods.filter((p) => p.phase === 'Running'), size = (p) => top?.[`${p.ns}/${p.name}`]?.mem ?? null;
  const known = live.filter((p) => size(p) != null), used = known.length ? known.reduce((a, p) => a + size(p), 0) : null, dark = used == null ? 0 : live.length - known.length;
  const bare = run.filter((p) => !p.limit && p.containers.some((c) => (c.kind === 'app' || c.kind === 'side') && c.bare)), counts = pods.flatMap((p) => p.containers.map((c) => c.restarts).filter((n) => n != null)), again = counts.reduce((a, n) => a + n, 0), room = nodes?.every((n) => n.mem) ? Math.max(...nodes.map((n) => n.mem)) : null;
  card.on = true; card.use = used; card.known = { nodes: nodes?.length ?? null, room, running: run.length, bare: bare.length };
  card.ro = [[at.context, 'cluster'], [run.length, 'pods'], [used == null ? 'unknown' : fmt(used), 'pods use'], [again, 'restarts']];
  card.tiles = [['Pods', `${run.length} of ${mine.length}`, 'running, without the cluster\'s own'], ['All pods use', used == null ? 'unknown' : fmt(used), used == null ? '' : dark ? `without ${plural(dark, 'pod')} that couldn't be read` : /^(kind|k3d)$/.test(at.kind) ? 'part of what Docker holds' : 'the cluster\'s own included'],
    ['Without a limit', `${bare.length} of ${run.length}`, 'running pods'], ['Restarts', String(again), 'since each pod was made']];
  for (const n of nodes || []) {
    if (n.tight) card.items.push({ text: `The cluster is short of memory (${n.name}).`, sub: 'Kubernetes says so itself, and may end pods to get some back. Stop what you don\'t need, or give the cluster more.', lv: 'warn' });
    else if (n.ready === false) card.items.push({ text: `The cluster's machine ${n.name} isn't ready.`, sub: 'It may still be starting. Pods on it may not work.', lv: 'warn' });
  }
  const bad = P.troubles(pods, { context: at.context, top, room }, now); for (const { rank, ...t } of bad.slice(0, 12)) card.items.push(t);
  if (bad.length > 12) card.items.push({ text: `${bad.length - 12} more like these.`, sub: '', lv: '' });
  if (bare.length) card.items.push({ text: `${plural(bare.length, 'pod')} ${bare.length === 1 ? 'has' : 'have'} no memory limit.`, sub: `Without one, a pod may take all the memory the cluster has (${bare.slice(0, 3).map((p) => p.name.slice(0, 60)).join(', ')}${bare.length > 3 ? '…' : ''}).` });
  for (const p of known.filter((p) => size(p) >= 150 * MB).sort((a, b) => size(b) - size(a)).slice(0, 4)) card.items.push({ text: `${p.ns}/${p.name}: ${fmt(size(p))}`, mb: size(p) });
  if (used == null && live.length) card.items.push(topWhy === 'none' ? metricsItem(at.kind, `kubectl --context ${at.context}`) : { text: 'How much memory each pod uses couldn\'t be read this time.', sub: 'metrics-server may still be starting.' });
  card.foot = `${at.context}${room ? ` · ${nodes.length > 1 ? `${nodes.length} nodes, the biggest sees` : 'sees'} ${fmt(room)} of memory` : ''}. Brynfort only reads, only from a cluster on this computer, and never a pod's environment.`;
  card.lv = worst(card.items); const first = card.items.find((i) => i.lv === 'bad') || card.items.find((i) => i.lv === 'warn');
  card.say = first ? first.text : !mine.length ? `"${at.context}" is running, with no pods of yours.` : `${plural(run.length, 'pod')} running in "${at.context}". No trouble was seen.`;
  return card;
}
module.exports = { judge };
