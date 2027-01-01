// "See what's using your computer's memory": plays like a live demo. A pointer picks a tool, its real screen opens, the part that
// matters is outlined, and its Smart settings open. It stops as soon as someone picks a tool, and has a Pause button.
(() => {
  // where things are in each picture, in % of it: m = the part that matters, b = its button, t = the Smart settings tab
  const MARKS = {"docker-overview":{"m":[3.11,14.07,69.88,5.47],"t":[25.13,10.14]},"docker-smart":{"m":[3.11,25.86,93.37,25.6],"b":[13.62,46.53],"t":[25.13,14.86]},"kubernetes-overview":{"m":[3.11,45.89,93.37,15.08],"b":[90.84,54.34],"t":[23.61,19.04]},"kubernetes-smart":{"m":[3.11,26.01,93.37,25.55],"b":[10.4,46.64],"t":[23.61,15.03]},"python-overview":{"m":[3.11,70.78,93.37,23.84],"b":[92.7,83.81],"t":[23.61,23.19]},"python-smart":{"m":[3.11,26.01,93.37,25.55],"b":[10.9,46.64],"t":[23.61,15.03]},"go-rust-overview":{"m":[3.11,35.84,93.37,16.5],"b":[91.62,45.08],"t":[25.13,20.84]},"go-rust-smart":{"m":[3.11,22.62,93.37,22.22],"b":[11.02,40.56],"t":[25.13,13.07]},"postgres-overview":{"m":[3.11,36.66,93.37,22.89],"t":[28.31,25.8]},"postgres-smart":{"m":[3.11,27.68,93.37,26.3],"t":[28.31,15.34]},"mobile-overview":{"m":[3.11,52.37,93.37,12.93],"b":[94.09,59.62],"t":[25.22,16.37]},"mobile-smart":{"m":[3.11,25.54,93.37,26.9],"t":[25.22,14.76]},"java-overview":{"m":[3.11,72.88,93.37,20.96],"b":[94.32,84.63],"t":[23.61,26.52]},"java-smart":{"m":[3.11,26.01,93.37,25.55],"b":[11.24,46.64],"t":[23.61,15.03]},"node-overview":{"m":[3.11,59.34,93.37,17.07],"b":[94.32,68.91],"t":[25.13,21.6]},"node-smart":{"m":[3.11,28.12,93.37,27.62],"b":[14.99,50.42],"t":[25.13,16.25]},"local-ai-overview":{"m":[3.11,49.36,93.37,27.73],"b":[91.83,64.68],"t":[23.61,35.71]},"local-ai-smart":{"m":[3.11,24.2,93.37,23.77],"b":[10.9,43.39],"t":[23.61,13.99]},"mysql-overview":{"m":[3.11,22.85,93.37,20.09],"b":[65.23,37.98],"t":[29.83,16.53]},"mysql-smart":{"m":[3.11,28.12,93.37,27.62],"b":[13.46,50.42],"t":[29.83,16.25]},"redis-overview":{"m":[3.11,40.46,93.37,12.2],"t":[29.83,20.54]},"redis-smart":{"m":[3.11,27.03,93.37,28.04],"b":[10.9,49.66],"t":[29.83,14.98]},"docker-overview-phone":{"m":[4.44,12.73,91.12,5.32],"t":[66.94,10.37]},"docker-smart-phone":{"m":[4.44,27.93,91.12,27.7],"b":[35.4,52],"t":[66.94,17.21]},"kubernetes-overview-phone":{"m":[4.44,45.66,91.12,18.25],"b":[29.39,60.96],"t":[62.47,16.15]},"kubernetes-smart-phone":{"m":[4.44,28.04,91.12,27.66],"b":[25.92,52.07],"t":[62.47,17.34]},"python-overview-phone":{"m":[4.44,69.25,91.12,27.83],"b":[21.17,93],"t":[62.47,18.7]},"python-smart-phone":{"m":[4.44,26.78,91.12,32.52],"b":[27.4,55.46],"t":[62.47,15.4]},"go-rust-overview-phone":{"m":[4.44,32.23,91.12,22.23],"b":[25.96,50.87],"t":[66.94,19.67]},"go-rust-smart-phone":{"m":[4.44,27.5,91.12,27.12],"b":[27.73,51.07],"t":[66.94,17]},"postgres-overview-phone":{"m":[4.44,31.47,91.12,22.97],"t":[75.15,25.38]},"postgres-smart-phone":{"m":[4.44,30.4,91.12,25.94],"t":[75.15,18.36]},"mobile-overview-phone":{"m":[4.44,51.19,91.12,15.5],"b":[15.04,64.1],"t":[67.22,11.85]},"mobile-smart-phone":{"m":[4.44,25.57,91.12,29.45],"t":[67.22,14.71]},"java-overview-phone":{"m":[4.44,71.96,91.12,24.63],"b":[14.02,91.81],"t":[62.47,26.17]},"java-smart-phone":{"m":[4.44,28.91,91.12,25.41],"b":[28.39,50.59],"t":[62.47,17.88]},"node-overview-phone":{"m":[4.44,54.27,91.12,22.93],"b":[14.02,73.36],"t":[66.94,17.54]},"node-smart-phone":{"m":[4.44,26.69,91.12,29.31],"b":[39.43,52.17],"t":[66.94,15.35]},"local-ai-overview-phone":{"m":[4.44,37.26,91.12,38.03],"b":[25.03,68.88],"t":[62.47,29.33]},"local-ai-smart-phone":{"m":[4.44,23.19,91.12,25.39],"b":[27.4,45.26],"t":[62.47,13.34]},"mysql-overview-phone":{"m":[4.44,14.64,91.12,20.02],"b":[60.93,32.02],"t":[79.62,11.52]},"mysql-smart-phone":{"m":[4.44,29.44,91.12,35.76],"b":[34.94,60.98],"t":[79.62,16.94]},"redis-overview-phone":{"m":[4.44,31.3,91.12,12.19],"t":[79.62,13.74]},"redis-smart-phone":{"m":[4.44,24.62,91.12,29.27],"b":[27.4,49.6],"t":[79.62,11.91]}};
  const box = document.querySelector('#stack .sx-box'); if (!box || !CSS.supports('selector(:has(a))')) return;
  const $ = (q) => box.querySelector(q), stage = $('.sx-st'), tools = [...box.querySelectorAll('[name="sx"]')], views = [$('#sv1'), $('#sv2')], btn = $('.sx-pp');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, phone = matchMedia('(max-width: 820px)'), cur = document.createElement('div');
  cur.className = 'sx-cur'; cur.setAttribute('aria-hidden', 'true'); cur.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 2.9 6.6 3-1.3-2.9-6.5h6.4z" fill="#17212D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'; box.append(cur);
  let run = 0, off = false, seen = false, at = 0, smart = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const view = () => [...box.querySelectorAll('.sx-v')].find((v) => v.getClientRects().length);
  const marks = (v) => MARKS[v.dataset.pic + (phone.matches ? '-phone' : '')] || {};
  // shows the outline, and moves a long picture up until the outlined part can be seen
  function point(v, on = true) {
    const w = v.querySelector('.sx-w'), ring = v.querySelector('.sx-ring'), { m } = marks(v); if (!m) return;
    Object.assign(ring.style, { left: `${m[0]}%`, top: `${m[1]}%`, width: `${m[2]}%`, height: `${m[3]}%` }); ring.classList.toggle('on', on);
    const low = w.offsetHeight * (m[1] + m[3]) / 100 + 24 - v.clientHeight * .86; v.classList.toggle('up', on && low > 0); w.style.transform = on && low > 0 ? `translateY(${-Math.round(low)}px)` : '';
  }
  const loaded = async (v) => { const i = v.querySelector('img'); if (!i.complete || !i.naturalWidth) await Promise.race([new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }), sleep(4000)]); };
  const early = (v) => { const i = new Image(); i.src = phone.matches ? v.querySelector('source').srcset : v.querySelector('img').src; };
  async function settle() { const v = view(); if (!v) return; await loaded(v); if (v === view()) point(v); } // what someone picked: the end of the story, at once
  function pick(n, s) {
    for (const r of box.querySelectorAll('.sx-ring.on')) r.classList.remove('on'); for (const w of box.querySelectorAll('.sx-w')) w.style.transform = ''; for (const v of box.querySelectorAll('.sx-v.up')) v.classList.remove('up');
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
