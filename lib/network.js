// The Network page. Pure: command output in, numbers out (tested on real-format text in test/network.test.js).
// macOS: `netstat -ibn` (bytes per interface, every sample), `nettop -P -L 1 -x` (bytes per app: it takes ~0.7 s, so
// every 30 s for the daily totals in lib/net-usage.js, and every few seconds only while the page is open) and `lsof -nP -iTCP -sTCP:ESTABLISHED` (connections). Linux: /proc/net/dev and `ss -Htnp`.
// Addresses are never looked up (no DNS): Brynfort makes no network requests of its own for this.

// the interfaces that are real traffic: Wi-Fi and Ethernet (a VPN's utun carries the same bytes again)
const PHYSICAL = /^(en|eth|wl|ww)/;

// netstat -ibn → { down, up, local } total bytes: the Link rows; the address column is empty for some, so the byte
// counts are read from the end (Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll)
function parseNetstat(text) {
  const out = { down: 0, up: 0, local: 0 };
  for (const l of String(text).split('\n')) {
    const f = l.trim().split(/\s+/);
    if (f.length < 8 || !/^<Link#\d+>$/.test(f[2])) continue;
    const name = f[0].replace(/\*$/, ''), ib = +f[f.length - 5], ob = +f[f.length - 2];
    if (!Number.isFinite(ib) || !Number.isFinite(ob)) continue;
    if (name === 'lo0') out.local += ib;
    else if (PHYSICAL.test(name)) { out.down += ib; out.up += ob; }
  }
  return out;
}
// /proc/net/dev → the same
function parseProcNetDev(text) {
  const out = { down: 0, up: 0, local: 0 };
  for (const l of String(text).split('\n')) {
    const m = l.match(/^\s*([^:\s]+):\s*(.*)$/); if (!m) continue;
    const f = m[2].trim().split(/\s+/).map(Number); if (f.length < 9) continue;
    if (m[1] === 'lo') out.local += f[0];
    else if (PHYSICAL.test(m[1])) { out.down += f[0]; out.up += f[8]; }
  }
  return out;
}
// two readings → bytes per second (a counter that went backwards, after sleep or an interface reset, gives 0)
function rate(prev, cur, secs) {
  if (!prev || !(secs > 0)) return null;
  const r = (k) => Math.max(0, (cur[k] - prev[k]) / secs);
  return { down: r('down'), up: r('up'), local: r('local') };
}

// nettop -P -L 1 -x -J bytes_in,bytes_out → [{ pid, name, in, out }] (bytes since each process started)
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
// ps glued on ("DevMonBar /Users/…")
const appName = (p, fallback) => (p ? (p.group && !/ \+ other apps$/.test(p.group) ? p.group : String(p.name).replace(/ \/.*$/, '')) : fallback);

// per app: traffic since last time (rates), totals, and who it talks to
// procs: Map pid → { name, group } (Brynfort's own names: "Chrome", not "Google Chrome H")
// prev: Map pid → { in, out, t } from the last call (changed in place to this call's readings)
function apps({ nettop = [], conns = [], procs = new Map(), prev = new Map(), now }) {
  const by = new Map();
  const appOf = (pid, fallback) => appName(procs.get(pid), fallback);
  const get = (key) => { if (!by.has(key)) by.set(key, { name: key, pids: new Set(), down: 0, up: 0, totalIn: 0, totalOut: 0, conns: 0, internet: new Set(), lan: 0, local: 0, measured: false }); return by.get(key); };
  const seen = new Set();
  for (const r of nettop) {
    seen.add(r.pid);
    const a = get(appOf(r.pid, r.name)); a.pids.add(r.pid); a.totalIn += r.in; a.totalOut += r.out;
    const p = prev.get(r.pid);
    if (p && now > p.t && r.in >= p.in && r.out >= p.out) { const s = (now - p.t) / 1000; a.down += (r.in - p.in) / s; a.up += (r.out - p.out) / s; a.measured = true; }
    prev.set(r.pid, { in: r.in, out: r.out, t: now });
  }
  for (const pid of prev.keys()) if (!seen.has(pid) && nettop.length) prev.delete(pid);
  for (const c of conns) {
    const a = get(appOf(c.pid, `PID ${c.pid}`)); a.pids.add(c.pid); a.conns++;
    const sc = scopeOf(c.remote[0]);
    if (sc === 'internet') a.internet.add(c.remote[0]); else if (sc === 'lan') a.lan++; else a.local++;
  }
  return [...by.values()].filter((a) => a.down + a.up > 0 || a.conns || a.totalIn + a.totalOut > 0)
    .map((a) => ({ name: a.name, pids: [...a.pids].slice(0, 20), down: Math.round(a.down), up: Math.round(a.up), totalIn: a.totalIn, totalOut: a.totalOut, measured: a.measured,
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

module.exports = { parseNetstat, parseProcNetDev, rate, parseNettop, parseLsofTcp, parseSsTcp, scopeOf, hostPort, appName, apps, visitors, PHYSICAL };
