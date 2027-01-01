// The blog's front page: topic buttons and search. Without this script every post is simply listed.
(() => {
  const bar = document.querySelector('.bi-bar'), grid = document.querySelector('.bi-grid');
  if (!bar || !grid) return;
  const tabs = [...bar.querySelectorAll('button')], find = bar.querySelector('input');
  const none = document.querySelector('.bi-none'), count = document.querySelector('.bi-count');
  const posts = [...grid.children].map((li) => ({ li, topic: li.dataset.topic, text: `${li.textContent} ${li.dataset.words}`.toLowerCase() }));
  const more = document.querySelector('.bi-more'), FIRST = 13; // the big one and four rows; the others wait for a click, a topic or a search
  let topic = 'all', full = false;
  const show = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    const some = !full && topic === 'all' && !words.length;
    for (const p of posts) {
      const on = (topic === 'all' || p.topic === topic) && words.every((w) => p.text.includes(w));
      if (on) n++;
      p.li.hidden = !on || (some && n > FIRST);
    }
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.topic === topic));
    grid.classList.toggle('all', n === posts.length);
    none.hidden = n > 0;
    more.hidden = !some || n <= FIRST;
    count.textContent = n === 1 ? '1 post' : `${n} posts`;
  };
  const pick = (t) => { topic = tabs.some((b) => b.dataset.topic === t) ? t : 'all'; show(); };
  const fromHash = () => pick(location.hash.slice(1));
  for (const b of tabs) b.addEventListener('click', () => { pick(b.dataset.topic); history.replaceState(null, '', topic === 'all' ? location.pathname : `#${topic}`); });
  find.addEventListener('input', show);
  none.querySelector('button').addEventListener('click', () => { find.value = ''; pick('all'); history.replaceState(null, '', location.pathname); find.focus(); });
  more.querySelector('button').textContent = `Show all ${posts.length} posts`;
  more.querySelector('button').addEventListener('click', () => { full = true; show(); posts[FIRST].li.querySelector('a').focus({ preventScroll: true }); });
  none.querySelector('button').addEventListener('click', () => { full = true; show(); });
  addEventListener('hashchange', fromHash);
  bar.hidden = false;
  fromHash();
})();
