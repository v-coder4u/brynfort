// Which cluster does kubectl point to, is it really on this computer, and what is kubectl given? Pure: lib/kube/look.js runs it.
// A name proves nothing: "minikube" can be a cluster anywhere. So a cluster is asked only when its name is a local tool's AND its
// address is this computer AND the program behind that address is known to run containers or a cluster. Anything unclear: not asked.
'use strict';
const net = require('net');
const path = require('path');
const { plain } = require('../identity.js');
const { holderKind } = require('../databases/postgres.js');
const { isMachine } = require('../containers/engine.js');

// each local tool's own names. Only plain letters: the name also goes into commands to copy
const NAMES = [['kind', /^kind-/], ['k3d', /^k3d-/], ['minikube', /^minikube$/], ['docker-desktop', /^docker(-for)?-desktop$/], ['orbstack', /^orbstack$/], ['rancher', /^rancher-desktop$/], ['colima', /^colima(-|$)/], ['microk8s', /^microk8s(-|$)/], ['k3s', /^k3s(-|$)/]];
const kindOf = (ctx) => (/^[A-Za-z0-9][\w.@-]{0,99}$/.test(String(ctx || '')) ? (NAMES.find(([, re]) => re.test(ctx)) || [null])[0] : null);

// Nothing around Brynfort goes along: no proxy, and no kuberc, whose defaults could add another --server or --token.
// KUBECONFIG says where the clusters are written; kubectl reads that, Brynfort doesn't. HOME is no real folder: nothing is written.
const env = (e, home) => ({ PATH: '/usr/bin:/bin', HOME: '/nonexistent', LC_ALL: 'C', KUBECTL_KUBERC: 'false', KUBERC: 'off', KUBECONFIG: e.KUBECONFIG || path.join(home, '.kube/config') });

// `kubectl config view` reads files only: it contacts nothing and starts no sign-in program. Printed are names, addresses, and
// whether there is a proxy or a sign-in program. Never a certificate, a token, a password, or that program's command line.
const VIEW = ['config', 'view', '-o', `go-template=n {{printf "%q" (index . "current-context")}}
{{range .contexts}}c {{printf "%q" .name}} {{with .context}}{{printf "%q" .cluster}} {{printf "%q" .user}}{{end}}
{{end}}{{range .clusters}}k {{printf "%q" .name}} {{with .cluster}}{{printf "%q" .server}} "{{if index . "proxy-url"}}proxy{{end}}" "{{if index . "tls-server-name"}}name{{end}}"{{end}}
{{end}}{{range .users}}u {{printf "%q" .name}} "{{with .user}}{{if .exec}}program{{end}}{{if index . "auth-provider"}}program{{end}}{{end}}"
{{end}}`];

// → { context, server, proxy, renamed, program } or { context } when a part is missing, or null when it can't be read
function readView(text) {
  const rows = [];
  for (const l of String(text || '').split('\n')) {
    const m = l.match(/^([ncku]) (.*)$/); if (!m) { if (l.trim()) return null; continue; }
    const w = m[2].match(/"(?:[^"\\]|\\.)*"|\S+/g) || []; let v; try { v = w.map((x) => JSON.parse(x)); } catch { v = null; } // "%!q(<nil>)": not there
    rows.push([m[1], v]);
  }
  const top = rows.filter(([k]) => k === 'n'); if (top.length !== 1) return null;
  const context = top[0][1]?.[0] || ''; if (!context) return { context: '' };
  const one = (k, name) => { const l = rows.filter(([x, v]) => x === k && v && v[0] === name); return l.length === 1 ? l[0][1] : null; };
  const c = one('c', context), k = c?.length === 3 && one('k', c[1]), u = c?.length === 3 && one('u', c[2]);
  if (!k || k.length !== 4 || !u || u.length !== 2) return { context };
  return { context, server: k[1], proxy: !!k[2], renamed: !!k[3], program: !!u[1] };
}

const num = (ip) => ip.split('.').reduce((a, x) => a * 256 + +x, 0);
// networks that exist only inside this computer: a virtual machine's or Docker's own. Never Wi-Fi, a cable, a VPN, or bridge0 (Thunderbolt)
const INSIDE = /^(bridge[1-9]\d\d|vmenet\d+|br-[0-9a-f]{12}|docker0|virbr\d+|vboxnet\d+)$/;
// the address, without ever looking a name up → { url, tls?, host, port, how: 'loopback' | 'own' | 'inside' } or null
function address(server, kind, ifaces = {}) {
  const m = String(server || '').match(/^https:\/\/(\[[0-9a-f:.]+\]|[A-Za-z0-9.-]+):(\d{1,5})\/?$/); if (!m || !(+m[2] > 0 && +m[2] < 65536)) return null;
  const host = m[1].replace(/^\[|\]$/g, ''), port = +m[2], own = Object.entries(ifaces).flatMap(([name, l]) => (l || []).map((x) => ({ name, ...x })));
  // these names mean this computer. The question goes to 127.0.0.1 itself, so no name server can send it elsewhere
  if (/^(localhost|kubernetes\.docker\.internal|host\.docker\.internal)$/.test(host)) return { url: `https://127.0.0.1:${port}`, tls: host, host: '127.0.0.1', port, how: 'loopback' };
  if (host === '::1') return { url: `https://[::1]:${port}`, host, port, how: 'loopback' };
  if (net.isIPv4(host)) {
    if (/^127\./.test(host)) return { url: `https://${host}:${port}`, host, port, how: 'loopback' };
    if (host === '0.0.0.0') return { url: `https://127.0.0.1:${port}`, tls: host, host: '127.0.0.1', port, how: 'loopback' };
    if (own.some((x) => x.address === host)) return { url: `https://${host}:${port}`, host, port, how: 'own' };
    // minikube with its own virtual machine, or in Docker on Linux
    if (kind === 'minikube' && own.some((x) => net.isIPv4(x.address || '') && INSIDE.test(x.name) && net.isIPv4(x.netmask || '') && num(x.netmask) >= num('255.255.0.0') && Math.floor(num(host) / (2 ** 32 - num(x.netmask))) === Math.floor(num(x.address) / (2 ** 32 - num(x.netmask))))) return { url: `https://${host}:${port}`, host, port, how: 'inside' };
  }
  return null;
}

