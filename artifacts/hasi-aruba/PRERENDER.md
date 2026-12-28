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
4. Writes English HTML to `dist/public/<route>/index.html` and Spanish HTML to
   `dist/es/<route>/index.html`. Both link to each other via `hreflang`.
5. Generates `dist/routes.json` from the public list and the paths in `src/App.tsx`,
   plus `dist/app.html` (the app shell, noindex) and `dist/404.html`.

### Web server

`scripts/serve.mjs` serves the build in production (see the `run` block in
`.replit-artifact/artifact.toml`). It uses Node built-ins only, so it needs no install.

| Request | Answer |
|---|---|
| `/about` | `dist/public/about/index.html`, 200 |
| `/about?lang=es` | `dist/es/about/index.html`, 200 |
| `/about/`, `/about/index.html`, `/About` | 301 to `/about`, query kept |
| A client route in `App.tsx` (`/account`, `/status/<token>`, dashboards) | `dist/app.html`, 200 |
| A file in `dist/public` | the file |
| Anything else | `dist/404.html`, 404 |

Files under `/assets/` carry a content hash and are cached for a year. HTML, `sw.js`,
the manifest, `robots.txt` and the sitemap are revalidated on every use. Other images
and fonts are cached for one hour. Text files are sent with Brotli or gzip.

Replit sends `/api` to the API artifact, so it never reaches this server. A new
client route needs no change here: the build reads the paths from `App.tsx`.

The interactive React application still uses `createRoot` and replaces the semantic
summary when JavaScript starts. Crawlers that do not execute JavaScript can read the
initial body instead of receiving an empty root element.

### Usage

Run from the web package with the normal Vite build variables. The build already
includes prerendering. Run the file and HTTP checks, then preview the result with
the web server. A static fallback to `/index.html` loses the per-route metadata.

```sh
pnpm run test:seo
pnpm run serve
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
2. Update `scripts/crawler-content.mjs` and the corresponding Spanish title and description in `src/lib/seo-es.json`.
3. Keep the React page's `PageHead`, `public/sitemap.xml`, and router path aligned.
4. Run `pnpm run test:seo`; the validator checks these surfaces and the emitted HTML.

---

## Optional future upgrade

If the public application eventually needs exact React-rendered markup in the first
response rather than concise semantic summaries, consider a dedicated SSR build.
