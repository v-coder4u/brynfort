// Smart settings for a local Kubernetes cluster. Pure; the shape is in lib/guide/index.js. Only advice: nothing is run or changed
// here, and no copy text deletes or stops anything. Every "good start" size is Brynfort's own; the rest is from the page in `from`
// (read 2026-12-31).
'use strict';
const { fmt, plural, GB } = require('../stacks/common.js');
const K8S = 'https://kubernetes.io/docs', KIND = 'https://kind.sigs.k8s.io/docs/user', MINI = 'https://minikube.sigs.k8s.io/docs', K3D = 'https://k3d.io/stable';
const pick = (gb, a) => a[{ 8: 0, 16: 1, 32: 2, 64: 3 }[gb] ?? 0];
const count = (x) => (Number.isInteger(x) && x >= 0 ? x : null), size = (x) => (Number.isFinite(x) && x > 0 ? x : null);

function room(ctx, kind) {
  const g = pick(ctx.gb, [2, 4, 6, 8]), has = size(ctx.room);
  if (kind === 'minikube') return { angle: 'memory', text: `Give minikube about ${g} GB`, sub: `A good start here. minikube asks for at least 2 GB of free memory. It counts from its next start, and a cluster made before may keep its old size.`, from: `${MINI}/start/`,
    ...(has ? { now: `The cluster sees ${fmt(has)}` } : {}), copy: { label: 'Copy command', text: `minikube config set memory ${g * 1024}` } };
  // without a virtual machine a cluster takes from the computer itself
  if (ctx.linux) return { angle: 'memory', text: `Keep about ${g} GB free for a cluster`, sub: 'A good start here. There is no virtual machine around it, so a cluster takes from this computer\'s own memory. K3s, which k3d runs, needs at least 2 GB for its server.', from: 'https://docs.k3s.io/installation/requirements' };
  if (ctx.gb <= 8) return { angle: 'memory', text: 'Pick a lighter cluster than kind here', sub: 'On a Mac the makers of kind ask for at least 6 GB for Docker, most of this computer. minikube asks for 2 GB of free memory, and K3s, which k3d runs, for 2 GB.', from: `${KIND}/quick-start/`, ...(kind === 'kind' && has ? { now: `Docker has ${fmt(has)}` } : {}) };
  const want = pick(ctx.gb, [6, 6, 8, 12]);
  return { angle: 'memory', text: `With kind, give Docker about ${want} GB`, sub: `The makers of kind ask for at least 6 GB for Docker on a Mac, and recommend 8. That is more than Docker needs for a few containers, so lower it again when you no longer use kind.`, from: `${KIND}/quick-start/`,
    ...(kind === 'kind' && has ? { now: `Docker has ${fmt(has)}`, ...(has >= 5.5 * GB && has < ctx.total * 0.6 ? { ok: true } : has < 5.5 * GB ? { ok: false } : {}) } : {}) };
}
function kube(ctx) {
  const kind = String(ctx.kind || ''), nodes = count(ctx.nodes) || null, run = count(ctx.running), bare = run > 0 && count(ctx.bare) != null && ctx.bare <= run ? ctx.bare : null, req = pick(ctx.gb, ['128Mi', '256Mi', '256Mi', '512Mi']), lim = pick(ctx.gb, ['256Mi', '512Mi', '1Gi', '2Gi']);
  const k3d = kind === 'k3d', open = typeof ctx.open === 'boolean' ? ctx.open : null;
  const rest = k3d ? ['"k3d cluster stop" with its name stops it, and "k3d cluster start" brings it back.', `${K3D}/usage/commands/k3d_cluster_stop/`] : kind === 'kind' ? ['A kind cluster runs as a container, so it rests while Docker is closed.', 'https://kind.sigs.k8s.io/']
    : kind === 'minikube' || !kind ? [`${kind ? '' : 'With minikube, '}"minikube stop" stops it and keeps your data.`, `${MINI}/commands/stop/`] : ['The app that made it has a switch for it in its settings. This page is minikube\'s, where "minikube stop" keeps your data.', `${MINI}/commands/stop/`];
  return [
    room(ctx, kind),
    { angle: 'memory', text: 'One node is enough for most work', sub: 'kind makes one unless you ask for more. Every extra node runs its own copy of Kubernetes\' helpers, which takes memory. Use more only to test how your app behaves on several.', from: `${KIND}/configuration/`, ...(nodes ? { now: plural(nodes, 'node'), ...(nodes === 1 ? { ok: true } : ctx.gb <= 16 ? { ok: false } : {}) } : {}) },
    { angle: 'memory', text: 'Say how much memory each app may use', sub: `The request is what Kubernetes keeps free for it, the limit is where it may be ended. ${lim} is a good start for a small app; databases and Java often need more. Goes under the container.`, from: `${K8S}/concepts/configuration/manage-resources-containers/`,
      ...(bare == null ? {} : { now: bare ? `${bare} of ${run} running ${bare === 1 ? 'has' : 'have'} no limit` : run === 1 ? 'The one running has a limit' : `All ${run} running have a limit`, ...(!bare ? { ok: true } : bare > 1 ? { ok: false } : {}) }), copy: { label: 'Copy the lines', text: `resources:\n  requests:\n    memory: ${req}\n  limits:\n    memory: ${lim}` } },
    { angle: 'speed', text: 'Stop the cluster when you don\'t use it', sub: `A cluster works even when your pods do nothing. ${rest[0]}`, from: rest[1] },
    { angle: 'safety', text: 'Keep the cluster\'s own port private', sub: k3d ? 'Who reaches this port can try to control the cluster. Set the address when you make one: with 127.0.0.1 only this computer can reach it.' : 'Who reaches this port can try to control the cluster. kind listens only on this computer (127.0.0.1), and its makers strongly advise to keep that.', from: k3d ? `${K3D}/usage/configfile/` : `${KIND}/configuration/`,
      ...(open == null ? {} : { now: open ? 'Open to other devices' : 'Only this computer can reach it', ok: !open }), ...(k3d ? { copy: { label: 'Copy the option', text: '--api-port 127.0.0.1:6550' } } : {}) },
    { angle: 'safety', text: 'Name the cluster in risky commands', sub: 'kubectl works on the current cluster, and that can be a real one from yesterday. With --context a command goes only to the one you name. The command here shows which is current.', from: `${K8S}/concepts/configuration/organize-cluster-access-kubeconfig/`, copy: { label: 'Copy: which is current', text: 'kubectl config current-context' } },
    { angle: 'data', text: 'Keep nothing only in the cluster', sub: 'Deleting a local cluster normally takes its data along, and deleting a storage claim often does too. Save what matters to a file outside first. The command lists the claims.', from: `${K8S}/concepts/storage/persistent-volumes/`, copy: { label: 'Copy: list storage claims', text: `kubectl ${/^[\w.@-]+$/.test(ctx.context || '') ? `--context ${ctx.context} ` : ''}get pvc -A` } },
  ];
}
module.exports = { kube };
