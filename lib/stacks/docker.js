// Docker (Docker Desktop, OrbStack, Colima, Podman with a docker CLI). Pure: takes the CLI's JSON lines.
// On a Mac every container runs inside one Linux VM, and the VM keeps the memory it was given whether containers
// use it or not: the biggest win is usually a smaller VM. On Linux there is no VM. Volumes hold data, so Brynfort never offers to remove them.
const { fmt, fmtDec, plural, worst, GB, MB } = require('./common.js');
const DOC = require('../containers/doctor.js');
const PRJ = require('../containers/projects.js');

// which app runs the VM, and how to give it less memory
function vmApp(info, procs) {
  const os = String(info?.os || ''), cmd = (procs || []).map((p) => p.command).join('\n');
  if (/orbstack/i.test(os) || /OrbStack/.test(cmd)) return { app: 'OrbStack', how: 'OrbStack → Settings → System → Memory limit, or:', copy: 'orb config set memory_mib 4096' };
  if (/colima/i.test(os) || /colima/.test(cmd)) return { app: 'Colima', how: 'Restart Colima with less memory:', copy: 'colima stop && colima start --memory 4' };
  if (/podman/i.test(os) || /podman/.test(cmd)) return { app: 'Podman', how: 'Recreate the Podman machine with less memory:', copy: 'podman machine stop && podman machine set --memory 4096 && podman machine start' };
  if (/rancher/i.test(os)) return { app: 'Rancher Desktop', how: 'Rancher Desktop → Preferences → Virtual Machine → Memory.', copy: null };
  return { app: 'Docker Desktop', how: 'Docker Desktop → Settings → Resources → Memory limit.', copy: null };
}

