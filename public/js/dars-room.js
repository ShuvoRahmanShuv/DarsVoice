import { describeYouTubeError, isValidYouTubeVideoId, parseYouTubeInput } from './youtube-url.js';
import { PcmPlaybackEngine } from './pcm-playback-engine.js';
import { GeminiLiveTranslateClient } from './gemini-live-client.js';
import { ModularStudioTranslateClient } from './modular-live-client.js';
import { PipelineDiagnostics } from './diagnostics.js';
import { bytesToBase64 } from './pcm-utils.js';
import {
  applyGainNodeSmooth,
  applyVolumeToYouTubePlayer,
  clampVolumePercent,
  computeDuckedGain,
  loadStoredOriginalVolumePercent,
  saveStoredOriginalVolumePercent,
  toggleMutePercent,
} from './volume-control.js';

const $ = (id) => document.getElementById(id);

const ui = {
  apiBanner: $('api-key-banner'),
  errorBanner: $('error-banner'),
  errorMessage: $('error-message'),
  dismissErrorBtn: $('dismiss-error-btn'),
  themeToggleBtn: $('theme-toggle-btn'),
  themeToggleLabel: $('theme-toggle-label'),
  themePrefRadios: document.querySelectorAll('input[name="theme-pref"]'),
  sourceBookSelect: $('source-book-select'),
  userGeminiKeyInput: $('user-gemini-key'),
  externalTtsUrlInput: $('external-tts-url'),
  autoPauseCheckbox: $('auto-pause-sync'),
  autoDuckCheckbox: $('auto-duck-toggle'),
  captureCompatNote: $('capture-compat-note'),
  captureCompatDesc: $('capture-compat-desc'),

  // Diagnostics
  diagToggleBtn: $('diagnostics-toggle-btn'),
  diagPanel: $('diagnostics-panel'),
  diagResetBtn: $('diag-reset-btn'),
  diagInput: $('diag-input'),
  diagRms: $('diag-rms'),
  diagSetup: $('diag-setup'),
  diagBytes: $('diag-bytes'),
  diagSamples: $('diag-samples'),
  diagDestRms: $('diag-dest-rms'),
  diagCtx: $('diag-ctx'),
  diagPlay: $('diag-play'),
  diagLog: $('diag-log'),

  // Lecture URL & stage
  ytForm: $('yt-url-form'),
  ytUrlInput: $('yt-url-input'),
  ytUrlHint: $('yt-url-hint'),
  channelDetectCard: $('channel-detect-card'),
  channelDetectTitle: $('channel-detect-title'),
  channelDetectDesc: $('channel-detect-desc'),
  channelDetectOpen: $('channel-detect-open'),
  channelDetectLive: $('channel-detect-live'),
  recentSessionsList: $('recent-sessions-list'),

  stageEmptyState: $('stage-empty-state'),
  stageIsolatedState: $('stage-isolated-state'),
  isolatedTitleText: $('isolated-title-text'),
  focusIsolatedBtn: $('focus-isolated-btn'),
  returnInlineBtn: $('return-inline-btn'),
  stageErrorState: $('stage-error-state'),
  ytErrorTitle: $('yt-error-title'),
  ytErrorDesc: $('yt-error-desc'),
  ytErrorOpenLink: $('yt-error-open-link'),
  mainYtPlayerWrap: $('main-yt-player-wrap'),
  loadedLectureTitle: $('loaded-lecture-title'),
  openCurrentYtLink: $('open-current-yt-link'),
  openPlayerTabBtn: $('open-player-tab-btn'),
  ytPlaybackBadge: $('yt-playback-badge'),
  playerSyncBadge: $('player-sync-badge'),
  sourceBookBadge: $('source-book-badge'),

  // Console
  modeRadios: document.querySelectorAll('input[name="translation-mode"]'),
  activeEngineSummary: $('active-engine-summary'),
  modularModeNotice: $('modular-mode-notice'),
  sourceLangSelect: $('source-language'),
  targetLangSelect: $('target-language'),
  directVoiceWrap: $('direct-voice-wrap'),
  voiceSelect: $('voice-select'),
  modularVoiceWrap: $('modular-voice-wrap'),
  modularVoiceSelect: $('modular-voice-select'),
  voicePipelineNote: $('voice-pipeline-note'),
  startStopBtn: $('start-stop-btn'),
  pauseResumeBtn: $('pause-resume-btn'),
  origVolumeSlider: $('original-volume'),
  origVolumeVal: $('original-volume-val'),
  muteOrigBtn: $('mute-original-btn'),
  transVolumeSlider: $('translated-volume'),
  transVolumeVal: $('translated-volume-val'),
  muteTransBtn: $('mute-translated-btn'),
  speedSlider: $('playback-speed'),
  speedVal: $('playback-speed-val'),
  inputMeter: $('input-meter'),
  outputMeter: $('output-meter'),
  liveWaveCanvas: $('live-waveform-canvas'),
  speakingIndicator: $('speaking-indicator'),

  // Telemetry
  networkStatusPill: $('network-status-pill'),
  mobileAndroidCard: $('mobile-android-card'),
  desktopCaptureBox: $('desktop-capture-box'),
  androidOpenAppBtn: $('android-open-app-btn'),
  androidRunSampleBtn: $('android-run-sample-btn'),
  androidHandoffDesc: $('android-handoff-desc'),
  androidInstallDialog: $('android-install-dialog'),
  androidDlgRetryBtn: $('android-dlg-retry-btn'),
  androidDlgTestBtn: $('android-dlg-test-btn'),
  androidDlgCloseBtn: $('android-dlg-close-btn'),
  openDonateBtn: $('open-donate-btn'),
  donateDialog: $('donate-dialog'),
  accountTrigger: $('account-trigger'),
  accountTriggerLabel: $('account-trigger-label'),
  accountDialog: $('account-dialog'),
  accountTierKicker: $('account-tier-kicker'),
  accountAvatarImg: $('account-avatar-img'),
  accountAvatarFallback: $('account-avatar-fallback'),
  accountDisplayName: $('account-display-name'),
  accountEmailLine: $('account-email-line'),
  accountQuotaTierPill: $('account-quota-tier-pill'),
  accountQuotaSessions: $('account-quota-sessions'),
  accountQuotaMinutes: $('account-quota-minutes'),
  accountQuotaChunks: $('account-quota-chunks'),
  accountQuotaReset: $('account-quota-reset'),
  accountStatusMsg: $('account-status-msg'),
  accountGoogleSigninBtn: $('account-google-signin-btn'),
  accountLogoutBtn: $('account-logout-btn'),
  accountDeleteBtn: $('account-delete-btn'),
  accountDeleteConfirm: $('account-delete-confirm'),
  accountDeleteInput: $('account-delete-input'),
  accountDeleteSubmit: $('account-delete-submit'),
  accountDeleteCancel: $('account-delete-cancel'),
  saveWorkSessionBtn: $('save-work-session-btn'),
  savedSessionsCount: $('saved-sessions-count'),
  savedSessionsList: $('saved-sessions-list'),
  stageJumpDemoBtn: $('stage-jump-demo-btn'),
  activeEngineBadge: $('active-engine-badge'),
  langSegBtns: document.querySelectorAll('[data-lang-btn]'),
  studioTabs: document.querySelectorAll('[data-studio-tab]'),
  studioPanels: {
    demo: $('panel-demo'),
    voices: $('panel-voices'),
    reference: $('panel-reference'),
    history: $('panel-history'),
    bookmarks: $('panel-bookmarks'),
  },
  // v2.6 Learning Experience UI
  liveTimingBadge: $('live-timing-badge'),
  saveTranscriptBtn: $('save-transcript-btn'),
  historyStoragePill: $('history-storage-pill'),
  historyRefreshBtn: $('history-refresh-btn'),
  historyDeleteAllBtn: $('history-delete-all-btn'),
  historySearchInput: $('history-search-input'),
  historySourceFilter: $('history-source-filter'),
  historyTargetFilter: $('history-target-filter'),
  historySortSelect: $('history-sort-select'),
  historyStatusLine: $('history-status-line'),
  historyList: $('history-list'),
  historyPrevBtn: $('history-prev-btn'),
  historyNextBtn: $('history-next-btn'),
  historyPageInfo: $('history-page-info'),
  historyDetailPane: $('history-detail-pane'),
  bookmarksCountPill: $('bookmarks-count-pill'),
  bookmarksRefreshBtn: $('bookmarks-refresh-btn'),
  bookmarksSearchInput: $('bookmarks-search-input'),
  bookmarksStatusLine: $('bookmarks-status-line'),
  bookmarksList: $('bookmarks-list'),
  miniStatusDot: $('mini-status-dot'),
  miniStatusTitle: $('mini-status-title'),
  miniStatusSub: $('mini-status-sub'),
  miniWaveBar: $('mini-wave-bar'),
  miniPauseBtn: $('mini-pause-btn'),
  miniMuteBtn: $('mini-mute-btn'),
  miniStopBtn: $('mini-stop-btn'),
  connectionBadge: $('connection-badge'),
  connectionDetail: $('connection-detail'),
  sessionDurationVal: $('session-duration-val'),
  syncStatusVal: $('sync-status-val'),
  latencyVal: $('latency-val'),
  tokenExpiryVal: $('token-expiry-val'),
  renewalCountVal: $('renewal-count-val'),
  quotaSessions: $('quota-sessions'),
  quotaTpm: $('quota-tpm'),
  quotaTpmBar: $('quota-tpm-bar'),
  quotaDaily: $('quota-daily'),

  // Demo & Live Test Mode
  runLiveModeABtn: $('run-live-mode-a-btn'),
  runLiveModeBBtn: $('run-live-mode-b-btn'),
  testModeOutput: $('test-mode-output'),
  demoAbBtns: document.querySelectorAll('[data-demo-track]'),
  demoVariantSelect: $('demo-variant-select'),
  demoPlayBtn: $('demo-play-btn'),
  demoTrackLabel: $('demo-current-track-label'),
  demoTimeCur: $('demo-time-cur'),
  demoTimeDur: $('demo-time-dur'),
  demoSeekSlider: $('demo-seek-slider'),
  demoWaveCanvas: $('demo-waveform-canvas'),
  demoVolSlider: $('demo-vol-slider'),
  demoMetaMode: $('demo-meta-mode'),
  demoMetaEngine: $('demo-meta-engine'),
  demoMetaLicense: $('demo-meta-license'),
  demoMetaNote: $('demo-meta-note'),
  localFileInput: $('local-audio-file'),
  localAudioPlayer: $('local-audio-player'),
  startLocalTestBtn: $('start-local-test-btn'),
  localTestStatus: $('local-test-status'),

  // Voice Studio
  voiceFilterBtns: document.querySelectorAll('[data-voice-filter]'),
  vsStyleSelect: $('vs-style-select'),
  vsSpeedSlider: $('vs-speed-slider'),
  vsSpeedVal: $('vs-speed-val'),
  vsPhraseSelect: $('vs-phrase-select'),
  vsStatusLine: $('vs-status-line'),
  voiceCardsGrid: $('voice-cards-grid'),

  // Reference panel
  safetyAlertCount: $('safety-alert-count'),
  refBookDetail: $('ref-book-detail'),
  safetyFlagsLog: $('safety-flags-log'),
  kbReferencesLog: $('kb-references-log'),
  arabicTranscriptLog: $('arabic-transcript-log'),
  translatedTranscriptLog: $('translated-transcript-log'),
  clearTranscriptBtn: $('clear-transcript-btn'),
};

const YT_STATE_NAMES = {
  [-1]: 'UNSTARTED',
  0: 'ENDED',
  1: 'PLAYING',
  2: 'PAUSED',
  3: 'BUFFERING',
  5: 'CUED',
};

const CUSTOM_PHRASES = {
  en: {
    aqidah:
      "In Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqidah, and the Sunnah of the Prophet, may Allah's peace and blessings be upon him, following the methodology of the Salaf.",
    hadith:
      'Imam al-Bukhari and Imam Muslim verified every authentic Isnad, and Shaykh al-Islam Ibn Taymiyyah clarified the principles of Ahl al-Sunnah wal-Jama\'ah.',
  },
  bn: {
    aqidah:
      'কিতাবুত তাওহীদে শাইখ আব্দুর রাজ্জাক আল-বদর তাওহীদ, শিরক, আকীদাহ এবং নবী সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের সুন্নাহ ও সালাফে সালিহীনের মানহাজ ব্যাখ্যা করেছেন।',
    hadith:
      'ইমাম বুখারী ও ইমাম মুসলিম সহীহ সনদ যাচাই করেছেন এবং শাইখুল ইসলাম ইবনু তাইমিয়্যাহ আহলুস সুন্নাহ ওয়াল-জামাআতের মূলনীতি স্পষ্ট করেছেন।',
  },
};

const state = {
  csrfToken: null,
  apiKeyConfigured: false,
  translationMode: 'direct-live', // 'direct-live' | 'modular-studio'
  liveVoices: [],
  cloudStudioVoices: [],
  localTtsVoices: [],

  ytApiReady: false,
  ytApiLoading: false,
  mainYtPlayer: null,
  mainYtReady: false,
  pendingInlineVideoId: null,
  loadedVideoId: null,
  loadedUrl: '',
  loadedTitle: '',
  usingIsolatedTab: false,
  playerWindow: null,
  playerTabReady: false,
  originalVolumePct: 5,
  lastNonZeroOrigVolume: 0.05,
  lastNonZeroTransVolume: 1.0,
  translatedMuted: false,
  ytSyncedOrigPct: null,
  ytSyncedOrigMuted: false,
  duckRestoreTimer: null,
  isTranslatorSpeaking: false,
  suppressLocalAudio: true,

  // Active capture
  captureActive: false,
  captureSourceType: null, // 'tab' | 'file' | 'demo-live' | 'tauri-loopback'
  captureStream: null,
  tauriUnlistenPcm: null,
  tauriDesktop: Boolean(typeof window !== 'undefined' && (window.__TAURI_INTERNALS__ || window.__TAURI__)),
  captureCtx: null,
  captureSourceNode: null,
  captureWorkletNode: null,
  originalMonitorGain: null,
  silentSinkGain: null,
  liveDemoAudioEl: null,
  localAudioObjectUrl: null,

  sessionDesired: false,
  pausedByUser: false,
  pausedByPlayer: false,
  sessionStartedAtMs: null,
  expireTimeIso: null,
  telemetryTimer: null,

  // Demo & Voice Studio
  demoCatalog: null,
  demoActiveTab: 'arabic',
  demoAudioEl: null,
  demoAnalyserCtx: null,
  demoAnalyser: null,
  demoSeeking: false,
  voiceFilter: 'all',
  studioAudioEl: null,
  studioObjectUrl: null,
  studioPlayingVoiceId: null,

  safetyFlagCount: 0,
  latestArabicChunk: '',
  latestTranslatedChunk: '',
  inspectTimer: null,
  auth: { authenticated: false, mode: 'guest', googleAuthConfigured: false, user: null },
  savedWorkSessions: [],
  // v2.6 Learning Experience state
  liveSegments: [],
  liveSourceBuffer: [],
  liveTranslatedBuffer: [],
  historyItems: [],
  historyTotal: 0,
  historyOffset: 0,
  historyLimit: 10,
  selectedTranscriptDetail: null,
  highlightSegmentId: null,
  bookmarksItems: [],
  bookmarksTotal: 0,
  historySearchTimer: null,
  bookmarksSearchTimer: null,
  switchStudioTabFn: null,
};

const playerChannel = new BroadcastChannel('darsvoice-player');

function getSavedTheme() {
  try {
    const v = localStorage.getItem('darsvoice-theme-v11');
    return v === 'light' || v === 'system' || v === 'dark' ? v : 'dark';
  } catch {
    return 'dark';
  }
}
function applyTheme(pref) {
  const mode = pref === 'light' || pref === 'system' ? pref : 'dark';
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = mode === 'system' ? 'light dark' : mode;
  try { localStorage.setItem('darsvoice-theme-v11', mode); } catch {}
  ui.themeToggleLabel.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
  for (const r of ui.themePrefRadios) r.checked = r.value === mode;
}

