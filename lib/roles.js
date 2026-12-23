// Roles: what kind of developer is using Brynfort, so the dashboard leads with what matters to them.
// A role picks pages (the sidebar shows them first; the rest stay one click away under "More"), the Overview's tiles,
// and the stacks the Stacks page always shows. Several roles add up; none means everything, in the usual order.
// Pure, shared by the page (served at /roles.js) and the server (Settings, the Stacks page) and tested on its own.
(function (root) {
  const ROLES = [
    { id: 'frontend', name: 'Frontend', blurb: 'Next.js, Vite, React: dev servers, the browser, editor helpers.',
      pages: ['servers', 'processes', 'network', 'agents', 'disk'], tiles: ['servers', 'processes', 'agents', 'disk', 'network', 'history'], stacks: ['node'] },
    { id: 'backend', name: 'Backend', blurb: 'APIs on Java, Node or Python, with databases and Docker.',
      pages: ['servers', 'stacks', 'network', 'agents', 'history'], tiles: ['servers', 'stacks', 'agents', 'history', 'network', 'processes'], stacks: ['java', 'node', 'python', 'docker'] },
    { id: 'mobile', name: 'Mobile', blurb: 'iOS and Android: simulators, emulators, Gradle, Xcode\'s disk.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'servers'], tiles: ['stacks', 'processes', 'disk', 'agents', 'servers', 'history'], stacks: ['mobile', 'java'] },
    { id: 'devops', name: 'DevOps & platform', blurb: 'Docker, local Kubernetes, ports and the network.',
      pages: ['stacks', 'servers', 'network', 'processes', 'security', 'history'], tiles: ['stacks', 'servers', 'network', 'security', 'history', 'processes'], stacks: ['docker', 'kube'] },
    { id: 'data', name: 'Data & ML', blurb: 'Python, notebooks and models: kernels, training scripts, big caches.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'history'], tiles: ['stacks', 'processes', 'disk', 'agents', 'history', 'servers'], stacks: ['python', 'docker'] },
    { id: 'systems', name: 'Systems', blurb: 'Go and Rust: language servers, builds, target/ folders.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'servers'], tiles: ['stacks', 'processes', 'disk', 'agents', 'servers', 'history'], stacks: ['gorust', 'docker'] },
    { id: 'agents', name: 'AI-agent heavy', blurb: 'Several Claude Code, Codex or Gemini sessions at once.',
      pages: ['agents', 'servers', 'history', 'security'], tiles: ['agents', 'servers', 'history', 'security', 'processes', 'disk'], stacks: [] },
  ];
  const IDS = ROLES.map((r) => r.id);
  const ALL_TILES = ['servers', 'agents', 'disk', 'processes', 'security', 'history']; // the Overview's usual six

  // only known ids, once each, in the order given; anything else (or not a list) is "not chosen"
  function clean(list) {
    if (!Array.isArray(list)) return null;
    return [...new Set(list.filter((x) => IDS.includes(x)))];
  }
  // The dashboard for these roles. pages: every page in its usual order (`order`), split into the role's own
  // (`main`) and the rest (`more`); tiles: up to six, the first role's first; stacks: those always shown.
  function view(roles, order) {
    const picked = (clean(roles) || []).map((id) => ROLES.find((r) => r.id === id));
    if (!picked.length) return { all: true, main: order.slice(), more: [], tiles: ALL_TILES.slice(), stacks: [], names: [] };
    const want = new Set(['overview', ...picked.flatMap((r) => r.pages)]);
    const tiles = [];
    for (let i = 0; tiles.length < 6 && i < 8; i++) for (const r of picked) { const t = r.tiles[i]; if (t && !tiles.includes(t) && tiles.length < 6) tiles.push(t); }
    return { all: false, main: order.filter((p) => want.has(p)), more: order.filter((p) => !want.has(p)), tiles, stacks: [...new Set(picked.flatMap((r) => r.stacks))], names: picked.map((r) => r.name) };
  }
  // the stacks a role always shows, under the person's own show/hide choices
  function stackPrefs(roles, prefs) {
    const out = {};
    for (const id of view(roles, []).stacks) out[id] = 'show';
    return { ...out, ...(prefs || {}) };
  }

  const api = { ROLES, IDS, ALL_TILES, clean, view, stackPrefs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Roles = api;
})(typeof self !== 'undefined' ? self : this);
