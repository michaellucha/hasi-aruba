# Prerendering Strategy

## Current approach: pure-Node.js HTML injection (Phase 1A)

`scripts/prerender.mjs` implements prerendering without a browser or runtime dependencies.

### How it works

1. Reads the built `dist/public/index.html` (the SPA shell with default head tags).
2. For each public route, injects the known static head tags:
   - `<title>`
   - `<meta name="description">`
   - `<meta name="robots">`
   - `<link rel="canonical">`
   - Open Graph (`og:title`, `og:description`, `og:url`)
   - Twitter (`twitter:title`, `twitter:description`)
3. Writes the modified HTML to `dist/public/<route>/index.html`.

The page body is the SPA shell (shows loading state until JavaScript hydrates). This is
correct for Phase 1A: Googlebot reads the server-sent HEAD on the first request and
re-visits with JavaScript to index body content. The HEAD tags are the primary SEO
deliverable of Phase 1A.

### Usage

After `pnpm build`:

```sh
node scripts/prerender.mjs
```

Or use the combined script (builds + prerenders):

```sh
pnpm build:prerender
```

### Verified output (9 routes, all ✅)

```
✅  /                         title=true desc=true canonical=true robots=true
✅  /how-it-works             title=true desc=true canonical=true robots=true
✅  /services                 title=true desc=true canonical=true robots=true
✅  /providers                title=true desc=true canonical=true robots=true
✅  /about                    title=true desc=true canonical=true robots=true
✅  /contact                  title=true desc=true canonical=true robots=true
✅  /apply                    title=true desc=true canonical=true robots=true
✅  /terms                    title=true desc=true canonical=true robots=true
✅  /privacy                  title=true desc=true canonical=true robots=true
```

---

## Why not vite-plugin-prerender?

`vite-plugin-prerender@1.0.8` uses `@prerenderer/renderer-puppeteer`, which calls
CommonJS `require()` in its bundled MJS. Since Vite 7 loads config files as native ES
modules, this causes:

```
ReferenceError: require is not defined in ES module scope
```

The package is incompatible with this project's Vite 7 ESM config. It is not installed.

---

## Why not a Playwright/Chrome-based approach?

Playwright downloads `chrome-headless-shell`, which needs `libglib-2.0.so.0`. This system
library is not available in the Replit NixOS build environment, and `apt-get install-deps`
does not work on NixOS.

---

## Phase 1B upgrade path

When the static SEO landing pages exist (`/maintenance-aruba`, `/handyman-aruba`, etc.),
the HTML injection approach still works perfectly — the body content for those pages should
be pure static HTML without API calls, so the prerendered body will also be fully indexed.

To add those routes, update the `ROUTES` array in `scripts/prerender.mjs` with each new
page's title, description, canonical URL, and robots directive.

If body content indexing becomes critical (e.g. pages with real text that must be indexed
for search snippets), consider adding a minimal Express SSR server with
`ReactDOMServer.renderToString()` as a separate build stage.

---

## TODO

- Confirm canonical domain: `hasiaruba.com` vs `www.hasiaruba.com`.
  Update `SITE` in `scripts/prerender.mjs`, `SITE_ORIGIN` in `src/components/PageHead.tsx`,
  and the canonical/OG URLs in `index.html`.
- Add an OG image (`public/icons/og-image.png`) and un-comment the `DEFAULT_OG_IMAGE`
  constant in `src/components/PageHead.tsx`.
