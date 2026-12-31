// Shared by the stack cards (lib/stacks/*.js): sizes, and the shape every stack returns.
//
// on: something of it runs now (true, false, or null when that couldn't be told); use: bytes of memory it holds, null when unknown
// A stack card: { id, name, found, on, use, lv: ok|warn|bad|'', say, ro: [[value, label]], items: [item], link?: {page, label} }
// An item: { text, sub?, mb?, lv?, fix?: { id, label, confirm? }, copy?: { label, text } }
// A fix is only an id here: the server keeps the last view and runs the fix it offered (POST /api/stacks/fix), so the
// page never sends a command, a pid or a container name of its own. `copy` is a command for the person to run.

const KB = 1024, MB = KB * 1024, GB = MB * 1024;
// "95.3MiB", "7.66GiB", "1.2GB", "512kB", "0B" (Docker), "256Mi", "1Gi", "500M", "128974848" (Kubernetes)
function bytes(s) {
  const m = String(s == null ? '' : s).trim().match(/^([\d.]+)\s*([kKMGTPE]?)(i?)(B?)$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  const p = { '': 0, k: 1, K: 1, M: 2, G: 3, T: 4, P: 5, E: 6 }[m[2]];
  return Math.round(n * (m[3] ? 1024 : 1000) ** p);
}
const fmt = (b) => (b >= GB ? `${(b / GB).toFixed(1).replace(/\.0$/, '')} GB` : b >= MB || !b ? `${Math.round((b || 0) / MB)} MB` : `${Math.max(0, Math.round(b / KB))} KB`);
// disk sizes the way Docker prints them (decimal: 1 GB = 10^9 bytes), so Brynfort's number matches `docker system df`
const fmtDec = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.round((b || 0) / 1e6)} MB`);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// the worst level of a card's items ('' counts as nothing to say)
const worst = (items) => (items.some((i) => i.lv === 'bad') ? 'bad' : items.some((i) => i.lv === 'warn') ? 'warn' : 'ok');
// a process's own name: the program, or the script it runs ("train.py", "-m pytest" → "pytest")
function progName(command) {
  const words = String(command || '').trim().split(/\s+/);
  const prog = (words[0] || '').split('/').pop();
  if (/^python[\d.]*$/.test(prog)) {
    const m = words.indexOf('-m');
    if (m > 0 && words[m + 1]) return words[m + 1];
    const script = words.slice(1).find((w) => !w.startsWith('-'));
    return script ? script.split('/').pop() : prog;
  }
  return prog;
}

module.exports = { bytes, fmt, fmtDec, plural, worst, progName, KB, MB, GB };
