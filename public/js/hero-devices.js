/**
 * DarsVoice v2.6.2 — Cinematic 3D Hardware Showcase & Deterministic 7-Scholar Excerpt Montage.
 *
 * Architecture:
 *   - Fixed 5-slot recycled YT.Player pool (zero 7-iframe decoder bloat, zero teardown loops):
 *       IDLE -> CREATING -> BOOTING -> SEEKING (in-buffer hops, never start>0)
 *            -> ARMED_PAUSED -> PREROLLING (silent HUD-fade lead-in, pointer-events:none)
 *            -> READY -> ACTIVE (exact ~1.9s window, buffering excluded)
 *            -> COOLING (solid outgoing under 420ms overlapping incoming dissolve)
 *            -> RECYCLING (loadVideoById with startSeconds:0 + stale-ct guard) -> SEEKING ...
 *   - Fast non-blocking startup:
 *       * Pre-warms YouTube API and first two slots as soon as section enters nearView (480px margin).
 *       * Scholar 1 reveals IMMEDIATELY upon becoming READY (never waits for Scholars 3–7).
 *   - Synchronized Choreography:
 *       * Device transitions (Laptop -> Tablet -> Smartphone -> Laptop) lock to scholar clip
 *         boundaries (every 2 scholars, pre-cued 380ms before swap) with coordinated camera dolly.
 *       * Same-device scholar changes perform true 420ms overlapping crossfades (zero dark dip).
 *   - Background hygiene:
 *       * Pauses rendering and video via contentvisibilityautostatechange +
 *         IntersectionObserver + visibilitychange + prefers-reduced-motion + saveData/2g.
 */

import {
  CROSSFADE_MS,
  DEVICE_KEYS,
  DEVICE_PRECUE_MS,
  FOCUS_HOLD_MS,
  MONTAGE_HOLD_MS,
  SCHOLARS_PER_DEVICE,
  TRANSITION_MS,
  computePrerollEtaMs,
  computeStepSeekHop,
  isTimeInClipStartWindow,
  nextScholarIndex,
  selectNextRecycleScholar,
  validateScholarClipEntry,
} from './hero-3d-math.js';

const POOL_SIZE = 5;
const SCHEDULER_TICK_MS = 80;
const SEEK_MIN_INTERVAL_MS = 220;
const HUD_CLEAR_MS = 4000;
const CROSSFADE_HOLD_MS = CROSSFADE_MS + 30;
const PREROLL_LEAD_MS = 4750;
const SOFT_GRACE_MS = 1100;
const STALL_RETRY_MS = 14000;
const MAX_SLOT_RETRIES = 2;
const YOUTUBE_WALL_MARGIN_SEC = 58.3;
const READY_TIME_ADVANCE_SEC = 0.08;
const MAX_HISTORY_ENTRIES = 48;

function $(id) {
  return document.getElementById(id);
}

function getSafeLowData() {
  try {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    return Boolean(conn?.saveData || (conn?.effectiveType && /2g/.test(conn.effectiveType)));
  } catch {
    return false;
  }
}

function safeCall(player, fnName, ...args) {
  try {
    if (player && typeof player[fnName] === 'function') return player[fnName](...args);
  } catch {}
  return undefined;
}

function suppressCaptions(player) {
  safeCall(player, 'unloadModule', 'captions');
  safeCall(player, 'unloadModule', 'cc');
}

function getPlayerVideoId(player) {
  const data = safeCall(player, 'getVideoData');
  if (data && typeof data.video_id === 'string' && data.video_id.length > 0) {
    return data.video_id;
  }
  const url = safeCall(player, 'getVideoUrl');
  if (typeof url === 'string') {
    const match = url.match(/[?&]v=([A-Za-z0-9_-]{11})/);
    if (match) return match[1];
  }
  return '';
}

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timer = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('YouTube IFrame API timed out'));
    }, 12000);
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      if (typeof prevReady === 'function') {
        try { prevReady(); } catch {}
      }
      resolve(window.YT);
    };
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        clearTimeout(timer);
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API'));
      };
      document.head.appendChild(s);
    }
  });
  return ytApiPromise;
}

