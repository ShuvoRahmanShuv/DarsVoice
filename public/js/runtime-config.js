/**
 * DarsVoice Runtime API Configuration.
 *
 * - On localhost / 127.0.0.1: uses same-origin Node server ('').
 * - On Cloudflare Pages (`*.pages.dev`) and Tauri Desktop (`tauri.localhost`):
 *   routes API calls to the deployed `darsvoice-api` Cloudflare Worker (zero secrets in frontend code!).
 * - Inside Tauri static frontendDist, rewrites clean `/dars-room` anchor links
 *   to `/dars-room.html` (preserving query/hash) so navigation never 404s.
 */
(function () {
  const host = window.location.hostname;
  const isTauri = Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
  const isLocal = !isTauri && (host === '127.0.0.1' || host === 'localhost');
  const isPagesHost =
    !isTauri &&
    (host === 'darsvoice.pages.dev' ||
      host.endsWith('.darsvoice.pages.dev') ||
      host === 'darsvoice-staging.pages.dev' ||
      host.endsWith('.darsvoice-staging.pages.dev'));
  // Same-origin /api/* via Pages Function -> Worker Service Binding keeps cookies first-party SameSite=Lax.
  window.DARSVOICE_API_BASE = (isLocal || isPagesHost)
    ? ''
    : 'https://darsvoice-api.bayan-studio.workers.dev';
  window.DARSVOICE_IS_CLOUD = !isLocal;

  if (isTauri) {
    document.addEventListener('click', (ev) => {
      const a = ev.target.closest?.('a[href]');
      if (!a) return;
      const rawHref = a.getAttribute('href') || '';
      if (rawHref.startsWith('#') || /^https?:\/\//i.test(rawHref) || rawHref.startsWith('intent://')) return;
      try {
        const u = new URL(a.href, window.location.origin);
        if (
          u.origin === window.location.origin &&
          ['/dars-room', '/privacy', '/tutorials', '/help'].includes(u.pathname)
        ) {
          ev.preventDefault();
          window.location.href = `${u.pathname}.html${u.search}${u.hash}`;
        }
      } catch {}
    });
  }
})();
