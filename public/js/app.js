import { describeYouTubeError, isValidYouTubeVideoId, parseYouTubeInput } from './youtube-url.js';
import { PcmPlaybackEngine } from './pcm-playback-engine.js';
import { GeminiLiveTranslateClient } from './gemini-live-client.js';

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
  externalTtsUrlInput: $('external-tts-url'),
  kbBadge: $('kb-badge'),

  // Hero & YouTube launcher
  ytForm: $('yt-url-form'),
  ytUrlInput: $('yt-url-input'),
  ytUrlHint: $('yt-url-hint'),
  channelDetectCard: $('channel-detect-card'),
  channelDetectTitle: $('channel-detect-title'),
  channelDetectDesc: $('channel-detect-desc'),
  channelDetectOpen: $('channel-detect-open'),
  channelDetectLive: $('channel-detect-live'),
  recentSessionsWrap: $('recent-sessions-wrap'),
  recentSessionsList: $('recent-sessions-list'),
  heroWaveCanvas: $('hero-waveform-canvas'),
  waveActivityLabel: $('wave-activity-label'),

  // Studio video stage
  stageEmptyState: $('stage-empty-state'),
  stageIsolatedState: $('stage-isolated-state'),
  isolatedTitleText: $('isolated-title-text'),
  isolatedStateDesc: $('isolated-state-desc'),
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

  // Translation console
  modeRadios: document.querySelectorAll('input[name="translation-mode"]'),
  modularModeNotice: $('modular-mode-notice'),
  activeProviderBadge: $('active-provider-badge'),
  targetLangSelect: $('target-language'),
  directVoiceWrap: $('direct-voice-wrap'),
  voiceSelect: $('voice-select'),
  modularVoiceWrap: $('modular-voice-wrap'),
  modularVoiceSelect: $('modular-voice-select'),
  modularVoiceLicense: $('modular-voice-license'),
  voicePipelineNote: $('voice-pipeline-note'),
  autoPauseCheckbox: $('auto-pause-sync'),

  startStopBtn: $('start-stop-btn'),
  pauseResumeBtn: $('pause-resume-btn'),
  origVolumeSlider: $('original-volume'),
  origVolumeVal: $('original-volume-val'),
  muteOrigBtn: $('mute-original-btn'),
  transVolumeSlider: $('translated-volume'),
  transVolumeVal: $('translated-volume-val'),
  speedSlider: $('playback-speed'),
  speedVal: $('playback-speed-val'),

  connectionBadge: $('connection-badge'),
  connectionDetail: $('connection-detail'),
  sessionDurationVal: $('session-duration-val'),
  syncStatusVal: $('sync-status-val'),
  latencyVal: $('latency-val'),
  tokenExpiryVal: $('token-expiry-val'),
  renewalCountVal: $('renewal-count-val'),
  inputMeter: $('input-meter'),
  outputMeter: $('output-meter'),
  speakingIndicator: $('speaking-indicator'),
  quotaSessions: $('quota-sessions'),
  quotaTpm: $('quota-tpm'),
  quotaTpmBar: $('quota-tpm-bar'),
  quotaDaily: $('quota-daily'),
  quotaModel: $('quota-model'),

  // Reference panel
  safetyAlertCount: $('safety-alert-count'),
  refBookDetail: $('ref-book-detail'),
  safetyFlagsLog: $('safety-flags-log'),
  kbReferencesLog: $('kb-references-log'),
  arabicTranscriptLog: $('arabic-transcript-log'),
  translatedTranscriptLog: $('translated-transcript-log'),
  clearTranscriptBtn: $('clear-transcript-btn'),

  // Demo library & Test mode
  demoTitle: $('demo-title'),
  demoProvenance: $('demo-provenance'),
  demoRecordingBadge: $('demo-recording-badge'),
  demoAbBtns: document.querySelectorAll('.ab-btn'),
  demoVariantSelect: $('demo-variant-select'),
  demoPlayBtn: $('demo-play-btn'),
  demoTrackLabel: $('demo-current-track-label'),
  demoTimeCur: $('demo-time-cur'),
  demoTimeDur: $('demo-time-dur'),
  demoSeekSlider: $('demo-seek-slider'),
  demoWaveCanvas: $('demo-waveform-canvas'),
  demoVolSlider: $('demo-vol-slider'),
  demoSpeedSelect: $('demo-speed-select'),
  demoMetaMode: $('demo-meta-mode'),
  demoMetaEngine: $('demo-meta-engine'),
  demoMetaLicense: $('demo-meta-license'),
  demoMetaNote: $('demo-meta-note'),
  demoTextAr: $('demo-text-ar'),
  demoTextEn: $('demo-text-en'),
  demoTextBn: $('demo-text-bn'),
  runLiveDemoTestBtn: $('run-live-demo-test-btn'),
  runLocalPipelineTestBtn: $('run-local-pipeline-test-btn'),
  testModeOutput: $('test-mode-output'),
  localFileInput: $('local-audio-file'),
  localAudioPlayer: $('local-audio-player'),
  startLocalTestBtn: $('start-local-test-btn'),
  localTestStatus: $('local-test-status'),

  // Voice studio
  voiceFilterBtns: document.querySelectorAll('.filter-pill'),
  vsStyleSelect: $('vs-style-select'),
  vsSpeedSlider: $('vs-speed-slider'),
  vsSpeedVal: $('vs-speed-val'),
  vsPhraseSelect: $('vs-phrase-select'),
  vsStatusLine: $('vs-status-line'),
  voiceCardsGrid: $('voice-cards-grid'),
};

const YT_STATE_NAMES = {
  [-1]: 'UNSTARTED',
  0: 'ENDED',
  1: 'PLAYING',
  2: 'PAUSED',
  3: 'BUFFERING',
  5: 'CUED',
};

const CUSTOM_TERMINOLOGY_PHRASES = {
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

  // YouTube official IFrame API player state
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
  playerTabState: 'UNKNOWN',
  lastNonZeroOrigVolume: 0.12,

  // Voice catalog & Studio audio player
  liveVoices: [],
  localTtsVoices: [],
  voiceFilter: 'all',
  studioAudioEl: null,
  studioObjectUrl: null,
  studioPlayingVoiceId: null,

  // Built-in Demo Library state
  demoCatalog: null,
  demoActiveTab: 'arabic', // 'arabic' | 'en' | 'bn'
  demoAudioEl: null,
  demoAnalyserCtx: null,
  demoAnalyser: null,
  demoMediaSrc: null,
  demoSeeking: false,

  // Active live audio capture graph
  captureActive: false,
  captureSourceType: null, // 'tab' | 'file' | 'demo-live'
  captureStream: null,
  captureCtx: null,
  captureSourceNode: null,
  captureWorkletNode: null,
  originalMonitorGain: null,
  silentSinkGain: null,
  localAudioObjectUrl: null,

  // Live translation session
  sessionDesired: false,
  pausedByUser: false,
  pausedByPlayer: false,
  sessionStartedAtMs: null,
  expireTimeIso: null,
  renewalCount: 0,
  telemetryTimer: null,
  liveInputRms: 0,
  liveOutputRms: 0,

  // Reference & safety gate
  safetyFlagCount: 0,
  latestArabicChunk: '',
  latestTranslatedChunk: '',
  inspectTimer: null,
};

const playerChannel = new BroadcastChannel('darsvoice-player');

/* ==========================================================================
   Theme Management (Default Obsidian Dark, Light Parchment, System)
   ========================================================================== */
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
  if (meta) {
    meta.content = mode === 'system' ? 'light dark' : mode;
  }
  try {
    localStorage.setItem('darsvoice-theme-v11', mode);
  } catch {
    // Ignore
  }
  ui.themeToggleLabel.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
  for (const r of ui.themePrefRadios) {
    r.checked = r.value === mode;
  }
}

function syncSliderTrack(slider, valueText) {
  if (!slider) return;
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 100;
  const val = Number(slider.value) || 0;
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  slider.style.setProperty('--control-value', `${pct.toFixed(1)}%`);
  if (valueText) slider.setAttribute('aria-valuetext', valueText);
}

/* ==========================================================================
   API & Formatting Helpers
   ========================================================================== */
async function apiJson(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (state.csrfToken && (options.method || 'GET').toUpperCase() !== 'GET') {
    headers['x-darsvoice-csrf'] = state.csrfToken;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed with HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = data.code || 'HTTP_ERROR';
    err.quota = data.quota;
    throw err;
  }
  return data;
}

function showError(message) {
  ui.errorMessage.textContent = message;
  ui.errorBanner.hidden = false;
}

function clearError() {
  ui.errorBanner.hidden = true;
  ui.errorMessage.textContent = '';
}

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/* ==========================================================================
   Real-Data Acoustic Waveform Renderer (ZERO fake live audio activity!)
   ========================================================================== */
function drawIdleBaseline(canvas, color) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.stroke();
}

