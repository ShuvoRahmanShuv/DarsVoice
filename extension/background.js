/**
 * DarsVoice Manifest V3 Service Worker.
 *
 * Strictly stateless across restarts: all live capture state is persisted in
 * chrome.storage.session with explicit state locking ('idle' -> 'starting' ->
 * 'translating' -> 'stopping' -> 'idle') to prevent tabCapture double-start errors.
 */

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3000';
const OFFSCREEN_PATH = 'offscreen.html';

const DEFAULT_SESSION_STATE = Object.freeze({
  status: 'idle', // idle | starting | translating | stopping | error
  tabId: null,
  tabTitle: '',
  targetLanguage: 'en',
  voiceId: 'auto',
  originalVolume: 5,
  translatedVolume: 100,
  detail: 'Ready — click Translate This YouTube Tab to begin.',
  lastError: '',
  serverUrl: DEFAULT_SERVER_URL,
  quotaSummary: '',
});

async function getSessionState() {
  const { darsvoiceSession } = await chrome.storage.session.get('darsvoiceSession');
  return { ...DEFAULT_SESSION_STATE, ...(darsvoiceSession || {}) };
}

async function patchSessionState(patch) {
  const current = await getSessionState();
  const next = { ...current, ...patch };
  await chrome.storage.session.set({ darsvoiceSession: next });
  await updateActionBadge(next.status);
  return next;
}

async function updateActionBadge(status) {
  try {
    if (status === 'translating') {
      await chrome.action.setBadgeText({ text: 'LIVE' });
      await chrome.action.setBadgeBackgroundColor({ color: '#145c47' });
    } else if (status === 'starting' || status === 'stopping') {
      await chrome.action.setBadgeText({ text: '...' });
      await chrome.action.setBadgeBackgroundColor({ color: '#8c5308' });
    } else if (status === 'error') {
      await chrome.action.setBadgeText({ text: 'ERR' });
      await chrome.action.setBadgeBackgroundColor({ color: '#a62626' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Ignore badge error if browser window closing
  }
}

async function hasOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Capture user-selected YouTube tab Arabic audio, preserve original playback mixing, and stream real-time translated English/Bengali voice output.',
  });
}

async function closeOffscreenDocumentSafe() {
  if (!(await hasOffscreenDocument())) return;
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    // Ignore already closed
  }
}

async function handleStartTranslation(payload) {
  const current = await getSessionState();
  if (current.status === 'starting' || current.status === 'stopping') {
    return { ok: false, error: 'A translation state change is already in progress.', state: current };
  }
  if (current.status === 'translating') {
    return { ok: false, error: 'Translation is already active. Stop the current tab first.', state: current };
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || typeof activeTab.id !== 'number') {
    return { ok: false, error: 'No active browser tab found.' };
  }

  const tabUrl = activeTab.url || '';
  if (!tabUrl.startsWith('https://www.youtube.com/') && !tabUrl.startsWith('https://m.youtube.com/')) {
    return {
      ok: false,
      error: 'Open a YouTube lecture tab (youtube.com) before activating DarsVoice tab translation.',
    };
  }

  const targetLanguage = payload.targetLanguage === 'bn' ? 'bn' : 'en';
  const voiceId = String(payload.voiceId || 'auto');
  const originalVolume = Math.max(0, Math.min(100, Number(payload.originalVolume ?? 5)));
  const translatedVolume = Math.max(0, Math.min(100, Number(payload.translatedVolume ?? 100)));
  const serverUrl = String(payload.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, '');

  await chrome.storage.local.set({
    darsvoicePrefs: { targetLanguage, voiceId, originalVolume, translatedVolume, serverUrl },
  });

  await patchSessionState({
    status: 'starting',
    tabId: activeTab.id,
    tabTitle: activeTab.title || 'YouTube Lecture',
    targetLanguage,
    voiceId,
    originalVolume,
    translatedVolume,
    serverUrl,
    lastError: '',
    detail: 'Capturing YouTube tab audio and connecting to DarsVoice...',
  });

  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id });
    if (!streamId) {
      throw new Error('Browser did not grant a tab audio capture stream ID.');
    }

    await ensureOffscreenDocument();
    const offRes = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'OFFSCREEN_START',
      payload: {
        streamId,
        serverUrl,
        targetLanguage,
        voiceId,
        originalVolume,
        translatedVolume,
        lectureTitle: activeTab.title || 'YouTube Lecture',
      },
    });

    if (!offRes?.ok) {
      throw new Error(offRes?.error || 'Offscreen audio engine failed to start.');
    }

    const next = await patchSessionState({
      status: 'translating',
      detail: `Live translating Arabic -> ${targetLanguage.toUpperCase()}`,
      lastError: '',
    });
    return { ok: true, state: next };
  } catch (err) {
    await closeOffscreenDocumentSafe();
    const next = await patchSessionState({
      status: 'error',
      tabId: null,
      lastError: err.message || 'Could not start tab translation.',
      detail: 'Stopped (error)',
    });
    return { ok: false, error: next.lastError, state: next };
  }
}

