// "Diagnose. Repair. Defend.": the line draws itself once when you get there (drd.css). Without this script it is simply there.
(() => {
  const list = document.querySelector('.drd-steps'); if (!list || !window.IntersectionObserver || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const steps = [...list.children], side = matchMedia('(min-width: 981px)'); list.classList.add('wait');
  // side by side the steps follow each other; below each other every step starts when it comes into view
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; (side.matches ? steps : [e.target]).forEach((li) => { li.classList.add('go'); io.unobserve(li); }); }), { threshold: .45 });
  steps.forEach((li) => io.observe(li));
})();
