// The Network page. Pure: command output in, numbers out (tested on real-format text in test/network.test.js).
// macOS: `netstat -ibn` (bytes per interface, every sample), `nettop -P -x` (bytes per app: always watching, because
// it forgets a connection that closed before it looked) and `lsof -nP -iTCP -sTCP:ESTABLISHED` (connections). Linux: /proc/net/dev and `ss -Htnp`.
// Addresses are never looked up (no DNS): Brynfort makes no network requests of its own for this.

// the interfaces that are real traffic: Wi-Fi and Ethernet (a VPN's utun carries the same bytes again)
const PHYSICAL = /^(en|eth|wl|ww)/;

// netstat -ibn → { down, up, local } total bytes: the Link rows; the address column is empty for some, so the byte
// counts are read from the end (Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll)
function parseNetstat(text) {
  const out = { down: 0, up: 0, local: 0, by: {} };
  for (const l of String(text).split('\n')) {
    const f = l.trim().split(/\s+/);
    if (f.length < 8 || !/^<Link#\d+>$/.test(f[2])) continue;
    const name = f[0].replace(/\*$/, ''), ib = +f[f.length - 5], ob = +f[f.length - 2];
    if (!Number.isFinite(ib) || !Number.isFinite(ob)) continue;
    if (name === 'lo0') { out.local += ib; out.by[name] = [0, 0, ib]; }
    else if (PHYSICAL.test(name)) { out.down += ib; out.up += ob; out.by[name] = [ib, ob, 0]; }
  }
  return out;
}
// /proc/net/dev → the same
function parseProcNetDev(text) {
  const out = { down: 0, up: 0, local: 0, by: {} };
  for (const l of String(text).split('\n')) {
    const m = l.match(/^\s*([^:\s]+):\s*(.*)$/); if (!m) continue;
    const f = m[2].trim().split(/\s+/).map(Number); if (f.length < 9) continue;
    if (m[1] === 'lo') { out.local += f[0]; out.by.lo = [0, 0, f[0]]; }
    else if (PHYSICAL.test(m[1])) { out.down += f[0]; out.up += f[8]; out.by[m[1]] = [f[0], f[8], 0]; }
  }
  return out;
}
// bytes moved since the last reading, interface by interface. `seen` (kept by the caller) remembers every interface's counters.
// Not the difference of two sums: an interface that drops out of one reading and comes back would then count its whole
// lifetime again (0.10 and earlier did: hundreds of GB "today"). So: a new interface only sets its starting point, one
// that comes back goes on from where it was, and a counter that dips and returns adds only what lies beyond the old value.
function moved(seen, by) {
  const out = [0, 0, 0];
  for (const [name, now] of Object.entries(by)) {
    const was = seen.get(name);
    if (!was) { seen.set(name, now.map((v) => ({ v, peak: 0 }))); continue; }
    now.forEach((v, i) => {
      const c = was[i];
      if (v < c.v) c.peak = Math.max(c.peak, c.v);
      else if (c.peak && v >= c.peak) { out[i] += v - c.peak; c.peak = 0; }
      else out[i] += v - c.v;
      c.v = v;
    });
  }
  return { down: out[0], up: out[1], local: out[2] };
}

// nettop's log for several readings (-L 3): each starts with the column names
const parseNettopSamples = (text) => String(text).split(/^,bytes_in,bytes_out,?[ \t]*$/m).slice(1).map(parseNettop);
// one reading → [{ pid, name, in, out }] (bytes of the connections nettop knows, not since the process started)
function parseNettop(text) {
  const out = [];
  for (const l of String(text).split('\n')) {
    const m = l.match(/^(.+)\.(\d+),(\d+),(\d+),?\s*$/);
    if (m) out.push({ pid: +m[2], name: m[1], in: +m[3], out: +m[4] });
  }
  return out;
}

// what kind of address: this Mac, the local network, or the internet
function scopeOf(host) {
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  if (/^127\.|^::1$|^localhost$|^::ffff:127\./.test(h)) return 'local';
  if (/^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^fe80:|^f[cd][0-9a-f]{2}:/.test(h)) return 'lan';
  return 'internet';
}
// "1.2.3.4:443" / "[2606:4700::1]:443" → [host, port]
function hostPort(s) {
  const m = String(s).match(/^\[?(.*?)\]?:(\d+|\*)$/);
  return m ? [m[1], +m[2] || 0] : [String(s), 0];
}
// lsof -nP -iTCP -sTCP:ESTABLISHED → [{ pid, local: [host, port], remote: [host, port] }]
function parseLsofTcp(text) {
  const out = [];
  for (const l of String(text).split('\n')) {
    const m = l.match(/^\S+\s+(\d+)\s.*\bTCP\s+(\S+)->(\S+)\s+\(ESTABLISHED\)/);
    if (m) out.push({ pid: +m[1], local: hostPort(m[2]), remote: hostPort(m[3]) });
  }
  return out;
}
// ss -Htnp state established → the same ("0 0 10.0.0.2:5432 10.0.0.3:51234 users:(("node",pid=12,fd=4))")
function parseSsTcp(text) {
  const out = [];
  for (const l of String(text).split('\n')) {
    const f = l.trim().split(/\s+/); if (f.length < 4) continue;
    const pid = (l.match(/pid=(\d+)/) || [])[1];
    if (pid) out.push({ pid: +pid, local: hostPort(f[2]), remote: hostPort(f[3]) });
  }
  return out;
}

// a process's app, by Brynfort's names: its group ("Chrome") when there is one, else its own name without the arguments
// ps glued on ("Brynfort /Users/…")
const appName = (p, fallback) => (p ? (p.group && !/ \+ other apps$/.test(p.group) ? p.group : String(p.name).replace(/ \/.*$/, '')) : fallback);

// per app: speed now, today's total, and who it talks to
// used: [{ name, down, up }] bytes per app over the last `secs` seconds; today: the same since midnight (lib/net-usage.js)
// procs: Map pid → { name, group } (Brynfort's own names: "Chrome", not "Google Chrome H")
function apps({ used = [], secs = 1, measured = false, today = [], conns = [], procs = new Map() }) {
  const by = new Map(), day = new Map(today.map((a) => [a.name, a]));
  const get = (key) => { if (!by.has(key)) by.set(key, { name: key, pids: new Set(), down: 0, up: 0, conns: 0, internet: new Set(), lan: 0, local: 0 }); return by.get(key); };
  for (const u of used) { const a = get(u.name); a.down += u.down / secs; a.up += u.up / secs; }
  for (const c of conns) {
    const a = get(appName(procs.get(c.pid), `PID ${c.pid}`)); a.pids.add(c.pid); a.conns++;
    const sc = scopeOf(c.remote[0]);
    if (sc === 'internet') a.internet.add(c.remote[0]); else if (sc === 'lan') a.lan++; else a.local++;
  }
  return [...by.values()].filter((a) => a.down + a.up > 0 || a.conns)
    .map((a) => ({ name: a.name, pids: [...a.pids].slice(0, 20), down: Math.round(a.down), up: Math.round(a.up), totalIn: day.get(a.name)?.down || 0, totalOut: day.get(a.name)?.up || 0, measured,
      conns: a.conns, internet: a.internet.size, hosts: [...a.internet].slice(0, 4), lan: a.lan, local: a.local }))
    .sort((a, b) => b.down + b.up - (a.down + a.up) || b.totalIn + b.totalOut - (a.totalIn + a.totalOut));
}

// how many open connections each listening port has from someone else (a browser tab, an API client):
// none for a long time = a server nobody is using
function visitors(conns, ports) {
  const want = new Set(ports.map(Number)), n = new Map();
  for (const c of conns) if (want.has(c.local[1]) && c.local[1] !== c.remote[1]) n.set(c.local[1], (n.get(c.local[1]) || 0) + 1);
  return Object.fromEntries([...want].map((p) => [p, n.get(p) || 0]));
}

module.exports = { parseNetstat, parseProcNetDev, moved, parseNettop, parseNettopSamples, parseLsofTcp, parseSsTcp, scopeOf, hostPort, appName, apps, visitors, PHYSICAL };
