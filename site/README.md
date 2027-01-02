# brynfort.com

The website: static HTML, CSS and JavaScript, with no build step and nothing loaded from other sites.

## Preview

    npx wrangler dev

Run it in the main folder, then open the address it prints. Links between pages leave out `.html`, as Cloudflare serves them, so opening the files directly shows single pages but not the links between them.

## Deploy

Upload this folder as it is. `_headers` sets the security policy and caching on Cloudflare Pages and Netlify; on another host, copy those headers into its settings. `404.html` is the not-found page (most static hosts pick it up by name). `.nojekyll` keeps GitHub Pages from skipping files.

## Before publishing

- Every claim on the page must match the released Brynfort on npm. Features described here: script reading, the hook check when Brynfort is off, and data used per app ship in 0.10.0.
- After a release is out: add it at the top of `releases.json`, run `node tools/site-release.js --npm` (compares the list with npm and GitHub), then `node tools/site-release.js` (writes the version into the pages).
- Update `<lastmod>` in `sitemap.xml` for the pages you changed.
- `img/og.png` is the link preview (1200×630).
