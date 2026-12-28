// Should you clear this cache? Pure: a cache, the running processes and whether the disk is getting full → a verdict and
// the reason for it. It only says what Brynfort knows: anything uncertain is never "clear".
//   clear  comes back on its own with nothing lost, and nothing seen using it
//   maybe  you can, but it costs something: the reason says what
//   keep   not worth it, or there is a better way
//   busy   a program is using it now
//   none   a folder the user added: Brynfort can't know what is in it
const MB = 2 ** 20, GB = 2 ** 30;
const SMALL = 100 * MB;
const LOW_DISK = 25 * GB; // the dashboard calls the disk "getting low" below this

const LABEL = { clear: 'OK to clear', maybe: 'Only if you need the space', keep: 'Keep', busy: 'In use', none: 'Your call' };

// Not decided by size or cost alone. Checked against each tool's own documentation (December 2026).
const SPECIAL = {
  'Maven repository': ['keep', 'It can also hold libraries you built yourself with "mvn install". Those can\'t be downloaded again.'],
  'pnpm store': ['keep', 'Your projects share these files, so deleting the folder frees little. Run "pnpm store prune" instead.'],
  'Playwright browsers': ['maybe', 'They don\'t come back on their own: tests fail until you run "npx playwright install".'],
  'Playwright MCP profiles': ['maybe', 'You would be logged out of sites in your agent\'s browser.'],
  'Hugging Face models': ['maybe', 'Each model downloads again when a script needs it, and that can be many GB.'],
  'Dart/Flutter packages': ['maybe', 'Tools you installed with "dart pub global activate" are in here too, and you would have to install them again.'],
};

