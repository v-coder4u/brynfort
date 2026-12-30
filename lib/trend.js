// Smarter, step 4: a leak or just warming up? Pure: takes up to 30 minutes of memory readings for one program or
// server and says what its memory is doing, in words, with how long until it reaches its limit. Rules only, from a
// straight-line fit over the whole window and over each half of it:
//   leak     rises in a steady line (the fit explains most of the change) and is not slowing down. Never said of Java
//            (opts.java): its memory climbs in just such a line until it next cleans up, which can take over an hour
//   rising   going up, but not steadily enough, or not for long enough, to call it a leak
//   settled  rose, then levelled off: what a server does while it starts and warms its caches
//   bursty   up and down with work (a build, a test run), with no steady climb under it
//   flat     not changing much
//   new      fewer than 8 minutes of readings: too soon to tell
const MB = 2 ** 20, MIN = 60000;
const WINDOW = 30 * MIN, NEED = 8 * MIN;

// least-squares line through [t, bytes]: slope in MB/min, and r² (how much of the change the line explains)
function fit(s) {
  const n = s.length; if (n < 3) return null;
  const mx = s.reduce((a, [t]) => a + t, 0) / n, my = s.reduce((a, [, v]) => a + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [t, v] of s) { sxy += (t - mx) * (v - my); sxx += (t - mx) ** 2; syy += (v - my) ** 2; }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { slope: slope * MIN / MB, r2: syy ? (sxy * sxy) / (sxx * syy) : 1 };
}

const r = (x) => Math.round(x);
const mins = (m) => (m < 1 ? 'under a minute' : m < 90 ? `about ${r(m)} min` : `about ${Math.round(m / 6) / 10} h`);