function syncSlider(slider, valueText) {
  if (!slider) return;
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 100;
  const val = Number(slider.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  slider.style.setProperty('--attr-min', String(min));
  slider.style.setProperty('--attr-max', String(max));
  slider.style.setProperty('--control-value', String(val));
  slider.style.setProperty('--slider-progress', `${pct.toFixed(1)}%`);
  if (valueText) slider.setAttribute('aria-valuetext', valueText);
}

function applyOriginalVolume(rawPct, { fromUser = true, persist = true } = {}) {
  const pct = clampVolumePercent(rawPct, state.originalVolumePct);
  state.originalVolumePct = pct;
  if (pct > 0) state.lastNonZeroOrigVolume = pct / 100;
  if (ui.origVolumeSlider) {
    ui.origVolumeSlider.value = String(pct);
    syncSlider(ui.origVolumeSlider, `${pct} percent`);
  }
  if (ui.origVolumeVal) ui.origVolumeVal.textContent = `${pct}%`;
  if (ui.muteOrigBtn) {
    ui.muteOrigBtn.textContent = pct === 0 ? 'Unmute Arabic' : 'Mute Arabic';
    ui.muteOrigBtn.setAttribute('aria-pressed', pct === 0 ? 'true' : 'false');
  }
  if (persist) {
    try { saveStoredOriginalVolumePercent(window.sessionStorage, pct); } catch {}
  }
  if (fromUser) clearTimeout(state.duckRestoreTimer);
  const g = pct / 100;
  const targetGain = state.isTranslatorSpeaking && ui.autoDuckCheckbox?.checked
    ? computeDuckedGain(g, true, true)
    : g;
  if (state.originalMonitorGain && state.captureCtx) {
    applyGainNodeSmooth(state.originalMonitorGain, state.captureCtx, fromUser ? g : targetGain, 0.02);
  }
  if (state.mainYtPlayer && state.mainYtReady && !state.usingIsolatedTab) {
    const syncRes = applyVolumeToYouTubePlayer(state.mainYtPlayer, pct);
    if (syncRes.applied) {
      state.ytSyncedOrigPct = syncRes.pct;
      state.ytSyncedOrigMuted = syncRes.muted;
    }
  }
}

function applyTranslatedVolume(rawPct) {
  const pct = clampVolumePercent(rawPct, 100);
  if (ui.transVolumeSlider) {
    ui.transVolumeSlider.value = String(pct);
    syncSlider(ui.transVolumeSlider, `${pct} percent`);
  }
  if (ui.transVolumeVal) ui.transVolumeVal.textContent = `${pct}%`;
  if (pct > 0) {
    state.lastNonZeroTransVolume = pct / 100;
    state.translatedMuted = false;
    if (ui.muteTransBtn) { ui.muteTransBtn.textContent = 'Mute Voice'; ui.muteTransBtn.setAttribute('aria-pressed', 'false'); }
    if (ui.miniMuteBtn) { ui.miniMuteBtn.textContent = 'Mute'; ui.miniMuteBtn.setAttribute('aria-pressed', 'false'); }
  }
  playback.setVolume(pct / 100);
  playback.setMuted(state.translatedMuted);
  modularClient.setVolume(pct / 100);
  modularClient.setMuted(state.translatedMuted);
  if (state.tauriDesktop && window.__TAURI__?.core?.invoke) {
    window.__TAURI__.core.invoke('set_playback_volume', { volume: state.translatedMuted ? 0 : pct / 100 }).catch(() => {});
  }
  if (state.studioAudioEl) state.studioAudioEl.volume = state.translatedMuted ? 0 : pct / 100;
}

function apiUrl(pathname) {
  const base = window.DARSVOICE_API_BASE || '';
  return pathname.startsWith('http') ? pathname : `${base}${pathname}`;
}

async function apiJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const method = (options.method || 'GET').toUpperCase();
  if (state.csrfToken && method !== 'GET' && method !== 'HEAD') {
    headers['x-darsvoice-csrf'] = state.csrfToken;
  }
  const userKey = ui.userGeminiKeyInput?.value?.trim();
  if (userKey && method !== 'GET' && method !== 'HEAD') {
    headers['x-user-gemini-key'] = userKey;
  }
  const res = await fetch(apiUrl(url), { ...options, credentials: 'include', headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = data.code || 'HTTP_ERROR';
    throw err;
  }
  return data;
}

function showError(msg) {
  ui.errorMessage.textContent = msg;
  ui.errorBanner.hidden = false;
}
function clearError() {
  ui.errorBanner.hidden = true;
  ui.errorMessage.textContent = '';
}
function fmtClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function fmtDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* ==========================================================================
   End-to-End Real Audio Pipeline Diagnostics
   ========================================================================== */
const diagnostics = new PipelineDiagnostics({
  reportRemote: async (type, detail, meta) => {
    if (!state.csrfToken) return;
    await apiJson('/api/diagnostics/event', {
      method: 'POST',
      body: JSON.stringify({ type, detail, meta }),
    });
  },
  onSilenceDetected: (msg) => {
    showError(msg);
  },
  onUpdate: (snap) => {
    ui.diagInput.textContent = `${snap.inputFramesReceived} / ${snap.inputDurationSec.toFixed(1)}s`;
    ui.diagRms.textContent = snap.inputPeakRms.toFixed(4);
    ui.diagSetup.textContent = `${snap.apiAccepted ? 'Yes' : 'No'} / ${snap.wsSetupCompleted ? 'Yes' : 'No'}`;
    ui.diagBytes.textContent =
      snap.outputAudioBytes >= 1024
        ? `${(snap.outputAudioBytes / 1024).toFixed(1)} KB`
        : `${snap.outputAudioBytes} B`;
    if (ui.diagSamples) {
      ui.diagSamples.textContent = `${(snap.decodedSampleCount || 0).toLocaleString()} / ${(snap.returnedAudioDurationSec || 0).toFixed(1)}s`;
    }
    if (ui.diagDestRms) {
      ui.diagDestRms.textContent = `${(snap.outputDestinationPeakRms || 0).toFixed(4)}`;
    }
    ui.diagCtx.textContent = snap.audioContextState;
    ui.diagPlay.textContent = `${snap.playbackStartedCount} / ${snap.playbackCompletedCount}`;

    if (snap.events.length > 0) {
      ui.diagLog.innerHTML = '';
      for (const ev of snap.events.slice(-14).reverse()) {
        const div = document.createElement('div');
        div.textContent = `[${ev.ts}] ${ev.type}: ${ev.detail}`;
        ui.diagLog.appendChild(div);
      }
    }
  },
});

/* ==========================================================================
   Reference Panel & Safety Gate Display
   ========================================================================== */
function updateSourceBookDisplay(bookInfo) {
  if (bookInfo && bookInfo.identified && bookInfo.englishTitle) {
    ui.sourceBookBadge.dataset.identified = 'true';
    ui.sourceBookBadge.textContent = `Book: ${bookInfo.englishTitle}`;
    ui.refBookDetail.textContent = `Identified source book: ${bookInfo.englishTitle} (${bookInfo.arabicTitle || ''}) — prioritized in KB retrieval.`;
  } else {
    ui.sourceBookBadge.dataset.identified = 'false';
    ui.sourceBookBadge.textContent = 'Book: Auto-detect';
    ui.refBookDetail.textContent = 'Source book: Not identified yet.';
  }
}

function renderKbHits(hits) {
  if (!Array.isArray(hits) || hits.length === 0) return;
  ui.kbReferencesLog.innerHTML = '';
  for (const hit of hits.slice(0, 6)) {
    const div = document.createElement('div');
    div.className = 'kb-ref-item';
    const ar = document.createElement('span');
    ar.lang = 'ar';
    ar.dir = 'rtl';
    ar.textContent = hit.arabic || '';
    const en = document.createElement('strong');
    en.textContent = ` ${hit.english || ''}`;
    const bn = document.createElement('span');
    bn.lang = 'bn';
    bn.textContent = hit.bengali ? ` · ${hit.bengali}` : '';
    const src = document.createElement('div');
    src.className = 'field-hint';
    src.textContent = `[${hit.kind}] ${hit.source || ''}`;
    div.append(ar, en, bn, src);
    ui.kbReferencesLog.appendChild(div);
  }
}

function renderSafetyFlags(safety) {
  if (!safety || !Array.isArray(safety.flags) || safety.flags.length === 0) return;
  if (state.safetyFlagCount === 0) ui.safetyFlagsLog.innerHTML = '';
  for (const flag of safety.flags) {
    state.safetyFlagCount += 1;
    const div = document.createElement('div');
    div.className = 'safety-item';
    div.dataset.severity = flag.severity || 'warning';
    div.textContent = `[${(flag.severity || 'review').toUpperCase()}] ${flag.detail}`;
    ui.safetyFlagsLog.prepend(div);
  }
  ui.safetyAlertCount.textContent = `${state.safetyFlagCount} flag${state.safetyFlagCount === 1 ? '' : 's'}`;
  ui.safetyAlertCount.hidden = false;
}

function appendTranscript(targetEl, text, langCode) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const p = document.createElement('p');
  p.textContent = clean;
  if (langCode) p.lang = langCode;
  targetEl.appendChild(p);
  while (targetEl.children.length > 80) targetEl.removeChild(targetEl.firstChild);
  targetEl.scrollTop = targetEl.scrollHeight;
}

function scheduleKbAndSafetyInspection() {
  if (state.inspectTimer) return;
  state.inspectTimer = setTimeout(async () => {
    state.inspectTimer = null;
    if (!state.latestArabicChunk && !state.latestTranslatedChunk) return;
    try {
      const res = await apiJson('/api/kb/inspect', {
        method: 'POST',
        body: JSON.stringify({
          sourceText: state.latestArabicChunk,
          arabic: state.latestArabicChunk,
          sourceLanguage: ui.sourceLangSelect?.value || 'ar',
          translation: state.latestTranslatedChunk,
          targetLanguage: ui.targetLangSelect.value,
          lectureTitle: state.loadedTitle || ui.ytUrlInput.value.trim(),
          activeBookId: ui.sourceBookSelect.value || null,
        }),
      });
      if (res.sourceBook?.identified) updateSourceBookDisplay(res.sourceBook);
      renderKbHits(res.references);
      renderSafetyFlags(res.safety);
    } catch {}
  }, 1200);
}

/* ==========================================================================
   Mode A (Direct Gemini Live) & Mode B (Modular Open-Weight Male TTS)
   ========================================================================== */
function setConnectionUi(status, detail) {
  ui.connectionBadge.dataset.state = status;
  const labels = {
    idle: 'Idle',
    connecting: 'Connecting',
    waiting: 'Waiting Audio',
    buffering: 'Translating',
    live: 'Live Voice',
    reconnecting: 'Reconnecting',
    paused: 'Paused',
    error: 'Error',
  };
  ui.connectionBadge.textContent = labels[status] || status;
  ui.connectionDetail.textContent = detail || '';
  if (ui.miniStatusDot) ui.miniStatusDot.dataset.state = status;
  if (ui.miniStatusTitle) ui.miniStatusTitle.textContent = labels[status] || status;
  if (ui.miniStatusSub) {
    const langLbl = ui.targetLangSelect.value === 'bn' ? 'বাংলা' : 'EN';
    const engineLbl = state.translationMode === 'modular-studio' ? (ui.modularVoiceSelect.value || 'Male TTS') : (ui.voiceSelect.value || 'Male');
    ui.miniStatusSub.textContent = `${langLbl} · ${engineLbl}`;
  }
}

function updateQuotaUi(quota) {
  if (!quota) return;
  ui.quotaSessions.textContent = `${quota.activeSessions}/${quota.maxConcurrentSessions} active`;
  if (quota.freeTierTpmLimit) {
    ui.quotaTpm.textContent = `${(quota.rollingTpm || 0).toLocaleString()} / ${quota.freeTierTpmLimit.toLocaleString()} TPM`;
    ui.quotaTpmBar.value = Math.min(quota.freeTierTpmLimit, quota.rollingTpm || 0);
    ui.quotaTpmBar.max = quota.freeTierTpmLimit;
  }
  ui.quotaDaily.textContent = `${quota.dailyMinutesUsed} / ${quota.dailyMinutesLimit} min`;
  const acct = quota.account || (quota.accountTier ? quota : null);
  if (acct && ui.accountQuotaSessions) {
    ui.accountQuotaTierPill.textContent = acct.accountTier === 'google' ? 'Google Free Tier' : 'Guest Tier';
    ui.accountQuotaSessions.textContent = `${acct.sessionsStartedToday ?? 0} / ${acct.dailySessionLimit ?? '—'}`;
    ui.accountQuotaMinutes.textContent = `${acct.dailyMinutesUsed ?? 0} / ${acct.dailyMinutesLimit ?? '—'} min`;
    ui.accountQuotaChunks.textContent = `${acct.modularChunksToday ?? 0} / ${acct.dailyChunksLimit ?? '—'}`;
    if (acct.nextResetUtc && ui.accountQuotaReset) {
      ui.accountQuotaReset.textContent = `Resets daily at 00:00 UTC (${acct.nextResetUtc.slice(0, 10)}). Zero subscriptions or payment cards.`;
    }
  }
}

