// HTTP checks for scripts/serve.mjs against the built site. Run after a build:
//   node --test scripts/check-routes.mjs      (pnpm run test:seo does both)
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { ROUTES } from './prerender.mjs';
import { createWebServer } from './serve.mjs';
import spanish from '../src/lib/seo-es.json' with { type: 'json' };

const DIST = path.join(import.meta.dirname, '../dist');
const server = createWebServer().listen(0, '127.0.0.1');
await once(server, 'listening');
after(() => server.close());

// Sent exactly as written: fetch() would tidy "../" away before it left.
function get(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: url, method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject).end();
  });
}

for (const route of ROUTES) {
  for (const lang of ['en', 'es']) {
    test(lang + ' ' + route.path, async () => {
      const es = lang === 'es';
      const suffix = es ? '?lang=es' : '';
      const { title, description } = es ? spanish[new URL(route.canonical).pathname] : route;
      const html = await readFile(path.join(DIST, es ? 'es' : 'public', route.path, 'index.html'), 'utf8');
      for (const tag of [
        '<html lang="' + lang + '">',
        '<title>' + title + '</title>',
        'name="description" content="' + description + '"',
        'name="robots" content="' + route.robots + '"',
        'rel="canonical" href="' + route.canonical + suffix + '"',
        'hreflang="en" href="' + route.canonical + '"',
        'hreflang="es" href="' + route.canonical + '?lang=es"',
        'property="og:title" content="' + title + '"',
        'property="og:description" content="' + description + '"',
        'property="og:url" content="' + route.canonical + suffix + '"',
        'property="og:locale" content="' + lang + '_AW"',
      ]) assert.ok(html.includes(tag), tag);
      assert.equal(html.match(/rel="canonical"/g)?.length, 1);
      assert.equal(html.match(/<title>/g)?.length, 1);

      // The address in the canonical tag answers with the page itself.
      const page = await get(route.path + suffix);
      assert.equal(page.status, 200);
      assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
      assert.equal(page.headers['content-language'], lang);
      assert.equal(page.headers['cache-control'], 'no-cache');
      assert.equal(page.body.toString(), html);

      // Every other spelling of it moves there for good, language kept.
      const base = route.path === '/' ? '' : route.path;
      const others = [base + '/index.html', base.toUpperCase() + '/INDEX.HTML'];
      if (base) others.push(base + '/', base + '//', base.toUpperCase());
      for (const other of others) {
        const moved = await get(other + suffix);
        assert.equal(moved.status, 301, other);
        assert.equal(moved.headers.location, route.path + suffix, other);
      }
    });
  }
}

test('other query parameters do not change the page, and are kept on a redirect', async () => {
  const english = await readFile(path.join(DIST, 'public/about/index.html'), 'utf8');
  const spanishPage = await readFile(path.join(DIST, 'es/about/index.html'), 'utf8');
  assert.equal((await get('/about?utm_source=x')).body.toString(), english);
  assert.equal((await get('/about?lang=en')).body.toString(), english);
  assert.equal((await get('/about?lang=fr')).body.toString(), english);
  assert.equal((await get('/about?utm_source=x&lang=es')).body.toString(), spanishPage);
  assert.equal((await get('/about/?utm_source=x&lang=es')).headers.location, '/about?utm_source=x&lang=es');
});

test('client routes keep the app with 200, unknown URLs get a real 404', async () => {
  const shell = await readFile(path.join(DIST, 'app.html'), 'utf8');
  for (const url of [
    '/request', '/request?service=plumbing', '/request/', '/providers/123', '/status/example-token',
    '/my-requests', '/find-request', '/proof/invoice/abc', '/quick/abc?lang=es',
    '/account', '/account/login', '/account/properties/7', '/account/wa/token',
    '/provider', '/provider/login', '/provider/dashboard', '/provider/jobs/12', '/provider/google-callback?code=x',
    '/admin', '/admin/login', '/admin/direct/invoices/3', '/org', '/org/login', '/org/requests/new', '/Account',
  ]) {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers['cache-control'], 'no-cache', url);
    assert.equal(res.body.toString(), shell, url);
  }
  assert.match(shell, /<div id="root"><\/div>/);
  assert.match(shell, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(shell, /rel="canonical"/);

  for (const url of [
    '/missing', '/about/extra', '/about/extra/', '/services/unknown?lang=es', '/account/nope/nope',
    '/admin/unknown', '/status', '/status/a/b', '/assets/', '/assets', '/icons/', '/.well-known/',
    '/assets/missing-abc123.js', '/index.htm', '//about', '/wp-login.php', '/.env', '/.git/config',
  ]) {
    const res = await get(url);
    assert.equal(res.status, 404, url);
    assert.equal(res.headers['content-type'], 'text/html; charset=utf-8', url);
    const html = res.body.toString();
    assert.match(html, /<h1>Page not found<\/h1>/, url);
    assert.match(html, /name="robots" content="noindex, nofollow"/, url);
    assert.doesNotMatch(html, /rel="canonical"/, url);
  }
});

