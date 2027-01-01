#!/usr/bin/env node
'use strict';
// The website's documentation (site/docs/*.html) is made from the guides in docs/*.md, so the text is written once.
//   node tools/site-docs.js [folder with the guides]
// Give it the guides of the RELEASED version: the ones on main may describe features that aren't out yet.
// Pictures come from site/img/docs/<name>.webp. Run tools/site-css.js afterwards.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'site', 'docs');
const REPO = 'https://github.com/v-coder4u/brynfort/blob/main/';
// page name, name in the list, and the line on its card
const GROUPS = [
  ['Start here', [
    ['installation', 'Install and update', 'Every way to install, update or remove it, and every command.'],
    ['memory-and-servers', 'Memory and dev servers', 'Why your computer slows down, and what to stop.'],
    ['configuration', 'Settings', 'What you can change, and where.']]],
  ['Protect', [
    ['coding-agents', 'AI coding agents', 'Connect Claude Code, Codex or Gemini CLI, and what the guard can’t do.'],
    ['security', 'Security', 'Check your computer, a file or a cloned project.'],
    ['privacy', 'Privacy and access', 'What it sends, and who can open it.']]],
  ['Look closer', [
    ['disk-and-network', 'Disk and network', 'Get space back, and see what uses your connection.'],
    ['stacks', 'Stacks', 'What it knows about databases, Docker, Node, Python, local AI and others.'],
    ['development', 'Development', 'Change the code yourself.']]],
];
// the front page: what people come for, then a small picture and the sections most looked for on each guide's card
// [its drawing, the wish, the part of a guide that answers it, the answer in short, a little more, and a picture of it]
const win = (file, w, h, alt, phone) => `<div class="fw"><span aria-hidden="true">Brynfort · example data</span><picture>${phone ? `<source media="(max-width: 640px)" srcset="../img/who/${phone[0]}-phone.webp" width="684" height="${phone[1]}">` : ''}<img src="../img/${file}" alt="${alt}" width="${w}" height="${h}" loading="lazy" decoding="async"></picture></div>`;
const list = (x) => `<ul>${x.map((s) => `<li>${s}</li>`).join('')}</ul>`;
const two = (cmd, say, a, as, b, bs, kind = 'y') => `<div class="qa-v" aria-hidden="true"><div class="vt"><code>${cmd}</code><i>${say}</i></div><div class="v2"><div class="y"><i>${a}</i>${list(as)}</div><div class="${kind}"><i>${b}</i>${list(bs)}</div></div></div>`;
const WANT = [
  ['<path d="M4.5 17a8.5 8.5 0 1 1 15 0M12 14l3.5-4.5"/>', 'Know why my computer is slow', 'memory-and-servers#why-it-got-slow', 'It names what grew.', 'The Overview lists each time memory got tight, what started or grew just before it, and what would avoid it next time.', win('who/mem-warn.webp', 2080, 1540, 'Brynfort’s Overview: how much memory is left, and three things to do now', ['mem-warn', 1413])],
  ['<ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v11c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-11M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>', 'Get disk space back', 'disk-and-network#which-caches-to-clear', 'Each cache comes with advice.', 'Safe to clear, costs a little, close something first, or better to keep. You see the list before anything is cleared.', win('docs/caches.webp', 1600, 1000, 'The Disk page: caches grouped by whether they are safe to clear')],
  ['<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7.500 9.500 2.800 2.500-2.800 2.500M12.800 14.800h3.700"/>', 'Connect my AI coding agents', 'coding-agents#connect-an-agent', 'One command connects them all.', '<code>npx brynfort hooks all</code> covers Claude Code, Codex and Gemini CLI. Each settings file is backed up first. In Codex, run <code>/hooks</code> once to trust them.', win('docs/guard-agents.webp', 1312, 458, 'Guard for coding agents: what it checks, and which agents are connected', ['guard', 924]).replace('class="fw"', 'class="fw low"')],
  ['<path d="M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1"/>', 'Check a bad link I clicked', 'security#after-a-bad-link', 'It checks, then lists the steps in order.', 'It looks for what a bad link usually leaves on a Mac. The first step is the one that matters most: change your passwords from another device.', win('who/find-link.webp', 2080, 1540, 'The “I clicked a bad link” window, with the steps in order', ['find-link', 924])],
  ['<path d="M4 19.500h16M5 15.500l4.500-4 3.500 2.500L19.500 6M15 6h4.500v4.500"/>', 'Find a server that leaks memory', 'memory-and-servers#a-leak-or-just-a-warm-up', 'It watches 30 minutes, then tells you.', 'Growing while it starts and then levelling off is normal. Climbing in a steady line for half an hour isn’t. It can still be wrong, for example about a Java app.', win('who/mem-leak.webp', 2080, 1540, 'The server list: shop-web has grown for 30 minutes, most likely a memory leak', ['mem-leak', 924])],
  ['<path d="M20 4 3.500 10.500l6.500 3 3 6.500zM20 4 10 13.500"/>', 'Know what Brynfort sends', 'privacy#what-it-sends', 'Nothing about you.', 'Once a day it asks GitHub whether there is a newer release. You can turn that off in Settings. An update is downloaded only when you click Update.', '<div class="qa-v" aria-hidden="true"><div class="v3"><div><b>Once a day</b><i>a check for a newer release</i></div><div><b>127.0.0.1</b><i>the only address it listens on</i></div></div></div>'],
  ['<path d="M14.500 6.500a4 4 0 0 1 5-1.500L17 7.500l1.500 1.500L21 6.500a4 4 0 0 1-5.500 5L8 19a2 2 0 0 1-3-3l7.500-7.500a4 4 0 0 1 2-2z"/>', 'Fix my Brynfort setup', 'installation#fix-a-problem', 'Let it check itself.', 'Run <code>npx brynfort doctor</code>. It checks everything Brynfort depends on, and prints the command that fixes each problem.', two('npx brynfort doctor', 'Says what is wrong, and how to fix it.', 'It looks at', ['Node.js and system tools', 'Settings and the port', 'Start at login, menu-bar icon'], 'And at your agents', ['Claude Code', 'Codex', 'Gemini CLI'])],
  ['<path d="M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.500 11v5M13.500 11v5"/>', 'Remove Brynfort', 'installation#remove', 'One command removes it.', 'Run <code>npx brynfort uninstall</code>. It removes the login items and the hooks from every agent. Your settings, and anything in quarantine, stay in <code>~/.brynfort</code>.', two('npx brynfort uninstall', 'Asks for your computer’s password first.', 'Goes', ['Start at login', 'Hooks in every agent'], 'Stays', ['Your settings', 'Anything in quarantine'], 'n')]];
