// The questions on the homepage, on How it works and on the docs page. Beside the list there is always one answer, so on a wide screen the open question stays open.
(() => {
  const all = [...document.querySelectorAll('#faq details, #how-faq details, #want details')], wide = matchMedia('(min-width: 1041px)'), fill = () => { if (wide.matches && all[0] && !all.some((d) => d.open)) all[0].open = true; };
  for (const d of all) {
    d.querySelector('summary').addEventListener('click', (e) => { if (wide.matches && d.open) e.preventDefault(); });
    d.addEventListener('toggle', () => { if (d.open) for (const x of all) if (x !== d) x.open = false; }); // for browsers that don't know <details name> yet
  }
  wide.addEventListener('change', fill); fill();
})();
