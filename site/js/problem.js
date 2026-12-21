// The problem viewer (index.html: four problems, how.html: three): tabs, one scene each. A scene is a short script of named steps.
// It plays when the section comes into view, then moves on to the next problem until someone picks one.
(() => {
  const root = document.querySelector('[data-problems]');
  if (!root) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
  const $ = (id) => document.getElementById(id);
  // macOS or Linux: a saved choice, else the visitor's own system
  let os = 'mac';
  try { os = localStorage.getItem('brynfort-os') || (/Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? 'linux' : 'mac'); } catch {}
  const shown = (el) => { const o = el.closest('[data-only]'); return !o || o.dataset.only === os; };
  const pickOs = (o, save) => {
    os = o; root.dataset.os = o;
    root.querySelectorAll('.os-pick [data-os]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.os === o)));
    if (save) try { localStorage.setItem('brynfort-os', o); } catch {}
  };
  pickOs(os);

  const PR = $('pressure'), repo = $('repoMock');
  for (let k = 0; k < 28; k++) PR.insertAdjacentHTML('beforeend', '<i style="height:20%"></i>');
  const bars = [...PR.children];
  const view = (v) => { repo.classList.toggle('showraw', v === 'raw'); repo.querySelectorAll('[data-rv]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.rv === v)); };
  repo.querySelectorAll('[data-rv]').forEach((b) => b.addEventListener('click', () => { auto = false; view(b.dataset.rv); }));
  const pressure = async (ok, onStep) => { for (let k = 0; k < bars.length; k++) { if (!ok()) return; const v = Math.min(100, 22 + k * 3.4); bars[k].style.height = v + '%'; bars[k].style.background = v > 80 ? '#E5675C' : v > 55 ? '#E0A43A' : '#4CB782'; onStep(k); await wait(32); } };
  const SCRIPTS = {
    'p-readme': ['view:pv', 'a', 'b', 'view:raw', 900, 'c', 900, 'd', 'e', 'f'],
    'p-memory': ['run', 'pressure', 'oom', 1800, 'beach:off', 'kill', 'prompt'],
    'p-login': ['sus', 800, 'c', 'i', 'n'],
    'p-key': ['k1', 'k2', 500, 'k3', 'k4', 500, 'k5', 'k6'],
  };
  const reset = (sc) => {
    sc.querySelectorAll('[data-st]').forEach((x) => x.classList.remove('on'));
    if (sc.id === 'p-readme') view('pv');
    if (sc.id === 'p-memory') { bars.forEach((b) => { b.style.height = '20%'; b.style.background = '#4CB782'; }); $('beach').classList.remove('on'); }
    if (sc.id === 'p-login') sc.querySelectorAll('[data-sus]').forEach((r) => r.classList.remove('on'));
  };

  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const scenes = tabs.map((t) => $(t.getAttribute('aria-controls')));
  let cur = 0, run = 0, auto = !still, inView = false, timer = null, started = false;

  async function play(i) {
    const me = ++run, ok = () => me === run, sc = scenes[i], st = (n) => [...sc.querySelectorAll(`[data-st="${n}"]`)].find(shown);
    clearTimeout(timer); tabs.forEach((t) => t.classList.remove('counting'));
    reset(sc); await wait(350);
    for (const step of SCRIPTS[sc.id]) {
      if (!ok()) return;
      if (typeof step === 'number') { await wait(step); continue; }
      if (step.startsWith('view:')) { view(step.slice(5)); continue; }
      if (step === 'pressure') { await pressure(ok, (k) => { if (k === 6) st('task').classList.add('on'); if (k === 16) st('oom').classList.add('on'); if (k === 20 && os === 'mac') $('beach').classList.add('on'); }); continue; } // the out-of-memory dialog shows as the bars turn red, early in the scene
      if (step === 'beach:off') { $('beach').classList.remove('on'); continue; }
      if (step === 'sus') { [...sc.querySelectorAll('[data-sus]')].find(shown).classList.add('on'); continue; }
      st(step).classList.add('on'); await wait(650);
    }
    if (!ok() || !auto || !inView) return;
    tabs[i].classList.add('counting');          // the tab's bottom edge fills while it waits
    timer = setTimeout(() => { if (ok() && auto && inView) show((i + 1) % tabs.length); }, 5000);
  }
  function show(i, byUser) {
    if (byUser) auto = false;
    cur = i;
    tabs.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.tabIndex = k === i ? 0 : -1; });
    scenes.forEach((s, k) => { s.classList.toggle('off', k !== i); s.inert = k !== i; s.setAttribute('aria-hidden', String(k !== i)); });
    play(i);
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(i, true));
    t.addEventListener('keydown', (e) => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return;
      e.preventDefault(); const n = (i + d + tabs.length) % tabs.length; tabs[n].focus(); show(n, true);
    });
  });
  root.querySelectorAll('.os-pick [data-os]').forEach((b) => b.addEventListener('click', () => { pickOs(b.dataset.os, true); auto = false; if (started) play(cur); }));
  // Windows isn't supported yet: the button only says so, it doesn't change the scenes
  const soon = root.querySelector('.os-soon'), soonNote = soon && $(soon.getAttribute('aria-controls'));
  if (soon && soonNote) soon.addEventListener('click', () => { const open = soonNote.hidden; soonNote.hidden = !open; soon.setAttribute('aria-expanded', String(open)); });
  root.querySelectorAll('[data-rp]').forEach((b) => b.addEventListener('click', () => { auto = false; play(cur); }));
  // set the tabs up now (the first one shown), play once the section is on screen, pause the tour while it's off
  tabs.forEach((t, k) => { t.setAttribute('aria-selected', String(k === 0)); t.tabIndex = k === 0 ? 0 : -1; });
  scenes.forEach((s, k) => { s.classList.toggle('off', k !== 0); s.inert = k !== 0; s.setAttribute('aria-hidden', String(k !== 0)); });
  new IntersectionObserver((es) => {
    inView = es[0].isIntersecting;
    if (inView && !started) { started = true; show(0); }
    else if (!inView) { clearTimeout(timer); tabs.forEach((t) => t.classList.remove('counting')); }
    else if (auto) show(cur);
  }, { rootMargin: '-35% 0px -35% 0px' }).observe(root.querySelector('.scenes')); // on screen = reaching the middle of it, however tall the scenes are (phones)
})();
