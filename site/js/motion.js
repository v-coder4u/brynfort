// Scroll motion for the light pages: the hero's product settles into place, the statement's words light up as you
// read down to them, and section openings fade in once. Nothing moves under reduced motion.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll('.statement .w').forEach((w) => w.classList.add('lit'));
    return;
  }
  const hero = document.getElementById('heroVisual');
  const words = [...document.querySelectorAll('.statement .w')];
  const statement = document.querySelector('.statement p');
  let ticking = false;
  function frame() {
    ticking = false;
    const vh = innerHeight;
    if (hero) {
      // 0 while the product's top sits at the bottom of the window, 1 once it reaches the middle
      const r = hero.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * .55)));
      hero.style.setProperty('--p', p.toFixed(3));
    }
    if (statement) {
      // the words light up between the paragraph entering the lower fifth and reaching the upper third
      const r = statement.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (vh * .8 - r.top) / (r.height + vh * .45)));
      const n = Math.round(p * words.length);
      words.forEach((w, i) => w.classList.toggle('lit', i < n));
    }
  }
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  frame();

  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .2 });
  document.querySelectorAll('.rv').forEach((el) => io.observe(el));
})();