function safeAvatarSrc(raw) {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function renderAccountUi(authInfo, quota) {
  state.auth = authInfo || { authenticated: false, mode: 'guest', googleAuthConfigured: false, user: null };
  const user = state.auth.user;
  const isGoogle = Boolean(state.auth.authenticated && user && user.role === 'google');
  const label = isGoogle ? (user.displayName || 'Account').slice(0, 20) : 'Guest';

  if (ui.accountTriggerLabel) ui.accountTriggerLabel.textContent = label;
  if (ui.accountTierKicker) {
    ui.accountTierKicker.textContent = isGoogle ? 'Signed in with Google · Free Forever' : 'Guest Mode · Free Forever';
  }
  if (ui.accountDisplayName) ui.accountDisplayName.textContent = isGoogle ? (user.displayName || 'DarsVoice User') : 'Guest Session';
  if (ui.accountEmailLine) {
    ui.accountEmailLine.textContent = isGoogle
      ? (user.email || 'Verified Google account')
      : 'Anonymous server-managed guest session (saved sessions upgrade automatically on sign-in).';
  }
  const avatar = isGoogle ? safeAvatarSrc(user?.avatarUrl) : '';
  if (ui.accountAvatarImg && ui.accountAvatarFallback) {
    if (avatar) {
      ui.accountAvatarImg.src = avatar;
      ui.accountAvatarImg.hidden = false;
      ui.accountAvatarFallback.hidden = true;
    } else {
      ui.accountAvatarImg.hidden = true;
      ui.accountAvatarImg.src = '';
      ui.accountAvatarFallback.hidden = false;
      ui.accountAvatarFallback.textContent = label.charAt(0).toUpperCase() || 'G';
    }
  }
  if (ui.accountGoogleSigninBtn) {
    ui.accountGoogleSigninBtn.hidden = isGoogle || !state.auth.googleAuthConfigured;
    const base = apiUrl('/api/auth/google/start');
    ui.accountGoogleSigninBtn.href = `${base}?returnTo=${encodeURIComponent('/dars-room')}`;
    ui.accountGoogleSigninBtn.setAttribute('aria-disabled', state.auth.googleAuthConfigured ? 'false' : 'true');
  }
  if (ui.accountLogoutBtn) ui.accountLogoutBtn.hidden = !isGoogle;
  if (ui.accountDeleteBtn) ui.accountDeleteBtn.hidden = !isGoogle;
  if (ui.accountStatusMsg && !isGoogle && !state.auth.googleAuthConfigured) {
    ui.accountStatusMsg.textContent = 'Google Sign-In is temporarily unavailable. Full Guest Mode (saved work sessions, transcript history, bookmarks, and SRT export) is active.';
  } else if (ui.accountStatusMsg && isGoogle) {
    ui.accountStatusMsg.textContent = '';
  }
  if (quota) updateQuotaUi(quota);
}

function renderSavedWorkSessions(list) {
  state.savedWorkSessions = Array.isArray(list) ? list : [];
  if (ui.savedSessionsCount) ui.savedSessionsCount.textContent = String(state.savedWorkSessions.length);
  if (!ui.savedSessionsList) return;
  ui.savedSessionsList.innerHTML = '';
  if (state.savedWorkSessions.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'field-hint';
    empty.style.margin = '0';
    empty.textContent = 'Save the current lecture link, language, mode, and male voice to reopen anytime.';
    ui.savedSessionsList.appendChild(empty);
    return;
  }
  for (const ws of state.savedWorkSessions) {
    const chip = document.createElement('div');
    chip.className = 'saved-session-chip';

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'saved-session-open';
    openBtn.textContent = `${ws.title} (${(ws.targetLanguage || 'en').toUpperCase()})`;
    openBtn.title = `Reopen ${ws.title}`;
    openBtn.addEventListener('click', () => {
      if (ws.sourceLanguage && ui.sourceLangSelect) ui.sourceLangSelect.value = ws.sourceLanguage;
      if (ws.targetLanguage && ui.targetLangSelect) {
        ui.targetLangSelect.value = ws.targetLanguage;
        ui.targetLangSelect.dispatchEvent(new Event('change'));
      }
      if (ws.translationMode) {
        for (const r of ui.modeRadios) r.checked = r.value === ws.translationMode;
        state.translationMode = ws.translationMode;
      }
      if (ws.activeBookId !== undefined && ui.sourceBookSelect) {
        ui.sourceBookSelect.value = ws.activeBookId || '';
      }
      if (ws.speed && ui.speedSlider) {
        ui.speedSlider.value = String(Math.round(Number(ws.speed) * 100));
        syncSlider(ui.speedSlider, `${Number(ws.speed).toFixed(2)} times`);
      }
      if (ws.videoId && isValidYouTubeVideoId(ws.videoId)) {
        ui.ytUrlInput.value = `https://www.youtube.com/watch?v=${ws.videoId}`;
        ui.ytForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      } else if (ws.sourceUrl) {
        ui.ytUrlInput.value = ws.sourceUrl;
        ui.ytForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    });

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'saved-session-act';
    renameBtn.dataset.act = 'rename';
    renameBtn.title = 'Rename saved session';
    renameBtn.textContent = 'Rename';
    renameBtn.addEventListener('click', async () => {
      const next = window.prompt('Rename saved work session:', ws.title);
      if (!next || !next.trim() || next.trim() === ws.title) return;
      try {
        await apiJson(`/api/work-sessions/${encodeURIComponent(ws.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: next.trim() }),
        });
        await refreshSavedWorkSessions();
      } catch (err) {
        showError(`Could not rename session: ${err.message}`);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'saved-session-act';
    delBtn.dataset.act = 'delete';
    delBtn.title = 'Delete saved session';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      try {
        await apiJson(`/api/work-sessions/${encodeURIComponent(ws.id)}`, { method: 'DELETE' });
        await refreshSavedWorkSessions();
      } catch (err) {
        showError(`Could not delete session: ${err.message}`);
      }
    });

    chip.append(openBtn, renameBtn, delBtn);
    ui.savedSessionsList.appendChild(chip);
  }
}

async function refreshSavedWorkSessions() {
  try {
    const data = await apiJson('/api/work-sessions');
    renderSavedWorkSessions(data.sessions || []);
  } catch {}
}

async function ensureGuestAndAccount() {
  try {
    const me = await apiJson('/api/auth/me');
    if (!me.user && state.csrfToken) {
      const provisioned = await apiJson('/api/auth/guest', { method: 'POST', body: '{}' });
      renderAccountUi(provisioned.auth, provisioned.quota);
    } else {
      renderAccountUi(me.auth, me.quota);
    }
    await Promise.all([
      refreshSavedWorkSessions(),
      refreshHistory({ keepDetail: false }),
      refreshBookmarks(),
    ]);
  } catch {}
}

/* ==========================================================================
   v2.6 Learning Experience: Live Segments, History, Bookmarks & Honest SRT
   (Strictly createElement + textContent — zero innerHTML on user text!)
   ========================================================================== */
function formatMsClock(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateLiveTranscriptBadge() {
  const hasSegs = state.liveSegments.length > 0;
  const hasText = hasSegs || state.liveSourceBuffer.length > 0 || state.liveTranslatedBuffer.length > 0;
  if (ui.saveTranscriptBtn) ui.saveTranscriptBtn.disabled = !hasText;
  if (!ui.liveTimingBadge) return;
  if (!hasText) {
    ui.liveTimingBadge.dataset.verified = 'false';
    ui.liveTimingBadge.textContent = 'No live segments yet';
    return;
  }
  const allTimed = hasSegs && state.liveSegments.every((s) => s.timingVerified);
  ui.liveTimingBadge.dataset.verified = allTimed ? 'true' : 'false';
  ui.liveTimingBadge.textContent = allTimed
    ? `${state.liveSegments.length} timed segments (SRT ready)`
    : `${state.liveSegments.length} untimed segment${state.liveSegments.length === 1 ? '' : 's'} (no SRT clock)`;
}

function recordLiveSegment({ sourceText = '', translatedText = '', timing = null }) {
  const src = String(sourceText || '').trim();
  const tgt = String(translatedText || '').trim();
  if (!src && !tgt) return;
  if (src) state.liveSourceBuffer.push(src);
  if (tgt) state.liveTranslatedBuffer.push(tgt);
  const isTimed = Boolean(
    timing &&
    timing.timingVerified === true &&
    Number.isInteger(timing.startMs) &&
    Number.isInteger(timing.endMs) &&
    timing.endMs > timing.startMs
  );
  state.liveSegments.push({
    seq: state.liveSegments.length,
    startMs: isTimed ? timing.startMs : null,
    endMs: isTimed ? timing.endMs : null,
    sourceText: src,
    translatedText: tgt,
    timingVerified: isTimed,
  });
  updateLiveTranscriptBadge();
}

function resetLiveSegments() {
  state.liveSegments = [];
  state.liveSourceBuffer = [];
  state.liveTranslatedBuffer = [];
  updateLiveTranscriptBadge();
}

async function saveCurrentTranscriptToHistory() {
  if (!state.liveSegments.length && !state.liveSourceBuffer.length && !state.liveTranslatedBuffer.length) {
    showError('No live transcript text has been captured yet to save.');
    return;
  }
  const defaultTitle = state.loadedTitle || (state.loadedVideoId ? `Lecture ${state.loadedVideoId}` : `Dars Transcript ${new Date().toISOString().slice(0, 10)}`);
  const title = (window.prompt('Title for this saved transcript:', defaultTitle) || '').trim();
  if (!title) return;
  try {
    await apiJson('/api/transcripts', {
      method: 'POST',
      body: JSON.stringify({
        title,
        videoId: state.loadedVideoId || null,
        sourceUrl: state.loadedUrl || null,
        sourceLanguage: ui.sourceLangSelect?.value || 'ar',
        targetLanguage: ui.targetLangSelect?.value || 'en',
        translationMode: state.translationMode || 'direct-live',
        sourceTranscript: state.liveSourceBuffer.join('\n'),
        translatedTranscript: state.liveTranslatedBuffer.join('\n'),
        segments: state.liveSegments,
      }),
    });
    if (ui.historyStatusLine) ui.historyStatusLine.textContent = `Saved "${title}" to Transcript History.`;
    await refreshHistory({ keepDetail: true });
    state.switchStudioTabFn?.('history');
  } catch (err) {
    showError(`Could not save transcript: ${err.message}`);
  }
}

async function refreshHistory({ keepDetail = true } = {}) {
  if (!ui.historyList) return;
  try {
    const qp = new URLSearchParams({
      limit: String(state.historyLimit),
      offset: String(state.historyOffset),
      sourceLang: ui.historySourceFilter?.value || 'all',
      targetLang: ui.historyTargetFilter?.value || 'all',
      sort: ui.historySortSelect?.value || 'newest',
    });
    const q = (ui.historySearchInput?.value || '').trim();
    if (q) qp.set('q', q);

    const data = await apiJson(`/api/transcripts?${qp.toString()}`);
    state.historyItems = Array.isArray(data.transcripts) ? data.transcripts : [];
    state.historyTotal = Number(data.total || 0);

    const cap = data.limits?.maxTranscripts;
    const ret = data.limits?.retentionDays;
    if (ui.historyStoragePill) {
      ui.historyStoragePill.textContent = cap
        ? `${state.historyTotal} / ${cap}${ret ? ` · ${ret}d guest` : ''}`
        : `${state.historyTotal} saved`;
    }
    const pageNum = Math.floor(state.historyOffset / state.historyLimit) + 1;
    const totalPages = Math.max(1, Math.ceil(state.historyTotal / state.historyLimit));
    if (ui.historyPageInfo) ui.historyPageInfo.textContent = `Page ${pageNum} / ${totalPages}`;
    if (ui.historyPrevBtn) ui.historyPrevBtn.disabled = state.historyOffset <= 0;
    if (ui.historyNextBtn) ui.historyNextBtn.disabled = !data.hasMore;

    renderHistoryList();
    if (!keepDetail) {
      state.selectedTranscriptDetail = null;
      renderHistoryDetailEmpty();
    }
  } catch (err) {
    if (ui.historyStatusLine) ui.historyStatusLine.textContent = `Could not load history: ${err.message}`;
  }
}

function renderHistoryList() {
  if (!ui.historyList) return;
  ui.historyList.textContent = '';
  if (state.historyItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No matching transcripts found. Run a lecture translation and click "Save to History" under Scholarly Reference.';
    ui.historyList.appendChild(empty);
    return;
  }
  const activeId = state.selectedTranscriptDetail?.transcript?.id || null;
  for (const item of state.historyItems) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `history-item-card${item.id === activeId ? ' is-selected' : ''}`;
    card.dataset.transcriptId = item.id;

    const top = document.createElement('div');
    top.className = 'history-item-top';
    const titleEl = document.createElement('strong');
    titleEl.textContent = item.title;
    const timingBadge = document.createElement('span');
    timingBadge.className = 'pill pill-state';
    timingBadge.dataset.verified = item.timingVerified ? 'true' : 'false';
    timingBadge.textContent = item.timingVerified ? 'SRT Ready' : 'Untimed';
    top.append(titleEl, timingBadge);

    const meta = document.createElement('div');
    meta.className = 'history-item-meta';
    const dateStr = new Date(item.createdAtMs).toISOString().slice(0, 10);
    meta.textContent = `${String(item.sourceLanguage).toUpperCase()} → ${String(item.targetLanguage).toUpperCase()} · ${dateStr} · ${item.segmentCount} seg`;

    const preview = document.createElement('p');
    preview.className = 'history-item-preview';
    preview.textContent = item.translatedPreview || item.sourcePreview || '';

    card.append(top, meta, preview);
    card.addEventListener('click', () => openTranscriptDetail(item.id));
    ui.historyList.appendChild(card);
  }
}

function renderHistoryDetailEmpty(msg) {
  if (!ui.historyDetailPane) return;
  ui.historyDetailPane.textContent = '';
  const p = document.createElement('p');
  p.className = 'empty-note';
  p.textContent = msg || 'Select a saved transcript to view the separated original source, translation, segment timings, bookmarks, and SRT export options.';
  ui.historyDetailPane.appendChild(p);
}

async function openTranscriptDetail(transcriptId, highlightSegmentId = null) {
  if (!transcriptId) return;
  state.highlightSegmentId = highlightSegmentId;
  try {
    const detail = await apiJson(`/api/transcripts/${encodeURIComponent(transcriptId)}`);
    state.selectedTranscriptDetail = detail;
    renderHistoryList();
    renderHistoryDetail(detail);
    if (highlightSegmentId) {
      const targetEl = ui.historyDetailPane?.querySelector(`[data-segment-id="${CSS.escape(highlightSegmentId)}"]`);
      targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } catch (err) {
    renderHistoryDetailEmpty(`Could not open transcript: ${err.message}`);
  }
}

async function triggerSrtDownload(transcriptId, lang) {
  try {
    const res = await fetch(apiUrl(`/api/transcripts/${encodeURIComponent(transcriptId)}/srt?lang=${encodeURIComponent(lang)}`), {
      credentials: 'include',
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `SRT export failed (HTTP ${res.status})`);
    }
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="([^"]+)"/);
    const filename = m ? m[1] : `darsvoice-${lang}.srt`;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    if (ui.historyStatusLine) ui.historyStatusLine.textContent = `Downloaded ${filename} (UTF-8 SRT).`;
  } catch (err) {
    showError(err.message);
  }
}

async function createBookmarkFromUi(payload) {
  try {
    await apiJson('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (ui.historyStatusLine) ui.historyStatusLine.textContent = `Bookmarked "${payload.title}".`;
    await refreshBookmarks();
    if (state.selectedTranscriptDetail?.transcript?.id === payload.transcriptId) {
      await openTranscriptDetail(payload.transcriptId);
    }
  } catch (err) {
    showError(`Could not create bookmark: ${err.message}`);
  }
}

function renderHistoryDetail(detail) {
  if (!ui.historyDetailPane || !detail?.transcript) return;
  const tr = detail.transcript;
  const segs = Array.isArray(detail.segments) ? detail.segments : [];
  ui.historyDetailPane.textContent = '';

  const head = document.createElement('div');
  head.className = 'history-detail-head';
  const hWrap = document.createElement('div');
  const h3 = document.createElement('h3');
  h3.textContent = tr.title;
  const metaP = document.createElement('p');
  metaP.className = 'field-hint';
  metaP.style.margin = '0.2rem 0 0';
  metaP.textContent = `${String(tr.sourceLanguage).toUpperCase()} → ${String(tr.targetLanguage).toUpperCase()} · ${tr.translationMode} · ${new Date(tr.createdAtMs).toLocaleString()}${tr.timingVerified ? ` · ${formatMsClock(tr.durationMs)} timed` : ' · No verified subtitle timestamps'}`;
  hWrap.append(h3, metaP);

  const actRow = document.createElement('div');
  actRow.className = 'history-action-row';

  const makeSrtBtn = (label, langCode) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-xs';
    btn.textContent = label;
    btn.disabled = !tr.timingVerified;
    btn.title = tr.timingVerified
      ? `Download UTF-8 ${langCode.toUpperCase()} .srt subtitles`
      : 'SRT export disabled: accurate audio segment timestamps are unavailable for this transcript.';
    btn.addEventListener('click', () => triggerSrtDownload(tr.id, langCode));
    return btn;
  };

  actRow.append(makeSrtBtn(`Export ${tr.targetLanguage.toUpperCase()} .srt`, tr.targetLanguage));
  actRow.append(makeSrtBtn('Export Source .srt', 'source'));

  const bmFullBtn = document.createElement('button');
  bmFullBtn.type = 'button';
  bmFullBtn.className = 'btn btn-gold btn-xs';
  bmFullBtn.textContent = 'Bookmark Transcript';
  bmFullBtn.addEventListener('click', () => {
    const t = (window.prompt('Bookmark title:', tr.title) || '').trim();
    if (!t) return;
    createBookmarkFromUi({
      transcriptId: tr.id,
      bookmarkKind: 'transcript',
      title: t,
      excerptText: (tr.translatedTranscript || tr.sourceTranscript || '').slice(0, 260),
    });
  });

  const bmPassageBtn = document.createElement('button');
  bmPassageBtn.type = 'button';
  bmPassageBtn.className = 'btn btn-secondary btn-xs';
  bmPassageBtn.textContent = 'Bookmark Passage';
  bmPassageBtn.addEventListener('click', () => {
    const sel = String(window.getSelection?.() || '').trim();
    const excerpt = (sel || window.prompt('Paste or type the passage to bookmark:') || '').trim();
    if (!excerpt) return;
    const t = (window.prompt('Bookmark title:', excerpt.slice(0, 60)) || '').trim();
    if (!t) return;
    createBookmarkFromUi({
      transcriptId: tr.id,
      bookmarkKind: 'passage',
      title: t,
      excerptText: excerpt.slice(0, 800),
    });
  });

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn btn-ghost btn-xs';
  delBtn.style.color = 'var(--danger)';
  delBtn.textContent = 'Delete';
  delBtn.addEventListener('click', async () => {
    if (!window.confirm(`Delete "${tr.title}" and all bookmarks attached to it?`)) return;
    try {
      const out = await apiJson(`/api/transcripts/${encodeURIComponent(tr.id)}`, { method: 'DELETE' });
      if (ui.historyStatusLine) {
        ui.historyStatusLine.textContent = `Deleted transcript (removed ${out.deletedBookmarks || 0} linked bookmark${out.deletedBookmarks === 1 ? '' : 's'}).`;
      }
      state.selectedTranscriptDetail = null;
      await Promise.all([refreshHistory({ keepDetail: false }), refreshBookmarks()]);
    } catch (err) {
      showError(`Delete failed: ${err.message}`);
    }
  });

  actRow.append(bmFullBtn, bmPassageBtn, delBtn);
  head.append(hWrap, actRow);
  ui.historyDetailPane.appendChild(head);

  if (!tr.timingVerified) {
    const warn = document.createElement('p');
    warn.className = 'inline-notice';
    warn.textContent = 'SRT export is disabled for this record because accurate audio segment timestamps are unavailable. Record sessions with Studio Male TTS (Mode B) to capture verified chunk timings.';
    ui.historyDetailPane.appendChild(warn);
  }

  // Strictly separated Original vs Translated panels
  const split = document.createElement('div');
  split.className = 'transcript-grid';
  const origCard = document.createElement('div');
  origCard.className = 'ref-card';
  const origLbl = document.createElement('p');
  origLbl.className = 'mini-label';
  origLbl.textContent = `Original Source (${String(tr.sourceLanguage).toUpperCase()})`;
  const origText = document.createElement('div');
  origText.className = 'transcript-pane';
  if (tr.sourceLanguage === 'ar') origText.dir = 'rtl';
  origText.lang = tr.sourceLanguage === 'auto' ? 'ar' : tr.sourceLanguage;
  origText.textContent = tr.sourceTranscript || '—';
  origCard.append(origLbl, origText);

  const transCard = document.createElement('div');
  transCard.className = 'ref-card';
  const transLbl = document.createElement('p');
  transLbl.className = 'mini-label';
  transLbl.textContent = `Translated Text (${String(tr.targetLanguage).toUpperCase()})`;
  const transText = document.createElement('div');
  transText.className = 'transcript-pane';
  transText.lang = tr.targetLanguage;
  transText.textContent = tr.translatedTranscript || '—';
  transCard.append(transLbl, transText);
  split.append(origCard, transCard);
  ui.historyDetailPane.appendChild(split);

  if (segs.length > 0) {
    const segTitle = document.createElement('h4');
    segTitle.className = 'mini-kicker';
    segTitle.style.margin = '1rem 0 0.5rem';
    segTitle.textContent = `Segments (${segs.length})`;
    ui.historyDetailPane.appendChild(segTitle);

    const segList = document.createElement('div');
    segList.className = 'segment-cards-list';
    for (const seg of segs) {
      const sc = document.createElement('div');
      sc.className = `segment-card${state.highlightSegmentId === seg.id ? ' is-highlighted' : ''}`;
      sc.dataset.segmentId = seg.id;

      const sTop = document.createElement('div');
      sTop.className = 'segment-card-top';
      const tsLabel = document.createElement('span');
      tsLabel.className = 'pill pill-state num-val';
      tsLabel.textContent = seg.timingVerified ? `${formatMsClock(seg.startMs)} – ${formatMsClock(seg.endMs)}` : `Seg #${seg.seq + 1} · Untimed`;

      const sActs = document.createElement('div');
      sActs.style.display = 'flex';
      sActs.style.gap = '0.35rem';
      const bmSegBtn = document.createElement('button');
      bmSegBtn.type = 'button';
      bmSegBtn.className = 'btn btn-ghost btn-xs';
      bmSegBtn.textContent = 'Bookmark Seg';
      bmSegBtn.addEventListener('click', () => {
        const defaultT = seg.timingVerified ? `Segment at ${formatMsClock(seg.startMs)}` : `Segment #${seg.seq + 1}`;
        const t = (window.prompt('Bookmark title:', defaultT) || '').trim();
        if (!t) return;
        createBookmarkFromUi({
          transcriptId: tr.id,
          segmentId: seg.id,
          bookmarkKind: 'segment',
          title: t,
          excerptText: (seg.translatedText || seg.sourceText || '').slice(0, 400),
          timestampMs: seg.timingVerified ? seg.startMs : null,
        });
      });
      sActs.appendChild(bmSegBtn);
      if (seg.timingVerified) {
        const bmTsBtn = document.createElement('button');
        bmTsBtn.type = 'button';
        bmTsBtn.className = 'btn btn-ghost btn-xs';
        bmTsBtn.textContent = `Pin ${formatMsClock(seg.startMs)}`;
        bmTsBtn.addEventListener('click', () => {
          const t = (window.prompt('Timestamp bookmark title:', `${tr.title} @ ${formatMsClock(seg.startMs)}`) || '').trim();
          if (!t) return;
          createBookmarkFromUi({
            transcriptId: tr.id,
            segmentId: seg.id,
            bookmarkKind: 'timestamp',
            title: t,
            excerptText: (seg.translatedText || seg.sourceText || '').slice(0, 300),
            timestampMs: seg.startMs,
          });
        });
        sActs.appendChild(bmTsBtn);
      }
      sTop.append(tsLabel, sActs);

      const sOrig = document.createElement('p');
      sOrig.className = 'segment-src';
      if (tr.sourceLanguage === 'ar') sOrig.dir = 'rtl';
      sOrig.lang = tr.sourceLanguage === 'auto' ? 'ar' : tr.sourceLanguage;
      sOrig.textContent = seg.sourceText || '—';

      const sTgt = document.createElement('p');
      sTgt.className = 'segment-tgt';
      sTgt.lang = tr.targetLanguage;
      sTgt.textContent = seg.translatedText || '—';

      sc.append(sTop, sOrig, sTgt);
      segList.appendChild(sc);
    }
    ui.historyDetailPane.appendChild(segList);
  }
}

async function refreshBookmarks() {
  if (!ui.bookmarksList) return;
  try {
    const qp = new URLSearchParams({ limit: '100', offset: '0' });
    const q = (ui.bookmarksSearchInput?.value || '').trim();
    if (q) qp.set('q', q);
    const data = await apiJson(`/api/bookmarks?${qp.toString()}`);
    state.bookmarksItems = Array.isArray(data.bookmarks) ? data.bookmarks : [];
    state.bookmarksTotal = Number(data.total || 0);
    if (ui.bookmarksCountPill) ui.bookmarksCountPill.textContent = `${state.bookmarksTotal} bookmark${state.bookmarksTotal === 1 ? '' : 's'}`;
    renderBookmarksList();
  } catch (err) {
    if (ui.bookmarksStatusLine) ui.bookmarksStatusLine.textContent = `Could not load bookmarks: ${err.message}`;
  }
}

function renderBookmarksList() {
  if (!ui.bookmarksList) return;
  ui.bookmarksList.textContent = '';
  if (state.bookmarksItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-note';
    empty.textContent = 'No bookmarks found. Open any transcript in History to save a transcript, segment, timestamp, or passage bookmark.';
    ui.bookmarksList.appendChild(empty);
    return;
  }
  for (const bm of state.bookmarksItems) {
    const card = document.createElement('article');
    card.className = 'bookmark-card';

    const top = document.createElement('div');
    top.className = 'bookmark-card-top';
    const titleEl = document.createElement('strong');
    titleEl.textContent = bm.title;
    const badge = document.createElement('span');
    badge.className = 'pill pill-gold';
    badge.textContent = bm.timestampMs !== null ? `${bm.bookmarkKind} · ${formatMsClock(bm.timestampMs)}` : bm.bookmarkKind;
    top.append(titleEl, badge);

    const meta = document.createElement('p');
    meta.className = 'field-hint';
    meta.style.margin = '0.2rem 0';
    meta.textContent = `${bm.transcriptTitle || 'Saved Transcript'} · ${new Date(bm.createdAtMs).toISOString().slice(0, 10)}`;

    card.append(top, meta);

    if (bm.excerptText) {
      const ex = document.createElement('blockquote');
      ex.className = 'bookmark-excerpt';
      ex.textContent = bm.excerptText;
      card.appendChild(ex);
    }

    const acts = document.createElement('div');
    acts.className = 'history-action-row';

    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'btn btn-primary btn-xs';
    jumpBtn.textContent = bm.segmentId ? 'Jump to Segment' : 'Open Transcript';
    jumpBtn.addEventListener('click', async () => {
      state.switchStudioTabFn?.('history');
      await openTranscriptDetail(bm.transcriptId, bm.segmentId || null);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-secondary btn-xs';
    editBtn.textContent = 'Edit Title';
    editBtn.addEventListener('click', async () => {
      const next = (window.prompt('New bookmark title:', bm.title) || '').trim();
      if (!next || next === bm.title) return;
      try {
        await apiJson(`/api/bookmarks/${encodeURIComponent(bm.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: next }),
        });
        await refreshBookmarks();
      } catch (err) {
        showError(`Could not rename bookmark: ${err.message}`);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-xs';
    delBtn.style.color = 'var(--danger)';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      try {
        await apiJson(`/api/bookmarks/${encodeURIComponent(bm.id)}`, { method: 'DELETE' });
        await refreshBookmarks();
      } catch (err) {
        showError(`Could not delete bookmark: ${err.message}`);
      }
    });

    acts.append(jumpBtn, editBtn, delBtn);
    card.appendChild(acts);
    ui.bookmarksList.appendChild(card);
  }
}

function applyOriginalDucking(speaking) {
  state.isTranslatorSpeaking = Boolean(speaking);
  if (!state.originalMonitorGain || !state.captureCtx || !state.suppressLocalAudio) return;
  const userGain = clampVolumePercent(state.originalVolumePct, 0) / 100;
  clearTimeout(state.duckRestoreTimer);
  if (speaking && ui.autoDuckCheckbox?.checked) {
    const ducked = computeDuckedGain(userGain, true, true);
    applyGainNodeSmooth(state.originalMonitorGain, state.captureCtx, ducked, 0.04);
  } else {
    state.duckRestoreTimer = setTimeout(() => {
      if (state.originalMonitorGain && state.captureCtx) {
        const cur = clampVolumePercent(state.originalVolumePct, 0) / 100;
        applyGainNodeSmooth(state.originalMonitorGain, state.captureCtx, cur, 0.14);
      }
    }, speaking ? 0 : 450);
  }
}

const playback = new PcmPlaybackEngine({
  onContextState: (ctxState) => diagnostics.markAudioContextState(ctxState),
  onPlaybackStarted: (detail) => diagnostics.markPlaybackStarted(detail),
  onPlaybackCompleted: (detail) => diagnostics.markPlaybackCompleted(detail),
  onSpeakingChange: (speaking) => {
    applyOriginalDucking(speaking);
    ui.speakingIndicator.dataset.speaking = speaking ? 'true' : 'false';
    ui.speakingIndicator.textContent = speaking
      ? `Playing Mode A (${ui.targetLangSelect.value === 'bn' ? 'বাংলা' : 'English'} Gemini Male Voice)`
      : state.pausedByUser
        ? 'Paused'
        : state.sessionDesired
          ? 'Waiting for Arabic speech...'
          : 'Standby — no active live audio stream.';
    if (!speaking) ui.outputMeter.value = 0;
  },
  onStats: ({ rms, syncState }) => {
    if (syncState) ui.syncStatusVal.textContent = syncState;
    if (!state.isTranslatorSpeaking && rms > 0) {
      ui.outputMeter.value = Math.min(100, Math.round(rms * 320));
    }
  },
});

const liveClient = new GeminiLiveTranslateClient({
  requestToken: (payload) => apiJson('/api/session/token', { method: 'POST', body: JSON.stringify(payload) }),
  sendHeartbeat: (payload) => apiJson('/api/session/heartbeat', { method: 'POST', body: JSON.stringify(payload) }),
  endSession: (sessionId) => apiJson('/api/session/end', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  reportRateLimit: (sessionId, message) =>
    apiJson('/api/session/rate-limit', { method: 'POST', body: JSON.stringify({ sessionId, message, cooldownSeconds: 60 }) }),
  onDiagnostic: (type, payload) => {
    if (type === 'api_accepted') diagnostics.markApiAccepted(payload);
    else if (type === 'ws_setup_complete') diagnostics.markWsSetupComplete(payload);
    else if (type === 'reconnect') diagnostics.markReconnect(payload);
  },
  onAudioChunk: ({ base64Data, sampleRate, firstAudioLatencyMs }) => {
    if (state.tauriDesktop && state.captureSourceType === 'tauri-loopback' && window.__TAURI__?.core?.invoke) {
      const approxBytes = Math.floor((base64Data.length * 3) / 4);
      const samples = Math.floor(approxBytes / 2);
      const durSec = samples / (sampleRate || 24000);
      window.__TAURI__.core.invoke('push_translated_pcm', {
        pcmBase64: base64Data,
        sampleRate: sampleRate || 24000,
      }).catch(() => {});
      diagnostics.recordOutputAudio(approxBytes, firstAudioLatencyMs, samples, durSec);
      ui.outputMeter.value = 62;
      if (firstAudioLatencyMs !== null) ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
      return;
    }
    const enq = playback.enqueueBase64Pcm(base64Data, sampleRate);
    if (enq.accepted) {
      diagnostics.recordOutputAudio(enq.bytes, firstAudioLatencyMs, enq.samples, enq.durationSec);
    }
    if (firstAudioLatencyMs !== null) ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
  },
  onInterrupted: () => {
    if (state.tauriDesktop && window.__TAURI__?.core?.invoke) {
      window.__TAURI__.core.invoke('flush_translated_audio').catch(() => {});
    }
    playback.flush();
  },
  onTranscript: ({ source, text, languageCode }) => {
    if (source === 'arabic') {
      state.latestArabicChunk = text;
      appendTranscript(ui.arabicTranscriptLog, text, languageCode || 'ar');
      recordLiveSegment({ sourceText: text, translatedText: '', timing: null });
    } else {
      state.latestTranslatedChunk = text;
      appendTranscript(ui.translatedTranscriptLog, text, languageCode || ui.targetLangSelect.value);
      recordLiveSegment({ sourceText: '', translatedText: text, timing: null });
    }
    scheduleKbAndSafetyInspection();
  },
  onStatusChange: ({ state: nextState, detail, expireTime, firstAudioLatencyMs, renewalCount, sessionStartedAtMs }) => {
    if (state.translationMode !== 'direct-live') return;
    setConnectionUi(nextState, detail);
    if (expireTime) state.expireTimeIso = expireTime;
    if (Number.isFinite(renewalCount)) ui.renewalCountVal.textContent = `Renewals: ${renewalCount}`;
    if (sessionStartedAtMs && !state.sessionStartedAtMs) state.sessionStartedAtMs = sessionStartedAtMs;
    if (firstAudioLatencyMs !== null) ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
    if (nextState === 'reconnecting') diagnostics.markReconnect(detail);
    if (nextState === 'error' && state.sessionDesired) stopTranslation({ keepCapture: false, reason: detail });
  },
  onError: (msg, { fatal } = {}) => {
    diagnostics.markError(msg);
    showError(msg);
    if (fatal) playback.flush();
  },
  onQuotaUpdate: updateQuotaUi,
});

const modularClient = new ModularStudioTranslateClient({
  translateChunk: (payload) =>
    apiJson('/api/modular/translate-chunk', { method: 'POST', body: JSON.stringify(payload) }),
  onExternalWavPlayback: async (wavBytes) => {
    if (!state.tauriDesktop || state.captureSourceType !== 'tauri-loopback' || !window.__TAURI__?.core?.invoke) {
      return null;
    }
    if (wavBytes.byteLength <= 44) return null;
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    const sampleRate = view.getUint32(24, true) || 24000;
    const pcm = wavBytes.subarray(44);
    await window.__TAURI__.core.invoke('push_translated_pcm', {
      pcmBase64: bytesToBase64(pcm),
      sampleRate,
    });
    const samples = Math.floor(pcm.byteLength / 2);
    return { samples, durationSec: samples / sampleRate };
  },
  onDiagnostic: (type, payload) => {
    if (type === 'audio_context') diagnostics.markAudioContextState(payload);
    else if (type === 'api_accepted') diagnostics.markApiAccepted(payload);
    else if (type === 'output_audio_chunk') {
      diagnostics.recordOutputAudio(payload.bytes, payload.firstAudioLatencyMs, payload.samples || 0, payload.durationSec || 0);
    } else if (type === 'error') diagnostics.markError(payload);
  },
  onSpeakingChange: (speaking) => applyOriginalDucking(speaking),
  onPlaybackStarted: (detail) => {
    diagnostics.markPlaybackStarted(detail);
    ui.speakingIndicator.dataset.speaking = 'true';
    ui.speakingIndicator.textContent = `Playing Mode B (${ui.modularVoiceSelect.value} · Male Narrator)`;
    ui.syncStatusVal.textContent = 'Synced';
  },
  onPlaybackCompleted: (detail) => {
    diagnostics.markPlaybackCompleted(detail);
    ui.speakingIndicator.dataset.speaking = 'false';
    ui.speakingIndicator.textContent = state.sessionDesired ? 'Waiting for next Arabic phrase...' : 'Standby';
  },
  onMeter: (rms) => {
    if (!state.isTranslatorSpeaking) ui.outputMeter.value = Math.min(100, Math.round(rms * 320));
  },
  onStatusChange: ({ state: nextState, detail, firstAudioLatencyMs }) => {
    if (state.translationMode !== 'modular-studio') return;
    setConnectionUi(nextState, detail);
    if (firstAudioLatencyMs !== null && firstAudioLatencyMs !== undefined) {
      ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
    }
  },
  onResult: (res) => {
    if (res.sourceBook?.identified) updateSourceBookDisplay(res.sourceBook);
    renderKbHits(res.kbHits);
    renderSafetyFlags(res.safety);
    const srcText = res.sourceTranscript || res.arabic || '';
    if (srcText) appendTranscript(ui.arabicTranscriptLog, srcText, ui.sourceLangSelect?.value === 'auto' ? 'ar' : (ui.sourceLangSelect?.value || 'ar'));
    if (res.translation) appendTranscript(ui.translatedTranscriptLog, res.translation, ui.targetLangSelect.value);
    recordLiveSegment({
      sourceText: srcText,
      translatedText: res.translation || '',
      timing: res.segmentTiming || null,
    });
    if (res.timings?.totalMs) {
      ui.syncStatusVal.textContent = res.blocked ? 'Safety Hold' : `${res.timings.totalMs} ms/chunk`;
    }
  },
  onError: (msg) => {
    diagnostics.markError(msg);
    showError(msg);
  },
});

function populateModularVoices() {
  const lang = ui.targetLangSelect.value === 'bn' ? 'bn' : 'en';
  const cloud = state.cloudStudioVoices.filter((v) => v.gender === 'male');
  const local = state.localTtsVoices.filter((v) => v.lang === lang && v.gender === 'male');
  ui.modularVoiceSelect.innerHTML = '';
  for (const v of cloud) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.name} — ${v.engineLabel} (Cloud EN/BN)`;
    ui.modularVoiceSelect.appendChild(opt);
  }
  for (const v of local) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.name} — ${v.engineLabel} (Local)`;
    ui.modularVoiceSelect.appendChild(opt);
  }
  syncActiveEngineBanner();
}

function syncActiveEngineBanner() {
  const isMod = state.translationMode === 'modular-studio';
  ui.directVoiceWrap.hidden = isMod;
  ui.modularVoiceWrap.hidden = !isMod;
  ui.modularModeNotice.hidden = !isMod;
  if (isMod) {
    const vText = ui.modularVoiceSelect.selectedOptions[0]?.textContent || ui.modularVoiceSelect.value || 'Local Male TTS';
    ui.activeEngineSummary.textContent = `Mode B Modular · ${vText}`;
    ui.voicePipelineNote.textContent =
      'Mode B runs Arabic ASR → Stage 2 Islamic KB → Safety Gate → your selected local male open-weight narrator.';
  } else {
    const vText = ui.voiceSelect.selectedOptions[0]?.textContent || ui.voiceSelect.value || 'auto';
    ui.activeEngineSummary.textContent = `Mode A Gemini 4 Live · ${vText}`;
    ui.voicePipelineNote.textContent =
      'Mode A synthesizes speech directly on Gemini’s server. Auditioning local voices below does not override Gemini’s direct voice.';
  }
}

function updateTransportButtons() {
  const active = state.sessionDesired || state.captureActive;
  const isAndroidUa = /Android/i.test(navigator.userAgent);
  if (active) {
    ui.startStopBtn.textContent = 'Stop Translation';
  } else if (isAndroidUa && !state.tauriDesktop) {
    ui.startStopBtn.textContent = 'Open & Translate in App →';
  } else if (state.tauriDesktop) {
    ui.startStopBtn.textContent = 'Translate Lecture';
  } else {
    ui.startStopBtn.textContent = 'Translate Lecture';
  }
  ui.startStopBtn.dataset.active = active ? 'true' : 'false';
  ui.startStopBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  ui.pauseResumeBtn.disabled = !active;
  ui.pauseResumeBtn.textContent = state.pausedByUser ? 'Resume' : 'Pause';
  ui.pauseResumeBtn.setAttribute('aria-pressed', state.pausedByUser ? 'true' : 'false');
  if (ui.miniPauseBtn) {
    ui.miniPauseBtn.disabled = !active;
    ui.miniPauseBtn.textContent = state.pausedByUser ? 'Resume' : 'Pause';
  }
  if (ui.miniStopBtn) {
    ui.miniStopBtn.disabled = !active;
  }
}

/* ==========================================================================
   YouTube Official IFrame Player API
   ========================================================================== */
function setStageView(view) {
  ui.stageEmptyState.hidden = view !== 'empty';
  ui.stageIsolatedState.hidden = view !== 'isolated';
  ui.stageErrorState.hidden = view !== 'error';
  ui.mainYtPlayerWrap.hidden = view !== 'video';
}

function setYtBadge(label, st = 'empty') {
  ui.ytPlaybackBadge.textContent = `Player: ${label}`;
  ui.ytPlaybackBadge.dataset.state = st;
}

function ensureYtApi() {
  if (window.YT?.Player) { state.ytApiReady = true; return; }
  if (state.ytApiLoading) return;
  state.ytApiLoading = true;
  window.onYouTubeIframeAPIReady = () => {
    state.ytApiReady = true;
    state.ytApiLoading = false;
    if (state.pendingInlineVideoId) mountOrLoadInlinePlayer(state.pendingInlineVideoId);
  };
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(s);
}

function mountOrLoadInlinePlayer(videoId) {
  if (!isValidYouTubeVideoId(videoId)) return;
  state.pendingInlineVideoId = videoId;
  setStageView('video');
  setYtBadge('Loading...', 'loading');
  if (!state.ytApiReady) {
    ensureYtApi();
    if (!state.ytApiReady) return;
  }
  if (state.mainYtPlayer && state.mainYtReady) {
    state.mainYtPlayer.cueVideoById(videoId);
    setYtBadge('Ready (Cued)', 'CUED');
    return;
  }
  state.mainYtPlayer = new window.YT.Player('main-yt-player', {
    host: 'https://www.youtube.com',
    width: '100%',
    height: '100%',
    videoId,
    playerVars: { rel: 0, playsinline: 1, enablejsapi: 1, origin: window.location.origin },
    events: {
      onReady: () => {
        state.mainYtReady = true;
        setYtBadge('Ready (Cued)', 'CUED');
        try {
          const syncRes = applyVolumeToYouTubePlayer(state.mainYtPlayer, state.originalVolumePct);
          if (syncRes.applied) {
            state.ytSyncedOrigPct = syncRes.pct;
            state.ytSyncedOrigMuted = syncRes.muted;
          }
          const t = state.mainYtPlayer.getVideoData?.()?.title;
          if (t) {
            state.loadedTitle = t;
            ui.loadedLectureTitle.textContent = t;
            recordRecentSession();
            autoDetectBookFromTitle(t);
          }
        } catch {}
      },
      onStateChange: (ev) => {
        const name = YT_STATE_NAMES[ev.data] || 'UNKNOWN';
        setYtBadge(name, name);
        try {
          const t = state.mainYtPlayer.getVideoData?.()?.title;
          if (t && t !== state.loadedTitle) {
            state.loadedTitle = t;
            ui.loadedLectureTitle.textContent = t;
            recordRecentSession();
            autoDetectBookFromTitle(t);
          }
        } catch {}
      },
      onError: (ev) => {
        const info = describeYouTubeError(ev.data, state.loadedUrl);
        setYtBadge(`Error ${info.code}`, 'ERROR');
        ui.ytErrorTitle.textContent = info.title;
        ui.ytErrorDesc.textContent = info.message;
        ui.ytErrorOpenLink.href = state.loadedUrl || `https://www.youtube.com/watch?v=${videoId}`;
        setStageView('error');
      },
    },
  });
}

function openPlayingCompanionTab() {
  const vid = state.loadedVideoId;
  const url = isValidYouTubeVideoId(vid)
    ? `/player.html?v=${encodeURIComponent(vid)}&autoplay=1`
    : '/player.html';
  if (state.playerWindow && !state.playerWindow.closed) {
    state.playerWindow.focus();
    if (isValidYouTubeVideoId(vid)) {
      playerChannel.postMessage({ type: 'LOAD_VIDEO', videoId: vid, autoplay: true });
    }
  } else {
    const win = window.open(url, 'darsvoice-companion-player');
    if (!win) {
      showError('Popup blocked for Companion Player Tab. Allow popups for localhost or open the lecture directly on youtube.com.');
      return;
    }
    state.playerWindow = win;
  }
  state.usingIsolatedTab = true;
  if (state.mainYtPlayer && state.mainYtReady) {
    try { state.mainYtPlayer.pauseVideo(); } catch {}
  }
  ui.isolatedTitleText.textContent = state.loadedTitle || 'Playing in Companion Player Tab';
  setStageView('isolated');
}

function loadYouTubeUrlFromInput() {
  clearError();
  ui.channelDetectCard.hidden = true;
  const parsed = parseYouTubeInput(ui.ytUrlInput.value, window.location.origin);
  if (!parsed.ok) {
    ui.ytUrlHint.textContent = parsed.error;
    if (parsed.kind === 'channel') {
      ui.channelDetectTitle.textContent = `Official Channel (${parsed.handle || 'YouTube'})`;
      ui.channelDetectDesc.textContent = parsed.error;
      ui.channelDetectOpen.href = parsed.channelUrl;
      ui.channelDetectLive.href = parsed.streamsUrl;
      ui.channelDetectCard.hidden = false;
    } else {
      showError(parsed.error);
    }
    return null;
  }
  state.loadedVideoId = parsed.videoId;
  state.loadedUrl = parsed.canonicalUrl;
  state.loadedTitle = `YouTube Lecture (${parsed.videoId})`;
  ui.loadedLectureTitle.textContent = state.loadedTitle;
  ui.openCurrentYtLink.href = parsed.canonicalUrl;
  ui.openCurrentYtLink.hidden = false;
  ui.ytUrlHint.textContent = /Android/i.test(navigator.userAgent)
    ? `Loaded video ${parsed.videoId}. Tap "Open & Translate in App" above to listen with background playback.`
    : `Loaded video ID ${parsed.videoId}. Open the Playing Companion Tab for echo-free capture, then press Translate Lecture.`;
  window.__darsvoiceSyncAndroidHandoff?.();
  state.usingIsolatedTab = false;
  mountOrLoadInlinePlayer(parsed.videoId);
  recordRecentSession();
  return parsed;
}

/* ==========================================================================
   Audio Capture Graph & Real Translation Routing (ZERO Silent Dead-End!)
   ========================================================================== */
async function autoDetectBookFromTitle(title) {
  if (!title) return;
  try {
    const res = await apiJson('/api/kb/inspect', {
      method: 'POST',
      body: JSON.stringify({ lectureTitle: title, arabic: '', translation: '', targetLanguage: ui.targetLangSelect.value }),
    });
    if (res.sourceBook?.identified) updateSourceBookDisplay(res.sourceBook);
  } catch {}
}

async function setupCaptureGraph(mediaStream, sourceType, trackLabel, suppressLocalAudio = true) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');

  const sourceNode = ctx.createMediaStreamSource(mediaStream);
  const workletNode = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');

  let monitorGain = null;
  state.suppressLocalAudio = Boolean(suppressLocalAudio);
  if (suppressLocalAudio) {
    monitorGain = ctx.createGain();
    monitorGain.gain.value = clampVolumePercent(state.originalVolumePct, 0) / 100;
    sourceNode.connect(monitorGain);
    monitorGain.connect(ctx.destination);
  }

  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;
  sourceNode.connect(workletNode);
  workletNode.connect(silentSink);
  silentSink.connect(ctx.destination);

  diagnostics.markCaptureStarted({
    mode: state.translationMode,
    trackLabel: trackLabel || sourceType,
    sampleRate: ctx.sampleRate,
    suppressLocalAudioPlayback: suppressLocalAudio,
  });

  workletNode.port.onmessage = (ev) => {
    const { pcmBuffer, rms } = ev.data || {};
    if (!pcmBuffer) return;
    const durSec = pcmBuffer.byteLength / (16000 * 2);
    diagnostics.recordInputFrame(durSec, rms);
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));

    if (state.pausedByUser) return;
    if (state.translationMode === 'modular-studio') {
      modularClient.pushPcm16kChunk(pcmBuffer, rms);
    } else if (liveClient.state === 'live') {
      liveClient.sendPcm16kChunk(pcmBuffer, rms);
    }
  };

  if (ctx.state === 'suspended') await ctx.resume();

  state.captureActive = true;
  state.captureSourceType = sourceType;
  state.captureStream = mediaStream;
  state.captureCtx = ctx;
  state.captureSourceNode = sourceNode;
  state.captureWorkletNode = workletNode;
  state.originalMonitorGain = monitorGain;
  state.silentSinkGain = silentSink;
}

async function teardownCaptureGraph() {
  if (state.tauriUnlistenPcm) {
    try { state.tauriUnlistenPcm(); } catch {}
    state.tauriUnlistenPcm = null;
  }
  if (state.captureSourceType === 'tauri-loopback' && window.__TAURI__?.core?.invoke) {
    try { await window.__TAURI__.core.invoke('stop_process_loopback_capture'); } catch {}
  }
  if (state.liveDemoAudioEl) {
    state.liveDemoAudioEl.pause();
    state.liveDemoAudioEl.onended = null;
    state.liveDemoAudioEl = null;
  }
  for (const node of [state.captureWorkletNode, state.captureSourceNode, state.originalMonitorGain, state.silentSinkGain]) {
    if (node) { try { node.disconnect(); } catch {} }
  }
  state.captureWorkletNode = null;
  state.captureSourceNode = null;
  state.originalMonitorGain = null;
  state.silentSinkGain = null;
  if (state.captureStream) {
    for (const t of state.captureStream.getTracks()) { t.onended = null; t.stop(); }
    state.captureStream = null;
  }
  if (state.captureCtx) {
    try { await state.captureCtx.close(); } catch {}
    state.captureCtx = null;
  }
  state.captureActive = false;
  state.captureSourceType = null;
  ui.inputMeter.value = 0;
}

async function startActiveEngineSession(lectureTitle) {
  let sourceLanguage = ui.sourceLangSelect?.value || 'ar';
  const targetLanguage = ui.targetLangSelect.value === 'bn' ? 'bn' : 'en';
  if (sourceLanguage === targetLanguage) {
    sourceLanguage = targetLanguage === 'bn' ? 'en' : 'bn';
    if (ui.sourceLangSelect) ui.sourceLangSelect.value = sourceLanguage;
  }
  const speed = Number(ui.speedSlider.value) / 100;
  const activeBookId = ui.sourceBookSelect.value || null;
  if (state.translationMode === 'modular-studio') {
    await modularClient.start({
      sourceLanguage,
      targetLanguage,
      voiceId: ui.modularVoiceSelect.value,
      style: ui.vsStyleSelect.value,
      speed,
      lectureTitle,
      activeBookId,
    });
  } else {
    await liveClient.start({
      sourceLanguage,
      targetLanguage,
      voiceId: ui.voiceSelect.value || 'auto',
      lectureTitle,
      activeBookId,
    });
  }
}

async function startTauriNativeTranslation() {
  clearError();
  diagnostics.reset();
  if (!state.apiKeyConfigured && !ui.userGeminiKeyInput?.value?.trim()) {
    showError('GEMINI_API_KEY is not configured. Open Settings to paste your free Gemini API key (memory only) or test the bundled demos.');
    return;
  }
  const core = window.__TAURI__?.core;
  const evApi = window.__TAURI__?.event;
  if (!core?.invoke || !evApi?.listen) {
    showError('Desktop native audio bridge is initializing. Please wait a second and try again.');
    return;
  }
  playback.unlockSync();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setMuted(state.translatedMuted);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();
  modularClient.unlockSync();
  modularClient.setVolume(Number(ui.transVolumeSlider.value) / 100);
  modularClient.setMuted(state.translatedMuted);

  try {
    state.tauriUnlistenPcm = await evApi.listen('darsvoice-pcm-frame', (event) => {
      const payload = event.payload || {};
      const b64 = payload.pcm16kBase64;
      const rms = Number(payload.rms) || 0;
      if (!b64) return;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      diagnostics.recordInputFrame(bytes.byteLength / 32000, rms);
      ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
      if (state.pausedByUser) return;
      if (state.translationMode === 'modular-studio') modularClient.pushPcm16kChunk(bytes, rms);
      else if (liveClient.state === 'live') liveClient.sendPcm16kChunk(bytes, rms);
    });

    await core.invoke('start_process_loopback_capture');
    diagnostics.markCaptureStarted({
      mode: state.translationMode,
      trackLabel: 'Windows 11 Process-Loopback (WebView2 isolated)',
      sampleRate: 16000,
      suppressLocalAudioPlayback: false,
    });
    state.captureActive = true;
    state.captureSourceType = 'tauri-loopback';
    state.sessionDesired = true;
    state.pausedByUser = false;
    state.pausedByPlayer = false;
    state.sessionStartedAtMs = Date.now();
    updateTransportButtons();
    await startActiveEngineSession(state.loadedTitle || 'Desktop Lecture');
  } catch (err) {
    if (state.tauriUnlistenPcm) { try { state.tauriUnlistenPcm(); } catch {} state.tauriUnlistenPcm = null; }
    showError(`Desktop audio capture failed: ${err?.message || err}`);
    setConnectionUi('error', 'Desktop capture error');
  }
}

async function startTabCaptureAndTranslate() {
  clearError();
  diagnostics.reset();

  // Android browser / PWA NEVER hits desktop capture dead end — hand straight to native app!
  if (/Android/i.test(navigator.userAgent) && !state.tauriDesktop) {
    window.__darsvoiceSyncAndroidHandoff?.();
    const href = ui.androidOpenAppBtn?.href;
    if (href) {
      window.location.href = href;
    } else if (typeof ui.androidInstallDialog?.showModal === 'function') {
      ui.androidInstallDialog.showModal();
    }
    return;
  }

  // Standalone Windows 11 Tauri desktop app uses native WASAPI Process-Loopback!
  if (state.tauriDesktop) {
    await startTauriNativeTranslation();
    return;
  }

  if (!state.apiKeyConfigured && !ui.userGeminiKeyInput?.value?.trim()) {
    showError('GEMINI_API_KEY is not configured. Open Settings to paste a free personal Gemini API key (in memory only) or use the prerecorded Demo.');
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    if (ui.captureCompatNote) ui.captureCompatNote.hidden = false;
    const msg = 'Direct tab audio capture is only available in desktop Chrome or Edge. Use our free DarsVoice Desktop/Android app, or run the Live Sample Tests below.';
    diagnostics.markError(msg);
    showError(msg);
    return;
  }

  // Unlock AudioContexts SYNCHRONOUSLY inside the user click gesture (ZERO await before getDisplayMedia!)
  playback.unlockSync();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setMuted(state.translatedMuted);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();
  modularClient.unlockSync();
  modularClient.setVolume(Number(ui.transVolumeSlider.value) / 100);
  modularClient.setMuted(state.translatedMuted);

  // Progressive 2-tier getDisplayMedia constraint cascade (fixes NotSupportedError!)
  let displayStream = null;
  let lastErr = null;
  const tiers = [
    {
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        suppressLocalAudioPlayback: true,
      },
      preferCurrentTab: false,
      surfaceSwitching: 'include',
    },
    { video: true, audio: true },
  ];

  for (let i = 0; i < tiers.length; i += 1) {
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia(tiers[i]);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      const canFallback = err?.name === 'NotSupportedError' || err?.name === 'TypeError' || err?.name === 'OverconstrainedError';
      if (!canFallback || i === tiers.length - 1) break;
    }
  }

  if (!displayStream) {
    const err = lastErr || new Error('Tab capture failed');
    diagnostics.markError(`Tab capture cancelled or failed: ${err.name || 'Error'}: ${err.message}`);
    if (err.name === 'NotAllowedError') {
      setConnectionUi('idle', 'Tab audio capture permission was cancelled.');
    } else if (err.name === 'NotSupportedError') {
      if (ui.captureCompatNote) ui.captureCompatNote.hidden = false;
      setConnectionUi('error', 'Tab capture not supported in this browser/WebView.');
      showError('Tab audio capture is not supported in this browser window. Use desktop Chrome/Edge, the extension/, or the Real Live Inference Tests below.');
    } else {
      showError(`Tab audio capture failed: ${err.message}`);
    }
    return;
  }

  for (const v of displayStream.getVideoTracks()) v.stop();
  const audioTracks = displayStream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const t of displayStream.getTracks()) t.stop();
    const msg = 'No tab audio track was shared. Re-click Start Translation, pick the playing YouTube tab, and check "Also share tab audio".';
    diagnostics.markError(msg);
    showError(msg);
    return;
  }

  const track = audioTracks[0];
  const label = track.label || 'Captured Browser Tab';
  const settings = typeof track.getSettings === 'function' ? track.getSettings() : {};
  const suppressed = Boolean(settings.suppressLocalAudioPlayback);
  const audioOnly = new MediaStream([track]);
  track.onended = () => stopTranslation({ keepCapture: false, reason: 'Tab audio sharing ended.' });

  await playback.ensureRunning();
  await modularClient.ensureAudioContext();
  await teardownCaptureGraph();
  await setupCaptureGraph(audioOnly, 'tab', label, suppressed);

  if (!suppressed) {
    showError('Note: Original tab audio is still playing directly from the shared tab. Lower the YouTube player volume inside that tab (around 5%) so it does not mask translated male speech.');
  }

  state.sessionDesired = true;
  state.pausedByUser = false;
  state.pausedByPlayer = false;
  state.sessionStartedAtMs = Date.now();
  updateTransportButtons();

  await startActiveEngineSession(state.loadedTitle || label);
}