function drawSpectrumBars(canvas, dataArray, activeColor, accentColor) {
  if (!canvas || !dataArray) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const bars = 44;
  const step = Math.max(1, Math.floor(dataArray.length / bars));
  const barW = width / bars;
  for (let i = 0; i < bars; i++) {
    const mag = dataArray[i * step] / 255;
    const h = Math.max(3, mag * (height - 8));
    const x = i * barW + barW * 0.22;
    const y = (height - h) / 2;
    ctx.fillStyle = i % 5 === 0 ? accentColor : activeColor;
    ctx.fillRect(x, y, Math.max(2, barW * 0.56), h);
  }
}

function drawLiveRmsWaveform(canvas, inRms, outRms) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  const bars = 44;
  const barW = width / bars;
  const energy = Math.min(1, Math.max(inRms * 3.8, outRms * 3.8));
  const phase = performance.now() / 160;
  for (let i = 0; i < bars; i++) {
    const env = Math.sin((i / (bars - 1)) * Math.PI);
    const wave = 0.55 + 0.45 * Math.sin(phase + i * 0.55);
    const h = Math.max(3, energy * env * wave * (height - 10));
    const x = i * barW + barW * 0.22;
    ctx.fillStyle = outRms > 0.01 ? '#1cb37d' : '#dfba67';
    ctx.fillRect(x, (height - h) / 2, Math.max(2, barW * 0.56), h);
  }
}