async function handleStopTranslation(reason = 'Stopped by user.') {
  const current = await getSessionState();
  if (current.status === 'idle') {
    return { ok: true, state: current };
  }

  await patchSessionState({ status: 'stopping', detail: 'Stopping translation cleanly...' });
  try {
    if (await hasOffscreenDocument()) {
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'OFFSCREEN_STOP',
        payload: { reason },
      });
    }
  } catch {
    // Offscreen may already be gone
  } finally {
    await closeOffscreenDocumentSafe();
  }

  const next = await patchSessionState({
    status: 'idle',
    tabId: null,
    tabTitle: '',
    detail: reason,
    lastError: '',
  });
  return { ok: true, state: next };
}

async function handleUpdateMix(payload) {
  const current = await getSessionState();
  const patch = {};
  if (payload.originalVolume !== undefined) {
    patch.originalVolume = Math.max(0, Math.min(100, Number(payload.originalVolume)));
  }
  if (payload.translatedVolume !== undefined) {
    patch.translatedVolume = Math.max(0, Math.min(100, Number(payload.translatedVolume)));
  }
  const next = await patchSessionState(patch);
  const { darsvoicePrefs = {} } = await chrome.storage.local.get('darsvoicePrefs');
  await chrome.storage.local.set({ darsvoicePrefs: { ...darsvoicePrefs, ...patch } });

  if (current.status === 'translating' && (await hasOffscreenDocument())) {
    try {
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'OFFSCREEN_SET_VOLUME',
        payload: {
          originalVolume: next.originalVolume,
          translatedVolume: next.translatedVolume,
        },
      });
    } catch {
      // Non-fatal
    }
  }
  return { ok: true, state: next };
}

// Auto-teardown if captured YouTube tab is closed
chrome.tabs.onRemoved.addListener(async (closedTabId) => {
  const current = await getSessionState();
  if (current.tabId === closedTabId && current.status !== 'idle') {
    await handleStopTranslation('YouTube tab closed — translation stopped cleanly.');
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target === 'offscreen') return false;

  (async () => {
    try {
      if (message.type === 'GET_STATE') {
        const state = await getSessionState();
        const { darsvoicePrefs = {} } = await chrome.storage.local.get('darsvoicePrefs');
        sendResponse({ ok: true, state, prefs: darsvoicePrefs });
        return;
      }

      if (message.type === 'START_TRANSLATION') {
        sendResponse(await handleStartTranslation(message.payload || {}));
        return;
      }

      if (message.type === 'STOP_TRANSLATION') {
        sendResponse(await handleStopTranslation(message.payload?.reason || 'Stopped by user.'));
        return;
      }

      if (message.type === 'TOGGLE_PAUSE') {
        const cur = await getSessionState();
        if (cur.status !== 'translating' && cur.status !== 'paused') {
          sendResponse({ ok: false, error: 'No active session to pause or resume.', state: cur });
          return;
        }
        const nextPaused = cur.status === 'translating';
        if (await hasOffscreenDocument()) {
          await chrome.runtime.sendMessage({
            target: 'offscreen',
            type: 'OFFSCREEN_SET_PAUSED',
            payload: { paused: nextPaused },
          });
        }
        const next = await patchSessionState({
          status: nextPaused ? 'paused' : 'translating',
          detail: nextPaused ? 'Paused (click Resume to continue)' : `Live translating Arabic -> ${cur.targetLanguage.toUpperCase()}`,
        });
        sendResponse({ ok: true, state: next });
        return;
      }

      if (message.type === 'UPDATE_MIX') {
        sendResponse(await handleUpdateMix(message.payload || {}));
        return;
      }

      if (message.type === 'OFFSCREEN_STATUS') {
        const p = message.payload || {};
        const patch = {};
        if (p.detail) patch.detail = p.detail;
        if (p.quotaSummary) patch.quotaSummary = p.quotaSummary;
        if (p.fatalError) {
          patch.status = 'error';
          patch.lastError = p.fatalError;
          patch.tabId = null;
          await closeOffscreenDocumentSafe();
        }
        await patchSessionState(patch);
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err.message || 'Service worker error' });
    }
  })();

  return true;
});
