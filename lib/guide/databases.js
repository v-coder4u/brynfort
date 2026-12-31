// Good settings for Postgres and Redis on a computer you also work on. Pure: ctx in, tips out (what a tip is: index.js).
// The sizes are Brynfort's own starting points, never the maker's advice; everything else is on the page in `from`.
// Nothing here is run. A `copy` text never deletes, empties or stops anything, and is left out when it could do so here.
'use strict';
const KB = 1024, MB = KB * 1024, GB = MB * 1024;
const PG = 'https://www.postgresql.org/docs/current/', RD = 'https://redis.io/docs/latest/', DK = 'https://docs.docker.com/';
const at = (gb, a) => a[[8, 16, 32, 64].indexOf(gb)] ?? a[0];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
// "128MB", "16384kB": how Postgres writes a size. Anything else is unknown, not 0
function bytes(v) { const m = /^(\d{1,12})(kB|MB|GB|TB)$/.exec(typeof v === 'string' ? v.trim() : ''); return m ? m[1] * { kB: KB, MB, GB, TB: GB * 1024 }[m[2]] : null; }
const size = (n) => (n >= GB ? `${+(n / GB).toFixed(1)} GB` : n >= MB ? `${Math.round(n / MB)} MB` : `${Math.ceil(n / KB)} KB`);
const unit = (mb, g, m) => (mb >= 1024 ? `${mb / 1024}${g}` : `${mb}${m}`);
const tip = (angle, text, sub, from, x = {}) => ({ angle, text, sub, from, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v != null)) });
const reach = (open) => (open === true ? { now: 'Other devices can reach it', ok: false } : open === false ? { now: 'Only this computer', ok: true } : {});
// a container's own address setting must stay open, so there the published port is what to change
const portTip = (name, port, open) => tip('safety', `Let only this computer reach ${name}`, `In Docker, a published port is open to other devices too, unless 127.0.0.1 (this computer) stands in front of it. The container has to be made again to use this, so check first that its data is in a volume.`,
  `${DK}engine/network/port-publishing/`, { ...reach(open), copy: open === false ? null : { label: 'Port line for a compose file', text: `"127.0.0.1:${port}:${port}"` } });

function postgres(ctx) {
  const { gb, total, linux, container, open } = ctx, tips = [];
  const shared = bytes(ctx.shared), work = bytes(ctx.workMem), max = num(ctx.max) || null, conns = num(ctx.conns);
  const mb = at(gb, [128, 256, 512, 1024]), want = unit(mb, 'GB', 'MB'), wmb = at(gb, [4, 8, 16, 32]);

  // less than suggested is no fault: a small database doesn't notice. Over a quarter of all memory is worth a look
  const big = shared != null && shared > total / 4;
  tips.push(tip('memory', `Give Postgres about ${want} of shared memory`, `shared_buffers is the memory it keeps for itself. The well-known 25% is meant for a computer that only runs Postgres. Here ${want} is a good start. A change needs a restart of Postgres.`,
    `${PG}runtime-config-resource.html`, { now: shared == null ? null : size(shared), ok: big ? false : shared >= mb * MB / 2 && shared != null ? true : null,
      copy: big || shared == null || shared < mb * MB ? { label: 'SQL, as the Postgres admin user', text: `ALTER SYSTEM SET shared_buffers = '${want}';` } : null }));

  // a fault only when every allowed connection doing one sort could fill more than half of this computer
  const heavy = work != null && max != null && work > wmb * MB && work * max > total / 2;
  tips.push(tip('memory', `Keep work_mem small, about ${wmb} MB`, `It isn't a total. Each sorting or matching step of a query may use this much, in every connection at once. ${wmb} MB is a good start. If one query needs more, raise it with SET in that session only.`,
    `${PG}runtime-config-resource.html`, { now: work == null ? null : size(work), ok: heavy ? false : work != null && work <= wmb * MB ? true : null,
      copy: heavy ? { label: 'SQL, as the Postgres admin user', text: `ALTER SYSTEM SET work_mem = '${wmb}MB';\nSELECT pg_reload_conf();` } : null }));

  const full = conns != null && max != null && conns >= max * 0.8;
  if (!linux && container === true && !full) tips.push(tip('memory', 'Only Postgres in Docker? Try it without Docker', 'On a Mac, Docker runs containers in a virtual machine, a second small computer with its own memory. A Postgres installed on the Mac itself doesn\'t need that. Copy your data over before you switch.',
    `${DK}desktop/settings-and-maintenance/settings/`, { now: 'Runs in a container' }));
  else tips.push(tip('memory', 'Give each app a small pool of connections', 'Postgres starts a separate process for every connection. In your app\'s database settings, 5 to 10 is a good start. Watch for dev servers and agents that each open their own pool.',
    `${PG}tutorial-arch.html`, full ? { now: `${conns} of ${max} connections open`, ok: false } : {}));

  tips.push(tip('speed', 'Don\'t let a forgotten transaction stay open', 'An open transaction can hold locks that make others wait, and keeps old rows from being cleaned up. idle_in_transaction_session_timeout ends such a session; 10min is a good start. A long pause in a debugger counts too.',
    `${PG}runtime-config-client.html`));

  tips.push(container === true ? portTip('Postgres', 5432, open)
    : tip('safety', 'Let only this computer reach Postgres', 'listen_addresses decides where Postgres accepts connections. Its normal value, localhost, means this computer only. A change needs a restart of Postgres.',
      `${PG}runtime-config-connection.html`, { ...reach(open), copy: container === false && open !== false ? { label: 'SQL, as the Postgres admin user', text: 'ALTER SYSTEM SET listen_addresses = \'localhost\';' } : null }));

  const dump = 'pg_dump -Fc mydb > "mydb-$(date +%Y%m%d-%H%M%S).dump"';
  tips.push(tip('data', 'Make a copy before a migration or an agent\'s change', 'pg_dump saves one database to a file while others keep using it. pg_restore can bring it back. Users and roles are not in it. Put your own names in the command.',
    `${PG}app-pgdump.html`, { copy: { label: 'Command for the terminal', text: container === true ? `docker exec my-container ${dump.replace('-Fc', '-U postgres -Fc')}` : dump } }));
  return tips;
}