test('no path traversal and no directory listing', async () => {
  for (const url of [
    '/../routes.json', '/../app.html', '/../../package.json', '/assets/../../routes.json',
    '/assets/../../../package.json', '/%2e%2e/routes.json', '/%2E%2E/%2E%2E/package.json',
    '/assets/%2e%2e/%2e%2e/routes.json', '/..%2froutes.json', '/..%2F..%2Fpackage.json',
    '/assets/..%2f..%2froutes.json', '/..%5croutes.json', '/..\\routes.json', '/assets\\..\\..\\routes.json',
    '/%252e%252e/routes.json', '/....//routes.json', '/./../routes.json', '/status/..', '/status/%2e%2e',
    '/account/..%2f..%2froutes.json', '/assets/index.js%00.html', '/%00', '/about/../../routes.json',
    '/C:/Windows/win.ini', '/etc/passwd', '/assets/../../../../../../etc/passwd', '/routes.json', '/app.html',
    '/404.html', '/es/about/index.html', '/es/about',
  ]) {
    const res = await get(url);
    assert.equal(res.status, 404, url);
    const body = res.body.toString();
    assert.match(body, /<h1>Page not found<\/h1>/, url);
    assert.doesNotMatch(body, /clientRoutes|workspace|\[fonts\]/, url);
  }
  for (const url of ['/%', '/%zz', '/about%']) assert.equal((await get(url)).status, 400, url);
});

test('API paths never get HTML, and only GET and HEAD are answered', async () => {
  for (const url of ['/api', '/api/healthz', '/api/requests?lang=es', '/api/../about']) {
    const res = await get(url);
    assert.equal(res.status, 404, url);
    assert.doesNotMatch(res.headers['content-type'], /html/, url);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const res = await get('/about', { method });
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.allow, 'GET, HEAD');
  }
  const head = await get('/about', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.ok(Number(head.headers['content-length']) > 0);
});

test('every script, style and icon a page asks for is served', async () => {
  for (const name of ['public/index.html', 'public/services/plumbing/index.html', 'es/about/index.html', 'app.html', '404.html']) {
    const html = await readFile(path.join(DIST, name), 'utf8');
    const urls = [...html.matchAll(/<(?:script|link)\b[^>]*\s(?:src|href)="([^"]+)"/g)]
      .map(match => match[1]).filter(url => !url.startsWith('https://'));
    assert.ok(urls.some(url => url.endsWith('.js')) && urls.some(url => url.endsWith('.css')), name);
    for (const url of urls) {
      assert.match(url, /^\/[\w./-]+$/, name + ' ' + url);
      const res = await get(url);
      assert.equal(res.status, 200, name + ' ' + url);
      assert.doesNotMatch(res.headers['content-type'], /^text\/html/, name + ' ' + url);
    }
  }
});

test('files: types, caching, 304 and compression', async () => {
  const home = await readFile(path.join(DIST, 'public/index.html'), 'utf8');
  const script = home.match(/\/assets\/index-[\w-]+\.js/)[0];
  const style = home.match(/\/assets\/index-[\w-]+\.css/)[0];
  const expected = [
    [script, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable'],
    [style, 'text/css; charset=utf-8', 'public, max-age=31536000, immutable'],
    ['/sw.js', 'text/javascript; charset=utf-8', 'no-cache'],
    ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8', 'no-cache'],
    ['/robots.txt', 'text/plain; charset=utf-8', 'no-cache'],
    ['/sitemap.xml', 'application/xml; charset=utf-8', 'no-cache'],
    ['/.well-known/assetlinks.json', 'application/json; charset=utf-8', 'no-cache'],
    ['/favicon.svg', 'image/svg+xml', 'public, max-age=3600'],
    ['/icons/icon-192.png', 'image/png', 'public, max-age=3600'],
  ];
  for (const [url, type, cache] of expected) {
    const res = await get(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers['content-type'], type, url);
    assert.equal(res.headers['cache-control'], cache, url);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', url);
    assert.equal(Number(res.headers['content-length']), res.body.length, url);
    const file = await readFile(path.join(DIST, 'public', url));
    assert.ok(res.body.equals(file), url);

    const again = await get(url, { headers: { 'If-None-Match': res.headers.etag } });
    assert.equal(again.status, 304, url);
    assert.equal(again.body.length, 0, url);

    for (const [encoding, unpack] of [['br', brotliDecompressSync], ['gzip', gunzipSync]]) {
      const packed = await get(url, { headers: { 'Accept-Encoding': encoding } });
      if (type === 'image/png') {
        assert.equal(packed.headers['content-encoding'], undefined, url);
        continue;
      }
      assert.equal(packed.headers['content-encoding'], encoding, url);
      assert.equal(packed.headers.vary, 'Accept-Encoding', url);
      assert.ok(unpack(packed.body).equals(file), url + ' ' + encoding);
    }
  }
  const packedPage = await get('/about?lang=es', { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
  assert.equal(packedPage.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(packedPage.body).toString(),
    await readFile(path.join(DIST, 'es/about/index.html'), 'utf8'));
  // A 404 is never answered with "not modified" and never stored as a page.
  const missing = await get('/missing', { headers: { 'If-None-Match': '*' } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.etag, undefined);
});