// A cache in use, seen from command lines: [pattern, who, hard]. hard: deleting it now breaks the running program, so refuse.
const GRADLE = [/GradleDaemon|GradleWrapperMain|org\.gradle\./, 'Gradle'];
const DART = [/flutter_tools|(?:^|\/)(?:dart|flutter)\s/, 'Dart or Flutter'];
const CARGO = [/(?:^|\/)(?:cargo|rustc)\s/, 'Cargo'];
const USERS = {
  'npm download cache': [/(?:^|[\s/])npm(?:-cli\.js)? (?:i|install|ci|add|update|up|publish|pack)\b/, 'npm'],
  'npx downloads': [/\/_npx\/|(?:^|[\s/])npx(?:-cli\.js)?\s|(?:^|[\s/])npm(?:-cli\.js)? (?:exec|x)\b/, 'A program started with npx', true],
  'Playwright browsers': [/\/ms-playwright\//, 'A Playwright browser', true],
  'Playwright MCP profiles': [/\/ms-playwright-mcp\/|playwright[-/]mcp|mcp-server-playwright/, 'The Playwright MCP server', true],
  'Yarn cache': [/(?:^|[\s/])yarn(?:pkg)?(?:-[\d.]+)?(?:\.[cm]?js)?(?: (?:install|add|upgrade|up)\b|\s*$)/, 'Yarn'],
  'Bun cache': [/(?:^|\/)bun (?:i|install|add|update|x)\b/, 'Bun'],
  'Deno cache': [/(?:^|\/)deno\s/, 'Deno'],
  'pip cache': [/(?:^|[\s/])pip[\d.]* (?:install|download|wheel)\b/, 'pip'],
  'uv cache': [/(?:^|\/)uvx?\s/, 'uv'],
  'Go build cache': [/(?:^|\/)go (?:build|test|run|install|vet|get|generate)\b/, 'Go'],
  'Gradle caches': GRADLE, 'Gradle versions': GRADLE, 'Gradle project cache': GRADLE,
  'Cargo registry': CARGO, 'Rust build output': CARGO,
  'NuGet packages': [/(?:^|\/)dotnet (?:restore|build|run|publish|test|watch)\b/, 'dotnet'],
  'Composer cache': [/(?:^|[\s/])composer(?:\.phar)? (?:install|update|require)\b/, 'Composer'],
  'CocoaPods cache': [/(?:^|[\s/])pod (?:install|update)\b/, 'CocoaPods'],
  'Dart/Flutter packages': DART, 'Dart tool cache': DART, 'Flutter build output': DART,
  'Swift build output': [/(?:^|\/)swift-(?:build|test|run|package)\b/, 'Swift'],
  'Xcode DerivedData': [/\/Contents\/MacOS\/Xcode\b|(?:^|\/)xcodebuild\b|XCBBuildService/, 'Xcode'],
  'iOS Simulator caches': [/\/Simulator\.app\/|launchd_sim/, 'The iOS Simulator'],
  'Homebrew downloads': [/\/Homebrew\/brew\.(?:rb|sh)|(?:^|\/)brew (?:install|upgrade|update|fetch|reinstall)\b/, 'Homebrew'],
  'JetBrains IDE caches': [/JetBrains|\/(?:idea|webstorm|pycharm|goland|clion|rider|phpstorm|rubymine|datagrip)(?:64)?(?:\.sh)?(?:\s|$)/i, 'A JetBrains IDE'],
  'Next.js build cache': [/(?:^|[\s/])next build\b/, 'A Next.js build'],
  'Turborepo cache': [/(?:^|[\s/])turbo\s/, 'Turborepo'],
  'Chrome cache': [/\/Google Chrome\.app\/|\/google\/chrome\/|(?:^|\/)google-chrome/, 'Chrome'],
  'Chromium cache': [/\/Chromium\.app\/|(?:^|\/)chromium(?:-browser)?(?:\/|\s|$)/, 'Chromium'],
  'Brave cache': [/\/Brave Browser\.app\/|\/brave\.com\/|(?:^|\/)brave(?:-browser)?(?:\s|$)/, 'Brave'],
  'Edge cache': [/\/Microsoft Edge\.app\/|\/microsoft\/msedge|(?:^|\/)microsoft-edge/, 'Edge'],
  'Arc cache': [/\/Arc\.app\//, 'Arc'],
  'Firefox cache': [/\/Firefox\.app\/|(?:^|\/)firefox(?:-bin)?(?:\s|$)/, 'Firefox'],
};

// who is using this kind of cache right now → { who, hard } or null
function userOf(kind, procs) {
  const u = Object.hasOwn(USERS, kind) ? USERS[kind] : null;
  return u && procs.some((p) => u[0].test(p.command || '')) ? { who: u[1], hard: !!u[2] } : null;
}

// c: { kind, size, cost, custom, after }   procs: running processes, empty = couldn't be read   server: name of the
// project's running dev server or null   lowDisk: is the disk getting full
function advise(c, { procs = [], lowDisk = false, server = null } = {}) {
  const say = (verdict, why) => ({ verdict, label: LABEL[verdict], why });
  if (c.custom || !['safe', 'rebuild', 'download'].includes(c.cost)) return say('none', 'You added this folder, so Brynfort can\'t tell what is in it.');
  if (server) return say('busy', `${server} is running and may be using it. Stop it first.`);
  const u = userOf(c.kind, procs);
  if (u) return say('busy', `${u.who} is running and may be using it. Close it first.`);
  const s = Object.hasOwn(SPECIAL, c.kind) ? SPECIAL[c.kind] : null;
  if (s && s[0] === 'keep') return say(...s);
  if (c.size < SMALL) return say('keep', 'Too small to make a difference.');
  if (s) return say(...s);
  if (!procs.length) return say('maybe', 'Brynfort couldn\'t check whether something is using it.');
  if (c.cost === 'safe') return say('clear', 'It comes back on its own, and nothing seems to be using it.');
  const cost = c.cost === 'download' ? 'what you need downloads again' : 'the next build or start is slower once';
  return lowDisk ? say('clear', `Your disk is getting full. Nothing is lost: ${cost}.`)
    : say('maybe', `You have plenty of free disk space. If you clear it, ${cost}.`);
}

module.exports = { advise, userOf, LABEL, SPECIAL, USERS, SMALL, LOW_DISK };
