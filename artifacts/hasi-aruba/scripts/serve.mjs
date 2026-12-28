/**
 * serve.mjs — production web server for the built site. Node built-ins only.
 *
 * A static "/* -> /index.html" fallback answers every URL with the home page's
 * HTML, so crawlers never see the per-route title, canonical or hreflang that
 * prerender.mjs wrote. This server answers each URL with its own file:
 *
 *   /about                    dist/public/about/index.html   (200)
 *   /about?lang=es            dist/es/about/index.html       (200)
 *   /about/, /about/index.html, /About      301 to /about, query kept
 *   /account, /status/<token> dist/app.html, the app shell   (200, noindex)
 *   /assets/*, /icons/* ...   the file itself
 *   anything else             dist/404.html                  (404)
 *
 * Every response is a file found at startup. No path is ever built from the
 * request, so there is no directory listing and nothing to traverse.
 * /api is routed to the API artifact by Replit and never reaches this server.
 */

import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const DIST = path.resolve(import.meta.dirname, '../dist');
const PUBLIC = path.join(DIST, 'public');

const TEXT = '; charset=utf-8';
const TYPES = {
  '.html': 'text/html' + TEXT,
  '.js': 'text/javascript' + TEXT,
  '.mjs': 'text/javascript' + TEXT,
  '.css': 'text/css' + TEXT,
  '.json': 'application/json' + TEXT,
  '.map': 'application/json' + TEXT,
  '.webmanifest': 'application/manifest+json' + TEXT,
  '.xml': 'application/xml' + TEXT,
  '.txt': 'text/plain' + TEXT,
  '.md': 'text/markdown' + TEXT,
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

// Vite puts a content hash in every /assets/ file name, so those never change.
// HTML, the service worker, the manifest, robots and the sitemap are checked
// with the server on every use (a 304 when unchanged). Other images and fonts
// keep their name between releases, so they are cached for one hour only.
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache';
const ONE_HOUR = 'public, max-age=3600';

function entry(file, url) {
  const stat = statSync(file); // throws at startup when a built file is missing
  const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const media = /^(image|font)\//.test(type);
  return {
    file,
    type,
    size: stat.size,
    compress: !media || type === 'image/svg+xml',
    cache: url.startsWith('/assets/') ? IMMUTABLE : media ? ONE_HOUR : REVALIDATE,
    etag: `W/"${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}"`,
    modified: stat.mtime.toUTCString(),
    encoded: {},
  };
}

function listFiles(dir, url = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap(item => {
    const next = url + '/' + item.name;
    if (item.isDirectory()) return listFiles(path.join(dir, item.name), next);
    // Prerendered pages are answered by route below, never by file name.
    return item.isFile() && item.name !== 'index.html' ? [[next, entry(path.join(dir, item.name), next)]] : [];
  });
}

function send(req, res, item, status = 200, extra = {}) {
  const headers = {
    'Content-Type': item.type,
    'Cache-Control': status === 200 ? item.cache : REVALIDATE,
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
  if (status === 200) {
    headers.ETag = item.etag;
    headers['Last-Modified'] = item.modified;
  }
  if (item.compress) headers.Vary = 'Accept-Encoding';
  if (status === 200 && String(req.headers['if-none-match'] ?? '').includes(item.etag)) {
    res.writeHead(304, headers).end();
    return;
  }
  const accepts = String(req.headers['accept-encoding'] ?? '');
  const encoding = !item.compress ? '' : /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
  if (encoding) {
    // Compressed once per file and kept: the files cannot change while this runs.
    const body = item.encoded[encoding] ??= encoding === 'br'
      ? brotliCompressSync(readFileSync(item.file), {
          params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: item.size },
        })
      : gzipSync(readFileSync(item.file));
    headers['Content-Encoding'] = encoding;
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers).end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  headers['Content-Length'] = item.size;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(item.file).on('error', () => res.destroy()).pipe(res);
}

function plain(res, status, text, extra = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain' + TEXT,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  }).end(text + '\n');
}

export function createWebServer() {
  const { pages, clientRoutes } = JSON.parse(readFileSync(path.join(DIST, 'routes.json'), 'utf8'));
  const files = new Map(listFiles(PUBLIC));
  const appShell = entry(path.join(DIST, 'app.html'), '/');
  const notFound = entry(path.join(DIST, '404.html'), '/');
  const html = new Map(pages.map(page => [page, {
    en: entry(path.join(PUBLIC, page, 'index.html'), page),
    es: entry(path.join(DIST, 'es', page, 'index.html'), page),
  }]));
  // The app's router ignores letter case and one trailing slash; so does this.
  const pageByLower = new Map(pages.map(page => [page.toLowerCase(), page]));
  const clientPatterns = clientRoutes.map(route => new RegExp('^' + route.split('/')
    .map(part => part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('/') + '/?$', 'i'));

  function handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const mark = req.url.indexOf('?');
    const search = mark < 0 ? '' : req.url.slice(mark);
    let pathname;
    try {
      pathname = decodeURIComponent(mark < 0 ? req.url : req.url.slice(0, mark));
    } catch {
      plain(res, 400, 'Bad request');
      return;
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      plain(res, 404, 'Not found'); // the API artifact owns /api; never answer it with HTML
      return;
    }
    // Dot segments, backslashes and control characters name nothing on this site.
    if (!pathname.startsWith('/') || /[\\\x00-\x1f]|\/\.\.?(\/|$)/.test(pathname)) {
      send(req, res, notFound, 404);
      return;
    }
    const file = files.get(pathname);
    if (file) {
      send(req, res, file);
      return;
    }
    const bare = pathname.replace(/\/index\.html$/i, '/').replace(/\/+$/, '') || '/';
    const page = pageByLower.get(bare.toLowerCase());
    if (page && pathname !== page) {
      // One address per page, the one its canonical tag names. Cached for an hour
      // only, so a wrong redirect could never stick in browsers.
      res.writeHead(301, { Location: page + search, 'Cache-Control': ONE_HOUR }).end();
      return;
    }
    if (page) {
      const lang = new URLSearchParams(search).get('lang') === 'es' ? 'es' : 'en';
      send(req, res, html.get(page)[lang], 200, { 'Content-Language': lang });
      return;
    }
    if (clientPatterns.some(pattern => pattern.test(pathname))) {
      send(req, res, appShell);
      return;
    }
    send(req, res, notFound, 404);
  }

  return createServer((req, res) => {
    try {
      handle(req, res);
    } catch (error) {
      // One bad request must not take the server down.
      console.error('Web request failed', req.method, error);
      if (res.headersSent) res.destroy();
      else plain(res, 500, 'Server error');
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 19856);
  const server = createWebServer().listen(port, '0.0.0.0', () => {
    console.log(`Hasi web server listening on port ${port}`);
  });
  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
  });
}
