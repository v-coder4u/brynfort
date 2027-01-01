// The AI agent section: pick a command, see what Brynfort answers, and answer it yourself. The answers are the real rules' answers
// for these commands (lib/security/agent.js); nothing runs here. js/drd.js moves the pointer through the three answers.
(() => {
  const box = document.querySelector('.ag-box'); if (!box) return;
  const reset = (s) => { s.querySelectorAll('.ag-yn button').forEach((b) => { b.disabled = false; b.classList.remove('picked'); }); const o = s.querySelector('.ag-yn span'); if (o) o.textContent = ''; };
  const pick = (p, n) => { p.querySelectorAll('.ag-c button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === n))); p.querySelectorAll('.ag-s').forEach((s, i) => { s.classList.toggle('on', i === n); reset(s); }); p.querySelectorAll('.ag-h').forEach((h, i) => h.classList.toggle('on', i === n)); };
  box.querySelectorAll('.ag-p').forEach((p) => p.addEventListener('pick', () => pick(p, 0)));
  box.addEventListener('click', (e) => {
    const p = e.target.closest('.ag-p'), c = e.target.closest('.ag-c button'), a = e.target.closest('[data-a]');
    if (c) pick(p, [...p.querySelectorAll('.ag-c button')].indexOf(c));
    if (a) { const r = a.parentElement; r.querySelectorAll('button').forEach((b) => { b.disabled = true; b.classList.toggle('picked', b === a); }); const o = r.querySelector('span'); o.textContent = a.dataset.a === 'no' ? `You said no. ${o.dataset.no}` : 'You said yes, so it ran.'; }
  });
})();
