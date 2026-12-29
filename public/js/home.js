import { parseYouTubeInput } from './youtube-url.js';

const $ = (id) => document.getElementById(id);

const siteHeader = $('site-header');
const themeBtn = $('theme-toggle-btn');
const themeLabel = $('theme-toggle-label');
const mobileMenuBtn = $('mobile-menu-btn');
const mobileDrawer = $('mobile-drawer');

const heroForm = $('hero-composer-form');
const heroInput = $('hero-yt-input');
const heroError = $('hero-composer-error');
const heroLangChips = document.querySelectorAll('[data-hero-lang]');

const orbCanvas = $('hero-orb-canvas');
const orbMotionBtn = $('orb-motion-btn');
const abBtns = document.querySelectorAll('[data-home-track]');
const playBtn = $('home-demo-play');
const trackNameEl = $('home-demo-track-name');
const phraseEl = $('stage-phrase-text');
const curEl = $('home-demo-cur');
const durEl = $('home-demo-dur');
const seekSlider = $('home-demo-seek');

const voiceSampleBtns = document.querySelectorAll('[data-sample-url]');

const PASSAGES = {
  arabic: {
    text: 'فَإِنَّ أَعْظَمَ مَا أَمَرَ اللَّهُ بِهِ هُوَ التَّوْحِيدُ، وَهُوَ إِفْرَادُ اللَّهِ تَعَالَى بِالْعِبَادَةِ.',
    isAr: true,
    lang: 'ar',
    label: 'Original Classical Arabic Sample (Prerecorded)',
    fallbackUrl: '/demo/demo_arabic_tawheed.wav',
  },
  en: {
    text: '“Indeed, the greatest thing Allah has commanded is Tawheed — singling out Allah Almighty alone in worship.”',
    isAr: false,
    lang: 'en',
    label: 'English Male Narration — George (Prerecorded)',
    fallbackUrl: '/demo/demo_en_kokoro_george.wav',
  },
  bn: {
    text: '“নিশ্চয়ই আল্লাহ যে সবচেয়ে মহান বিষয়ের আদেশ দিয়েছেন তা হলো তাওহীদ — একমাত্র আল্লাহ তাআলার জন্য ইবাদতকে একনিষ্ঠ করা।”',
    isAr: false,
    lang: 'bn',
    label: 'বাংলা পুরুষ কণ্ঠ — ওমর (Prerecorded)',
    fallbackUrl: '/demo/demo_bn_libra_omar.wav',
  },
};

let heroTargetLang = 'en';
let catalog = null;
let activeTab = 'arabic';
let audioEl = null;
let analyserCtx = null;
let analyser = null;
let seeking = false;
let visualPaused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let orbPhase = 0;

let sampleAudio = null;
let activeSampleId = null;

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
  if (themeLabel) themeLabel.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
}

function syncSlider(slider) {
  if (!slider) return;
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 100;
  const pct = max > min ? ((Number(slider.value) - min) / (max - min)) * 100 : 0;
  slider.style.setProperty('--control-value', `${pct.toFixed(1)}%`);
}

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function stopSampleTile() {
  if (sampleAudio) {
    sampleAudio.pause();
    sampleAudio.currentTime = 0;
  }
  activeSampleId = null;
  document.querySelectorAll('.voice-tile').forEach((card) => {
    card.dataset.playing = 'false';
    const b = card.querySelector('.voice-tile-play');
    if (b) b.textContent = 'Play Sample';
  });
}

function ensureAudio() {
  if (audioEl) return;
  audioEl = new Audio();
  audioEl.preload = 'metadata';
  audioEl.addEventListener('loadedmetadata', () => {
    if (durEl) durEl.textContent = fmtClock(audioEl.duration);
  });
  audioEl.addEventListener('timeupdate', () => {
    if (!seeking && audioEl.duration > 0 && seekSlider) {
      const r = audioEl.currentTime / audioEl.duration;
      seekSlider.value = String(Math.round(r * 1000));
      syncSlider(seekSlider);
      if (curEl) curEl.textContent = fmtClock(audioEl.currentTime);
    }
  });
  audioEl.addEventListener('play', () => {
    if (!playBtn) return;
    playBtn.textContent = 'Pause';
    playBtn.dataset.playing = 'true';
    playBtn.setAttribute('aria-label', 'Pause lecture sample');
  });
  audioEl.addEventListener('pause', () => {
    if (!playBtn) return;
    playBtn.textContent = 'Play';
    playBtn.dataset.playing = 'false';
    playBtn.setAttribute('aria-label', 'Play lecture sample');
  });
  audioEl.addEventListener('ended', () => {
    if (!playBtn) return;
    playBtn.textContent = 'Play';
    playBtn.dataset.playing = 'false';
    playBtn.setAttribute('aria-label', 'Play lecture sample');
  });
}