// samples: [[t, bytes]] oldest first · opts.now · opts.capBytes: its limit, if it has one
function trend(samples, opts = {}) {
  const now = opts.now ?? Date.now(), cap = opts.capBytes || 0;
  const s = (samples || []).filter(([t, v]) => now - t <= WINDOW && Number.isFinite(v));
  if (s.length < 6) return null;
  const spanMs = s[s.length - 1][0] - s[0][0], span = spanMs / MIN, rss = s[s.length - 1][1];
  const tail = s.filter(([t]) => now - t <= 10 * MIN), rf = tail.length >= 6 && tail[tail.length - 1][0] - tail[0][0] >= 2 * MIN ? fit(tail) : null;
  const recent = rf ? rf.slope : null;
  const out = { span: r(span), recent: recent == null ? null : Math.round(recent * 10) / 10 };
  if (spanMs < NEED) {
    const fast = recent != null && recent > 15;
    return { ...out, kind: 'new', slope: out.recent,
      say: fast ? `Growing ${r(recent)} MB/min, but it started ${r(span) || 'under a'} min ago: too soon to call it a leak.` : `Started ${r(span) < 1 ? 'under a minute' : `${r(span)} min`} ago: too soon to tell.` };
  }
  const all = fit(s), mid = s[0][0] + spanMs / 2;
  const a = fit(s.filter(([t]) => t <= mid)), b = fit(s.filter(([t]) => t > mid));
  const slope = all.slope, sa = a ? a.slope : slope, sb = b ? b.slope : slope;
  const lo = Math.min(...s.map(([, v]) => v)), hi = Math.max(...s.map(([, v]) => v));
  const grew = s[s.length - 1][1] - s[0][1];
  const toCap = cap > rss && slope > 0.5 ? (cap - rss) / MB / slope : cap && rss >= cap ? 0 : null;
  Object.assign(out, { slope: Math.round(slope * 10) / 10, r2: Math.round(all.r2 * 100) / 100, grew, toCapMin: toCap == null ? null : Math.round(toCap) });
  const capLine = toCap == null ? '' : toCap === 0 ? ' It is already past its limit.' : ` At this rate it reaches its limit in ${mins(toCap)}.`;

  const steady = slope >= 3 && all.r2 >= 0.75 && sb >= 0.5 * sa && sb >= 2 && (recent == null || recent >= 1);
  if (steady && opts.java)
    return { ...out, kind: 'rising', say: `It has grown a steady ${r(slope)} MB/min over the last ${r(span)} min. Java's memory climbs like this until it next cleans up, so this is normal or a possible leak: it can't be told from outside. What stays after a clean-up decides.${capLine}` };
  if (steady)
    return { ...out, kind: 'leak', say: `It has grown a steady ${r(slope)} MB/min over the last ${r(span)} min without levelling off: most likely a memory leak.${capLine} Restarting it gives the memory back.` };
  if (sa >= 3 && sb < 0.35 * sa && sb < 3 && (recent == null || recent < 5))
    return { ...out, kind: 'settled', say: `It grew by ${fmtMb(Math.max(0, grew))} and then levelled off. That is normal while a program starts up and fills its caches.` };
  // up and down: a straight line says little, so look at the low points instead. A leak under the bursts lifts the
  // floor (the lowest reading of the last third against the first third); work that comes and goes doesn't.
  if (all.r2 < 0.5 && (hi - lo) > 200 * MB && (hi - lo) > 0.25 * hi) {
    const third = spanMs / 3, floor = (from, to) => Math.min(...s.filter(([t]) => t >= from && t <= to).map(([, v]) => v));
    const creep = (floor(s[0][0] + 2 * third, now) - floor(s[0][0], s[0][0] + third)) / MB / (2 * third / MIN);
    if (creep < 3) return { ...out, kind: 'bursty', say: `It goes up and down with work (between ${fmtMb(lo)} and ${fmtMb(hi)}), like a build or a test run. Its low point isn't creeping up, so not a leak.` };
    const toCapC = cap > rss ? (cap - rss) / MB / creep : null;
    return { ...out, kind: 'rising', slope: Math.round(creep * 10) / 10, toCapMin: toCapC == null ? out.toCapMin : Math.round(toCapC),
      say: `It goes up and down, and its low point is creeping up about ${r(creep)} MB/min. Worth watching.${toCapC == null ? capLine : ` At this rate it reaches its limit in ${mins(toCapC)}.`}` };
  }
  if ((slope >= 3 && all.r2 >= 0.5) || (recent != null && recent > 15))
    return { ...out, kind: 'rising', say: `Rising about ${r(Math.max(slope, recent || 0))} MB/min, but not steadily enough to call it a leak yet.${capLine}` };
  return { ...out, kind: 'flat', say: Math.abs(grew) < 50 * MB ? 'Steady.' : `Steady, give or take ${fmtMb(Math.abs(grew))}.` };
}
const fmtMb = (b) => (b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(1)} GB` : `${r(b / MB)} MB`);

// one reading every 30 s for 30 min (60 points: light enough to keep for every process Brynfort tracks). For a
// server, bytes is its whole process tree added up. The history starts again when the program does (stopped, or
// memory dropped by more than half at once: a restart), so the time before a restart isn't counted.
const EVERY = 30000;
function record(hist, id, now, bytes, running = true) {
  if (!running) { hist.delete(id); return null; }
  let h = hist.get(id);
  const was = h && h.length ? h[h.length - 1][1] : 0;
  if (!h || (bytes < 0.5 * was && was - bytes > 20 * MB)) /* restarted; a tiny program halves by itself all the time */ hist.set(id, (h = []));
  if (h.length && now - h[h.length - 1][0] < EVERY - 2500) return h;
  h.push([now, bytes]);
  while (h.length && now - h[0][0] > WINDOW) h.shift();
  return h;
}

// the same history as a small line for the page: at most n points, [minutes ago, MB], oldest first; null while too short
function line(h, now, n = 30) {
  if (!h || h.length < 4) return null;
  const step = Math.max(1, (h.length - 1) / (n - 1)), out = [];
  for (let i = 0; Math.round(i) < h.length; i += step) { const [t, b] = h[Math.round(i)]; out.push([Math.round((now - t) / 6000) / 10, Math.round(b / 2 ** 20)]); }
  return out;
}

module.exports = { trend, line, record, fit, WINDOW, EVERY };