const POLICY = /^(noeviction|(allkeys|volatile)-[a-z]{2,10})$/;
function redis(ctx) {
  const { gb, total, container, open } = ctx, tips = [];
  const max = num(ctx.max), used = num(ctx.used), policy = POLICY.test(ctx.policy || '') ? ctx.policy : null;
  const mb = at(gb, [128, 256, 512, 1024]), want = unit(mb, 'gb', 'mb'), nice = size(mb * MB);

  // a limit below what is in use makes Redis remove keys or refuse new ones, so the command is given only with clear room
  const none = max === 0 || (max != null && max >= total), room = used != null && used < mb * MB * 0.75, tight = used != null && !room;
  tips.push(tip('memory', tight ? 'Give Redis a memory limit above what it uses' : `Give Redis a memory limit, about ${nice}`,
    `Without maxmemory, Redis may keep growing until your free memory is gone. ${tight ? `It already uses ${size(used)}, so a lower limit could remove keys or refuse new ones.` : `${nice} is a good start.`} ${container === true ? 'To keep it, add it to the container\'s command.' : 'To keep it after a restart, put it in redis.conf too.'}`,
    `${RD}operate/oss_and_stack/management/optimization/memory-optimization/`, { now: max == null ? null : max === 0 ? 'No limit' : size(max), ok: max == null ? null : !none,
      copy: room && none ? { label: 'Command, works right away', text: `redis-cli CONFIG SET maxmemory ${want}` } : null }));

  tips.push(tip('memory', 'Leave free memory for saving to disk', 'To save, Redis makes a second process that shares its memory. What changes meanwhile is kept twice, so in the worst case it needs double for a moment. Leave that much free.',
    `${RD}develop/get-started/faq/`, { now: used == null ? null : `Uses ${size(used)}`, ok: used != null && used > total / 4 ? false : null }));

  tips.push(tip('speed', 'Look for keys with SCAN, not with KEYS', 'KEYS goes through every key in one go and can block Redis for a long time when there are many. SCAN does it in small steps. Worth telling your AI agent too.',
    `${RD}commands/scan/`, { copy: { label: 'Command for the terminal', text: 'redis-cli --scan --pattern \'user:*\'' } }));

  tips.push(container === true ? portTip('Redis', 6379, open)
    : tip('safety', 'Let only this computer reach Redis', 'The bind line in redis.conf decides where Redis accepts connections. 127.0.0.1 means this computer only. A change in that file needs a restart of Redis.',
      `${RD}operate/oss_and_stack/management/security/`, { ...reach(open), copy: container === false && open !== false ? { label: 'Line for redis.conf', text: 'bind 127.0.0.1' } : null }));

  // which one is right depends on what is kept in it, and Brynfort doesn't look at that: no ok
  tips.push(policy?.startsWith('allkeys-')
    ? tip('data', 'A queue in this Redis? Then use noeviction', 'When full, it now removes keys to make room. That is fine for a cache. A queue can break that way: BullMQ, for example, needs noeviction, which refuses new data instead.',
      'https://docs.bullmq.io/guide/going-to-production', { now: policy, copy: { label: 'Only if it holds a queue or sessions', text: 'redis-cli CONFIG SET maxmemory-policy noeviction' } })
    : tip('data', 'Choose what Redis does when it is full', 'Only a cache in it? allkeys-lru removes the keys not used for the longest time. Queues or sessions? Stay with noeviction: it refuses new data and removes nothing. This matters once a limit is set.',
      `${RD}develop/reference/eviction/`, { now: policy }));

  tips.push(tip('data', 'Give each project its own Redis', 'FLUSHALL, a command some tests and scripts use, empties all numbered databases of one Redis, not just yours. A second Redis on another port keeps your projects apart.',
    `${RD}commands/flushall/`));
  return tips;
}
module.exports = { postgres, redis };
