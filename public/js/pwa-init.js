/**
 * DarsVoice PWA registration, forced stale-cache update check & Install prompt handler.
 * Registers `/sw.js` with `updateViaCache: 'none'` so already-installed PWAs never
 * stay stuck on obsolete cached scripts.
 */
(function () {
  let deferredPrompt = null;
  let reloadingForSw = false;
  const installBtns = () => document.querySelectorAll('[data-pwa-install]');

  if ('serviceWorker' in navigator) {
    const isSecure =
      window.location.protocol === 'https:' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost';
    const isTauri = Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);

    if (isSecure && !isTauri) {
      const hadController = Boolean(navigator.serviceWorker.controller);

      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadingForSw) return;
        reloadingForSw = true;
        window.location.reload();
      });

      const checkUpdate = (reg) => {
        if (!reg) return;
        try {
          reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        } catch {}
      };

      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('/sw.js', { updateViaCache: 'none' })
          .then((reg) => {
            checkUpdate(reg);
            reg.addEventListener('updatefound', () => {
              const incoming = reg.installing;
              if (!incoming) return;
              incoming.addEventListener('statechange', () => {
                if (incoming.state === 'installed' && navigator.serviceWorker.controller) {
                  incoming.postMessage({ type: 'SKIP_WAITING' });
                }
              });
            });
            document.addEventListener('visibilitychange', () => {
              if (!document.hidden) checkUpdate(reg);
            });
          })
          .catch(() => {});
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
