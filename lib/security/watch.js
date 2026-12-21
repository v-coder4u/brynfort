// Did the guard disappear without your say-so? Pure: compares what was protected before with what is now.
// was: the last known state (null = first look, nothing to compare); now: { agents: { claude: true, … }, rules: true }
// log: protection.jsonl entries, newest first. → { state, lost: [{ what, agent? }], refused: [entries] }
'use strict';
const GRACE = 10 * 60_000; // an allowed change is expected to show within this long

function compare(was, now, log = [], t = Date.now()) {
  const state = { at: t, agents: { ...now.agents }, rules: now.rules, seen: Math.max(was?.seen || 0, ...log.map((e) => e.at)) };
  if (!was) return { state, lost: [], refused: [] };
  const allowed = log.some((e) => e.key === 'allowed' && t - e.at < GRACE);
  const lost = [];
  if (!allowed) {
    for (const [id, on] of Object.entries(was.agents || {})) if (on && !now.agents[id]) lost.push({ what: 'guard', agent: id });
    if (was.rules && !now.rules) lost.push({ what: 'rules' });
  }
  return { state, lost, refused: log.filter((e) => e.key === 'refused' && e.at > (was.seen || 0) && (e.evidence || []).length) };
}
module.exports = { compare, GRACE };
