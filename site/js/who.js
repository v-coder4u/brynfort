// "Built for everyone": tabs for the three kinds of people (arrow keys move between them)
(() => {
  const tabs = [...document.querySelectorAll('.who-tabs [role="tab"]')]; if (!tabs.length) return;
  const pick = (t, focus) => { for (const x of tabs) { const on = x === t; x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1; document.getElementById(x.getAttribute('aria-controls')).hidden = !on; } if (focus) t.focus(); };
  for (const t of tabs) {
    t.addEventListener('click', () => pick(t));
    t.addEventListener('keydown', (e) => { const i = tabs.indexOf(t), to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); pick(tabs[(to + tabs.length) % tabs.length], true); });
  }
  // pointing at a point lights up its card in the picture beside it
  for (const li of document.querySelectorAll('.who-list li[data-ref]')) {
    const cards = () => li.closest('.who-p, .netsec-panel').querySelectorAll(`[data-k="${li.dataset.ref}"]`);
    li.addEventListener('mouseenter', () => cards().forEach((c) => c.classList.add('hl')));
    li.addEventListener('mouseleave', () => cards().forEach((c) => c.classList.remove('hl')));
  }
})();