async function stopTranslation({ keepCapture = false, reason = 'Stopped by user.' } = {}) {
  state.sessionDesired = keepCapture;
  state.pausedByUser = false;
  state.pausedByPlayer = false;
  await playback.setPaused(false);
  playback.flush();
  await liveClient.stop({ reason, pauseMode: false, flushDelayMs: 0 });
  await modularClient.stop(reason);
  if (!keepCapture) {
    if (state.captureSourceType === 'file') {
      ui.localAudioPlayer.pause();
      ui.localAudioPlayer.onended = null;
    }
    await teardownCaptureGraph();
    state.sessionStartedAtMs = null;
    ui.sessionDurationVal.textContent = '00:00:00';
  }
  state.expireTimeIso = null;
  ui.tokenExpiryVal.textContent = '—';
  updateTransportButtons();
}

async function togglePauseResume() {
  if (!state.sessionDesired || !state.captureActive) return;
  if (!state.pausedByUser) {
    state.pausedByUser = true;
    await playback.setPaused(true);
    await modularClient.setPaused(true);
    if (state.liveDemoAudioEl) state.liveDemoAudioEl.pause();
    if (state.playerTabReady) playerChannel.postMessage({ type: 'PAUSE' });
    if (state.translationMode === 'direct-live') {
      await liveClient.stop({ reason: 'Paused by listener.', pauseMode: true, flushDelayMs: 400 });
    }
    updateTransportButtons();
  } else {
    state.pausedByUser = false;
    await playback.setPaused(false);
    await modularClient.setPaused(false);
    if (state.translationMode === 'direct-live') {
      playback.resetSessionMetrics();
      await startActiveEngineSession(state.loadedTitle);
    }
    if (state.liveDemoAudioEl) state.liveDemoAudioEl.play().catch(() => {});
    if (state.playerTabReady) playerChannel.postMessage({ type: 'PLAY' });
    updateTransportButtons();
  }
}