function startWaveformLoop() {
  const demoFreqData = new Uint8Array(128);
  const tick = () => {
    const demoPlaying = Boolean(state.demoAudioEl && !state.demoAudioEl.paused && !state.demoAudioEl.ended);
    const liveActive = liveClient.state === 'live' && (state.liveInputRms > 0.008 || state.liveOutputRms > 0.008);

    if (demoPlaying && state.demoAnalyser) {
      state.demoAnalyser.getByteFrequencyData(demoFreqData);
      drawSpectrumBars(ui.demoWaveCanvas, demoFreqData, '#1cb37d', '#dfba67');
      drawSpectrumBars(ui.heroWaveCanvas, demoFreqData, '#1cb37d', '#dfba67');
      ui.waveActivityLabel.dataset.active = 'true';
      ui.waveActivityLabel.textContent = `Demo Playing (${state.demoActiveTab.toUpperCase()})`;
    } else if (liveActive) {
      drawLiveRmsWaveform(ui.heroWaveCanvas, state.liveInputRms, state.liveOutputRms);
      drawIdleBaseline(ui.demoWaveCanvas, 'rgba(130, 155, 145, 0.35)');
      ui.waveActivityLabel.dataset.active = 'true';
      ui.waveActivityLabel.textContent = state.liveOutputRms > 0.01 ? 'Live Translated Voice' : 'Live Arabic Signal';
    } else {
      drawIdleBaseline(ui.heroWaveCanvas, 'rgba(130, 155, 145, 0.35)');
      drawIdleBaseline(ui.demoWaveCanvas, 'rgba(130, 155, 145, 0.35)');
      ui.waveActivityLabel.dataset.active = 'false';
      ui.waveActivityLabel.textContent =
        state.studioPlayingVoiceId ? `Auditioning ${state.studioPlayingVoiceId}` : 'Standby (No Active Audio)';
    }

    // Gentle decay on live meters between callbacks
    state.liveInputRms *= 0.88;
    state.liveOutputRms *= 0.88;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ==========================================================================
   Official YouTube IFrame Player API Integration (Main Listening Studio)
   ========================================================================== */
function setStageView(view) {
  ui.stageEmptyState.hidden = view !== 'empty';
  ui.stageIsolatedState.hidden = view !== 'isolated';
  ui.stageErrorState.hidden = view !== 'error';
  ui.mainYtPlayerWrap.hidden = view !== 'video';
}

function setYtPlaybackBadge(stateLabel, dataState = 'empty') {
  ui.ytPlaybackBadge.textContent = `Player: ${stateLabel}`;
  ui.ytPlaybackBadge.dataset.state = dataState;
}

function ensureYouTubeApiLoaded() {
  if (window.YT && typeof window.YT.Player === 'function') {
    state.ytApiReady = true;
    return;
  }
  if (state.ytApiLoading) return;
  state.ytApiLoading = true;
  window.onYouTubeIframeAPIReady = () => {
    state.ytApiReady = true;
    state.ytApiLoading = false;
    if (state.pendingInlineVideoId) {
      mountOrLoadMainYouTubePlayer(state.pendingInlineVideoId);
    }
  };
  const s = document.createElement('script');
  s.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(s);
}

function mountOrLoadMainYouTubePlayer(videoId) {
  if (!isValidYouTubeVideoId(videoId)) return;
  state.pendingInlineVideoId = videoId;
  setStageView('video');
  setYtPlaybackBadge('Loading...', 'loading');

  if (!state.ytApiReady) {
    ensureYouTubeApiLoaded();
    return;
  }

  if (state.mainYtPlayer && state.mainYtReady) {
    state.mainYtPlayer.cueVideoById(videoId);
    setYtPlaybackBadge('Cued (Ready to Play)', 'CUED');
    return;
  }

  if (state.mainYtPlayer) {
    try { state.mainYtPlayer.destroy(); } catch {}
    state.mainYtPlayer = null;
    state.mainYtReady = false;
  }

  state.mainYtPlayer = new window.YT.Player('main-yt-player', {
    host: 'https://www.youtube.com',
    width: '100%',
    height: '100%',
    videoId,
    playerVars: {
      rel: 0,
      playsinline: 1,
      enablejsapi: 1,
      origin: window.location.origin,
    },
    events: {
      onReady: () => {
        state.mainYtReady = true;
        setYtPlaybackBadge('Ready (Cued)', 'CUED');
        try {
          const data = state.mainYtPlayer.getVideoData?.();
          if (data?.title) {
            state.loadedTitle = data.title;
            ui.loadedLectureTitle.textContent = data.title;
            recordCurrentSession();
          }
        } catch {}
      },
      onStateChange: (event) => {
        const name = YT_STATE_NAMES[event.data] || 'UNKNOWN';
        setYtPlaybackBadge(name, name);
        try {
          const data = state.mainYtPlayer.getVideoData?.();
          if (data?.title && data.title !== state.loadedTitle) {
            state.loadedTitle = data.title;
            ui.loadedLectureTitle.textContent = data.title;
            recordCurrentSession();
          }
        } catch {}
      },
      onError: (event) => {
        const info = describeYouTubeError(event.data, state.loadedUrl);
        setYtPlaybackBadge(`Error ${info.code}`, 'ERROR');
        ui.ytErrorTitle.textContent = info.title;
        ui.ytErrorDesc.textContent = info.message;
        ui.ytErrorOpenLink.href = state.loadedUrl || `https://www.youtube.com/watch?v=${videoId}`;
        setStageView('error');
      },
    },
  });
}

function openIsolatedPlayerTab(videoId, autoplay = false) {
  const url = isValidYouTubeVideoId(videoId) ? `/player.html?v=${encodeURIComponent(videoId)}` : '/player.html';
  if (state.playerWindow && !state.playerWindow.closed) {
    state.playerWindow.focus();
    if (isValidYouTubeVideoId(videoId)) {
      playerChannel.postMessage({ type: 'LOAD_VIDEO', videoId, autoplay });
    }
    state.usingIsolatedTab = true;
    setStageView('isolated');
    return state.playerWindow;
  }
  const win = window.open(url, 'darsvoice-isolated-player');
  if (!win) {
    showError('Popup blocked for the Isolated YouTube Player tab. Allow popups for localhost or use the Chrome/Edge Extension.');
    return null;
  }
  state.playerWindow = win;
  state.usingIsolatedTab = true;
  if (state.mainYtPlayer && state.mainYtReady) {
    try { state.mainYtPlayer.pauseVideo(); } catch {}
  }
  ui.isolatedTitleText.textContent = state.loadedTitle || 'Playing in Echo-Free Isolated Player Tab';
  setStageView('isolated');
  return win;
}

function loadYouTubeUrlFromInput() {
  clearError();
  ui.channelDetectCard.hidden = true;
  const raw = ui.ytUrlInput.value.trim();
  const parsed = parseYouTubeInput(raw, window.location.origin);

  if (!parsed.ok) {
    ui.ytUrlHint.textContent = parsed.error;
    if (parsed.kind === 'channel') {
      ui.channelDetectTitle.textContent = `Official YouTube Channel (${parsed.handle || 'Channel'})`;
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
  ui.ytUrlHint.textContent = `Verified YouTube video ID (${parsed.videoId}) loaded into the official IFrame Player below.`;

  if (state.usingIsolatedTab && state.playerWindow && !state.playerWindow.closed) {
    playerChannel.postMessage({ type: 'LOAD_VIDEO', videoId: parsed.videoId, autoplay: false });
    ui.isolatedTitleText.textContent = state.loadedTitle;
    setStageView('isolated');
  } else {
    state.usingIsolatedTab = false;
    mountOrLoadMainYouTubePlayer(parsed.videoId);
  }

  recordCurrentSession();
  document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return parsed;
}

/* ==========================================================================
   Translation Mode & Engine-Matched Voice Separation
   ========================================================================== */
function syncTranslationModeUi() {
  const checked = document.querySelector('input[name="translation-mode"]:checked');
  state.translationMode = checked ? checked.value : 'direct-live';
  const isModular = state.translationMode === 'modular-studio';

  ui.modularModeNotice.hidden = !isModular;
  ui.directVoiceWrap.hidden = isModular;
  ui.modularVoiceWrap.hidden = !isModular;
  ui.activeProviderBadge.textContent = isModular
    ? 'Mode 2 · Modular Open-Weight (Test)'
    : 'Mode 1 · Gemini 4 Live Direct';

  if (isModular) {
    ui.voicePipelineNote.innerHTML =
      'In Mode 2, audio synthesis uses the selected <strong>local open-weight TTS engine</strong>. Live real-time YouTube translation remains routed through Mode 1 Direct Live until a local CUDA GPU runs Whisper + Qwen3-8B.';
    populateModularVoiceDropdown();
  } else {
    ui.voicePipelineNote.innerHTML =
      'In Mode 1, translated speech is synthesized directly by <strong>Gemini 4 Live Translate</strong>. Auditioning local open-weight voices in the Voice Studio below does not override Gemini&rsquo;s direct voice.';
  }
}

function populateModularVoiceDropdown() {
  const lang = ui.targetLangSelect.value === 'bn' ? 'bn' : 'en';
  const matching = state.localTtsVoices.filter((v) => v.lang === lang);
  ui.modularVoiceSelect.innerHTML = '';
  for (const v of matching) {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.name} — ${v.engineLabel}`;
    opt.dataset.license = v.license;
    ui.modularVoiceSelect.appendChild(opt);
  }
  const first = matching[0];
  ui.modularVoiceLicense.textContent = first ? first.license : 'None installed';
}

/* ==========================================================================
   Built-In "Try DarsVoice" Interactive Demo & Test Mode
   ========================================================================== */
function ensureDemoAudioEngine() {
  if (state.demoAudioEl) return;
  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.preload = 'metadata';
  audio.volume = Number(ui.demoVolSlider.value) / 100;

  audio.addEventListener('loadedmetadata', () => {
    ui.demoTimeDur.textContent = formatClock(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    if (!state.demoSeeking && Number.isFinite(audio.duration) && audio.duration > 0) {
      const ratio = audio.currentTime / audio.duration;
      ui.demoSeekSlider.value = String(Math.round(ratio * 1000));
      syncSliderTrack(ui.demoSeekSlider, `${Math.round(ratio * 100)} percent`);
      ui.demoTimeCur.textContent = formatClock(audio.currentTime);
    }
  });
  audio.addEventListener('play', () => {
    ui.demoPlayBtn.textContent = 'Pause';
    ui.demoPlayBtn.setAttribute('aria-label', 'Pause demonstration audio');
  });
  audio.addEventListener('pause', () => {
    ui.demoPlayBtn.textContent = 'Play';
    ui.demoPlayBtn.setAttribute('aria-label', 'Play demonstration audio');
  });
  audio.addEventListener('ended', () => {
    ui.demoPlayBtn.textContent = 'Play';
  });

  state.demoAudioEl = audio;
}

function connectDemoAnalyser() {
  if (state.demoAnalyser || !state.demoAudioEl) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const src = ctx.createMediaElementSource(state.demoAudioEl);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    analyser.connect(ctx.destination);
    state.demoAnalyserCtx = ctx;
    state.demoAnalyser = analyser;
    state.demoMediaSrc = src;
  } catch {
    // Fallback cleanly without waveform if AudioContext blocked
  }
}

function getSelectedDemoTrackSpec() {
  const cat = state.demoCatalog;
  if (!cat) return null;
  if (state.demoActiveTab === 'arabic') {
    return {
      url: cat.originalAudioUrl,
      label: 'Original Classical Arabic Lecture Sample',
      mode: 'Prerecorded Verified Source Sample',
      engine: 'Locally Generated Classical Arabic (24 kHz)',
      license: 'Redistributable Demo Sample',
      limitation: 'Press B (English) or C (বাংলা) at any moment to A/B compare at the same position.',
    };
  }
  const list = state.demoActiveTab === 'bn' ? cat.bengaliTracks : cat.englishTracks;
  const chosenId = ui.demoVariantSelect.value;
  return list.find((t) => t.id === chosenId) || list[0] || null;
}

function populateDemoVariantSelector() {
  const cat = state.demoCatalog;
  if (!cat) return;
  ui.demoVariantSelect.innerHTML = '';
  if (state.demoActiveTab === 'arabic') {
    const opt = document.createElement('option');
    opt.value = 'orig_ar';
    opt.textContent = 'Original Classical Arabic Audio (43.8s)';
    ui.demoVariantSelect.appendChild(opt);
    ui.demoVariantSelect.disabled = true;
    return;
  }
  ui.demoVariantSelect.disabled = false;
  const list = state.demoActiveTab === 'bn' ? cat.bengaliTracks : cat.englishTracks;
  for (const t of list) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    ui.demoVariantSelect.appendChild(opt);
  }
}

async function applySelectedDemoTrack({ preserveProgress = false, autoPlay = false } = {}) {
  ensureDemoAudioEngine();
  const spec = getSelectedDemoTrackSpec();
  if (!spec || !spec.url) return;

  const prevRatio =
    preserveProgress && state.demoAudioEl.duration > 0
      ? state.demoAudioEl.currentTime / state.demoAudioEl.duration
      : 0;
  const wasPlaying = autoPlay || (!state.demoAudioEl.paused && !state.demoAudioEl.ended);

  ui.demoTrackLabel.textContent = spec.label;
  ui.demoMetaMode.textContent = spec.mode;
  ui.demoMetaEngine.textContent = spec.engine;
  ui.demoMetaLicense.textContent = spec.license;
  ui.demoMetaNote.textContent = spec.limitation;

  const absoluteSrc = new URL(spec.url, window.location.origin).href;
  if (state.demoAudioEl.src !== absoluteSrc) {
    state.demoAudioEl.src = spec.url;
    state.demoAudioEl.playbackRate = Number(ui.demoSpeedSelect.value) || 1.0;
    state.demoAudioEl.load();
    if (preserveProgress && prevRatio > 0.01) {
      const onMeta = () => {
        if (Number.isFinite(state.demoAudioEl.duration) && state.demoAudioEl.duration > 0) {
          state.demoAudioEl.currentTime = Math.min(state.demoAudioEl.duration - 0.2, prevRatio * state.demoAudioEl.duration);
        }
        state.demoAudioEl.removeEventListener('loadedmetadata', onMeta);
      };
      state.demoAudioEl.addEventListener('loadedmetadata', onMeta);
    }
  }

  if (wasPlaying) {
    connectDemoAnalyser();
    if (state.demoAnalyserCtx?.state === 'suspended') {
      await state.demoAnalyserCtx.resume();
    }
    try {
      await state.demoAudioEl.play();
    } catch {
      // Autoplay blocked until direct click
    }
  }
}

async function toggleDemoPlayback() {
  ensureDemoAudioEngine();
  if (!state.demoAudioEl.src) {
    await applySelectedDemoTrack({ preserveProgress: false, autoPlay: false });
  }
  stopVoiceStudioPlayback();
  connectDemoAnalyser();
  if (state.demoAnalyserCtx?.state === 'suspended') {
    await state.demoAnalyserCtx.resume();
  }
  if (state.demoAudioEl.paused) {
    await state.demoAudioEl.play();
  } else {
    state.demoAudioEl.pause();
  }
}

async function runLocalPipelineTestMode() {
  clearError();
  const lang = ui.targetLangSelect.value === 'bn' ? 'bn' : 'en';
  const voiceId = lang === 'bn' ? 'piper_bn_spk0' : 'kokoro_en_george';
  ui.runLocalPipelineTestBtn.disabled = true;
  ui.testModeOutput.hidden = false;
  ui.testModeOutput.textContent = 'Running Stage 2 KB retrieval + Theological Safety Gate + Local Open-Weight TTS test...';

  try {
    const res = await apiJson('/api/test-mode/local-pipeline', {
      method: 'POST',
      body: JSON.stringify({ targetLanguage: lang, voiceId }),
    });

    const hitNames = (res.kbHits || []).map((h) => `${h.arabic} -> ${lang === 'bn' ? h.bengali : h.english}`).join(' · ');
    ui.testModeOutput.innerHTML = '';
    const line1 = document.createElement('p');
    line1.innerHTML = `<strong>Local Component Test Passed (${res.safety.status})</strong> &mdash; ${res.honestLabel}`;
    const line2 = document.createElement('p');
    line2.className = 'field-hint';
    line2.textContent = `Matched Stage 2 KB (${res.kbHits.length} hits): ${hitNames || 'None'} | Protected Terms Checked: ${res.safety.protectedHits.length} | Critical Errors: ${res.safety.criticalCount}`;
    ui.testModeOutput.append(line1, line2);

    // Trigger real local TTS playback of the verified reference translation
    await playVoiceStudioVoice(voiceId, { customText: res.verifiedReferenceText });
  } catch (err) {
    ui.testModeOutput.textContent = `Local pipeline test failed: ${err.message}`;
  } finally {
    ui.runLocalPipelineTestBtn.disabled = false;
  }
}

async function runLiveBundledDemoTest() {
  clearError();
  if (!state.apiKeyConfigured) {
    showError('Live Gemini Test Mode requires GEMINI_API_KEY in local .env. Use the Demo A/B player or Local KB + TTS Test Mode with zero API key.');
    return;
  }
  if (!state.demoCatalog?.originalAudioUrl) {
    showError('Bundled Arabic demonstration clip is unavailable.');
    return;
  }

  ui.testModeOutput.hidden = false;
  ui.testModeOutput.textContent = `Streaming bundled Classical Arabic lecture sample directly into live Gemini 4 Live Translate (${ui.targetLangSelect.value.toUpperCase()})...`;

  await stopTranslation({ keepCapture: false, reason: 'Starting Live Test Mode...' });
  await playback.ensureRunning();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();

  const liveDemoAudio = new Audio(state.demoCatalog.originalAudioUrl);
  liveDemoAudio.crossOrigin = 'anonymous';
  liveDemoAudio.volume = 1.0;

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');

  const sourceNode = ctx.createMediaElementSource(liveDemoAudio);
  const workletNode = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');
  const monitorGain = ctx.createGain();
  monitorGain.gain.value = Number(ui.origVolumeSlider.value) / 100;
  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;

  sourceNode.connect(monitorGain);
  monitorGain.connect(ctx.destination);
  sourceNode.connect(workletNode);
  workletNode.connect(silentSink);
  silentSink.connect(ctx.destination);

  workletNode.port.onmessage = (event) => {
    const { pcmBuffer, rms } = event.data || {};
    if (!pcmBuffer) return;
    state.liveInputRms = rms;
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
    if (liveClient.state === 'live' && !state.pausedByUser) {
      liveClient.sendPcm16kChunk(pcmBuffer, rms);
    }
  };

  if (ctx.state === 'suspended') await ctx.resume();

  state.captureActive = true;
  state.captureSourceType = 'demo-live';
  state.captureCtx = ctx;
  state.captureSourceNode = sourceNode;
  state.captureWorkletNode = workletNode;
  state.originalMonitorGain = monitorGain;
  state.silentSinkGain = silentSink;
  state.sessionDesired = true;
  state.pausedByUser = false;
  state.sessionStartedAtMs = Date.now();
  state.liveDemoAudioEl = liveDemoAudio;
  updateTransportButtons();

  await liveClient.start({
    targetLanguage: ui.targetLangSelect.value,
    voiceId: ui.voiceSelect.value || 'auto',
    lectureTitle: 'Bundled Classical Arabic Demo — Tawheed',
    activeBookId: ui.sourceBookSelect.value || null,
  });

  liveDemoAudio.onended = () => {
    ui.testModeOutput.textContent = 'Live demo audio finished streaming. Draining final spoken translation...';
    setTimeout(() => {
      if (state.captureSourceType === 'demo-live') {
        stopTranslation({ keepCapture: false, reason: 'Live demo test complete.' });
      }
    }, 3500);
  };

  await liveDemoAudio.play();
}

/* ==========================================================================
   Voice Studio Showcase (Real Installed Permissive Voices Only)
   ========================================================================== */
function stopVoiceStudioPlayback() {
  if (state.studioAudioEl) {
    state.studioAudioEl.pause();
    state.studioAudioEl = null;
  }
  if (state.studioObjectUrl) {
    URL.revokeObjectURL(state.studioObjectUrl);
    state.studioObjectUrl = null;
  }
  state.studioPlayingVoiceId = null;
  for (const card of ui.voiceCardsGrid.querySelectorAll('.voice-card-item')) {
    card.dataset.playing = 'false';
    const fill = card.querySelector('.vc-progress-fill');
    if (fill) fill.style.width = '0%';
  }
}

function renderVoiceStudioCards() {
  const filter = state.voiceFilter;
  const visible = state.localTtsVoices.filter((v) => {
    if (filter === 'all') return true;
    if (filter === 'en' || filter === 'bn') return v.lang === filter;
    if (filter === 'male' || filter === 'female') return v.gender === filter;
    return true;
  });

  ui.voiceCardsGrid.innerHTML = '';
  if (visible.length === 0) {
    ui.voiceCardsGrid.innerHTML = '<p class="empty-note">No locally installed voices match this filter.</p>';
    return;
  }

  for (const v of visible) {
    const card = document.createElement('article');
    card.className = 'voice-card-item';
    card.dataset.voiceId = v.id;
    card.dataset.playing = state.studioPlayingVoiceId === v.id ? 'true' : 'false';

    const head = document.createElement('div');
    head.className = 'vc-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.className = 'vc-name';
    h3.textContent = v.name;
    if (v.lang === 'bn') h3.lang = 'bn';
    const role = document.createElement('p');
    role.className = 'vc-role';
    role.textContent = v.role;
    if (v.lang === 'bn') role.lang = 'bn';
    titleWrap.append(h3, role);

    const langPill = document.createElement('span');
    langPill.className = 'vc-tag vc-tag-gold';
    langPill.textContent = `${v.lang === 'bn' ? 'বাংলা' : 'EN'} · ${v.gender === 'female' ? 'Female' : 'Male'}`;
    head.append(titleWrap, langPill);

    const tags = document.createElement('div');
    tags.className = 'vc-tags';
    const engTag = document.createElement('span');
    engTag.className = 'vc-tag';
    engTag.textContent = v.engineLabel;
    const licTag = document.createElement('span');
    licTag.className = 'vc-tag vc-tag-lic';
    licTag.textContent = v.license;
    tags.append(engTag, licTag);
    if (v.recommended) {
      const recTag = document.createElement('span');
      recTag.className = 'vc-tag vc-tag-gold';
      recTag.textContent = 'Audited Top Pick';
      tags.append(recTag);
    }

    const modeP = document.createElement('p');
    modeP.className = 'vc-mode';
    modeP.textContent = `Processing: ${v.processingMode}${v.supportedStyles.length > 1 ? ` · Styles: ${v.supportedStyles.join(', ')}` : ''}`;

    const prog = document.createElement('div');
    prog.className = 'vc-progress';
    const fill = document.createElement('div');
    fill.className = 'vc-progress-fill';
    prog.appendChild(fill);

    const actions = document.createElement('div');
    actions.className = 'vc-actions';
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn btn-primary btn-sm';
    playBtn.textContent = 'Play Preview';
    playBtn.addEventListener('click', () => playVoiceStudioVoice(v.id));

    actions.appendChild(playBtn);
    card.append(head, tags, modeP, prog, actions);
    ui.voiceCardsGrid.appendChild(card);
  }
}

async function playVoiceStudioVoice(voiceId, { customText = '' } = {}) {
  clearError();
  if (state.demoAudioEl && !state.demoAudioEl.paused) {
    state.demoAudioEl.pause();
  }
  stopVoiceStudioPlayback();

  const spec = state.localTtsVoices.find((v) => v.id === voiceId);
  if (!spec) {
    showError(`Voice "${voiceId}" is not installed locally.`);
    return;
  }

  const speed = Number(ui.vsSpeedSlider.value) / 100;
  const style = spec.supportedStyles.includes(ui.vsStyleSelect.value) ? ui.vsStyleSelect.value : spec.supportedStyles[0];
  const phraseKey = ui.vsPhraseSelect.value;
  const textToUse =
    customText ||
    (phraseKey !== 'default' ? CUSTOM_TERMINOLOGY_PHRASES[spec.lang]?.[phraseKey] || '' : '');
  const customEndpoint = ui.externalTtsUrlInput.value.trim();

  const card = ui.voiceCardsGrid.querySelector(`[data-voice-id="${voiceId}"]`);
  const fill = card?.querySelector('.vc-progress-fill');
  if (card) card.dataset.playing = 'true';
  state.studioPlayingVoiceId = voiceId;
  ui.vsStatusLine.textContent = `Loading ${spec.name} (${spec.engineLabel} · ${spec.license})...`;

  try {
    let audioUrl;
    let engineLabel = spec.engineLabel;
    const useBundledFast =
      !customEndpoint &&
      !textToUse &&
      spec.bundledSampleUrl &&
      Math.abs(speed - 1.0) < 0.01 &&
      style === spec.supportedStyles[0];

    if (useBundledFast) {
      audioUrl = spec.bundledSampleUrl;
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (state.csrfToken) headers['x-darsvoice-csrf'] = state.csrfToken;
      const res = await fetch('/api/tts/preview', {
        method: 'POST',
        headers,
        body: JSON.stringify({ voiceId, text: textToUse, speed, style, customEndpoint }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Voice synthesis failed (HTTP ${res.status})`);
      }
      engineLabel = res.headers.get('x-darsvoice-tts-engine') || spec.engineLabel;
      const blob = await res.blob();
      audioUrl = URL.createObjectURL(blob);
      state.studioObjectUrl = audioUrl;
    }

    const audio = new Audio(audioUrl);
    audio.volume = Number(ui.transVolumeSlider.value) / 100;
    if (useBundledFast) audio.playbackRate = speed;
    state.studioAudioEl = audio;

    audio.addEventListener('timeupdate', () => {
      if (fill && Number.isFinite(audio.duration) && audio.duration > 0) {
        fill.style.width = `${Math.min(100, (audio.currentTime / audio.duration) * 100).toFixed(1)}%`;
      }
    });
    audio.addEventListener('ended', () => {
      if (card) card.dataset.playing = 'false';
      if (fill) fill.style.width = '100%';
      state.studioPlayingVoiceId = null;
      ui.vsStatusLine.textContent = `Preview finished: ${spec.name} (${engineLabel} · ${spec.license}) — AI educational narrator.`;
    });

    ui.vsStatusLine.textContent = `Playing ${spec.name} (${engineLabel} · ${spec.license}) — AI educational narrator.`;
    await audio.play();
  } catch (err) {
    stopVoiceStudioPlayback();
    ui.vsStatusLine.textContent = '';
    showError(err.message);
  }
}

