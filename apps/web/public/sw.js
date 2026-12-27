/* global self, caches, fetch, URL */
/* Krikbuzz Live Service Worker — caches public app shell ONLY.
 * Security invariant: NEVER cache /api/, auth tokens, private responses, or non-GET writes.
 */
const CACHE_NAME = 'krikbuzz-shell-v1';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/images/stadium-hero.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') {
    return;
  }
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return;
  }
  // Never cache API endpoints or WebSocket paths
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) {
    return;
  }

  // Network-first for HTML navigation, cache-first for immutable static assets
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const clone = res.clone();
          caches
            .open(CACHE_NAME)
            .then((c) => c.put('/index.html', clone))
            .catch(() => undefined);
          return res;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(req).then((res) => {
        if (
          res.ok &&
          (url.pathname.startsWith('/assets/') ||
            url.pathname.startsWith('/images/') ||
            url.pathname.startsWith('/icons/'))
        ) {
          const clone = res.clone();
          caches
            .open(CACHE_NAME)
            .then((c) => c.put(req, clone))
            .catch(() => undefined);
        }
        return res;
      });
    }),
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) {
    return;
  }
  let payload = { title: 'Krikbuzz Live Wicket!', body: 'A wicket has fallen.', url: '/' };
  try {
    payload = { ...payload, ...event.data.json() };
  } catch {
    payload.body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon.svg',
      badge: '/icons/icon.svg',
      tag: payload.tag || 'krikbuzz-wicket',
      data: { url: payload.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
