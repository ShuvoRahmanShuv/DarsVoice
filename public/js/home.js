const $ = (id) => document.getElementById(id);

const themeBtn = $('theme-toggle-btn');
const themeLabel = $('theme-toggle-label');
const abBtns = document.querySelectorAll('[data-home-track]');
const variantSelect = $('home-demo-variant');
const playBtn = $('home-demo-play');
const trackNameEl = $('home-demo-track-name');
const curEl = $('home-demo-cur');
const durEl = $('home-demo-dur');
const seekSlider = $('home-demo-seek');
const volSlider = $('home-demo-vol');
const waveCanvas = $('demo-waveform-canvas');
const metaMode = $('home-meta-mode');
const metaEngine = $('home-meta-engine');
const metaVoice = $('home-meta-voice');
const metaLicense = $('home-meta-license');

let catalog = null;
let activeTab = 'arabic';
let audioEl = null;
let analyserCtx = null;
let analyser = null;
let seeking = false;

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
  try {
    localStorage.setItem('darsvoice-theme-v11', mode);
  } catch {}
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

function drawWaveformLoop() {
  const freq = new Uint8Array(128);
  const frame = () => {
    if (waveCanvas) {
      const ctx = waveCanvas.getContext('2d');
      if (ctx) {
        const { width, height } = waveCanvas;
        ctx.clearRect(0, 0, width, height);
        const playing = Boolean(audioEl && !audioEl.paused && !audioEl.ended && analyser);
        if (playing) {
          analyser.getByteFrequencyData(freq);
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
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function ensureAudio() {
  if (audioEl) return;
  audioEl = new Audio();
  audioEl.preload = 'metadata';
  audioEl.volume = Number(volSlider.value) / 100;
  audioEl.addEventListener('loadedmetadata', () => {
    durEl.textContent = fmtClock(audioEl.duration);
  });
  audioEl.addEventListener('timeupdate', () => {
    if (!seeking && audioEl.duration > 0) {
      const r = audioEl.currentTime / audioEl.duration;
      seekSlider.value = String(Math.round(r * 1000));
      syncSlider(seekSlider);
      curEl.textContent = fmtClock(audioEl.currentTime);
    }
  });
  audioEl.addEventListener('play', () => { playBtn.textContent = 'Pause'; });
  audioEl.addEventListener('pause', () => { playBtn.textContent = 'Play'; });
  audioEl.addEventListener('ended', () => { playBtn.textContent = 'Play'; });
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

function populateVariants() {
  if (!catalog) return;
  variantSelect.innerHTML = '';
  if (activeTab === 'arabic') {
    const opt = document.createElement('option');
    opt.value = 'orig_ar';
    opt.textContent = 'Original Classical Arabic (Male, 43.8s)';
    variantSelect.appendChild(opt);
    variantSelect.disabled = true;
    return;
  }
  variantSelect.disabled = false;
  const list = activeTab === 'bn' ? catalog.bengaliTracks : catalog.englishTracks;
  for (const t of list) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.label;
    variantSelect.appendChild(opt);
  }
}

function getSelectedTrack() {
  if (!catalog) return null;
  if (activeTab === 'arabic') {
    return {
      url: catalog.originalAudioUrl,
      label: 'Original Classical Arabic Lecture Sample',
      mode: 'Prerecorded Verified Source',
      engine: 'Classical Arabic Sample (24 kHz)',
      voice: 'Male Scholar Sample',
      license: 'Redistributable Demo',
    };
  }
  const list = activeTab === 'bn' ? catalog.bengaliTracks : catalog.englishTracks;
  const hit = list.find((t) => t.id === variantSelect.value) || list[0];
  return hit ? { ...hit, voice: 'Verified Male Narrator' } : null;
}

async function applyTrack({ preserveProgress = false } = {}) {
  ensureAudio();
  const tr = getSelectedTrack();
  if (!tr?.url) return;
  const prevRatio = preserveProgress && audioEl.duration > 0 ? audioEl.currentTime / audioEl.duration : 0;
  const wasPlaying = !audioEl.paused && !audioEl.ended;

  trackNameEl.textContent = tr.label;
  metaMode.textContent = tr.mode;
  metaEngine.textContent = tr.engine;
  metaVoice.textContent = tr.voice;
  metaLicense.textContent = tr.license;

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
    connectAnalyser();
    if (analyserCtx?.state === 'suspended') await analyserCtx.resume();
    audioEl.play().catch(() => {});
  }
}

// Chapter rail scroll spy
function initChapterRail() {
  const links = Array.from(document.querySelectorAll('.rail-link'));
  const sections = links.map((l) => document.getElementById(l.dataset.rail)).filter(Boolean);
  if (!sections.length || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          for (const l of links) {
            l.classList.toggle('active', l.dataset.rail === entry.target.id);
          }
        }
      }
    },
    { rootMargin: '-30% 0px -55% 0px' }
  );
  for (const s of sections) io.observe(s);
}

themeBtn?.addEventListener('click', () => {
  const order = ['dark', 'light', 'system'];
  const cur = getSavedTheme();
  applyTheme(order[(order.indexOf(cur) + 1) % order.length]);
});

for (const btn of abBtns) {
  btn.addEventListener('click', async () => {
    activeTab = btn.dataset.homeTrack;
    for (const b of abBtns) b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    populateVariants();
    await applyTrack({ preserveProgress: true });
  });
}

variantSelect?.addEventListener('change', () => applyTrack({ preserveProgress: true }));

playBtn?.addEventListener('click', async () => {
  ensureAudio();
  if (!audioEl.src) await applyTrack();
  connectAnalyser();
  if (analyserCtx?.state === 'suspended') await analyserCtx.resume();
  if (audioEl.paused) await audioEl.play();
  else audioEl.pause();
});

seekSlider?.addEventListener('input', () => {
  seeking = true;
  if (audioEl?.duration > 0) {
    curEl.textContent = fmtClock((Number(seekSlider.value) / 1000) * audioEl.duration);
    syncSlider(seekSlider);
  }
});
seekSlider?.addEventListener('change', () => {
  if (audioEl?.duration > 0) {
    audioEl.currentTime = (Number(seekSlider.value) / 1000) * audioEl.duration;
  }
  seeking = false;
});
volSlider?.addEventListener('input', () => {
  syncSlider(volSlider);
  if (audioEl) audioEl.volume = Number(volSlider.value) / 100;
});

async function init() {
  applyTheme(getSavedTheme());
  syncSlider(seekSlider);
  syncSlider(volSlider);
  drawWaveformLoop();
  initChapterRail();
  try {
    const res = await fetch(`${window.DARSVOICE_API_BASE || ''}/api/demo/catalog`);
    if (res.ok) {
      catalog = await res.json();
      populateVariants();
      await applyTrack();
    }
  } catch {}
}

init();