/* ==========================================================================
   Live Playback, Gemini Live Client, KB & Safety Gate Inspection
   ========================================================================== */
function setConnectionUi(status, detail) {
  ui.connectionBadge.dataset.state = status;
  const labels = {
    idle: 'Idle',
    connecting: 'Connecting',
    live: 'Live Voice',
    reconnecting: 'Reconnecting',
    paused: 'Paused',
    error: 'Error',
  };
  ui.connectionBadge.textContent = labels[status] || status;
  ui.connectionDetail.textContent = detail || '';
}

function updateQuotaUi(quota) {
  if (!quota) return;
  ui.quotaModel.textContent = quota.model || 'gemini-4-live-translate';
  ui.quotaSessions.textContent = `${quota.activeSessions}/${quota.maxConcurrentSessions} active`;
  ui.quotaTpm.textContent = `${quota.rollingTpm.toLocaleString()} / ${quota.freeTierTpmLimit.toLocaleString()} TPM`;
  ui.quotaTpmBar.value = Math.min(quota.freeTierTpmLimit, quota.rollingTpm);
  ui.quotaTpmBar.max = quota.freeTierTpmLimit;
  ui.quotaDaily.textContent = `${quota.dailyMinutesUsed} / ${quota.dailyMinutesLimit} min · ${quota.sessionsStartedToday}/${quota.dailySessionLimit} sessions`;
  if (quota.cooldownRemainingSec > 0) {
    showError(`Free-tier cooldown active (${quota.cooldownRemainingSec}s). ${quota.lastRateLimitMessage || ''}`.trim());
  }
}