const CARD = {
  installation: ['<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14"/>', [['Update', 'update'], ['Fix a problem', 'fix-a-problem'], ['Every command', 'every-command']]],
  'memory-and-servers': ['<path d="M4.5 17a8.5 8.5 0 1 1 15 0M12 14l3.5-4.5"/><circle cx="12" cy="14.5" r="1.2"/>', [['Low memory', 'before-memory-runs-out'], ['Leak or warm-up?', 'a-leak-or-just-a-warm-up'], ['Crashes', 'why-something-crashed']]],
  configuration: ['<path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.5" cy="7" r="2.3"/><circle cx="8.5" cy="17" r="2.3"/>', [['All settings', 'all-settings']]],
  'coding-agents': ['<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7.5 9.5 2.8 2.5-2.8 2.5M12.8 14.8h3.7"/>', [['Connect an agent', 'connect-an-agent'], ['Risky commands', 'risky-commands'], ['What the guard can’t do', 'what-the-guard-cant-do']]],
  security: ['<path d="M12 3.5 5 6v5.5c0 4.2 2.8 7.3 7 9 4.2-1.7 7-4.8 7-9V6zM9 12l2.2 2.2L15.2 10"/>', [['What starts by itself', 'what-starts-by-itself'], ['Scan files', 'scan-files'], ['After a bad link', 'after-a-bad-link']]],
  privacy: ['<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2"/>', [['What it sends', 'what-it-sends'], ['Can a website reach it?', 'can-a-website-reach-it'], ['Who can open it', 'who-can-open-it-and-what-it-asks-for']]],
  'disk-and-network': ['<ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v11c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-11M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>', [['Which caches to clear', 'which-caches-to-clear'], ['Map of your disk', 'map-of-your-disk'], ['Ports and network', 'ports-and-network']]],
  stacks: ['<path d="m12 4 8 4.2-8 4.2-8-4.2zM4 12l8 4.2 8-4.2M4 15.8 12 20l8-4.2"/>', [['Each stack', 'each-stack'], ['Java apps', 'java-apps'], ['Names it recognises', 'names-it-recognises']]],
  development: ['<path d="m8.5 7.5-4.5 4.5 4.5 4.5M15.5 7.5l4.5 4.5-4.5 4.5M13.5 5l-3 14"/>', [['Screenshots', 'screenshots']]],
};
// what search engines show under each page's name
const ABOUT = {
  'installation': 'Install Brynfort on macOS or Linux with one command, update it, fix a setup problem or remove it completely. Includes every command it has.',
  'memory-and-servers': 'See why your computer slows down, what each app and dev server uses, how Brynfort tells a memory leak from a slow start, and what you can stop safely.',
  'configuration': 'Every Brynfort setting, and what it changes: alerts, memory limits, dev servers, scans and where the files are kept.',
  'coding-agents': 'Connect Claude Code, Codex or Gemini CLI to Brynfort, see which commands it holds back or asks about, and what its guard can’t do.',
  'security': 'Check what starts by itself on your computer, scan apps, downloads and projects for warning signs, find exposed keys, and undo a quarantine.',
  'privacy': 'What Brynfort keeps on your computer, its one daily request to the internet, who can open the dashboard, and how to sign in.',
  'disk-and-network': 'See which caches are safe to clear and which to keep, what fills your disk, and how much data each app used on your Mac or Linux computer.',
  'stacks': 'See what Docker, Kubernetes, Node, Python, Java, databases and local AI models use on your computer, and the problems Brynfort recognises in each.',
  'development': 'Run Brynfort from its source code, run its tests, and find your way around the project before you change something.',
};
// the name in search results, where the page's own name says too little
const SEARCH = { stacks: 'Docker, Node, Python and database memory' };
const PAGES = GROUPS.flatMap(([, p]) => p), NAMES = new Set(PAGES.map(([n]) => n));

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
const plain = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '');

