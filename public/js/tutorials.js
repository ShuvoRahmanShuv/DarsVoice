/**
 * DarsVoice v2.6 — Tutorial Videos Catalogue & Walkthrough Stage.
 *
 * Honesty & XSS invariants:
 * - Embeds YouTube ONLY when a catalogue entry has `status === 'published'` and a
 *   valid 11-character `youtubeVideoId`. Pending entries honestly show a
 *   "Pending Publication" stage with full written walkthrough steps.
 * - Strictly createElement + textContent (zero innerHTML on catalogue strings).
 */

const $ = (id) => document.getElementById(id);
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

const els = {
  search: $('tutorial-search'),
  level: $('tutorial-level-filter'),
  categories: $('tutorial-categories'),
  status: $('tutorial-status'),
  stage: $('tutorial-stage'),
  list: $('tutorial-list'),
  themeBtn: $('theme-toggle-btn'),
  themeLbl: $('theme-toggle-label'),
};

const state = {
  categories: [],
  tutorials: [],
  playlistUrl: null,
  activeCategory: 'all',
  activeLevel: 'all',
  query: '',
  selectedId: null,
};

function initTheme() {
  const apply = (pref) => {
    const mode = pref === 'light' || pref === 'system' ? pref : 'dark';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = mode === 'system' ? 'light dark' : mode;
    try { localStorage.setItem('darsvoice-theme-v11', mode); } catch {}
    if (els.themeLbl) els.themeLbl.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
  };
  let saved = 'dark';
  try { saved = localStorage.getItem('darsvoice-theme-v11') || 'dark'; } catch {}
  apply(saved);
  els.themeBtn?.addEventListener('click', () => {
    const order = ['dark', 'light', 'system'];
    let cur = 'dark';
    try { cur = localStorage.getItem('darsvoice-theme-v11') || 'dark'; } catch {}
    apply(order[(order.indexOf(cur) + 1) % order.length]);
  });
}

function filteredTutorials() {
  const q = state.query.trim().toLowerCase();
  return state.tutorials
    .filter((t) => state.activeCategory === 'all' || t.category === state.activeCategory)
    .filter((t) => state.activeLevel === 'all' || t.level === state.activeLevel)
    .filter((t) => {
      if (!q) return true;
      const hay = [t.title, t.description, ...(t.tags || []), ...(t.steps || [])].join(' ').toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

function renderCategories() {
  if (!els.categories) return;
  els.categories.textContent = '';
  for (const cat of state.categories) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-pill';
    btn.textContent = cat.label;
    btn.setAttribute('aria-pressed', state.activeCategory === cat.id ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.activeCategory = cat.id;
      renderCategories();
      renderListAndStage();
    });
    els.categories.appendChild(btn);
  }
}

function renderStage(tutorial) {
  if (!els.stage) return;
  els.stage.textContent = '';
  if (!tutorial) {
    const p = document.createElement('p');
    p.className = 'empty-note';
    p.textContent = 'No tutorials match your current search or filter. Clear filters to view the full beginner-to-advanced sequence.';
    els.stage.appendChild(p);
    return;
  }

  const head = document.createElement('div');
  head.className = 'tutorial-stage-meta';
  const lvl = document.createElement('span');
  lvl.className = 'pill pill-gold';
  lvl.textContent = `${String(tutorial.level || 'beginner').toUpperCase()} · #${tutorial.order}`;
  const dur = document.createElement('span');
  dur.className = 'pill pill-state';
  dur.textContent = tutorial.durationLabel || 'Walkthrough';
  head.append(lvl, dur);

  const title = document.createElement('h2');
  title.className = 'tutorial-stage-title';
  title.textContent = tutorial.title;

  const desc = document.createElement('p');
  desc.className = 'field-hint';
  desc.style.margin = '0.25rem 0 1rem';
  desc.textContent = tutorial.description;

  const playerBox = document.createElement('div');
  playerBox.className = 'tutorial-video-box';
  const validYt = tutorial.status === 'published' && typeof tutorial.youtubeVideoId === 'string' && YT_ID_RE.test(tutorial.youtubeVideoId);

  if (validYt) {
    const loading = document.createElement('p');
    loading.className = 'tutorial-loading-msg';
    loading.textContent = 'Loading embedded YouTube tutorial...';
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(tutorial.youtubeVideoId)}?rel=0`;
    iframe.title = tutorial.title;
    iframe.allow = 'accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    iframe.loading = 'lazy';
    iframe.className = 'tutorial-iframe';
    iframe.addEventListener('load', () => { loading.hidden = true; });
    iframe.addEventListener('error', () => {
      loading.textContent = 'Could not load embedded video. Open directly on YouTube below.';
    });
    playerBox.append(loading, iframe);
  } else {
    const notice = document.createElement('div');
    notice.className = 'tutorial-pending-box';
    const badge = document.createElement('span');
    badge.className = 'pill pill-state';
    badge.textContent = 'Official Video Pending Publication';
    const msg = document.createElement('p');
    msg.textContent = 'No official DarsVoice tutorial video has been published for this topic yet. Follow the verified step-by-step guide below or launch the feature directly inside Dars Room.';
    notice.append(badge, msg);
    playerBox.appendChild(notice);
  }

  const stepsHeading = document.createElement('h3');
  stepsHeading.className = 'mini-kicker';
  stepsHeading.style.margin = '1.1rem 0 0.45rem';
  stepsHeading.textContent = 'Step-by-Step Walkthrough';

  const ol = document.createElement('ol');
  ol.className = 'tutorial-steps-list';
  for (const step of tutorial.steps || []) {
    const li = document.createElement('li');
    li.textContent = step;
    ol.appendChild(li);
  }

  const ctas = document.createElement('div');
  ctas.className = 'history-action-row';
  ctas.style.marginTop = '1rem';
  if (tutorial.studioLink) {
    const a = document.createElement('a');
    a.href = tutorial.studioLink;
    a.className = 'btn btn-gold btn-sm';
    a.textContent = `${tutorial.studioCtaLabel || 'Open in Studio'} →`;
    ctas.appendChild(a);
  }
  if (tutorial.relatedHelpId) {
    const h = document.createElement('a');
    h.href = `/help?article=${encodeURIComponent(tutorial.relatedHelpId)}`;
    h.className = 'btn btn-secondary btn-sm';
    h.textContent = 'Read Help Article';
    ctas.appendChild(h);
  }
  if (validYt) {
    const yt = document.createElement('a');
    yt.href = `https://www.youtube.com/watch?v=${encodeURIComponent(tutorial.youtubeVideoId)}`;
    yt.target = '_blank';
    yt.rel = 'noopener noreferrer';
    yt.className = 'btn btn-ghost btn-sm';
    yt.textContent = 'Open on YouTube ↗';
    ctas.appendChild(yt);
  }
  if (state.playlistUrl && /^https:\/\/www\.youtube\.com\/playlist\?list=[A-Za-z0-9_-]+$/.test(state.playlistUrl)) {
    const pl = document.createElement('a');
    pl.href = state.playlistUrl;
    pl.target = '_blank';
    pl.rel = 'noopener noreferrer';
    pl.className = 'btn btn-ghost btn-sm';
    pl.textContent = 'Full Playlist ↗';
    ctas.appendChild(pl);
  }

  els.stage.append(head, title, desc, playerBox, stepsHeading, ol, ctas);
}