function updateTransportButtons() {
  const active = state.sessionDesired || state.captureActive;
  ui.startStopBtn.textContent = active ? 'Stop Translation' : 'Start Live Translation';
  ui.startStopBtn.dataset.active = active ? 'true' : 'false';
  ui.startStopBtn.setAttribute('aria-pressed', active ? 'true' : 'false');

  ui.pauseResumeBtn.disabled = !active;
  ui.pauseResumeBtn.textContent = state.pausedByUser ? 'Resume' : 'Pause';
  ui.pauseResumeBtn.setAttribute('aria-pressed', state.pausedByUser ? 'true' : 'false');
}

function updateSourceBookDisplay(bookInfo) {
  if (bookInfo && bookInfo.identified && bookInfo.englishTitle) {
    ui.sourceBookBadge.dataset.identified = 'true';
    ui.sourceBookBadge.textContent = `Source book: ${bookInfo.englishTitle}`;
    ui.refBookDetail.textContent = `Identified classical text: ${bookInfo.englishTitle} (${bookInfo.arabicTitle || ''}) — ${bookInfo.domain || 'Islamic Sciences'}. Prioritized in KB retrieval.`;
  } else {
    ui.sourceBookBadge.dataset.identified = 'false';
    ui.sourceBookBadge.textContent = 'Source book: Not identified';
    ui.refBookDetail.textContent = 'Source book: Not identified. Select a classical book in Settings or begin listening.';
  }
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
    const arabic = state.latestArabicChunk.trim();
    const translation = state.latestTranslatedChunk.trim();
    if (!arabic && !translation) return;

    try {
      const res = await apiJson('/api/kb/inspect', {
        method: 'POST',
        body: JSON.stringify({
          arabic,
          translation,
          targetLanguage: ui.targetLangSelect.value,
          lectureTitle: state.loadedTitle || ui.ytUrlInput.value.trim(),
          activeBookId: ui.sourceBookSelect.value || null,
        }),
      });

      if (res.sourceBook?.identified) updateSourceBookDisplay(res.sourceBook);

      if (Array.isArray(res.references) && res.references.length > 0) {
        ui.kbReferencesLog.innerHTML = '';
        for (const hit of res.references.slice(0, 6)) {
          const div = document.createElement('div');
          div.className = 'kb-ref-item';
          const arSpan = document.createElement('span');
          arSpan.lang = 'ar';
          arSpan.dir = 'rtl';
          arSpan.textContent = hit.arabic;
          const strong = document.createElement('strong');
          strong.textContent = ` ${hit.english || ''}`;
          const bnSpan = document.createElement('span');
          bnSpan.lang = 'bn';
          bnSpan.textContent = hit.bengali ? ` · ${hit.bengali}` : '';
          const src = document.createElement('div');
          src.className = 'field-hint';
          src.textContent = `[${hit.kind}] ${hit.source || ''}`;
          div.append(arSpan, strong, bnSpan, src);
          ui.kbReferencesLog.appendChild(div);
        }
      }

      if (res.safety && (!res.safety.passed || res.safety.flags.length > 0)) {
        if (state.safetyFlagCount === 0) ui.safetyFlagsLog.innerHTML = '';
        for (const flag of res.safety.flags) {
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
    } catch {
      // Non-fatal
    }
  }, 1200);
}

const playback = new PcmPlaybackEngine({
  onSpeakingChange: (speaking) => {
    ui.speakingIndicator.dataset.speaking = speaking ? 'true' : 'false';
    ui.speakingIndicator.textContent = speaking
      ? `Speaking (${ui.targetLangSelect.value === 'bn' ? 'বাংলা' : 'English'} Gemini Live Voice)`
      : state.pausedByUser
        ? 'Paused by listener'
        : state.sessionDesired
          ? 'Listening for Arabic speech...'
          : 'Standby — no active live audio stream.';
    if (!speaking) {
      ui.outputMeter.value = 0;
      state.liveOutputRms = 0;
    }
  },
  onStats: ({ rms, syncState }) => {
    state.liveOutputRms = rms;
    ui.outputMeter.value = Math.min(100, Math.round(rms * 320));
    if (syncState) ui.syncStatusVal.textContent = syncState;
  },
});

