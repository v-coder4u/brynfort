// How it works: the header. The steps themselves are in steps.js.
(() => {
  const root = document.documentElement, site = document.getElementById('site');
  root.classList.add('js');
  const setHdr = () => root.style.setProperty('--hdr', site.offsetHeight + 'px');
  setHdr(); addEventListener('resize', setHdr);
  const moved = () => site.classList.toggle('moved', scrollY > 8);
  moved(); addEventListener('scroll', moved, { passive: true });
})();
