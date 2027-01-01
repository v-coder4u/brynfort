// "Most computer problems are silent": four problems, each in three steps (what you see, what really happens, with Brynfort).
// It plays like a live demo with a pointer until someone picks something. Every part also works without this script.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button
  const MARKS = {"memory":{"m":[33.68,27.73,62.94,18.82],"b":[87.85,37.94]},"login":{"m":[3.28,15.36,93.45,8.57],"b":[89.07,20.18]},"key":{"m":[3.28,34.8,93.45,11.68],"b":[85.5,41.48]},"readme":{"m":[3.28,25.14,93.45,32.22]},"memory-phone":{"m":[4.39,22.05,91.23,26.68],"b":[78.18,45.05]},"login-phone":{"m":[5.56,20.67,88.89,14.15],"b":[82.04,28.28]},"key-phone":{"m":[5.56,39.52,88.89,12.94],"b":[75.99,46.55]},"readme-phone":{"m":[5.56,21.77,88.89,27.8]}};
  const root = document.querySelector('#problem'), box = root?.querySelector('.sx-box'); if (!box || !CSS.supports('selector(:has(a))')) { root?.querySelectorAll('[data-st]').forEach((x) => x.classList.add('on')); return; }
  const $ = (q) => box.querySelector(q), all = (q) => [...box.querySelectorAll(q)], picks = all('[name="pb"]'), steps = all('[name="ps"]'), btn = $('.sx-pp'), stage = $('.sx-st'), panels = all('.sx-p');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, phone = matchMedia('(max-width: 640px)'), cur = document.createElement('div'), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'; box.append(cur);
  let run = 0, off = false, seen = false, at = 0, step = 0;

  // macOS or Linux: a saved choice, else the visitor's own system
  let os = 'mac'; try { os = localStorage.getItem('brynfort-os') || (/Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? 'linux' : 'mac'); } catch {}
  const pickOs = (o) => { os = o; root.dataset.os = o; root.querySelectorAll('.os-pick [data-os]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.os === o))); }; pickOs(os);
  const shown = (e) => { const o = e.closest('[data-only]'); return !o || o.dataset.only === os; };

  const pr = $('#pressure'); for (let k = 0; k < 28; k++) pr.insertAdjacentHTML('beforeend', '<i style="height:20%"></i>'); const bars = [...pr.children];
  const bar = (k, full) => { const v = full ? Math.min(100, 22 + k * 3.4) : 20; bars[k].style.height = `${v}%`; bars[k].className = v > 80 ? 'crit' : v > 55 ? 'tight' : ''; };
  const STORY = { memory: ['run', 'bars', 'oom', 900, 'kill'], login: ['sus', 700, 'c', 700, 'i'], key: ['k1', 'k2', 500, 'k3', 'k4', 500, 'k5', 'k6'], readme: [500, 'h', 'c', 800, 'a', 'd', 700, 'f'] };
  function clear(p) { p.querySelectorAll('[data-st].on, [data-sus].on').forEach((x) => x.classList.remove('on')); if (p.dataset.pb === 'memory') bars.forEach((_, k) => bar(k, false)); }
  async function tell(p, gone) { // step 2, line by line; at once for people who turned animations off
    clear(p);
    for (const s of STORY[p.dataset.pb]) {
      if (typeof s === 'number') { if (!still) await sleep(s); } else if (s === 'bars') { for (let k = 0; k < bars.length; k++) { bar(k, true); if (!still) await sleep(28); if (gone()) return; } }
      else { [...p.querySelectorAll(s === 'sus' ? '[data-sus]' : `[data-st="${s}"]`)].filter(shown).forEach((x) => x.classList.add('on')); if (!still) await sleep(520); }
      if (gone()) return;
    }
  }
  // step 3: the real screen, with an outline around what matters
  const marks = (v) => MARKS[v.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  const loaded = async (v) => { const i = v.querySelector('img'); if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }), sleep(4000)]); };
  const early = (v) => { const i = new Image(); i.src = phone.matches ? v.querySelector('source').srcset : v.querySelector('img').src; };
  function ring(v) {
    const { m } = marks(v), r = v.querySelector('.sx-ring'), w = v.querySelector('.sx-w'); if (!m) return; Object.assign(r.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` }); r.classList.add('on');
    const low = w.offsetHeight * (m[1] + m[3]) / 100 + 24 - v.clientHeight * .86; v.classList.toggle('up', low > 0); w.style.transform = low > 0 ? `translateY(${-Math.round(low)}px)` : '';
  }
  function pick(n, s) { for (const r of all('.sx-ring.on')) r.classList.remove('on'); for (const v of all('.sx-v')) { v.classList.remove('up'); v.querySelector('.sx-w').style.transform = ''; } at = n; step = s; picks[n].checked = true; steps[s].checked = true; if (s === 1) clear(panels[n]); }
  async function show(id = ++run) { const gone = () => id !== run, p = panels[at]; if (step === 1) await tell(p, gone); if (step === 2) { const v = p.querySelector('.sx-v'); await loaded(v); if (!gone()) ring(v); } }

  function to(x, y) { const b = box.getBoundingClientRect(); cur.style.transform = `translate(${Math.round(x - b.left)}px, ${Math.round(y - b.top)}px)`; cur.classList.add('on'); }
  const toEl = (e) => { const r = e.getBoundingClientRect(); to(r.left + r.width * .6, r.top + r.height * .6); };
  async function press(e, gone) { toEl(e); await sleep(850); if (gone()) return; cur.classList.add('hit'); await sleep(190); cur.classList.remove('hit'); }
  async function play(from, s0 = 0) {
    const id = ++run, gone = () => id !== run; label(true);
    for (let n = from; n < picks.length; n++) for (let s = n === from ? s0 : 0; s < 3; s++) {
      await press((s ? steps[s] : picks[n]).closest('label'), gone); if (gone()) return; pick(n, s);
      if (s === 0) { early(panels[n].querySelector('.sx-v')); await sleep(2600); }
      if (s === 1) { await show(id); if (gone()) return; await sleep(2400); }
      if (s === 2) { await show(id); if (gone()) return; await sleep(700); const v = panels[n].querySelector('.sx-v'), { m, b } = marks(v), r = v.querySelector('.sx-w').getBoundingClientRect(), a = b || (m && [m[0] + m[2] * .6, m[1] + m[3] * .6]); if (gone()) return; if (a) to(r.left + r.width * a[0] / 100, r.top + r.height * a[1] / 100); await sleep(3300); }
      if (gone()) return;
    }
    off = true; stop(); pick(0, 0); // once through is enough: then it rests
  }
  function stop() { run++; cur.classList.remove('on', 'hit'); label(false); }
  function label(on) { btn.dataset.on = on ? '1' : ''; btn.querySelector('span').textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-label', on ? 'Pause the demo' : 'Play the demo'); }
  const halt = () => { off = true; stop(); };
  const check = () => { if (still || off) return; const go = seen && !document.hidden; if (go && !btn.dataset.on) play(at, step); else if (!go && btn.dataset.on) stop(); };
  btn.hidden = false;
  btn.addEventListener('click', () => { if (btn.dataset.on) { halt(); if (step) show(); } else { off = false; play(at, step); } });
  box.addEventListener('change', (e) => { if (!e.target.matches('input')) return; halt(); pick(picks.findIndex((x) => x.checked), steps.findIndex((x) => x.checked)); show(); });
  box.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible') && e.target !== btn && !off) { halt(); if (step) show(); } });
  root.querySelectorAll('.os-pick [data-os]').forEach((b) => b.addEventListener('click', () => { pickOs(b.dataset.os); try { localStorage.setItem('brynfort-os', os); } catch {} halt(); show(); }));
  addEventListener('resize', () => { if (!btn.dataset.on && step === 2) show(); });
  document.addEventListener('visibilitychange', check); label(false); if (step) show();
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; check(); }, { threshold: .4 }).observe(stage);
})();