const liveClient = new GeminiLiveTranslateClient({
  requestToken: async (payload) =>
    apiJson('/api/session/token', { method: 'POST', body: JSON.stringify(payload) }),
  sendHeartbeat: async (payload) =>
    apiJson('/api/session/heartbeat', { method: 'POST', body: JSON.stringify(payload) }),
  endSession: async (sessionId) =>
    apiJson('/api/session/end', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  reportRateLimit: async (sessionId, message) =>
    apiJson('/api/session/rate-limit', {
      method: 'POST',
      body: JSON.stringify({ sessionId, message, cooldownSeconds: 60 }),
    }),
  onAudioChunk: ({ base64Data, sampleRate, firstAudioLatencyMs }) => {
    playback.enqueueBase64Pcm(base64Data, sampleRate);
    if (firstAudioLatencyMs !== null) ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
  },
  onInterrupted: () => playback.flush(),
  onTranscript: ({ source, text, languageCode }) => {
    if (source === 'arabic') {
      state.latestArabicChunk = text;
      appendTranscript(ui.arabicTranscriptLog, text, languageCode || 'ar');
    } else {
      state.latestTranslatedChunk = text;
      appendTranscript(ui.translatedTranscriptLog, text, languageCode || ui.targetLangSelect.value);
    }
    scheduleKbAndSafetyInspection();
  },
  onStatusChange: ({ state: nextState, detail, expireTime, firstAudioLatencyMs, renewalCount, sessionStartedAtMs }) => {
    setConnectionUi(nextState, detail);
    if (expireTime) state.expireTimeIso = expireTime;
    if (Number.isFinite(renewalCount)) {
      state.renewalCount = renewalCount;
      ui.renewalCountVal.textContent = `Proactive renewals: ${renewalCount}`;
    }
    if (sessionStartedAtMs && !state.sessionStartedAtMs) state.sessionStartedAtMs = sessionStartedAtMs;
    if (firstAudioLatencyMs !== null) ui.latencyVal.textContent = `${(firstAudioLatencyMs / 1000).toFixed(2)} s`;
    if (nextState === 'idle') ui.syncStatusVal.textContent = 'Standby';
    else if (nextState === 'connecting' || nextState === 'reconnecting') ui.syncStatusVal.textContent = 'Synchronizing...';
    if (nextState === 'error' && state.sessionDesired) {
      stopTranslation({ keepCapture: false, reason: detail });
    }
  },
  onError: (msg, { fatal } = {}) => {
    showError(msg);
    if (fatal) playback.flush();
  },
  onQuotaUpdate: (quota) => updateQuotaUi(quota),
});

function tickTelemetry() {
  if (state.sessionStartedAtMs && (state.sessionDesired || liveClient.state === 'live')) {
    ui.sessionDurationVal.textContent = formatDuration(Date.now() - state.sessionStartedAtMs);
  }
  if (!state.expireTimeIso || liveClient.state !== 'live') {
    ui.tokenExpiryVal.textContent = '—';
    return;
  }
  const remainMs = Date.parse(state.expireTimeIso) - Date.now();
  if (remainMs <= 0) {
    ui.tokenExpiryVal.textContent = 'Renewing...';
    return;
  }
  const mins = Math.floor(remainMs / 60_000);
  const secs = Math.floor((remainMs % 60_000) / 1000);
  ui.tokenExpiryVal.textContent = `${mins}m ${String(secs).padStart(2, '0')}s`;
}

/* ==========================================================================
   Recent Sessions
   ========================================================================== */
function renderRecentSessions(sessions) {
  if (!Array.isArray(sessions) || sessions.length === 0) {
    ui.recentSessionsWrap.hidden = true;
    return;
  }
  ui.recentSessionsList.innerHTML = '';
  for (const s of sessions.slice(0, 5)) {
    if (!isValidYouTubeVideoId(s.videoId)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-chip';
    btn.textContent = `${s.title || s.videoId} (${s.targetLanguage === 'bn' ? 'BN' : 'EN'})`;
    btn.title = s.url || s.videoId;
    btn.addEventListener('click', () => {
      ui.ytUrlInput.value = s.url || `https://www.youtube.com/watch?v=${s.videoId}`;
      ui.targetLangSelect.value = s.targetLanguage === 'bn' ? 'bn' : 'en';
      syncTranslationModeUi();
      loadYouTubeUrlFromInput();
    });
    ui.recentSessionsList.appendChild(btn);
  }
  ui.recentSessionsWrap.hidden = ui.recentSessionsList.children.length === 0;
}

async function recordCurrentSession() {
  if (!isValidYouTubeVideoId(state.loadedVideoId)) return;
  try {
    const res = await apiJson('/api/sessions/recent', {
      method: 'POST',
      body: JSON.stringify({
        videoId: state.loadedVideoId,
        url: state.loadedUrl || `https://www.youtube.com/watch?v=${state.loadedVideoId}`,
        title: state.loadedTitle || `YouTube Lecture (${state.loadedVideoId})`,
        targetLanguage: ui.targetLangSelect.value,
        voiceId: ui.voiceSelect.value,
        durationSec: state.sessionStartedAtMs ? Math.round((Date.now() - state.sessionStartedAtMs) / 1000) : 0,
      }),
    });
    if (res.sessions) renderRecentSessions(res.sessions);
  } catch {}
}

/* ==========================================================================
   Capture Graph & Live Session Start/Pause/Stop
   ========================================================================== */
async function setupCaptureGraphFromStream(mediaStream, sourceType) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');

  const sourceNode = ctx.createMediaStreamSource(mediaStream);
  const workletNode = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');
  const monitorGain = ctx.createGain();
  monitorGain.gain.value = Number(ui.origVolumeSlider.value) / 100;
  sourceNode.connect(monitorGain);
  monitorGain.connect(ctx.destination);

  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;
  sourceNode.connect(workletNode);
  workletNode.connect(silentSink);
  silentSink.connect(ctx.destination);

  workletNode.port.onmessage = (event) => {
    const { pcmBuffer, rms } = event.data || {};
    if (!pcmBuffer) return;
    state.liveInputRms = rms;
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
    if (liveClient.state === 'live' && !state.pausedByUser) {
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
  if (state.liveDemoAudioEl) {
    state.liveDemoAudioEl.pause();
    state.liveDemoAudioEl.onended = null;
    state.liveDemoAudioEl = null;
  }
  if (state.captureWorkletNode) {
    state.captureWorkletNode.port.onmessage = null;
    try { state.captureWorkletNode.disconnect(); } catch {}
    state.captureWorkletNode = null;
  }
  if (state.captureSourceNode) {
    try { state.captureSourceNode.disconnect(); } catch {}
    state.captureSourceNode = null;
  }
  if (state.originalMonitorGain) {
    try { state.originalMonitorGain.disconnect(); } catch {}
    state.originalMonitorGain = null;
  }
  if (state.silentSinkGain) {
    try { state.silentSinkGain.disconnect(); } catch {}
    state.silentSinkGain = null;
  }
  if (state.captureStream) {
    for (const track of state.captureStream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    state.captureStream = null;
  }
  if (state.captureCtx) {
    try { await state.captureCtx.close(); } catch {}
    state.captureCtx = null;
  }
  state.captureActive = false;
  state.captureSourceType = null;
  state.liveInputRms = 0;
  ui.inputMeter.value = 0;
}

function getSelectedCaptureMode() {
  const checked = document.querySelector('input[name="capture-mode"]:checked');
  return checked ? checked.value : 'isolated-player';
}

async function startTabCaptureAndTranslate() {
  clearError();
  if (!state.apiKeyConfigured) {
    showError('GEMINI_API_KEY is not configured in local .env. Use the built-in Demo Library or Local KB + TTS Test Mode with zero API key.');
    return;
  }

  const mode = getSelectedCaptureMode();
  if (mode === 'isolated-player') {
    if (!state.loadedVideoId && ui.ytUrlInput.value.trim()) {
      const parsed = loadYouTubeUrlFromInput();
      if (!parsed) return;
    }
    const playerOpen = state.playerTabReady || (state.playerWindow && !state.playerWindow.closed);
    if (!playerOpen) {
      if (!state.loadedVideoId) {
        showError('Paste a valid YouTube lecture URL first, or switch Capture Workflow to "Any Open YouTube Tab" in Settings.');
        return;
      }
      openIsolatedPlayerTab(state.loadedVideoId, false);
      setConnectionUi('idle', 'Isolated Player Tab opened. Return here and press Start Live Translation to select that tab.');
      return;
    }
  }

  await playback.ensureRunning();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();

  let displayStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        suppressLocalAudioPlayback: true,
      },
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      systemAudio: 'exclude',
    });
  } catch (err) {
    if (err.name === 'NotAllowedError') {
      setConnectionUi('idle', 'Tab audio capture was cancelled.');
    } else {
      showError(`Tab audio capture failed: ${err.message}`);
    }
    return;
  }

  for (const vTrack of displayStream.getVideoTracks()) vTrack.stop();
  const audioTracks = displayStream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const t of displayStream.getTracks()) t.stop();
    showError('No tab audio track was shared. Re-click Start Live Translation and keep "Also share tab audio" checked.');
    return;
  }

  const audioOnlyStream = new MediaStream(audioTracks);
  audioTracks[0].onended = () => stopTranslation({ keepCapture: false, reason: 'Tab audio sharing stopped.' });

  await teardownCaptureGraph();
  await setupCaptureGraphFromStream(audioOnlyStream, 'tab');

  state.sessionDesired = true;
  state.pausedByUser = false;
  state.pausedByPlayer = false;
  state.sessionStartedAtMs = Date.now();
  updateTransportButtons();

  await liveClient.start({
    targetLanguage: ui.targetLangSelect.value,
    voiceId: ui.voiceSelect.value || 'auto',
    lectureTitle: state.loadedTitle,
    activeBookId: ui.sourceBookSelect.value || null,
  });

  if (mode === 'isolated-player' && state.playerTabReady) {
    playerChannel.postMessage({ type: 'PLAY' });
  }
}

async function togglePauseResume() {
  if (!state.sessionDesired || !state.captureActive) return;
  if (!state.pausedByUser) {
    state.pausedByUser = true;
    await playback.setPaused(true);
    if (state.liveDemoAudioEl) state.liveDemoAudioEl.pause();
    if (state.playerTabReady) playerChannel.postMessage({ type: 'PAUSE' });
    await liveClient.stop({ reason: 'Paused by listener (free quota conserved).', pauseMode: true, flushDelayMs: 600 });
    updateTransportButtons();
  } else {
    state.pausedByUser = false;
    await playback.setPaused(false);
    playback.resetSessionMetrics();
    await liveClient.start({
      targetLanguage: ui.targetLangSelect.value,
      voiceId: ui.voiceSelect.value || 'auto',
      lectureTitle: state.loadedTitle,
      activeBookId: ui.sourceBookSelect.value || null,
    });
    if (state.liveDemoAudioEl) state.liveDemoAudioEl.play().catch(() => {});
    if (state.playerTabReady) playerChannel.postMessage({ type: 'PLAY' });
    updateTransportButtons();
  }
}

