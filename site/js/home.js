// moved out of index.html unchanged
  const root = document.documentElement;
  root.classList.add('js');
  const site = document.getElementById('site');

  // Header: its height feeds the story's pin and anchor offsets; a line appears once you scroll.
  const setHdr = () => root.style.setProperty('--hdr', site.offsetHeight + 'px');
  setHdr(); addEventListener('resize', setHdr);
  const moved = () => site.classList.toggle('moved', scrollY > 8);
  moved(); addEventListener('scroll', moved, { passive: true });

  // Section scroll (see home.css): only sections that fit the window take part; a longer one scrolls as usual. The last two
  // don't, so the end of the page stays within reach.
  const parts = [...document.querySelectorAll('main > section:not(.donate, .last), main > .panels > section')];
  const fit = () => parts.forEach((s) => {
    const c = getComputedStyle(s), box = s.querySelector('.sx-box'), h = box ? box.getBoundingClientRect().bottom - s.getBoundingClientRect().top : s.offsetHeight - parseFloat(c.paddingBottom);
    s.classList.toggle('snap', s.offsetHeight > 0 && site.offsetHeight + (parseFloat(c.scrollMarginTop) || 0) + h <= innerHeight);
  });
  fit(); addEventListener('resize', fit); if (window.ResizeObserver) new ResizeObserver(fit).observe(document.querySelector('main'));

  // Nav: mark the section you're reading.
  const links = [...site.querySelectorAll('nav a[href^="#"]')];
  const inView = new Set();
  const spy = new IntersectionObserver((es) => {
    es.forEach((e) => e.isIntersecting ? inView.add(e.target.id) : inView.delete(e.target.id));
    links.forEach((a) => inView.has(a.getAttribute('href').slice(1)) ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current'));
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const t = document.querySelector(a.getAttribute('href')); if (t) spy.observe(t); });
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Theme: follows the system until you choose; the choice is remembered.
  const themeBtn = document.getElementById('theme');
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  const label = () => { themeBtn.setAttribute('aria-label', isDark() ? 'Switch to light mode' : 'Switch to dark mode'); };
  label();
  themeBtn.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('brynfort-theme', root.dataset.theme); } catch {}
    label();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', label);

  // Screenshots open full size in a dialog; Esc, the × or a click outside closes it.
  const zoom = document.getElementById('zoom');
  if (zoom.showModal) {
    document.querySelectorAll('.enlarge').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('zoomImg').src = a.href;
      document.getElementById('zoomImg').alt = a.dataset.alt;
      document.getElementById('zoomCap').textContent = a.dataset.cap;
      zoom.showModal();
    }));
    document.getElementById('zoomClose').addEventListener('click', () => zoom.close());
    zoom.addEventListener('click', (e) => { if (e.target === zoom) zoom.close(); });
  }

  // Copy buttons
  async function copy(btn, text, sel) {
    const was = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch { btn.textContent = 'Selected'; getSelection().selectAllChildren(sel); }
    setTimeout(() => { btn.textContent = was; }, 2000);
  }
  document.getElementById('copy')?.addEventListener('click', (e) => copy(e.currentTarget, 'npx brynfort', document.getElementById('cmd')));
  document.querySelector('.cp-main')?.addEventListener('click', (e) => copy(e.currentTarget, 'npx brynfort', document.getElementById('cmd2')));
  for (const b of document.querySelectorAll('.cp')) b.addEventListener('click', () => copy(b, b.dataset.copy, b.previousElementSibling));

  // The terminal mock plays when it scrolls into view: the request, the agent's plan,
  // the command typed out, then Brynfort's question.
  const term = document.getElementById('term');
  if (term && !still && 'IntersectionObserver' in window) {
    const typed = document.getElementById('typed'), full = typed.textContent;
    const steps = [...term.querySelectorAll('[data-step]')];
    term.classList.add('armed');
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const show = (n) => steps.filter((s) => s.dataset.step === String(n)).forEach((s) => s.classList.add('on'));
      show(0);
      setTimeout(() => show(1), 700);
      setTimeout(() => {
        typed.textContent = ''; show(2);
        let i = 0;
        const t = setInterval(() => {
          typed.textContent = full.slice(0, ++i);
          if (i >= full.length) { clearInterval(t); setTimeout(() => { show(3); show(4); }, 350); }
        }, 22);
      }, 1500);
    }, { threshold: 0.6 });
    io.observe(term);
  }

  // A day on a Mac: scroll position → chapter (c) and progress through it (p).
  (() => {
    const story = document.getElementById('day');
    if (!story) return;
    const N = 7;
    const chs = [...story.querySelectorAll('.ch')], scenes = [...story.querySelectorAll('.scene')];
    const rail = [...story.querySelectorAll('.rail button')];
    const $ = (id) => document.getElementById(id);
    // memory available (%) through each chapter: [progress, value] points
    const MEM = [[[0, 64], [1, 62]], [[0, 62], [1, 41]], [[0, 41], [1, 40]], [[0, 40], [1, 14]],
      [[0, 14], [.42, 14], [.52, 38], [.8, 27], [1, 27]], [[0, 27], [1, 27]], [[0, 27], [1, 61]]];
    const CLOCK = [542, 630, 707, 845, 920, 1051, 1120]; // each chapter's start, in minutes after midnight
    const SPAN = [4, 8, 2, 6, 4, 5, 2];                   // how many minutes the clock moves inside it
    const lerp = (pts, p) => { for (let i = 1; i < pts.length; i++) if (p <= pts[i][0]) { const [a, va] = pts[i - 1], [b, vb] = pts[i]; return va + (vb - va) * ((p - a) / (b - a || 1)); } return pts[pts.length - 1][1]; };
    const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
    story.classList.add('live');
    let last = -1;
    function draw() {
      const hdr = site.offsetHeight, r = story.getBoundingClientRect(), total = story.offsetHeight - (innerHeight - hdr);
      const prog = Math.min(Math.max((hdr - r.top) / total, 0), .99999) * N;
      const c = Math.floor(prog), p = prog - c;
      if (c !== last) {
        chs.forEach((el, i) => el.classList.toggle('on', i === c));
        scenes.forEach((el, i) => el.classList.toggle('on', i === c));
        rail.forEach((b, i) => i === c ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'));
        last = c;
      }
      scenes.forEach((s, i) => s.querySelectorAll('[data-at]').forEach((el) => el.classList.toggle('on', i < c || (i === c && p >= +el.dataset.at))));
      rail.forEach((b, i) => b.style.setProperty('--fill', (i < c ? 100 : i === c ? p * 100 : 0) + '%'));
      const mem = Math.round(lerp(MEM[c], p));
      const col = mem < 15 ? 'var(--held)' : mem < 25 ? 'var(--waiting)' : 'var(--passed)';
      $('hudMem').textContent = $('mbMem').textContent = $('ringNum').textContent = mem + '%';
      $('hudBar').style.width = mem + '%'; $('hudBar').style.background = col;
      $('ringVal').style.strokeDasharray = (mem * .75) + ' 100'; $('ringVal').style.stroke = col;
      $('mbClock').textContent = hhmm(CLOCK[c] + SPAN[c] * p);
      // the gate: shut while the agent's command is held, and while the build waits
      const shut = (c === 2 && p >= .55) || (c === 4 && p < .62);
      $('s2').classList.toggle('shut', c > 2 || (c === 2 && p >= .55));
      $('mbGate').style.transform = shut ? 'translateY(8px)' : '';
      $('s3').style.setProperty('--draw', c > 3 ? 1 : c === 3 ? Math.min(1, p * 1.4) : 0);
      const go = c > 4 || (c === 4 && p >= .62);
      $('build').classList.toggle('go', go);
      const free = 16 * mem / 100;
      $('fit').style.setProperty('--free', Math.min(100, free / 8 * 100) + '%'); // the bar spans 0–8 GB; the dashed line is the 2.4 GB it needs
      $('fitTxt').textContent = (go ? 'running, ' : 'needs 2.4 GB, ') + free.toFixed(1) + ' GB free';
      story.querySelectorAll('[data-count]').forEach((el) => { const k = c > 6 ? 1 : c === 6 ? Math.min(1, p * 1.8) : 0; el.textContent = Math.round(+el.dataset.count * k).toLocaleString('en'); });
    }
    let ticking = false;
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { draw(); ticking = false; }); } }, { passive: true });
    addEventListener('resize', draw);
    rail.forEach((b) => b.addEventListener('click', () => {
      const hdr = site.offsetHeight, total = story.offsetHeight - (innerHeight - hdr);
      scrollTo({ top: story.offsetTop - hdr + total * ((+b.dataset.go + .5) / N), behavior: still ? 'auto' : 'smooth' });
    }));
    draw();
  })();
