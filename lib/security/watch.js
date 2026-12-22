// Did the guard disappear without your say-so? Pure: compares what was protected before with what is now.
// was: the last known state (null = first look, nothing to compare); now: { agents: { claude: true, … }, rules: true }
// log: protection.jsonl entries, newest first. → { state, lost: [{ what, agent? }], refused: [entries] }
'use strict';
const { covers } = require('./authorize.js');
const GRACE = 10 * 60_000; // an allowed change is expected to show within this long

function compare(was, now, log = [], t = Date.now()) {
  // an agent that isn't there right now keeps its last known state: its folder may come back without the guard
  const state = { at: t, agents: { ...(was?.agents || {}), ...now.agents }, rules: now.rules, seen: Math.max(was?.seen || 0, ...log.map((e) => e.at)) };
  if (!was) return { state, lost: [], refused: [] };
  // a yes covers the change it was given for (authorize.js covers), not whatever else happens around then
  const allowed = (change) => log.some((e) => covers(e, change) && t - e.at < GRACE);
  const lost = [];
  for (const [id, on] of Object.entries(was.agents || {})) if (on && id in now.agents && !now.agents[id] && !allowed(`agent:${id}`)) lost.push({ what: 'guard', agent: id });
  if (was.rules && !now.rules && !allowed('rules')) lost.push({ what: 'rules' });
  return { state, lost, refused: log.filter((e) => e.key === 'refused' && e.at > (was.seen || 0) && (e.evidence || []).length) };
}
module.exports = { compare, GRACE };
