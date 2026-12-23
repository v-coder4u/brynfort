// The fix guides: a Copy button on each command, and the contents list follows what you're reading
(() => {
  async function copy(btn, text, node) {
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch { btn.textContent = 'Selected'; getSelection().selectAllChildren(node); }
    setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
  }
  document.querySelectorAll('pre[data-copy]').forEach((pre) => {
    const box = document.createElement('div'), btn = document.createElement('button');
    box.className = 'cmd'; btn.type = 'button'; btn.textContent = 'Copy'; btn.setAttribute('aria-label', 'Copy this command');
    pre.replaceWith(box); box.append(pre, btn);
    btn.addEventListener('click', () => {
      const c = pre.cloneNode(true); c.querySelectorAll('.c').forEach((e) => e.remove()); // leave the comments out
      copy(btn, c.textContent.split('\n').map((l) => l.trimEnd()).join('\n').trim(), pre);
    });
  });
  document.querySelectorAll('[data-copy-text]').forEach((b) => b.addEventListener('click', () => copy(b, b.dataset.copyText, b.previousElementSibling)));
  const links = [...document.querySelectorAll('.g-toc a')], heads = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
  const mark = () => {
    let at = 0; heads.forEach((h, i) => { if (h && h.getBoundingClientRect().top < 160) at = i; });
    if (innerHeight + scrollY >= document.body.scrollHeight - 4) at = links.length - 1;
    links.forEach((a, i) => (i === at ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  };
  if (links.length) { addEventListener('scroll', mark, { passive: true }); mark(); }
})();
