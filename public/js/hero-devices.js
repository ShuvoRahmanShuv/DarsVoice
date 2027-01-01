/**
 * DarsVoice v2.6.1 — Cinematic Three-Device Orbital Hero & Male Voices Hydrator.
 *
 * Design & performance invariants:
 * - GPU-composited orbital states (Laptop -> Tablet -> Smartphone) using
 *   data-focus="0|1|2" CSS transforms (translate3d, scale, rotateY, rotateX).
 * - Lawful official YouTube embeds only (youtube-nocookie.com); zero scraping
 *   or rehosting. Offscreen, reduced-motion, and Save-Data modes show crisp
 *   official i.ytimg.com stills (0 iframe bytes upfront).
 * - On viewport entry, mounts at most 1 muted active YouTube embed inside the
 *   foreground spotlight device (+1 pre-warmed image next), pausing timers and
 *   unmounting iframes whenever hidden or offscreen.
 * - Hydrates real male voices from GET /api/tts/voices (fallback markup stays
 *   intact when offline). Never creates female voices or fabricated IDs.
 * - Strictly createElement + textContent (zero innerHTML).
 */

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ORBIT_INTERVAL_MS = 4600;
const MONTAGE_INTERVAL_MS = 1850;
const DEVICE_KEYS = ['laptop', 'tablet', 'phone'];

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