function connectAnalyser() {
  if (analyser || !audioEl) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    analyserCtx = new AudioCtx();
    const src = analyserCtx.createMediaElementSource(audioEl);
    analyser = analyserCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    analyser.connect(analyserCtx.destination);
  } catch {}
}

function resolveTrack() {
  const p = PASSAGES[activeTab] || PASSAGES.arabic;
  if (!catalog) return { url: p.fallbackUrl, label: p.label, passage: p };
  if (activeTab === 'arabic') {
    return { url: catalog.originalAudioUrl || p.fallbackUrl, label: p.label, passage: p };
  }
  const list = activeTab === 'bn' ? catalog.bengaliTracks : catalog.englishTracks;
  const hit = list?.[0];
  return { url: hit?.url || p.fallbackUrl, label: hit?.label || p.label, passage: p };
}

async function applyTrack({ preserveProgress = false } = {}) {
  ensureAudio();
  const tr = resolveTrack();
  if (phraseEl) {
    phraseEl.textContent = tr.passage.text;
    phraseEl.lang = tr.passage.lang;
    phraseEl.dir = tr.passage.isAr ? 'rtl' : 'ltr';
    phraseEl.classList.toggle('ar-line', tr.passage.isAr);
  }
  if (trackNameEl) trackNameEl.textContent = tr.label;

  const prevRatio = preserveProgress && audioEl.duration > 0 ? audioEl.currentTime / audioEl.duration : 0;
  const wasPlaying = !audioEl.paused && !audioEl.ended;
  const abs = new URL(tr.url, window.location.origin).href;
  if (audioEl.src !== abs) {
    audioEl.src = tr.url;
    audioEl.load();
    if (preserveProgress && prevRatio > 0.01) {
      const onMeta = () => {
        if (audioEl.duration > 0) {
          audioEl.currentTime = Math.min(audioEl.duration - 0.2, prevRatio * audioEl.duration);
        }
        audioEl.removeEventListener('loadedmetadata', onMeta);
      };
      audioEl.addEventListener('loadedmetadata', onMeta);
    }
  }
  if (wasPlaying) {
    stopSampleTile();
    connectAnalyser();
    if (analyserCtx?.state === 'suspended') await analyserCtx.resume();
    audioEl.play().catch(() => {});
  }
}

