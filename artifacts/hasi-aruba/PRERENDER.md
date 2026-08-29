# Prerendering Strategy

## Current approach: pure-Node.js metadata and semantic body injection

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
3. Injects a concise semantic body with a page heading, visible summary, descriptive internal links, and relevant next steps.
4. Writes the modified HTML to `dist/public/<route>/index.html`.

The interactive React application still uses `createRoot` and replaces the semantic
summary when JavaScript starts. Crawlers that do not execute JavaScript can read the
initial body instead of receiving an empty root element.

### Usage

After `pnpm build`:

```sh
node scripts/prerender.mjs
```

Or use the combined script (builds + prerenders):

```sh
pnpm build:prerender
```

### Verified output

```
Prerender complete: 19/19 routes OK, 0 failed
SEO validation passed for 19 prerendered routes.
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

## Updating public routes

When adding or changing an indexable route:

1. Update the `ROUTES` array in `scripts/prerender.mjs`.
2. Add or update its body summary in `scripts/crawler-content.mjs`.
3. Keep the React page's `PageHead`, `public/sitemap.xml`, and router path aligned.
4. Run `pnpm run test:seo`; the validator checks these surfaces and the emitted HTML.

---

## Optional future upgrade

If the public application eventually needs exact React-rendered markup in the first
response rather than concise semantic summaries, consider a dedicated SSR build.
