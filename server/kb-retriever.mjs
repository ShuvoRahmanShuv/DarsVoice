/**
 * Zero-dependency Stage 2 Selective Islamic Knowledge Base Retriever (JavaScript / ESM).
 * Mirrors research/kb_retriever.py for direct use in Node.js server & Cloudflare Workers/D1.
 */

import fs from 'node:fs';
import path from 'node:path';

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const NON_WORD_RE = /[^\u0621-\u064A0-9A-Za-z\s]+/g;

export function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(NON_WORD_RE, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function stripArabicPrefix(token) {
  for (const pref of ['وال', 'فال', 'بال', 'كال', 'لل', 'ال']) {
    if (token.startsWith(pref) && token.length > pref.length + 2) {
      return token.slice(pref.length);
    }
  }
  if (token.length > 4 && 'وفبلك'.includes(token[0])) {
    return token.slice(1);
  }
  return token;
}

export function tokenizeArabic(text) {
  const norm = normalizeArabic(text);
  if (!norm) return [];
  const out = [];
  for (const tok of norm.split(' ')) {
    out.push(tok);
    const stem = stripArabicPrefix(tok);
    if (stem !== tok) out.push(stem);
  }
  return out;
}

export class IslamicKBRetriever {
  constructor(kbDir) {
    this.kbDir = kbDir;
    this.glossary = JSON.parse(fs.readFileSync(path.join(kbDir, 'glossary.json'), 'utf8')).entries;
    this.scholars = JSON.parse(fs.readFileSync(path.join(kbDir, 'scholars.json'), 'utf8')).scholars;
    this.books = JSON.parse(fs.readFileSync(path.join(kbDir, 'books.json'), 'utf8')).books;
    this.rules = JSON.parse(fs.readFileSync(path.join(kbDir, 'quran-hadith-rules.json'), 'utf8')).rules;

    this.documents = [];
    this.idf = new Map();
    this._buildIndex();
  }

  _buildIndex() {
    for (const entry of this.glossary) {
      this.documents.push({
        kind: 'term',
        id: entry.id,
        phrases: [normalizeArabic(entry.arabic)].filter(Boolean),
        tokens: new Set(tokenizeArabic(entry.arabic)),
        payload: entry,
      });
    }
    for (const scholar of this.scholars) {
      const tokens = new Set();
      const phrases = [];
      for (const name of scholar.arabic_names) {
        const norm = normalizeArabic(name);
        if (norm) phrases.push(norm);
        for (const t of tokenizeArabic(name)) tokens.add(t);
      }
      this.documents.push({ kind: 'scholar', id: scholar.id, phrases, tokens, payload: scholar });
    }
    for (const book of this.books) {
      this.documents.push({
        kind: 'book',
        id: book.id,
        phrases: [normalizeArabic(book.arabic_title)].filter(Boolean),
        tokens: new Set(tokenizeArabic(book.arabic_title)),
        payload: book,
      });
    }

    const df = new Map();
    for (const doc of this.documents) {
      for (const tok of doc.tokens) {
        df.set(tok, (df.get(tok) || 0) + 1);
      }
    }
    const n = Math.max(1, this.documents.length);
    for (const [tok, freq] of df.entries()) {
      this.idf.set(tok, Math.log((n + 1) / (freq + 1)) + 1.0);
    }
  }

  /**
   * Identifies the actual classical/contemporary source book being taught from a lecture title
   * or Arabic excerpt. Explicitly marks `{ identified: false }` when no source book matches.
   */
  identifySourceBook(titleOrText) {
    const norm = normalizeArabic(titleOrText);
    const low = String(titleOrText || '').toLowerCase();
    if (!norm && !low) return { identified: false, book: null };

    for (const book of this.books) {
      const arNorm = normalizeArabic(book.arabic_title);
      const enLow = String(book.english_title || '').toLowerCase();
      const trLow = String(book.transliteration || '').toLowerCase();
      if (
        (arNorm.length >= 6 && norm.includes(arNorm)) ||
        (trLow.length >= 8 && low.includes(trLow.split('(')[0].trim())) ||
        (enLow.length >= 10 && low.includes(enLow.split('(')[0].trim()))
      ) {
        return { identified: true, book };
      }
    }
    // Check shorter common Arabic titles (e.g., كتاب التوحيد, الأصول الثلاثة, العقيدة الواسطية)
    const shortAliases = [
      ['كتاب التوحيد', 'kitab_al_tawheed'],
      ['الاصول الثلاثه', 'al_usool_al_thalatha'],
      ['القواعد الاربع', 'al_qawaid_al_arba'],
      ['كشف الشبهات', 'kashf_al_shubuhat'],
      ['نواقض الاسلام', 'nawaqid_al_islam'],
      ['العقيده الواسطيه', 'al_aqidah_al_wasitiyyah'],
      ['الفتوى الحمويه', 'al_hamawiyyah'],
      ['التدمريه', 'at_tadmuriyyah'],
      ['لمعه الاعتقاد', 'lumat_al_itiqad'],
      ['شرح السنه', 'sharh_al_sunnah_barbahari'],
      ['فتح المجيد', 'fath_al_majid'],
      ['صحيح البخاري', 'sahih_al_bukhari'],
      ['صحيح مسلم', 'sahih_muslim'],
      ['رياض الصالحين', 'riyad_al_salihin'],
      ['جامع العلوم والحكم', 'jami_al_ulum_wal_hikam'],
      ['بلوغ المرام', 'bulugh_al_maram'],
      ['زاد المستقنع', 'zad_al_mustaqni'],
      ['الورقات', 'al_waraqat'],
      ['الاجروميه', 'al_ajurrumiyyah'],
      ['الفيه ابن مالك', 'alfiyyat_ibn_malik'],
    ];
    for (const [alias, bookId] of shortAliases) {
      if (norm.includes(alias)) {
        const found = this.books.find((b) => b.id === bookId);
        if (found) return { identified: true, book: found };
      }
    }
    return { identified: false, book: null };
  }

  retrieve(arabicSegment, topK = 6, { activeBookId = null } = {}) {
    const normQuery = normalizeArabic(arabicSegment);
    if (!normQuery) return [];
    const queryTokens = new Set(tokenizeArabic(arabicSegment));
    const padded = ` ${normQuery} `;
    const scored = [];

    for (const doc of this.documents) {
      let score = 0;
      let exactHit = false;
      for (const phrase of doc.phrases) {
        if (phrase.length >= 3 && padded.includes(` ${phrase} `)) {
          score += 10.0 + 0.4 * phrase.split(' ').length;
          exactHit = true;
          break;
        }
      }
      let overlapCount = 0;
      let idfSum = 0;
      for (const tok of doc.tokens) {
        if (queryTokens.has(tok)) {
          overlapCount += 1;
          idfSum += this.idf.get(tok) || 1.0;
        }
      }
      if (overlapCount > 0) {
        const coverage = overlapCount / Math.max(1, doc.tokens.size);
        if (exactHit || overlapCount >= 2 || (doc.tokens.size <= 2 && coverage >= 0.5 && idfSum >= 2.2)) {
          score += idfSum * (0.6 + coverage);
        }
      }
      // Source-book priority: always prioritize the lecture's identified source book
      // and boost terminology entries linked to that book over generic KB content.
      if (activeBookId) {
        if (doc.kind === 'book' && doc.id === activeBookId) {
          score = Math.max(score + 20.0, 200.0);
        } else if (score > 0 && doc.kind === 'term' && Array.isArray(doc.payload.book_ids) && doc.payload.book_ids.includes(activeBookId)) {
          score += 4.5;
        }
      }
      if (score > 0) {
        scored.push({ score: Number(score.toFixed(3)), kind: doc.kind, id: doc.id, entry: doc.payload });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  formatCompactContext(arabicSegment, targetLang = 'en', topK = 6, options = {}) {
    const hits = this.retrieve(arabicSegment, topK, options);
    if (hits.length === 0) return '';
    const lines = ['Verified Islamic terminology hints for this segment:'];
    for (const h of hits) {
      const e = h.entry;
      if (h.kind === 'term') {
        lines.push(`- ${e.arabic} => ${targetLang === 'bn' ? e.bengali : e.english}`);
      } else if (h.kind === 'scholar') {
        lines.push(`- ${e.arabic_names[0]} => ${targetLang === 'bn' ? e.bengali : e.english}`);
      } else if (h.kind === 'book') {
        lines.push(`- ${e.arabic_title} => ${targetLang === 'bn' ? e.bengali_title : e.english_title}`);
      }
    }
    return lines.join('\n');
  }
}