function link(to) {
  if (/^https?:\/\//.test(to) || to.startsWith('#')) return to;
  const [file, hash] = to.split('#'), at = hash ? '#' + hash : '';
  if (file === 'README.md') return './' + at;
  const guide = file.replace(/\.md$/, '');
  if (NAMES.has(guide)) return guide + at;
  if (file.startsWith('../')) return REPO + file.slice(3) + at;
  throw new Error(`a link to ${to} has no page`);
}
function inline(s) {
  const keep = [], hold = (h) => `\u0000${keep.push(h) - 1}\u0000`;
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = esc(s).replace(/(\p{L})'(?=\p{L})/gu, '$1’').replace(/(\p{L}s)'(?=\s)/gu, '$1’');
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, to) => hold(`<a href="${link(to)}">`) + t + '</a>');
  s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<em>$1</em>');
  while (s.includes('\u0000')) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
  return s;
}
function size(file) { // width and height of a lossy, lossless or extended WebP
  const b = fs.readFileSync(file), kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)]; }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

function toHtml(md) {
  const lines = md.split('\n'), out = [], heads = []; let i = 0;
  const list = (indent) => { // items at this depth; deeper ones become a list inside
    const at = new RegExp(`^ {${indent}}(-|\\d+\\.) (.*)`), tag = at.exec(lines[i])[1] === '-' ? 'ul' : 'ol'; let h = `<${tag}>`, m;
    while (i < lines.length && (m = at.exec(lines[i]))) {
      let text = m[2]; i++; let inner = '';
      while (i < lines.length && /^ +\S/.test(lines[i])) {
        const d = lines[i].search(/\S/);
        if (d > indent && /^ *(-|\d+\.) /.test(lines[i])) inner += list(d); else if (d > indent) text += ' ' + lines[i++].trim(); else break;
      }
      h += `\n<li>${inline(text)}${inner}</li>`;
    }
    return h + `\n</${tag}>`;
  };
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (!l.trim()) i++;
    else if ((m = /^```(\w*)/.exec(l))) {
      const code = []; i++; while (!lines[i].startsWith('```')) code.push(lines[i++]); i++;
      // a block with comments lists alternatives: each command gets its own row, its explanation above it and its own Copy button
      const row = (c) => { const [, cmd, note] = /^(.*?)(?:\s+#\s*(.*))?$/.exec(c); return `<li>${note ? `<span>${inline(note[0].toUpperCase() + note.slice(1))}</span>` : ''}<pre data-copy>${esc(cmd)}</pre></li>`; };
      if (m[1] === 'sh' && code.some((c) => /\s#/.test(c))) out.push(`<ul class="d-cmds">\n${code.filter((c) => c.trim()).map(row).join('\n')}\n</ul>`);
      else out.push(`<pre${m[1] === 'sh' ? ' data-copy' : ''}>${code.map(esc).join('\n')}</pre>`);
    } else if ((m = /^(#{2,3}) (.*)/.exec(l))) {
      const id = slug(m[2]); if (m[1].length === 2) heads.push([id, inline(m[2])]);
      out.push(`<h${m[1].length} id="${id}">${inline(m[2])}</h${m[1].length}>`); i++;
    } else if (l.startsWith('|')) {
      const rows = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]));
      const [head, , ...body] = rows;
      out.push(`<div class="tw${head.length > 2 ? ' many' : ''}"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>\n${body.map((r) => `<tr>${r.map((c, n) => `<td${head.length > 2 && n && c ? ` data-l="${esc(plain(head[n]))}"` : ''}>${inline(c)}</td>`).join('')}</tr>`).join('\n')}\n</tbody></table></div>`);
    } else if ((m = /^!\[([^\]]*)\]\(([^)?]+)[^)]*\)$/.exec(l.trim()))) {
      const n = path.basename(m[2]).replace(/\.\w+$/, ''), [w, h] = size(path.join(ROOT, 'site', 'img', 'docs', n + '.webp'));
      out.push(`<figure class="d-pic"><a href="../img/docs/${n}.webp"><img src="../img/docs/${n}.webp" alt="${esc(m[1])}" width="${w}" height="${h}" loading="lazy"></a></figure>`); i++;
    } else if (/^(-|\d+\.) /.test(l)) out.push(list(0));
    else {
      const p = []; while (i < lines.length && lines[i].trim() && !/^(#{2,3} |```|\||!\[|(-|\d+\.) )/.test(lines[i])) p.push(lines[i++].trim());
      if (!p.length) throw new Error(`this line isn't understood: ${l}`);
      out.push(`<p>${inline(p.join(' '))}</p>`);
    }
  }
  return { html: out.join('\n'), heads };
}

function build(from = path.join(ROOT, 'docs')) {
  // the frame (icons, header, footer) is the fixes page's, so a change there reaches the docs too
  const frame = fs.readFileSync(path.join(ROOT, 'site', 'fix', 'index.html'), 'utf8').replaceAll('href="./"', 'href="../fix/"');
  const header = /<header class="site"[\s\S]*?<\/header>/.exec(frame)[0].replaceAll('href="../docs/"', 'href="./" aria-current="page"');
  const footer = /<footer class="sf">[\s\S]*?<\/footer>/.exec(frame)[0].replaceAll('href="../docs/"', 'href="./"');
  const page = (name, title, about, body) => {
    const trail = [['Brynfort', ''], ['Docs', 'docs/'], ...(name ? [[title, 'docs/' + name]] : [])];
    const data = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: trail.map(([n, p], i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: 'https://brynfort.com/' + p })) };
    const url = `https://brynfort.com/docs/${name}`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(SEARCH[name] || title)} · Brynfort docs</title>
<meta name="description" content="${esc(about)}">
<link rel="canonical" href="${url}">
<meta name="color-scheme" content="light">
<link rel="icon" href="../img/mark.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="../img/apple-touch-icon.png">
<link rel="manifest" href="../site.webmanifest">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Brynfort">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(about)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="https://brynfort.com/img/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Brynfort: designed to diagnose, built to protect.">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FFFFFF">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<style data-from="${name ? 'site article docs header footer' : 'site article size qa front docs header footer'}"></style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${name ? header.replaceAll('aria-current="page"', 'aria-current="true"') : header}
<main id="main">
${body}
</main>
${footer}
<script src="../js/article.js"></script>
<script src="../js/menu.js" defer></script>${name ? '' : '\n<script src="../js/faq.js" defer></script>\n<script src="../js/docs.js" defer></script>'}
</body>
</html>
`;
  };
  fs.mkdirSync(OUT, { recursive: true });
  const write = (name, html) => fs.writeFileSync(path.join(OUT, name + '.html'), html);

  const find = []; // what the search on the front page looks through: every guide and its sections
  PAGES.forEach(([name, short, about], at) => {
    const md = fs.readFileSync(path.join(from, name + '.md'), 'utf8');
    const [, title, rest] = /^[\s\S]*?^# (.+)\n([\s\S]*)$/m.exec(md), [, lede, text] = /^\s*(?!#|\||-|`|!)(.+)\n([\s\S]*)$/.exec(rest) || [0, about, rest];
    const { html, heads } = toHtml(text);
    find.push([name, short, plain(about), heads.map(([id, t]) => [id, t.replace(/<[^>]+>/g, '')])]);
    const here = `<ol class="g-toc">${heads.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')}</ol>`;
    const guides = GROUPS.map(([g, p]) => `<b>${g}</b><ul>${p.map(([n, s]) => `<li>${n === name ? `<a href="${n}" aria-current="page">${s}</a>${here}` : `<a href="${n}">${s}</a>`}</li>`).join('')}</ul>`).join('');
    const near = [PAGES[at - 1], PAGES[at + 1]];
    write(name, page(name, plain(title), ABOUT[name], `<div class="g-head"><div class="g-wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="../">Brynfort</a> › <a href="./">Docs</a></nav>
  <h1>${inline(title)}</h1>
  <p class="lede">${inline(lede)}</p>
</div></div>
<div class="g-wrap g-body d-body">
<details class="d-menu"><summary>All guides</summary>${guides.replace(here, '')}</details>
<nav class="d-nav" aria-label="Guides">${guides}</nav>
<article>
${html}
<nav class="d-next" aria-label="More guides">${near[0] ? `<a href="${near[0][0]}"><span>Before this</span><b>${near[0][1]}</b></a>` : '<i></i>'}${near[1] ? `<a href="${near[1][0]}"><span>Next</span><b>${near[1][1]}</b></a>` : ''}</nav>
</article>
</div>`));
  });
  write('index', page('', 'How to use Brynfort', 'Brynfort’s documentation: install it, understand your memory, protect your AI coding agents, and change its settings.', `<div class="fr-top d-top"><div class="fr">
  <h1>How to use <span>Brynfort.</span></h1>
  <p>Start it with one command. Then find out what each page tells you, and what you can change.</p>
  <div class="d-start"><div class="run"><code>npx brynfort</code><button type="button" data-copy-text="npx brynfort">Copy</button></div>
  <div class="d-find" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input type="search" aria-label="Search the docs" placeholder="Search the docs" autocomplete="off" spellcheck="false"><ul class="d-hits" hidden></ul><p class="d-sr" role="status"></p></div></div>
  <p class="need">macOS or Linux, with Node.js 20 or newer. <a href="installation">Other ways to install&nbsp;›</a></p>
</div></div>
<script type="application/json" id="d-index">${JSON.stringify({ guides: find, want: WANT.map(([, t, to]) => [to, t]) }).replace(/</g, '\\u003c')}</script>
<section class="d-sec tint qa" id="want" aria-labelledby="want-h"><div class="fr">
<h2 class="fr-h" id="want-h">What do you <span>want to do?</span></h2>
<div class="qa-c"><div>
${WANT.map(([icon, t, to, say, more, pic], i) => `<details name="want"${i ? '' : ' open'}><summary><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${t}</summary><div class="qa-a"><p><b>${say}</b> ${more}</p><a class="fr-go" href="${to}">Read the guide&nbsp;›</a>${pic}</div></details>`).join('\n')}
</div>
<div class="qa-m"><b>Something broken?</b><p>Fix it by hand, or ask us.</p><a class="on" href="../fix/">Step-by-step fixes</a><a href="https://github.com/v-coder4u/brynfort/issues">Ask on GitHub</a></div></div>
</div></section>
<section class="d-sec" id="guides" aria-labelledby="guides-h"><div class="fr">
<h2 class="fr-h" id="guides-h">All the <span>guides.</span></h2>
<div class="d-g">
${GROUPS.map(([g, p]) => `<div><h3>${g}</h3><ul>${p.map(([n, s, a]) => `<li><svg viewBox="0 0 24 24" aria-hidden="true">${CARD[n][0]}</svg><h4><a href="${n}">${s}</a></h4><p>${a}</p><ul>${CARD[n][1].map(([t, id]) => `<li><a href="${n}#${id}">${t}</a></li>`).join('')}</ul></li>`).join('')}</ul></div>`).join('\n')}
</div>
</div></section>`));
}

module.exports = { toHtml, PAGES };
if (require.main === module) { build(process.argv[2] && path.resolve(process.argv[2])); console.log(`made ${PAGES.length + 1} pages in site/docs`); }