function buildEmbedUrl(videoId, startSeconds = 30) {
  const start = Math.max(0, Math.round(Number(startSeconds) || 0));
  const params = new URLSearchParams({
    autoplay: '1',
    mute: '1',
    controls: '0',
    rel: '0',
    playsinline: '1',
    modestbranding: '1',
    loop: '1',
    playlist: videoId,
    start: String(start),
    disablekb: '1',
    fs: '0',
    iv_load_policy: '3',
  });
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

export async function initHeroVoicesShowcase() {
  const section = $('voices');
  const stage = $('hero-device-stage');
  if (!section || !stage) return;

  const pauseBtn = $('hero-showcase-pause-btn');
  const focusBtns = Array.from(section.querySelectorAll('[data-device-focus]'));
  const devices = DEVICE_KEYS.map((key) => stage.querySelector(`[data-device="${key}"]`)).filter(Boolean);
  const voiceListEl = $('hero-male-voice-chips');
  const scholarNameEl = $('hero-stage-scholar-name');
  const scholarChannelEl = $('hero-stage-scholar-channel');
  const scholarCounterEl = $('hero-stage-scholar-counter');
  const scholarLinkEl = $('hero-stage-scholar-link');
  const captionToggleBtns = Array.from(section.querySelectorAll('[data-caption-lang]'));

  const reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lowData = getSafeLowData();

  const state = {
    scholars: [],
    focusIdx: 0, // 0=laptop, 1=tablet, 2=phone
    scholarIdx: 0,
    captionLang: 'both', // 'both' | 'en' | 'bn'
    paused: reducedMotionMq.matches,
    inView: false,
    docHidden: document.hidden,
    embedActive: !reducedMotionMq.matches && !lowData && !new URLSearchParams(window.location.search).has('noembed'),
    orbitTimer: null,
    montageTimer: null,
    activeIframeDevice: null,
  };

  // Expose read-only inspection snapshot for QA/browser verification
  Object.defineProperty(window, '__darsvoiceHeroDebug', {
    configurable: true,
    get: () => ({
      focusIdx: state.focusIdx,
      focusDevice: DEVICE_KEYS[state.focusIdx],
      scholarIdx: state.scholarIdx,
      scholarName: state.scholars[state.scholarIdx]?.name || '',
      scholarCount: state.scholars.length,
      paused: state.paused,
      inView: state.inView,
      reducedMotion: reducedMotionMq.matches,
      embedActive: state.embedActive,
      mountedIframes: stage.querySelectorAll('iframe.dv-dev-iframe').length,
      lowData,
    }),
  });

  function clearIframeOnDevice(devEl) {
    if (!devEl) return;
    const old = devEl.querySelector('iframe.dv-dev-iframe');
    if (old) {
      old.removeAttribute('src');
      old.remove();
    }
    devEl.dataset.videoLive = 'false';
  }

  function clearAllIframes() {
    for (const d of devices) clearIframeOnDevice(d);
    state.activeIframeDevice = null;
  }

  function syncCaptionUi(scholar) {
    if (!scholar) return;
    const enText = scholar.previewEn || 'You can now follow authentic Islamic lectures in English or Bangla.';
    const bnText = scholar.previewBn || 'এখন বিশুদ্ধ ইসলামী দারস সরাসরি বাংলা বা ইংরেজিতে শুনুন।';

    for (const dev of devices) {
      const enEl = dev.querySelector('.dv-scr-en');
      const bnEl = dev.querySelector('.dv-scr-bn');
      const nameEl = dev.querySelector('.dv-scr-scholar');
      if (enEl) {
        enEl.textContent = enText;
        enEl.hidden = state.captionLang === 'bn';
      }
      if (bnEl) {
        bnEl.textContent = bnText;
        bnEl.hidden = state.captionLang === 'en';
      }
      if (nameEl) nameEl.textContent = scholar.arabicName || scholar.name;
    }

    if (scholarNameEl) scholarNameEl.textContent = scholar.name;
    if (scholarChannelEl) scholarChannelEl.textContent = `${scholar.channelName} (${scholar.channelHandle})`;
    if (scholarCounterEl && state.scholars.length > 0) {
      scholarCounterEl.textContent = `${String(state.scholarIdx + 1).padStart(2, '0')} / ${String(state.scholars.length).padStart(2, '0')}`;
    }
    if (scholarLinkEl && YT_ID_RE.test(scholar.youtubeVideoId || '')) {
      scholarLinkEl.href = `https://www.youtube.com/watch?v=${encodeURIComponent(scholar.youtubeVideoId)}`;
    }
  }

  function paintDeviceStill(devEl, scholar, offsetIdx = 0) {
    if (!devEl || !scholar) return;
    const slot = devEl.querySelector('.dv-scr-media');
    if (!slot) return;
    const layers = slot.querySelectorAll('img.dv-scr-still');
    const targetSrc = scholar.stillUrl || `https://i.ytimg.com/vi/${scholar.youtubeVideoId}/hqdefault.jpg`;
    const activeLayer = layers[0];
    const nextLayer = layers[1];
    if (!activeLayer || !nextLayer) return;

    const current = activeLayer.getAttribute('data-current-vid');
    if (current === scholar.youtubeVideoId) {
      activeLayer.style.objectPosition = scholar.stillPosition || '50% 22%';
      return;
    }

    // Crossfade cleanly over 320ms without flashing blank frames
    nextLayer.alt = `${scholar.name} — ${scholar.channelName}`;
    nextLayer.loading = state.inView ? 'eager' : 'lazy';
    nextLayer.dataset.currentVid = scholar.youtubeVideoId;
    nextLayer.style.objectPosition = scholar.stillPosition || '50% 22%';
    nextLayer.onload = () => {
      nextLayer.classList.add('is-shown');
      activeLayer.classList.remove('is-shown');
      // Swap roles by DOM order after fade completes
      slot.insertBefore(nextLayer, activeLayer);
    };
    nextLayer.src = targetSrc;
    // Also apply initial stillPosition when matching the first frame
    if (offsetIdx === 0) devEl.dataset.scholar = scholar.id;
  }

  function mountSpotlightEmbedIfAllowed() {
    if (!state.embedActive || !state.inView || state.docHidden || state.paused || state.scholars.length === 0) {
      clearAllIframes();
      return;
    }
    const fgDev = devices[state.focusIdx];
    const scholar = state.scholars[state.scholarIdx];
    if (!fgDev || !scholar || !YT_ID_RE.test(scholar.youtubeVideoId || '')) {
      clearAllIframes();
      return;
    }
    // Keep at most 1 muted iframe alive strictly on the spotlight foreground device
    if (state.activeIframeDevice && state.activeIframeDevice !== fgDev) {
      clearIframeOnDevice(state.activeIframeDevice);
    }
    const slot = fgDev.querySelector('.dv-scr-media');
    if (!slot) return;
    let iframe = fgDev.querySelector('iframe.dv-dev-iframe');
    const desiredVid = scholar.youtubeVideoId;
    if (iframe && iframe.dataset.vid === desiredVid) return;

    if (iframe) clearIframeOnDevice(fgDev);
    iframe = document.createElement('iframe');
    iframe.className = 'dv-dev-iframe';
    iframe.dataset.vid = desiredVid;
    iframe.title = `${scholar.name} — Official Lecture Excerpt (${scholar.channelHandle})`;
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
    iframe.loading = 'lazy';
    iframe.tabIndex = -1;
    iframe.setAttribute('aria-hidden', 'true');
    iframe.addEventListener('load', () => {
      // Delay briefly so YouTube frame paints before lifting the crisp still overlay
      setTimeout(() => {
        if (fgDev.contains(iframe) && !state.paused && state.inView && !state.docHidden) {
          fgDev.dataset.videoLive = 'true';
        }
      }, 650);
    });
    iframe.src = buildEmbedUrl(desiredVid, scholar.startSeconds || 30);
    slot.appendChild(iframe);
    state.activeIframeDevice = fgDev;
  }

  function applyScholarFrames() {
    if (state.scholars.length === 0) return;
    const n = state.scholars.length;
    const fgScholar = state.scholars[state.scholarIdx % n];
    const midScholar = state.scholars[(state.scholarIdx + 1) % n];
    const backScholar = state.scholars[(state.scholarIdx + 2) % n];

    // Assign spotlight scholar to foreground device and staggered scholars behind
    devices.forEach((dev, devIdx) => {
      const role = (devIdx - state.focusIdx + 3) % 3;
      const pick = role === 0 ? fgScholar : role === 1 ? midScholar : backScholar;
      paintDeviceStill(dev, pick, role);
    });
    syncCaptionUi(fgScholar);
    mountSpotlightEmbedIfAllowed();
  }

  function applyOrbitState(idx) {
    state.focusIdx = ((idx % 3) + 3) % 3;
    stage.dataset.focus = String(state.focusIdx);
    stage.dataset.paused = state.paused ? 'true' : 'false';
    for (const btn of focusBtns) {
      const bIdx = Number(btn.dataset.deviceFocus);
      btn.setAttribute('aria-pressed', bIdx === state.focusIdx ? 'true' : 'false');
    }
    applyScholarFrames();
  }

  function syncPauseBtn() {
    if (!pauseBtn) return;
    // WCAG 2.2.2 + Modern Web Guidance: change label without conflicting aria-pressed
    pauseBtn.textContent = state.paused ? 'Resume Showcase' : 'Pause Showcase';
    stage.dataset.paused = state.paused ? 'true' : 'false';
  }

  function stopTimers() {
    if (state.orbitTimer) { clearInterval(state.orbitTimer); state.orbitTimer = null; }
    if (state.montageTimer) { clearInterval(state.montageTimer); state.montageTimer = null; }
  }

  function startTimers() {
    stopTimers();
    if (state.paused || !state.inView || state.docHidden || reducedMotionMq.matches) return;
    state.orbitTimer = setInterval(() => {
      applyOrbitState(state.focusIdx + 1);
    }, ORBIT_INTERVAL_MS);
    state.montageTimer = setInterval(() => {
      if (state.scholars.length < 2) return;
      state.scholarIdx = (state.scholarIdx + 1) % state.scholars.length;
      applyScholarFrames();
    }, MONTAGE_INTERVAL_MS);
  }

  function updatePlaybackGate() {
    syncPauseBtn();
    if (state.paused || !state.inView || state.docHidden || reducedMotionMq.matches) {
      stopTimers();
      clearAllIframes();
    } else {
      applyScholarFrames();
      startTimers();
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
      const localVoices = Array.isArray(data?.voices)
        ? data.voices.filter((v) => v.gender === 'male' && v.bundledSampleUrl)
        : [];

      if (liveVoices.length === 0 && localVoices.length === 0) return;

      // Render compact live cloud male voice chips verified directly from /api/tts/voices
      voiceListEl.textContent = '';
      for (const v of liveVoices.slice(0, 6)) {
        const chip = document.createElement('span');
        chip.className = 'dv-voice-chip';
        const name = document.createElement('strong');
        name.textContent = String(v.voiceName || v.name || '').replace(/\s*\(Studio\)/i, '');
        const lang = document.createElement('span');
        lang.className = 'dv-voice-chip-lang';
        lang.textContent = 'EN · BN';
        chip.title = String(v.role || v.label || 'Verified male voice');
        chip.append(name, lang);
        voiceListEl.appendChild(chip);
      }
    } catch {}
  }

  // Wire controls
  pauseBtn?.addEventListener('click', () => {
    state.paused = !state.paused;
    updatePlaybackGate();
  });

  for (const btn of focusBtns) {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.deviceFocus);
      if (Number.isInteger(idx) && idx >= 0 && idx <= 2) {
        applyOrbitState(idx);
        if (!state.paused && state.inView && !state.docHidden) startTimers();
      }
    });
  }

  for (const cBtn of captionToggleBtns) {
    cBtn.addEventListener('click', () => {
      state.captionLang = cBtn.dataset.captionLang || 'both';
      for (const b of captionToggleBtns) b.setAttribute('aria-pressed', b === cBtn ? 'true' : 'false');
      syncCaptionUi(state.scholars[state.scholarIdx]);
    });
  }

  reducedMotionMq.addEventListener('change', (ev) => {
    state.paused = ev.matches;
    state.embedActive = !ev.matches && !lowData && !new URLSearchParams(window.location.search).has('noembed');
    updatePlaybackGate();
  });

  document.addEventListener('visibilitychange', () => {
    state.docHidden = document.hidden;
    updatePlaybackGate();
  });

  // Load verified scholar catalogue
  try {
    const res = await fetch('/data/hero-scholars.json', { cache: 'no-cache' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.scholars)) {
        state.scholars = data.scholars.filter((s) => YT_ID_RE.test(s.youtubeVideoId || ''));
      }
    }
  } catch {}

  applyOrbitState(0);
  syncPauseBtn();
  hydrateMaleVoices();

  // Pause timers and iframe embeds whenever section is outside the viewport
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          state.inView = entry.isIntersecting;
          updatePlaybackGate();
        }
      },
      { threshold: 0.16 }
    );
    io.observe(section);
  } else {
    state.inView = true;
    updatePlaybackGate();
  }
}

initHeroVoicesShowcase();
