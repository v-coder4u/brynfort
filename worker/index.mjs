// Serves /video/*.mp4 and the home page for brynfort.com. Everything else in site/ is served without running this.
// Videos: Cloudflare's static files ignore Range requests, but Safari won't play a video without them and no browser can
// skip ahead. Home page: visits.mjs counts links like /?utm_source=producthunt.
import { sourceOf, countVisit } from './visits.mjs';
export { VisitCounter } from './visits.mjs';

// Cloudflare doesn't tell a script how long a static file is, and a partial answer has to say. test/website-video.test.js
// checks these against the real files.
export const SIZES = {
  '/video/brynfort-film-1080.mp4': 18157147,
  '/video/brynfort-film-720.mp4': 23712624,
};

// "bytes=a-b", "bytes=a-" or "bytes=-n" → [start, end]; null: ignore the header; false: outside the file
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start, end;
  if (!m[1]) {
    if (Number(m[2]) === 0) return false;
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (m[2] && Number(m[2]) < start) return null;
  }
  return start >= size ? false : [start, end];
}

// Copies bytes start..end of a stream without holding the file in memory (Workers get 128 MB, shared by all viewers).
export async function copyRange(source, sink, start, end) {
  const reader = source.getReader();
  const writer = sink.getWriter();
  let at = 0;
  try {
    while (at <= end) {
      const { done, value } = await reader.read();
      if (done) break;
      const from = Math.max(0, start - at);
      const to = Math.min(value.byteLength, end + 1 - at);
      if (from < to) await writer.write(value.subarray(from, to));
      at += value.byteLength;
    }
    await writer.close();
  } catch (e) {
    await writer.abort(e).catch(() => {}); // the viewer skipped ahead or closed the page
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    if (new URL(request.url).pathname === '/') {
      const source = sourceOf(request);
      if (source) ctx.waitUntil(countVisit(env, source)); // after the page is sent, so it can't slow or break it
      return env.ASSETS.fetch(request);
    }
    // ask for the whole file: this request's own Range and If-None-Match headers are left out on purpose
    const file = await env.ASSETS.fetch(new Request(request.url));
    const size = SIZES[new URL(request.url).pathname];
    if (file.status !== 200 || !size) return file;

    const headers = new Headers({
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
    });
    const etag = file.headers.get('ETag');
    if (etag) headers.set('ETag', etag);

    // If-Range: only send a part when the browser's earlier parts came from this same file
    const ifRange = request.headers.get('If-Range');
    const range = ifRange && ifRange !== etag ? null : parseRange(request.headers.get('Range'), size);
    const drop = () => ctx.waitUntil(file.body.cancel().catch(() => {}));
    if (range === false) {
      drop();
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    const [start, end] = range || [0, size - 1];
    const length = end - start + 1;
    const status = range ? 206 : 200;
    headers.set('Content-Length', String(length));
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    if (request.method === 'HEAD') { drop(); return new Response(null, { status, headers }); }
    if (length === size) return new Response(file.body, { status, headers });

    const { readable, writable } = new FixedLengthStream(length);
    ctx.waitUntil(copyRange(file.body, writable, start, end));
    return new Response(readable, { status, headers });
  },
};
