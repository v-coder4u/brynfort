// Why did a dev server end? For Node only its own log can say that the heap was full: the limit is for one process's
// JavaScript heap, so the memory of the whole server says nothing about it. Pure.
'use strict';
const HEAP_FULL = /JavaScript heap out of memory|ERR_WORKER_OUT_OF_MEMORY/;
// s: { kind, capMb, rss, managed }, text: the end of its log. → { likely, reason }
function why(s, { tight, freePct, text = '', size }) {
  if (s.kind === 'node' && s.managed && HEAP_FULL.test(text)) return { likely: true, reason: `its log says the JavaScript heap was full. Its heap limit is ${s.capMb} MB` };
  if (tight) return { likely: true, reason: `memory was tight (${freePct}% free)` };
  if (s.kind !== 'node' && s.rss > s.capMb * 2 ** 20) return { likely: true, reason: `it was over its ${s.capMb} MB limit (${size(s.rss)})` };
  return { likely: false, reason: 'see its log' };
}
module.exports = { why };
