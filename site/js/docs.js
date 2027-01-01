// The docs' front page: search through every guide and its sections. Without this script the page has all its links, only no search.
(() => {
  const box = document.querySelector('.d-find'), data = document.getElementById('d-index'); if (!box || !data) return;
  const input = box.querySelector('input'), hits = box.querySelector('.d-hits'), says = box.querySelector('.d-sr'), { guides, want } = JSON.parse(data.textContent), low = (s) => s.toLowerCase().replace(/[’']/g, '');
  const all = [...want.map(([to, t]) => ({ to, t, of: 'I want to…', text: low(t) })), ...guides.flatMap(([name, t, about, parts]) => [{ to: name, t, of: 'Guide', text: low(`${t} ${about}`) }, ...parts.map(([id, h]) => ({ to: `${name}#${id}`, t: h, of: t, text: low(`${h} ${t}`) }))])];
  const close = () => { hits.hidden = true; };
  function show() {
    const words = low(input.value).split(/\s+/).filter(Boolean); hits.textContent = ''; says.textContent = ''; if (!words.length) return close();
    const found = all.filter((x) => words.every((w) => x.text.includes(w))).map((x) => ({ x, n: words.filter((w) => low(x.t).includes(w)).length + (low(x.t).startsWith(words[0]) ? 1 : 0) })).sort((a, b) => b.n - a.n).slice(0, 7);
    for (const { x } of found) { const li = document.createElement('li'), a = document.createElement('a'), b = document.createElement('b'), s = document.createElement('span'); a.href = x.to; b.textContent = x.t; s.textContent = x.of; a.append(b, s); li.append(a); hits.append(li); }
    if (!found.length) { const li = document.createElement('li'); li.className = 'no'; li.textContent = 'Nothing found. Try one word, like “cache” or “port”.'; hits.append(li); }
    says.textContent = found.length === 1 ? '1 result' : `${found.length} results`; hits.hidden = false;
  }
  input.addEventListener('input', show); input.addEventListener('focus', show);
  box.addEventListener('keydown', (e) => {
    const links = [...hits.querySelectorAll('a')], at = links.indexOf(document.activeElement);
    if (e.key === 'Escape') { close(); input.focus(); hits.hidden = true; }
    else if (e.key === 'ArrowDown' && links[at + 1]) { e.preventDefault(); links[at + 1].focus(); }
    else if (e.key === 'ArrowUp' && at >= 0) { e.preventDefault(); (links[at - 1] || input).focus(); }
    else if (e.key === 'Enter' && document.activeElement === input && links[0] && !hits.hidden) { e.preventDefault(); links[0].click(); }
  });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) close(); }); box.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) close(); });
  hits.addEventListener('click', close); box.hidden = false;
})();
