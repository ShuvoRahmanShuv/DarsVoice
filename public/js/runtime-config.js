/**
 * DarsVoice Runtime API Configuration.
 *
 * - On localhost / 127.0.0.1: uses same-origin Node server ('').
 * - On Cloudflare Pages (`*.pages.dev`): routes API calls to the deployed
 *   `darsvoice-api` Cloudflare Worker (zero secrets in frontend code!).
 */
(function () {
  const host = window.location.hostname;
  const isLocal = host === '127.0.0.1' || host === 'localhost';
  window.DARSVOICE_API_BASE = isLocal
    ? ''
    : 'https://darsvoice-api.bayan-studio.workers.dev';
  window.DARSVOICE_IS_CLOUD = !isLocal;
})();
