/**
 * DarsVoice lightweight static-shell Service Worker.
 * Strictly bypasses all live API, WebSocket, YouTube, and WAV media traffic
 * so translation streams and security tokens are never stale-cached.
 */
const CACHE_NAME = 'darsvoice-shell-v2-3';
const SHELL_ASSETS = [
  '/',
  '/dars-room',
  '/index.html',
  '/dars-room.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/assets/logo.svg',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/js/theme-init.js',
  '/js/runtime-config.js',
  '/js/home.js',
  '/js/dars-room.js',
  '/js/youtube-url.js',
  '/js/diagnostics.js',
  '/js/pcm-utils.js',
  '/js/pcm-playback-engine.js',
  '/js/pcm-capture-worklet.js',
  '/js/gemini-live-client.js',
  '/js/modular-live-client.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/demo/') ||
    url.pathname.endsWith('.wav') ||
    url.pathname.endsWith('.mp3')
  ) {
    return;
  }

  // Network-first for HTML documents so deployments update promptly
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('/dars-room')))
    );
    return;
  }

  // Stale-while-revalidate for static CSS/JS/icons
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
