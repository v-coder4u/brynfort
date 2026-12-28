// Counts which site a visit to the home page came from, using the label in the link: /?utm_source=producthunt.
// Saves a day, a name from SOURCES and a number. Never an address, a cookie or anything else about the visitor.
// See the totals: Cloudflare dashboard → Durable Objects → VisitCounter → Data Studio → name "visits":
//   SELECT source, SUM(visits) AS visits FROM visits GROUP BY source ORDER BY visits DESC

// Any other label counts as "other", so nobody can fill the table or put someone's details in it.
export const SOURCES = ['producthunt', 'reddit', 'devto', 'hackernews', 'stackoverflow', 'github', 'npm', 'x', 'linkedin', 'youtube', 'newsletter'];

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|headless|monitor/i;

// the name to count, or null when this isn't a labelled visit by a person's browser
export function sourceOf(request) {
  if (request.method !== 'GET') return null;
  const query = new URL(request.url).searchParams;
  const label = (query.get('utm_source') || query.get('ref') || '').trim().toLowerCase();
  if (!label) return null;
  const agent = request.headers.get('User-Agent') || '';
  if (!agent || BOT.test(agent)) return null;
  if (/prefetch|prerender/i.test(request.headers.get('Sec-Purpose') || '')) return null; // loaded in advance, maybe never seen
  return SOURCES.includes(label) ? label : 'other';
}

// Never throws: a visit that can't be counted must not matter to the visitor.
export async function countVisit(env, source) {
  try {
    const counter = env.VISITS.get(env.VISITS.idFromName('visits'));
    const res = await counter.fetch('https://visits/' + source, { method: 'POST' });
    if (!res.ok) throw new Error('status ' + res.status);
  } catch (e) {
    console.error('visit not counted:', e && e.message);
  }
}

// One small database. Only countVisit can reach it; it has no public address.
export class VisitCounter {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS visits (day TEXT, source TEXT, visits INTEGER NOT NULL, PRIMARY KEY (day, source)) WITHOUT ROWID');
  }

  async fetch(request) {
    const source = new URL(request.url).pathname.slice(1);
    const day = new Date().toISOString().slice(0, 10); // UTC
    this.sql.exec('INSERT INTO visits VALUES (?, ?, 1) ON CONFLICT (day, source) DO UPDATE SET visits = visits + 1', day, source);
    return new Response(null, { status: 204 });
  }
}