async function startLocalFileTest() {
  clearError();
  const file = ui.localFileInput.files?.[0];
  if (!file) {
    showError('Select a local Arabic WAV/MP3/M4A lecture clip first.');
    return;
  }
  if (!state.apiKeyConfigured) {
    showError('GEMINI_API_KEY is not configured in local .env.');
    return;
  }

  await stopTranslation({ keepCapture: false, reason: 'Switching to local file stream...' });
  await playback.ensureRunning();
  playback.setVolume(Number(ui.transVolumeSlider.value) / 100);
  playback.setPlaybackRate(Number(ui.speedSlider.value) / 100);
  playback.resetSessionMetrics();

  if (state.localAudioObjectUrl) {
    URL.revokeObjectURL(state.localAudioObjectUrl);
    state.localAudioObjectUrl = null;
  }
  const freshAudio = document.createElement('audio');
  freshAudio.id = 'local-audio-player';
  freshAudio.controls = true;
  ui.localAudioPlayer.replaceWith(freshAudio);
  ui.localAudioPlayer = freshAudio;

  const objectUrl = URL.createObjectURL(file);
  state.localAudioObjectUrl = objectUrl;
  ui.localAudioPlayer.src = objectUrl;
  ui.localAudioPlayer.volume = 1.0;

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.audioWorklet.addModule('/js/pcm-capture-worklet.js');

  const sourceNode = ctx.createMediaElementSource(ui.localAudioPlayer);
  const workletNode = new AudioWorkletNode(ctx, 'pcm16k-capture-processor');
  const monitorGain = ctx.createGain();
  monitorGain.gain.value = Number(ui.origVolumeSlider.value) / 100;
  const silentSink = ctx.createGain();
  silentSink.gain.value = 0;

  sourceNode.connect(monitorGain);
  monitorGain.connect(ctx.destination);
  sourceNode.connect(workletNode);
  workletNode.connect(silentSink);
  silentSink.connect(ctx.destination);

  workletNode.port.onmessage = (event) => {
    const { pcmBuffer, rms } = event.data || {};
    if (!pcmBuffer) return;
    state.liveInputRms = rms;
    ui.inputMeter.value = Math.min(100, Math.round(rms * 350));
    if (liveClient.state === 'live' && !state.pausedByUser) {
      liveClient.sendPcm16kChunk(pcmBuffer, rms);
    }
  };

  if (ctx.state === 'suspended') await ctx.resume();

  state.captureActive = true;
  state.captureSourceType = 'file';
  state.captureCtx = ctx;
  state.captureSourceNode = sourceNode;
  state.captureWorkletNode = workletNode;
  state.originalMonitorGain = monitorGain;
  state.silentSinkGain = silentSink;
  state.sessionDesired = true;
  state.pausedByUser = false;
  state.sessionStartedAtMs = Date.now();
  updateTransportButtons();

  ui.localTestStatus.textContent = `Streaming "${file.name}" to Gemini 4 Live Translate...`;

  await liveClient.start({
    targetLanguage: ui.targetLangSelect.value,
    voiceId: ui.voiceSelect.value || 'auto',
    lectureTitle: file.name,
    activeBookId: ui.sourceBookSelect.value || null,
  });

  ui.localAudioPlayer.onended = () => {
    ui.localTestStatus.textContent = 'Clip finished. Draining final translated voice...';
    setTimeout(() => {
      if (state.captureSourceType === 'file') {
        stopTranslation({ keepCapture: false, reason: 'Local test clip ended.' });
      }
    }, 3500);
  };
  await ui.localAudioPlayer.play();
}

async function stopTranslation({ keepCapture = false, reason = 'Stopped by user.' } = {}) {
  const hadSession = Boolean(state.sessionStartedAtMs);
  state.sessionDesired = keepCapture;
  state.pausedByUser = false;
  state.pausedByPlayer = false;

  await playback.setPaused(false);
  playback.flush();
  await liveClient.stop({ reason, pauseMode: false, flushDelayMs: 0 });

  if (!keepCapture) {
    if (state.captureSourceType === 'file') {
      ui.localAudioPlayer.pause();
      ui.localAudioPlayer.onended = null;
    }
    await teardownCaptureGraph();
    if (hadSession) recordCurrentSession();
    state.sessionStartedAtMs = null;
    ui.sessionDurationVal.textContent = '00:00:00';
  }

  state.expireTimeIso = null;
  ui.tokenExpiryVal.textContent = '—';
  updateTransportButtons();
}

async function handleLiveSettingChange() {
  populateModularVoiceDropdown();
  if (!state.sessionDesired || !state.captureActive || state.pausedByPlayer || state.pausedByUser) return;
  clearError();
  playback.flush();
  playback.resetSessionMetrics();
  await liveClient.start({
    targetLanguage: ui.targetLangSelect.value,
    voiceId: ui.voiceSelect.value || 'auto',
    lectureTitle: state.loadedTitle,
    activeBookId: ui.sourceBookSelect.value || null,
  });
}

/* ==========================================================================
   Isolated Player Tab BroadcastChannel Sync
   ========================================================================== */
playerChannel.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'PLAYER_READY' || msg.type === 'PONG') {
    state.playerTabReady = true;
    ui.playerSyncBadge.textContent = 'Isolated Tab: Connected';
    ui.playerSyncBadge.dataset.connected = 'true';
    if (msg.title) state.loadedTitle = msg.title;
  } else if (msg.type === 'PLAYER_CLOSING') {
    state.playerTabReady = false;
    state.usingIsolatedTab = false;
    ui.playerSyncBadge.textContent = 'Isolated Tab: Closed';
    ui.playerSyncBadge.dataset.connected = 'false';
    if (state.loadedVideoId) mountOrLoadMainYouTubePlayer(state.loadedVideoId);
    if (state.sessionDesired && state.captureSourceType === 'tab') {
      await stopTranslation({ keepCapture: false, reason: 'Isolated YouTube player tab closed.' });
    }
  } else if (msg.type === 'PLAYER_ERROR') {
    ui.ytErrorTitle.textContent = msg.title || 'YouTube Embedding Error';
    ui.ytErrorDesc.textContent = msg.message || 'YouTube reported an embedding restriction.';
    ui.ytErrorOpenLink.href = state.loadedUrl || 'https://www.youtube.com';
    setStageView('error');
  } else if (msg.type === 'PLAYER_STATE') {
    state.playerTabState = msg.state;
    if (msg.title) {
      state.loadedTitle = msg.title;
      ui.loadedLectureTitle.textContent = msg.title;
      ui.isolatedTitleText.textContent = msg.title;
    }
    ui.playerSyncBadge.textContent = `Isolated Tab: ${msg.state}`;
    ui.playerSyncBadge.dataset.connected = 'true';
    setYtPlaybackBadge(msg.state, msg.state);

    if (!ui.autoPauseCheckbox.checked || !state.sessionDesired || !state.captureActive || state.pausedByUser) return;
    if (msg.state === 'PAUSED' || msg.state === 'ENDED') {
      if (liveClient.state === 'live' || liveClient.state === 'connecting') {
        state.pausedByPlayer = true;
        await liveClient.stop({
          reason: msg.state === 'ENDED' ? 'Lecture ended — quota conserved.' : 'Lecture paused — quota conserved.',
          pauseMode: true,
          flushDelayMs: 900,
        });
        playback.flush();
      }
    } else if (msg.state === 'PLAYING' && state.pausedByPlayer) {
      state.pausedByPlayer = false;
      playback.resetSessionMetrics();
      await liveClient.start({
        targetLanguage: ui.targetLangSelect.value,
        voiceId: ui.voiceSelect.value || 'auto',
        lectureTitle: state.loadedTitle,
        activeBookId: ui.sourceBookSelect.value || null,
      });
    }
  }
};

/* ==========================================================================
   Event Bindings
   ========================================================================== */
ui.themeToggleBtn.addEventListener('click', () => {
  const order = ['dark', 'light', 'system'];
  const current = getSavedTheme();
  applyTheme(order[(order.indexOf(current) + 1) % order.length]);
});

for (const r of ui.themePrefRadios) {
  r.addEventListener('change', () => {
    if (r.checked) applyTheme(r.value);
  });
}

for (const r of ui.modeRadios) {
  r.addEventListener('change', syncTranslationModeUi);
}

ui.ytForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loadYouTubeUrlFromInput();
});

ui.openPlayerTabBtn.addEventListener('click', () => {
  if (ui.ytUrlInput.value.trim() && !state.loadedVideoId) {
    const parsed = loadYouTubeUrlFromInput();
    if (!parsed) return;
  }
  openIsolatedPlayerTab(state.loadedVideoId || '', false);
});

ui.focusIsolatedBtn.addEventListener('click', () => {
  if (state.playerWindow && !state.playerWindow.closed) state.playerWindow.focus();
});

ui.returnInlineBtn.addEventListener('click', () => {
  state.usingIsolatedTab = false;
  if (state.loadedVideoId) mountOrLoadMainYouTubePlayer(state.loadedVideoId);
  else setStageView('empty');
});

ui.startStopBtn.addEventListener('click', async () => {
  if (state.sessionDesired || state.captureActive) {
    await stopTranslation({ keepCapture: false, reason: 'Stopped by user.' });
  } else {
    await startTabCaptureAndTranslate();
  }
});

ui.pauseResumeBtn.addEventListener('click', togglePauseResume);
ui.targetLangSelect.addEventListener('change', handleLiveSettingChange);
ui.voiceSelect.addEventListener('change', handleLiveSettingChange);
ui.modularVoiceSelect.addEventListener('change', () => {
  const opt = ui.modularVoiceSelect.selectedOptions[0];
  if (opt) ui.modularVoiceLicense.textContent = opt.dataset.license || '';
});

