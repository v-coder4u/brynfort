// Smart settings for this computer: what to give Postgres, Redis, Docker and Java on 8, 16, 32 GB or more, and other good
// habits. Pure. Only advice to read or copy: Brynfort never changes these settings itself. The sizes are Brynfort's own
// starting points for a computer you also work on; what a tool does by itself comes from its maker's documentation (`from`).
//
// A tip: { angle: 'memory' | 'speed' | 'safety' | 'data', text, sub, from, now?, ok?, copy?: { label, text } }
//   text: what to do, one short sentence. sub: why, in one or two. from: the official page's address.
//   now: what is set here at the moment, only when Brynfort read it. ok: true = already so, false = differs; left out = unknown
'use strict';
const GB = 2 ** 30;
const TIERS = [8, 16, 32, 64];
// a computer sold as 16 GB can report a little less; below 8 counts as 8, above 64 as 64
function tier(total) { if (!(total > 0)) return null; const g = total / GB; return TIERS.find((t) => g <= t * 1.05) || 64; }
const ANGLES = { memory: 'Memory', speed: 'Speed', safety: 'Safety', data: 'Your data' };
const PARTS = { postgres: () => require('./databases.js').postgres, redis: () => require('./databases.js').redis, docker: () => require('./apps.js').docker, java: () => require('./apps.js').java,
  kube: () => require('./kube.js').kube, gorust: () => require('./gorust.js').gorust, mobile: () => require('./mobile.js').mobile, node: () => require('./node.js'),
  python: () => require('./python.js').python, localai: () => require('./python.js').localai,
  mysql: () => require('./mydb.js').mysql, mariadb: () => require('./mydb.js').mariadb, mongodb: () => require('./mydb.js').mongodb };

// ctx: { total (bytes), cpus, linux, ...what is known of this tool }. → { title, say, tips } or null
function guide(id, ctx) {
  const t = tier(ctx?.total), part = Object.hasOwn(PARTS, id) && PARTS[id](); if (!t || !part) return null;
  const tips = part({ ...ctx, gb: t }).map((x) => ({ ...x, angle: ANGLES[x.angle] ? x.angle : 'memory' })), size = Math.max(1, Math.round(ctx.total / GB)), good = tips.filter((x) => x.ok === true).length, look = tips.filter((x) => x.ok === false).length;
  return { title: `Smart settings for ${/^(8|11|18)/.test(String(size)) && size < 100 ? 'an' : 'a'} ${size} GB computer`, say: [`${tips.length} tips`, ...(good ? [`${good} already so here`] : []), ...(look ? [`${look} worth a look`] : [])].join(', '), tips };
}
module.exports = { guide, tier, TIERS, ANGLES };
