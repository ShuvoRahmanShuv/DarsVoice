/**
 * DarsVoice v2.6.2 — Cinematic 3D Hardware Showcase & Deterministic 7-Scholar Excerpt Montage.
 *
 * Architecture:
 *   - Timeline A (3D Device Focus): Laptop -> Tablet -> Smartphone -> Laptop
 *     4.3s hold, 920ms smooth curved WebGL depth choreography (Three.js 0.170.0 MIT).
 *   - Timeline B (Deterministic Scholar Excerpt Montage):
 *     Strictly sequential order: 0 -> 1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 0 (repeat).
 *     ZERO random selection, ZERO competing timers, ZERO uncontrolled loadVideoById() loops.
 *     Each scholar owns a dedicated official youtube-nocookie.com IFrame slot managed by
 *     ONE 80ms epoch-guarded state machine:
 *       IDLE -> CREATING -> BOOTING -> SEEKING (in-buffer hops, never start>0)
 *            -> ARMED_PAUSED -> PREROLLING (silent HUD-fade lead-in, pointer-events:none)
 *            -> READY (verified playing, target clipStartMs window, HUD cleared, moving frames)
 *            -> ACTIVE (exact ~1.6s window, buffering excluded)
 *            -> COOLING (200ms crossfade out, rewind to prerollStartMs, pause) -> ARMED_PAUSED
 *   - Lazy loading & efficient background processing:
 *       * Zero Three.js import / WebGL loop / iframe bytes until approaching viewport.
 *       * Pauses rendering and video via contentvisibilityautostatechange +
 *         IntersectionObserver + visibilitychange + prefers-reduced-motion + saveData/2g.
 */

import {
  DEVICE_KEYS,
  FOCUS_HOLD_MS,
  TRANSITION_MS,
  computeStepSeekHop,
  isTimeInClipStartWindow,
  nextScholarIndex,
  validateScholarClipEntry,
} from './hero-3d-math.js';

