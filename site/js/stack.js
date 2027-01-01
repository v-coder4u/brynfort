// "What is running on your computer?": plays like a live demo. A pointer picks a tool, its real screen opens, the part that
// matters is outlined, and its Smart settings open. It stops as soon as someone picks a tool, and has a Pause button.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button, t = the Smart settings tab
  const MARKS = {};
  const box = document.querySelector('.sx-box'); if (!box || !CSS.supports('selector(:has(a))')) return;
  const $ = (q) => box.querySelector(q), stage = $('.sx-st'), tools = [...box.querySelectorAll('[name="sx"]')], views = [$('#sv1'), $('#sv2')], btn = $('.sx-pp');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, phone = matchMedia('(max-width: 640px)'), cur = document.createElement('div');
  cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'; box.append(cur);
  let run = 0, off = false, seen = false, at = 0, smart = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const view = () => [...box.querySelectorAll('.sx-v')].find((v) => v.getClientRects().length);
  const marks = (v) => MARKS[v.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  // shows the outline, and moves a long picture up until the outlined part can be seen
  function point(v, on = true) {
    const w = v.querySelector('.sx-w'), ring = v.querySelector('.sx-ring'), { m } = marks(v); if (!m) return;
    Object.assign(ring.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` }); ring.classList.toggle('on', on);
    const low = w.offsetHeight * (m[1] + m[3]) / 100 + 24 - v.clientHeight * .86; w.style.transform = on && low > 0 ? `translateY(${-Math.round(low)}px)` : '';
  }
  const loaded = async (v) => { const i = v.querySelector('img'); if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }), sleep(4000)]); };
  const early = (v) => { const i = new Image(); i.src = phone.matches ? v.querySelector('source').srcset : v.querySelector('img').src; };
  async function settle() { const v = view(); if (!v) return; await loaded(v); if (v === view()) point(v); } // what someone picked: the end of the story, at once
  function pick(n, s) {
    for (const r of box.querySelectorAll('.sx-ring.on')) r.classList.remove('on'); for (const w of box.querySelectorAll('.sx-w')) w.style.transform = '';
    at = n; smart = s; tools[n].checked = true; views[+s].checked = true;
  }
  function to(x, y) { const b = box.getBoundingClientRect(); cur.style.transform = `translate(${Math.round(x - b.left)}px, ${Math.round(y - b.top)}px)`; cur.classList.add('on'); }
  const toEl = (e) => { const r = e.getBoundingClientRect(); to(r.left + r.width * .56, r.top + r.height * .55); };
  const toMark = (v, a) => { const r = v.querySelector('.sx-w').getBoundingClientRect(); to(r.left + r.width * a[0] / 100, r.top + r.height * a[1] / 100); };
  async function click() { cur.classList.add('hit'); await sleep(190); cur.classList.remove('hit'); }
  async function play(from) {
    const id = ++run, gone = () => id !== run; label(true);
    for (let n = from; n < tools.length; n++) {
      toEl(tools[n].closest('label')); await sleep(850); if (gone()) return; await click(); if (gone()) return;
      pick(n, false); let v = view(), m = marks(v); await loaded(v); if (gone()) return; early(v.parentNode.querySelector('.sx-v.smart'));
      await sleep(750); if (gone()) return; point(v); await sleep(800); if (gone()) return;
      if (m.b || m.m) toMark(v, m.b || [m.m[0] + m.m[2] * .6, m.m[1] + m.m[3] * .6]);
      await sleep(2300); if (gone()) return;
      if (m.t) { point(v, false); await sleep(600); if (gone()) return; toMark(v, m.t); } else toEl(views[1].closest('label'));
      await sleep(850); if (gone()) return; await click(); if (gone()) return;
      pick(n, true); v = view(); m = marks(v); await loaded(v); if (gone()) return; const next = tools[n + 1] && box.querySelectorAll('.sx-v.overview')[n + 1]; if (next) early(next);
      await sleep(500); if (gone()) return; point(v); await sleep(700); if (gone()) return; if (m.b) toMark(v, m.b);
      await sleep(2300); if (gone()) return;
    }
    off = true; stop(); pick(0, false); settle(); // once through is enough: then it rests
  }
  function stop() { run++; cur.classList.remove('on', 'hit'); label(false); }
  function label(on) { btn.dataset.on = on ? '1' : ''; btn.querySelector('span').textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-label', on ? 'Pause the demo' : 'Play the demo'); }
  const check = () => { if (still || off) return; const go = seen && !document.hidden; if (go && !btn.dataset.on) play(at); else if (!go && btn.dataset.on) stop(); };
  btn.hidden = false;
  btn.addEventListener('click', () => { if (btn.dataset.on) { off = true; stop(); settle(); } else { off = false; play(at); } });
  box.addEventListener('change', (e) => { if (!e.target.matches('input')) return; off = true; stop(); const n = tools.findIndex((t) => t.checked); pick(n, e.target === views[1] || (e.target !== views[0] && views[1].checked)); settle(); });
  box.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible') && e.target !== btn && !off) { off = true; stop(); settle(); } });
  addEventListener('resize', () => { if (!btn.dataset.on) settle(); });
  document.addEventListener('visibilitychange', check);
  label(false); settle();
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; check(); }, { threshold: .45 }).observe(stage);
})();
