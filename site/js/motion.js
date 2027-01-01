// Scroll motion for the light pages: the hero's product settles into place, and section openings
// fade in once. Nothing moves under reduced motion.
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const hero = document.getElementById('heroVisual');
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
  }
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  frame();

  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .2 });
  document.querySelectorAll('.rv, .in-box').forEach((el) => io.observe(el));
})();
