/**
 * Hasi Aruba Service Worker
 *
 * CACHING POLICY
 * ──────────────
 * CACHE (static app shell only):
 *   - HTML, JS, CSS, web fonts, public images/SVG
 *   - Navigation requests (network-first, fallback to cache)
 *   - Static assets from same origin (cache-first)
 *   - Google Fonts stylesheets and font files
 *
 * NEVER CACHE (always network):
 *   /api/*                — all API responses
 *   /provider/invites*    — private invitation pages
 *   /comparison/*         — customer comparison pages
 *   /status/*             — customer request-status pages
 *   /admin/*              — admin dashboard
 *   Any request with an Authorization header
 *   Any cross-origin request (except Google Fonts)
 */

const CACHE_NAME = 'hasi-aruba-shell-v1';

const PRIVATE_PATH_PREFIXES = [
  '/api/',
  '/provider/invites',
  '/comparison/',
  '/status/',
  '/admin/',
];

function getScopePath() {
  try {
    return new URL(self.registration.scope).pathname;
  } catch {
    return '/';
  }
}

function isPrivateUrl(urlString) {
  try {
    const { pathname } = new URL(urlString);
    const scopePath = getScopePath();
    // Strip scope prefix so /hasi-aruba/api/... → /api/...
    const rel = scopePath !== '/' && pathname.startsWith(scopePath)
      ? pathname.slice(scopePath.length - 1)
      : pathname;
    return PRIVATE_PATH_PREFIXES.some(p => rel.startsWith(p));
  } catch {
    return true;
  }
}

function shouldCache(request) {
  if (request.method !== 'GET') return false;
  if (request.headers.get('authorization')) return false;
  if (isPrivateUrl(request.url)) return false;

  try {
    const url = new URL(request.url);
    // Allow Google Fonts
    if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
      return true;
    }
    // Same-origin only for everything else
    return url.origin === self.location.origin;
  } catch {
    return false;
  }
}

function isStaticAsset(urlString) {
  try {
    const { pathname } = new URL(urlString);
    return /\.(js|css|woff2?|ttf|otf|png|jpg|jpeg|gif|webp|svg|ico|webmanifest|json)(\?|$)/.test(pathname);
  } catch {
    return false;
  }
}

// ── Install: skip waiting immediately ─────────────────────────────────────────
self.addEventListener('install', () => {
  self.skipWaiting();
});

// ── Activate: clear old caches, claim clients ─────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// ── Push notifications ────────────────────────────────────────────────────────

self.addEventListener('push', event => {
  let data = { title: 'Hasi Aruba', body: 'You have a new notification.', url: '/provider/dashboard' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    }
  } catch {}

  const BADGE_BY_TYPE = {
    chat: '/icons/badge-96.png',
    quote: '/icons/badge-quote-96.png',
    invoice: '/icons/badge-invoice-96.png',
  };
  const badge = BADGE_BY_TYPE[data.type] ?? '/icons/badge-96.png';

  // Set the OS app-icon badge so the count appears even when the app is closed
  if ('setAppBadge' in self.navigator) {
    self.navigator.setAppBadge().catch(() => {});
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192.png',
      badge,
      data: { url: data.url },
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/provider/dashboard';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      // Focus an existing tab if one is open
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      // Otherwise open a new window
      return clients.openWindow(url);
    })
  );
});

// ── Fetch ─────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;

  if (!shouldCache(request)) return; // fall through to network

  const isNav = request.mode === 'navigate';
  const isAsset = isStaticAsset(request.url);

  if (isNav) {
    // Navigation: network-first so users always get fresh HTML;
    // fall back to cache only when offline.
    event.respondWith(
      fetch(request)
        .then(res => {
          if (res.ok) {
            caches.open(CACHE_NAME).then(c => c.put(request, res.clone()));
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
  } else if (isAsset) {
    // Static assets: cache-first for speed.
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(res => {
          if (res.ok) {
            caches.open(CACHE_NAME).then(c => c.put(request, res.clone()));
          }
          return res;
        });
      })
    );
  }
  // All other same-origin requests (non-asset, non-nav): fall through → network.
});