function renderListAndStage() {
  const items = filteredTutorials();
  if (els.status) {
    els.status.textContent = `${items.length} tutorial${items.length === 1 ? '' : 's'} shown (ordered beginner → advanced).`;
  }
  if (!els.list) return;
  els.list.textContent = '';

  if (items.length === 0) {
    state.selectedId = null;
    renderStage(null);
    return;
  }

  let selected = items.find((t) => t.id === state.selectedId);
  if (!selected) {
    selected = items[0];
    state.selectedId = selected.id;
  }
  renderStage(selected);

  for (const t of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'listitem';
    btn.className = `tutorial-card${t.id === selected.id ? ' is-selected' : ''}`;
    btn.setAttribute('aria-current', t.id === selected.id ? 'true' : 'false');

    const top = document.createElement('div');
    top.className = 'history-item-top';
    const num = document.createElement('span');
    num.className = 'mini-label num-val';
    num.textContent = `${String(t.order).padStart(2, '0')} · ${t.level}`;
    const st = document.createElement('span');
    st.className = 'pill pill-state';
    st.textContent = t.status === 'published' && YT_ID_RE.test(t.youtubeVideoId || '') ? 'Video' : 'Guide (Video Pending)';
    top.append(num, st);

    const h = document.createElement('strong');
    h.textContent = t.title;
    const p = document.createElement('p');
    p.className = 'history-item-preview';
    p.textContent = t.description;

    btn.append(top, h, p);
    btn.addEventListener('click', () => {
      state.selectedId = t.id;
      renderListAndStage();
      els.stage?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    els.list.appendChild(btn);
  }
}

async function init() {
  initTheme();
  try {
    const res = await fetch('/data/tutorials.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    state.tutorials = Array.isArray(data.tutorials) ? data.tutorials : [];
    state.playlistUrl = typeof data.playlistUrl === 'string' ? data.playlistUrl : null;

    const qId = new URLSearchParams(window.location.search).get('id');
    if (qId && state.tutorials.some((t) => t.id === qId)) {
      state.selectedId = qId;
    }

    renderCategories();
    renderListAndStage();
  } catch (err) {
    if (els.status) els.status.textContent = `Could not load tutorial catalogue: ${err.message}`;
    if (els.stage) {
      els.stage.textContent = '';
      const p = document.createElement('p');
      p.className = 'empty-note';
      p.textContent = 'Failed to load tutorials. Please reload this page or visit the Help Centre.';
      els.stage.appendChild(p);
    }
  }

  els.search?.addEventListener('input', () => {
    state.query = els.search.value || '';
    renderListAndStage();
  });
  els.level?.addEventListener('change', () => {
    state.activeLevel = els.level.value || 'all';
    renderListAndStage();
  });
}

init();
