// What a container is doing, and which of them need a look. Pure. Docker's own marks are facts ("Docker marked it");
// why something ended is only said when a mark says so: exit code 137 alone can be a slow stop, a kill, or memory.
'use strict';
const { fmt, plural, MB } = require('../stacks/common.js');
const HOUR = 36e5, MIN = 6e4;
const ago = (t, now) => { const s = Math.max(0, now - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const DATABASE = /(^|[/_-])(postgres|postgis|timescaledb|pgvector|redis|valkey|mysql|mariadb|mongo|cassandra|elasticsearch|opensearch|clickhouse|neo4j|couchdb|influxdb|mssql)/i;
const isDatabase = (c) => DATABASE.test(c.image);

function stateOf(c, now) {
  const at = c.end ? `, ${ago(c.end, now)}` : '', fresh = !!c.end && now - c.end < HOUR;
  switch (c.state) {
    case 'created': return ['created', '', 'Made, but never started.'];
    case 'running': return c.health === 'starting' ? ['starting', '', 'Running. Its health check hasn\'t finished yet.'] : c.health === 'healthy' ? ['healthy', 'ok', 'Running. Its health check passes.']
      : c.health === 'unhealthy' ? ['unhealthy', 'warn', `Running, but its health check fails${c.streak > 1 ? ` (${c.streak} times in a row)` : ''}.`] : ['no-check', '', 'Running. It has no health check, so whether the app works is unknown.'];
    case 'restarting': return ['restarting', 'warn', `It ended${c.code == null ? '' : ` with code ${c.code}`}, and Docker is starting it again.`];
    case 'paused': return ['paused', '', 'Paused. It keeps its memory and does nothing.'];
    case 'dead': return ['dead', 'warn', 'Docker couldn\'t remove it completely.'];
    case 'exited':
      if (c.oom) return ['oom', fresh ? 'bad' : '', `Docker marked it as out of memory when it ended${at}.`];
      if (c.code === 0) return ['done', '', `Finished without an error${at}.`];
      if (c.code === 137) return ['forced', '', `Ended by force (code 137)${at}. That can be a stop that took too long, someone's kill, or memory: which one is unknown.`];
      if (c.code === 143) return ['asked', '', `Was asked to stop, and did${at}.`];
      if (c.code != null) return ['failed', fresh ? 'warn' : '', `Ended with an error (code ${c.code})${at}. Its log may say why.`];
  }
  return ['unknown', '', 'Its state is unknown.'];
}

// what was seen of each container in the last 10 minutes: [when, restarts, memory]. Kept in memory only
function remember(seen, list, stats, now) {
  const here = new Set();
  for (const c of list) { here.add(c.id); const l = (seen.get(c.id) || []).filter((x) => now - x[0] <= 10 * MIN); l.push([now, c.restarts, stats?.get(c.id)?.mem ?? null]); seen.set(c.id, l.slice(-60)); }
  for (const id of seen.keys()) if (!here.has(id)) seen.delete(id);
  return seen;
}
// it went up by 3 or more while we looked. A counter from before we looked says nothing about now
function looping(l) { const r = (l || []).filter((x) => x[1] != null); if (r.length < 2) return null; const n = r.at(-1)[1] - r[0][1]; return n >= 3 ? { n, min: Math.max(1, Math.round((r.at(-1)[0] - r[0][0]) / MIN)) } : null; }
// at 90% of its own limit in the last three looks, over a minute or more
function nearLimit(l, limit) { const m = (l || []).slice(-3); return limit > 0 && m.length === 3 && m[2][0] - m[0][0] >= MIN - 5000 && m.every((x) => x[2] != null && x[2] >= limit * 0.9); }

// → [{ id, lv, text, sub, rank }], the worst first; at most one for each container
function troubles(list, seen, stats, now) {
  const out = [];
  for (const c of list) {
    const [key, , say] = stateOf(c, now), l = seen?.get(c.id), loop = looping(l), add = (lv, text, sub, rank) => out.push({ id: c.id, lv, text, sub, rank });
    const lim = c.limit ? ` Its limit is ${fmt(c.limit)}: a higher one (mem_limit in Compose) or a smaller app helps.` : ' It has no limit of its own, so Docker\'s whole memory was short.';
    if (c.oom && (loop || c.state === 'restarting')) add('bad', `${c.name} runs out of memory and starts again.`, `Docker marked it as out of memory.${lim}`, 0);
    else if (key === 'oom' && c.end && now - c.end < 24 * HOUR) add(now - c.end < HOUR ? 'bad' : '', `${c.name} ran out of memory ${ago(c.end, now)}.`, `Docker marked it so when it ended.${lim}`, 1);
    else if (loop) add('warn', `${c.name} started ${loop.n} times in the last ${plural(loop.min, 'minute')}.`, `${c.code == null || c.state === 'running' ? '' : `Its last exit code was ${c.code}. `}Its log may say why it ends.`, 2);
    else if (key === 'restarting') add('warn', `${c.name} ended and is being started again.`, `${c.code == null ? '' : `Its last exit code was ${c.code}. `}Its log may say why.`, 3);
    else if (key === 'unhealthy') add('warn', `The health check of ${c.name} fails.`, `${c.streak > 1 ? `${c.streak} times in a row. ` : ''}The app may still work: only its check is known to fail.`, 4);
    else if (key === 'dead') add('warn', `${c.name}: Docker couldn't remove it completely.`, '', 6);
    else if (key === 'failed' && c.end && now - c.end < HOUR && !c.oneoff) add('warn', `${c.name} ended with an error ${ago(c.end, now)}.`, `Exit code ${c.code}. Its log may say why.`, 5);
    else if (c.state === 'running' && nearLimit(l, c.limit)) { const m = stats?.get(c.id)?.mem; add('warn', `${c.name} is close to its memory limit${m == null ? '' : `: ${fmt(m)} of ${fmt(c.limit)}`}.`, 'If it needs more, Docker can end it. Part of this can be file cache, which it can give back.', 5); }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

// what the person is asked before a stop
function stopText(c) {
  const lost = c.rm ? ' It was started with --rm, so it is deleted when it stops, with what was written in it and its volumes without a name.' : ' Its data is kept, and it can be started again.';
  return `Stop ${c.name}? ${isDatabase(c) ? 'It looks like a database: apps that use it get errors until it runs again. ' : ''}Docker asks it to end, and ends it by force if that takes too long.${lost}`;
}
module.exports = { ago, stateOf, remember, looping, nearLimit, troubles, stopText, isDatabase, MB };