// 60fps Luminous Multi-Ribbon Harmonic Waveform & Audio-Reactive Visualizer
function startOrbVisualizer() {
  if (!orbCanvas) return;
  const ctx = orbCanvas.getContext('2d');
  if (!ctx) return;
  const freq = new Uint8Array(128);

  const ribbons = [
    { amp: 24, freq: 0.014, speed: 1.0, phase: 0.0, width: 2.8, alpha: 0.85, color: '30, 194, 131' },
    { amp: 32, freq: 0.011, speed: -0.78, phase: 1.4, width: 2.2, alpha: 0.72, color: '223, 184, 104' },
    { amp: 18, freq: 0.021, speed: 1.35, phase: 2.9, width: 1.7, alpha: 0.56, color: '96, 232, 179' },
    { amp: 28, freq: 0.0085, speed: -0.52, phase: 4.1, width: 1.5, alpha: 0.42, color: '223, 184, 104' },
    { amp: 14, freq: 0.027, speed: 1.72, phase: 5.2, width: 1.2, alpha: 0.34, color: '30, 194, 131' },
  ];

  const render = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = orbCanvas.clientWidth || 520;
    const h = orbCanvas.clientHeight || 240;
    if (orbCanvas.width !== Math.round(w * dpr) || orbCanvas.height !== Math.round(h * dpr)) {
      orbCanvas.width = Math.round(w * dpr);
      orbCanvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const playing = Boolean(audioEl && !audioEl.paused && !audioEl.ended && analyser);
    let energy = 0;
    if (playing) {
      analyser.getByteFrequencyData(freq);
      let sum = 0;
      for (let i = 0; i < 48; i++) sum += freq[i];
      energy = sum / (48 * 255);
    }

    if (!visualPaused) orbPhase += playing ? 0.055 : 0.026;
    const cx = w / 2;
    const cy = h / 2;

    // Luminous breathing ambient halo behind center play button
    const glowR = 82 + Math.sin(orbPhase * 0.9) * 14 + energy * 44;
    const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, glowR);
    glow.addColorStop(0, playing ? 'rgba(30, 194, 131, 0.36)' : 'rgba(223, 184, 104, 0.24)');
    glow.addColorStop(0.55, 'rgba(30, 194, 131, 0.10)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // 5 living multi-ribbon harmonic waveforms spanning the full acoustic arena
    ctx.save();
    for (const r of ribbons) {
      ctx.beginPath();
      const dynamicAmp = r.amp * (visualPaused ? 0.35 : 1 + energy * 1.45);
      for (let x = 0; x <= w; x += 4) {
        const edgeEnv = Math.sin((x / w) * Math.PI); // Smooth tapered ends
        const fftBoost = playing ? (freq[Math.min(120, Math.floor((x / w) * 64))] / 255) * 26 : 0;
        const y =
          cy +
          Math.sin(x * r.freq + orbPhase * r.speed + r.phase) *
            (dynamicAmp + fftBoost) *
            Math.pow(edgeEnv, 0.72) +
          Math.cos(x * (r.freq * 1.9) - orbPhase * r.speed * 0.65) * (6 * edgeEnv);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${r.color}, ${r.alpha})`;
      ctx.lineWidth = r.width;
      ctx.shadowColor = `rgba(${r.color}, 0.55)`;
      ctx.shadowBlur = playing ? 16 : 9;
      ctx.stroke();
    }
    ctx.restore();

    // 2 subtle orbiting harmonic rings around play button
    for (let ring = 0; ring < 2; ring++) {
      const baseR = 52 + ring * 20 + Math.sin(orbPhase + ring) * 4 + energy * (14 + ring * 8);
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const ang = (i / 72) * Math.PI * 2;
        const mod = visualPaused ? 0 : Math.sin(ang * (3 + ring) + orbPhase * (ring === 0 ? 1.4 : -1.1)) * (3 + energy * 10);
        const px = cx + Math.cos(ang) * (baseR + mod);
        const py = cy + Math.sin(ang) * (baseR + mod);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = ring === 0 ? 'rgba(223, 184, 104, 0.5)' : 'rgba(30, 194, 131, 0.38)';
      ctx.lineWidth = ring === 0 ? 1.6 : 1.2;
      ctx.stroke();
    }

    // Symmetrical outer acoustic spectrum bars (always subtly breathing, FFT reactive on Play)
    const bars = 20;
    const span = Math.max(40, (w - 190) / 2);
    const step = span / bars;
    for (let i = 0; i < bars; i++) {
      const val = playing
        ? Math.max(0.08, freq[i * 2] / 255)
        : (visualPaused ? 0.08 : 0.14 + Math.abs(Math.sin(orbPhase * 1.15 + i * 0.48)) * 0.22);
      const bh = Math.max(4, val * (h * 0.44));
      const y = cy - bh / 2;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(223, 184, 104, 0.68)' : 'rgba(30, 194, 131, 0.6)';
      ctx.fillRect(14 + i * step, y, Math.max(2, step * 0.48), bh);
      ctx.fillRect(w - 14 - (i + 1) * step, y, Math.max(2, step * 0.48), bh);
    }

    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
}

// Scroll-driven header polish (reveals & parallax handled by shared motion.js)
function initScrollEffects() {
  const onScroll = () => {
    if (siteHeader) siteHeader.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

// Wire Controls
themeBtn?.addEventListener('click', () => {
  const order = ['dark', 'light', 'system'];
  const cur = getSavedTheme();
  applyTheme(order[(order.indexOf(cur) + 1) % order.length]);
});

mobileMenuBtn?.addEventListener('click', () => {
  const open = mobileDrawer?.classList.toggle('is-open');
  mobileMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
});
mobileDrawer?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    mobileDrawer.classList.remove('is-open');
    mobileMenuBtn?.setAttribute('aria-expanded', 'false');
  });
});

orbMotionBtn?.addEventListener('click', () => {
  visualPaused = !visualPaused;
  orbMotionBtn.textContent = visualPaused ? 'Resume Visual' : 'Pause Visual';
});

heroLangChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    heroTargetLang = chip.dataset.heroLang || 'en';
    heroLangChips.forEach((c) => c.setAttribute('aria-pressed', c === chip ? 'true' : 'false'));
  });
});

heroForm?.addEventListener('submit', (ev) => {
  ev.preventDefault();
  if (heroError) heroError.hidden = true;
  const raw = heroInput?.value.trim() || '';
  if (!raw) {
    window.location.href = `/dars-room?lang=${encodeURIComponent(heroTargetLang)}`;
    return;
  }
  const parsed = parseYouTubeInput(raw);
  if (parsed.ok && parsed.kind === 'video') {
    window.location.href = `/dars-room?v=${encodeURIComponent(parsed.videoId)}&lang=${encodeURIComponent(heroTargetLang)}&autostart=1`;
    return;
  }
  if (parsed.ok && parsed.kind === 'channel') {
    window.open(parsed.streamsUrl, '_blank', 'noopener,noreferrer');
    return;
  }
  if (heroError) {
    heroError.textContent = parsed.error || 'Paste a valid YouTube lecture URL.';
    heroError.hidden = false;
  }
});

abBtns.forEach((btn) => {
  btn.addEventListener('click', async () => {
    activeTab = btn.dataset.homeTrack || 'arabic';
    abBtns.forEach((b) => b.setAttribute('aria-selected', b === btn ? 'true' : 'false'));
    await applyTrack({ preserveProgress: true });
  });
});

playBtn?.addEventListener('click', async () => {
  stopSampleTile();
  ensureAudio();
  if (!audioEl.src) await applyTrack();
  connectAnalyser();
  if (analyserCtx?.state === 'suspended') await analyserCtx.resume();
  if (audioEl.paused) await audioEl.play().catch(() => {});
  else audioEl.pause();
});

seekSlider?.addEventListener('input', () => {
  seeking = true;
  if (audioEl?.duration > 0 && curEl) {
    curEl.textContent = fmtClock((Number(seekSlider.value) / 1000) * audioEl.duration);
  }
  syncSlider(seekSlider);
});
seekSlider?.addEventListener('change', () => {
  if (audioEl?.duration > 0) {
    audioEl.currentTime = (Number(seekSlider.value) / 1000) * audioEl.duration;
  }
  seeking = false;
});

voiceSampleBtns.forEach((btn) => {
  btn.addEventListener('click', async () => {
    const id = btn.dataset.sampleId;
    const url = btn.dataset.sampleUrl;
    if (!url) return;
    if (audioEl && !audioEl.paused) audioEl.pause();
    if (activeSampleId === id && sampleAudio && !sampleAudio.paused) {
      stopSampleTile();
      return;
    }
    stopSampleTile();
    if (!sampleAudio) {
      sampleAudio = new Audio();
      sampleAudio.addEventListener('ended', stopSampleTile);
    }
    activeSampleId = id;
    sampleAudio.src = url;
    const card = btn.closest('.voice-tile');
    if (card) card.dataset.playing = 'true';
    btn.textContent = 'Stop Sample';
    await sampleAudio.play().catch(() => stopSampleTile());
  });
});

function fmtMegabytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function wireDownloadButtons() {
  document.querySelectorAll('[data-dl-feedback-target]').forEach((link) => {
    link.addEventListener('click', () => {
      const targetId = link.getAttribute('data-dl-feedback-target');
      const label = link.getAttribute('data-dl-label') || 'installer';
      const el = targetId ? $(targetId) : null;
      if (!el) return;
      el.textContent = `Starting download: ${label}...`;
      setTimeout(() => {
        if (el.textContent === `Starting download: ${label}...`) {
          el.textContent = `Download requested (${label}). Check your browser downloads.`;
        }
      }, 2800);
    });
  });
}

async function hydrateLatestRelease() {
  const setText = (id, val) => { const el = $(id); if (el && val) el.textContent = val; };
  try {
    const res = await fetch('https://api.github.com/repos/ShuvoRahmanShuv/DarsVoice/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const rel = await res.json();
      const tag = rel?.tag_name;
      const assets = Array.isArray(rel?.assets) ? rel.assets : [];
      const findAsset = (name) => assets.find((a) => a.name === name);
      const apk = findAsset('DarsVoice-Android.apk');
      const exe = findAsset('DarsVoice-Windows-Setup.exe');
      const msi = findAsset('DarsVoice-Windows.msi');
      if (tag) { setText('dl-android-ver', tag); setText('dl-win-ver', tag); }
      if (apk?.size) setText('dl-android-size', `${fmtMegabytes(apk.size)} APK`);
      if (exe?.size) setText('dl-win-exe-size', `${fmtMegabytes(exe.size)} EXE`);
      if (msi?.size) setText('dl-win-msi-size', `${fmtMegabytes(msi.size)} MSI`);
      return;
    }
  } catch {}
  try {
    const metaRes = await fetch('/release-meta.json');
    if (metaRes.ok) {
      const m = await metaRes.json();
      if (m?.version) { setText('dl-android-ver', m.version); setText('dl-win-ver', m.version); }
      if (m?.android?.sizeLabel) setText('dl-android-size', `${m.android.sizeLabel} APK`);
      if (m?.windowsExe?.sizeLabel) setText('dl-win-exe-size', `${m.windowsExe.sizeLabel} EXE`);
      if (m?.windowsMsi?.sizeLabel) setText('dl-win-msi-size', `${m.windowsMsi.sizeLabel} MSI`);
    }
  } catch {}
}

async function init() {
  applyTheme(getSavedTheme());
  if (orbMotionBtn) orbMotionBtn.textContent = visualPaused ? 'Resume Visual' : 'Pause Visual';
  syncSlider(seekSlider);
  startOrbVisualizer();
  initScrollEffects();
  wireDownloadButtons();
  hydrateLatestRelease();
  try {
    const res = await fetch(`${window.DARSVOICE_API_BASE || ''}/api/demo/catalog`);
    if (res.ok) {
      catalog = await res.json();
      await applyTrack();
    }
  } catch {}
}

init();
