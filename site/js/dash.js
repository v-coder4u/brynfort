// The hero: Brynfort's real dashboard (light theme), with the demo's made-up data.
// A pointer frees memory on the Overview, moves a suspicious download to the Trash on Security,
// then shows Coding agents. The visitor can take over at any moment by clicking or pressing a key.
(() => {
  const fig = document.getElementById('cu'); if (!fig) return;
  const $ = (s) => fig.querySelector(s), $$ = (s) => [...fig.querySelectorAll(s)];
  const hv = document.getElementById('heroVisual'), mouse = $('#cuMouse'), ctl = $('#cuCtl');
  const mbWas = hv?.querySelector('.mb .was');
  const TOTAL = 16, START = 3.36;
  let avail = START, back = 21.6, run = 0, visible = false, started = false;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- what the dashboard does ----------
  function page(pg) {
    for (const b of $$('[data-pg]')) b.dataset.pg === pg ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    for (const p of $$('.dw-page')) p.hidden = p.dataset.page !== pg;
    $('.dw-main').scrollTop = 0;
    const side = $('.dw-side'), cur = $(`[data-pg="${pg}"]`); if (side.scrollWidth > side.clientWidth) side.scrollLeft = cur.offsetLeft - side.clientWidth / 2 + cur.offsetWidth / 2; // the strip shows the open page
    $('#dwTitle').textContent = { overview: 'Overview', servers: 'Servers & ports', network: 'Network', stacks: 'Stacks', agents: 'Coding agents', processes: 'Apps & processes', disk: 'Disk & caches', security: 'Security', history: 'History' }[pg];
  }
  function memory() {
    const pct = Math.round((avail / TOTAL) * 100), ok = pct >= 25;
    $('#dwPct').textContent = pct + '%'; $('#dwGb').textContent = `${avail.toFixed(2)} GB of ${TOTAL} GB`;
    $('#dwArc').style.strokeDasharray = `${pct} 100`; fig.classList.toggle('ok', ok);
    $('#dwPill').textContent = ok ? 'Healthy' : 'Getting tight';
    $('#dwSay').textContent = ok ? 'Plenty of memory.' : 'Memory is getting tight.';
    $('#dwSub').textContent = ok ? 'Memory use is steady.' : 'At this rate memory runs out in about 14 min.';
    $('#dwDoH').textContent = ok ? 'Worth a look' : 'Do this now';
    const apps = 8.9 - (avail - START); $('#dwApps').style.flex = apps; $('#dwReuse').style.flex = 1.6 + (avail - START); $('#dwAppsGb').textContent = apps.toFixed(1) + ' GB'; $('#dwUsed').textContent = (13.76 - (avail - START)).toFixed(1) + ' GB';
    if (mbWas) mbWas.textContent = `● ${100 - pct}%`; hv?.classList.toggle('healed', ok);
  }
  function act(b) {
    const li = b.closest('li');
    if (li?.dataset.free) { avail += +li.dataset.free; if (li.dataset.k !== 'web') back += +li.dataset.free; did(); sync(li.dataset.k, true); li.classList.add('gone'); setTimeout(() => li.remove(), 450); memory(); }
    else if (li) { const was = b.textContent; b.textContent = 'Copied'; setTimeout(() => (b.textContent = was), 1400); }
  }
  function did() { $('#dwBack').textContent = $('#dwBack2').textContent = back.toFixed(1) + ' GB'; }
  // Disk & caches: the safe cache cleared, everywhere it shows
  function clear(done) {
    $('#dwDisk').classList.toggle('done', done); $('#dwCacheT').textContent = done ? '6.38 GB' : '7.4 GB'; $('#dwFree').textContent = done ? '104' : '103';
    $('#dwFreed').textContent = $('#dwFreed2').textContent = done ? '49.3 GB' : '48.3 GB';
  }
  // the other pages follow what happened on the Overview: shop-api stopped, shop-web restarted
  function sync(k, done) {
    $$(`[data-row="${k}"]`).forEach((r) => r.classList.toggle('done', done));
    if (k === 'api') { const n = done ? '2' : '3'; $('#dwSrvT').textContent = n + ' running'; $('#dwSrv').textContent = n; $('#dwSrvRo').textContent = n; }
    const api = $('[data-page=servers] [data-row="api"]').classList.contains('done'), web = $('[data-page=servers] [data-row="web"]').classList.contains('done');
    $('#dwSrvMem').textContent = ((1480 * !api + (web ? 260 : 1310) + 290) / 1024).toFixed(2) + ' GB';
    // the page's own sentences (BRIEF.servers in the app) for each state
    $('#dwSrvSay').textContent = !web ? 'shop-web (Next.js) is leaking memory.' : !api ? 'shop-api (Spring Boot) keeps growing. Brynfort is watching whether it levels off.' : 'Leftover test browsers are holding memory.';
    $('#dwSrvWhat').textContent = !web ? 'Growing for 30 min (+29 MB a minute). At its limit in about 25 min. Restarting it gives the memory back.' : 'Click a server for its folder, memory limit and log. "Port 3000 is already in use"? See Ports in use.';
    $('#dwSrvAct').hidden = web; $('#dwSrvBrief').className = 'dw-brief ' + (web ? 'warn' : 'bad'); $('#dwSrvS').textContent = api && web ? 'all steady' : 'one growing';
  }
  function trash() {
    $('#dwInc').classList.add('done');
    $('#dwSecN').textContent = '15'; $('#dwSecT').textContent = '15 to look at'; $('#dwSecSay').textContent = '8 serious things to look at first.';
  }
  function reset() {
    avail = START; const list = $('#dwDo'); list.replaceChildren(...first.map((n) => n.cloneNode(true)));
    $('#dwInc').classList.remove('done'); $('#dwSecN').textContent = '16'; $('#dwSecT').textContent = '16 to look at';
    $('#dwSecSay').textContent = '9 serious things to look at first.'; back = 21.6; did(); clear(false); sync('api', false); sync('web', false); memory(); page('overview');
  }
  const first = $$('#dwDo > li').map((n) => n.cloneNode(true));
  fig.addEventListener('click', (e) => {
    const pg = e.target.closest('[data-pg]'), b = e.target.closest('.dw-do .dw-b');
    if (pg) page(pg.dataset.pg); else if (b) act(b); else if (e.target.closest('[data-do]')) $(`#dwDo [data-k="${e.target.closest('[data-do]').dataset.do}"]:not(.gone) .dw-b`)?.click(); else if (e.target.closest('#dwTrash')) trash(); else if (e.target.closest('.dw-clear')) clear(true);
  });

  // ---------- the pointer ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function wait(ms, id) { // stands still while the dashboard is off screen
    for (let t = 0; t < ms; t += 100) { if (id !== run) return false; await sleep(100); while (!visible && id === run) await sleep(200); }
    return id === run;
  }
  function at(el) { const f = fig.getBoundingClientRect(), r = el.getBoundingClientRect(); return [r.left - f.left + Math.min(r.width * .5, 60), r.top - f.top + r.height * .55]; }
  async function press(el, id) {
    const side = el.closest('.dw-side'); if (side && side.scrollWidth > side.clientWidth) side.scrollTo({ left: el.offsetLeft - side.clientWidth / 2 + el.offsetWidth / 2, behavior: still ? 'auto' : 'smooth' });
    const main = $('.dw-main'), mr = main.getBoundingClientRect(), er = el.getBoundingClientRect();
    if (!side && er.bottom > mr.bottom - 40) main.scrollTo({ top: main.scrollTop + er.bottom - mr.bottom + 90, behavior: still ? 'auto' : 'smooth' }); // the page scrolls to it, as the app would
    if (!await wait(side || er.bottom > mr.bottom - 40 ? 450 : 0, id)) return false;
    const [x, y] = at(el); mouse.style.transform = `translate(${x}px, ${y}px)`;
    if (!await wait(still ? 150 : 600, id)) return false;
    el.classList.add('hov'); if (!await wait(260, id)) return false;
    mouse.classList.add('down'); await sleep(120); mouse.classList.remove('down'); el.classList.remove('hov');
    if (id !== run) return false; el.click(); return true;
  }
  function idle() { fig.classList.remove('demo'); ctl.hidden = false; ctl.textContent = 'Replay'; $$('.hov').forEach((x) => x.classList.remove('hov')); }
  function handOver() { if (!fig.classList.contains('demo')) return; run++; idle(); }
  async function demo() {
    const id = ++run; reset(); fig.classList.add('demo'); ctl.hidden = false; ctl.textContent = 'Pause';
    const f = fig.getBoundingClientRect(); mouse.style.transform = `translate(${f.width * .55}px, ${f.height * .8}px)`;
    if (!await wait(900, id)) return;
    for (const k of ['web', 'api']) { const b = $(`#dwDo [data-k="${k}"] .dw-b`); if (!b || !await press(b, id)) return; if (!await wait(1200, id)) return; }
    if (!await wait(600, id)) return;
    if (!await press($('[data-pg="security"]'), id)) return; if (!await wait(1300, id)) return;
    if (!await press($('#dwTrash'), id)) return; if (!await wait(1700, id)) return;
    if (!await press($('[data-pg="agents"]'), id)) return; if (!await wait(1800, id)) return;
    idle();
  }
  ctl.addEventListener('click', (e) => { e.stopPropagation(); fig.classList.contains('demo') ? handOver() : demo(); });
  fig.addEventListener('pointerdown', (e) => { if (e.isTrusted && !e.target.closest('#cuCtl')) handOver(); });
  fig.addEventListener('keydown', (e) => { if (e.isTrusted && e.key !== 'Tab') handOver(); });
  // links elsewhere on the page ("Open it in the demo") come here and open one page of the dashboard
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-open-page]'); if (!go) return;
    e.preventDefault(); run++; started = true; idle(); page(go.dataset.openPage);
    fig.closest('.hero-visual').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  });
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible && !started) { started = true; demo(); } }, { threshold: .35 }).observe(fig);
  memory();
  // how.html links straight to a page of the demo: index.html?demo=servers#heroVisual
  const want = new URLSearchParams(location.search).get('demo');
  if (want && [...document.querySelectorAll('[data-pg]')].some((e) => e.dataset.pg === want)) { run++; started = true; idle(); page(want); }
})();
