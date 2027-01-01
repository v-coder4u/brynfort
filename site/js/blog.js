// The blog's front page: topic buttons and search. Without this script every post is simply listed.
(() => {
  const bar = document.querySelector('.bi-bar'), grid = document.querySelector('.bi-grid');
  if (!bar || !grid) return;
  const tabs = [...bar.querySelectorAll('button')], find = bar.querySelector('input'), fix = grid.querySelector('.bi-fix');
  const none = document.querySelector('.bi-none'), count = document.querySelector('.bi-count'), more = document.querySelector('.bi-more');
  const posts = [...grid.children].filter((li) => li !== fix).map((li) => ({ li, topic: li.dataset.topic, text: `${li.textContent} ${li.dataset.words}`.toLowerCase() }));
  const FIRST = 13; // the wide one and four rows; the others wait for a click, a topic or a search
  let topic = 'all', full = false, shown = 0;
  // the fixes take what is left of the last row
  const fill = () => {
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length, lead = grid.querySelector('.lead');
    const left = cols - ((lead && innerWidth > 820 ? shown - 1 : shown) % cols);
    fix.dataset.span = left === cols ? 3 : left;
  };
  const show = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const some = !full && topic === 'all' && !words.length;
    let n = 0;
    for (const p of posts) {
      const on = (topic === 'all' || p.topic === topic) && words.every((w) => p.text.includes(w));
      if (on) n++;
      p.li.hidden = !on || (some && n > FIRST);
      p.li.classList.toggle('lead', on && n === 1 && !words.length);
    }
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.topic === topic));
    none.hidden = n > 0;
    more.hidden = !some || n <= FIRST;
    count.textContent = n === 1 ? '1 post' : `${n} posts`;
    shown = some ? Math.min(n, FIRST) : n;
    fill();
  };
  const pick = (t) => { topic = tabs.some((b) => b.dataset.topic === t) ? t : 'all'; show(); };
  const fromHash = () => pick(location.hash.slice(1));
  for (const b of tabs) b.addEventListener('click', () => { pick(b.dataset.topic); history.replaceState(null, '', topic === 'all' ? location.pathname : `#${topic}`); });
  find.addEventListener('input', show);
  more.querySelector('button').textContent = `Show all ${posts.length} posts`;
  more.querySelector('button').addEventListener('click', () => { full = true; show(); posts[FIRST].li.querySelector('a').focus({ preventScroll: true }); });
  none.querySelector('button').addEventListener('click', () => { find.value = ''; full = true; pick('all'); history.replaceState(null, '', location.pathname); find.focus(); });
  addEventListener('hashchange', fromHash);
  addEventListener('resize', fill);
  bar.hidden = false;
  fromHash();
})();