/* ==========================================================================
   Real Executable Live Tests (Mode A & Mode B) Using Bundled Arabic WAV
   ========================================================================== */
async function runLiveBundledTest(modeOverride) {
  clearError();
  if (!state.apiKeyConfigured) {
    showError('GEMINI_API_KEY is missing in local .env.');
    return;
  }
  if (!state.demoCatalog?.originalAudioUrl) {
    showError('Bundled Arabic demo audio is unavailable.');
    return;
  }

  // Open diagnostics automatically so user sees verifiable real metrics
  ui.diagPanel.hidden = false;
  ui.diagToggleBtn.setAttribute('aria-expanded', 'true');

  // Switch mode radio cleanly so UI reflects the exact running engine
  const targetRadio = document.querySelector(`input[name="translation-mode"][value="${modeOverride}"]`);
  if (targetRadio) {
    targetRadio.checked = true;
    state.translationMode = modeOverride;
    syncActiveEngineBanner();
  }

  await stopTranslation({ keepCapture: false, reason: 'Starting live test...' });
  diagnostics.reset();

  const lang = ui.targetLangSelect.value === 'bn' ? 'bn' : 'en';
  ui.testModeOutput.hidden = false;
  ui.testModeOutput.textContent =
    modeOverride === 'modular-studio'
      ? `Running REAL Mode B test (${lang.toUpperCase()} · ${ui.modularVoiceSelect.value}): streaming bundled Arabic WAV -> ASR -> Stage 2 KB -> Safety Gate -> Male Local TTS...`
      : `Running REAL Mode A test (${lang.toUpperCase()} · Gemini Direct ${ui.voiceSelect.value}): streaming bundled Arabic WAV into Gemini 4 Live Translate...`;

  await playback.ensureRunning();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();
  await modularClient.ensureAudioContext();
  modularClient.setVolume(Number(ui.transVolumeSlider.value) / 100);

  const audio = new Audio(state.demoCatalog.originalAudioUrl);
  audio.volume = 1.0;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');

  const src = ctx.createMediaElementSource(audio);
  const worklet = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');
  const mon = ctx.createGain();
  mon.gain.value = clampVolumePercent(state.originalVolumePct, 0) / 100;
  const sink = ctx.createGain();
  sink.gain.value = 0;

  src.connect(mon);
  mon.connect(ctx.destination);
  src.connect(worklet);
  worklet.connect(sink);
  sink.connect(ctx.destination);

  diagnostics.markCaptureStarted({
    mode: modeOverride,
    trackLabel: 'demo_arabic_tawheed.wav (Live Test)',
    sampleRate: ctx.sampleRate,
  });

  worklet.port.onmessage = (ev) => {
    const { pcmBuffer, rms } = ev.data || {};
    if (!pcmBuffer) return;
    diagnostics.recordInputFrame(pcmBuffer.byteLength / (16000 * 2), rms);
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
    if (modeOverride === 'modular-studio') {
      modularClient.pushPcm16kChunk(pcmBuffer, rms);
    } else if (liveClient.state === 'live') {
      liveClient.sendPcm16kChunk(pcmBuffer, rms);
    }
  };

  if (ctx.state === 'suspended') await ctx.resume();
  state.captureActive = true;
  state.captureSourceType = 'demo-live';
  state.captureCtx = ctx;
  state.captureSourceNode = src;
  state.captureWorkletNode = worklet;
  state.originalMonitorGain = mon;
  state.silentSinkGain = sink;
  state.liveDemoAudioEl = audio;
  state.sessionDesired = true;
  state.sessionStartedAtMs = Date.now();
  updateTransportButtons();

  await startActiveEngineSession('Bundled Classical Arabic Demo — Tawheed');

  audio.onended = () => {
    if (modeOverride === 'modular-studio') modularClient.flushPendingSpeech();
    ui.testModeOutput.textContent = 'Source audio finished streaming. Draining final spoken male translation (watch Diagnostics above)...';
    setTimeout(() => {
      if (state.captureSourceType === 'demo-live' && modeOverride === 'direct-live') {
        stopTranslation({ keepCapture: false, reason: 'Mode A live test finished.' });
      }
    }, 5500);
  };

  await audio.play();
}

