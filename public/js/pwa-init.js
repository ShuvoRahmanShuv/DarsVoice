/**
 * DarsVoice PWA registration & Install prompt handler.
 * Strictly registers `/sw.js` only on secure contexts (HTTPS or localhost).
 */
(function () {
  let deferredPrompt = null;
  const installBtns = () => document.querySelectorAll('[data-pwa-install]');

  if ('serviceWorker' in navigator) {
    const isSecure =
      window.location.protocol === 'https:' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost';
    if (isSecure) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }
  }

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredPrompt = ev;
    for (const btn of installBtns()) {
      btn.hidden = false;
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    for (const btn of installBtns()) {
      btn.hidden = true;
    }
  });

  document.addEventListener('click', async (ev) => {
    const target = ev.target.closest?.('[data-pwa-install]');
    if (!target || !deferredPrompt) return;
    ev.preventDefault();
    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } catch {}
    deferredPrompt = null;
    for (const btn of installBtns()) btn.hidden = true;
  });
})();