export async function initHeroVoicesShowcase() {
  const section = $('voices');
  const stage = $('hero-3d-stage');
  const canvas = $('hero-3d-canvas');
  const videoHost = $('hero-3d-video-host');
  const viewport = $('dv3d-video-viewport');
  const fallbackEl = $('hero-3d-fallback');
  if (!section || !stage || !videoHost || !viewport) return;

  let ytStage = $('dv3d-yt-stage');
  if (!ytStage) {
    ytStage = document.createElement('div');
    ytStage.id = 'dv3d-yt-stage';
    ytStage.className = 'dv3d-yt-stage';
    viewport.appendChild(ytStage);
  }

  const pauseBtn = $('hero-showcase-pause-btn');
  const focusBtns = Array.from(section.querySelectorAll('[data-device-focus]'));
  const voiceListEl = $('hero-male-voice-chips');
  const srScholarEl = $('hero-3d-sr-scholar');

  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lowData = getSafeLowData();
  const urlNoEmbed = new URLSearchParams(window.location.search).has('noembed');

  const state = {
    engine: 'uninitialized', // 'webgl-three' | 'fallback'
    scholars: [],
    pool: [],
    sceneCtrl: null,
    sceneLoading: false,
    nearView: false,
    inView: false,
    cvSkipped: false,
    docHidden: document.hidden,
    paused: reducedMotionMq.matches,
    manualPlayAllowed: false,
    embedEnabled: !reducedMotionMq.matches && !lowData && !urlNoEmbed,

    // Timeline A — Synchronized 3D Device Choreography
    prevFocusIdx: 0,
    nextFocusIdx: 0,
    transitionStartMs: 0,
    focusHoldStartMs: performance.now(),
    transitionCount: 0,
    precuedForSeq: -1,
    crossfadeStartMs: 0,

    // Timeline B — Fixed Recycled Pool State Machine
    YT: null,
    ytBooting: false,
    ytReady: false,
    schedulerTimer: null,
    schedulerEpoch: 0,
    expectedIdx: 0,
    activePoolSlotIdx: -1,
    lastAssignedScholarIdx: -1,
    activeRevealedAtMs: 0,
    activeStartTimeSec: 0,
    activeHistoryEntry: null,
    lastVideoEndedAtMs: 0,
    firstVideoLiveMs: null,
    maxTransitionGapMs: 0,
    totalPlayersCreated: 0,
    clipSeq: 0,
    clipHistory: [],
    playedScholarIds: new Set(),
    failedScholarIndices: new Set(),
    failedScholars: new Set(),
    lastError: null,

    // Loop & telemetry
    rafId: 0,
    startTimeMs: performance.now(),
    frameSamples: [],
    fpsEstimate: 0,
  };

  function getActiveSlot() {
    return state.activePoolSlotIdx >= 0 ? state.pool[state.activePoolSlotIdx] || null : null;
  }

  function findSlotForScholar(scholarIdx) {
    return state.pool.find((sl) => sl.scholarIdx === scholarIdx && sl.status !== 'FAILED') || null;
  }

  function isRenderAllowed() {
    return (state.inView || state.nearView) && !state.cvSkipped && !state.docHidden;
  }

  function isMotionAllowed() {
    return (
      !state.paused &&
      state.inView &&
      !state.cvSkipped &&
      !state.docHidden &&
      (!reducedMotionMq.matches || state.manualPlayAllowed)
    );
  }

  function isPrewarmAllowed() {
    return (
      state.embedEnabled &&
      isRenderAllowed() &&
      !state.paused &&
      (!reducedMotionMq.matches || state.manualPlayAllowed) &&
      state.scholars.length > 0
    );
  }

  function isVideoAllowed() {
    return state.embedEnabled && isMotionAllowed() && state.scholars.length > 0;
  }

  function turnsAheadFrom(fromIdx, targetIdx) {
    const n = state.scholars.length;
    if (n <= 0 || fromIdx < 0 || targetIdx < 0) return n;
    return ((targetIdx - fromIdx) % n + n) % n;
  }

  // Read-only telemetry for QA verification and diagnostics
  Object.defineProperty(window, '__darsvoiceHeroDebug', {
    configurable: true,
    get: () => {
      const activeSlot = getActiveSlot();
      const activeCurrentTime = activeSlot?.player
        ? Number((Number(safeCall(activeSlot.player, 'getCurrentTime')) || 0).toFixed(2))
        : 0;
      const visibleVideoSlots = state.pool.filter((sl) => sl.wrap && sl.wrap.dataset.active === 'true').length;
      const displayScholar = activeSlot ? activeSlot.scholar : state.scholars[state.expectedIdx] || null;
      return {
        engine: state.engine,
        poolSize: state.pool.length,
        totalPlayersCreated: state.totalPlayersCreated,
        crossfadeMs: CROSSFADE_MS,
        firstVideoLiveMs: state.firstVideoLiveMs,
        maxTransitionGapMs: state.maxTransitionGapMs,
        focusIdx: state.nextFocusIdx,
        focusDevice: DEVICE_KEYS[state.nextFocusIdx],
        prevFocusIdx: state.prevFocusIdx,
        transitionCount: state.transitionCount,
        scholarIdx: activeSlot ? activeSlot.scholarIdx : state.expectedIdx,
        expectedIdx: state.expectedIdx,
        scholarId: displayScholar?.id || '',
        scholarName: displayScholar?.displayName || displayScholar?.name || '',
        scholarCount: state.scholars.length,
        playedScholarIds: Array.from(state.playedScholarIds),
        failedScholars: Array.from(state.failedScholars),
        visibleVideoSlots,
        totalIframes: stage.querySelectorAll('iframe').length,
        activeCurrentTime,
        videoLive: Boolean(activeSlot && activeSlot.status === 'ACTIVE' && activeSlot.visible),
        paused: state.paused,
        inView: state.inView,
        cvSkipped: state.cvSkipped,
        reducedMotion: reducedMotionMq.matches,
        lowData,
        embedEnabled: state.embedEnabled,
        fpsEstimate: state.fpsEstimate,
        projectedScreenRect: state.sceneCtrl?.getProjectedRect?.() || null,
        lastError: state.lastError,
        clipHistory: state.clipHistory.map((h) => ({ ...h })),
        slotStates: state.pool.map((sl) => {
          const ct = sl.player ? Number(safeCall(sl.player, 'getCurrentTime')) : 0;
          const lf = sl.player ? Number(safeCall(sl.player, 'getVideoLoadedFraction')) || 0 : 0;
          const dur = sl.player ? Number(safeCall(sl.player, 'getDuration')) || 0 : 0;
          return {
            slot: sl.slotIdx,
            scholarIdx: sl.scholarIdx,
            id: sl.scholar?.id || '',
            status: sl.status,
            pState: sl.player ? safeCall(sl.player, 'getPlayerState') : null,
            t: sl.player ? (Number.isFinite(ct) ? ct.toFixed(2) : '0.00') : null,
            bufSec: sl.player ? Number((lf * dur).toFixed(1)) : 0,
            errorCode: sl.errorCode,
            visible: sl.visible,
          };
        }),
      };
    },
  });

  function syncFocusDots(idx) {
    for (const btn of focusBtns) {
      btn.setAttribute('aria-pressed', Number(btn.dataset.deviceFocus) === idx ? 'true' : 'false');
    }
    stage.dataset.focus = String(idx);
  }

  function syncPauseBtn() {
    if (!pauseBtn) return;
    pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
    stage.dataset.paused = state.paused ? 'true' : 'false';
  }

  function setWrapVisual(sl, { active, opacity, zIndex, instant = false }) {
    sl.visible = active;
    if (!sl.wrap) return;
    sl.wrap.dataset.active = active ? 'true' : 'false';
    if (instant) {
      sl.wrap.dataset.instant = 'true';
    } else {
      delete sl.wrap.dataset.instant;
    }
    sl.wrap.style.zIndex = String(zIndex);
    sl.wrap.style.opacity = String(opacity);
    sl.wrap.style.visibility = active || opacity > 0 ? 'visible' : 'hidden';
  }

  function assignScholarToSlot(sl, scholarIdx) {
    const s = state.scholars[scholarIdx];
    sl.scholarIdx = scholarIdx;
    sl.scholar = s;
    sl.clipStartSec = s.clipStartMs / 1000;
    sl.clipEndSec = s.clipEndMs / 1000;
    sl.prerollSec = s.prerollStartMs / 1000;
    sl.clipDurMs = s.clipEndMs - s.clipStartMs;
    sl.lastSeekMs = 0;
    sl.lastSeekTarget = 0;
    sl.prerollStartedAtMs = 0;
    sl.hudClearAtMs = 0;
    sl.lastProgressTime = null;
    sl.movingFramesConfirmed = false;
    if (sl.wrap) {
      sl.wrap.dataset.scholar = s.id;
    }
    if (sl.player) {
      const iframe = safeCall(sl.player, 'getIframe');
      if (iframe) iframe.title = `Official lecture excerpt: ${s.displayName}`;
    }
  }

  function initPoolModels() {
    const count = Math.min(POOL_SIZE, state.scholars.length);
    state.pool = [];
    for (let slotIdx = 0; slotIdx < count; slotIdx += 1) {
      const sl = {
        slotIdx,
        scholarIdx: slotIdx,
        scholar: null,
        clipStartSec: 0,
        clipEndSec: 0,
        prerollSec: 0,
        clipDurMs: MONTAGE_HOLD_MS,
        status: 'IDLE',
        wrap: null,
        player: null,
        createdAtMs: 0,
        stateEnteredAtMs: 0,
        recycleStartedAtMs: 0,
        lastSeekMs: 0,
        lastSeekTarget: 0,
        prerollStartedAtMs: 0,
        hudClearAtMs: 0,
        lastProgressTime: null,
        movingFramesConfirmed: false,
        coolingUntilMs: 0,
        retryCount: 0,
        errorCode: null,
        visible: false,
        token: 0,
      };
      assignScholarToSlot(sl, slotIdx);
      state.pool.push(sl);
    }
    state.lastAssignedScholarIdx = count - 1;
  }

  function destroySlotPlayer(sl) {
    sl.token += 1;
    if (sl.player) {
      safeCall(sl.player, 'destroy');
      sl.player = null;
    }
    if (sl.wrap) {
      sl.wrap.remove();
      sl.wrap = null;
    }
    sl.visible = false;
    sl.lastProgressTime = null;
    sl.movingFramesConfirmed = false;
  }

  function destroyAllPlayers() {
    stopScheduler();
    for (const sl of state.pool) {
      destroySlotPlayer(sl);
      sl.status = 'IDLE';
      sl.retryCount = 0;
      sl.errorCode = null;
    }
    ytStage.textContent = '';
    state.activePoolSlotIdx = -1;
    state.activeHistoryEntry = null;
    state.expectedIdx = 0;
    state.lastVideoEndedAtMs = 0;
    state.precuedForSeq = -1;
    state.crossfadeStartMs = 0;
    state.failedScholarIndices.clear();
    state.failedScholars.clear();
    if (state.scholars.length > 0) {
      state.pool.forEach((sl, idx) => assignScholarToSlot(sl, idx));
      state.lastAssignedScholarIdx = state.pool.length - 1;
    }
    videoHost.dataset.videoLive = 'false';
    stage.dataset.videoLive = 'false';
  }

  function enterPreroll(sl, now) {
    sl.status = 'PREROLLING';
    sl.stateEnteredAtMs = now;
    sl.prerollStartedAtMs = now;
    sl.hudClearAtMs = now + HUD_CLEAR_MS;
    sl.lastProgressTime = null;
    sl.movingFramesConfirmed = false;
    setWrapVisual(sl, { active: false, opacity: 0.01, zIndex: 1, instant: true });
    safeCall(sl.player, 'mute');
    suppressCaptions(sl.player);
    safeCall(sl.player, 'playVideo');
  }

  function enterArmedPaused(sl, now) {
    sl.status = 'ARMED_PAUSED';
    sl.stateEnteredAtMs = now;
    sl.lastProgressTime = null;
    sl.movingFramesConfirmed = false;
    sl.retryCount = 0;
    sl.errorCode = null;
    setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1, instant: true });
    safeCall(sl.player, 'pauseVideo');
  }

  function finalizeActiveHistory(sl, now, ct) {
    if (!state.activeHistoryEntry) return;
    state.activeHistoryEntry.endedAtMs = Math.round(now);
    state.activeHistoryEntry.displayDurationMs = Math.round(now - state.activeRevealedAtMs);
    state.activeHistoryEntry.endTimeSec = Number((Number.isFinite(ct) ? ct : sl.clipEndSec).toFixed(2));
    state.activeHistoryEntry = null;
  }

  function demoteActiveToCooling(sl, now, ct, clearLive) {
    finalizeActiveHistory(sl, now, ct);
    sl.status = 'COOLING';
    sl.stateEnteredAtMs = now;
    sl.coolingUntilMs = now + CROSSFADE_HOLD_MS;
    // Keep outgoing slot solid underneath incoming crossfade (zero dark dip!)
    setWrapVisual(sl, { active: false, opacity: 1, zIndex: 2, instant: true });
    if (clearLive) {
      state.activePoolSlotIdx = -1;
      state.lastVideoEndedAtMs = now;
      videoHost.dataset.videoLive = 'false';
      stage.dataset.videoLive = 'false';
    }
  }

  function startSlotRecycle(sl, now) {
    const n = state.scholars.length;
    const nextIdx = selectNextRecycleScholar(state.lastAssignedScholarIdx, n, state.failedScholarIndices);
    if (nextIdx < 0) {
      sl.status = 'FAILED';
      sl.stateEnteredAtMs = now;
      return;
    }
    state.lastAssignedScholarIdx = nextIdx;
    assignScholarToSlot(sl, nextIdx);
    sl.status = 'RECYCLING';
    sl.stateEnteredAtMs = now;
    sl.recycleStartedAtMs = now;
    sl.errorCode = null;
    setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1, instant: true });
    if (sl.player) {
      safeCall(sl.player, 'mute');
      suppressCaptions(sl.player);
      safeCall(sl.player, 'loadVideoById', { videoId: sl.scholar.videoId, startSeconds: 0 });
      safeCall(sl.player, 'mute');
      safeCall(sl.player, 'playVideo');
    } else {
      startSlotCreation(sl, now);
    }
  }

  function activateSlot(sl, now, ct, { immediate = false } = {}) {
    const prevSlot = getActiveSlot();
    if (prevSlot && prevSlot !== sl) {
      const prevCt = Number(safeCall(prevSlot.player, 'getCurrentTime'));
      demoteActiveToCooling(prevSlot, now, prevCt, false);
    }

    if (state.firstVideoLiveMs === null) {
      state.firstVideoLiveMs = Math.round(now - state.startTimeMs);
    } else if (!prevSlot && state.lastVideoEndedAtMs > 0) {
      const gap = Math.round(now - state.lastVideoEndedAtMs);
      if (gap > state.maxTransitionGapMs) state.maxTransitionGapMs = gap;
      state.lastVideoEndedAtMs = 0;
    }

    sl.status = 'ACTIVE';
    sl.stateEnteredAtMs = now;
    sl.retryCount = 0;
    sl.errorCode = null;
    state.activePoolSlotIdx = sl.slotIdx;
    state.expectedIdx = nextScholarIndex(sl.scholarIdx, state.scholars.length);
    state.activeRevealedAtMs = now;
    state.activeStartTimeSec = Number.isFinite(ct) ? ct : sl.clipStartSec;

    safeCall(sl.player, 'mute');
    suppressCaptions(sl.player);

    const doCrossfade = Boolean(prevSlot && prevSlot !== sl && !immediate);
    if (doCrossfade) {
      const myEpoch = state.schedulerEpoch;
      const myToken = sl.token;
      state.crossfadeStartMs = now;
      setWrapVisual(sl, { active: true, opacity: 0, zIndex: 3, instant: true });
      requestAnimationFrame(() => {
        if (myEpoch !== state.schedulerEpoch || myToken !== sl.token || sl.status !== 'ACTIVE' || !sl.wrap) return;
        sl.wrap.style.visibility = 'visible';
        void window.getComputedStyle(sl.wrap).opacity;
        delete sl.wrap.dataset.instant;
        sl.wrap.style.opacity = '1';
      });
    } else {
      state.crossfadeStartMs = 0;
      setWrapVisual(sl, { active: true, opacity: 1, zIndex: 3, instant: true });
    }

    videoHost.dataset.videoLive = 'true';
    stage.dataset.videoLive = 'true';
    state.playedScholarIds.add(sl.scholar.id);
    if (srScholarEl) {
      srScholarEl.textContent = `Showing official lecture excerpt: ${sl.scholar.displayName} (${sl.scholar.sourceChannel})`;
    }

    state.clipSeq += 1;
    const entry = {
      seq: state.clipSeq,
      scholarIdx: sl.scholarIdx,
      id: sl.scholar.id,
      videoId: sl.scholar.videoId,
      targetStartSec: Number(sl.clipStartSec.toFixed(2)),
      targetEndSec: Number(sl.clipEndSec.toFixed(2)),
      startTimeSec: Number((Number.isFinite(ct) ? ct : sl.clipStartSec).toFixed(2)),
      endTimeSec: null,
      revealedAtMs: Math.round(now),
      endedAtMs: null,
      displayDurationMs: 0,
      crossfaded: doCrossfade,
      device: DEVICE_KEYS[state.nextFocusIdx],
    };
    state.clipHistory.push(entry);
    if (state.clipHistory.length > MAX_HISTORY_ENTRIES) {
      state.clipHistory.shift();
    }
    state.activeHistoryEntry = entry;
  }

  function scheduleSlotRetry(sl, now, code) {
    sl.errorCode = code;
    if (sl.slotIdx === state.activePoolSlotIdx) {
      const ct = Number(safeCall(sl.player, 'getCurrentTime'));
      finalizeActiveHistory(sl, now, ct);
      state.activePoolSlotIdx = -1;
      state.lastVideoEndedAtMs = now;
      videoHost.dataset.videoLive = 'false';
      stage.dataset.videoLive = 'false';
    }

    if (sl.retryCount === 0 && sl.player) {
      // First retry recycles the existing player in place via loadVideoById (zero iframe churn)
      sl.retryCount += 1;
      sl.status = 'RECYCLING';
      sl.stateEnteredAtMs = now;
      sl.recycleStartedAtMs = now;
      sl.lastSeekMs = 0;
      sl.lastSeekTarget = 0;
      setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1, instant: true });
      safeCall(sl.player, 'mute');
      safeCall(sl.player, 'loadVideoById', { videoId: sl.scholar.videoId, startSeconds: 0 });
      safeCall(sl.player, 'playVideo');
      return;
    }

    destroySlotPlayer(sl);
    if (sl.retryCount < MAX_SLOT_RETRIES) {
      sl.retryCount += 1;
      sl.status = 'RETRY_PENDING';
      sl.stateEnteredAtMs = now;
      return;
    }

    // Mark scholar failed and recycle this pool slot to the next healthy scholar
    state.failedScholarIndices.add(sl.scholarIdx);
    state.failedScholars.add(sl.scholar.id);
    if (state.expectedIdx === sl.scholarIdx) {
      state.expectedIdx = nextScholarIndex(state.expectedIdx, state.scholars.length);
    }
    const nextIdx = selectNextRecycleScholar(state.lastAssignedScholarIdx, state.scholars.length, state.failedScholarIndices);
    if (nextIdx >= 0) {
      state.lastAssignedScholarIdx = nextIdx;
      assignScholarToSlot(sl, nextIdx);
      sl.retryCount = 0;
      sl.status = 'RETRY_PENDING';
      sl.stateEnteredAtMs = now;
    } else {
      sl.status = 'FAILED';
      sl.stateEnteredAtMs = now;
    }
  }

  function startSlotCreation(sl, now) {
    if (!state.YT?.Player || !sl.scholar) return;
    destroySlotPlayer(sl);
    const myEpoch = state.schedulerEpoch;
    const myToken = sl.token;

    const wrap = document.createElement('div');
    wrap.className = 'dv3d-yt-slot-wrap';
    wrap.dataset.slot = String(sl.slotIdx);
    wrap.dataset.scholar = sl.scholar.id;
    wrap.dataset.active = 'false';
    wrap.dataset.instant = 'true';
    wrap.style.opacity = '0.01';
    wrap.style.zIndex = '1';

    const mount = document.createElement('div');
    const mountId = `dv3d-yt-pool-${sl.slotIdx}`;
    mount.id = mountId;
    mount.className = 'dv3d-yt-iframe';
    wrap.appendChild(mount);
    ytStage.appendChild(wrap);

    sl.wrap = wrap;
    sl.status = 'CREATING';
    sl.createdAtMs = now;
    sl.stateEnteredAtMs = now;
    sl.lastSeekMs = 0;
    sl.lastSeekTarget = 0;
    sl.errorCode = null;
    sl.visible = false;
    state.totalPlayersCreated += 1;

    const originParam = /^https:$/i.test(window.location.protocol) ? { origin: window.location.origin } : {};
    const isFresh = () => myEpoch === state.schedulerEpoch && myToken === sl.token && isPrewarmAllowed();

    try {
      sl.player = new state.YT.Player(mountId, {
        host: 'https://www.youtube-nocookie.com',
        videoId: sl.scholar.videoId,
        width: '480',
        height: '270',
        playerVars: {
          autoplay: 1,
          mute: 1,
          controls: 0,
          rel: 0,
          playsinline: 1,
          modestbranding: 1,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          cc_load_policy: 0,
          ...originParam,
        },
        events: {
          onReady: (ev) => {
            if (!isFresh()) return;
            const p = ev.target;
            const iframe = safeCall(p, 'getIframe');
            if (iframe) {
              iframe.className = 'dv3d-yt-iframe';
              iframe.style.pointerEvents = 'none';
              iframe.tabIndex = -1;
              iframe.setAttribute('aria-hidden', 'true');
              iframe.title = `Official lecture excerpt: ${sl.scholar.displayName}`;
            }
            safeCall(p, 'mute');
            suppressCaptions(p);
            safeCall(p, 'playVideo');
            sl.status = 'BOOTING';
            sl.stateEnteredAtMs = performance.now();
          },
          onStateChange: (ev) => {
            if (!isFresh()) return;
            if (ev.data === 1) {
              safeCall(ev.target, 'mute');
              suppressCaptions(ev.target);
            }
          },
          onError: (ev) => {
            if (!isFresh()) return;
            scheduleSlotRetry(sl, performance.now(), ev?.data ?? -1);
          },
        },
      });
    } catch (err) {
      state.lastError = String(err?.message || err);
      scheduleSlotRetry(sl, now, -2);
    }
  }

  function advanceSchedulerStaggeredBoots(now) {
    const firstThreeArmed = state.pool
      .slice(0, 3)
      .every(
        (sl) =>
          sl.status !== 'IDLE' &&
          sl.status !== 'CREATING' &&
          sl.status !== 'BOOTING' &&
          sl.status !== 'SEEKING' &&
          sl.status !== 'RETRY_PENDING'
      );
    // Boot slots 0, 1, 2 together so al-Badr (51.2s deep seek) arms cleanly ahead of Scholar 1 finish; then 1 at a time
    const maxBoots = firstThreeArmed ? 1 : 3;
    let bootingCount = 0;
    for (const sl of state.pool) {
      if (sl.status === 'CREATING' || sl.status === 'BOOTING' || sl.status === 'SEEKING' || sl.status === 'RECYCLING') {
        bootingCount += 1;
      }
    }
    if (bootingCount >= maxBoots) return;

    // On nearView (not yet scrolled into view), warm only the first 2 pool slots (Scholars 0 & 1)
    const maxIndexToBoot = isVideoAllowed() ? state.pool.length : Math.min(2, state.pool.length);
    for (let i = 0; i < maxIndexToBoot && bootingCount < maxBoots; i += 1) {
      const sl = state.pool[i];
      if (sl.status === 'IDLE' || sl.status === 'RETRY_PENDING') {
        startSlotCreation(sl, now);
        bootingCount += 1;
      }
    }
  }

  function shouldSlotPrerollNow(sl, now, active) {
    if (!isVideoAllowed()) return false;
    if (active) {
      const turns = turnsAheadFrom(active.scholarIdx, sl.scholarIdx);
      if (turns < 1 || turns > 3) return false;
      const elapsedActiveMs = now - state.activeRevealedAtMs;
      const remainingActiveMs = Math.max(0, active.clipDurMs - elapsedActiveMs);
      const etaMs = computePrerollEtaMs(remainingActiveMs, turns, MONTAGE_HOLD_MS);
      return etaMs <= PREROLL_LEAD_MS;
    }

    // Before first clip reveal (or after rare stall): kick expectedIdx immediately, then cascade +1/+2
    const turns = turnsAheadFrom(state.expectedIdx, sl.scholarIdx);
    if (turns === 0) return true;
    const expSlot = findSlotForScholar(state.expectedIdx);
    if (!expSlot) return false;
    if (expSlot.status === 'READY') return turns <= 2;
    if (expSlot.status === 'PREROLLING') {
      const expElapsed = now - expSlot.prerollStartedAtMs;
      if (turns === 1 && expElapsed >= 1900) return true;
      if (turns === 2 && expElapsed >= 3700) return true;
    }
    return false;
  }

  function tickScheduler() {
    if (!state.ytReady || !isPrewarmAllowed() || state.pool.length === 0) return;
    const now = performance.now();
    const n = state.scholars.length;
    const active = getActiveSlot();

    // 1. Staggered cold boots for pool slots
    advanceSchedulerStaggeredBoots(now);

    // 2. Drive each pool slot explicitly
    for (const sl of state.pool) {
      if (sl.status === 'IDLE' || sl.status === 'RETRY_PENDING' || sl.status === 'FAILED') continue;

      if (sl.status === 'COOLING') {
        if (now >= sl.coolingUntilMs) {
          startSlotRecycle(sl, now);
        }
        continue;
      }

      if (!sl.player) continue;
      const pState = safeCall(sl.player, 'getPlayerState');
      const ct = Number(safeCall(sl.player, 'getCurrentTime'));
      const loadedFrac = Number(safeCall(sl.player, 'getVideoLoadedFraction')) || 0;
      const dur = Number(safeCall(sl.player, 'getDuration')) || 0;
      const bufSec = loadedFrac * dur;

      if (sl.status === 'CREATING') {
        if (now - sl.stateEnteredAtMs > STALL_RETRY_MS) {
          scheduleSlotRetry(sl, now, -10);
        }
        continue;
      }

      if (sl.status === 'BOOTING') {
        if (pState === 1 && Number.isFinite(ct) && ct >= 0.05) {
          sl.status = 'SEEKING';
          sl.stateEnteredAtMs = now;
          sl.lastSeekMs = 0;
          sl.lastSeekTarget = 0;
        } else if (now - sl.stateEnteredAtMs > STALL_RETRY_MS) {
          scheduleSlotRetry(sl, now, -11);
        }
        continue;
      }

      if (sl.status === 'RECYCLING') {
        const curVid = getPlayerVideoId(sl.player);
        const vidMatches = curVid === sl.scholar.videoId;
        const elapsedRecycle = now - sl.recycleStartedAtMs;
        // Stale-timestamp guard: never trust old clip's ct while loadVideoById swaps DASH stream
        if (
          pState === 1 &&
          Number.isFinite(ct) &&
          ct >= 0.05 &&
          ct < 3.0 &&
          (vidMatches || elapsedRecycle >= 500)
        ) {
          sl.status = 'SEEKING';
          sl.stateEnteredAtMs = now;
          sl.lastSeekMs = 0;
          sl.lastSeekTarget = 0;
        } else if (elapsedRecycle > STALL_RETRY_MS) {
          scheduleSlotRetry(sl, now, -13);
        }
        continue;
      }

      if (sl.status === 'SEEKING') {
        if (now - sl.stateEnteredAtMs > STALL_RETRY_MS + 4000) {
          scheduleSlotRetry(sl, now, -12);
          continue;
        }
        if (pState === 1 && Number.isFinite(ct) && ct >= sl.prerollSec - 0.45) {
          if (shouldSlotPrerollNow(sl, now, active)) {
            enterPreroll(sl, now);
          } else {
            enterArmedPaused(sl, now);
          }
          continue;
        }
        const canIssueHop =
          pState === 1 &&
          now - sl.lastSeekMs >= SEEK_MIN_INTERVAL_MS &&
          (sl.lastSeekTarget === 0 || ct >= sl.lastSeekTarget - 0.5);
        if (canIssueHop) {
          const hop = computeStepSeekHop(ct, sl.prerollSec, bufSec);
          safeCall(sl.player, 'mute');
          suppressCaptions(sl.player);
          safeCall(sl.player, 'seekTo', hop, true);
          safeCall(sl.player, 'playVideo');
          sl.lastSeekMs = now;
          sl.lastSeekTarget = hop;
        }
        continue;
      }

      if (sl.status === 'ARMED_PAUSED') {
        if (shouldSlotPrerollNow(sl, now, active)) {
          enterPreroll(sl, now);
        }
        continue;
      }

      if (sl.status === 'PREROLLING') {
        if (!isVideoAllowed()) {
          safeCall(sl.player, 'seekTo', sl.prerollSec, true);
          enterArmedPaused(sl, now);
          continue;
        }
        if (pState === 2) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'playVideo');
        }
        if (!Number.isFinite(ct)) continue;

        const maxPrerollCt = Math.min(sl.clipStartSec + 2.35, 56.6);
        if (ct > maxPrerollCt) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'seekTo', sl.prerollSec, true);
          if (!shouldSlotPrerollNow(sl, now, active)) {
            enterArmedPaused(sl, now);
            continue;
          }
          safeCall(sl.player, 'playVideo');
          sl.prerollStartedAtMs = now;
          sl.hudClearAtMs = now + HUD_CLEAR_MS;
          sl.lastProgressTime = null;
          sl.movingFramesConfirmed = false;
          continue;
        }

        if (ct < sl.prerollSec - 1.2 && now - sl.lastSeekMs >= 800) {
          const hop = computeStepSeekHop(ct, sl.prerollSec, bufSec);
          safeCall(sl.player, 'seekTo', hop, true);
          safeCall(sl.player, 'playVideo');
          sl.lastSeekMs = now;
          sl.hudClearAtMs = now + HUD_CLEAR_MS;
          continue;
        }

        if (pState === 1) {
          if (sl.lastProgressTime === null || ct < sl.lastProgressTime) {
            sl.lastProgressTime = ct;
          } else if (ct - sl.lastProgressTime >= READY_TIME_ADVANCE_SEC) {
            sl.movingFramesConfirmed = true;
          }

          if (
            sl.movingFramesConfirmed &&
            now >= sl.hudClearAtMs &&
            isTimeInClipStartWindow(ct, sl.clipStartSec, 0.35, 2.2)
          ) {
            sl.status = 'READY';
            sl.stateEnteredAtMs = now;
          }
        }
        continue;
      }

      if (sl.status === 'READY') {
        if (pState === 2) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'playVideo');
        }
        const expectedNextIdx = active ? nextScholarIndex(active.scholarIdx, n) : state.expectedIdx;
        const maxReadyCt = Math.min(sl.clipStartSec + 2.45, 56.6);
        const isImmediateNext = sl.scholarIdx === expectedNextIdx;
        const mustRewind =
          Number.isFinite(ct) &&
          sl.slotIdx !== state.activePoolSlotIdx &&
          ((isImmediateNext && ct >= 57.2) || (!isImmediateNext && ct > maxReadyCt));
        if (mustRewind) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'seekTo', sl.prerollSec, true);
          safeCall(sl.player, 'playVideo');
          enterPreroll(sl, now);
        }
      }
    }

    // Only reveal clips when actually scrolled into view and unpaused
    if (!isVideoAllowed()) return;

    // 3. Reveal next clip deterministically & synchronize device sweep to clip boundary
    const curActive = getActiveSlot();
    if (!curActive) {
      let target = findSlotForScholar(state.expectedIdx);
      // If expected scholar permanently failed, advance sequentially
      while (state.failedScholarIndices.has(state.expectedIdx) && state.failedScholarIndices.size < n) {
        state.expectedIdx = nextScholarIndex(state.expectedIdx, n);
        target = findSlotForScholar(state.expectedIdx);
      }
      if (target && target.status === 'READY') {
        const ct = Number(safeCall(target.player, 'getCurrentTime'));
        if (isTimeInClipStartWindow(ct, target.clipStartSec, 0.35, 2.35)) {
          activateSlot(target, now, ct, { immediate: true });
        }
      }
      return;
    }

    const apState = safeCall(curActive.player, 'getPlayerState');
    const act = Number(safeCall(curActive.player, 'getCurrentTime'));
    if (apState === 2) {
      safeCall(curActive.player, 'mute');
      safeCall(curActive.player, 'playVideo');
    } else if (apState === 1) {
      safeCall(curActive.player, 'mute');
    }

    const elapsedClipMs = now - state.activeRevealedAtMs;
    const shouldSwitchDeviceNext = state.clipSeq % SCHOLARS_PER_DEVICE === 0;
    if (
      shouldSwitchDeviceNext &&
      state.precuedForSeq !== state.clipSeq &&
      elapsedClipMs >= curActive.clipDurMs - DEVICE_PRECUE_MS
    ) {
      state.precuedForSeq = state.clipSeq;
      triggerFocusTransition(state.nextFocusIdx + 1);
    }

    const reachedClipEnd = elapsedClipMs >= curActive.clipDurMs;
    const nearYoutubeWall = Number.isFinite(act) && act >= YOUTUBE_WALL_MARGIN_SEC;

    if (reachedClipEnd || nearYoutubeWall) {
      let nextIdx = nextScholarIndex(curActive.scholarIdx, n);
      while (state.failedScholarIndices.has(nextIdx) && state.failedScholarIndices.size < n) {
        nextIdx = nextScholarIndex(nextIdx, n);
      }
      const nextSl = findSlotForScholar(nextIdx);
      if (nextSl && nextSl.status === 'READY') {
        const nct = Number(safeCall(nextSl.player, 'getCurrentTime'));
        const handoffT = state.transitionStartMs > 0 ? (now - state.transitionStartMs) / TRANSITION_MS : 1;
        const midDeviceHandoff = state.transitionStartMs > 0 && handoffT >= 0.30;
        activateSlot(nextSl, now, nct, { immediate: midDeviceHandoff });
        return;
      }

      // Soft grace window keeps active frame alive while next clip completes its last milliseconds of preroll
      const canGrace =
        nextSl &&
        nextSl.status === 'PREROLLING' &&
        elapsedClipMs < curActive.clipDurMs + SOFT_GRACE_MS &&
        (!Number.isFinite(act) || act < YOUTUBE_WALL_MARGIN_SEC - 0.35);
      if (!canGrace) {
        state.expectedIdx = nextIdx;
        demoteActiveToCooling(curActive, now, act, true);
      }
    }
  }

  function startScheduler() {
    if (state.schedulerTimer) return;
    state.schedulerTimer = setInterval(tickScheduler, SCHEDULER_TICK_MS);
  }

  function stopScheduler() {
    if (state.schedulerTimer) {
      clearInterval(state.schedulerTimer);
      state.schedulerTimer = null;
    }
  }

  function pauseAndRewindForResume() {
    state.schedulerEpoch += 1;
    stopScheduler();
    const active = getActiveSlot();
    if (active) {
      const ct = Number(safeCall(active.player, 'getCurrentTime'));
      finalizeActiveHistory(active, performance.now(), ct);
      state.expectedIdx = active.scholarIdx;
      setWrapVisual(active, { active: false, opacity: 0, zIndex: 1, instant: true });
      active.status = 'ARMED_PAUSED';
      state.activePoolSlotIdx = -1;
      state.lastVideoEndedAtMs = 0;
      state.crossfadeStartMs = 0;
      videoHost.dataset.videoLive = 'false';
      stage.dataset.videoLive = 'false';
    }
    for (const sl of state.pool) {
      if (!sl.player) continue;
      safeCall(sl.player, 'pauseVideo');
      if (sl.status === 'PREROLLING' || sl.status === 'READY' || sl.status === 'COOLING') {
        setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1, instant: true });
        safeCall(sl.player, 'seekTo', sl.prerollSec, true);
        safeCall(sl.player, 'pauseVideo');
        sl.status = 'ARMED_PAUSED';
        sl.lastProgressTime = null;
        sl.movingFramesConfirmed = false;
      }
    }
  }

  async function ensureYouTubeBoot() {
    if (state.ytReady || state.ytBooting || !isPrewarmAllowed()) return;
    state.ytBooting = true;
    const myEpoch = state.schedulerEpoch;
    try {
      const YT = await loadYouTubeIframeApi();
      if (myEpoch !== state.schedulerEpoch || !isPrewarmAllowed()) {
        state.ytBooting = false;
        return;
      }
      state.YT = YT;
      state.ytReady = true;
      state.ytBooting = false;
      startScheduler();
      tickScheduler();
    } catch (err) {
      state.lastError = String(err?.message || err);
      state.ytBooting = false;
    }
  }

  function triggerFocusTransition(targetIdx) {
    const clean = ((targetIdx % 3) + 3) % 3;
    if (clean === state.nextFocusIdx && state.transitionStartMs === 0) {
      state.focusHoldStartMs = performance.now();
      return;
    }
    state.prevFocusIdx = state.nextFocusIdx;
    state.nextFocusIdx = clean;
    state.transitionStartMs = performance.now();
    state.focusHoldStartMs = state.transitionStartMs;
    state.transitionCount += 1;
    syncFocusDots(clean);
  }

  function renderOneStaticFrame() {
    if (!state.sceneCtrl) return;
    state.sceneCtrl.renderFrame({
      prevFocusIdx: state.nextFocusIdx,
      nextFocusIdx: state.nextFocusIdx,
      transitionT: 1,
      crossfadeT: 0,
      timeSec: 0,
      idleMotion: false,
      videoReady: false,
      keepVideoWarm: false,
    });
  }

  function stopRaf() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function frameLoop(now) {
    state.rafId = 0;
    if (!isMotionAllowed()) return;

    state.frameSamples.push(now);
    while (state.frameSamples.length > 0 && now - state.frameSamples[0] > 1500) {
      state.frameSamples.shift();
    }
    if (state.frameSamples.length >= 2) {
      const spanSec = (state.frameSamples[state.frameSamples.length - 1] - state.frameSamples[0]) / 1000;
      if (spanSec > 0) state.fpsEstimate = Math.round((state.frameSamples.length - 1) / spanSec);
    }

    const active = getActiveSlot();
    const videoReady = Boolean(active && active.status === 'ACTIVE' && active.visible);

    let transitionT = 1;
    if (state.transitionStartMs > 0) {
      transitionT = (now - state.transitionStartMs) / TRANSITION_MS;
      if (transitionT >= 1) {
        transitionT = 1;
        state.prevFocusIdx = state.nextFocusIdx;
        state.transitionStartMs = 0;
        state.focusHoldStartMs = now;
      }
    } else if (!videoReady && !(isVideoAllowed() && state.failedScholarIndices.size < state.scholars.length) && now - state.focusHoldStartMs >= FOCUS_HOLD_MS) {
      // Gentle idle cycling only when embeds are disabled/unavailable, preserving 2-scholars-per-device rhythm
      triggerFocusTransition(state.nextFocusIdx + 1);
      transitionT = 0;
    }

    let crossfadeT = 0;
    if (state.crossfadeStartMs > 0) {
      const raw = (now - state.crossfadeStartMs) / CROSSFADE_MS;
      if (raw >= 1) {
        state.crossfadeStartMs = 0;
      } else {
        crossfadeT = raw;
      }
    }

    const timeSec = (now - state.startTimeMs) / 1000;

    if (state.sceneCtrl) {
      state.sceneCtrl.renderFrame({
        prevFocusIdx: state.prevFocusIdx,
        nextFocusIdx: state.nextFocusIdx,
        transitionT,
        crossfadeT,
        timeSec,
        idleMotion: true,
        videoReady,
        keepVideoWarm: isVideoAllowed(),
      });
    } else if (state.engine === 'fallback' && fallbackEl) {
      fallbackEl.dataset.focus = String(state.nextFocusIdx);
      videoHost.dataset.device = DEVICE_KEYS[state.nextFocusIdx];
      videoHost.style.opacity = videoReady ? '1' : '0';
      stage.dataset.videoLive = videoReady ? 'true' : 'false';
    }

    state.rafId = requestAnimationFrame(frameLoop);
  }

  function activateFallbackMode() {
    state.engine = 'fallback';
    stage.dataset.engine = 'fallback';
    if (canvas) canvas.hidden = true;
    if (fallbackEl) fallbackEl.hidden = false;
    videoHost.style.transform = '';
    videoHost.style.width = '';
    videoHost.style.height = '';
    videoHost.style.borderRadius = '';
  }

  async function ensureSceneInitialized() {
    if (state.sceneCtrl || state.sceneLoading || state.engine === 'fallback') return;
    if (!canvas) {
      activateFallbackMode();
      return;
    }
    state.sceneLoading = true;
    try {
      const { createHero3DScene } = await import('./hero-3d-scene.js');
      const ctrl = await createHero3DScene({
        canvas,
        stage,
        videoHost,
        onContextLost: () => {
          state.sceneCtrl = null;
          activateFallbackMode();
        },
      });
      state.sceneCtrl = ctrl;
      state.engine = 'webgl-three';
      stage.dataset.engine = 'webgl-three';
      renderOneStaticFrame();
    } catch {
      activateFallbackMode();
    } finally {
      state.sceneLoading = false;
      syncRunState();
    }
  }

  function syncRunState() {
    syncPauseBtn();
    if (!isRenderAllowed()) {
      stopRaf();
      pauseAndRewindForResume();
      return;
    }

    ensureSceneInitialized();

    if (isMotionAllowed()) {
      if (!state.rafId && state.engine !== 'uninitialized') {
        state.focusHoldStartMs = performance.now();
        state.rafId = requestAnimationFrame(frameLoop);
      }
    } else {
      stopRaf();
      if (state.sceneCtrl) renderOneStaticFrame();
    }

    if (isPrewarmAllowed()) {
      if (!state.ytReady) {
        ensureYouTubeBoot();
      } else {
        startScheduler();
        tickScheduler();
      }
    } else {
      pauseAndRewindForResume();
    }
  }

  async function hydrateMaleVoices() {
    if (!voiceListEl) return;
    try {
      const res = await fetch(`${window.DARSVOICE_API_BASE || ''}/api/tts/voices`, { cache: 'no-cache' });
      if (!res.ok) return;
      const data = await res.json();
      const liveVoices = Array.isArray(data?.cloudStudioVoices)
        ? data.cloudStudioVoices.filter((v) => v.gender === 'male')
        : [];
      if (liveVoices.length === 0) return;
      voiceListEl.textContent = '';
      for (const v of liveVoices.slice(0, 6)) {
        const chip = document.createElement('span');
        chip.className = 'dv-voice-chip';
        const name = document.createElement('strong');
        name.textContent = String(v.voiceName || v.name || '').replace(/\s*\(Studio\)/i, '');
        chip.title = String(v.role || v.label || 'Verified male voice');
        chip.appendChild(name);
        voiceListEl.appendChild(chip);
      }
    } catch {}
  }

  // Controls
  pauseBtn?.addEventListener('click', () => {
    state.paused = !state.paused;
    if (!state.paused && reducedMotionMq.matches) {
      state.manualPlayAllowed = true;
      state.embedEnabled = !lowData && !urlNoEmbed;
    } else if (state.paused) {
      state.manualPlayAllowed = false;
    }
    syncRunState();
  });

  for (const btn of focusBtns) {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.deviceFocus);
      if (!Number.isInteger(idx) || idx < 0 || idx > 2) return;
      state.precuedForSeq = state.clipSeq;
      triggerFocusTransition(idx);
      if (!isMotionAllowed() && state.sceneCtrl) {
        state.prevFocusIdx = idx;
        state.transitionStartMs = 0;
        renderOneStaticFrame();
      }
    });
  }

  reducedMotionMq.addEventListener('change', (ev) => {
    state.paused = ev.matches;
    state.manualPlayAllowed = false;
    state.embedEnabled = !ev.matches && !lowData && !urlNoEmbed;
    if (!state.embedEnabled) destroyAllPlayers();
    syncRunState();
  });

  document.addEventListener('visibilitychange', () => {
    state.docHidden = document.hidden;
    syncRunState();
  });

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(() => {
      if (state.sceneCtrl) {
        state.sceneCtrl.resize();
        if (!isMotionAllowed()) renderOneStaticFrame();
      }
    });
    ro.observe(stage);
  } else {
    window.addEventListener('resize', () => {
      if (state.sceneCtrl) {
        state.sceneCtrl.resize();
        if (!isMotionAllowed()) renderOneStaticFrame();
      }
    });
  }

  stage.addEventListener('contentvisibilityautostatechange', (ev) => {
    state.cvSkipped = Boolean(ev.skipped);
    syncRunState();
  });

  // Load verified deterministic scholar clip manifest
  try {
    const res = await fetch('/data/hero-scholars.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.scholars)) {
        state.scholars = data.scholars
          .filter((s) => validateScholarClipEntry(s).ok)
          .map((s) => ({
            ...s,
            videoId: s.videoId || s.youtubeVideoId,
            youtubeVideoId: s.youtubeVideoId || s.videoId,
            displayName: s.displayName || s.name,
            sourceChannel: s.sourceChannel || s.channelHandle,
          }));
        initPoolModels();
      }
    }
  } catch {}

  stage.dataset.videoLive = 'false';
  syncFocusDots(0);
  syncPauseBtn();
  hydrateMaleVoices();

  if ('IntersectionObserver' in window) {
    const lazyIo = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          state.nearView = entry.isIntersecting;
          if (entry.isIntersecting) syncRunState();
        }
      },
      { rootMargin: '480px 0px' }
    );
    lazyIo.observe(section);

    const viewIo = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          state.inView = entry.isIntersecting;
          syncRunState();
        }
      },
      { threshold: 0.12 }
    );
    viewIo.observe(section);
  } else {
    state.nearView = true;
    state.inView = true;
    syncRunState();
  }
}

initHeroVoicesShowcase();