/* ==========================================================================
   Local File Live Streaming Test
   ========================================================================== */
async function startLocalFileTest() {
  clearError();
  const file = ui.localFileInput.files?.[0];
  if (!file) { showError('Select a local Arabic WAV/MP3/M4A file first.'); return; }
  if (!state.apiKeyConfigured) { showError('GEMINI_API_KEY is missing in .env.'); return; }

  await stopTranslation({ keepCapture: false, reason: 'Switching to local file...' });
  diagnostics.reset();
  await playback.ensureRunning();
  await modularClient.ensureAudioContext();

  if (state.localAudioObjectUrl) URL.revokeObjectURL(state.localAudioObjectUrl);
  const freshAudio = document.createElement('audio');
  freshAudio.id = 'local-audio-player';
  freshAudio.controls = true;
  ui.localAudioPlayer.replaceWith(freshAudio);
  ui.localAudioPlayer = freshAudio;

  state.localAudioObjectUrl = URL.createObjectURL(file);
  ui.localAudioPlayer.src = state.localAudioObjectUrl;
  ui.localAudioPlayer.volume = 1.0;

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');
  const src = ctx.createMediaElementSource(ui.localAudioPlayer);
  const worklet = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');
  const mon = ctx.createGain();
  mon.gain.value = clampVolumePercent(state.originalVolumePct, 0) / 100;
  const sink = ctx.createGain();
  sink.gain.value = 0;

  src.connect(mon);
  mon.connect(ctx.destination);
  src.connect(worklet);
  worklet.connect(sink);
  sink.connect(ctx.destination);

  diagnostics.markCaptureStarted({ mode: state.translationMode, trackLabel: file.name, sampleRate: ctx.sampleRate });
  worklet.port.onmessage = (ev) => {
    const { pcmBuffer, rms } = ev.data || {};
    if (!pcmBuffer) return;
    diagnostics.recordInputFrame(pcmBuffer.byteLength / (16000 * 2), rms);
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
    if (state.translationMode === 'modular-studio') modularClient.pushPcm16kChunk(pcmBuffer, rms);
    else if (liveClient.state === 'live') liveClient.sendPcm16kChunk(pcmBuffer, rms);
  };

  if (ctx.state === 'suspended') await ctx.resume();
  state.captureActive = true;
  state.captureSourceType = 'file';
  state.captureCtx = ctx;
  state.captureSourceNode = src;
  state.captureWorkletNode = worklet;
  state.originalMonitorGain = mon;
  state.silentSinkGain = sink;
  state.sessionDesired = true;
  state.sessionStartedAtMs = Date.now();
  updateTransportButtons();

  await startActiveEngineSession(file.name);
  ui.localTestStatus.textContent = `Streaming "${file.name}" live...`;
  await ui.localAudioPlayer.play();
}

/* ==========================================================================
   Prerecorded Demo Library Player
   ========================================================================== */
function ensureDemoAudio() {
  if (state.demoAudioEl) return;
  const a = new Audio();
  a.preload = 'metadata';
  a.volume = Number(ui.demoVolSlider.value) / 100;
  a.addEventListener('loadedmetadata', () => { ui.demoTimeDur.textContent = fmtClock(a.duration); });
  a.addEventListener('timeupdate', () => {
    if (!state.demoSeeking && a.duration > 0) {
      const r = a.currentTime / a.duration;
      ui.demoSeekSlider.value = String(Math.round(r * 1000));
      syncSlider(ui.demoSeekSlider);
      ui.demoTimeCur.textContent = fmtClock(a.currentTime);
    }
  });
  a.addEventListener('play', () => { ui.demoPlayBtn.textContent = 'Pause'; });
  a.addEventListener('pause', () => { ui.demoPlayBtn.textContent = 'Play'; });
  a.addEventListener('ended', () => { ui.demoPlayBtn.textContent = 'Play'; });
  state.demoAudioEl = a;
}

function connectDemoAnalyser() {
  if (state.demoAnalyser || !state.demoAudioEl) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    state.demoAnalyserCtx = new AudioCtx();
    const src = state.demoAnalyserCtx.createMediaElementSource(state.demoAudioEl);
    state.demoAnalyser = state.demoAnalyserCtx.createAnalyser();
    state.demoAnalyser.fftSize = 256;
    src.connect(state.demoAnalyser);
    state.demoAnalyser.connect(state.demoAnalyserCtx.destination);
  } catch {}
}

