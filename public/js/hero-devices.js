/**
 * DarsVoice v2.6.2 — Cinematic 3D Hardware Showcase & Local Seamless Scholar Montage.
 *
 * Architecture:
 *   - Single locally hosted, muted, looping H.264 MP4 (<video id="dv3d-montage-video">)
 *     assembled exclusively from verifiably authorized downloadable sources
 *     (IslamHouse.com Open Reuse Policy + @twjehDM official CC BY Telegram MP4s).
 *   - ZERO runtime YouTube IFrame API loading, ZERO embedded player iframes,
 *     ZERO network requests to YouTube on the homepage showcase.
 *   - Synchronized Choreography:
 *       * Every animation frame reads `video.currentTime` and maps it through
 *         `resolveMontageSegment(...)` so 3D device transitions
 *         (Laptop -> Tablet -> Smartphone -> Laptop, every 2 clips, pre-cued 380 ms
 *         before clip boundary) and camera crossfade breathing remain frame-locked
 *         to the video's native 400 ms dissolves with zero drift or buffering gaps.
 *   - Background & Data-Saver Hygiene:
 *       * Lazy-attaches `video.src` ONLY when nearView AND permitted (never under
 *         prefers-reduced-motion, saveData/2g, or ?noembed).
 *       * Pauses playback and rendering via contentvisibilityautostatechange +
 *         IntersectionObserver + visibilitychange + user Pause toggle.
 *       * Falls back gracefully to quiet obsidian DarsVoice Studio idle screens
 *         if WebGL or video playback fails.
 */

import {
  DEVICE_KEYS,
  DEVICE_PRECUE_MS,
  FOCUS_HOLD_MS,
  SCHOLARS_PER_DEVICE,
  TRANSITION_MS,
  resolveMontageSegment,
  validateLocalScholarEntry,
} from './hero-3d-math.js';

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

