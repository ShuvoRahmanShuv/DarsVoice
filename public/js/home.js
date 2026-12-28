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

// 60fps Audio-Reactive Harmonic Orb & Spectrum Visualizer
function startOrbVisualizer() {
  if (!orbCanvas) return;
  const ctx = orbCanvas.getContext('2d');
  if (!ctx) return;
  const freq = new Uint8Array(128);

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

    if (!visualPaused) orbPhase += playing ? 0.045 : 0.014;
    const cx = w / 2;
    const cy = h / 2;

    // 3 concentric harmonic acoustic rings
    for (let r = 0; r < 3; r++) {
      const baseR = 54 + r * 24 + energy * (18 + r * 10);
      ctx.beginPath();
      const segs = 96;
      for (let i = 0; i <= segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const wave = visualPaused
          ? 0
          : Math.sin(ang * (3 + r) + orbPhase * (r % 2 === 0 ? 1 : -1.2)) * (2.5 + energy * 14);
        const px = cx + Math.cos(ang) * (baseR + wave);
        const py = cy + Math.sin(ang) * (baseR + wave);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = r === 0
        ? 'rgba(223, 184, 104, 0.42)'
        : r === 1
          ? 'rgba(30, 194, 131, 0.34)'
          : 'rgba(30, 194, 131, 0.16)';
      ctx.lineWidth = r === 0 ? 1.8 : 1.25;
      ctx.stroke();
    }

    // Symmetrical side spectrum bars reacting strictly to real audio
    const bars = 26;
    const barGap = (w - 130) / (bars * 2);
    for (let i = 0; i < bars; i++) {
      const val = playing ? freq[i * 2] / 255 : (visualPaused ? 0.08 : 0.1 + Math.sin(orbPhase + i * 0.4) * 0.06);
      const bh = Math.max(4, val * (h * 0.46));
      const y = cy - bh / 2;
      const color = i % 4 === 0 ? 'rgba(223, 184, 104, 0.72)' : 'rgba(30, 194, 131, 0.65)';
      ctx.fillStyle = color;
      ctx.fillRect(16 + i * barGap, y, Math.max(2, barGap * 0.52), bh);
      ctx.fillRect(w - 16 - (i + 1) * barGap, y, Math.max(2, barGap * 0.52), bh);
    }

    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
}

// Scroll-driven header polish & fallback IntersectionObserver reveal
function initScrollEffects() {
  const onScroll = () => {
    if (siteHeader) siteHeader.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const supportsNativeView =
    CSS.supports('(animation-timeline: view()) and (animation-range: entry)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!supportsNativeView && !reduced && 'IntersectionObserver' in window) {
    const items = document.querySelectorAll('.reveal-on-scroll');
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove('is-awaiting');
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    items.forEach((el) => {
      el.classList.add('is-awaiting');
      io.observe(el);
    });
  }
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

async function init() {
  applyTheme(getSavedTheme());
  if (orbMotionBtn) orbMotionBtn.textContent = visualPaused ? 'Resume Visual' : 'Pause Visual';
  syncSlider(seekSlider);
  startOrbVisualizer();
  initScrollEffects();
  try {
    const res = await fetch(`${window.DARSVOICE_API_BASE || ''}/api/demo/catalog`);
    if (res.ok) {
      catalog = await res.json();
      await applyTrack();
    }
  } catch {}
}

init();
