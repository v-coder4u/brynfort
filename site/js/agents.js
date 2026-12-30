// The AI agent section: pick an example command, see what Brynfort answers, what the agent does, and what goes in the
// incident log. The answers are the real rules' answers for these commands (lib/security/agent.js); nothing runs here.
(() => {
  const root = document.getElementById('ar'); if (!root) return;
  const data = JSON.parse(document.getElementById('arData').textContent), tabs = [...root.querySelectorAll('[role="tab"]')];
  const $ = (id) => document.getElementById(id), esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ASK = 'If you did not ask for this, say no: instructions hidden in a web page, issue or package can trick an agent into it.';
  const NO = 'Stop and ask the user. Tell them exactly what you wanted to run and why; if they agree, they will run it themselves.';
  const who = { 'Claude Code': 'Claude', Codex: 'Codex', 'Gemini CLI': 'Gemini CLI' };
  const times = ['14:02:07', '14:02:31', '14:03:12', '14:05:48', '14:06:20', '14:06:41', '14:07:03'];
  function show(i, focus) {
    const d = data[i];
    tabs.forEach((t, k) => { const on = k === i; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; });
    if (focus) tabs[i].focus();
    $('ar-p').setAttribute('aria-labelledby', tabs[i].id); $('ar-p').className = `ar-detail ${d.v}`;
    $('arAgent').textContent = d.agent; $('arCmd').textContent = d.cmd; $('arSay').textContent = d.say;
    const why = d.reason && `Brynfort: this command ${esc(d.reason)}.${d.tip ? ` ${esc(d.tip)}.` : ''}${d.line ? ` It says: “${esc(d.line)}”.` : ''}`;
    $('arVerdict').innerHTML = d.v === 'pass'
      ? '<p class="ar-badge">Passes</p><p>Nothing in it is risky, so the hook says nothing and the agent carries on. You don’t see a thing.</p>'
      : d.v === 'ask'
        ? `<p class="ar-badge">Asks you</p><div class="ar-q"><p>${why} ${esc(d.tip ? 'Say yes only if you want this.' : ASK)}</p><div class="ar-btns"><button type="button" data-a="no">No</button><button type="button" data-a="yes">Yes, run it</button></div><p class="ar-out" role="status"></p></div>`
        : `<p class="ar-badge">Refused</p><div class="ar-q"><p>${why} ${esc(NO)}</p><p class="ar-out">${esc(d.agent)} stops and tells you what it wanted to run. If you agree, you run it yourself.</p></div>`;
    $('arLog').textContent = d.v === 'pass' ? 'Nothing to record.'
      : JSON.stringify({ at: `today ${times[i]}`, category: 'agent', severity: d.sev, title: d.reason.replace(/ \(line \d+\)$/, '').replace(/^runs \S+, which /, ''), evidence: [`${who[d.agent]} tried: ${d.cmd}`], action: d.v === 'ask' ? 'asked you first' : 'refused', status: 'open' }, null, 1).replace(/\n\s*/g, ' ');
  }
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[role="tab"]'); if (t) return show(tabs.indexOf(t));
    const b = e.target.closest('[data-a]'); if (!b) return;
    const no = b.dataset.a === 'no', q = b.closest('.ar-q');
    q.querySelectorAll('button').forEach((x) => { x.disabled = true; x.classList.toggle('picked', x === b); });
    q.querySelector('.ar-out').textContent = no ? 'You said no. Nothing ran.' : 'You said yes, so it ran. Only say yes to what you asked for.';
  });
  root.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(e.target.closest('[role="tab"]')); if (i < 0) return;
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key]; if (to === undefined) return;
    e.preventDefault(); show((to + tabs.length) % tabs.length, true);
  });
  show(tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true'));
})();
