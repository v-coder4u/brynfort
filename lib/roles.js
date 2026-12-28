// Roles: what someone uses the computer for, so the dashboard leads with what matters to them.
// A role picks pages (the sidebar shows them first; the rest stay one click away under "More"), the Overview's tiles,
// and the stacks the Stacks page always shows. Several roles add up; none means everything, in the usual order.
// Pure, shared by the page (served at /roles.js) and the server (Settings, the Stacks page) and tested on its own.
(function (root) {
  // the kinds of work a role is picked from, in the order they're offered
  const GROUPS = [
    { id: 'home', name: 'Home & everyday', blurb: 'Browsing, family, games' },
    { id: 'work', name: 'Work & study', blurb: 'Documents, meetings, research' },
    { id: 'creative', name: 'Creative work', blurb: 'Photos, design, video, music' },
    { id: 'software', name: 'Software developer', blurb: 'Web, APIs, apps, systems' },
    { id: 'data', name: 'Data & AI', blurb: 'Models, notebooks, coding agents' },
    { id: 'infra', name: 'IT & security', blurb: 'Containers, networks, protection' },
  ];
  const ROLES = [
    // for everyone: no developer pages up front, so five tiles
    { id: 'everyday', group: 'home', name: 'Everyday use', blurb: 'Web, email, photos and video calls. Keep it fast and tidy.',
      pages: ['processes', 'disk', 'security', 'network'], tiles: ['processes', 'disk', 'security', 'network', 'history'], stacks: [] },
    { id: 'family', group: 'home', name: 'Shared or family computer', blurb: 'What starts by itself, odd apps, bad links and free space.',
      pages: ['security', 'processes', 'disk', 'network'], tiles: ['security', 'processes', 'disk', 'network', 'history'], stacks: [] },
    { id: 'gaming', group: 'home', name: 'Gaming', blurb: 'Free memory before you play, big game folders, what uses the network.',
      pages: ['processes', 'disk', 'network', 'history'], tiles: ['processes', 'network', 'disk', 'history', 'security'], stacks: [] },
    { id: 'office', group: 'work', name: 'Office work', blurb: 'Many tabs, documents and meetings open at once.',
      pages: ['processes', 'network', 'security', 'disk'], tiles: ['processes', 'network', 'security', 'disk', 'history'], stacks: [] },
    { id: 'study', group: 'work', name: 'Study & research', blurb: 'Notes, papers and a browser full of tabs on a small laptop.',
      pages: ['processes', 'disk', 'history', 'security'], tiles: ['processes', 'disk', 'history', 'security', 'network'], stacks: [] },
    { id: 'design', group: 'creative', name: 'Photo & design', blurb: 'Heavy apps and large files: what fills memory and disk.',
      pages: ['processes', 'disk', 'history'], tiles: ['processes', 'disk', 'history', 'security', 'network'], stacks: [] },
    { id: 'video', group: 'creative', name: 'Video & music', blurb: 'Long exports and huge projects: free space and slowdowns.',
      pages: ['disk', 'processes', 'history', 'network'], tiles: ['disk', 'processes', 'history', 'network', 'security'], stacks: [] },
    { id: 'frontend', group: 'software', name: 'Frontend', blurb: 'Next.js, Vite, React: dev servers, the browser, editor helpers.',
      pages: ['servers', 'processes', 'network', 'agents', 'disk'], tiles: ['servers', 'processes', 'agents', 'disk', 'network', 'history'], stacks: ['node'] },
    { id: 'backend', group: 'software', name: 'Backend', blurb: 'APIs on Java, Node or Python, with databases and Docker.',
      pages: ['servers', 'stacks', 'network', 'agents', 'history'], tiles: ['servers', 'stacks', 'agents', 'history', 'network', 'processes'], stacks: ['java', 'node', 'python', 'docker'] },
    { id: 'fullstack', group: 'software', name: 'Full stack', blurb: 'Both sides: dev servers, APIs, databases and the browser.',
      pages: ['servers', 'stacks', 'processes', 'network', 'agents', 'disk'], tiles: ['servers', 'stacks', 'agents', 'processes', 'disk', 'network'], stacks: ['node', 'java', 'python', 'docker'] },
    { id: 'mobile', group: 'software', name: 'Mobile', blurb: 'iOS and Android: simulators, emulators, Gradle, Xcode\'s disk.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'servers'], tiles: ['stacks', 'processes', 'disk', 'agents', 'servers', 'history'], stacks: ['mobile', 'java'] },
    { id: 'devops', group: 'infra', name: 'DevOps & platform', blurb: 'Docker, local Kubernetes, ports and the network.',
      pages: ['stacks', 'servers', 'network', 'processes', 'security', 'history'], tiles: ['stacks', 'servers', 'network', 'security', 'history', 'processes'], stacks: ['docker', 'kube'] },
    { id: 'data', group: 'data', name: 'Data & ML', blurb: 'Python, notebooks and models: kernels, training scripts, big caches.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'history'], tiles: ['stacks', 'processes', 'disk', 'agents', 'history', 'servers'], stacks: ['python', 'docker'] },
    { id: 'systems', group: 'software', name: 'Systems', blurb: 'Go and Rust: language servers, builds and their folders.',
      pages: ['stacks', 'processes', 'disk', 'agents', 'servers'], tiles: ['stacks', 'processes', 'disk', 'agents', 'servers', 'history'], stacks: ['gorust', 'docker'] },
    { id: 'agents', group: 'data', name: 'AI coding agents', blurb: 'Several Claude Code, Codex or Gemini sessions at once.',
      pages: ['agents', 'servers', 'history', 'security'], tiles: ['agents', 'servers', 'history', 'security', 'processes', 'disk'], stacks: [] },
    { id: 'security', group: 'infra', name: 'Security', blurb: 'What starts by itself, open ports, exposed keys, file scans.',
      pages: ['security', 'network', 'servers', 'processes', 'agents', 'history'], tiles: ['security', 'network', 'servers', 'processes', 'agents', 'history'], stacks: [] },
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

  const api = { GROUPS, ROLES, IDS, ALL_TILES, clean, view, stackPrefs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Roles = api;
})(typeof self !== 'undefined' ? self : this);
