// Linux versions of Brynfort's macOS-specific readings. The parse* functions take plain text
// (from /proc or a command) so they can be tested anywhere; the rest read the live system.
const fs = require('fs');
const path = require('path');

// /proc/meminfo → the same shape server.js builds from vm_stat on macOS
function parseMeminfo(text) {
  const kb = {};
  for (const line of text.split('\n')) { const m = line.match(/^(\w+(?:\(\w+\))?):\s+(\d+)/); if (m) kb[m[1]] = +m[2] * 1024; }
  const total = kb.MemTotal || 0;
  const available = kb.MemAvailable ?? ((kb.MemFree || 0) + (kb.Cached || 0) + (kb.Buffers || 0));
  const cached = Math.max(0, (kb.Cached || 0) + (kb.Buffers || 0) + (kb.SReclaimable || 0) - (kb.Shmem || 0));
  return {
    total, used: Math.max(0, total - available),
    app: kb.AnonPages || 0,
    wired: (kb.SUnreclaim || 0) + (kb.KernelStack || 0) + (kb.PageTables || 0),
    compressed: kb.Zswap || 0, compressedStored: kb.Zswapped || 0,
    cached,
    swapTotal: kb.SwapTotal || 0, swapUsed: Math.max(0, (kb.SwapTotal || 0) - (kb.SwapFree || 0)),
    // macOS reports a "free percentage"; MemAvailable / MemTotal is Linux's closest equivalent
    freePct: total ? Math.round((100 * available) / total) : -1,
  };
}
// /proc/vmstat → bytes moved between memory and swap since the start (both ways), or null
function parseSwapMoved(text, page = 4096) {
  const n = (k) => { const m = text.match(new RegExp(`^${k} (\\d+)$`, 'm')); return m ? +m[1] : null; };
  const i = n('pswpin'), o = n('pswpout');
  return i == null || o == null ? null : (i + o) * page;
}
let PAGE = 0; // most systems: 4 KB; some ARM ones 16 or 64
function pageSize() {
  if (!PAGE) { try { PAGE = +fs.readFileSync('/proc/self/smaps', 'utf8').match(/^KernelPageSize:\s+(\d+) kB/m)[1] * 1024; } catch { PAGE = 4096; } }
  return PAGE;
}
function memory() {
  const mem = parseMeminfo(fs.readFileSync('/proc/meminfo', 'utf8'));
  try { mem.swapMoved = parseSwapMoved(fs.readFileSync('/proc/vmstat', 'utf8'), pageSize()); } catch { mem.swapMoved = null; }
  if (process.env.DEVMON_SIMULATE_FREE) mem.freePct = +process.env.DEVMON_SIMULATE_FREE;
  return mem;
}

// `ss -Htlnp` → { pid: ['3000', …] }. Only your own processes show a pid without root, which is all Brynfort needs.
function parseSs(text) {
  const map = {};
  for (const line of text.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const local = cols.find((c, i) => i >= 3 && /:\d+$/.test(c));
    if (!local) continue;
    const port = local.split(':').pop();
    for (const m of line.matchAll(/pid=(\d+)/g)) (map[m[1]] ||= new Set()).add(port);
  }
  for (const k in map) map[k] = [...map[k]];
  return map;
}

// the same lines → { '5432': [{ pid, host }] }, with the address, and pid 0 where the program belongs to another account
function portHolders(text) {
  const held = {};
  for (const line of text.split('\n')) {
    const local = line.trim().split(/\s+/).find((c, i) => i >= 3 && /:\d+$/.test(c)); if (!local) continue;
    const port = local.split(':').pop(), host = local.slice(0, -port.length - 1).replace(/^\[|\]$/g, '').replace(/^::ffff:/, '').replace(/%.*$/, '');
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((m) => +m[1]);
    for (const pid of pids.length ? pids : [0]) (held[port] ||= []).push({ pid, host });
  }
  return held;
}

function cwdOf(pid) {
  try { return fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return ''; }
}

// Kernel OOM-killer lines (journalctl -k or dmesg) → the pids it killed
function parseOomKills(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.match(/(?:Out of memory|Memory cgroup out of memory|oom-kill|oom_reaper).*?(?:Killed process|reaped process)\s+(\d+)\s+\(([^)]*)\)/i);
    if (m) out.push({ pid: +m[1], name: m[2], line: line.trim().slice(0, 260) });
  }
  return out;
}

// ps on Linux (procps): BSD-style -ax mixes badly with -o here, so use -e; uid instead of user (names get truncated)
const PS_ARGS = ['-e', '-ww', '-o', 'pid=,ppid=,pgid=,rss=,%cpu=,etime=,uid=,args='];

