/**
 * DarsVoice v2.6.2 — Windows Desktop (Tauri 2) Signed Auto-Updater UI Controller.
 *
 * Uses Tauri 2 native `tauri-plugin-updater` commands over `window.__TAURI__`:
 *   - Cryptographic Ed25519 signature verification runs strictly in Rust.
 *   - Checks automatically on startup (when enabled in Settings -> About DarsVoice)
 *     and never interrupts an active live translation session.
 *   - On web browsers (non-Tauri), displays version & download info cleanly
 *     without showing desktop-only install controls.
 */

const AUTO_CHECK_KEY = 'darsvoice_desktop_auto_update';
const LAST_CHECK_KEY = 'darsvoice_desktop_last_checked';
const STARTUP_DELAY_MS = 2500;
const AUTO_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function $(id) {
  return document.getElementById(id);
}

function getTauri() {
  if (typeof window === 'undefined') return null;
  const core = window.__TAURI__?.core;
  const event = window.__TAURI__?.event;
  if (!core?.invoke) return null;
  return { invoke: core.invoke.bind(core), listen: event?.listen?.bind(event) || null };
}

function formatTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'Not checked yet';
  try {
    return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(ms).toISOString();
  }
}

function formatMb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readAutoCheck() {
  try {
    const val = localStorage.getItem(AUTO_CHECK_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

function writeAutoCheck(val) {
  try { localStorage.setItem(AUTO_CHECK_KEY, val ? 'true' : 'false'); } catch {}
}

function readLastChecked() {
  try {
    return Number(localStorage.getItem(LAST_CHECK_KEY) || '0') || 0;
  } catch {
    return 0;
  }
}

function writeLastChecked(ms) {
  try { localStorage.setItem(LAST_CHECK_KEY, String(ms)); } catch {}
}

function isTranslationActive() {
  const btn = $('start-stop-btn');
  return btn?.dataset?.active === 'true';
}

export async function initDesktopUpdater() {
  const tauri = getTauri();
  const state = {
    isDesktop: Boolean(tauri),
    phase: 'idle', // idle | checking | up-to-date | available | downloading | installing | restart-required | failed
    currentVersion: '—',
    latestVersion: '',
    notes: '',
    pubDate: '',
    downloaded: 0,
    total: 0,
    percent: 0,
    lastCheckedMs: readLastChecked(),
    autoCheck: readAutoCheck(),
    error: '',
    deferred: false,
  };

  Object.defineProperty(window, '__darsvoiceDesktopUpdaterDebug', {
    configurable: true,
    get: () => ({ ...state }),
  });

  const installedEl = $('about-installed-version');
  const latestEl = $('about-latest-version');
  const statusPill = $('about-update-status');
  const lastCheckedEl = $('about-last-checked');
  const notesEl = $('about-update-notes');
  const errEl = $('about-update-error');
  const progWrap = $('about-update-progress-wrap');
  const progBar = $('about-update-progress');
  const progText = $('about-update-progress-text');
  const autoCheckEl = $('about-auto-check');
  const checkBtn = $('about-check-updates-btn');
  const actionBtn = $('about-install-update-btn');

  const dlg = $('desktop-update-dialog');
  const dlgVersion = $('desktop-upd-version');
  const dlgNotes = $('desktop-upd-notes');
  const dlgProgWrap = $('desktop-upd-progress-wrap');
  const dlgProg = $('desktop-upd-progress');
  const dlgProgText = $('desktop-upd-progress-text');
  const dlgErr = $('desktop-upd-error');
  const dlgNowBtn = $('desktop-upd-now-btn');
  const dlgLaterBtn = $('desktop-upd-later-btn');
  const dlgRestartBtn = $('desktop-upd-restart-btn');

  const phaseLabels = {
    idle: 'Ready',
    checking: 'Checking...',
    'up-to-date': 'Up to date',
    available: 'Update available',
    downloading: 'Downloading',
    installing: 'Installing',
    'restart-required': 'Restart required',
    failed: 'Update failed',
  };

  function render() {
    if (installedEl) installedEl.textContent = state.currentVersion;
    if (latestEl) {
      latestEl.textContent = state.latestVersion ? `v${state.latestVersion}` : '—';
      latestEl.hidden = !state.latestVersion;
    }
    if (statusPill) {
      statusPill.textContent = phaseLabels[state.phase] || 'Ready';
      statusPill.dataset.phase = state.phase;
    }
    if (lastCheckedEl) lastCheckedEl.textContent = `Last checked: ${formatTime(state.lastCheckedMs)}`;
    if (autoCheckEl) autoCheckEl.checked = state.autoCheck;
    if (notesEl) {
      notesEl.textContent = state.notes || '';
      notesEl.hidden = !state.notes || state.phase === 'up-to-date';
    }
    if (errEl) {
      errEl.textContent = state.error || '';
      errEl.hidden = !state.error;
    }

    const busy = state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing';
    const showProg = state.phase === 'downloading' || state.phase === 'installing';
    if (progWrap) progWrap.hidden = !showProg;
    if (progBar) progBar.value = state.percent;
    if (progText) {
      const sizeStr = state.total > 0 ? ` (${formatMb(state.downloaded)} / ${formatMb(state.total)})` : '';
      progText.textContent = `${phaseLabels[state.phase]} · ${state.percent}%${sizeStr}`;
    }

    if (checkBtn) {
      checkBtn.disabled = busy;
      checkBtn.textContent = state.phase === 'checking' ? 'Checking...' : 'Check for Updates';
    }
    if (actionBtn) {
      if (state.phase === 'restart-required') {
        actionBtn.hidden = false;
        actionBtn.disabled = false;
        actionBtn.textContent = 'Restart Now';
      } else if (state.phase === 'available' || (state.phase === 'failed' && state.latestVersion)) {
        actionBtn.hidden = false;
        actionBtn.disabled = false;
        actionBtn.textContent = state.phase === 'failed' ? 'Retry' : 'Update Now';
      } else {
        actionBtn.hidden = true;
      }
    }

    if (dlgVersion) dlgVersion.textContent = state.latestVersion ? `Version ${state.latestVersion} is ready.` : '';
    if (dlgNotes) dlgNotes.textContent = state.notes || 'Bug fixes, security hardening, and performance improvements.';
    if (dlgProgWrap) dlgProgWrap.hidden = !showProg;
    if (dlgProg) dlgProg.value = state.percent;
    if (dlgProgText) {
      const sizeStr = state.total > 0 ? ` (${formatMb(state.downloaded)} / ${formatMb(state.total)})` : '';
      dlgProgText.textContent = `${phaseLabels[state.phase]} · ${state.percent}%${sizeStr}`;
    }
    if (dlgErr) {
      dlgErr.textContent = state.error || '';
      dlgErr.hidden = !state.error;
    }
    if (dlgNowBtn) {
      dlgNowBtn.hidden = state.phase === 'restart-required';
      dlgNowBtn.disabled = showProg;
      dlgNowBtn.textContent = state.phase === 'failed' ? 'Retry' : 'Update Now';
    }
    if (dlgLaterBtn) {
      dlgLaterBtn.hidden = showProg || state.phase === 'restart-required';
    }
    if (dlgRestartBtn) {
      dlgRestartBtn.hidden = state.phase !== 'restart-required';
    }
  }

  function openUpdateDialog() {
    if (dlg && typeof dlg.showModal === 'function' && !dlg.open) {
      try { dlg.showModal(); } catch {}
    }
  }

  async function checkForUpdates(manual = false) {
    if (!tauri) {
      // Web-only fallback: read static release metadata cleanly without Tauri install buttons
      state.phase = 'checking';
      render();
      try {
        const r = await fetch('/release-meta.json', { cache: 'no-store' });
        if (r.ok) {
          const m = await r.json();
          state.currentVersion = m.version || 'Web';
          state.latestVersion = String(m.version || '').replace(/^v/i, '');
          state.lastCheckedMs = Date.now();
          writeLastChecked(state.lastCheckedMs);
          state.phase = 'up-to-date';
          state.error = '';
        } else {
          state.phase = 'failed';
          state.error = 'Could not fetch release information.';
        }
      } catch {
        state.phase = 'failed';
        state.error = 'Network unavailable.';
      }
      render();
      return;
    }

    if (!manual) {
      if (!state.autoCheck) return;
      if (state.lastCheckedMs > 0 && Date.now() - state.lastCheckedMs < AUTO_COOLDOWN_MS) return;
      if (isTranslationActive()) return;
    }
    if (state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'installing') return;

    state.phase = 'checking';
    state.error = '';
    render();

    try {
      const res = await tauri.invoke('check_for_desktop_update');
      state.lastCheckedMs = Date.now();
      writeLastChecked(state.lastCheckedMs);
      if (res?.currentVersion) state.currentVersion = `v${res.currentVersion}`;
      if (res?.error) {
        state.phase = 'failed';
        state.error = manual ? res.error : '';
      } else if (res?.available) {
        state.phase = 'available';
        state.latestVersion = res.latestVersion || '';
        state.notes = res.notes || '';
        state.pubDate = res.pubDate || '';
        if (manual || (!state.deferred && !isTranslationActive())) {
          openUpdateDialog();
        }
      } else {
        state.phase = 'up-to-date';
        state.latestVersion = res?.latestVersion || '';
        state.notes = '';
      }
    } catch (err) {
      state.phase = 'failed';
      state.error = manual ? String(err?.message || err) : '';
    }
    render();
  }

  async function installOrRestart() {
    if (!tauri) return;
    if (state.phase === 'restart-required') {
      await tauri.invoke('relaunch_desktop_app');
      return;
    }
    if (state.phase === 'downloading' || state.phase === 'installing') return;
    state.phase = 'downloading';
    state.downloaded = 0;
    state.total = 0;
    state.percent = 0;
    state.error = '';
    render();
    openUpdateDialog();

    try {
      const res = await tauri.invoke('install_desktop_update');
      if (res?.installed) {
        state.phase = 'restart-required';
        state.percent = 100;
        render();
        // Automatically restart after brief confirmation moment
        setTimeout(() => {
          tauri.invoke('relaunch_desktop_app').catch(() => {});
        }, 900);
      }
    } catch (err) {
      state.phase = 'failed';
      state.error = String(err?.message || err || 'Signed update verification or installation failed.');
      render();
    }
  }

  if (autoCheckEl) {
    autoCheckEl.addEventListener('change', () => {
      state.autoCheck = Boolean(autoCheckEl.checked);
      writeAutoCheck(state.autoCheck);
      render();
    });
  }
  checkBtn?.addEventListener('click', () => checkForUpdates(true));
  actionBtn?.addEventListener('click', installOrRestart);
  dlgNowBtn?.addEventListener('click', installOrRestart);
  dlgRestartBtn?.addEventListener('click', () => tauri?.invoke('relaunch_desktop_app'));
  dlgLaterBtn?.addEventListener('click', () => {
    state.deferred = true;
    if (dlg?.open) dlg.close();
  });

  if (tauri) {
    try {
      const info = await tauri.invoke('get_desktop_app_info');
      if (info?.version) state.currentVersion = `v${info.version}`;
    } catch {}

    if (tauri.listen) {
      try {
        await tauri.listen('darsvoice://update-progress', (ev) => {
          const p = ev?.payload || {};
          state.downloaded = Number(p.downloaded) || 0;
          state.total = Number(p.total) || 0;
          state.percent = Number.isFinite(p.percent) ? p.percent : state.percent;
          render();
        });
        await tauri.listen('darsvoice://update-status', (ev) => {
          if (ev?.payload === 'installing') {
            state.phase = 'installing';
            state.percent = 100;
            render();
          }
        });
      } catch {}
    }

    render();
    if (state.autoCheck) {
      setTimeout(() => { checkForUpdates(false); }, STARTUP_DELAY_MS);
    }
  } else {
    try {
      const r = await fetch('/release-meta.json', { cache: 'no-cache' });
      if (r.ok) {
        const m = await r.json();
        state.currentVersion = m.version ? `${m.version} (Web)` : 'Web Studio';
      }
    } catch {
      state.currentVersion = 'Web Studio';
    }
    if (autoCheckEl?.parentElement) autoCheckEl.parentElement.hidden = true;
    render();
  }
}

initDesktopUpdater();
