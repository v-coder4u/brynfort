// Docker (Docker Desktop, OrbStack, Colima, Podman with a docker CLI). Pure: takes the CLI's JSON lines.
// On a Mac every container runs inside one Linux VM, and the VM keeps the memory it was given whether containers
// use it or not: the biggest win is usually a smaller VM. Volumes hold data, so Brynfort never offers to remove them.
const { bytes, fmt, fmtDec, plural, worst, GB, MB } = require('./common.js');

const jsonLines = (text) => String(text || '').split('\n').map((l) => { try { return l.trim() ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);

function parseInfo(text) { try { const j = JSON.parse(String(text || '').trim()); return j && typeof j === 'object' ? j : null; } catch { return null; } }
// docker stats --no-stream --format '{{json .}}'
function parseStats(text) {
  return jsonLines(text).map((s) => {
    const [use, limit] = String(s.MemUsage || '').split('/').map((x) => bytes(x));
    return { id: String(s.ID || s.Container || '').slice(0, 64), name: String(s.Name || ''), mem: use || 0, limit: limit || 0, memPct: parseFloat(s.MemPerc) || 0, cpu: parseFloat(s.CPUPerc) || 0 };
  }).filter((s) => s.id && /^[\w.-]+$/.test(s.id));
}
// docker system df --format '{{json .}}' → { Images: {size, reclaimable, count, active}, ... }
function parseDf(text) {
  const out = {};
  for (const r of jsonLines(text)) {
    const rec = String(r.Reclaimable || '').match(/^([\d.]+\s*[kKMGT]?i?B)/);
    out[r.Type] = { size: bytes(r.Size) || 0, reclaimable: rec ? bytes(rec[1]) || 0 : 0, count: +r.TotalCount || 0, active: +r.Active || 0 };
  }
  return out;
}

// which app runs the VM, and how to give it less memory
function vmApp(info, procs) {
  const os = String(info?.OperatingSystem || ''), cmd = (procs || []).map((p) => p.command).join('\n');
  if (/orbstack/i.test(os) || /OrbStack/.test(cmd)) return { app: 'OrbStack', how: 'OrbStack → Settings → System → Memory limit, or:', copy: 'orb config set memory_mib 4096' };
  if (/colima/i.test(os) || /colima/.test(cmd)) return { app: 'Colima', how: 'Restart Colima with less memory:', copy: 'colima stop && colima start --memory 4' };
  if (/podman/i.test(os) || /podman/.test(cmd)) return { app: 'Podman', how: 'Recreate the Podman machine with less memory:', copy: 'podman machine stop && podman machine set --memory 4096 && podman machine start' };
  if (/rancher/i.test(os)) return { app: 'Rancher Desktop', how: 'Rancher Desktop → Preferences → Virtual Machine → Memory.', copy: null };
  return { app: 'Docker Desktop', how: 'Docker Desktop → Settings → Resources → Memory limit.', copy: null };
}

// installed: the CLI or an app exists; running: the daemon answered (info parsed); vmRss: memory of the VM processes
function judge({ installed, info, stats, df, exited, vmRss, procs }) {
  const card = { id: 'docker', name: 'Docker', found: !!(installed || vmRss), items: [], ro: [], link: { page: 'data', label: 'Containers & databases' } };
  if (!info) {
    card.lv = 'ok';
    card.say = vmRss > 200 * MB ? `Docker's VM is using ${fmt(vmRss)}, but Docker isn't answering.` : 'Docker isn\'t running, so it takes no memory now.';
    if (vmRss > 200 * MB) card.items.push({ text: 'The VM may be starting, stuck or from another tool (Colima, Podman, a VM app).', sub: 'If you aren\'t using containers, quit the app that runs it.', lv: 'warn' });
    return card;
  }
  const vmApp_ = vmApp(info, procs), vmMem = +info.MemTotal || 0, used = stats.reduce((a, s) => a + s.mem, 0);
  card.ro = [[fmt(vmRss || vmMem), 'the VM holds'], [fmt(used), 'containers use'], [stats.length, 'running'], [fmtDec(Object.values(df || {}).reduce((a, t) => a + t.size, 0)), 'on disk']];
  // the VM: memory macOS gave it against what containers really use
  const fit = Math.max(1, Math.ceil(((used || 512 * MB) * 2) / GB)); // GB that would hold what runs now, twice over
  if (vmMem >= 1.5 * GB && used < vmMem * 0.35 && fit * GB < vmMem * 0.8) {
    card.items.push({ text: `${vmApp_.app}'s VM may use up to ${fmt(vmMem)}; your containers use ${fmt(used)}.`, sub: `${vmApp_.how} About ${fit} GB would fit what you run now, and the VM gives memory back to macOS slowly, if at all.`,
      mb: vmRss || vmMem, lv: vmRss > 3 * GB ? 'warn' : '', ...(vmApp_.copy ? { copy: { label: 'Copy command', text: vmApp_.copy.replace(/\b4096\b/, String(fit * 1024)).replace(/--memory 4\b/, `--memory ${fit}`) } } : {}) });
  }
  // containers near their own limit get killed by the kernel (exit 137)
  for (const s of stats.filter((s) => s.limit && s.limit < vmMem * 0.95 && s.memPct >= 90))
    card.items.push({ text: `${s.name} is at ${Math.round(s.memPct)}% of its memory limit (${fmt(s.limit)}).`, sub: 'Over it, Docker kills it (exit code 137). Raise its limit (mem_limit / deploy.resources.limits.memory in compose).', lv: 'warn', mb: s.mem });
  for (const s of [...stats].sort((a, b) => b.mem - a.mem).slice(0, 5).filter((s) => s.mem >= 100 * MB))
    card.items.push({ text: `${s.name}: ${fmt(s.mem)}`, sub: `CPU ${s.cpu.toFixed(0)}%`, mb: s.mem, fix: { id: `stop:${s.id}`, label: 'Stop', confirm: `Stop the container ${s.name}? Its data in volumes is kept.` } });
  // disk Docker can give back: build cache and dangling images are rebuilt or re-pulled when needed
  const bc = df?.['Build Cache'], im = df?.Images, ct = df?.Containers;
  if (bc && bc.reclaimable >= 500 * MB) card.items.push({ text: `Build cache: ${fmtDec(bc.reclaimable)} can go.`, sub: 'Layers from earlier builds. The next build takes longer.', fix: { id: 'prune-builder', label: 'Clear build cache', confirm: `Clear Docker's build cache (${fmtDec(bc.reclaimable)})?` } });
  if (im && im.reclaimable >= 500 * MB) card.items.push({ text: `Images: ${fmtDec(im.reclaimable)} of ${fmtDec(im.size)} isn't used by any container.`, sub: 'Untagged (dangling) images go with the button; to remove every unused image run the command.', fix: { id: 'prune-images', label: 'Remove dangling images', confirm: 'Remove dangling (untagged) images?' }, copy: { label: 'Copy: all unused', text: 'docker image prune -a' } });
  if (exited >= 3 && ct && ct.reclaimable >= 50 * MB) card.items.push({ text: `${plural(exited, 'stopped container')} keep ${fmtDec(ct.reclaimable)}.`, fix: { id: 'prune-containers', label: 'Remove stopped', confirm: `Remove ${plural(exited, 'stopped container')}? Volumes are kept.` } });
  const vol = df?.['Local Volumes'];
  if (vol && vol.reclaimable >= GB) card.items.push({ text: `Volumes not used by any container: ${fmtDec(vol.reclaimable)}.`, sub: 'Volumes hold data (databases…), so Brynfort won\'t remove them. List them first.', copy: { label: 'Copy command', text: 'docker volume ls -f dangling=true' } });
  card.lv = worst(card.items);
  card.say = card.items.some((i) => i.lv === 'warn') ? (card.items.find((i) => i.lv === 'warn').text) : stats.length ? `${plural(stats.length, 'container')} running.` : 'Docker is running with no containers.';
  return card;
}

module.exports = { parseInfo, parseStats, parseDf, judge, vmApp };
