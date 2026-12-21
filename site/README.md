# brynfort.com

The website: static HTML, CSS and JavaScript, with no build step and nothing loaded from other sites.

## Preview

    python3 -m http.server 8088
    open http://localhost:8088/

## Deploy

Upload this folder as it is. `_headers` sets the security policy and caching on Cloudflare Pages and Netlify; on another host, copy those headers into its settings. `404.html` is the not-found page (most static hosts pick it up by name). `.nojekyll` keeps GitHub Pages from skipping files.

## Before publishing

- Every claim on the page must match the released Brynfort on npm. Features described here: script reading, the hook check when Brynfort is off, and data used per app ship in 0.10.0.
- Update `softwareVersion` in `index.html` and `<lastmod>` in `sitemap.xml`.
- `img/og.png` is the link preview (1200×630).