// d: what server.js read (lib/containers/engine.js): { state, say, lv, unread?, info, list, stats, df, seen }. Not read = null, and said as unknown.
// vmRss: memory of the VM programs here; vms: how many VMs that is; linux: containers run on this computer itself, without a VM
function judge(d, { vmRss = 0, vms = 1, linux = false, procs = [], home = '', held = () => null, open = () => false } = {}, now = Date.now()) {
  const card = { id: 'docker', name: 'Docker', found: d.state !== 'not-installed' || vmRss > 0, items: [], ro: [], lv: d.lv, say: d.say, on: d.state === 'running' || vmRss > 200 * MB ? true : ['stopped', 'not-installed'].includes(d.state) ? false : null, use: vmRss || null, ...(d.unread ? { unread: true } : {}) };
  if (d.state !== 'running') {
    if (vmRss > 200 * MB && ['stopped', 'not-installed', 'no-cli'].includes(d.state)) {
      card.say = `${vms > 1 ? 'Virtual machines hold' : 'A virtual machine holds'} ${fmt(vmRss)}, but Docker isn't answering.`; card.unread = true;
      card.items.push({ text: 'It may be starting, stuck, or belong to another app.', sub: 'If you aren\'t using containers or a virtual machine, quit the app that runs it.', lv: 'warn' }); card.lv = 'warn';
    }
    return card;
  }
  const { info, list, stats, df } = d, native = linux && !/docker desktop/i.test(info.os), run = list.filter((c) => c.state === 'running' || c.state === 'paused'), mems = run.map((c) => stats?.get(c.id)?.mem ?? null);
  const known = stats && mems.every((m) => m != null), used = known ? mems.reduce((a, m) => a + m, 0) : null, vm = vmApp(info, procs), sum = df && Object.values(df).every((x) => x?.size != null) ? Object.values(df).reduce((a, x) => a + x.size, 0) : null;
  card.ro = [...(native ? [] : [[vmRss ? fmt(vmRss) : 'unknown', vms > 1 ? 'all virtual machines hold' : 'the VM holds']]), [used == null ? 'unknown' : fmt(used), 'containers use'], [run.length, 'running'], [list.length - run.length, 'stopped'], [sum == null ? 'unknown' : fmtDec(sum), 'on disk']];
  if (native) card.use = used;
  const free = df && df.cache?.free != null && df.images?.free != null ? df.cache.free + df.images.free : null, bare = run.filter((c) => !c.limit).length;
  card.tiles = [['Containers', `${run.length} of ${list.length}`, 'running'], ['They use', used == null ? 'unknown' : fmt(used), used == null ? 'couldn\'t be read this time' : native ? 'of this computer\'s memory' : 'inside the virtual machine'],
    native ? ['Without a limit', `${bare} of ${run.length}`, 'the usual setting'] : [vms > 1 ? 'Virtual machines hold' : 'Its machine holds', vmRss ? fmt(vmRss) : 'unknown', vms > 1 ? 'which part is Docker\'s is unknown' : info.mem ? `of up to ${fmt(info.mem)}` : ''],
    ['On disk', sum == null ? 'unknown' : fmtDec(sum), free == null ? '' : `${fmtDec(free)} isn't in use`]];
  const bad = DOC.troubles(list, d.seen, stats, now), size = (c) => stats?.get(c.id)?.mem ?? -1;
  for (const t of bad) card.items.push({ text: t.text, sub: t.sub, lv: t.lv });
  for (const t of [...PRJ.clashes(list, held, now), ...PRJ.exposed(list, (port, p) => (native ? /^(0\.0\.0\.0|::)$/.test(p.host) : !held(port) && open(port)))].slice(0, 4)) card.items.push({ text: t.text, sub: t.sub, lv: '' });
  // the VM: what it may take against what containers really use. Only with every number known, and never a size for "nothing runs"
  if (!native && vms === 1 && info.mem && used != null && run.length) {
    const fit = Math.max(2, Math.ceil((used * 2) / GB));
    if (info.mem >= 1.5 * GB && used < info.mem * 0.35 && fit * GB < info.mem * 0.8) card.items.push({ text: `${vm.app}'s VM may use up to ${fmt(info.mem)}; your containers use ${fmt(used)}.`, mb: vmRss || info.mem, lv: vmRss > 3 * GB ? 'warn' : '',
      sub: `${vm.how} About ${fit} GB would hold what runs now, twice over. Builds can need more. Changing it stops every container.`, ...(vm.copy ? { copy: { label: 'Copy command', text: vm.copy.replace(/\b4096\b/, String(fit * 1024)).replace(/--memory 4\b/, `--memory ${fit}`) } } : {}) });
  }
  // one row for each Compose project, then what isn't from Compose
  const worse = new Set(bad.map((t) => t.id)), groups = PRJ.group(list, stats, worse); card.groups = [];
  const line = (c, g) => { const m = stats?.get(c.id), on = c.state === 'running' || c.state === 'paused', ports = [...new Set(c.ports.map((p) => p.port))].slice(0, 4), name = g.key && c.service ? c.service : c.name;
    return { g: g.id, text: m?.mem == null || !on ? name : `${name}: ${fmt(m.mem)}`, mb: on ? m?.mem ?? 0 : 0, sub: [DOC.stateOf(c, now)[2], ...(on && m?.mem == null ? ['Its memory couldn\'t be read this time.'] : []), ...(on && m?.cpu != null ? [`CPU ${m.cpu.toFixed(0)}%.`] : []), ...(c.limit ? [`Limit ${fmt(c.limit)}.`] : []), ...(on && ports.length ? [`Port ${ports.join(', ')}.`] : []), ...PRJ.rights(c, home)].join(' '),
      ...(on ? { fix: { id: `stop:${c.id}`, label: 'Stop', confirm: DOC.stopText(c) } } : {}) }; };
  groups.slice(0, 12).forEach((g, i) => {
    g.id = `p${i}`; card.groups.push({ id: g.id, name: g.name, say: g.say, ...(g.trouble ? { open: true } : {}) }); const own = [...g.list].filter((c) => !c.oneoff || c.state === 'running').sort((x, y) => worse.has(y.id) - worse.has(x.id) || size(y) - size(x));
    const show = g.key ? own.slice(0, 15) : own.filter((c) => c.state === 'running' || c.state === 'paused' || worse.has(c.id)).slice(0, 15), rest = own.length - show.length; for (const c of show) card.items.push(line(c, g));
    if (rest) card.items.push({ g: g.id, text: g.key ? `${rest} more` : `${plural(rest, 'more container')}, not running`, sub: '' });
  });
  if (groups.length > 12) card.items.push({ text: `${plural(groups.length - 12, 'more project')}.`, sub: 'docker compose ls -a shows them all.', lv: '' });
  card.foot = `Docker ${info.version}${info.os ? ` · ${info.os}` : ''}. Brynfort reads states and sizes: no environment values, and no files in containers.`;
  // disk: only what is built or downloaded again when needed. How much comes back is known afterwards
  const { cache, images, volumes } = df || {}, ended = list.filter((c) => c.state === 'exited' || c.state === 'created' || c.state === 'dead');
  if (cache?.free >= 500 * MB) card.items.push({ text: `Build cache: up to ${fmtDec(cache.free)} isn't in use.`, sub: 'Parts of earlier builds. The next build takes longer without them.', fix: { id: 'prune-builder', label: 'Clear build cache', confirm: 'Clear Docker\'s unused build cache? The next build takes longer. How much comes back is known afterwards.' } });
  if (images?.free >= 500 * MB) card.items.push({ text: `Images: ${fmtDec(images.free)} of ${fmtDec(images.size)} isn't used by any container.`, sub: 'The button removes only images without a name, which can be less. The command removes every image no container uses.', fix: { id: 'prune-images', label: 'Remove unnamed images', confirm: 'Remove images without a name that no container uses? Named images stay.' }, copy: { label: 'Copy: all unused', text: 'docker image prune -a' } });
  if (ended.length >= 3) card.items.push({ text: `${plural(ended.length, 'stopped container')}.`, sub: 'What was written inside one, outside a volume, is lost when it is removed. So Brynfort lists them and doesn\'t remove them.', copy: { label: 'Copy: list them', text: 'docker ps -a --filter status=exited --filter status=created' } });
  if (volumes?.free >= GB) card.items.push({ text: `Volumes not used by any container: ${fmtDec(volumes.free)}.`, sub: 'Volumes hold data (databases…), so Brynfort won\'t remove them. List them first.', copy: { label: 'Copy command', text: 'docker volume ls -f dangling=true' } });
  card.lv = worst(card.items); const first = card.items.find((i) => i.lv === 'bad') || card.items.find((i) => i.lv === 'warn');
  card.say = first ? first.text : !run.length ? 'Docker is running, with no containers running.' : `${plural(run.length, 'container')} running.${known ? '' : ' Their memory couldn\'t be read this time.'}`;
  return card;
}

module.exports = { judge, vmApp };
