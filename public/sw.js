/**
 * DarsVoice static-shell Service Worker (v4.0).
 *
 * Clean-URL Cloudflare Pages safety:
 * - Precaches clean URLs ('/' and '/dars-room'), NEVER '/index.html' or
 *   '/dars-room.html' (which return 308 redirects on Cloudflare Pages).
 * - Never caches or serves redirected / non-200 navigation responses.
 * - Bypasses all live API, WebSocket, YouTube, WAV/MP3 media, and external origins.
 * - Immediately activates and claims existing installed PWA clients so stale
 *   mobile screens (e.g. old getDisplayMedia prompts) cannot linger.
 */
const CACHE_NAME = 'darsvoice-shell-v4-13';
const MEDIA_CACHE_NAME = 'darsvoice-media-v4-12';
const SHELL_ASSETS = [
  '/',
  '/dars-room',
  '/tutorials',
  '/help',
  '/privacy',
  '/player.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/data/tutorials.json',
  '/data/help-articles.json',
  '/data/hero-scholars.json',
  '/assets/logo.svg',
  '/assets/logo-mark.svg',
  '/assets/darsvoice.ico',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/js/theme-init.js',
  '/js/runtime-config.js',
  '/js/pwa-init.js',
  '/js/motion.js',
  '/js/home.js',
  '/js/hero-3d-math.js',
  '/js/hero-3d-scene.js',
  '/js/hero-devices.js',
  '/vendor/three.module.min.js',
  '/js/volume-control.js',
  '/js/dars-room.js',
  '/js/desktop-updater.js',
  '/js/tutorials.js',
  '/js/help.js',
  '/js/player-page.js',
  '/js/youtube-url.js',
  '/js/diagnostics.js',
  '/js/pcm-utils.js',
  '/js/pcm-playback-engine.js',
  '/js/pcm-capture-worklet.js',
  '/js/gemini-live-client.js',
  '/js/modular-live-client.js',
];

function isCacheableOkResponse(res) {
  return Boolean(res && res.status === 200 && !res.redirected && res.type === 'basic');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        await Promise.all(
          SHELL_ASSETS.map((asset) =>
            fetch(asset, { cache: 'reload', redirect: 'manual' })
              .then((res) => (isCacheableOkResponse(res) ? cache.put(asset, res) : null))
              .catch(() => null)
          )
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== MEDIA_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/demo/') ||
    url.pathname.startsWith('/releases/') ||
    url.pathname === '/release-meta.json' ||
    url.pathname.startsWith('/.well-known/') ||
    url.pathname.endsWith('.wav') ||
    url.pathname.endsWith('.mp3') ||
    url.pathname.endsWith('.apk') ||
    url.pathname.endsWith('.aab') ||
    url.pathname.endsWith('.exe') ||
    url.pathname.endsWith('.msi')
  ) {
    return;
  }

  if (url.pathname.startsWith('/media/') && url.pathname.endsWith('.mp4')) {
    event.respondWith(serveMediaWithRangeSupport(event, req, url));
    return;
  }

  // Network-first for document navigations; never cache/return redirected responses.
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (isCacheableOkResponse(res)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(url.pathname, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(url.pathname);
          if (hit && !hit.redirected) return hit;
          const fallback = await caches.match('/');
          return fallback && !fallback.redirected ? fallback : Response.error();
        })
    );
    return;
  }

  // Network-first for CSS/JS so visual/logic deploys apply immediately, with offline fallback.
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (isCacheableOkResponse(res)) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => (hit && !hit.redirected ? hit : Response.error())))
  );
});

async function serveMediaWithRangeSupport(event, req, url) {
  const mediaCache = await caches.open(MEDIA_CACHE_NAME);
  const fullReqKey = new Request(url.origin + url.pathname);
  const cached = await mediaCache.match(fullReqKey);

  if (cached && cached.status === 200) {
    const rangeHeader = req.headers.get('range');
    if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
      const buf = await cached.clone().arrayBuffer();
      const total = buf.byteLength;
      const [startStr, endStr] = rangeHeader.trim().replace(/^bytes=/i, '').split('-');
      let start = startStr ? Number.parseInt(startStr, 10) : 0;
      let end = endStr ? Math.min(Number.parseInt(endStr, 10), total - 1) : total - 1;
      if (!startStr && endStr) {
        const suffix = Number.parseInt(endStr, 10);
        start = Math.max(0, total - suffix);
        end = total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${total}` },
        });
      }
      const slice = buf.slice(start, end + 1);
      return new Response(slice, {
        status: 206,
        statusText: 'Partial Content',
        headers: {
          'Content-Type': cached.headers.get('content-type') || 'video/mp4',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(slice.byteLength),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=604800',
        },
      });
    }
    return cached;
  }

  // Warm the full 200 OK asset asynchronously without ever attempting cache.put on a 206 response
  event.waitUntil(
    fetch(fullReqKey, { cache: 'no-cache' })
      .then((fullRes) => {
        if (isCacheableOkResponse(fullRes)) {
          return mediaCache.put(fullReqKey, fullRes.clone());
        }
        return null;
      })
      .catch(() => null)
  );

  return fetch(req);
}
