// Which Docker is this, may Brynfort talk to it, and what does it say? Pure: the commands are run by server.js.
// Only an engine on this computer is contacted, always by its socket's own path. Whoever may use that socket controls
// the engine (and on Linux the computer), so the few commands there are stand here, with fixed words.
'use strict';
const { plain } = require('../identity.js');
const { bytes } = require('../stacks/common.js');

// where the docker program points: only a socket file is this computer. tcp://127.0.0.1 can be a tunnel to another one
function place(host) {
  const h = String(host || '').trim(), m = h.match(/^unix:\/\/(\/[^\0\r\n]{1,400})$/); if (m) return { local: true, sock: m[1] };
  const far = h.match(/^(?:ssh|tcp|https?):\/\/(?:[^@/\s]*@)?(\[[0-9a-f:]+\]|[^:/\s]+)/i);
  return { local: false, name: far ? plain(far[1], 60) : '' };
}
const args = (sock, ...a) => ['--host', `unix://${sock}`, ...a];
// nothing around Brynfort goes along: DOCKER_HOST or DOCKER_CONTEXT could point somewhere else
const env = () => ({ PATH: '/usr/bin:/bin', HOME: '/nonexistent', LC_ALL: 'C', DOCKER_CLI_HINTS: 'false' });
// for the one question that needs your Docker settings: which engine is chosen. It reads files only
const lookEnv = (e, home) => ({ PATH: '/usr/bin:/bin', HOME: home, LC_ALL: 'C', ...Object.fromEntries(['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG'].filter((k) => e[k]).map((k) => [k, e[k]])) });
const WHERE = ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'];

const J = (x) => `{{json ${x}}}`;
const INFO = ['info', '--format', `{"id":${J('.ID')},"version":${J('.ServerVersion')},"os":${J('.OperatingSystem')},"mem":${J('.MemTotal')},"name":${J('.Name')}}`];
const LIST = ['ps', '-a', '-q', '--no-trunc'];
// Only these fields. Never the environment, the command, other labels, or what a health check printed: they can hold passwords.
// "index" everywhere: a field that isn't there gives null, while a plain .Name would make the whole answer fail
const at = (box, k) => `{{with ${box}}}{{json (index . "${k}")}}{{else}}null{{end}}`, S = '(index . "State")', H = '(index . "HostConfig")', L = (k) => `{{with index . "Config"}}${at('index . "Labels"', `com.docker.compose.${k}`)}{{else}}null{{end}}`;
const inner = (box, mid, k) => `{{with ${box}}}${at(`index . "${mid}"`, k)}{{else}}null{{end}}`, M = (k) => J(`(index $m "${k}")`);
const FIELDS = `{"id":${J('.Id')},"name":${J('.Name')},"state":${at(S, 'Status')},"start":${at(S, 'StartedAt')},"end":${at(S, 'FinishedAt')},"code":${at(S, 'ExitCode')},"oom":${at(S, 'OOMKilled')},`
  + `"health":${inner(S, 'Health', 'Status')},"streak":${inner(S, 'Health', 'FailingStreak')},"restarts":${J('(index . "RestartCount")')},"policy":${inner(H, 'RestartPolicy', 'Name')},`
  + `"limit":${at(H, 'Memory')},"rm":${at(H, 'AutoRemove')},"privileged":${at(H, 'Privileged')},"image":${at('(index . "Config")', 'Image')},"wants":${at(H, 'PortBindings')},"ports":${at('(index . "NetworkSettings")', 'Ports')},`
  + `"mounts":[{{range $i, $m := (index . "Mounts")}}{{if $i}},{{end}}{"type":${M('Type')},"name":${M('Name')},"from":${M('Source')},"to":${M('Destination')}}{{end}}],`
  + `"project":${L('project')},"service":${L('service')},"needs":${L('depends_on')},"dir":${L('project.working_dir')},"oneoff":${L('oneoff')}}`;
const inspect = (ids) => ['inspect', '--type', 'container', '--format', FIELDS, ...ids];
const STATS = ['stats', '--no-stream', '--no-trunc', '--format', '{"id":{{json .ID}},"mem":{{json .MemUsage}},"cpu":{{json .CPUPerc}}}'];
const DF = ['system', 'df', '--format', '{{json .}}'];
// everything Brynfort may change in Docker
const DO = { stop: (id) => ['stop', id], 'prune-builder': () => ['builder', 'prune', '-f'], 'prune-images': () => ['image', 'prune', '-f'] };
const isId = (s) => /^[0-9a-f]{64}$/.test(String(s));

