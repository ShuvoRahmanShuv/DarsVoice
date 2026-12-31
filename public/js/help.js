/**
 * DarsVoice v2.6 — Searchable Help Centre.
 * Strictly createElement + textContent (zero innerHTML on article content).
 */

const $ = (id) => document.getElementById(id);

const els = {
  search: $('help-search'),
  status: $('help-status'),
  categories: $('help-categories'),
  list: $('help-article-list'),
  reader: $('help-article-reader'),
  themeBtn: $('theme-toggle-btn'),
  themeLbl: $('theme-toggle-label'),
};

const state = {
  categories: [],
  articles: [],
  activeCategory: 'all',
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

function filteredArticles() {
  const q = state.query.trim().toLowerCase();
  return state.articles
    .filter((a) => state.activeCategory === 'all' || a.category === state.activeCategory)
    .filter((a) => {
      if (!q) return true;
      const secText = (a.sections || [])
        .map((s) => `${s.heading || ''} ${(s.paragraphs || []).join(' ')} ${(s.list || []).join(' ')}`)
        .join(' ');
      const hay = [a.title, a.summary, ...(a.keywords || []), secText].join(' ').toLowerCase();
      return hay.includes(q);
    });
}

function renderCategories() {
  if (!els.categories) return;
  els.categories.textContent = '';

  const mkBtn = (id, label) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `help-cat-btn${state.activeCategory === id ? ' is-active' : ''}`;
    btn.textContent = label;
    btn.setAttribute('aria-pressed', state.activeCategory === id ? 'true' : 'false');
    btn.addEventListener('click', () => {
      state.activeCategory = id;
      renderCategories();
      renderListAndReader();
    });
    return btn;
  };

  els.categories.appendChild(mkBtn('all', `All Topics (${state.articles.length})`));
  for (const cat of state.categories) {
    els.categories.appendChild(mkBtn(cat.id, cat.label));
  }
}

function renderReader(article) {
  if (!els.reader) return;
  els.reader.textContent = '';
  if (!article) {
    const p = document.createElement('p');
    p.className = 'empty-note';
    p.textContent = 'No help articles match your search. Try another keyword or switch category to All Topics.';
    els.reader.appendChild(p);
    return;
  }

  const catObj = state.categories.find((c) => c.id === article.category);
  const badge = document.createElement('span');
  badge.className = 'pill pill-gold';
  badge.textContent = catObj ? catObj.label : article.category;

  const h2 = document.createElement('h2');
  h2.className = 'help-reader-title';
  h2.textContent = article.title;

  const sum = document.createElement('p');
  sum.className = 'field-hint';
  sum.style.fontSize = '0.95rem';
  sum.textContent = article.summary;

  els.reader.append(badge, h2, sum);

  for (const sec of article.sections || []) {
    if (sec.heading) {
      const h3 = document.createElement('h3');
      h3.className = 'help-sec-heading';
      h3.textContent = sec.heading;
      els.reader.appendChild(h3);
    }
    for (const para of sec.paragraphs || []) {
      const p = document.createElement('p');
      p.className = 'help-sec-para';
      p.textContent = para;
      els.reader.appendChild(p);
    }
    if (Array.isArray(sec.list) && sec.list.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'help-sec-list';
      for (const item of sec.list) {
        const li = document.createElement('li');
        li.textContent = item;
        ul.appendChild(li);
      }
      els.reader.appendChild(ul);
    }
  }

  const footer = document.createElement('div');
  footer.className = 'history-action-row';
  footer.style.marginTop = '1.25rem';
  if (article.relatedTutorialId) {
    const tLink = document.createElement('a');
    tLink.href = `/tutorials?id=${encodeURIComponent(article.relatedTutorialId)}`;
    tLink.className = 'btn btn-secondary btn-sm';
    tLink.textContent = 'View Related Tutorial';
    footer.appendChild(tLink);
  }
  const roomLink = document.createElement('a');
  roomLink.href = '/dars-room';
  roomLink.className = 'btn btn-gold btn-sm';
  roomLink.textContent = 'Open Dars Room →';
  footer.appendChild(roomLink);
  els.reader.appendChild(footer);
}

function renderListAndReader() {
  const items = filteredArticles();
  if (els.status) {
    els.status.textContent = `${items.length} article${items.length === 1 ? '' : 's'} found.`;
  }
  if (!els.list) return;
  els.list.textContent = '';

  if (items.length === 0) {
    state.selectedId = null;
    renderReader(null);
    return;
  }

  let selected = items.find((a) => a.id === state.selectedId);
  if (!selected) {
    selected = items[0];
    state.selectedId = selected.id;
  }
  renderReader(selected);

  for (const a of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'listitem';
    btn.className = `help-article-chip${a.id === selected.id ? ' is-selected' : ''}`;
    btn.setAttribute('aria-current', a.id === selected.id ? 'true' : 'false');
    const st = document.createElement('strong');
    st.textContent = a.title;
    const sp = document.createElement('span');
    sp.textContent = a.summary;
    btn.append(st, sp);
    btn.addEventListener('click', () => {
      state.selectedId = a.id;
      renderListAndReader();
    });
    els.list.appendChild(btn);
  }
}

async function init() {
  initTheme();
  try {
    const res = await fetch('/data/help-articles.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    state.articles = Array.isArray(data.articles) ? data.articles : [];

    const qArt = new URLSearchParams(window.location.search).get('article');
    if (qArt && state.articles.some((a) => a.id === qArt)) {
      state.selectedId = qArt;
    }

    renderCategories();
    renderListAndReader();
  } catch (err) {
    if (els.status) els.status.textContent = `Could not load help articles: ${err.message}`;
    if (els.reader) {
      els.reader.textContent = '';
      const p = document.createElement('p');
      p.className = 'empty-note';
      p.textContent = 'Failed to load help documentation. Please reload this page.';
      els.reader.appendChild(p);
    }
  }

  els.search?.addEventListener('input', () => {
    state.query = els.search.value || '';
    renderListAndReader();
  });
}

init();