export async function initHeroVoicesShowcase() {
  const section = $('voices');
  const stage = $('hero-3d-stage');
  const canvas = $('hero-3d-canvas');
  const videoHost = $('hero-3d-video-host');
  const viewport = $('dv3d-video-viewport');
  const fallbackEl = $('hero-3d-fallback');
  if (!section || !stage || !videoHost || !viewport) return;

  let videoEl = $('dv3d-montage-video');
  if (!videoEl) {
    videoEl = document.createElement('video');
    videoEl.id = 'dv3d-montage-video';
    videoEl.className = 'dv3d-local-video';
    videoEl.muted = true;
    videoEl.loop = true;
    videoEl.playsInline = true;
    videoEl.preload = 'metadata';
    videoEl.setAttribute('muted', '');
    videoEl.setAttribute('loop', '');
    videoEl.setAttribute('playsinline', '');
    videoEl.setAttribute('disablepictureinpicture', '');
    videoEl.setAttribute('disableremoteplayback', '');
    videoEl.setAttribute('aria-hidden', 'true');
    viewport.appendChild(videoEl);
  }
  // Enforce muted property explicitly for strict browser autoplay policies
  videoEl.defaultMuted = true;
  videoEl.muted = true;

  const pauseBtn = $('hero-showcase-pause-btn');
  const focusBtns = Array.from(section.querySelectorAll('[data-device-focus]'));
  const voiceListEl = $('hero-male-voice-chips');
  const srScholarEl = $('hero-3d-sr-scholar');

  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lowData = getSafeLowData();
  const urlNoEmbed = new URLSearchParams(window.location.search).has('noembed');

  const state = {
    engine: 'uninitialized', // 'webgl-three' | 'fallback'
    sourceMode: 'local-mp4',
    montageVideo: '',
    montageDurationMs: 10000,
    crossfadeMs: 400,
    scholars: [],
    unresolvedScholars: [],
    sceneCtrl: null,
    sceneLoading: false,

    // Visibility & policy gates
    nearView: false,
    inView: false,
    cvSkipped: false,
    docHidden: document.hidden,
    paused: reducedMotionMq.matches,
    manualPlayAllowed: false,
    embedEnabled: !reducedMotionMq.matches && !lowData && !urlNoEmbed,

    // Video lifecycle
    videoAttached: false,
    videoFailed: false,
    videoPlaying: false,
    playPending: false,
    firstVideoLiveMs: null,
    lastVideoTimeSec: -1,
    loopCycle: 0,
    lastError: null,

    // Synchronized 3D choreography
    prevFocusIdx: 0,
    nextFocusIdx: 0,
    transitionStartMs: 0,
    focusHoldStartMs: performance.now(),
    transitionCount: 0,
    activeScholarIdx: -1,
    activeHistoryEntry: null,
    clipSeq: 0,
    precuedForSeq: -1,
    clipHistory: [],
    playedScholarIds: new Set(),

    // Loop & telemetry
    rafId: 0,
    startTimeMs: performance.now(),
    frameSamples: [],
    fpsEstimate: 0,
  };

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
      !state.videoFailed &&
      Boolean(state.montageVideo) &&
      isRenderAllowed() &&
      !state.paused &&
      (!reducedMotionMq.matches || state.manualPlayAllowed) &&
      state.scholars.length > 0
    );
  }

  function isVideoAllowed() {
    return (
      state.embedEnabled &&
      !state.videoFailed &&
      Boolean(state.montageVideo) &&
      isMotionAllowed() &&
      state.scholars.length > 0
    );
  }

  function isVideoLiveNow() {
    return Boolean(
      state.videoAttached &&
      !state.videoFailed &&
      isVideoAllowed() &&
      videoEl.readyState >= 2 &&
      videoEl.videoWidth > 0 &&
      !videoEl.paused
    );
  }

  // Read-only telemetry for QA verification and diagnostics
  Object.defineProperty(window, '__darsvoiceHeroDebug', {
    configurable: true,
    get: () => {
      const displayScholar =
        state.activeScholarIdx >= 0
          ? state.scholars[state.activeScholarIdx] || null
          : state.scholars[0] || null;
      return {
        engine: state.engine,
        sourceMode: state.sourceMode,
        montageVideo: state.montageVideo,
        videoAttached: state.videoAttached,
        videoFailed: state.videoFailed,
        videoWidth: videoEl.videoWidth || 0,
        videoHeight: videoEl.videoHeight || 0,
        videoReadyState: videoEl.readyState,
        videoCurrentTime: Number((Number(videoEl.currentTime) || 0).toFixed(2)),
        videoDuration: Number.isFinite(videoEl.duration) ? Number(videoEl.duration.toFixed(2)) : 0,
        videoPaused: Boolean(videoEl.paused),
        loopCycle: state.loopCycle,
        crossfadeMs: state.crossfadeMs,
        firstVideoLiveMs: state.firstVideoLiveMs,
        focusIdx: state.nextFocusIdx,
        focusDevice: DEVICE_KEYS[state.nextFocusIdx],
        prevFocusIdx: state.prevFocusIdx,
        transitionCount: state.transitionCount,
        scholarIdx: state.activeScholarIdx >= 0 ? state.activeScholarIdx : 0,
        scholarId: displayScholar?.id || '',
        scholarName: displayScholar?.displayName || displayScholar?.name || '',
        acquiredCount: state.scholars.length,
        unresolvedCount: state.unresolvedScholars.length,
        playedScholarIds: Array.from(state.playedScholarIds),
        totalIframes: stage.querySelectorAll('iframe').length,
        videoLive: isVideoLiveNow(),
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

  function attachVideoIfNeeded() {
    if (state.videoAttached || state.videoFailed || !isPrewarmAllowed()) return;
    state.videoAttached = true;
    videoEl.src = state.montageVideo;
    videoEl.load();
  }

  function syncVideoPlayback() {
    if (isPrewarmAllowed()) {
      attachVideoIfNeeded();
    }
    if (isVideoAllowed()) {
      if (state.videoAttached && videoEl.paused && !state.playPending) {
        state.playPending = true;
        const p = videoEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            state.playPending = false;
            state.videoPlaying = true;
          }).catch((err) => {
            state.playPending = false;
            // Ignore benign AbortError caused by rapid pause/scroll toggle
            if (err?.name !== 'AbortError') {
              state.lastError = String(err?.message || err);
            }
          });
        } else {
          state.playPending = false;
        }
      }
    } else if (!videoEl.paused) {
      videoEl.pause();
      state.videoPlaying = false;
    }
  }

  function finalizeActiveHistory(now) {
    if (!state.activeHistoryEntry) return;
    state.activeHistoryEntry.endedAtMs = Math.round(now);
    state.activeHistoryEntry.displayDurationMs = Math.round(now - state.activeHistoryEntry.revealedAtMs);
    state.activeHistoryEntry = null;
  }

  function recordActiveScholar(segInfo, now) {
    const seg = segInfo.segment;
    if (!seg) return;
    if (state.activeScholarIdx === segInfo.index && state.activeHistoryEntry) return;

    finalizeActiveHistory(now);
    state.activeScholarIdx = segInfo.index;
    state.playedScholarIds.add(seg.id);
    state.clipSeq += 1;

    if (srScholarEl) {
      srScholarEl.textContent = `Showing authorized lecture excerpt: ${seg.displayName} (${seg.attribution})`;
    }

    const entry = {
      seq: state.clipSeq,
      loopCycle: state.loopCycle,
      scholarIdx: segInfo.index,
      id: seg.id,
      montageStartMs: seg.montageStartMs,
      montageEndMs: seg.montageEndMs,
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
    const hasPausedFrame = Boolean(
      state.videoAttached &&
      !state.videoFailed &&
      state.embedEnabled &&
      videoEl.readyState >= 2 &&
      videoEl.videoWidth > 0
    );
    state.sceneCtrl.renderFrame({
      prevFocusIdx: state.nextFocusIdx,
      nextFocusIdx: state.nextFocusIdx,
      transitionT: 1,
      crossfadeT: 0,
      timeSec: 0,
      idleMotion: false,
      videoReady: hasPausedFrame,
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

    syncVideoPlayback();
    const videoReady = isVideoLiveNow();
    let crossfadeT = 0;

    if (videoReady) {
      if (state.firstVideoLiveMs === null) {
        state.firstVideoLiveMs = Math.round(now - state.startTimeMs);
      }
      const curSec = Number(videoEl.currentTime) || 0;
      const durSec = Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : state.montageDurationMs / 1000;

      if (state.lastVideoTimeSec > durSec * 0.7 && curSec < durSec * 0.25) {
        state.loopCycle += 1;
      }
      state.lastVideoTimeSec = curSec;

      const segInfo = resolveMontageSegment(curSec, state.scholars, state.crossfadeMs);
      recordActiveScholar(segInfo, now);
      crossfadeT = segInfo.crossfadeT;

      // Lock 3D device transitions (Laptop -> Tablet -> Smartphone) to every 2nd scholar boundary
      const shouldSwitchDeviceNext = state.clipSeq > 0 && state.clipSeq % SCHOLARS_PER_DEVICE === 0;
      if (
        shouldSwitchDeviceNext &&
        state.precuedForSeq !== state.clipSeq &&
        segInfo.remainingMs <= DEVICE_PRECUE_MS
      ) {
        state.precuedForSeq = state.clipSeq;
        triggerFocusTransition(state.nextFocusIdx + 1);
      }

      videoHost.dataset.videoLive = 'true';
    } else {
      videoHost.dataset.videoLive = 'false';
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
    } else if (!videoReady && !isVideoAllowed() && now - state.focusHoldStartMs >= FOCUS_HOLD_MS) {
      // Gentle idle device cycling when video is unavailable or disabled
      triggerFocusTransition(state.nextFocusIdx + 1);
      transitionT = 0;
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
        keepVideoWarm: false,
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
      syncVideoPlayback();
      return;
    }

    ensureSceneInitialized();
    syncVideoPlayback();

    if (isMotionAllowed()) {
      if (!state.rafId && state.engine !== 'uninitialized') {
        state.focusHoldStartMs = performance.now();
        state.rafId = requestAnimationFrame(frameLoop);
      }
    } else {
      stopRaf();
      finalizeActiveHistory(performance.now());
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

  videoEl.addEventListener('error', () => {
    const code = videoEl.error?.code ?? -1;
    state.videoFailed = true;
    state.lastError = `Local montage video error (code ${code})`;
    videoHost.dataset.videoLive = 'false';
    stage.dataset.videoLive = 'false';
  });

  videoEl.addEventListener('loadeddata', () => {
    if (isVideoAllowed()) {
      syncVideoPlayback();
    }
  });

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

  // Load verified local montage manifest & attribution metadata
  try {
    const res = await fetch('/data/hero-scholars.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.montageVideo === 'string' && data.montageVideo.startsWith('/')) {
        state.montageVideo = data.montageVideo;
      }
      if (Number.isFinite(data?.montageDurationMs) && data.montageDurationMs > 0) {
        state.montageDurationMs = data.montageDurationMs;
      }
      if (Number.isFinite(data?.crossfadeMs) && data.crossfadeMs >= 0) {
        state.crossfadeMs = data.crossfadeMs;
      }
      if (Array.isArray(data?.scholars)) {
        state.scholars = data.scholars.filter((s) => validateLocalScholarEntry(s).ok);
      }
      if (Array.isArray(data?.unresolvedScholars)) {
        state.unresolvedScholars = data.unresolvedScholars;
      }
    }
  } catch (err) {
    state.lastError = String(err?.message || err);
  }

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