const json = (t) => { try { const j = JSON.parse(String(t || '').trim()); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
function readInfo(text) {
  const j = json(text); if (!j || !j.version) return null;
  return { id: /^[\w:.-]{8,120}$/.test(j.id) ? j.id : '', version: plain(j.version, 40), os: plain(j.os, 80), mem: num(j.mem) || null, name: plain(j.name, 80) };
}
const when = (s) => { const t = Date.parse(s); return t > 0 && !/^0001/.test(s) ? t : null; };
// {"5432/tcp":[{"HostIp":"0.0.0.0","HostPort":"5432"}]} → [{ port, inside, host }]
const portsOf = (o) => Object.entries(o && typeof o === 'object' ? o : {}).flatMap(([k, l]) => (Array.isArray(l) ? l : []).map((x) => ({ port: +x?.HostPort || 0, inside: parseInt(k, 10) || 0, host: plain(x?.HostIp || '', 45) }))).filter((x) => x.port > 0 && x.port < 65536 && x.inside)
  .filter((x, i, a) => a.findIndex((y) => y.port === x.port && y.inside === x.inside) === i).slice(0, 40);
function readOne(line) {
  const j = json(line); if (!j || !isId(j.id)) return null;
  const name = String(j.name || '').replace(/^\//, ''), word = (v) => (/^[\w.-]{1,80}$/.test(v || '') ? v : '');
  return { id: j.id, name: /^[\w.-]{1,128}$/.test(name) ? name : j.id.slice(0, 12), state: /^[a-z]{3,12}$/.test(j.state) ? j.state : '', start: when(j.start), end: when(j.end), code: Number.isInteger(j.code) ? j.code : null, oom: j.oom === true,
    health: ['starting', 'healthy', 'unhealthy'].includes(j.health) ? j.health : null, streak: num(j.streak) || 0, restarts: num(j.restarts), policy: word(j.policy), limit: num(j.limit) || 0, rm: j.rm === true, privileged: j.privileged === true, image: plain(j.image, 100),
    ports: portsOf(j.ports), wants: portsOf(j.wants), mounts: (Array.isArray(j.mounts) ? j.mounts : []).slice(0, 60).map((m) => ({ type: word(m?.type), name: word(m?.name), from: plain(m?.from || '', 300), to: plain(m?.to || '', 300) })),
    project: word(j.project), service: word(j.service), needs: String(j.needs || '').slice(0, 1000), dir: /^\//.test(j.dir) ? String(j.dir).slice(0, 1000) : '', oneoff: /^true$/i.test(j.oneoff) };
}
const lines = (t) => String(t || '').split('\n').filter((l) => l.trim());
// one that is gone meanwhile makes the command fail, but what it printed for the others counts
const readList = (text) => lines(text).map(readOne).filter(Boolean);
// "--" is Docker's word for a sample it couldn't take: unknown, not 0
const readStats = (text) => new Map(lines(text).map(json).filter((j) => j && isId(j.id)).map((j) => [j.id, { mem: bytes(String(j.mem || '').split('/')[0]), cpu: /^[\d.]+%$/.test(j.cpu) ? parseFloat(j.cpu) : null }]));
// → { images, containers, volumes, cache } each { size, free, count }; what isn't there is null
function readDf(text, version = '') {
  const out = { images: null, containers: null, volumes: null, cache: null }, key = { Images: 'images', Containers: 'containers', 'Local Volumes': 'volumes', 'Build Cache': 'cache' };
  for (const j of lines(text).map(json)) if (j && key[j.Type]) out[key[j.Type]] = { size: bytes(j.Size), free: bytes((String(j.Reclaimable || '').match(/^[\d.]+\s*[kKMGTP]?i?B/) || [])[0]), count: Number.isInteger(+j.TotalCount) ? +j.TotalCount : null };
  // Docker 29.0 to 29.3 counts images in use as unused (moby, fixed in 29.4)
  if (/^29\.[0-3]\./.test(version) && out.images) out.images.free = null;
  return out;
}

// ---------- what state is it in? ----------
const SAY = {
  'not-installed': ['', 'Docker isn\'t installed here.'],
  'no-cli': ['', 'Docker is installed, but its docker command wasn\'t found, so Brynfort can\'t look.', 1],
  unsafe: ['warn', 'Other people can change the docker command, so Brynfort won\'t run it.', 1],
  stopped: ['ok', 'Docker isn\'t running.'],
  'no-answer': ['warn', 'Docker is on, but didn\'t answer in time. What runs in it is unknown.', 1],
  'no-permission': ['', 'Docker is running, but your account may not talk to it. Brynfort doesn\'t change that.', 1],
  'bad-reply': ['warn', 'Docker answered in a form Brynfort doesn\'t know.', 1],
  unsure: ['', 'Brynfort couldn\'t find out which Docker is in use, so it didn\'t ask any.', 1],
};
const state = (kind, x = {}) => (kind === 'remote' ? { state: kind, lv: '', unread: true, say: `Docker is set to another computer${x.name ? ` (${x.name})` : ''}. Brynfort doesn't contact it.` }
  : { state: kind, lv: SAY[kind][0], say: SAY[kind][1], ...(SAY[kind][2] ? { unread: true } : {}) });

// Docker's own programs and virtual machines: ending one by force pulls the plug on everything in it
const MACHINE = /^(com\.docker\.(backend|virtualization|hyperkit|vpnkit|krun)\S*|dockerd|containerd|qemu-system-\S+|limactl|colima|krunkit|vfkit|com\.apple\.Virtualization\.VirtualMachine)$/;
const isMachine = (command) => MACHINE.test(String(command || '').split(/\s/, 1)[0].split('/').pop()) || /\/OrbStack\.app\/Contents\/\S*(OrbStack Helper|\bvmgr\b)/.test(String(command || ''));

module.exports = { place, args, env, lookEnv, WHERE, INFO, LIST, FIELDS, inspect, STATS, DF, DO, isId, readInfo, readList, readStats, readDf, state, isMachine };
