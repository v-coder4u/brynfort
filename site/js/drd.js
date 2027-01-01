// "Diagnose. Repair. Defend.": the monitor plays the three steps with a pointer until someone picks one.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button
  const MARKS = {"why":{"m":[2.97,62.7,94.06,23.98]},"why-phone":{"m":[5.56,57.87,88.89,26.42]},"fix":{"m":[3.13,51.95,93.75,21.25],"b":[86.5,68.92]},"fix-phone":{"m":[4.39,49.81,91.23,21.97],"b":[81.05,68.1]},"guard":{"m":[3.96,25.56,92.08,23.32]},"guard-phone":{"m":[5.56,27.33,88.89,21.37]}};
  const box = document.querySelector('.drd-box'); if (!box) return;
  const steps = [...box.querySelectorAll('.drd-steps > li')], views = [...box.querySelectorAll('.dr-s')], btn = box.querySelector('.sx-pp'), phone = matchMedia('(max-width: 640px)'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cur = document.createElement('div'); cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); box.append(cur);
  cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  let run = 0, off = false, seen = false, at = 0;
  const marks = () => MARKS[views[at].querySelector('.dr-v').dataset.pic + (phone.matches ? '-phone' : '')] || {};
  function pick(n) { at = n; steps.forEach((li, i) => { li.classList.toggle('on', i === n); li.querySelector('button').setAttribute('aria-pressed', String(i === n)); }); views.forEach((v, i) => v.classList.toggle('on', i === n)); }
  // the real screen moves to what matters and gets an outline
  async function show(id = ++run) {
    box.querySelectorAll('.dr-r.on').forEach((r) => r.classList.remove('on')); const v = views[at].querySelector('.dr-v'), i = v.querySelector('img'), w = v.querySelector('.dr-w'), r = v.querySelector('.dr-r'), { m } = marks();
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
      const { m, b } = marks(), a = b || (m && [m[0] + m[2] * .6, m[1] + m[3] * .6]); if (a) { const w = views[n].querySelector('.dr-w').getBoundingClientRect(); to(w.left + w.width * a[0] / 100, w.top + w.height * a[1] / 100); if (n === 1) { await press(gone); if (gone()) return; } }
      await sleep(3000); if (gone()) return;
    }
    off = true; stop(); pick(0); show(); // once through is enough: then it rests
  }
  function stop() { run++; cur.classList.remove('on', 'hit'); label(false); }
  function label(on) { btn.dataset.on = on ? '1' : ''; btn.querySelector('span').textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-label', on ? 'Pause the demo' : 'Play the demo'); }
  const check = () => { if (still || off) return; const go = seen && !document.hidden; if (go && !btn.dataset.on) play(at); else if (!go && btn.dataset.on) stop(); };
  btn.hidden = false; btn.addEventListener('click', () => { if (btn.dataset.on) { off = true; stop(); show(); } else { off = false; play(at); } });
  steps.forEach((li, n) => li.addEventListener('click', (e) => { if (e.target.closest('a')) return; off = true; stop(); pick(n); show(); }));
  box.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible') && e.target !== btn && !off) { off = true; stop(); show(); } });
  let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (!btn.dataset.on) show(); } });
  document.addEventListener('visibilitychange', check); label(false);
  new IntersectionObserver(([e]) => { const was = seen; seen = e.isIntersecting; if (seen && !was && !btn.dataset.on) show(); check(); }, { threshold: .4 }).observe(box.querySelector('.dm-c'));
})();