const CLUSTER = /^(k3s|k3s-server|kubelite|kube-apiserver)$/, exe = (c) => path.basename(String(c || '').split(/\s/, 1)[0]);
// who answers at that port? A forward (ssh, kubectl) can lead to any computer → { ok } | { no: 'tunnel' | 'unsure' | 'nobody' }
function behind(at, held, procs) {
  if (at.how === 'inside') return { ok: true };
  const any = at.host.includes(':') ? ['::', '*'] : ['0.0.0.0', '*', '::'], l = (held || []).filter((h) => h.host === at.host || any.includes(h.host));
  if (!l.length) return { no: 'nobody' };
  const seen = l.map((h) => (h.pid ? procs.find((p) => p.pid === h.pid) : null)), good = (p) => holderKind(p) === 'container' || isMachine(p.command) || CLUSTER.test(exe(p.command));
  const other = seen.find((p) => p && !good(p)); if (other) return { no: 'tunnel', name: plain(other.name || exe(other.command), 40) };
  if (seen.every(Boolean)) return { ok: true };
  // on Linux the system hides who holds another account's port, but Docker's forwarder names the port in its own command line
  const root = procs.some((p) => !p.mine && ((exe(p.command) === 'docker-proxy' && new RegExp(`\\s-host-port ${at.port}(\\s|$)`).test(p.command)) || (at.port === 6443 && /^k3s(-server)?$/.test(exe(p.command))) || (at.port === 16443 && exe(p.command) === 'kubelite')));
  return root ? { ok: true } : { no: 'unsure' };
}

const hidden = (x) => ({ ok: false, state: 'unsure', on: null, context: x.context, say: `Which program answers for "${x.context}" couldn't be seen.`, sub: 'It could lead to another computer. So Brynfort didn\'t ask it anything.' });
// v: readView's. → { ok: true, kind, context, at, args } or { ok: false, state, on, lv, say, sub }
function decide(v, { ifaces, held = () => [], procs = [] }) {
  const no = (state, say, sub = '', on = null) => ({ ok: false, state, on, say, sub, context: plain(v?.context, 80) }), name = plain(v?.context, 80);
  if (!v) return no('unsure', 'Brynfort couldn\'t find out which cluster is in use, so it didn\'t ask any.');
  if (!v.context) return no('none', 'kubectl is installed, but there is no current cluster.', '', false);
  const kind = kindOf(v.context);
  if (!kind) return no('remote', `Your current cluster "${name}" isn't known as one on this computer, so Brynfort doesn't look at it.`, 'It only looks at local ones: kind, minikube, k3d, Docker Desktop, OrbStack, Rancher Desktop, Colima, MicroK8s.');
  const why = 'So Brynfort didn\'t ask it anything.';
  if (v.server == null) return no('unsure', `Where the cluster "${name}" is couldn't be read.`, why);
  if (v.proxy) return no('proxy', `"${name}" is reached through a proxy, so where it really is stays unknown.`, why);
  const at = address(v.server, kind, ifaces); if (!at) return no('far', `"${name}" has the name of a local cluster, but its address isn't known to be this computer.`, `It may be a cluster somewhere else. ${why} Be careful with commands for it.`);
  if (v.renamed) return no('unsure', `"${name}" answers under another name than its address, which a forwarded cluster does too.`, why);
  if (v.program) return no('program', `"${name}" signs in by starting another program. Local clusters normally don't.`, `Brynfort doesn't start such programs. ${why}`);
  const b = behind(at, held(at.port), procs);
  if (b.no === 'nobody') return { ...no('nobody', `The local cluster "${name}" isn't running.`, 'Nothing answers at its address. Clusters of kind and k3d live in Docker, so Docker must run first.', false), at };
  if (b.no === 'tunnel') return no('tunnel', `"${name}" goes through ${b.name || 'another program'}, which may lead to another computer.`, why);
  if (b.no) return hidden({ context: name });
  // the checked address goes along with every question: if the settings change meanwhile, it still goes to this one
  return { ok: true, kind, context: v.context, at, args: ['--context', v.context, '--server', at.url, ...(at.tls ? ['--tls-server-name', at.tls] : [])] };
}
module.exports = { kindOf, env, VIEW, readView, address, behind, decide, hidden };
