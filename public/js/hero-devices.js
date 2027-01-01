/**
 * DarsVoice v2.6.2 — Cinematic 3D Hardware Showcase & Double-Buffered YouTube Montage.
 *
 * Architecture:
 *   - Timeline A (3D Device Focus): Laptop -> Tablet -> Smartphone -> Laptop
 *     4.3s hold, 920ms smooth curved WebGL depth choreography (Three.js 0.170.0 MIT).
 *   - Timeline B (Scholar Video Montage): Independent ~1.75s cycle across up to
 *     7 verified official scholar lecture embeds (al-Fawzan, al-Ruhayli, al-Badr, ...).
 *     Uses strictly 2 muted YT.Player instances in double-buffered handoff:
 *       * Exactly 1 slot is visible at a time (opacity: 1).
 *       * Standby slot pre-buffers the next clip off-screen (opacity: 0) and is
 *         revealed ONLY after PLAYING + real currentTime advancement (>= 0.12s).
 *       * If the next clip is still buffering, the current moving video stays live.
 *       * ZERO static scholar photos, ZERO thumbnails, ZERO duplicate device footage.
 *   - Lazy loading & efficient background processing:
 *       * Zero Three.js import / WebGL loop / iframe bytes until approaching viewport.
 *       * Pauses rendering and video via contentvisibilityautostatechange +
 *         IntersectionObserver + visibilitychange + prefers-reduced-motion + saveData.
 */

