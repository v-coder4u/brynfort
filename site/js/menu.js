// The phone menu opens by itself (it is a <details>); this closes it after a choice, a tap elsewhere or Escape.
(() => {
  const menu = document.querySelector('header.site .menu');
  if (!menu) return;
  document.addEventListener('click', (e) => { if (menu.open && (!menu.contains(e.target) || e.target.closest('a'))) menu.open = false; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); } });
})();