const SCHEDULER_TICK_MS = 80;
const SEEK_MIN_INTERVAL_MS = 220;
const HUD_CLEAR_MS = 3600;
const CROSSFADE_COOLING_MS = 200;
const STALL_RETRY_MS = 14000;
const MAX_CONCURRENT_BOOTS = 2;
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
    slots: [],
    sceneCtrl: null,
    sceneLoading: false,
    nearView: false,
    inView: false,
    cvSkipped: false,
    docHidden: document.hidden,
    paused: reducedMotionMq.matches,
    manualPlayAllowed: false,
    embedEnabled: !reducedMotionMq.matches && !lowData && !urlNoEmbed,

    // Timeline A — 3D Device Choreography
    prevFocusIdx: 0,
    nextFocusIdx: 0,
    transitionStartMs: 0,
    focusHoldStartMs: performance.now(),
    transitionCount: 0,

    // Timeline B — Single Deterministic Scheduler
    YT: null,
    ytBooting: false,
    ytReady: false,
    schedulerTimer: null,
    schedulerEpoch: 0,
    expectedIdx: 0,
    activeIdx: -1,
    hasStartedCycle: false,
    cycleKickMs: 0,
    activeRevealedAtMs: 0,
    activeStartTimeSec: 0,
    activeHistoryEntry: null,
    clipSeq: 0,
    clipHistory: [],
    playedScholarIds: new Set(),
    failedScholars: new Set(),
    lastError: null,

    // Loop & telemetry
    rafId: 0,
    startTimeMs: performance.now(),
    frameSamples: [],
    fpsEstimate: 0,
  };

  function getActiveSlot() {
    return state.activeIdx >= 0 ? state.slots[state.activeIdx] || null : null;
  }

  function isRenderAllowed() {
    return (state.inView || state.nearView) && !state.cvSkipped && !state.docHidden;
  }

  function isMotionAllowed() {
    return !state.paused && state.inView && !state.cvSkipped && !state.docHidden && (!reducedMotionMq.matches || state.manualPlayAllowed);
  }

  function isVideoAllowed() {
    return state.embedEnabled && isMotionAllowed() && state.scholars.length > 0;
  }

  // Read-only telemetry for QA verification and diagnostics
  Object.defineProperty(window, '__darsvoiceHeroDebug', {
    configurable: true,
    get: () => {
      const activeSlot = getActiveSlot();
      const activeCurrentTime = activeSlot?.player
        ? Number((Number(safeCall(activeSlot.player, 'getCurrentTime')) || 0).toFixed(2))
        : 0;
      const visibleVideoSlots = state.slots.filter((sl) => sl.wrap && sl.wrap.dataset.active === 'true').length;
      const displayScholar = activeSlot ? activeSlot.scholar : state.scholars[state.expectedIdx] || null;
      return {
        engine: state.engine,
        focusIdx: state.nextFocusIdx,
        focusDevice: DEVICE_KEYS[state.nextFocusIdx],
        prevFocusIdx: state.prevFocusIdx,
        transitionCount: state.transitionCount,
        scholarIdx: activeSlot ? activeSlot.idx : state.expectedIdx,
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
        slotStates: state.slots.map((sl) => {
          const ct = sl.player ? Number(safeCall(sl.player, 'getCurrentTime')) : 0;
          const lf = sl.player ? Number(safeCall(sl.player, 'getVideoLoadedFraction')) || 0 : 0;
          const dur = sl.player ? Number(safeCall(sl.player, 'getDuration')) || 0 : 0;
          return {
            slot: sl.idx,
            id: sl.scholar.id,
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

  function setWrapVisual(sl, { active, opacity, zIndex }) {
    sl.visible = active;
    if (!sl.wrap) return;
    sl.wrap.dataset.active = active ? 'true' : 'false';
    sl.wrap.style.opacity = String(opacity);
    sl.wrap.style.zIndex = String(zIndex);
  }

  function initSlotModels() {
    state.slots = state.scholars.map((scholar, idx) => ({
      idx,
      scholar,
      clipStartSec: scholar.clipStartMs / 1000,
      clipEndSec: scholar.clipEndMs / 1000,
      prerollSec: scholar.prerollStartMs / 1000,
      clipDurMs: scholar.clipEndMs - scholar.clipStartMs,
      status: 'IDLE',
      wrap: null,
      player: null,
      createdAtMs: 0,
      stateEnteredAtMs: 0,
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
    }));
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
    for (const sl of state.slots) {
      destroySlotPlayer(sl);
      sl.status = 'IDLE';
      sl.retryCount = 0;
      sl.errorCode = null;
    }
    viewport.textContent = '';
    state.activeIdx = -1;
    state.hasStartedCycle = false;
    state.cycleKickMs = 0;
    state.activeHistoryEntry = null;
    state.expectedIdx = 0;
    state.failedScholars.clear();
    videoHost.dataset.videoLive = 'false';
  }

  function allSlotsWarmed() {
    if (state.slots.length === 0) return false;
    let readyCount = 0;
    for (const sl of state.slots) {
      if (sl.status === 'FAILED') continue;
      if (
        sl.status === 'IDLE' ||
        sl.status === 'CREATING' ||
        sl.status === 'BOOTING' ||
        sl.status === 'SEEKING' ||
        sl.status === 'RETRY_PENDING'
      ) {
        return false;
      }
      readyCount += 1;
    }
    return readyCount > 0;
  }

  function getLookaheadIndices(now = performance.now()) {
    const n = state.slots.length;
    if (n === 0) return new Set();
    const out = new Set();
    if (!state.hasStartedCycle) return out;
    if (state.activeIdx >= 0) {
      for (let k = 1; k <= Math.min(3, n - 1); k += 1) {
        out.add((state.activeIdx + k) % n);
      }
      return out;
    }
    out.add(state.expectedIdx);
    const elapsed = state.cycleKickMs > 0 ? now - state.cycleKickMs : 0;
    if (elapsed >= 1600 && n > 1) out.add(nextScholarIndex(state.expectedIdx, n));
    if (elapsed >= 3200 && n > 2) out.add(nextScholarIndex(nextScholarIndex(state.expectedIdx, n), n));
    return out;
  }

  function enterPreroll(sl, now) {
    sl.status = 'PREROLLING';
    sl.stateEnteredAtMs = now;
    sl.prerollStartedAtMs = now;
    sl.hudClearAtMs = now + HUD_CLEAR_MS;
    sl.lastProgressTime = null;
    sl.movingFramesConfirmed = false;
    setWrapVisual(sl, { active: false, opacity: 0.01, zIndex: 1 });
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
    setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1 });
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
    sl.coolingUntilMs = now + CROSSFADE_COOLING_MS;
    setWrapVisual(sl, { active: false, opacity: 0.01, zIndex: 2 });
    if (clearLive) {
      state.activeIdx = -1;
      videoHost.dataset.videoLive = 'false';
    }
  }

  function activateSlot(sl, now, ct) {
    const prevSlot = getActiveSlot();
    if (prevSlot && prevSlot !== sl) {
      const prevCt = Number(safeCall(prevSlot.player, 'getCurrentTime'));
      demoteActiveToCooling(prevSlot, now, prevCt, false);
    }

    sl.status = 'ACTIVE';
    sl.stateEnteredAtMs = now;
    sl.retryCount = 0;
    sl.errorCode = null;
    state.activeIdx = sl.idx;
    state.expectedIdx = nextScholarIndex(sl.idx, state.slots.length);
    state.activeRevealedAtMs = now;
    state.activeStartTimeSec = Number.isFinite(ct) ? ct : sl.clipStartSec;
    setWrapVisual(sl, { active: true, opacity: 1, zIndex: 3 });
    safeCall(sl.player, 'mute');
    suppressCaptions(sl.player);
    videoHost.dataset.videoLive = 'true';

    state.playedScholarIds.add(sl.scholar.id);
    if (srScholarEl) {
      srScholarEl.textContent = `Showing official lecture excerpt: ${sl.scholar.displayName} (${sl.scholar.sourceChannel})`;
    }

    state.clipSeq += 1;
    const entry = {
      seq: state.clipSeq,
      scholarIdx: sl.idx,
      id: sl.scholar.id,
      videoId: sl.scholar.videoId,
      targetStartSec: Number(sl.clipStartSec.toFixed(2)),
      targetEndSec: Number(sl.clipEndSec.toFixed(2)),
      startTimeSec: Number((Number.isFinite(ct) ? ct : sl.clipStartSec).toFixed(2)),
      endTimeSec: null,
      revealedAtMs: Math.round(now),
      endedAtMs: null,
      displayDurationMs: 0,
      device: DEVICE_KEYS[state.nextFocusIdx],
    };
    state.clipHistory.push(entry);
    if (state.clipHistory.length > MAX_HISTORY_ENTRIES) {
      state.clipHistory.shift();
    }
    state.activeHistoryEntry = entry;
  }

  function scheduleRetry(sl, now, code) {
    sl.errorCode = code;
    if (sl.idx === state.activeIdx) {
      const ct = Number(safeCall(sl.player, 'getCurrentTime'));
      finalizeActiveHistory(sl, now, ct);
      state.activeIdx = -1;
      videoHost.dataset.videoLive = 'false';
    }
    destroySlotPlayer(sl);
    if (sl.retryCount < MAX_SLOT_RETRIES) {
      sl.retryCount += 1;
      sl.status = 'RETRY_PENDING';
      sl.stateEnteredAtMs = now;
    } else {
      sl.status = 'FAILED';
      sl.stateEnteredAtMs = now;
      state.failedScholars.add(sl.scholar.id);
    }
  }

  function startSlotCreation(sl, now) {
    if (!state.YT?.Player) return;
    destroySlotPlayer(sl);
    const myEpoch = state.schedulerEpoch;
    const myToken = sl.token;

    const wrap = document.createElement('div');
    wrap.className = 'dv3d-yt-slot-wrap';
    wrap.dataset.slot = String(sl.idx);
    wrap.dataset.scholar = sl.scholar.id;
    wrap.dataset.active = 'false';
    wrap.style.opacity = '0.01';
    wrap.style.zIndex = '1';

    const mount = document.createElement('div');
    const mountId = `dv3d-yt-slot-${sl.idx}`;
    mount.id = mountId;
    mount.className = 'dv3d-yt-iframe';
    wrap.appendChild(mount);
    viewport.appendChild(wrap);

    sl.wrap = wrap;
    sl.status = 'CREATING';
    sl.createdAtMs = now;
    sl.stateEnteredAtMs = now;
    sl.lastSeekMs = 0;
    sl.lastSeekTarget = 0;
    sl.errorCode = null;
    sl.visible = false;

    const originParam = /^https:$/i.test(window.location.protocol) ? { origin: window.location.origin } : {};
    const isFresh = () => myEpoch === state.schedulerEpoch && myToken === sl.token && isVideoAllowed();

    try {
      sl.player = new state.YT.Player(mountId, {
        host: 'https://www.youtube-nocookie.com',
        videoId: sl.scholar.videoId,
        width: '640',
        height: '360',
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
            scheduleRetry(sl, performance.now(), ev?.data ?? -1);
          },
        },
      });
    } catch (err) {
      state.lastError = String(err?.message || err);
      scheduleRetry(sl, now, -2);
    }
  }

  function advanceSchedulerStaggeredBoots(now) {
    let bootingCount = 0;
    for (const sl of state.slots) {
      if (sl.status === 'CREATING' || sl.status === 'BOOTING' || sl.status === 'SEEKING') {
        bootingCount += 1;
      }
    }
    if (bootingCount >= MAX_CONCURRENT_BOOTS) return;

    const n = state.slots.length;
    for (let offset = 0; offset < n && bootingCount < MAX_CONCURRENT_BOOTS; offset += 1) {
      const idx = (state.expectedIdx + offset) % n;
      const sl = state.slots[idx];
      if (sl.status === 'IDLE' || sl.status === 'RETRY_PENDING') {
        startSlotCreation(sl, now);
        bootingCount += 1;
      }
    }
  }

  function tickScheduler() {
    if (!state.ytReady || !isVideoAllowed() || state.slots.length === 0) return;
    const now = performance.now();
    const n = state.slots.length;
    if (!state.hasStartedCycle && allSlotsWarmed()) {
      state.hasStartedCycle = true;
      state.cycleKickMs = now;
    }
    const lookahead = getLookaheadIndices(now);

    // 1. Staggered cold boots (max 2 concurrently)
    advanceSchedulerStaggeredBoots(now);

    // 2. Drive each slot deterministically according to its explicit state
    for (const sl of state.slots) {
      if (sl.status === 'IDLE' || sl.status === 'RETRY_PENDING' || sl.status === 'FAILED') continue;

      if (sl.status === 'COOLING') {
        if (now >= sl.coolingUntilMs) {
          setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1 });
          if (sl.player) {
            safeCall(sl.player, 'mute');
            safeCall(sl.player, 'seekTo', sl.prerollSec, true);
            safeCall(sl.player, 'pauseVideo');
          }
          sl.status = 'ARMED_PAUSED';
          sl.stateEnteredAtMs = now;
          sl.lastProgressTime = null;
          sl.movingFramesConfirmed = false;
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
          scheduleRetry(sl, now, -10);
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
          scheduleRetry(sl, now, -11);
        }
        continue;
      }

      if (sl.status === 'SEEKING') {
        if (now - sl.stateEnteredAtMs > STALL_RETRY_MS + 4000) {
          scheduleRetry(sl, now, -12);
          continue;
        }
        if (pState === 1 && Number.isFinite(ct) && ct >= sl.prerollSec - 0.45) {
          if (state.hasStartedCycle && lookahead.has(sl.idx)) {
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
        if (lookahead.has(sl.idx)) {
          enterPreroll(sl, now);
        }
        continue;
      }

      if (sl.status === 'PREROLLING') {
        // Keep playing muted during silent HUD-fade lead-in
        if (pState === 2) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'playVideo');
        }
        if (!Number.isFinite(ct)) continue;

        // Overshoot guard: never expose a wrong portion of a lecture or approach YouTube's 59.9s wall
        const maxPrerollCt = Math.min(sl.clipStartSec + 1.45, 56.6);
        if (ct > maxPrerollCt) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'seekTo', sl.prerollSec, true);
          if (!lookahead.has(sl.idx)) {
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

        // If behind preroll (e.g. cold seek landed short), nudge forward once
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
            isTimeInClipStartWindow(ct, sl.clipStartSec, 0.35, 1.2)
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
        // Guard against drift if a preceding slot took longer than expected
        const maxReadyCt = Math.min(sl.clipStartSec + 1.45, 56.6);
        if (Number.isFinite(ct) && ct > maxReadyCt && sl.idx !== state.activeIdx) {
          safeCall(sl.player, 'mute');
          safeCall(sl.player, 'seekTo', sl.prerollSec, true);
          safeCall(sl.player, 'playVideo');
          enterPreroll(sl, now);
        }
        continue;
      }
    }

    // 3. Deterministic active slot reveal & exact clip-end transition
    const active = getActiveSlot();
    if (!active) {
      const target = state.slots[state.expectedIdx];
      if (target && target.status === 'READY') {
        const ct = Number(safeCall(target.player, 'getCurrentTime'));
        if (isTimeInClipStartWindow(ct, target.clipStartSec, 0.35, 1.25)) {
          activateSlot(target, now, ct);
        }
      }
      return;
    }

    // Keep active slot playing & muted
    const apState = safeCall(active.player, 'getPlayerState');
    const act = Number(safeCall(active.player, 'getCurrentTime'));
    if (apState === 2) {
      safeCall(active.player, 'mute');
      safeCall(active.player, 'playVideo');
    } else if (apState === 1) {
      safeCall(active.player, 'mute');
    }

    const elapsedClipMs = now - state.activeRevealedAtMs;
    const reachedClipEnd =
      elapsedClipMs >= active.clipDurMs ||
      (elapsedClipMs >= 1350 && Number.isFinite(act) && act >= active.clipEndSec);
    const nearYoutubeWall = Number.isFinite(act) && act >= YOUTUBE_WALL_MARGIN_SEC;

    if (reachedClipEnd || nearYoutubeWall) {
      const nextIdx = nextScholarIndex(active.idx, n);
      const nextSl = state.slots[nextIdx];
      if (nextSl && nextSl.status === 'READY') {
        const nct = Number(safeCall(nextSl.player, 'getCurrentTime'));
        activateSlot(nextSl, now, nct);
      } else if ((Number.isFinite(act) && act >= active.clipEndSec + 0.12) || elapsedClipMs >= active.clipDurMs + 120 || nearYoutubeWall) {
        // Never display wrong portion of a lecture or skip sequence order
        state.expectedIdx = nextIdx;
        demoteActiveToCooling(active, now, act, true);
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
    state.cycleKickMs = 0;
    stopScheduler();
    const active = getActiveSlot();
    if (active) {
      const ct = Number(safeCall(active.player, 'getCurrentTime'));
      finalizeActiveHistory(active, performance.now(), ct);
      state.expectedIdx = active.idx;
      setWrapVisual(active, { active: false, opacity: 0, zIndex: 1 });
      active.status = 'ARMED_PAUSED';
      state.activeIdx = -1;
      videoHost.dataset.videoLive = 'false';
    }
    for (const sl of state.slots) {
      if (!sl.player) continue;
      safeCall(sl.player, 'pauseVideo');
      if (sl.status === 'PREROLLING' || sl.status === 'READY' || sl.status === 'COOLING') {
        setWrapVisual(sl, { active: false, opacity: 0, zIndex: 1 });
        safeCall(sl.player, 'seekTo', sl.prerollSec, true);
        safeCall(sl.player, 'pauseVideo');
        sl.status = 'ARMED_PAUSED';
        sl.lastProgressTime = null;
        sl.movingFramesConfirmed = false;
      }
    }
  }

  async function ensureYouTubeBoot() {
    if (state.ytReady || state.ytBooting || !isVideoAllowed()) return;
    state.ytBooting = true;
    const myEpoch = state.schedulerEpoch;
    try {
      const YT = await loadYouTubeIframeApi();
      if (myEpoch !== state.schedulerEpoch || !isVideoAllowed()) {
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

    let transitionT = 1;
    if (state.transitionStartMs > 0) {
      transitionT = (now - state.transitionStartMs) / TRANSITION_MS;
      if (transitionT >= 1) {
        transitionT = 1;
        state.prevFocusIdx = state.nextFocusIdx;
        state.transitionStartMs = 0;
        state.focusHoldStartMs = now;
      }
    } else if (now - state.focusHoldStartMs >= FOCUS_HOLD_MS) {
      triggerFocusTransition(state.nextFocusIdx + 1);
      transitionT = 0;
    }

    const timeSec = (now - state.startTimeMs) / 1000;
    const active = getActiveSlot();
    const videoReady = Boolean(active && active.status === 'ACTIVE' && active.visible);

    if (state.sceneCtrl) {
      state.sceneCtrl.renderFrame({
        prevFocusIdx: state.prevFocusIdx,
        nextFocusIdx: state.nextFocusIdx,
        transitionT,
        timeSec,
        idleMotion: true,
        videoReady,
        keepVideoWarm: isVideoAllowed(),
      });
    } else if (state.engine === 'fallback' && fallbackEl) {
      fallbackEl.dataset.focus = String(state.nextFocusIdx);
      videoHost.dataset.device = DEVICE_KEYS[state.nextFocusIdx];
      videoHost.style.opacity = videoReady ? '1' : '0';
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
      if (isVideoAllowed()) {
        if (!state.ytReady) {
          ensureYouTubeBoot();
        } else {
          if (state.hasStartedCycle && state.activeIdx === -1 && state.cycleKickMs === 0) {
            state.cycleKickMs = performance.now();
          }
          startScheduler();
          tickScheduler();
        }
      } else {
        pauseAndRewindForResume();
      }
    } else {
      stopRaf();
      pauseAndRewindForResume();
      if (state.sceneCtrl) renderOneStaticFrame();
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
        initSlotModels();
      }
    }
  } catch {}

  syncFocusDots(0);
  syncPauseBtn();
  hydrateMaleVoices();

  if ('IntersectionObserver' in window) {
    const lazyIo = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          state.nearView = entry.isIntersecting;
          if (entry.isIntersecting) ensureSceneInitialized();
        }
      },
      { rootMargin: '280px 0px' }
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
