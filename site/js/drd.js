// "Diagnose. Repair. Defend.": once, when you get there, each real screen moves to what matters and a pointer shows it.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button
  const MARKS = {"why":{"m":[2.97,62.7,94.06,23.98]},"why-phone":{"m":[5.56,57.87,88.89,26.42]},"fix":{"m":[3.13,51.95,93.75,21.25],"b":[86.5,68.92]},"fix-phone":{"m":[4.39,49.81,91.23,21.97],"b":[81.05,68.1]},"guard":{"m":[3.96,25.56,92.08,23.32]},"guard-phone":{"m":[5.56,27.33,88.89,21.37]}};
  const list = document.querySelector('.drd-steps'); if (!list || !window.IntersectionObserver) return;
  const cards = [...list.children], side = matchMedia('(min-width: 981px)'), phone = matchMedia('(max-width: 640px)'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const marks = (v) => MARKS[v.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  async function show(li) {
    const v = li.querySelector('.dr-v'), i = v.querySelector('img'), w = v.querySelector('.dr-w'), r = v.querySelector('.dr-r'), { m } = marks(v); if (!m) return;
    if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((ok) => { i.addEventListener('load', ok, { once: true }); i.addEventListener('error', ok, { once: true }); }), sleep(4000)]);
    const h = w.offsetHeight, low = h * (m[1] + m[3]) / 100 + 18 - v.clientHeight; Object.assign(r.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` });
    w.style.transform = low > 0 ? `translateY(${-Math.round(Math.min(low, Math.max(0, h - v.clientHeight)))}px)` : ''; r.classList.add('on');
  }
  const cur = document.createElement('div'); cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); list.append(cur);
  cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  function point(li) { const v = li.querySelector('.dr-v'), { m, b } = marks(v), a = b || (m && [m[0] + m[2] * .6, m[1] + m[3] * .6]); if (!a) return; const q = v.querySelector('.dr-w').getBoundingClientRect(), o = list.getBoundingClientRect(); cur.style.transform = `translate(${Math.round(q.left + q.width * a[0] / 100 - o.left)}px, ${Math.round(q.top + q.height * a[1] / 100 - o.top)}px)`; cur.classList.add('on'); }
  async function tour() { // under five seconds, and only once
    await sleep(500); await show(cards[0]); await sleep(750); point(cards[0]); await sleep(1100);
    await show(cards[1]); await sleep(150); point(cards[1]); await sleep(850); cur.classList.add('hit'); await sleep(200); cur.classList.remove('hit');
    await show(cards[2]); await sleep(150); point(cards[2]); await sleep(1100); cur.classList.remove('on');
  }
  let done = false; const io = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return;
    if (side.matches && !still) { if (!done) { done = true; cards.forEach((c) => io.unobserve(c)); tour(); } } else { io.unobserve(e.target); show(e.target); } }), { threshold: .5 });
  cards.forEach((c) => io.observe(c)); let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; list.querySelectorAll('.dr-r.on').forEach((r) => show(r.closest('.dr'))); } });
})();
