// "Built for everyone": tabs for three kinds of people, developers first. A point on the left shows its real screen in the window.
// It plays like a live demo with a pointer until someone picks something.
(() => {
  // pointing at a point lights up its card in the picture beside it (the sections after this one)
  for (const li of document.querySelectorAll('.who-list li[data-ref]')) {
    const cards = () => li.closest('.netsec-panel').querySelectorAll(`[data-k="${li.dataset.ref}"]`);
    li.addEventListener('mouseenter', () => cards().forEach((c) => c.classList.add('hl')));
    li.addEventListener('mouseleave', () => cards().forEach((c) => c.classList.remove('hl')));
  }
  // where things are in each picture, in % of it: m = the part that matters, b = its button
  const MARKS = {"slow":{"m":[2.81,31.87,94.38,12.29]},"slow-phone":{"m":[5.26,35.62,89.47,17.66]},"disk":{"m":[2.81,8.86,94.38,19.37],"b":[17.12,24.46]},"disk-phone":{"m":[5.26,5.9,89.47,14.77],"b":[58.01,18.16]},"safe":{"m":[2.9,61.02,94.19,7.2],"b":[86.25,64.9]},"safe-phone":{"m":[5.26,53.85,89.47,5.61],"b":[75.07,56.86]},"servers":{"m":[2.81,9.33,94.38,20.48],"b":[15.89,26.18]},"servers-phone":{"m":[5.26,15.39,89.47,19.82],"b":[29.74,32.21]},"ports":{"m":[2.81,27.32,94.38,11.81],"b":[83.97,33.86]},"ports-phone":{"m":[5.26,32.58,89.47,16.02],"b":[70,41.23]},"sessions":{"m":[2.9,13.51,94.19,17.27],"b":[86.03,25.22]},"sessions-phone":{"m":[5.26,13.42,89.47,17.15],"b":[74.67,25.05]},"stacks":{"m":[3.28,7.68,93.45,13.6]},"stacks-phone":{"m":[5.56,7.68,88.89,16.97]}};
  const root = document.querySelector('#who .who-in'), tabs = [...(root?.querySelectorAll('[role="tab"]') || [])]; if (!tabs.length) return;
  const stage = root.querySelector('.who-ps'), btn = stage.querySelector('.sx-pp'), panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls'))), points = (n) => [...panels[n].querySelectorAll('.who-pts li')];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, phone = matchMedia('(max-width: 640px)'), narrow = matchMedia('(max-width: 1040px)'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cur = document.createElement('div'); cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); root.append(cur);
  cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  let run = 0, off = false, seen = false, at = 0, pt = 0;

  function pick(n, k) {
    at = n; pt = k; tabs.forEach((t, i) => { t.setAttribute('aria-selected', String(i === n)); t.tabIndex = i === n ? 0 : -1; panels[i].hidden = i !== n; });
    points(n).forEach((li, i) => { li.classList.toggle('on', i === k); li.querySelector('button').setAttribute('aria-pressed', String(i === k)); });
    panels[n].querySelectorAll('.wv').forEach((v, i) => v.classList.toggle('on', i === k));
  }
  const view = () => panels[at].querySelectorAll('.wv')[pt].querySelector('.wv-b'), marks = (v) => MARKS[v.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  // the real screen, with an outline around what matters
  async function show(id = ++run) {
    root.querySelectorAll('.wv-r.on').forEach((r) => r.classList.remove('on')); const v = view(); if (!v) return;
    const i = v.querySelector('img'), w = v.querySelector('.wv-w'), { m } = marks(v); w.style.transform = '';
    if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }), sleep(4000)]);
    if (id !== run || !m) return; const r = v.querySelector('.wv-r'), h = w.offsetHeight, low = h * (m[1] + m[3]) / 100 + 24 - v.clientHeight * .9;
    Object.assign(r.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` }); w.style.transform = low > 0 ? `translateY(${-Math.round(Math.min(low, Math.max(0, h - v.clientHeight)))}px)` : ''; r.classList.add('on');
  }
  // below each other on small screens: room for the longest point, so the page doesn't jump
  function room() {
    stage.style.removeProperty('--side'); if (!narrow.matches) return; let max = 0; const was = [at, pt];
    panels.forEach((p, n) => points(n).forEach((_, k) => { pick(n, k); max = Math.max(max, p.querySelector('.who-side').offsetHeight); })); pick(...was); stage.style.setProperty('--side', `${max}px`);
  }

  function to(x, y) { const b = root.getBoundingClientRect(); cur.style.transform = `translate(${Math.round(x - b.left)}px, ${Math.round(y - b.top)}px)`; cur.classList.add('on'); }
  async function press(e, gone) { const r = e.getBoundingClientRect(); to(r.left + Math.min(r.width * .6, 210), r.top + r.height * .6); await sleep(850); if (gone()) return; cur.classList.add('hit'); await sleep(190); cur.classList.remove('hit'); }
  async function play(n0, k0) {
    const id = ++run, gone = () => id !== run; label(true);
    for (let n = n0; n < tabs.length; n++) for (let k = n === n0 ? k0 : 0; k < points(n).length; k++) {
      if (k === 0) { await press(tabs[n], gone); if (gone()) return; pick(n, 0); show(id); await sleep(700); } else { await press(points(n)[k].querySelector('button'), gone); if (gone()) return; pick(n, k); await show(id); }
      if (gone()) return; await sleep(view() ? 900 : 1700); if (gone()) return;
      const v = view(), { m, b } = v ? marks(v) : {}, a = b || (m && [m[0] + m[2] * .6, m[1] + m[3] * .6]);
      if (a) { const r = v.querySelector('.wv-w').getBoundingClientRect(); to(r.left + r.width * a[0] / 100, r.top + r.height * a[1] / 100); } else if (!v) { const q = panels[at].querySelectorAll('.wv')[pt].querySelector('.wt-b span')?.getBoundingClientRect(); if (q) to(q.left + q.width * .6, q.top + q.height * .6); }
      await sleep(3200); if (gone()) return;
    }
    off = true; stop(); pick(0, 0); show(); // once through is enough: then it rests
  }
  function stop() { run++; cur.classList.remove('on', 'hit'); label(false); }
  function label(on) { btn.dataset.on = on ? '1' : ''; btn.querySelector('span').textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-label', on ? 'Pause the demo' : 'Play the demo'); }
  const choose = (n, k) => { off = true; stop(); pick(n, k); show(); };
  const check = () => { if (still || off) return; const go = seen && !document.hidden; if (go && !btn.dataset.on) play(at, pt); else if (!go && btn.dataset.on) stop(); };
  btn.hidden = false; btn.addEventListener('click', () => { if (btn.dataset.on) { off = true; stop(); show(); } else { off = false; play(at, pt); } });
  tabs.forEach((t, n) => {
    t.addEventListener('click', () => choose(n, 0)); points(n).forEach((li, k) => li.querySelector('button').addEventListener('click', () => choose(n, k)));
    t.addEventListener('keydown', (e) => { const i = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (i === undefined) return; e.preventDefault(); const g = (i + tabs.length) % tabs.length; choose(g, 0); tabs[g].focus(); });
  });
  root.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible') && e.target !== btn && !off) { off = true; stop(); show(); } });
  let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; room(); } if (!btn.dataset.on) show(); });
  document.addEventListener('visibilitychange', check); label(false); room();
  new IntersectionObserver(([e]) => { const was = seen; seen = e.isIntersecting; if (seen && !was && !btn.dataset.on) show(); check(); }, { threshold: .35 }).observe(stage);
})();
