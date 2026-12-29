// The blog's front page: topic buttons and search. Without this script every post is simply listed.
(() => {
  const bar = document.querySelector('.bi-bar'), grid = document.querySelector('.bi-grid');
  if (!bar || !grid) return;
  const tabs = [...bar.querySelectorAll('button')], find = bar.querySelector('input');
  const none = document.querySelector('.bi-none'), count = document.querySelector('.bi-count');
  const posts = [...grid.children].map((li) => ({ li, topic: li.dataset.topic, text: `${li.textContent} ${li.dataset.words}`.toLowerCase() }));
  let topic = 'all';
  const show = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const p of posts) {
      const on = (topic === 'all' || p.topic === topic) && words.every((w) => p.text.includes(w));
      p.li.hidden = !on;
      if (on) n++;
    }
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.topic === topic));
    grid.classList.toggle('all', n === posts.length);
    none.hidden = n > 0;
    count.textContent = n === 1 ? '1 post' : `${n} posts`;
  };
  const pick = (t) => { topic = tabs.some((b) => b.dataset.topic === t) ? t : 'all'; show(); };
  const fromHash = () => pick(location.hash.slice(1));
  for (const b of tabs) b.addEventListener('click', () => { pick(b.dataset.topic); history.replaceState(null, '', topic === 'all' ? location.pathname : `#${topic}`); });
  find.addEventListener('input', show);
  none.querySelector('button').addEventListener('click', () => { find.value = ''; pick('all'); history.replaceState(null, '', location.pathname); find.focus(); });
  addEventListener('hashchange', fromHash);
  bar.hidden = false;
  fromHash();
})();
