// Offline support. Caches only the app's own static files.
// It never reads, writes or deletes IndexedDB — your financial data is untouched by updates.
//
// When you deploy changes, bump CACHE_VERSION so the new files are fetched.

const CACHE_VERSION = 'v1.4.0';
const CACHE_NAME = `pocket-ledger-shell-${CACHE_VERSION}`;
const CACHE_PREFIX = 'pocket-ledger-shell-';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/db.js',
  './js/parser.js',
  './js/util.js',
  './js/recurring.js',
  './js/theme.js',
  './js/theme-init.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // cache: 'reload' bypasses the HTTP cache so a new version gets fresh files.
      cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
  );
  // Do not skipWaiting automatically: the page asks the user before switching versions.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch other origins

  // Navigations: serve the cached app shell (works offline, instant start).
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match('./index.html');
      if (cached) return cached;
      try { return await fetch(req); } catch { return new Response('Offline', { status: 503 }); }
    })());
    return;
  }

  // Static assets: cache first, then network.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      return await fetch(req);
    } catch {
      return new Response('', { status: 504 });
    }
  })());
});