function startDemoWaveformLoop() {
  const freq = new Uint8Array(128);
  const draw = () => {
    const ctx = ui.demoWaveCanvas?.getContext('2d');
    if (ctx) {
      const { width, height } = ui.demoWaveCanvas;
      ctx.clearRect(0, 0, width, height);
      if (state.demoAudioEl && !state.demoAudioEl.paused && state.demoAnalyser) {
        state.demoAnalyser.getByteFrequencyData(freq);
        const bars = 48;
        const step = Math.max(1, Math.floor(freq.length / bars));
        const w = width / bars;
        for (let i = 0; i < bars; i++) {
          const h = Math.max(3, (freq[i * step] / 255) * (height - 8));
          ctx.fillStyle = i % 5 === 0 ? '#d8b467' : '#1da872';
          ctx.fillRect(i * w + 2, (height - h) / 2, Math.max(2, w * 0.54), h);
        }
      } else {
        ctx.strokeStyle = 'rgba(216, 180, 103, 0.3)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();
      }
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

function populateDemoVariants() {
  if (!state.demoCatalog) return;
  ui.demoVariantSelect.innerHTML = '';
  if (state.demoActiveTab === 'arabic') {
    const opt = document.createElement('option');
    opt.value = 'orig_ar';
    opt.textContent = 'Original Classical Arabic (43.8s)';
    ui.demoVariantSelect.appendChild(opt);
    ui.demoVariantSelect.disabled = true;
    return;
  }
  ui.demoVariantSelect.disabled = false;
  const list = state.demoActiveTab === 'bn' ? state.demoCatalog.bengaliTracks : state.demoCatalog.englishTracks;
  for (const t of list) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    ui.demoVariantSelect.appendChild(opt);
  }
}

async function applyDemoTrack({ preserveProgress = false } = {}) {
  ensureDemoAudio();
  const cat = state.demoCatalog;
  if (!cat) return;
  let tr;
  if (state.demoActiveTab === 'arabic') {
    tr = {
      url: cat.originalAudioUrl,
      label: 'Original Classical Arabic Sample (Prerecorded)',
      mode: 'Prerecorded Verified Source',
      engine: 'Classical Arabic Sample (24 kHz)',
      license: 'Redistributable Demo',
      limitation: 'Press B (English Male) or C (বাংলা পুরুষ) to compare seamlessly.',
    };
  } else {
    const list = state.demoActiveTab === 'bn' ? cat.bengaliTracks : cat.englishTracks;
    tr = list.find((x) => x.id === ui.demoVariantSelect.value) || list[0];
  }
  if (!tr?.url) return;

  const prevRatio = preserveProgress && state.demoAudioEl.duration > 0 ? state.demoAudioEl.currentTime / state.demoAudioEl.duration : 0;
  const wasPlaying = !state.demoAudioEl.paused && !state.demoAudioEl.ended;

  ui.demoTrackLabel.textContent = tr.label;
  ui.demoMetaMode.textContent = tr.mode;
  ui.demoMetaEngine.textContent = tr.engine;
  ui.demoMetaLicense.textContent = tr.license;
  ui.demoMetaNote.textContent = tr.limitation;

  const abs = new URL(tr.url, window.location.origin).href;
  if (state.demoAudioEl.src !== abs) {
    state.demoAudioEl.src = tr.url;
    state.demoAudioEl.load();
    if (preserveProgress && prevRatio > 0.01) {
      const onMeta = () => {
        if (state.demoAudioEl.duration > 0) {
          state.demoAudioEl.currentTime = Math.min(state.demoAudioEl.duration - 0.2, prevRatio * state.demoAudioEl.duration);
        }
        state.demoAudioEl.removeEventListener('loadedmetadata', onMeta);
      };
      state.demoAudioEl.addEventListener('loadedmetadata', onMeta);
    }
  }
  if (wasPlaying) {
    connectDemoAnalyser();
    if (state.demoAnalyserCtx?.state === 'suspended') await state.demoAnalyserCtx.resume();
    state.demoAudioEl.play().catch(() => {});
  }
}

/* ==========================================================================
   Male-Only Voice Preview Studio
   ========================================================================== */
function stopVoiceStudioPlayback() {
  if (state.studioAudioEl) { state.studioAudioEl.pause(); state.studioAudioEl = null; }
  if (state.studioObjectUrl) { URL.revokeObjectURL(state.studioObjectUrl); state.studioObjectUrl = null; }
  state.studioPlayingVoiceId = null;
  for (const c of ui.voiceCardsGrid.querySelectorAll('.voice-card-item')) {
    c.dataset.playing = 'false';
    const b = c.querySelector('button');
    if (b) { b.textContent = 'Play Male Preview'; b.dataset.playing = 'false'; }
    const fill = c.querySelector('.vc-progress-fill');
    if (fill) fill.style.width = '0%';
  }
}

function renderVoiceCards() {
  const list = state.localTtsVoices.filter((v) => v.gender === 'male' && (state.voiceFilter === 'all' || v.lang === state.voiceFilter));
  ui.voiceCardsGrid.innerHTML = '';
  for (const v of list) {
    const card = document.createElement('article');
    card.className = 'voice-card-item';
    card.dataset.voiceId = v.id;
    card.dataset.playing = state.studioPlayingVoiceId === v.id ? 'true' : 'false';

    const head = document.createElement('div');
    head.className = 'vc-head';
    const left = document.createElement('div');
    const name = document.createElement('h3');
    name.className = 'vc-name';
    name.textContent = v.name;
    if (v.lang === 'bn') name.lang = 'bn';
    const role = document.createElement('p');
    role.className = 'vc-role';
    role.textContent = v.role;
    if (v.lang === 'bn') role.lang = 'bn';
    left.append(name, role);

    const badge = document.createElement('span');
    badge.className = 'vc-tag vc-tag-gold';
    badge.textContent = `${v.lang === 'bn' ? 'বাংলা' : 'EN'} · Male`;
    head.append(left, badge);

    const tags = document.createElement('div');
    tags.className = 'vc-tags';
    const tEng = document.createElement('span'); tEng.className = 'vc-tag'; tEng.textContent = v.engineLabel;
    const tLic = document.createElement('span'); tLic.className = 'vc-tag vc-tag-lic'; tLic.textContent = v.license;
    tags.append(tEng, tLic);

    const mode = document.createElement('p');
    mode.className = 'field-hint';
    mode.textContent = v.processingMode;

    const prog = document.createElement('div');
    prog.className = 'vc-progress';
    const fill = document.createElement('div');
    fill.className = 'vc-progress-fill';
    prog.appendChild(fill);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-gold btn-sm';
    btn.textContent = 'Play Male Preview';
    btn.addEventListener('click', () => playStudioVoice(v.id));

    card.append(head, tags, mode, prog, btn);
    ui.voiceCardsGrid.appendChild(card);
  }
}

async function playStudioVoice(voiceId) {
  clearError();
  if (state.demoAudioEl && !state.demoAudioEl.paused) state.demoAudioEl.pause();
  stopVoiceStudioPlayback();

  const spec = state.localTtsVoices.find((v) => v.id === voiceId && v.gender === 'male');
  if (!spec) { showError('Selected voice is unavailable.'); return; }

  const speed = Number(ui.vsSpeedSlider.value) / 100;
  const style = spec.supportedStyles.includes(ui.vsStyleSelect.value) ? ui.vsStyleSelect.value : spec.supportedStyles[0];
  const phraseKey = ui.vsPhraseSelect.value;
  const textToUse = phraseKey !== 'default' ? CUSTOM_PHRASES[spec.lang]?.[phraseKey] || '' : '';
  const customEndpoint = ui.externalTtsUrlInput.value.trim();

  const card = ui.voiceCardsGrid.querySelector(`[data-voice-id="${voiceId}"]`);
  const fill = card?.querySelector('.vc-progress-fill');
  const cardBtn = card?.querySelector('button');
  if (state.studioPlayingVoiceId === voiceId && state.studioAudioEl) {
    stopVoiceStudioPlayback();
    ui.vsStatusLine.textContent = `Stopped preview: ${spec.name}.`;
    return;
  }
  if (card) card.dataset.playing = 'true';
  if (cardBtn) { cardBtn.textContent = 'Stop Preview'; cardBtn.dataset.playing = 'true'; }
  state.studioPlayingVoiceId = voiceId;
  ui.vsStatusLine.textContent = `Loading male narrator ${spec.name} (${spec.engineLabel})...`;

  try {
    let url;
    const useFast = !customEndpoint && !textToUse && spec.bundledSampleUrl && Math.abs(speed - 1.0) < 0.01 && style === spec.supportedStyles[0];
    if (useFast) {
      url = spec.bundledSampleUrl;
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (state.csrfToken) headers['x-darsvoice-csrf'] = state.csrfToken;
      const userKey = ui.userGeminiKeyInput?.value?.trim();
      if (userKey) headers['x-user-gemini-key'] = userKey;
      const res = await fetch(apiUrl('/api/tts/preview'), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ voiceId, text: textToUse, speed, style, customEndpoint }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      url = URL.createObjectURL(blob);
      state.studioObjectUrl = url;
    }

    const audio = new Audio(url);
    audio.volume = Number(ui.transVolumeSlider.value) / 100;
    if (useFast) audio.playbackRate = speed;
    state.studioAudioEl = audio;
    audio.addEventListener('timeupdate', () => {
      if (fill && audio.duration > 0) fill.style.width = `${Math.min(100, (audio.currentTime / audio.duration) * 100).toFixed(1)}%`;
    });
    audio.addEventListener('ended', () => {
      if (card) card.dataset.playing = 'false';
      if (fill) fill.style.width = '100%';
      state.studioPlayingVoiceId = null;
      ui.vsStatusLine.textContent = `Preview complete: ${spec.name} (${spec.engineLabel} · ${spec.license} · Male Narrator).`;
    });
    ui.vsStatusLine.textContent = `Playing: ${spec.name} (${spec.engineLabel} · ${spec.license} · Male Narrator).`;
    await audio.play();
  } catch (err) {
    stopVoiceStudioPlayback();
    ui.vsStatusLine.textContent = '';
    showError(err.message);
  }
}

/* ==========================================================================
   Recent Sessions & Companion Player Sync
   ========================================================================== */
function renderRecentSessions(sessions) {
  ui.recentSessionsList.innerHTML = '';
  for (const s of (sessions || []).slice(0, 4)) {
    if (!isValidYouTubeVideoId(s.videoId)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-chip';
    btn.textContent = `${s.title || s.videoId} (${s.targetLanguage === 'bn' ? 'BN' : 'EN'})`;
    btn.addEventListener('click', () => {
      ui.ytUrlInput.value = s.url || `https://www.youtube.com/watch?v=${s.videoId}`;
      ui.targetLangSelect.value = s.targetLanguage === 'bn' ? 'bn' : 'en';
      populateModularVoices();
      loadYouTubeUrlFromInput();
    });
    ui.recentSessionsList.appendChild(btn);
  }
}

async function recordRecentSession() {
  if (!isValidYouTubeVideoId(state.loadedVideoId)) return;
  try {
    const res = await apiJson('/api/sessions/recent', {
      method: 'POST',
      body: JSON.stringify({
        videoId: state.loadedVideoId,
        url: state.loadedUrl,
        title: state.loadedTitle,
        targetLanguage: ui.targetLangSelect.value,
        voiceId: ui.voiceSelect.value,
      }),
    });
    if (res.sessions) renderRecentSessions(res.sessions);
  } catch {}
}

playerChannel.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'PLAYER_READY' || msg.type === 'PONG') {
    state.playerTabReady = true;
    ui.playerSyncBadge.textContent = 'Companion Tab: Connected';
    ui.playerSyncBadge.dataset.state = 'live';
  } else if (msg.type === 'PLAYER_CLOSING') {
    state.playerTabReady = false;
    state.usingIsolatedTab = false;
    ui.playerSyncBadge.textContent = 'Companion Tab: Closed';
    ui.playerSyncBadge.dataset.state = 'idle';
    if (state.loadedVideoId) mountOrLoadInlinePlayer(state.loadedVideoId);
    if (state.sessionDesired && state.captureSourceType === 'tab') {
      await stopTranslation({ keepCapture: false, reason: 'Companion player tab closed.' });
    }
  } else if (msg.type === 'PLAYER_ERROR') {
    ui.ytErrorTitle.textContent = msg.title || 'YouTube Embed Error';
    ui.ytErrorDesc.textContent = msg.message || 'Embedding restricted.';
    ui.ytErrorOpenLink.href = state.loadedUrl || 'https://www.youtube.com';
    setStageView('error');
  } else if (msg.type === 'PLAYER_STATE') {
    if (msg.title) {
      state.loadedTitle = msg.title;
      ui.loadedLectureTitle.textContent = msg.title;
      ui.isolatedTitleText.textContent = msg.title;
    }
    ui.playerSyncBadge.textContent = msg.state === 'PLAYING' ? 'Companion Tab: Playing Audio ✓' : `Companion Tab: ${msg.state}`;
    ui.playerSyncBadge.dataset.state = msg.state === 'PLAYING' ? 'live' : 'idle';
    setYtBadge(msg.state, msg.state);

    if (!ui.autoPauseCheckbox.checked || !state.sessionDesired || !state.captureActive || state.pausedByUser) return;
    if ((msg.state === 'PAUSED' || msg.state === 'ENDED') && state.translationMode === 'direct-live' && liveClient.state === 'live') {
      state.pausedByPlayer = true;
      await liveClient.stop({ reason: 'Companion tab paused — quota saved.', pauseMode: true, flushDelayMs: 600 });
      playback.flush();
    } else if (msg.state === 'PLAYING' && state.pausedByPlayer && state.translationMode === 'direct-live') {
      state.pausedByPlayer = false;
      await startActiveEngineSession(state.loadedTitle);
    }
  }
};

/* ==========================================================================
   Event Wiring & Bootstrap
   ========================================================================== */
ui.themeToggleBtn.addEventListener('click', () => {
  const order = ['dark', 'light', 'system'];
  const cur = getSavedTheme();
  applyTheme(order[(order.indexOf(cur) + 1) % order.length]);
});
for (const r of ui.themePrefRadios) r.addEventListener('change', () => { if (r.checked) applyTheme(r.value); });

ui.diagToggleBtn.addEventListener('click', () => {
  const open = ui.diagPanel.hidden;
  ui.diagPanel.hidden = !open;
  ui.diagToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
});
ui.diagResetBtn.addEventListener('click', () => diagnostics.reset());

for (const r of ui.modeRadios) {
  r.addEventListener('change', () => {
    if (r.checked) {
      state.translationMode = r.value;
      syncActiveEngineBanner();
    }
  });
}

ui.ytForm.addEventListener('submit', (e) => { e.preventDefault(); loadYouTubeUrlFromInput(); });
ui.openPlayerTabBtn.addEventListener('click', () => {
  if (ui.ytUrlInput.value.trim() && !state.loadedVideoId) {
    if (!loadYouTubeUrlFromInput()) return;
  }
  openPlayingCompanionTab();
});
ui.focusIsolatedBtn.addEventListener('click', () => { if (state.playerWindow && !state.playerWindow.closed) state.playerWindow.focus(); });
ui.returnInlineBtn.addEventListener('click', () => {
  state.usingIsolatedTab = false;
  if (state.loadedVideoId) mountOrLoadInlinePlayer(state.loadedVideoId);
  else setStageView('empty');
});

ui.startStopBtn.addEventListener('click', async () => {
  if (state.sessionDesired || state.captureActive) await stopTranslation();
  else await startTabCaptureAndTranslate();
});
ui.pauseResumeBtn.addEventListener('click', togglePauseResume);

ui.targetLangSelect.addEventListener('change', async () => {
  populateModularVoices();
  if (state.sessionDesired && state.captureActive && !state.pausedByUser) {
    playback.flush();
    modularClient.flushPlayback();
    await startActiveEngineSession(state.loadedTitle);
  }
});
ui.voiceSelect.addEventListener('change', async () => {
  syncActiveEngineBanner();
  if (state.sessionDesired && state.captureActive && state.translationMode === 'direct-live' && !state.pausedByUser) {
    playback.flush();
    await startActiveEngineSession(state.loadedTitle);
  }
});
ui.modularVoiceSelect.addEventListener('change', syncActiveEngineBanner);

const onOrigSliderEvent = () => applyOriginalVolume(ui.origVolumeSlider.value, { fromUser: true, persist: true });
ui.origVolumeSlider.addEventListener('input', onOrigSliderEvent);
ui.origVolumeSlider.addEventListener('change', onOrigSliderEvent);
ui.muteOrigBtn.addEventListener('click', () => {
  const lastPct = Math.round((state.lastNonZeroOrigVolume || 0.05) * 100);
  const { nextPct, lastNonZeroPct } = toggleMutePercent(state.originalVolumePct, lastPct, 5);
  state.lastNonZeroOrigVolume = lastNonZeroPct / 100;
  applyOriginalVolume(nextPct, { fromUser: true, persist: true });
});
const onTransSliderEvent = () => applyTranslatedVolume(ui.transVolumeSlider.value);
ui.transVolumeSlider.addEventListener('input', onTransSliderEvent);
ui.transVolumeSlider.addEventListener('change', onTransSliderEvent);
ui.muteTransBtn?.addEventListener('click', () => {
  state.translatedMuted = !state.translatedMuted;
  playback.setMuted(state.translatedMuted);
  modularClient.setMuted(state.translatedMuted);
  if (state.tauriDesktop && window.__TAURI__?.core?.invoke) {
    const vol = Number(ui.transVolumeSlider.value) / 100;
    window.__TAURI__.core.invoke('set_playback_volume', { volume: state.translatedMuted ? 0 : vol }).catch(() => {});
  }
  if (state.studioAudioEl) state.studioAudioEl.muted = state.translatedMuted;
  ui.muteTransBtn.textContent = state.translatedMuted ? 'Unmute Voice' : 'Mute Voice';
  ui.muteTransBtn.setAttribute('aria-pressed', state.translatedMuted ? 'true' : 'false');
  if (ui.miniMuteBtn) {
    ui.miniMuteBtn.textContent = state.translatedMuted ? 'Unmute' : 'Mute';
    ui.miniMuteBtn.setAttribute('aria-pressed', state.translatedMuted ? 'true' : 'false');
  }
});
ui.miniPauseBtn?.addEventListener('click', togglePauseResume);
ui.miniMuteBtn?.addEventListener('click', () => ui.muteTransBtn?.click());
ui.miniStopBtn?.addEventListener('click', () => stopTranslation());
ui.speedSlider.addEventListener('input', () => {
  const rate = Number(ui.speedSlider.value) / 100;
  ui.speedVal.textContent = `${rate.toFixed(2)}×`;
  syncSlider(ui.speedSlider, `${rate.toFixed(2)} times`);
  playback.setPlaybackRate(rate);
  modularClient.setPlaybackRate(rate);
});

ui.runLiveModeABtn.addEventListener('click', () => runLiveBundledTest('direct-live'));
ui.runLiveModeBBtn.addEventListener('click', () => runLiveBundledTest('modular-studio'));
ui.startLocalTestBtn.addEventListener('click', startLocalFileTest);

for (const btn of ui.demoAbBtns) {
  btn.addEventListener('click', async () => {
    state.demoActiveTab = btn.dataset.demoTrack;
    for (const b of ui.demoAbBtns) b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    populateDemoVariants();
    await applyDemoTrack({ preserveProgress: true });
  });
}
ui.demoVariantSelect.addEventListener('change', () => applyDemoTrack({ preserveProgress: true }));
ui.demoPlayBtn.addEventListener('click', async () => {
  ensureDemoAudio();
  if (!state.demoAudioEl.src) await applyDemoTrack();
  stopVoiceStudioPlayback();
  connectDemoAnalyser();
  if (state.demoAnalyserCtx?.state === 'suspended') await state.demoAnalyserCtx.resume();
  if (state.demoAudioEl.paused) await state.demoAudioEl.play();
  else state.demoAudioEl.pause();
});
ui.demoSeekSlider.addEventListener('input', () => {
  state.demoSeeking = true;
  if (state.demoAudioEl?.duration > 0) {
    ui.demoTimeCur.textContent = fmtClock((Number(ui.demoSeekSlider.value) / 1000) * state.demoAudioEl.duration);
    syncSlider(ui.demoSeekSlider);
  }
});
ui.demoSeekSlider.addEventListener('change', () => {
  if (state.demoAudioEl?.duration > 0) state.demoAudioEl.currentTime = (Number(ui.demoSeekSlider.value) / 1000) * state.demoAudioEl.duration;
  state.demoSeeking = false;
});
ui.demoVolSlider.addEventListener('input', () => {
  syncSlider(ui.demoVolSlider);
  if (state.demoAudioEl) state.demoAudioEl.volume = Number(ui.demoVolSlider.value) / 100;
});

for (const btn of ui.voiceFilterBtns) {
  btn.addEventListener('click', () => {
    state.voiceFilter = btn.dataset.voiceFilter || 'all';
    for (const b of ui.voiceFilterBtns) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    renderVoiceCards();
  });
}
ui.vsSpeedSlider.addEventListener('input', () => {
  const rate = Number(ui.vsSpeedSlider.value) / 100;
  ui.vsSpeedVal.textContent = `${rate.toFixed(2)}×`;
  syncSlider(ui.vsSpeedSlider);
});

ui.dismissErrorBtn.addEventListener('click', clearError);
ui.clearTranscriptBtn.addEventListener('click', () => {
  ui.arabicTranscriptLog.innerHTML = '';
  ui.translatedTranscriptLog.innerHTML = '';
  ui.safetyFlagsLog.innerHTML = '<p class="empty-note">Guarding 14 critical Islamic terms. No flags raised.</p>';
  state.safetyFlagCount = 0;
  resetLiveSegments();
  ui.safetyAlertCount.hidden = true;
});

window.addEventListener('beforeunload', () => {
  if (liveClient.sessionId && state.csrfToken) {
    fetch(apiUrl('/api/session/end'), {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': state.csrfToken },
      body: JSON.stringify({ sessionId: liveClient.sessionId }),
    }).catch(() => {});
  }
});

function tickTelemetry() {
  if (state.sessionStartedAtMs && state.sessionDesired) {
    ui.sessionDurationVal.textContent = fmtDuration(Date.now() - state.sessionStartedAtMs);
  }
  if (!state.expireTimeIso || liveClient.state !== 'live') {
    ui.tokenExpiryVal.textContent = '—';
    return;
  }
  const rem = Date.parse(state.expireTimeIso) - Date.now();
  if (rem <= 0) { ui.tokenExpiryVal.textContent = 'Renewing...'; return; }
  ui.tokenExpiryVal.textContent = `${Math.floor(rem / 60000)}m ${String(Math.floor((rem % 60000) / 1000)).padStart(2, '0')}s`;
}

function startLiveWaveformLoop() {
  const freq = new Uint8Array(128);
  let wavePhase = 0;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const draw = () => {
    const canvas = ui.liveWaveCanvas;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const { width, height } = canvas;
        ctx.clearRect(0, 0, width, height);
        let activeEngine = null;
        if (playback.isSpeaking) activeEngine = playback;
        else if (modularClient.isPlaying) activeEngine = modularClient;

        if (!reduced) wavePhase += activeEngine ? 0.085 : 0.032;

        if (activeEngine && activeEngine.getFrequencyData(freq)) {
          const destRms = activeEngine.getOutputDestinationRms();
          diagnostics.recordDestinationRms(destRms);
          const pct = Math.min(100, Math.round(destRms * 340));
          ui.outputMeter.value = pct;
          if (ui.miniWaveBar) ui.miniWaveBar.style.width = `${Math.max(8, pct)}%`;
          const bars = 44;
          const step = Math.max(1, Math.floor(freq.length / bars));
          const w = width / bars;
          for (let i = 0; i < bars; i++) {
            const h = Math.max(4, (freq[i * step] / 255) * (height - 8));
            ctx.fillStyle = i % 5 === 0 ? '#dfb868' : '#1ec283';
            ctx.fillRect(i * w + 2, (height - h) / 2, Math.max(2, w * 0.56), h);
          }
        } else {
          const busy = ui.connectionBadge?.dataset?.state === 'connecting' || ui.connectionBadge?.dataset?.state === 'buffering';
          const barPct = busy ? 28 + Math.round(Math.abs(Math.sin(wavePhase)) * 34) : 12 + Math.round(Math.abs(Math.sin(wavePhase * 0.7)) * 10);
          if (ui.miniWaveBar) ui.miniWaveBar.style.width = `${barPct}%`;

          // Living calm dual-ribbon standby trace (shimmers brighter while connecting)
          const layers = [
            { amp: busy ? 12 : 7, freq: 0.022, spd: 1.1, col: busy ? 'rgba(223, 184, 104, 0.78)' : 'rgba(30, 194, 131, 0.52)', lw: 2.0 },
            { amp: busy ? 9 : 4.5, freq: 0.031, spd: -0.8, col: 'rgba(223, 184, 104, 0.36)', lw: 1.4 },
          ];
          for (const l of layers) {
            ctx.beginPath();
            for (let x = 0; x <= width; x += 4) {
              const env = Math.sin((x / width) * Math.PI);
              const y = height / 2 + Math.sin(x * l.freq + wavePhase * l.spd) * l.amp * env;
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = l.col;
            ctx.lineWidth = l.lw;
            ctx.stroke();
          }
        }
      }
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

async function bootstrap() {
  applyTheme(getSavedTheme());
  let initialOrigPct = 5;
  try { initialOrigPct = loadStoredOriginalVolumePercent(window.sessionStorage, 5); } catch {}
  applyOriginalVolume(initialOrigPct, { fromUser: true, persist: false });
  syncSlider(ui.transVolumeSlider, '100 percent');
  syncSlider(ui.speedSlider, '1.00 times');
  syncSlider(ui.demoSeekSlider);
  syncSlider(ui.demoVolSlider);
  syncSlider(ui.vsSpeedSlider);

  // Read-only volume state snapshot for automated verification & diagnostics
  Object.defineProperty(window, '__darsvoiceVolumeDebug', {
    configurable: true,
    get: () => ({
      sliderPct: Number(ui.origVolumeSlider?.value ?? 0),
      displayText: ui.origVolumeVal?.textContent || '',
      storedPct: state.originalVolumePct,
      lastNonZeroOrigPct: Math.round((state.lastNonZeroOrigVolume || 0) * 100),
      origMutedAria: ui.muteOrigBtn?.getAttribute('aria-pressed') === 'true',
      monitorGain: state.originalMonitorGain?.gain?.value ?? null,
      ytSyncedPct: state.ytSyncedOrigPct,
      ytSyncedMuted: state.ytSyncedOrigMuted,
      translatedPct: Number(ui.transVolumeSlider?.value ?? 0),
      translatedMuted: Boolean(state.translatedMuted),
      activeSession: Boolean(state.sessionDesired),
    }),
  });
  setStageView('empty');
  startDemoWaveformLoop();
  startLiveWaveformLoop();

  if (ui.captureCompatNote && (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function')) {
    const isAndroidUa = /Android/i.test(navigator.userAgent);
    ui.captureCompatNote.hidden = isAndroidUa;
  }

  // Seamless Android app handoff (never show a dead-end "Browser Tab Capture Unavailable" card on Android!)
  const isAndroidBrowser = /Android/i.test(navigator.userAgent);
  const isMobileViewport = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth <= 768;

  const buildAndroidIntentUrl = () => {
    const vid = state.loadedVideoId || '';
    const rawUrl = state.loadedUrl || ui.ytUrlInput?.value.trim() || '';
    const lang = ui.targetLangSelect?.value || 'en';
    const voice = ui.voiceSelect?.value || 'auto';
    const qp = new URLSearchParams();
    if (vid) qp.set('v', vid);
    if (rawUrl) qp.set('url', rawUrl);
    qp.set('lang', lang);
    if (voice && voice !== 'auto') qp.set('voice', voice);
    qp.set('autostart', '1');

    const fb = new URL('/dars-room', window.location.origin);
    if (vid) fb.searchParams.set('v', vid);
    if (lang) fb.searchParams.set('lang', lang);
    if (voice && voice !== 'auto') fb.searchParams.set('voice', voice);
    fb.searchParams.set('android_install', '1');
    const encodedFb = encodeURIComponent(fb.toString());
    return `intent://open?${qp.toString()}#Intent;scheme=darsvoice;package=com.darsvoice.companion;S.browser_fallback_url=${encodedFb};end;`;
  };

  const syncAndroidHandoffLinks = () => {
    const href = buildAndroidIntentUrl();
    if (ui.androidOpenAppBtn) ui.androidOpenAppBtn.href = href;
    if (ui.androidDlgRetryBtn) ui.androidDlgRetryBtn.href = href;
    if (ui.androidHandoffDesc) {
      ui.androidHandoffDesc.textContent = state.loadedVideoId
        ? `Ready to transfer video ${state.loadedVideoId} directly into the DarsVoice Android app (${(ui.targetLangSelect?.value || 'en').toUpperCase()}) — zero re-pasting.`
        : 'Your video link and chosen language carry straight into the Android app — zero re-pasting, one screen.';
    }
  };
  window.__darsvoiceSyncAndroidHandoff = syncAndroidHandoffLinks;

  const switchStudioTab = (tabName) => {
    const valid = Object.prototype.hasOwnProperty.call(ui.studioPanels, tabName) ? tabName : 'demo';
    ui.studioTabs.forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.studioTab === valid ? 'true' : 'false');
    });
    for (const [k, panel] of Object.entries(ui.studioPanels)) {
      if (panel) panel.hidden = k !== valid;
    }
    if (valid === 'history') refreshHistory({ keepDetail: true });
    if (valid === 'bookmarks') refreshBookmarks();
  };
  state.switchStudioTabFn = switchStudioTab;
  ui.studioTabs.forEach((btn) => {
    btn.addEventListener('click', () => switchStudioTab(btn.dataset.studioTab));
  });

  // v2.6 Learning Experience controls
  ui.saveTranscriptBtn?.addEventListener('click', saveCurrentTranscriptToHistory);
  ui.historyRefreshBtn?.addEventListener('click', () => refreshHistory({ keepDetail: true }));
  ui.historyDeleteAllBtn?.addEventListener('click', async () => {
    if (!window.confirm('Permanently delete ALL your saved transcript history and linked bookmarks?')) return;
    try {
      const out = await apiJson('/api/transcripts', {
        method: 'DELETE',
        body: JSON.stringify({ confirm: 'DELETE_ALL_HISTORY' }),
      });
      if (ui.historyStatusLine) {
        ui.historyStatusLine.textContent = `Cleared ${out.deletedTranscripts || 0} transcript(s) and ${out.deletedBookmarks || 0} bookmark(s).`;
      }
      state.historyOffset = 0;
      await Promise.all([refreshHistory({ keepDetail: false }), refreshBookmarks()]);
    } catch (err) {
      showError(`Could not clear history: ${err.message}`);
    }
  });
  ui.historySearchInput?.addEventListener('input', () => {
    clearTimeout(state.historySearchTimer);
    state.historySearchTimer = setTimeout(() => {
      state.historyOffset = 0;
      refreshHistory({ keepDetail: true });
    }, 220);
  });
  for (const sel of [ui.historySourceFilter, ui.historyTargetFilter, ui.historySortSelect]) {
    sel?.addEventListener('change', () => {
      state.historyOffset = 0;
      refreshHistory({ keepDetail: true });
    });
  }
  ui.historyPrevBtn?.addEventListener('click', () => {
    state.historyOffset = Math.max(0, state.historyOffset - state.historyLimit);
    refreshHistory({ keepDetail: true });
  });
  ui.historyNextBtn?.addEventListener('click', () => {
    state.historyOffset += state.historyLimit;
    refreshHistory({ keepDetail: true });
  });
  ui.bookmarksRefreshBtn?.addEventListener('click', refreshBookmarks);
  ui.bookmarksSearchInput?.addEventListener('input', () => {
    clearTimeout(state.bookmarksSearchTimer);
    state.bookmarksSearchTimer = setTimeout(refreshBookmarks, 220);
  });
  updateLiveTranscriptBadge();

  // Sync segmented English / বাংলা buttons with underlying #target-language select
  const syncLangSeg = () => {
    const cur = ui.targetLangSelect?.value || 'en';
    ui.langSegBtns.forEach((b) => b.setAttribute('aria-pressed', b.dataset.langBtn === cur ? 'true' : 'false'));
    syncAndroidHandoffLinks();
  };
  ui.langSegBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!ui.targetLangSelect) return;
      ui.targetLangSelect.value = btn.dataset.langBtn || 'en';
      ui.targetLangSelect.dispatchEvent(new Event('change'));
      syncLangSeg();
    });
  });
  ui.targetLangSelect?.addEventListener('change', syncLangSeg);
  ui.voiceSelect?.addEventListener('change', syncAndroidHandoffLinks);
  ui.ytUrlInput?.addEventListener('input', syncAndroidHandoffLinks);
  ui.modeRadios.forEach((r) => {
    r.addEventListener('change', () => {
      if (ui.activeEngineBadge) {
        ui.activeEngineBadge.textContent = r.value === 'modular-studio' && r.checked ? 'Studio Male TTS' : 'Direct Live';
      }
    });
  });

  const jumpToDemo = () => {
    switchStudioTab('demo');
    ui.studioPanels.demo?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  ui.stageJumpDemoBtn?.addEventListener('click', jumpToDemo);
  ui.androidRunSampleBtn?.addEventListener('click', jumpToDemo);
  ui.androidDlgTestBtn?.addEventListener('click', () => {
    ui.androidInstallDialog?.close();
    jumpToDemo();
  });
  ui.androidDlgCloseBtn?.addEventListener('click', () => ui.androidInstallDialog?.close());
  ui.androidInstallDialog?.addEventListener('click', (ev) => {
    if (ev.target === ui.androidInstallDialog) ui.androidInstallDialog.close();
  });

  if (ui.mobileAndroidCard && isMobileViewport && !state.tauriDesktop) {
    ui.mobileAndroidCard.hidden = false;
  }
  if (ui.desktopCaptureBox && (isAndroidBrowser || state.tauriDesktop)) {
    ui.desktopCaptureBox.hidden = true;
  }
  updateTransportButtons();

  // Studio Sidebar navigation & Voluntary bKash Donate Dialog
  ui.openDonateBtn?.addEventListener('click', () => {
    if (typeof ui.donateDialog?.showModal === 'function') ui.donateDialog.showModal();
  });
  ui.accountTrigger?.addEventListener('click', async () => {
    if (ui.accountDeleteConfirm) ui.accountDeleteConfirm.hidden = true;
    await ensureGuestAndAccount();
    if (typeof ui.accountDialog?.showModal === 'function') ui.accountDialog.showModal();
  });
  ui.accountLogoutBtn?.addEventListener('click', async () => {
    try {
      await apiJson('/api/auth/logout', { method: 'POST', body: '{}' });
      if (ui.accountStatusMsg) ui.accountStatusMsg.textContent = 'Signed out cleanly. Switched back to guest mode.';
      await ensureGuestAndAccount();
    } catch (err) {
      if (ui.accountStatusMsg) ui.accountStatusMsg.textContent = err.message;
    }
  });
  ui.accountDeleteBtn?.addEventListener('click', () => {
    if (ui.accountDeleteConfirm) ui.accountDeleteConfirm.hidden = false;
    if (ui.accountDeleteInput) ui.accountDeleteInput.value = '';
  });
  ui.accountDeleteCancel?.addEventListener('click', () => {
    if (ui.accountDeleteConfirm) ui.accountDeleteConfirm.hidden = true;
  });
  ui.accountDeleteSubmit?.addEventListener('click', async () => {
    if ((ui.accountDeleteInput?.value || '').trim() !== 'DELETE') {
      if (ui.accountStatusMsg) ui.accountStatusMsg.textContent = 'Type DELETE exactly to confirm permanent account deletion.';
      return;
    }
    try {
      await apiJson('/api/account', { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) });
      if (ui.accountDeleteConfirm) ui.accountDeleteConfirm.hidden = true;
      if (ui.accountStatusMsg) ui.accountStatusMsg.textContent = 'Your Google account and saved work sessions have been deleted.';
      await ensureGuestAndAccount();
    } catch (err) {
      if (ui.accountStatusMsg) ui.accountStatusMsg.textContent = err.message;
    }
  });
  ui.saveWorkSessionBtn?.addEventListener('click', async () => {
    const defaultTitle = state.loadedTitle || (state.loadedVideoId ? `Lecture ${state.loadedVideoId}` : 'Dars Room Session');
    const title = (window.prompt('Name this work session:', defaultTitle) || '').trim();
    if (!title) return;
    try {
      await ensureGuestAndAccount();
      await apiJson('/api/work-sessions', {
        method: 'POST',
        body: JSON.stringify({
          title,
          videoId: state.loadedVideoId || null,
          sourceUrl: state.loadedUrl || null,
          sourceLanguage: ui.sourceLangSelect?.value || 'ar',
          targetLanguage: ui.targetLangSelect?.value || 'en',
          translationMode: state.translationMode || 'direct-live',
          voiceId: state.translationMode === 'modular-studio' ? (ui.modularVoiceSelect?.value || 'gemini_charon') : (ui.voiceSelect?.value || 'auto'),
          activeBookId: ui.sourceBookSelect?.value || null,
          speed: Number((Number(ui.speedSlider?.value || 100) / 100).toFixed(2)),
        }),
      });
      await refreshSavedWorkSessions();
    } catch (err) {
      showError(`Could not save work session: ${err.message}`);
    }
  });
  document.querySelectorAll('[data-sidebar-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.sidebarTab;
      switchStudioTab(tab);
      ui.studioPanels[tab]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  document.querySelectorAll('[data-sidebar-jump="stage"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  syncLangSeg();

  const syncNetwork = () => {
    if (!ui.networkStatusPill) return;
    const online = navigator.onLine !== false;
    ui.networkStatusPill.dataset.online = online ? 'true' : 'false';
    ui.networkStatusPill.textContent = online ? 'Online' : 'Offline';
    if (!online && state.sessionDesired) {
      setConnectionUi('reconnecting', 'Network offline — waiting for connection...');
    }
  };
  window.addEventListener('online', syncNetwork);
  window.addEventListener('offline', syncNetwork);
  syncNetwork();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.sessionDesired && ui.miniStatusTitle) {
      ui.miniStatusTitle.textContent = 'Running in Background';
    }
  });

  try {
    const [boot, kbStats, demoCat] = await Promise.all([
      apiJson('/api/bootstrap'),
      apiJson('/api/kb/stats').catch(() => null),
      apiJson('/api/demo/catalog').catch(() => null),
    ]);

    state.csrfToken = boot.csrfToken;
    state.apiKeyConfigured = Boolean(boot.apiKeyConfigured);
    state.liveVoices = (boot.voices || []).filter((v) => v.gender === 'male');
    state.cloudStudioVoices = (boot.cloudStudioVoices || []).filter((v) => v.gender === 'male');
    state.localTtsVoices = (boot.localTts?.voices || []).filter((v) => v.gender === 'male');
    state.demoCatalog = demoCat;

    ui.apiBanner.hidden = state.apiKeyConfigured;
    updateQuotaUi(boot.quota);
    renderRecentSessions(boot.recentSessions || []);
    if (boot.auth) {
      renderAccountUi(boot.auth, boot.quota);
    }
    await ensureGuestAndAccount();

    ui.voiceSelect.innerHTML = '';
    for (const v of state.liveVoices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      ui.voiceSelect.appendChild(opt);
    }

    populateModularVoices();
    renderVoiceCards();

    if (kbStats?.books) {
      for (const b of kbStats.books) {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = `${b.english_title} (${b.domain})`;
        ui.sourceBookSelect.appendChild(opt);
      }
    }

    if (demoCat) {
      populateDemoVariants();
      await applyDemoTrack();
    }

    // Deep-link & homepage-composer URL query intake (?v=...&url=...&lang=en|bn&voice=...&android_install=1)
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    if (authError) {
      const authErrorMap = {
        oauth_denied: 'Google sign-in was cancelled. You are still in guest mode.',
        invalid_state: 'Sign-in session expired or looked invalid. Please try again.',
        verification_failed: 'Could not verify the Google sign-in token. Please try again.',
        rate_limited: 'Too many sign-in attempts. Please wait a bit before retrying.',
        not_configured: 'Google Sign-In is not configured on this server yet.',
      };
      showError(authErrorMap[authError] || 'Sign-in could not be completed. Please try again.');
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('auth_error');
      window.history.replaceState({}, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
    }
    const qLang = params.get('lang');
    if (qLang === 'en' || qLang === 'bn') {
      ui.targetLangSelect.value = qLang;
      ui.targetLangSelect.dispatchEvent(new Event('change'));
    }
    const qVoice = params.get('voice');
    if (qVoice && Array.from(ui.voiceSelect.options).some((o) => o.value === qVoice)) {
      ui.voiceSelect.value = qVoice;
    }
    const qVid = params.get('v');
    const qUrl = params.get('url');
    const incomingUrl = qVid && isValidYouTubeVideoId(qVid)
      ? `https://www.youtube.com/watch?v=${qVid}`
      : qUrl || '';
    if (incomingUrl && ui.ytUrlInput) {
      ui.ytUrlInput.value = incomingUrl;
      ui.ytForm?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }
    syncAndroidHandoffLinks();
    if (params.get('android_install') === '1' && typeof ui.androidInstallDialog?.showModal === 'function') {
      ui.androidInstallDialog.showModal();
    }
    const qTab = params.get('tab');
    if (qTab && Object.prototype.hasOwnProperty.call(ui.studioPanels, qTab)) {
      switchStudioTab(qTab);
    }
  } catch (err) {
    showError(`Could not reach local DarsVoice server: ${err.message}`);
  }

  state.telemetryTimer = setInterval(tickTelemetry, 1000);
  playerChannel.postMessage({ type: 'PING' });
}

bootstrap();
