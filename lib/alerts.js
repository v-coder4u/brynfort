// One-click fixes for Brynfort's alerts. When memory runs low, the notification itself offers a fix
// ("Stop shop-web (1.4 GB)", "Stop 3 leftovers") instead of only opening the dashboard.
// The server keeps each notice's actions and does the work itself (POST /api/notice-action with the notice and
// action ids), so the menu-bar app never sends a process id: it can only pick one of the fixes Brynfort offered.
// Pure: no I/O, so it is tested on its own (test/alerts.test.js).

const MB = 2 ** 20, GB = 2 ** 30;
const WORTH = 300 * MB;  // a server smaller than this frees too little to offer
const MAX_FIXES = 2;     // plus "Quiet for 1 hour": macOS shows the first few, the rest under Options
const KEEP_MIN = 30;     // an action older than this is refused: memory has moved on since

const size = (b) => (b >= GB ? (b / GB).toFixed(1) + ' GB' : Math.round(b / MB) + ' MB');
const servers = (s) => [...(s.services || []), ...(s.detected || [])].filter((x) => x.running && x.rss > 0);

// The fixes for a low-memory alert, best first. Only things Brynfort itself started or found as your dev servers,
// and leftover test browsers: never Claude, databases, Docker or apps, which hold work it can't see.
function memoryFixes(s) {
  const out = [], used = new Set();
  const all = servers(s);
  const leak = (s.leaks || [])[0];
  const leaking = leak && all.find((x) => (x.pids || []).includes(leak.pid));
  if (leaking) {
    out.push(leaking.detected
      ? { kind: 'stop-server', server: leaking.id, label: `Stop ${leaking.name} (${size(leaking.rss)})` }
      : { kind: 'restart-server', server: leaking.id, label: `Restart ${leaking.name} (${size(leaking.rss)})` });
    used.add(leaking.id);
  }
  for (const x of [...all].sort((a, b) => b.rss - a.rss)) {
    if (out.length >= MAX_FIXES) break;
    if (used.has(x.id) || x.rss < WORTH) continue;
    out.push({ kind: 'stop-server', server: x.id, label: `Stop ${x.name} (${size(x.rss)})` }); used.add(x.id);
  }
  const left = s.orphans || [];
  if (out.length < MAX_FIXES && left.length) {
    const rss = left.reduce((a, p) => a + (p.rss || 0), 0);
    out.push({ kind: 'free', label: `Stop ${left.length} leftover${left.length > 1 ? 's' : ''} (${size(rss)})` });
  }
  out.push({ kind: 'snooze', label: 'Quiet for 1 hour' });
  return out;
}

// gives each action an id the notice is answered with ("a0", "a1", ...)
const withIds = (actions) => (actions || []).slice(0, MAX_FIXES + 2).map((a, i) => ({ ...a, id: 'a' + i }));

// Can this action still run? Returns null when it can, else why not (shown to the person).
function stale(notice, action, now, s) {
  if (!notice || !action) return 'That alert is gone. Open Brynfort to see what is using memory now.';
  if (action.done) return 'Already done.';
  if (now - notice.t > KEEP_MIN * 60000) return 'That alert is old, so Brynfort did nothing. Open Brynfort to see what is using memory now.';
  if ((action.kind === 'stop-server' || action.kind === 'restart-server') && !servers(s || {}).some((x) => x.id === action.server))
    return `${action.label.replace(/^(Stop|Restart) /, '').replace(/ \(.*\)$/, '')} isn't running any more.`;
  return null;
}

module.exports = { memoryFixes, withIds, stale, size, KEEP_MIN };
