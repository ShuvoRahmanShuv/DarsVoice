const $ = (id) => document.getElementById(id);

const ui = {
  statusPill: $('ext-status-pill'),
  errorBox: $('ext-error-box'),
  errorText: $('ext-error-text'),
  tabTitle: $('active-tab-title'),
  langSelect: $('ext-lang'),
  voiceSelect: $('ext-voice'),
  transVol: $('ext-trans-vol'),
  transVolVal: $('ext-trans-vol-val'),
  origVol: $('ext-orig-vol'),
  origVolVal: $('ext-orig-vol-val'),
  muteBtn: $('ext-mute-btn'),
  muteTransBtn: $('ext-mute-trans-btn'),
  serverSelect: $('ext-server'),
  toggleBtn: $('ext-toggle-btn'),
  pauseBtn: $('ext-pause-btn'),
  detailLine: $('ext-detail-line'),
  quotaLine: $('ext-quota-line'),
};

let currentState = { status: 'idle' };
let isYouTubeTab = false;
let lastNonZeroOrig = 5;
let lastNonZeroTrans = 100;

function showError(msg) {
  if (!msg) {
    ui.errorBox.hidden = true;
    ui.errorText.textContent = '';
    return;
  }
  ui.errorText.textContent = msg;
  ui.errorBox.hidden = false;
}

function renderState(st) {
  currentState = st || { status: 'idle' };
  const status = currentState.status || 'idle';
  const labels = {
    idle: 'Idle',
    starting: 'Starting',
    translating: 'Live Voice',
    stopping: 'Stopping',
    error: 'Error',
  };

  ui.statusPill.dataset.state = status;
  ui.statusPill.textContent = labels[status] || status;
  ui.detailLine.textContent = currentState.detail || '';

  if (currentState.quotaSummary) {
    ui.quotaLine.textContent = `Free Quota: ${currentState.quotaSummary}`;
    ui.quotaLine.hidden = false;
  } else {
    ui.quotaLine.hidden = true;
  }

  if (currentState.lastError) {
    showError(currentState.lastError);
  } else {
    showError('');
  }

  const active = status === 'translating' || status === 'paused';
  const busy = status === 'starting' || status === 'stopping';
  ui.toggleBtn.dataset.active = active ? 'true' : 'false';
  ui.toggleBtn.textContent = active ? 'Stop Translation' : busy ? 'Please wait...' : 'Translate This YouTube Tab';
  ui.toggleBtn.disabled = busy || (!active && !isYouTubeTab);

  ui.pauseBtn.hidden = !active;
  ui.pauseBtn.textContent = status === 'paused' ? 'Resume' : 'Pause';

  ui.langSelect.disabled = active || busy;
  ui.voiceSelect.disabled = active || busy;
}

async function refreshPopup() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url || '';
  isYouTubeTab = url.startsWith('https://www.youtube.com/') || url.startsWith('https://m.youtube.com/');

  if (isYouTubeTab) {
    ui.tabTitle.textContent = tab.title || 'YouTube Lecture Tab';
  } else {
    ui.tabTitle.textContent = 'Not a YouTube tab — open youtube.com first';
  }

  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (res?.prefs) {
    if (res.prefs.targetLanguage) ui.langSelect.value = res.prefs.targetLanguage;
    if (res.prefs.voiceId) ui.voiceSelect.value = res.prefs.voiceId;
    if (res.prefs.serverUrl && ui.serverSelect) ui.serverSelect.value = res.prefs.serverUrl;
    if (res.prefs.originalVolume !== undefined) {
      ui.origVol.value = String(res.prefs.originalVolume);
      ui.origVolVal.textContent = `${res.prefs.originalVolume}%`;
      if (ui.muteBtn) ui.muteBtn.textContent = Number(res.prefs.originalVolume) === 0 ? 'Unmute' : 'Mute';
    }
    if (res.prefs.translatedVolume !== undefined) {
      ui.transVol.value = String(res.prefs.translatedVolume);
      ui.transVolVal.textContent = `${res.prefs.translatedVolume}%`;
      if (ui.muteTransBtn) ui.muteTransBtn.textContent = Number(res.prefs.translatedVolume) === 0 ? 'Unmute' : 'Mute';
    }
  }
  renderState(res?.state);
}

ui.toggleBtn.addEventListener('click', async () => {
  showError('');
  if (currentState.status === 'translating' || currentState.status === 'paused') {
    const res = await chrome.runtime.sendMessage({
      type: 'STOP_TRANSLATION',
      payload: { reason: 'Stopped by user.' },
    });
    renderState(res?.state);
    return;
  }

  ui.toggleBtn.disabled = true;
  ui.toggleBtn.textContent = 'Connecting...';
  const res = await chrome.runtime.sendMessage({
    type: 'START_TRANSLATION',
    payload: {
      targetLanguage: ui.langSelect.value,
      voiceId: ui.voiceSelect.value,
      serverUrl: ui.serverSelect?.value || 'http://127.0.0.1:3000',
      originalVolume: Number(ui.origVol.value),
      translatedVolume: Number(ui.transVol.value),
    },
  });
  if (!res?.ok && res?.error) {
    showError(res.error);
  }
  renderState(res?.state);
});

ui.pauseBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'TOGGLE_PAUSE' });
  if (res?.state) renderState(res.state);
});

async function pushVolumeMix() {
  const orig = Number(ui.origVol.value);
  const trans = Number(ui.transVol.value);
  ui.origVolVal.textContent = `${orig}%`;
  ui.transVolVal.textContent = `${trans}%`;
  if (orig > 0) lastNonZeroOrig = orig;
  if (trans > 0) lastNonZeroTrans = trans;
  ui.muteBtn.textContent = orig === 0 ? 'Unmute' : 'Mute';
  if (ui.muteTransBtn) ui.muteTransBtn.textContent = trans === 0 ? 'Unmute' : 'Mute';
  await chrome.runtime.sendMessage({
    type: 'UPDATE_MIX',
    payload: { originalVolume: orig, translatedVolume: trans },
  });
}

ui.origVol.addEventListener('input', pushVolumeMix);
ui.transVol.addEventListener('input', pushVolumeMix);

ui.muteBtn.addEventListener('click', () => {
  const cur = Number(ui.origVol.value);
  ui.origVol.value = cur === 0 ? String(lastNonZeroOrig || 5) : '0';
  pushVolumeMix();
});

ui.muteTransBtn?.addEventListener('click', () => {
  const cur = Number(ui.transVol.value);
  ui.transVol.value = cur === 0 ? String(lastNonZeroTrans || 100) : '0';
  pushVolumeMix();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'session' && changes.darsvoiceSession?.newValue) {
    renderState(changes.darsvoiceSession.newValue);
  }
});

refreshPopup();