// ps's %cpu here is the average over a process's whole life: one that was busy this morning looks busy all day, and one
// that wakes up after hours looks idle. So the time it used since the last look is counted, from /proc (in 1/100 s).
function cpuTime(pid) {
  try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), f = s.slice(s.lastIndexOf(')') + 2).split(' '); return { start: f[19], used: +f[11] + +f[12] }; } catch { return null; }
}
// sets p.cpu, and p.recent: true (measured since the last look), false (first look: not known yet) or null (can't be
// read). was: what the last call returned. A pid with another start time is another process.
function recentCpu(list, was, now, read = cpuTime) {
  const next = new Map();
  for (const p of list) {
    const t = read(p.pid, p), o = was.get(p.pid);
    if (!t || !Number.isFinite(t.used)) { p.recent = null; continue; }
    if (!o || o.start !== t.start || now < o.t || t.used < o.used) { p.recent = false; next.set(p.pid, { ...t, t: now, cpu: null }); continue; }
    if (now - o.t < 1000) { p.recent = o.cpu != null; if (p.recent) p.cpu = o.cpu; next.set(p.pid, o); continue; } // too soon to say anything new
    p.cpu = Math.round(((t.used - o.used) * 10 / (now - o.t)) * 1000) / 10; p.recent = true; // 1/100 s → ms, per ms, in %
    next.set(p.pid, { ...t, t: now, cpu: p.cpu });
  }
  return next;
}

// caches in the XDG locations Linux tools use (macOS ones live under ~/Library)
const HOME_CACHES = [
  ['.cache/yarn', 'Yarn cache'], ['.local/share/pnpm/store', 'pnpm store'], ['.cache/pip', 'pip cache'], ['.cache/go-build', 'Go build cache'],
  ['.cache/ms-playwright', 'Playwright browsers'], ['.cache/google-chrome', 'Chrome cache'], ['.cache/chromium', 'Chromium cache'],
  ['.cache/BraveSoftware', 'Brave cache'], ['.cache/microsoft-edge', 'Edge cache'], ['.cache/mozilla/firefox', 'Firefox cache'], ['.cache/Homebrew', 'Homebrew downloads'],
  ['.cache/composer', 'Composer cache'], ['.cache/deno', 'Deno cache'], ['.cache/JetBrains', 'JetBrains IDE caches'],
];

// systemd user service, the Linux counterpart of the macOS LaunchAgent
// KillMode=process: stopping or restarting Brynfort stops only Brynfort. systemd's default also kills everything the
// service started, which would take the dev servers Brynfort runs down with every update.
function systemdUnit(node, serverJs, stateDir) {
  return `[Unit]
Description=Brynfort memory guard
After=default.target

[Service]
ExecStart=${node} ${serverJs}
Restart=always
RestartSec=3
KillMode=process
Environment=DEVMON_SUPERVISED=1
Environment=DEVMON_HOME=${stateDir}
StandardOutput=append:${path.join(stateDir, 'logs', 'server.log')}
StandardError=append:${path.join(stateDir, 'logs', 'server.log')}

[Install]
WantedBy=default.target
`;
}

// `brynfort install`: run the version just installed, also when an older one is running. `enable --now` leaves a running
// service as it is, and a copy started by hand (`npx brynfort`) would keep the port from the service.
// h: { systemctl(args) (throws if it fails), running() → version | 'starting' (no first reading yet) | 'other' (not Brynfort) | null, pids() on the port, kill(pid), sleep(ms) }
async function startUnit(h, version) {
  await h.systemctl(['daemon-reload']); // first, so the stop below already follows the new unit's KillMode
  await h.systemctl(['enable', 'devmon.service']);
  await h.systemctl(['stop', 'devmon.service']);
  let now = await h.running();
  if (now && now !== 'other') { // proved to be Brynfort, and not the service: a copy started by hand
    for (const pid of await h.pids()) { try { h.kill(pid); } catch {} }
    for (let i = 0; i < 25 && now; i++) { await h.sleep(200); now = await h.running(); }
  }
  await h.systemctl(['start', 'devmon.service']);
  if (now === 'other') return { ok: false, why: 'other' };
  for (let i = 0; i < 50; i++) { now = await h.running(); if (now === version) return { ok: true }; await h.sleep(200); }
  return { ok: false, why: !now || now === 'starting' ? 'silent' : now === 'other' ? 'other' : 'old' };
}

// the shell a dev server's command runs in: the person's own login shell when it takes `-lc` and this syntax (many
// machines have no zsh; fish and nologin don't fit), else bash, else sh
function loginShell(own, exists = fs.existsSync) {
  if (own && /\/(zsh|bash|ksh|dash|sh)$/.test(own) && exists(own)) return own;
  return ['/bin/bash', '/usr/bin/bash'].find((x) => exists(x)) || '/bin/sh';
}

module.exports = { parseSwapMoved, cpuTime, recentCpu, parseMeminfo, memory, parseSs, portHolders, cwdOf, parseOomKills, PS_ARGS, HOME_CACHES, systemdUnit, startUnit, loginShell };