ui.sourceBookSelect.addEventListener('change', () => {
  const opt = ui.sourceBookSelect.selectedOptions[0];
  if (ui.sourceBookSelect.value && opt) {
    updateSourceBookDisplay({
      identified: true,
      englishTitle: opt.dataset.enTitle || opt.textContent,
      arabicTitle: opt.dataset.arTitle || '',
      domain: opt.dataset.domain || '',
    });
  } else {
    updateSourceBookDisplay({ identified: false });
  }
});

// Studio Mixers
ui.origVolumeSlider.addEventListener('input', () => {
  const pct = Number(ui.origVolumeSlider.value);
  ui.origVolumeVal.textContent = `${pct}%`;
  syncSliderTrack(ui.origVolumeSlider, `${pct} percent`);
  const gain = pct / 100;
  if (gain > 0) state.lastNonZeroOrigVolume = gain;
  if (state.originalMonitorGain && state.captureCtx) {
    state.originalMonitorGain.gain.setTargetAtTime(gain, state.captureCtx.currentTime, 0.015);
  }
  ui.muteOrigBtn.textContent = pct === 0 ? 'Unmute Arabic' : 'Mute Arabic';
  ui.muteOrigBtn.setAttribute('aria-pressed', pct === 0 ? 'true' : 'false');
});

ui.muteOrigBtn.addEventListener('click', () => {
  const cur = Number(ui.origVolumeSlider.value);
  ui.origVolumeSlider.value = cur === 0 ? String(Math.round((state.lastNonZeroOrigVolume || 0.12) * 100)) : '0';
  ui.origVolumeSlider.dispatchEvent(new Event('input'));
});

ui.transVolumeSlider.addEventListener('input', () => {
  const pct = Number(ui.transVolumeSlider.value);
  ui.transVolumeVal.textContent = `${pct}%`;
  syncSliderTrack(ui.transVolumeSlider, `${pct} percent`);
  playback.setVolume(pct / 100);
  if (state.studioAudioEl) state.studioAudioEl.volume = pct / 100;
});

ui.speedSlider.addEventListener('input', () => {
  const rate = Number(ui.speedSlider.value) / 100;
  ui.speedVal.textContent = `${rate.toFixed(2)}×`;
  syncSliderTrack(ui.speedSlider, `${rate.toFixed(2)} times speed`);
  playback.setPlaybackRate(rate);
});

// Demo Library Events
for (const btn of ui.demoAbBtns) {
  btn.addEventListener('click', async () => {
    const nextTab = btn.dataset.demoTrack;
    state.demoActiveTab = nextTab;
    for (const b of ui.demoAbBtns) {
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    }
    populateDemoVariantSelector();
    await applySelectedDemoTrack({ preserveProgress: true, autoPlay: false });
  });
}

ui.demoVariantSelect.addEventListener('change', () => {
  applySelectedDemoTrack({ preserveProgress: true, autoPlay: false });
});

ui.demoPlayBtn.addEventListener('click', toggleDemoPlayback);

ui.demoSeekSlider.addEventListener('input', () => {
  state.demoSeeking = true;
  if (state.demoAudioEl && Number.isFinite(state.demoAudioEl.duration) && state.demoAudioEl.duration > 0) {
    const t = (Number(ui.demoSeekSlider.value) / 1000) * state.demoAudioEl.duration;
    ui.demoTimeCur.textContent = formatClock(t);
    syncSliderTrack(ui.demoSeekSlider, `${Math.round(Number(ui.demoSeekSlider.value) / 10)} percent`);
  }
});

ui.demoSeekSlider.addEventListener('change', () => {
  if (state.demoAudioEl && Number.isFinite(state.demoAudioEl.duration) && state.demoAudioEl.duration > 0) {
    state.demoAudioEl.currentTime = (Number(ui.demoSeekSlider.value) / 1000) * state.demoAudioEl.duration;
  }
  state.demoSeeking = false;
});

ui.demoVolSlider.addEventListener('input', () => {
  const pct = Number(ui.demoVolSlider.value);
  syncSliderTrack(ui.demoVolSlider, `${pct} percent`);
  if (state.demoAudioEl) state.demoAudioEl.volume = pct / 100;
});

ui.demoSpeedSelect.addEventListener('change', () => {
  if (state.demoAudioEl) state.demoAudioEl.playbackRate = Number(ui.demoSpeedSelect.value) || 1.0;
});

ui.runLiveDemoTestBtn.addEventListener('click', runLiveBundledDemoTest);
ui.runLocalPipelineTestBtn.addEventListener('click', runLocalPipelineTestMode);
ui.startLocalTestBtn.addEventListener('click', startLocalFileTest);

// Voice Studio Events
for (const btn of ui.voiceFilterBtns) {
  btn.addEventListener('click', () => {
    state.voiceFilter = btn.dataset.voiceFilter || 'all';
    for (const b of ui.voiceFilterBtns) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    renderVoiceStudioCards();
  });
}

ui.vsSpeedSlider.addEventListener('input', () => {
  const rate = Number(ui.vsSpeedSlider.value) / 100;
  ui.vsSpeedVal.textContent = `${rate.toFixed(2)}×`;
  syncSliderTrack(ui.vsSpeedSlider, `${rate.toFixed(2)} times speed`);
});

ui.dismissErrorBtn.addEventListener('click', clearError);
ui.clearTranscriptBtn.addEventListener('click', () => {
  ui.arabicTranscriptLog.innerHTML = '';
  ui.translatedTranscriptLog.innerHTML = '';
  ui.safetyFlagsLog.innerHTML = '<p class="empty-note">Guarding 14 critical Islamic terms. No flags raised.</p>';
  state.safetyFlagCount = 0;
  ui.safetyAlertCount.hidden = true;
});

window.addEventListener('beforeunload', () => {
  if (liveClient.sessionId && state.csrfToken) {
    fetch('/api/session/end', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': state.csrfToken },
      body: JSON.stringify({ sessionId: liveClient.sessionId }),
    }).catch(() => {});
  }
});

/* ==========================================================================
   Bootstrap
   ========================================================================== */
async function bootstrap() {
  applyTheme(getSavedTheme());
  syncSliderTrack(ui.transVolumeSlider, '100 percent');
  syncSliderTrack(ui.origVolumeSlider, '12 percent');
  syncSliderTrack(ui.speedSlider, '1.00 times speed');
  syncSliderTrack(ui.demoSeekSlider, '0 percent');
  syncSliderTrack(ui.demoVolSlider, '95 percent');
  syncSliderTrack(ui.vsSpeedSlider, '1.00 times speed');
  setStageView('empty');
  startWaveformLoop();

  try {
    const [boot, kbStats, demoCat] = await Promise.all([
      apiJson('/api/bootstrap'),
      apiJson('/api/kb/stats').catch(() => null),
      apiJson('/api/demo/catalog').catch(() => null),
    ]);

    state.csrfToken = boot.csrfToken;
    state.apiKeyConfigured = Boolean(boot.apiKeyConfigured);
    state.liveVoices = boot.voices || [];
    state.localTtsVoices = boot.localTts?.voices || [];
    state.demoCatalog = demoCat;

    ui.apiBanner.hidden = state.apiKeyConfigured;
    updateQuotaUi(boot.quota);
    renderRecentSessions(boot.recentSessions || []);

    // Populate Gemini Direct Voice Select strictly with Gemini live voices
    ui.voiceSelect.innerHTML = '';
    for (const v of state.liveVoices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.label;
      ui.voiceSelect.appendChild(opt);
    }

    syncTranslationModeUi();
    renderVoiceStudioCards();

    if (boot.kbStats?.totalDocuments) {
      ui.kbBadge.textContent = `${boot.kbStats.totalDocuments} Verified Islamic KB Sources (${boot.kbStats.books} Books)`;
    }

    if (kbStats?.books) {
      for (const b of kbStats.books) {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = `${b.english_title} (${b.domain})`;
        opt.dataset.enTitle = b.english_title;
        opt.dataset.arTitle = b.arabic_title || '';
        opt.dataset.domain = b.domain || '';
        ui.sourceBookSelect.appendChild(opt);
      }
    }

    if (demoCat) {
      ui.demoTitle.textContent = demoCat.title;
      ui.demoProvenance.textContent = demoCat.provenance;
      ui.demoTextAr.textContent = demoCat.arabicText;
      ui.demoTextEn.textContent = demoCat.englishText;
      ui.demoTextBn.textContent = demoCat.bengaliText;
      ui.runLiveDemoTestBtn.disabled = !demoCat.liveTestSupported;
      populateDemoVariantSelector();
      await applySelectedDemoTrack({ preserveProgress: false, autoPlay: false });
    }
  } catch (err) {
    showError(`Could not reach DarsVoice local server: ${err.message}`);
  }

  state.telemetryTimer = setInterval(tickTelemetry, 1000);
  playerChannel.postMessage({ type: 'PING' });
}

bootstrap();
