// "Diagnose. Repair. Defend.", "See where your internet goes." and "Your AI agent can run commands.": a pointer plays the three steps or questions until someone picks one.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button
  const MARKS = {"why":{"m":[2.81,46.74,94.38,45.96]},"why-phone":{"m":[5.26,45.52,89.47,51.05]},"fix":{"m":[2.26,48.96,95.48,22.69],"b":[89.71,67.07]},"fix-phone":{"m":[4.09,49.16,91.81,21.97],"b":[81.35,67.45]},"guard":{"m":[2.81,17.19,94.38,17.04]},"guard-phone":{"m":[5.26,21.48,89.47,21.37]},"net-app":{"m":[23.17,21.88,44.81,7.4]},"net-app-phone":{"m":[5.26,20.7,89.47,10.66]},"net-day":{"m":[78.37,17.92,3.08,17.69]},"net-day-phone":{"m":[31.83,8.7,9.78,24.05]},"net-srv":{"m":[23.17,89.53,72.88,5.97],"b":[93.75,92.97]},"net-srv-phone":{"m":[5.26,48.43,89.47,16.13],"b":[88.43,57.25]},"mem-warn":{"m":[43.37,14.81,24.46,2.34]},"mem-warn-phone":{"m":[7.6,36.88,84.8,6.8]},"mem-leak":{"m":[23.17,16.62,72.88,32.08],"b":[85.12,20.71]},"mem-leak-phone":{"m":[5.26,11.69,89.47,40.96],"b":[29.74,32.95]},"mem-hold":{"m":[23.17,45.29,72.88,5.19]},"mem-hold-phone":{"m":[5.26,20.29,89.47,14.07]},"mem-back":{"m":[23.56,22.56,16.34,3.9]},"mem-back-phone":{"m":[8.77,41.9,49.68,6.49]},"role-home":{"m":[21.35,33.01,76.54,9.64]},"role-home-phone":{"m":[4.68,14.5,43.86,32.47]},"role-work":{"m":[21.35,33.01,76.54,9.64]},"role-work-phone":{"m":[4.68,14.5,43.86,32.47]},"role-creative":{"m":[21.35,33.01,76.54,9.64]},"role-creative-phone":{"m":[4.68,14.5,43.86,32.47]},"role-code":{"m":[21.35,22.1,76.54,20.58]},"role-code-phone":{"m":[4.68,14.5,43.86,24.38]},"role-data":{"m":[21.35,22.1,76.54,20.58]},"role-data-phone":{"m":[4.68,14.5,43.86,24.38]},"role-sec":{"m":[21.35,22.1,76.54,20.58]},"role-sec-phone":{"m":[4.68,14.5,43.86,20.48]},"find-link":{"m":[18.17,15.26,63.65,22.6]},"find-link-phone":{"m":[5.26,12.88,89.47,13.2]},"find-fake":{"m":[23.17,56.75,72.88,7.53],"b":[89.51,60.97]},"find-fake-phone":{"m":[7.6,17.76,84.8,26.77],"b":[39.23,40.71]},"find-start":{"m":[23.17,35.32,72.88,7.53],"b":[91.04,39.55]},"find-start-phone":{"m":[7.6,19.42,84.8,25.41],"b":[32.23,40.65]},"find-key":{"m":[23.17,21.82,72.88,29.16],"b":[33.98,49.42]},"find-key-phone":{"m":[7.6,18.11,84.8,48.17]},"find-proj":{"m":[23.17,17.34,72.88,45.84],"b":[33.98,61.62]},"find-proj-phone":{"m":[7.6,29.76,84.8,58.77],"b":[27.61,79.44]}};
  document.querySelectorAll('.drd-box, .nw-box, .ag-box').forEach((box) => {
  const steps = [...box.querySelectorAll('ol > li')], views = [...box.querySelectorAll('.dr-s, .nw-p')], btn = box.querySelector('.sx-pp'), phone = matchMedia('(max-width: 640px)'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cur = document.createElement('div'); cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); box.append(cur);
  cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  let run = 0, off = false, seen = false, at = 0;
  const marks = () => MARKS[views[at].querySelector('.dr-v')?.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  function pick(n) { at = n; steps.forEach((li, i) => { li.classList.toggle('on', i === n); li.querySelector('button').setAttribute('aria-pressed', String(i === n)); }); views.forEach((v, i) => v.classList.toggle('on', i === n)); count(views[n].querySelector('.nw-n span')); views[n].dispatchEvent(new Event('pick')); }
  // a big number counts up to what the page says
  function count(el) { if (!el || still) return; const end = el.dataset.end ||= el.textContent, v = +end, dp = (end.split('.')[1] || '').length, t0 = performance.now(), my = el.my = {}; (function tick(t) { const k = Math.min(1, Math.max(0, t - t0) / 800); if (el.my !== my) return; el.textContent = k < 1 ? (v * (1 - (1 - k) ** 3)).toFixed(dp) : end; if (k < 1) requestAnimationFrame(tick); })(t0); }
  // the real screen moves to what matters and gets an outline
  async function show(id = ++run) {
    box.querySelectorAll('.dr-r.on').forEach((r) => r.classList.remove('on')); const v = views[at].querySelector('.dr-v'); if (!v) return; const i = v.querySelector('img'), w = v.querySelector('.dr-w'), r = v.querySelector('.dr-r'), { m } = marks();
    if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((ok) => { i.addEventListener('load', ok, { once: true }); i.addEventListener('error', ok, { once: true }); }), sleep(4000)]);
    if (id !== run || !m) return; const h = w.offsetHeight, low = h * (m[1] + m[3]) / 100 + 16 - v.clientHeight; Object.assign(r.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` });
    w.style.transform = low > 0 ? `translateY(${-Math.round(Math.min(low, Math.max(0, h - v.clientHeight)))}px)` : ''; r.classList.add('on');
  }
  function to(x, y) { const b = box.getBoundingClientRect(); cur.style.transform = `translate(${Math.round(x - b.left)}px, ${Math.round(y - b.top)}px)`; cur.classList.add('on'); }
  async function press(gone) { await sleep(850); if (gone()) return; cur.classList.add('hit'); await sleep(190); cur.classList.remove('hit'); }
  async function play(from) {
    const id = ++run, gone = () => id !== run; label(true);
    for (let n = from; n < steps.length; n++) {
      const q = steps[n].querySelector('button').getBoundingClientRect(); to(q.left + Math.min(q.width * .6, 120), q.top + q.height * .6); await press(gone); if (gone()) return;
      pick(n); await sleep(500); if (gone()) return; await show(id); if (gone()) return; await sleep(900); if (gone()) return;
      const { m, b } = marks(), a = b || (m && [m[0] + m[2] * .6, m[1] + m[3] * .6]); if (a) { const w = views[n].querySelector('.dr-w').getBoundingClientRect(); to(w.left + w.width * a[0] / 100, w.top + w.height * a[1] / 100); if (b) { await press(gone); if (gone()) return; } }
      const no = views[n].querySelector('.ag-s.on [data-a="no"]'); if (no) { await sleep(900); if (gone()) return; const q = no.getBoundingClientRect(); to(q.left + q.width * .6, q.top + q.height * .6); await press(gone); if (gone()) return; no.click(); }
      await sleep(+box.dataset.hold || 3000); if (gone()) return;
    }
    off = true; stop(); pick(0); show(); // once through is enough: then it rests
  }
  function stop() { run++; cur.classList.remove('on', 'hit'); label(false); }
  function label(on) { btn.dataset.on = on ? '1' : ''; btn.querySelector('span').textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-label', on ? 'Pause the demo' : 'Play the demo'); }
  const check = () => { if (still || off) return; const go = seen && !document.hidden; if (go && !btn.dataset.on) play(at); else if (!go && btn.dataset.on) stop(); };
  btn.hidden = false; btn.addEventListener('click', () => { if (btn.dataset.on) { off = true; stop(); show(); } else { off = false; play(at); } });
  steps.forEach((li, n) => li.addEventListener('click', (e) => { if (e.target.closest('a')) return; off = true; stop(); pick(n); show(); }));
  box.addEventListener('click', (e) => { if (e.isTrusted && !off && e.target.closest('.ag-p')) { off = true; stop(); } });
  box.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible') && e.target !== btn && !off) { off = true; stop(); show(); } });
  let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (!btn.dataset.on) show(); } });
  document.addEventListener('visibilitychange', check); label(false);
  new IntersectionObserver(([e]) => { const was = seen; seen = e.isIntersecting; if (seen && !was && !btn.dataset.on) show(); check(); }, { threshold: .4 }).observe(box.querySelector('.dm-c') || box);
  });
})();