import {
  DEVICE_KEYS,
  FOCUS_HOLD_MS,
  MONTAGE_HOLD_MS,
  TRANSITION_MS,
} from './hero-3d-math.js';

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const READY_TIME_ADVANCE_SEC = 0.08;
const BUFFER_STALL_TIMEOUT_MS = 6500;
const SLOT_CROSSFADE_MS = 320;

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

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timer = setTimeout(() => reject(new Error('YouTube IFrame API timed out')), 12000);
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
  const fallbackEl = $('hero-3d-fallback');
  if (!section || !stage || !videoHost) return;

  const pauseBtn = $('hero-showcase-pause-btn');
  const focusBtns = Array.from(section.querySelectorAll('[data-device-focus]'));
  const voiceListEl = $('hero-male-voice-chips');
  const srScholarEl = $('hero-3d-sr-scholar');
  const slotEls = [
    $('dv3d-yt-slot-a'),
    $('dv3d-yt-slot-b'),
  ];
  const slotWraps = [
    slotEls[0]?.parentElement || null,
    slotEls[1]?.parentElement || null,
  ];

  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lowData = getSafeLowData();
  const urlNoEmbed = new URLSearchParams(window.location.search).has('noembed');

  const state = {
    engine: 'uninitialized', // 'webgl-three' | 'fallback'
    scholars: [],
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

    // Timeline B — Double-Buffered YouTube Video Montage
    playersReady: false,
    ytBooting: false,
    players: [null, null],
    slotMeta: [
      { scholarIdx: -1, ready: false, baseTime: null, loadAtMs: 0, visible: false, error: false, errorCode: null },
      { scholarIdx: -1, ready: false, baseTime: null, loadAtMs: 0, visible: false, error: false, errorCode: null },
    ],
    activeSlot: -1,
    activeScholarIdx: 0,
    nextBufferIdx: 0,
    lastRevealMs: 0,
    playedScholarIds: new Set(),

    // Loop & telemetry
    rafId: 0,
    pollTimer: null,
    startTimeMs: performance.now(),
    frameSamples: [],
    fpsEstimate: 0,
  };

  // Read-only telemetry for QA scripts and diagnostics
  Object.defineProperty(window, '__darsvoiceHeroDebug', {
    configurable: true,
    get: () => {
      let activeCurrentTime = 0;
      if (state.activeSlot >= 0 && state.players[state.activeSlot]?.getCurrentTime) {
        try { activeCurrentTime = Number(state.players[state.activeSlot].getCurrentTime()) || 0; } catch {}
      }
      const visibleVideoSlots = slotWraps.filter((w) => w && w.dataset.active === 'true').length;
      const activeScholar = state.scholars[state.activeScholarIdx];
      return {
        engine: state.engine,
        focusIdx: state.nextFocusIdx,
        focusDevice: DEVICE_KEYS[state.nextFocusIdx],
        prevFocusIdx: state.prevFocusIdx,
        transitionCount: state.transitionCount,
        scholarIdx: state.activeScholarIdx,
        scholarId: activeScholar?.id || '',
        scholarName: activeScholar?.name || '',
        scholarCount: state.scholars.length,
        playedScholarIds: Array.from(state.playedScholarIds),
        visibleVideoSlots,
        totalIframes: stage.querySelectorAll('iframe').length,
        activeCurrentTime: Number(activeCurrentTime.toFixed(2)),
        videoLive: state.activeSlot >= 0 && state.slotMeta[state.activeSlot].visible,
        paused: state.paused,
        inView: state.inView,
        cvSkipped: state.cvSkipped,
        reducedMotion: reducedMotionMq.matches,
        lowData,
        embedEnabled: state.embedEnabled,
        fpsEstimate: state.fpsEstimate,
        projectedScreenRect: state.sceneCtrl?.getProjectedRect?.() || null,
        lastError: state.lastError || null,
        slotStates: state.slotMeta.map((m, idx) => ({
          slot: idx,
          scholarIdx: m.scholarIdx,
          ready: m.ready,
          error: m.error,
          errorCode: m.errorCode,
          visible: m.visible,
          pState: state.players[idx] ? safeCall(state.players[idx], 'getPlayerState') : null,
          t: state.players[idx] ? Number(safeCall(state.players[idx], 'getCurrentTime') || 0).toFixed(2) : null,
        })),
      };
    },
  });

  function isRenderAllowed() {
    return (state.inView || state.nearView) && !state.cvSkipped && !state.docHidden;
  }

  function isMotionAllowed() {
    return !state.paused && state.inView && !state.cvSkipped && !state.docHidden && (!reducedMotionMq.matches || state.manualPlayAllowed);
  }

  function isVideoAllowed() {
    return state.embedEnabled && isMotionAllowed() && state.scholars.length > 0;
  }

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

  function setSlotVisible(slotIdx, show) {
    const wrap = slotWraps[slotIdx];
    if (wrap) {
      wrap.dataset.active = show ? 'true' : 'false';
      const keepWarm = !show && isVideoAllowed() && state.slotMeta[slotIdx].scholarIdx >= 0;
      wrap.style.opacity = show ? '1' : keepWarm ? '0.01' : '0';
      wrap.style.zIndex = show ? '2' : '1';
    }
    state.slotMeta[slotIdx].visible = show;
  }

  function safeCall(player, fnName, ...args) {
    try {
      if (player && typeof player[fnName] === 'function') return player[fnName](...args);
    } catch {}
    return undefined;
  }

  function loadScholarIntoSlot(slotIdx, scholarIdx) {
    const player = state.players[slotIdx];
    const scholar = state.scholars[scholarIdx];
    if (!player || !scholar) return;
    state.slotMeta[slotIdx] = {
      scholarIdx,
      ready: false,
      baseTime: null,
      loadAtMs: performance.now(),
      visible: false,
      error: false,
      errorCode: null,
    };
    setSlotVisible(slotIdx, false);
    safeCall(player, 'mute');
    safeCall(player, 'loadVideoById', {
      videoId: scholar.youtubeVideoId,
      startSeconds: 0,
      suggestedQuality: 'medium',
    });
    safeCall(player, 'playVideo');
  }

  function recoverFailedActiveSlot(slotIdx) {
    const other = slotIdx === 0 ? 1 : 0;
    if (state.slotMeta[other].ready) {
      revealStandbySlot(other);
      return;
    }
    state.activeSlot = -1;
    setSlotVisible(slotIdx, false);
    videoHost.dataset.videoLive = 'false';
    if (state.scholars.length > 0) {
      const nextIdx = (Math.max(0, state.slotMeta[slotIdx].scholarIdx) + 1) % state.scholars.length;
      state.nextBufferIdx = nextIdx;
      loadScholarIntoSlot(slotIdx, nextIdx);
    }
  }

  function revealStandbySlot(standbyIdx) {
    const prevSlot = state.activeSlot;
    const meta = state.slotMeta[standbyIdx];
    const scholar = state.scholars[meta.scholarIdx];
    if (!scholar) return;

    // Crossfade cleanly: incoming slot rises to opacity 1, outgoing fades to 0
    setSlotVisible(standbyIdx, true);
    state.activeSlot = standbyIdx;
    state.activeScholarIdx = meta.scholarIdx;
    state.lastRevealMs = performance.now();
    state.playedScholarIds.add(scholar.id);
    if (srScholarEl) {
      srScholarEl.textContent = `Showing official lecture excerpt: ${scholar.name} (${scholar.channelHandle})`;
    }
    videoHost.dataset.videoLive = 'true';

    // Queue next scholar into the outgoing slot after crossfade completes
    if (prevSlot >= 0 && prevSlot !== standbyIdx) {
      setSlotVisible(prevSlot, false);
      const nextIdx = (meta.scholarIdx + 1) % state.scholars.length;
      state.nextBufferIdx = nextIdx;
      setTimeout(() => {
        if (!isVideoAllowed()) return;
        if (state.activeSlot !== prevSlot) {
          loadScholarIntoSlot(prevSlot, nextIdx);
        }
      }, SLOT_CROSSFADE_MS + 40);
    }
  }

  function tickMontage() {
    if (!state.playersReady || !isVideoAllowed()) return;
    const now = performance.now();

    if (state.activeSlot >= 0 && state.slotMeta[state.activeSlot].error) {
      recoverFailedActiveSlot(state.activeSlot);
      return;
    }

    // Update readiness on whichever slot is currently buffering
    for (let s = 0; s < 2; s += 1) {
      if (s === state.activeSlot) continue;
      const meta = state.slotMeta[s];
      const player = state.players[s];
      if (!player || meta.scholarIdx < 0) continue;

      if (meta.error || (now - meta.loadAtMs > BUFFER_STALL_TIMEOUT_MS && !meta.ready)) {
        const skipIdx = (meta.scholarIdx + 1) % state.scholars.length;
        state.nextBufferIdx = skipIdx;
        loadScholarIntoSlot(s, skipIdx);
        continue;
      }

      const pState = safeCall(player, 'getPlayerState');
      const curTime = Number(safeCall(player, 'getCurrentTime'));
      if (pState === 1 && Number.isFinite(curTime)) {
        if (meta.baseTime === null) {
          meta.baseTime = curTime;
        } else if (curTime - meta.baseTime >= READY_TIME_ADVANCE_SEC) {
          meta.ready = true;
        }
      }
    }

    // Also ensure active player remains playing and muted
    if (state.activeSlot >= 0 && state.players[state.activeSlot]) {
      const ap = state.players[state.activeSlot];
      safeCall(ap, 'mute');
      if (safeCall(ap, 'getPlayerState') === 2) safeCall(ap, 'playVideo');
    }

    // Initial reveal as soon as slot 0 confirms real moving frames
    if (state.activeSlot === -1) {
      const readyIdx = state.slotMeta[0].ready ? 0 : state.slotMeta[1].ready ? 1 : -1;
      if (readyIdx >= 0) {
        revealStandbySlot(readyIdx);
        // Immediately begin pre-buffering the second scholar in the opposite slot
        const other = readyIdx === 0 ? 1 : 0;
        if (state.scholars.length > 1) {
          const secondIdx = (state.activeScholarIdx + 1) % state.scholars.length;
          state.nextBufferIdx = secondIdx;
          loadScholarIntoSlot(other, secondIdx);
        }
      }
      return;
    }

    // Rotate once hold duration has elapsed AND standby slot has real moving frames
    const standby = state.activeSlot === 0 ? 1 : 0;
    if (now - state.lastRevealMs >= MONTAGE_HOLD_MS && state.slotMeta[standby].ready) {
      revealStandbySlot(standby);
    }
  }

  function startMontagePolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(tickMontage, 120);
  }

  function stopMontagePolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function pauseYouTubePlayers() {
    for (let s = 0; s < 2; s += 1) {
      if (state.players[s]) safeCall(state.players[s], 'pauseVideo');
    }
  }

  function destroyYouTubePlayers() {
    stopMontagePolling();
    for (let s = 0; s < 2; s += 1) {
      if (state.players[s]) {
        safeCall(state.players[s], 'destroy');
        state.players[s] = null;
      }
      if (slotWraps[s]) {
        // Ensure clean mount node exists if re-initialized later
        let el = slotWraps[s].querySelector(`#dv3d-yt-slot-${s === 0 ? 'a' : 'b'}`);
        if (!el) {
          el = document.createElement('div');
          el.id = `dv3d-yt-slot-${s === 0 ? 'a' : 'b'}`;
          el.className = 'dv3d-yt-iframe';
          slotWraps[s].appendChild(el);
        }
      }
      state.slotMeta[s] = { scholarIdx: -1, ready: false, baseTime: null, loadAtMs: 0, visible: false, error: false, errorCode: null };
      setSlotVisible(s, false);
    }
    state.playersReady = false;
    state.activeSlot = -1;
    videoHost.dataset.videoLive = 'false';
  }

  async function ensureYouTubePlayers() {
    if (state.playersReady || state.ytBooting || !isVideoAllowed()) return;
    state.ytBooting = true;
    try {
      const YT = await loadYouTubeIframeApi();
      if (!isVideoAllowed()) {
        state.ytBooting = false;
        return;
      }
      let readyCount = 0;
      const originParam = /^https:$/i.test(window.location.protocol) ? { origin: window.location.origin } : {};

      const createSlot = (slotIdx, elId, initialScholarIdx) =>
        new YT.Player(elId, {
          host: 'https://www.youtube-nocookie.com',
          videoId: state.scholars[initialScholarIdx].youtubeVideoId,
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
              const p = ev.target;
              safeCall(p, 'mute');
              const iframe = safeCall(p, 'getIframe');
              if (iframe) {
                iframe.className = 'dv3d-yt-iframe';
                iframe.tabIndex = -1;
                iframe.setAttribute('aria-hidden', 'true');
                iframe.title = 'Official scholar lecture excerpt';
              }
              state.slotMeta[slotIdx].scholarIdx = initialScholarIdx;
              state.slotMeta[slotIdx].loadAtMs = performance.now();
              setSlotVisible(slotIdx, false);
              if (isVideoAllowed()) {
                safeCall(p, 'playVideo');
              } else {
                safeCall(p, 'pauseVideo');
              }
              readyCount += 1;
              if (readyCount === 2) {
                state.playersReady = true;
                state.ytBooting = false;
                if (isVideoAllowed()) {
                  startMontagePolling();
                } else {
                  pauseYouTubePlayers();
                }
              }
            },
            onStateChange: (ev) => {
              // On ENDED (0), immediately advance cleanly if this was the active slot
              if (ev.data === 0 && slotIdx === state.activeSlot) {
                const other = slotIdx === 0 ? 1 : 0;
                if (state.slotMeta[other].ready) revealStandbySlot(other);
              }
              // Keep muted playback flowing
              if (ev.data === 1) safeCall(ev.target, 'mute');
            },
            onError: (ev) => {
              state.slotMeta[slotIdx].error = true;
              state.slotMeta[slotIdx].errorCode = ev?.data ?? -1;
              state.slotMeta[slotIdx].ready = false;
              if (slotIdx === state.activeSlot) {
                recoverFailedActiveSlot(slotIdx);
              }
            },
          },
        });

      const firstIdx = state.activeScholarIdx % state.scholars.length;
      const secondIdx = (firstIdx + 1) % state.scholars.length;
      state.players[0] = createSlot(0, 'dv3d-yt-slot-a', firstIdx);
      state.players[1] = createSlot(1, 'dv3d-yt-slot-b', secondIdx);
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

    // Sample rolling FPS estimate
    state.frameSamples.push(now);
    while (state.frameSamples.length > 0 && now - state.frameSamples[0] > 1500) {
      state.frameSamples.shift();
    }
    if (state.frameSamples.length >= 2) {
      const spanSec = (state.frameSamples[state.frameSamples.length - 1] - state.frameSamples[0]) / 1000;
      if (spanSec > 0) state.fpsEstimate = Math.round((state.frameSamples.length - 1) / spanSec);
    }

    // Advance Timeline A deterministically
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
    const videoReady = state.activeSlot >= 0 && state.slotMeta[state.activeSlot].visible;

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
      stopMontagePolling();
      pauseYouTubePlayers();
      return;
    }

    ensureSceneInitialized();

    if (isMotionAllowed()) {
      if (!state.rafId && state.engine !== 'uninitialized') {
        state.focusHoldStartMs = performance.now();
        state.rafId = requestAnimationFrame(frameLoop);
      }
      if (isVideoAllowed()) {
        if (!state.playersReady) {
          ensureYouTubePlayers();
        } else {
          if (state.activeSlot >= 0) safeCall(state.players[state.activeSlot], 'playVideo');
          startMontagePolling();
        }
      } else {
        stopMontagePolling();
        pauseYouTubePlayers();
      }
    } else {
      stopRaf();
      stopMontagePolling();
      pauseYouTubePlayers();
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
    if (!state.embedEnabled) destroyYouTubePlayers();
    syncRunState();
  });

  document.addEventListener('visibilitychange', () => {
    state.docHidden = document.hidden;
    syncRunState();
  });

  // Resize observer keeps WebGL canvas & CSS3D video matrix locked pixel-for-pixel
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

  // Modern Web Guidance: direct listener for contentvisibilityautostatechange
  stage.addEventListener('contentvisibilityautostatechange', (ev) => {
    state.cvSkipped = Boolean(ev.skipped);
    syncRunState();
  });

  // Load verified scholar manifest (zero static thumbnail rendering)
  try {
    const res = await fetch('/data/hero-scholars.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.scholars)) {
        state.scholars = data.scholars.filter((s) => YT_ID_RE.test(s.youtubeVideoId || ''));
      }
    }
  } catch {}

  syncFocusDots(0);
  syncPauseBtn();
  hydrateMaleVoices();

  // Lazy bootstrap + strict offscreen pause via IntersectionObserver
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
