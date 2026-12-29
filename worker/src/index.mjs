/**
 * DarsVoice Production API Worker (Cloudflare Workers + D1, $0 Free Tier).
 *
 * Security invariants:
 *   - Permanent GEMINI_API_KEY lives strictly in Cloudflare Worker Secrets.
 *   - Browser clients receive ONLY single-use, short-lived ephemeral tokens for Mode A.
 *   - Mode B executes server-side: 16 kHz PCM -> RMS silence gate -> Gemini 3.5 Flash-Lite ASR
 *     -> Stage 2 selective Islamic KB (214 entries, bundled at edge) -> KB-grounded MT
 *     -> Stage 3 Theological Safety Gate (incl. negation guard) -> Gemini 3.8 Flash-Lite TTS
 *        (verified male voices ONLY: Charon, Orus, Alnilam, Algieba, Fenrir, Puck).
 *   - D1 stores ONLY salted SHA-256 IP hashes & numeric counters — zero audio or PII.
 *   - Stateless HMAC-SHA256 CSRF tokens via Web Crypto API.
 */

import { KB_GLOSSARY, KB_SCHOLARS, KB_BOOKS } from './kb-bundle.mjs';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
const WS_CONSTRAINED_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const SILENCE_RMS_THRESHOLD = 0.004;
const MAX_MODULAR_BODY = 2 * 1024 * 1024;
const MAX_JSON_BODY = 16 * 1024;

// Strict static allowlist for direct streaming binary downloads (never an open proxy).
const DOWNLOAD_ASSETS = Object.freeze({
  '/download/android': Object.freeze({
    upstreamUrl: 'https://github.com/ShuvoRahmanShuv/DarsVoice/releases/latest/download/DarsVoice-Android.apk',
    filename: 'DarsVoice-Android.apk',
    contentType: 'application/vnd.android.package-archive',
  }),
});

const SUPPORTED_TARGETS = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা' },
];

const SUPPORTED_LIVE_VOICES = [
  { id: 'auto', label: 'Match Lecturer Voice (Male Scholar Default)', gender: 'male' },
  { id: 'Charon', label: 'Charon — Calm, Deep Male', gender: 'male' },
  { id: 'Orus', label: 'Orus — Firm, Authoritative Male', gender: 'male' },
  { id: 'Alnilam', label: 'Alnilam — Steady, Measured Male', gender: 'male' },
  { id: 'Algieba', label: 'Algieba — Smooth, Warm Male', gender: 'male' },
  { id: 'Fenrir', label: 'Fenrir — Clear, Resonant Male', gender: 'male' },
  { id: 'Iapetus', label: 'Iapetus — Crisp Male', gender: 'male' },
  { id: 'Puck', label: 'Puck — Clear Neutral Male', gender: 'male' },
];

const CLOUD_STUDIO_VOICES = [
  {
    id: 'gemini_charon',
    voiceName: 'Charon',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Charon (Studio)',
    role: 'Calm Deep Scholarly Male',
    label: 'Charon — Calm Deep Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: true,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/demo_en_kokoro_george.wav',
  },
  {
    id: 'gemini_orus',
    voiceName: 'Orus',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Orus (Studio)',
    role: 'Firm Measured Male',
    label: 'Orus — Firm Measured Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: true,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: false,
    bundledSampleUrl: null,
  },
  {
    id: 'gemini_alnilam',
    voiceName: 'Alnilam',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Alnilam (Studio)',
    role: 'Steady Authoritative Male',
    label: 'Alnilam — Steady Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: false,
    bundledSampleUrl: null,
  },
  {
    id: 'gemini_algieba',
    voiceName: 'Algieba',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Algieba (Studio)',
    role: 'Warm Smooth Male',
    label: 'Algieba — Warm Smooth Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: false,
    bundledSampleUrl: null,
  },
  {
    id: 'gemini_fenrir',
    voiceName: 'Fenrir',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Fenrir (Studio)',
    role: 'Clear Resonant Male',
    label: 'Fenrir — Clear Resonant Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: false,
    bundledSampleUrl: null,
  },
  {
    id: 'gemini_puck',
    voiceName: 'Puck',
    engine: 'gemini-tts',
    engineLabel: 'Gemini 3.8 Flash-Lite TTS',
    lang: 'both',
    gender: 'male',
    name: 'Puck (Studio)',
    role: 'Clear Neutral Male',
    label: 'Puck — Clear Neutral Studio Male (Gemini 3.8 TTS · EN & BN)',
    license: 'Gemini Free Tier API',
    publicSafe: true,
    recommended: false,
    processingMode: 'Cloud Free-Tier API (~2–4s WAV, EN & BN)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: true,
    bundledSampleReady: false,
    bundledSampleUrl: null,
  },
];

// Also expose bundled prerecorded sample catalog (hosted on Cloudflare Pages)
const STATIC_PREVIEW_MALE_VOICES = [
  {
    id: 'kokoro_en_george',
    engine: 'kokoro',
    engineLabel: 'Kokoro-82M (Prerecorded Sample)',
    lang: 'en',
    gender: 'male',
    name: 'George',
    role: 'Mature Scholarly Male',
    label: 'George — Mature Scholarly Male (Kokoro-82M)',
    license: 'Apache-2.0',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV (Live on Localhost CPU)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/kokoro_en_george.wav',
  },
  {
    id: 'kokoro_en_michael',
    engine: 'kokoro',
    engineLabel: 'Kokoro-82M (Prerecorded Sample)',
    lang: 'en',
    gender: 'male',
    name: 'Michael',
    role: 'Warm Deep Male',
    label: 'Michael — Warm Deep Male (Kokoro-82M)',
    license: 'Apache-2.0',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV (Live on Localhost CPU)',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/kokoro_en_michael.wav',
  },
  {
    id: 'libra_en_bob',
    engine: 'libra',
    engineLabel: 'Libra-TTS (Prerecorded Sample)',
    lang: 'en',
    gender: 'male',
    name: 'Bob',
    role: 'Documentary Studio Male',
    label: 'Bob — Documentary Studio Male (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['documentary', 'calm'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/libra_en_bob.wav',
  },
  {
    id: 'libra_en_omar',
    engine: 'libra',
    engineLabel: 'Libra-TTS (Prerecorded Sample)',
    lang: 'en',
    gender: 'male',
    name: 'Omar',
    role: 'Calm Scholarly Male',
    label: 'Omar — Calm Scholarly Male (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/libra_en_omar.wav',
  },
  {
    id: 'piper_en_joe',
    engine: 'piper',
    engineLabel: 'Piper ONNX (Prerecorded Sample)',
    lang: 'en',
    gender: 'male',
    name: 'Joe',
    role: 'Lightweight Fast Male',
    label: 'Joe — Ultra-Fast Lightweight Male (Piper CC0)',
    license: 'MIT + CC0 Public Domain',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['neutral'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/piper_en_joe.wav',
  },
  {
    id: 'libra_bn_omar',
    engine: 'libra',
    engineLabel: 'Libra-TTS (Prerecorded Sample)',
    lang: 'bn',
    gender: 'male',
    name: 'ওমর (Omar)',
    role: 'প্রাকৃতিক শান্ত পুরুষ বর্ণনাকারী',
    label: 'ওমর — প্রাকৃতিক শান্ত পুরুষ কণ্ঠ (Libra-TTS)',
    license: 'Apache-2.0',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['calm'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/libra_bn_omar.wav',
  },
  {
    id: 'piper_bn_spk0',
    engine: 'piper',
    engineLabel: 'Piper ONNX (Prerecorded Sample)',
    lang: 'bn',
    gender: 'male',
    name: 'বাংলা বর্ণনাকারী ১',
    role: 'দ্রুত স্পষ্ট পুরুষ কণ্ঠ',
    label: 'বাংলা বর্ণনাকারী ১ — দ্রুত স্পষ্ট পুরুষ কণ্ঠ (Piper bn_BD)',
    license: 'MIT + CC BY-SA 4.0 & CMU',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['neutral'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/piper_bn_spk0.wav',
  },
  {
    id: 'piper_bn_spk1',
    engine: 'piper',
    engineLabel: 'Piper ONNX (Prerecorded Sample)',
    lang: 'bn',
    gender: 'male',
    name: 'বাংলা বর্ণনাকারী ২',
    role: 'গভীর শান্ত পুরুষ কণ্ঠ',
    label: 'বাংলা বর্ণনাকারী ২ — গভীর শান্ত পুরুষ কণ্ঠ (Piper bn_BD)',
    license: 'MIT + CC BY-SA 4.0 & CMU',
    publicSafe: true,
    processingMode: 'Bundled Preview WAV',
    supportedStyles: ['neutral'],
    available: true,
    liveSynthesisReady: false,
    bundledSampleReady: true,
    bundledSampleUrl: 'https://darsvoice.pages.dev/demo/voices/piper_bn_spk1.wav',
  },
];

/* ==========================================================================
   KB Normalization, Retrieval & Safety Gate (Zero Node Dependencies)
   ========================================================================== */
const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const NON_WORD_RE = /[^\u0621-\u064A0-9A-Za-z\s]+/g;
const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const VERSE_NUM_RE = /\b\d{1,3}:\d{1,3}\b/g;
const FOREIGN_SCRIPT_RE = /[\u0400-\u04FF\u0900-\u0963\u0966-\u097F\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF]/;

function normalizeArabic(text) {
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

function stripPrefix(tok) {
  for (const p of ['وال', 'فال', 'بال', 'كال', 'لل', 'ال']) {
    if (tok.startsWith(p) && tok.length > p.length + 2) return tok.slice(p.length);
  }
  if (tok.length > 4 && 'وفبلك'.includes(tok[0])) return tok.slice(1);
  return tok;
}

function tokenizeArabic(text) {
  const n = normalizeArabic(text);
  if (!n) return [];
  const out = [];
  for (const t of n.split(' ')) {
    out.push(t);
    const s = stripPrefix(t);
    if (s !== t) out.push(s);
  }
  return out;
}

const KB_DOCS = [
  ...KB_GLOSSARY.map((e) => ({ kind: 'term', id: e.id, phrases: [normalizeArabic(e.arabic)].filter(Boolean), tokens: new Set(tokenizeArabic(e.arabic)), entry: e })),
  ...KB_SCHOLARS.map((s) => {
    const tokens = new Set();
    const phrases = [];
    for (const nm of s.arabic_names || []) {
      const x = normalizeArabic(nm);
      if (x) phrases.push(x);
      for (const t of tokenizeArabic(nm)) tokens.add(t);
    }
    return { kind: 'scholar', id: s.id, phrases, tokens, entry: s };
  }),
  ...KB_BOOKS.map((b) => ({ kind: 'book', id: b.id, phrases: [normalizeArabic(b.arabic_title)].filter(Boolean), tokens: new Set(tokenizeArabic(b.arabic_title)), entry: b })),
];

const KB_IDF = (() => {
  const df = new Map();
  for (const d of KB_DOCS) for (const t of d.tokens) df.set(t, (df.get(t) || 0) + 1);
  const idf = new Map();
  const n = Math.max(1, KB_DOCS.length);
  for (const [t, f] of df.entries()) idf.set(t, Math.log((n + 1) / (f + 1)) + 1.0);
  return idf;
})();

function identifySourceBook(text) {
  const norm = normalizeArabic(text);
  const low = String(text || '').toLowerCase();
  if (!norm && !low) return { identified: false, book: null };
  for (const b of KB_BOOKS) {
    const ar = normalizeArabic(b.arabic_title);
    const shortAr = ar.split(' ').slice(0, 2).join(' ');
    const en = String(b.english_title || '').toLowerCase();
    const tr = String(b.transliteration || '').toLowerCase();
    if (
      (ar.length >= 6 && norm.includes(ar)) ||
      (shortAr.length >= 8 && norm.includes(shortAr) && (shortAr.includes('كتاب') || shortAr.includes('العقيده') || shortAr.includes('صحيح') || shortAr.includes('شرح'))) ||
      (en.length >= 6 && low.includes(en)) ||
      (tr.length >= 6 && low.includes(tr))
    ) {
      return { identified: true, book: b };
    }
  }
  return { identified: false, book: null };
}

function retrieveKb(query, topK = 8, activeBookId = null) {
  const normQ = normalizeArabic(query);
  const qToks = new Set(tokenizeArabic(query));
  const scored = [];
  for (const d of KB_DOCS) {
    let score = 0;
    for (const ph of d.phrases) {
      if (ph.length >= 3 && normQ.includes(ph)) score += 12 + Math.min(8, ph.split(' ').length * 2);
    }
    for (const t of qToks) {
      if (d.tokens.has(t)) score += KB_IDF.get(t) || 1;
    }
    if (activeBookId && d.entry?.book_ids?.includes?.(activeBookId) && score > 0) score += 6;
    if (activeBookId && d.kind === 'book' && d.id === activeBookId) score = Math.max(score + 20, 200);
    if (score >= 2.2) scored.push({ kind: d.kind, id: d.id, score: Number(score.toFixed(2)), entry: d.entry });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

const PROTECTED_TERMS = [
  { id: 'term_tawheed', ar: ['التوحيد', 'توحيد'], en: ['tawheed', 'tawhid', 'monotheism', 'singling out allah'], bn: ['তাওহীদ', 'তওহীদ', 'একত্ববাদ'], badEn: ['polytheism', 'trinity'], badBn: ['বহুঈশ্বরবাদ'] },
  { id: 'term_shirk', ar: ['الشرك', 'شرك'], en: ['shirk', 'polytheism', 'associating partners'], bn: ['শিরক', 'শির্ক', 'অংশীদার'], badEn: ['monotheism'], badBn: ['একত্ববাদ'] },
  { id: 'term_aqidah', ar: ['العقيدة', 'عقيدة', 'الاعتقاد'], en: ['aqeedah', 'aqidah', 'creed', 'belief'], bn: ['আকীদা', 'আকীদাহ', 'বিশ্বাস'], badEn: ['mythology'], badBn: ['কুসংস্কার'] },
  { id: 'term_sunnah', ar: ['السنة', 'سنة'], en: ['sunnah', 'prophetic way'], bn: ['সুন্নাহ', 'সুন্নাত'], badEn: ['heresy'], badBn: ['বিদআত'] },
  { id: 'term_wujub', ar: ['الوجوب'], en: ['obligation', 'obligatory', 'wajib', 'mandatory'], bn: ['ওয়াজিব', 'আবশ্যক', 'বাধ্যতামূলক'], badEn: ['crime', 'sin'], badBn: ['অপরাধ', 'গুনাহ'] },
  { id: 'term_isnad', ar: ['إسناده', 'الإسناد'], en: ['chain', 'isnad', 'sanad'], bn: ['সনদ', 'ইসনাদ', 'বর্ণনাশৃঙ্খলা'], badEn: ['usage'], badBn: ['ইস্তেমাল', 'ব্যবহার'] },
  { id: 'term_takyif', ar: ['التكييف', 'تكييف'], en: ['takyif', 'takyeef', 'specifying how', 'modality'], bn: ['তাকয়ীফ', 'ধরন নির্ধারণ', 'স্বরূপ'], badEn: [], badBn: ['অনুপাত'] },
  { id: 'term_ibadah', ar: ['العبادة', 'عبادة'], en: ['worship', 'devotion'], bn: ['ইবাদত', 'ইবাদাত'], badEn: [], badBn: ['পূজা'] },
  { id: 'term_rukn', ar: ['الركن', 'ركن'], en: ['pillar', 'rukn', 'integral'], bn: ['রুকন', 'স্তম্ভ'], badEn: ['crime'], badBn: ['অপরাধ'] },
  { id: 'term_salaf', ar: ['السلف'], en: ['salaf', 'predecessors'], bn: ['সালাফ', 'পূর্বসূরী'], badEn: [], badBn: [] },
];

const EASTERN_BN_DIGIT_MAP = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

function normDigits(s) {
  return String(s || '').replace(/[٠-٩۰-۹০-৯]/g, (c) => EASTERN_BN_DIGIT_MAP[c] || c);
}

function dedupBoundaryOverlap(prevText, currText, minWords = 2, maxWords = 8) {
  const prevRaw = String(prevText || '').trim();
  const currRaw = String(currText || '').trim();
  if (!prevRaw || !currRaw) return { text: currRaw, overlapWordsRemoved: 0 };
  const normTok = (t) => normDigits(t).normalize('NFC').toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const pToks = prevRaw.split(/\s+/).map(normTok).filter(Boolean);
  const cOrig = currRaw.split(/\s+/).filter(Boolean);
  const cToks = cOrig.map(normTok);
  for (let k = Math.min(maxWords, pToks.length, cToks.length); k >= minWords; k -= 1) {
    let ok = true;
    for (let i = 0; i < k; i += 1) {
      if (!pToks[pToks.length - k + i] || pToks[pToks.length - k + i] !== cToks[i]) { ok = false; break; }
    }
    if (ok) {
      const rem = cOrig.slice(k).join(' ').replace(/^[,;:—–\-।]+\s*/, '').trim();
      if (rem.length > 0) return { text: rem, overlapWordsRemoved: k };
    }
  }
  return { text: currRaw, overlapWordsRemoved: 0 };
}

function extractNumTokens(s) {
  const vals = new Set(normDigits(s).match(/\b\d+(?::\d+)?\b/g) || []);
  const low = normDigits(s).normalize('NFC').toLowerCase();
  const pairs = [
    ['one', '1'], ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'], ['ten', '10'], ['twelve', '12'],
    ['এক', '1'], ['দুই', '2'], ['তিন', '3'], ['চার', '4'], ['পাঁচ', '5'], ['বারো', '12'],
    ['واحد', '1'], ['اثنان', '2'], ['ثلاث', '3'], ['اربع', '4'], ['خمس', '5'], ['اثنا عشر', '12'],
  ];
  for (const [w, v] of pairs) if (low.includes(w)) vals.add(v);
  return vals;
}

const NEG_GUARDS = [
  { id: 'neg_la_sharik', ar: ['لا شريك له', 'لا شريك'], en: ['no partner', 'without partner', 'no partners'], bn: ['কোনো শরীক নেই', 'শরীক নেই', 'অংশীদার নেই'] },
  { id: 'neg_tahrif_tatil', ar: ['من غير تحريف', 'ولا تعطيل', 'من غير تكييف', 'ولا تمثيل'], en: ['without', 'neither', 'nor'], bn: ['ছাড়া', 'ব্যতীত', 'কোনো', 'নেই', 'ছাড়াই'] },
  { id: 'neg_hasr_ibadah', ar: ['الا ليعبدون'], en: ['except to worship', 'only to worship'], bn: ['কেবল', 'শুধু', 'ব্যতীত', 'ছাড়া'] },
  { id: 'neg_la_ilaha', ar: ['لا اله الا الله'], en: ['no god', 'no deity', 'none worthy of worship', 'except allah'], bn: ['কোনো ইলাহ নেই', 'কোনো উপাস্য নেই', 'আল্লাহ ছাড়া'] },
];

function evaluateSafety(arabic, translation, lang) {
  const normAr = normalizeArabic(arabic);
  const lowOut = String(translation || '').normalize('NFC').toLowerCase();
  const criticalErrors = [];
  const warnings = [];
  const protectedHits = [];
  if (!String(translation || '').trim()) {
    return { status: 'FLAG_UNCERTAIN', passed: false, action: 'hold_for_review', confidence: 0, criticalCount: 0, criticalErrors: [], warnings: ['EMPTY_TRANSLATION'], flags: [{ severity: 'warning', detail: 'EMPTY_TRANSLATION' }], protectedHits: [], containsQuranOrHadithCue: false, contentCategory: 'translation' };
  }
  if (FOREIGN_SCRIPT_RE.test(translation)) criticalErrors.push('FOREIGN_SCRIPT_CORRUPTION');
  if (ARABIC_SCRIPT_RE.test(translation)) warnings.push('UNTRANSLATED_ARABIC_SCRIPT_LEAK');
  const srcRefs = new Set(arabic.match(VERSE_NUM_RE) || []);
  for (const r of new Set(translation.match(VERSE_NUM_RE) || [])) {
    if (!srcRefs.has(r)) criticalErrors.push(`UNSPOKEN_CITATION_INSERTED (${r})`);
  }
  const hasHadithCue = normAr.includes('حديث') || normAr.includes('رواه') || normAr.includes('روي') || normAr.includes('عن النبي') || normAr.includes('قال رسول الله');
  if (hasHadithCue) {
    const gradeGuards = [
      { id: 'grade_sahih', ar: ['صحيح', 'الصحيح', 'صحيحين', 'متفق عليه', 'صححه'], en: [/\bsahih\b/i, /\bauthentic\b/i], bn: ['সহীহ', 'সহিহ', 'বিশুদ্ধ হাদীস'] },
      { id: 'grade_hasan', ar: ['حسن', 'حسنه', 'اسناده حسن'], en: [/\bhasan\b/i], bn: ['হাসান হাদীস', 'হাদীসটি হাসান'] },
      { id: 'grade_daif', ar: ['ضعيف', 'ضعفه', 'واهي'], en: [/\bda'?if\b/i, /\bweak hadith\b/i], bn: ['যঈফ', 'জঈফ', 'দুর্বল হাদীস'] },
      { id: 'grade_mawdu', ar: ['موضوع', 'مكذوب', 'باطل'], en: [/\bmawdu'?\b/i, /\bfabricated hadith\b/i], bn: ['মাওযূ', 'জাল হাদীস'] },
    ];
    for (const gg of gradeGuards) {
      if (gg.ar.some((v) => normAr.includes(normalizeArabic(v)))) continue;
      const hit = lang === 'bn' ? gg.bn.some((t) => lowOut.includes(t.normalize('NFC').toLowerCase())) : gg.en.some((re) => re.test(translation));
      if (hit) criticalErrors.push(`UNSPOKEN_GRADE_INSERTED (${gg.id})`);
    }
  }
  const srcNums = [...new Set(normDigits(arabic).match(/\b\d+(?::\d+)?\b/g) || [])].filter((n) => !n.includes(':'));
  if (srcNums.length > 0) {
    const outVals = extractNumTokens(translation);
    const missingNums = srcNums.filter((d) => !outVals.has(d));
    if (missingNums.length > 0) warnings.push(`NUMERAL_DRIFT_RISK (missing: ${missingNums.join(', ')})`);
  }
  for (const t of PROTECTED_TERMS) {
    let matchedTerm = t.ar.some((v) => normAr.includes(normalizeArabic(v)));
    if (matchedTerm && t.id === 'term_sunnah') {
      const hasAlSunnah = normAr.includes(normalizeArabic('السنة'));
      const nonYearBareSunnah = /(?:^|\s)سنه\s+(?!(?:\d|[٠-٩]|هجر|للهجر))/.test(normAr) || /(?:^|\s)سنه$/.test(normAr);
      matchedTerm = hasAlSunnah || nonYearBareSunnah;
    }
    if (!matchedTerm) continue;
    const ok = (lang === 'bn' ? t.bn : t.en).some((x) => lowOut.includes(x.normalize('NFC').toLowerCase()));
    const bad = (lang === 'bn' ? t.badBn : t.badEn).filter((x) => lowOut.includes(x.normalize('NFC').toLowerCase()));
    if (bad.length > 0 && (!ok || t.id === 'term_wujub' || t.id === 'term_ibadah' || t.id === 'term_rukn')) {
      criticalErrors.push(`CRITICAL_REVERSAL (${t.id}: ${bad.join(', ')})`);
      protectedHits.push({ id: t.id, status: 'CRITICAL_REVERSAL' });
    } else if (!ok) {
      warnings.push(`PROTECTED_TERM_MISS (${t.id})`);
      protectedHits.push({ id: t.id, status: 'MISS' });
    } else {
      protectedHits.push({ id: t.id, status: 'OK' });
    }
  }
  for (const ng of NEG_GUARDS) {
    if (!ng.ar.some((v) => normAr.includes(normalizeArabic(v)))) continue;
    if (!(lang === 'bn' ? ng.bn : ng.en).some((x) => lowOut.includes(x.normalize('NFC').toLowerCase()))) {
      warnings.push(`NEGATION_INVERSION_RISK (${ng.id})`);
    }
  }
  const cue = normAr.includes('قال الله') || normAr.includes('قوله تعالي') || normAr.includes('قال النبي') || normAr.includes('رواه البخاري') || normAr.includes('رواه مسلم');
  const status = criticalErrors.length > 0 ? 'BLOCK_CRITICAL_ERROR' : warnings.length > 0 ? 'FLAG_UNCERTAIN' : 'PASS';
  return {
    status,
    passed: criticalErrors.length === 0,
    action: criticalErrors.length > 0 ? 'hold_for_review' : warnings.length > 0 ? 'flag_reference' : 'pass',
    confidence: criticalErrors.length > 0 ? 0 : warnings.length >= 2 ? 0.48 : warnings.length === 1 ? 0.72 : 0.95,
    contentCategory: cue ? 'direct_quotation_cue' : 'translation',
    criticalCount: criticalErrors.length,
    criticalErrors,
    warnings,
    flags: [
      ...criticalErrors.map((detail) => ({ severity: 'critical', detail })),
      ...warnings.map((detail) => ({ severity: 'warning', detail })),
    ],
    protectedHits,
    containsQuranOrHadithCue: cue,
    educationalDisclaimer: 'AI-assisted educational translation; not guaranteed 100% accurate. Verify with primary texts and qualified scholars.',
  };
}

/* ==========================================================================
   Security, CORS, HMAC-SHA256 CSRF & D1 Rate Limiting
   ========================================================================== */
function isAllowedOrigin(origin, env) {
  if (!origin) return true;
  if (origin === env.PRODUCTION_ORIGIN) return true;
  if (origin === 'http://127.0.0.1:3000' || origin === 'http://localhost:3000') return true;
  if (origin === 'http://tauri.localhost' || origin === 'https://tauri.localhost' || origin === 'tauri://localhost') return true;
  if (origin.startsWith('chrome-extension://') || origin.startsWith('extension://')) return true;
  const slug = String(env.PAGES_PROJECT_SLUG || 'darsvoice').replace(/[^a-z0-9-]/gi, '');
  return new RegExp(`^https:\\/\\/[a-z0-9-]+\\.${slug}\\.pages\\.dev$`, 'i').test(origin);
}

function corsHeaders(origin, env) {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (origin && isAllowedOrigin(origin, env)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, x-darsvoice-csrf, x-user-gemini-key';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}

function json(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin, env) },
  });
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signCsrfToken(secret) {
  const exp = Date.now() + 6 * 3600_000; // 6-hour rolling token
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const nonceHex = Array.from(nonce).map((b) => b.toString(16).padStart(2, '0')).join('');
  const payload = `${exp}.${nonceHex}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  const sigHex = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${payload}.${sigHex}`;
}

async function verifyCsrfToken(token, secret) {
  if (!token || typeof token !== 'string' || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonceHex, sigHex] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const sigBytes = Uint8Array.from((sigHex.match(/.{2}/g) || []).map((x) => parseInt(x, 16)));
  if (sigBytes.length !== 32) return false;
  return crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(`${expStr}.${nonceHex}`));
}

async function readJson(req, maxBytes = MAX_JSON_BODY) {
  const cl = Number(req.headers.get('content-length') || '0');
  if (cl > maxBytes) {
    const e = new Error('Request payload too large');
    e.statusCode = 413;
    throw e;
  }
  const text = await req.text();
  if (text.length > maxBytes) {
    const e = new Error('Request payload too large');
    e.statusCode = 413;
    throw e;
  }
  return text.trim() ? JSON.parse(text) : {};
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

async function getLedgerRow(env) {
  const date = todayUtc();
  await env.DB.prepare('INSERT OR IGNORE INTO daily_quota_ledger (date_utc) VALUES (?)').bind(date).run();
  return env.DB.prepare('SELECT * FROM daily_quota_ledger WHERE date_utc = ?').bind(date).first();
}

async function bumpIpRate(env, ipHash, bucket, maxPerHour) {
  const hourStart = Math.floor(Date.now() / 3600_000) * 3600_000;
  await env.DB.prepare(
    'INSERT INTO ip_rate_limits (ip_hash, bucket, window_start_ms, count) VALUES (?, ?, ?, 1) ON CONFLICT(ip_hash, bucket, window_start_ms) DO UPDATE SET count = count + 1'
  ).bind(ipHash, bucket, hourStart).run();
  const row = await env.DB.prepare(
    'SELECT count FROM ip_rate_limits WHERE ip_hash = ? AND bucket = ? AND window_start_ms = ?'
  ).bind(ipHash, bucket, hourStart).first();
  return { ok: (row?.count || 0) <= maxPerHour, count: row?.count || 0 };
}

function formatQuota(row, env) {
  const sessionLimit = Number(env.DAILY_SESSION_LIMIT || 40);
  const minutesLimit = Number(env.DAILY_MINUTES_LIMIT || 180);
  const tpmLimit = Number(env.FREE_TIER_TPM_LIMIT || 20000);
  const cooldownMs = Math.max(0, Number(row?.cooldown_until_ms || 0) - Date.now());
  return {
    tier: 'FREE_TIER_ONLY',
    budgetUsd: 0,
    model: env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate',
    activeSessions: 0,
    maxConcurrentSessions: 1,
    rollingTpm: 0,
    freeTierTpmLimit: tpmLimit,
    softTpmCap: Math.round(tpmLimit * 0.85),
    todayDateUtc: todayUtc(),
    sessionsStartedToday: Number(row?.sessions_started || 0),
    dailySessionLimit: sessionLimit,
    dailyMinutesUsed: Number(((row?.total_audio_seconds || 0) / 60).toFixed(2)),
    dailyMinutesLimit: minutesLimit,
    cooldownRemainingSec: Math.ceil(cooldownMs / 1000),
    lastRateLimitMessage: cooldownMs > 0 ? row?.last_rate_limit_msg || 'Upstream free-tier cooldown active.' : null,
  };
}

function buildInstruction(targetLang, sourceBook) {
  const base =
    targetLang === 'bn'
      ? 'এই সরাসরি ক্লাসিক্যাল আরবি ইসলামি দারস (বক্তব্য) স্পষ্ট, মার্জিত ও প্রমিত বাংলাদেশি বাংলায় (স্বাভাবিক SOV বাক্যগঠনে) বিশ্বস্তভাবে অনুবাদ করুন। শুধুমাত্র একজন তাৎক্ষণিক দোভাষীর মতো আলেমের কথা অনুবাদ করুন; নিজের কোনো ব্যাখ্যা বা মন্তব্য যোগ করবেন না। ইসলামি পরিভাষা ধারাবাহিকভাবে ব্যবহার করুন: আল্লাহ, তাওহীদ, শিরক, সুন্নাহ, বিদআত, আকীদা, ফিকহ, হাদীস, সহীহ, হাসান, যঈফ, তাকওয়া, ঈমান, ইহসান, সালাফ এবং তাফসীর; ইবাদতের অর্থে "পূজা" বা ওয়াজিবের অর্থে "অপরাধ" কখনো বলবেন না। বক্তা না বললে সূরা-আয়াত নম্বর বা হাদীসের মান বানিয়ে বলবেন না। সকল সংখ্যা, তারিখ ও অধ্যায় নম্বর এবং কথ্য সংযোগশব্দ (يعني, طيب, هذي, وش, نشوف) স্বাভাবিকভাবে রক্ষা করুন। বক্তা থামলে বা অস্পষ্ট হলে নীরব থাকুন।'
      : 'Translate this live classical Arabic Islamic lecture (dars) faithfully into clear, dignified, formal English. Act strictly as a simultaneous interpreter without adding personal commentary or extra explanations. Use accurate Islamic terminology consistently: Allah, Tawheed, Shirk, Sunnah, Bid\'ah, Aqidah, Fiqh, Hadith, Sahih, Da\'if, Taqwa, Iman, Ihsan, Salaf, and Tafsir. Never fabricate verse numbers or Hadith grades (sahih/authentic/hasan/weak) unless spoken. Preserve all spoken numbers, dates, and chapter numbers, and smooth spoken Gulf fillers (يعني, طيب, هذي, وش, نشوف) naturally. If the speaker pauses or audio is unclear, remain silent rather than inventing phrases.';
  if (!sourceBook) return base;
  const title = targetLang === 'bn' ? `${sourceBook.bengali_title || sourceBook.english_title} (${sourceBook.arabic_title})` : `${sourceBook.english_title} (${sourceBook.arabic_title})`;
  return targetLang === 'bn'
    ? `${base} মূল উৎস গ্রন্থ: ${title}। এই গ্রন্থের পরিভাষা অগ্রাধিকার দিন।`
    : `${base} Primary source book: ${title}. Prioritize its terminology.`;
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(bin);
}

function buildWavFromPcm16k(pcmBytes) {
  const h = new ArrayBuffer(44);
  const v = new DataView(h);
  const w = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcmBytes.byteLength, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, pcmBytes.byteLength, true);
  const out = new Uint8Array(44 + pcmBytes.byteLength);
  out.set(new Uint8Array(h), 0);
  out.set(pcmBytes, 44);
  return out;
}

function rmsInt16Bytes(bytes) {
  const n = Math.floor(bytes.byteLength / 2);
  if (!n) return 0;
  const v = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
  let sq = 0;
  for (let i = 0; i < n; i += 1) {
    const s = v.getInt16(i * 2, true) / 32768;
    sq += s * s;
  }
  return Math.sqrt(sq / n);
}

async function callGeminiFlashJson(apiKey, model, parts, systemInstruction) {
  let res;
  let data = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    res = await fetch(`${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
      }),
    });
    data = await res.json().catch(() => null);
    if (res.status !== 503 || attempt === 2) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'GEMINI_ERROR';
    throw err;
  }
  const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/"translation"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (m) return { translation: JSON.parse(`"${m[1]}"`), uncertain: false };
    throw new Error('Could not parse structured JSON from Gemini Flash response.');
  }
}

async function callGeminiTts(apiKey, model, text, voiceName) {
  let res;
  let data = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    res = await fetch(`${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: String(text || '').slice(0, 900) }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
    });
    data = await res.json().catch(() => null);
    if (res.status !== 503 || attempt === 2) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini TTS HTTP ${res.status}`);
    err.statusCode = res.status;
    err.code = res.status === 429 ? 'RESOURCE_EXHAUSTED' : 'GEMINI_TTS_ERROR';
    throw err;
  }
  const inline = data?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new Error('Gemini TTS returned no audio.');
  return { wavBase64: inline.data, mimeType: inline.mimeType || 'audio/wav' };
}

function buildDemoCatalog(apiKeyConfigured) {
  return {
    id: 'tawheed_salaf_demo',
    title: 'Classical Arabic Lecture Demonstration — Tawheed, Shirk & the Salaf',
    provenance: 'Locally generated redistributable classical Arabic educational sample (zero third-party copyright restrictions).',
    recordingType: 'Prerecorded Verified Demo (male narrators only)',
    originalAudioUrl: 'https://darsvoice.pages.dev/demo/demo_arabic_tawheed.wav',
    englishTracks: [
      { id: 'demo_en_kokoro', label: 'English Male — George (Kokoro-82M, Apache-2.0)', engine: 'Kokoro-82M ONNX', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: 'https://darsvoice.pages.dev/demo/demo_en_kokoro_george.wav', limitation: 'Prerecorded sample rendered via local Kokoro-82M ONNX.' },
      { id: 'demo_en_libra', label: 'English Male — Bob Documentary (Libra-TTS, Apache-2.0)', engine: 'Ekam/Libra-TTS', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: 'https://darsvoice.pages.dev/demo/voices/libra_en_bob.wav', limitation: 'Prerecorded documentary excerpt.' },
    ],
    bengaliTracks: [
      { id: 'demo_bn_libra', label: 'বাংলা পুরুষ — ওমর প্রাকৃতিক কণ্ঠ (Libra-TTS, Apache-2.0)', engine: 'Ekam/Libra-TTS', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: 'https://darsvoice.pages.dev/demo/demo_bn_libra_omar.wav', limitation: 'Prerecorded Bangla male studio narration.' },
      { id: 'demo_bn_piper', label: 'বাংলা পুরুষ — বর্ণনাকারী ১ দ্রুত সিপিইউ (Piper bn_BD)', engine: 'Piper bn_BD-google-medium', gender: 'male', license: 'MIT + CC BY-SA 4.0 & CMU', mode: 'Prerecorded Verified Demonstration', url: 'https://darsvoice.pages.dev/demo/demo_bn_piper_spk0.wav', limitation: 'Ultra-fast local CPU male fallback.' },
    ],
    liveTestSupported: apiKeyConfigured,
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }
    if (origin && !isAllowedOrigin(origin, env)) {
      return json({ error: 'Origin rejected by DarsVoice CORS policy.' }, 403, origin, env);
    }

    try {
      if (Object.prototype.hasOwnProperty.call(DOWNLOAD_ASSETS, pathname)) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return new Response(JSON.stringify({ error: 'Method not allowed. Use GET or HEAD.' }), {
            status: 405,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              Allow: 'GET, HEAD',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        const asset = DOWNLOAD_ASSETS[pathname];
        const upstreamHeaders = new Headers({
          Accept: asset.contentType + ', application/octet-stream, */*',
          'User-Agent': 'DarsVoice-Download-Worker/2.3.0',
        });
        const clientRange = (request.headers.get('Range') || '').trim();
        if (/^bytes=(\d+-\d*|\d*-\d+)$/.test(clientRange)) {
          upstreamHeaders.set('Range', clientRange);
        }
        const upstream = await fetch(asset.upstreamUrl, {
          method: request.method,
          headers: upstreamHeaders,
          redirect: 'follow',
        });
        if (upstream.status !== 200 && upstream.status !== 206) {
          try { await upstream.body?.cancel?.(); } catch {}
          return new Response(JSON.stringify({ error: 'Upstream release asset unavailable.' }), {
            status: 502,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        const headers = new Headers({
          'Content-Type': asset.contentType,
          'Content-Disposition': `attachment; filename="${asset.filename}"; filename*=UTF-8''${encodeURIComponent(asset.filename)}`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'public, max-age=300',
          'Accept-Ranges': 'bytes',
          'Referrer-Policy': 'no-referrer',
        });
        for (const h of ['Content-Length', 'Content-Range', 'ETag', 'Last-Modified']) {
          const val = upstream.headers.get(h);
          if (val) headers.set(h, val);
        }
        if (request.method === 'HEAD') {
          try { await upstream.body?.cancel?.(); } catch {}
          return new Response(null, { status: upstream.status, headers });
        }
        // Stream body directly without buffering in Worker memory.
        return new Response(upstream.body, { status: upstream.status, headers });
      }

      if (request.method === 'GET' && pathname === '/api/health') {
        return json({
          ok: true,
          service: 'darsvoice',
          deployment: 'cloudflare-workers-free',
          tier: 'FREE_TIER_ONLY',
          maleOnly: true,
          apiKeyConfigured: Boolean(env.GEMINI_API_KEY),
          modularReady: Boolean(env.GEMINI_API_KEY),
          model: env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate',
          ttsModel: env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/bootstrap') {
        const csrfToken = await signCsrfToken(env.CSRF_SIGNING_SECRET || 'fallback-dev-only');
        const ledger = await getLedgerRow(env);
        return json({
          version: '2.3.0-cloud',
          csrfToken,
          apiKeyConfigured: Boolean(env.GEMINI_API_KEY),
          model: env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate',
          modularBackendReady: Boolean(env.GEMINI_API_KEY),
          maleOnly: true,
          targets: SUPPORTED_TARGETS,
          voices: SUPPORTED_LIVE_VOICES,
          cloudStudioVoices: CLOUD_STUDIO_VOICES,
          localTts: { localWorkerAvailable: false, maleOnly: true, voices: STATIC_PREVIEW_MALE_VOICES },
          kbStats: { books: KB_BOOKS.length, scholars: KB_SCHOLARS.length, glossary: KB_GLOSSARY.length, totalDocuments: KB_DOCS.length },
          recentSessions: [],
          quota: formatQuota(ledger, env),
          channels: [
            { name: 'Al-Masjid al-Haram', arabicName: 'المسجد الحرام', handle: '@twjehdm', url: 'https://www.youtube.com/@twjehdm', streamsUrl: 'https://www.youtube.com/@twjehdm/streams' },
            { name: 'Al-Masjid an-Nabawi', arabicName: 'المسجد النبوي', handle: '@wmngovksa', url: 'https://www.youtube.com/@wmngovksa', streamsUrl: 'https://www.youtube.com/@wmngovksa/streams' },
          ],
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/demo/catalog') {
        return json(buildDemoCatalog(Boolean(env.GEMINI_API_KEY)), 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/tts/voices') {
        return json({ maleOnly: true, liveVoices: SUPPORTED_LIVE_VOICES, cloudStudioVoices: CLOUD_STUDIO_VOICES, localWorkerAvailable: false, voices: STATIC_PREVIEW_MALE_VOICES }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/kb/stats') {
        return json({
          loaded: true,
          books: KB_BOOKS.map((b) => ({ id: b.id, domain: b.domain, arabic_title: b.arabic_title, english_title: b.english_title, bengali_title: b.bengali_title, author_arabic: b.author_arabic, author_english: b.author_english })),
          counts: { books: KB_BOOKS.length, scholars: KB_SCHOLARS.length, glossary: KB_GLOSSARY.length, totalDocuments: KB_DOCS.length },
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/quota') {
        const ledger = await getLedgerRow(env);
        return json({ apiKeyConfigured: Boolean(env.GEMINI_API_KEY), quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/diagnostics') {
        const ledger = await getLedgerRow(env);
        return json({ ok: true, service: 'darsvoice-cloud', apiKeyConfigured: Boolean(env.GEMINI_API_KEY), kbLoaded: true, quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (request.method === 'POST') {
        const csrf = request.headers.get('x-darsvoice-csrf') || '';
        const okCsrf = await verifyCsrfToken(csrf, env.CSRF_SIGNING_SECRET || 'fallback-dev-only');
        if (!okCsrf) {
          return json({ error: 'Invalid or expired session token. Reload the page.' }, 403, origin, env);
        }
      }

      if (request.method === 'POST' && pathname === '/api/diagnostics/event') {
        // Accept silently without storing PII/audio at the edge
        return json({ ok: true }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/sessions/recent') {
        return json({ sessions: [] }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/kb/inspect') {
        const body = await readJson(request);
        const arabic = String(body.arabic || '').slice(0, 2000);
        const translation = String(body.translation || '').slice(0, 3000);
        const lang = body.targetLanguage === 'bn' ? 'bn' : 'en';
        const lectureTitle = String(body.lectureTitle || '').slice(0, 300);
        const activeBookId = body.activeBookId ? String(body.activeBookId) : null;
        const srcBook = activeBookId
          ? { identified: Boolean(KB_BOOKS.find((b) => b.id === activeBookId)), book: KB_BOOKS.find((b) => b.id === activeBookId) || null }
          : identifySourceBook(`${lectureTitle} ${arabic}`);
        const refs = retrieveKb(arabic, 8, srcBook.book?.id || null).map((h) => ({
          kind: h.kind, id: h.id, score: h.score,
          arabic: h.entry.arabic || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
          english: h.entry.english || h.entry.english_title || '',
          bengali: h.entry.bengali || h.entry.bengali_title || '',
          source: h.entry.source_reference || h.entry.verified_editions?.[0] || h.entry.known_for || '',
        }));
        return json({
          sourceBook: srcBook.identified
            ? { identified: true, id: srcBook.book.id, domain: srcBook.book.domain, arabicTitle: srcBook.book.arabic_title, englishTitle: srcBook.book.english_title, bengaliTitle: srcBook.book.bengali_title, author: srcBook.book.author_arabic }
            : { identified: false, book: null },
          references: refs,
          safety: evaluateSafety(arabic, translation, lang),
        }, 200, origin, env);
      }

      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const ipHash = await sha256Hex(`${env.IP_HASH_SALT || 'dv'}:${ip}`);
      const userKey = (request.headers.get('x-user-gemini-key') || '').trim();
      const usingPersonalKey = Boolean(userKey);
      const effectiveKey = (userKey || env.GEMINI_API_KEY || '').trim();

      if (request.method === 'POST' && pathname === '/api/session/token') {
        const body = await readJson(request);
        const lang = body.targetLanguage === 'bn' ? 'bn' : 'en';
        const voiceId = String(body.voiceId || 'auto').trim();
        if (!SUPPORTED_LIVE_VOICES.some((v) => v.id === voiceId)) {
          return json({ error: 'Unsupported or non-male voice selected.' }, 400, origin, env);
        }
        if (!effectiveKey) {
          return json({ code: 'API_KEY_MISSING', error: 'Server free-tier key missing. Open Settings to paste your personal free Gemini key (RAM-only).' }, 503, origin, env);
        }

        const ledger = await getLedgerRow(env);
        if (!usingPersonalKey) {
          if (Number(ledger?.cooldown_until_ms || 0) > Date.now()) {
            return json({ code: 'RESOURCE_EXHAUSTED', error: 'Shared free-tier cooldown active. Wait briefly or enter your own free Gemini key in Settings.', quota: formatQuota(ledger, env) }, 429, origin, env);
          }
          if (Number(ledger?.sessions_started || 0) >= Number(env.DAILY_SESSION_LIMIT || 40)) {
            return json({ code: 'DAILY_LIMIT', error: 'Shared free-tier daily session cap reached. Enter your own free Gemini key in Settings (in memory only) to continue.', quota: formatQuota(ledger, env) }, 429, origin, env);
          }
          const rate = await bumpIpRate(env, ipHash, 'token', Number(env.IP_TOKENS_PER_HOUR || 12));
          if (!rate.ok) {
            return json({ code: 'RATE_LIMITED', error: 'Too many live sessions started this hour from your IP. Please wait and retry.', quota: formatQuota(ledger, env) }, 429, origin, env);
          }
        }

        const srcBook = body.activeBookId
          ? { identified: Boolean(KB_BOOKS.find((b) => b.id === body.activeBookId)), book: KB_BOOKS.find((b) => b.id === body.activeBookId) || null }
          : identifySourceBook(String(body.lectureTitle || ''));

        const model = env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate';
        const ttlMin = Math.min(Number(env.EPHEMERAL_TOKEN_TTL_MINUTES || 30), 60);
        const now = Date.now();
        const expireTime = new Date(now + ttlMin * 60_000).toISOString();
        const newSessionExpireTime = new Date(now + 60_000).toISOString();
        const generationConfig = {
          responseModalities: ['AUDIO'],
          translationConfig: { targetLanguageCode: lang, echoTargetLanguage: false },
        };
        if (voiceId !== 'auto') {
          generationConfig.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId } } };
        }

        const authRes = await fetch(`${GEMINI_API_BASE}/v1beta/auth_tokens`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': effectiveKey },
          body: JSON.stringify({
            uses: 1,
            expireTime,
            newSessionExpireTime,
            bidiGenerateContentSetup: {
              model: `models/${model}`,
              systemInstruction: { parts: [{ text: buildInstruction(lang, srcBook.book) }] },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              generationConfig,
            },
          }),
        });
        const authData = await authRes.json().catch(() => null);
        if (!authRes.ok || !authData?.name) {
          if (authRes.status === 429 && !usingPersonalKey) {
            await env.DB.prepare('UPDATE daily_quota_ledger SET cooldown_until_ms = ?, last_rate_limit_msg = ? WHERE date_utc = ?')
              .bind(Date.now() + 60_000, 'Gemini free-tier 429', todayUtc()).run();
          }
          return json({ code: authRes.status === 429 ? 'RESOURCE_EXHAUSTED' : 'TOKEN_MINT_FAILED', error: authData?.error?.message || `Gemini auth_tokens HTTP ${authRes.status}` }, authRes.status || 502, origin, env);
        }

        if (!usingPersonalKey) {
          await env.DB.prepare('UPDATE daily_quota_ledger SET sessions_started = sessions_started + 1 WHERE date_utc = ?').bind(todayUtc()).run();
        }
        const updatedLedger = await getLedgerRow(env);
        return json({
          sessionId: crypto.randomUUID(),
          wsUrl: `${WS_CONSTRAINED_BASE}?access_token=${encodeURIComponent(authData.name)}`,
          model: `models/${model}`,
          targetLanguage: lang,
          voiceId,
          sourceBookIdentified: srcBook.identified,
          sourceBookTitle: srcBook.book ? srcBook.book.english_title : null,
          expireTime,
          newSessionExpireTime,
          quota: formatQuota(updatedLedger, env),
        }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/session/heartbeat') {
        const body = await readJson(request);
        const delta = Math.max(0, Math.min(30, Number(body.deltaAudioSeconds) || 0));
        if (delta > 0 && !usingPersonalKey) {
          await env.DB.prepare('UPDATE daily_quota_ledger SET total_audio_seconds = total_audio_seconds + ? WHERE date_utc = ?').bind(delta, todayUtc()).run();
        }
        const ledger = await getLedgerRow(env);
        return json({ ok: true, quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/session/rate-limit') {
        const body = await readJson(request);
        const sec = Math.max(15, Math.min(Number(body.cooldownSeconds) || 60, 300));
        if (!usingPersonalKey) {
          await env.DB.prepare('UPDATE daily_quota_ledger SET cooldown_until_ms = ?, last_rate_limit_msg = ? WHERE date_utc = ?')
            .bind(Date.now() + sec * 1000, String(body.message || 'Rate limit').slice(0, 180), todayUtc()).run();
        }
        const ledger = await getLedgerRow(env);
        return json({ ok: true, quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/session/end') {
        const ledger = await getLedgerRow(env);
        return json({ ok: true, quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/modular/translate-chunk') {
        const body = await readJson(request, MAX_MODULAR_BODY);
        const t0 = performance.now();
        const lang = body.targetLanguage === 'bn' ? 'bn' : 'en';
        const voiceSpec = CLOUD_STUDIO_VOICES.find((v) => v.id === body.voiceId) || CLOUD_STUDIO_VOICES[0];
        if (!effectiveKey) {
          return json({ code: 'API_KEY_MISSING', error: 'GEMINI_API_KEY missing.' }, 503, origin, env);
        }
        if (!usingPersonalKey) {
          const rate = await bumpIpRate(env, ipHash, 'chunk', Number(env.IP_CHUNKS_PER_HOUR || 120));
          if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Hourly modular chunk cap reached for this IP.' }, 429, origin, env);
        }
        if (!body.pcm16kBase64) return json({ error: 'Missing pcm16kBase64' }, 400, origin, env);
        const rawPcm = b64ToBytes(body.pcm16kBase64);
        const aligned = rawPcm.subarray(0, rawPcm.byteLength - (rawPcm.byteLength % 2));
        if (aligned.byteLength < 3200) return json({ error: 'Audio chunk too short' }, 400, origin, env);
        const rms = Number(rmsInt16Bytes(aligned).toFixed(4));
        const inputDurationSec = Number((aligned.byteLength / 32000).toFixed(2));
        if (rms < SILENCE_RMS_THRESHOLD) {
          return json({ ok: true, skippedSilent: true, reason: `Silent chunk (RMS ${rms.toFixed(4)}).`, inputDurationSec, inputRms: rms, audioBytes: 0, audioBase64: '', timings: { asrMs: 0, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - t0) } }, 200, origin, env);
        }

        const modModel = env.GEMINI_MODULAR_MODEL || 'gemini-3.5-flash-lite';
        const ttsModel = env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
        const wavIn = buildWavFromPcm16k(aligned);

        const tAsr = performance.now();
        const asr = await callGeminiFlashJson(
          effectiveKey, modModel,
          [{ inlineData: { mimeType: 'audio/wav', data: bytesToB64(wavIn) } }, { text: 'Return strict JSON: {"is_speech": boolean, "arabic_transcript": string, "uncertain_spans": string[]}' }],
          'You are a classical Arabic ASR transcriber for Islamic lectures. Transcribe ONLY what is clearly spoken. If silent/noise, set is_speech=false.'
        );
        const asrMs = Math.round(performance.now() - tAsr);
        const arabic = String(asr.arabic_transcript || '').trim();
        if (!asr.is_speech || !arabic) {
          return json({ ok: true, skippedSilent: true, reason: 'No intelligible Arabic speech detected.', inputDurationSec, inputRms: rms, audioBytes: 0, audioBase64: '', timings: { asrMs, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - t0) } }, 200, origin, env);
        }

        const tKb = performance.now();
        const srcBook = body.activeBookId
          ? { identified: Boolean(KB_BOOKS.find((b) => b.id === body.activeBookId)), book: KB_BOOKS.find((b) => b.id === body.activeBookId) || null }
          : identifySourceBook(`${body.lectureTitle || ''} ${arabic}`);
        const hits = retrieveKb(arabic, 8, srcBook.book?.id || null);
        const kbHints = hits.map((h) => `${h.entry.arabic || h.entry.arabic_title || ''} => ${lang === 'bn' ? (h.entry.bengali || h.entry.bengali_title || '') : (h.entry.english || h.entry.english_title || '')}`).join('; ');
        const kbMs = Math.round(performance.now() - tKb);

        const tMt = performance.now();
        const prevAr = Array.isArray(body.rollingArabicContext) ? body.rollingArabicContext.slice(-4).map((s) => String(s || '').trim()).filter(Boolean).join(' | ') : '';
        const prevTargetList = Array.isArray(body.rollingTargetContext) ? body.rollingTargetContext.slice(-3).map((s) => String(s || '').trim()).filter(Boolean) : [];
        const prevTarget = prevTargetList.join(' | ');
        const lastTarget = prevTargetList.length ? prevTargetList[prevTargetList.length - 1] : '';
        const mtRules = lang === 'bn'
          ? 'প্রাকৃতিক ও মর্যাদাপূর্ণ বাংলাদেশি বাংলা বাক্যগঠনে (SOV) অনুবাদ করুন। শুধুমাত্র যা বলা হয়েছে তাই অনুবাদ করুন। কথ্য খালিজি সংযোগশব্দ (يعني, طيب, هذي, وش, نشوف) স্বাভাবিকভাবে মসৃণ করুন। বক্তা না বললে আয়াত নম্বর বা হাদীসের মান (সহীহ/হাসান/যঈফ) যুক্ত করবেন না। সকল সংখ্যা, তারিখ ও অধ্যায় নম্বর হুবহু রাখুন। না-বোধক বাক্য এবং পরিভাষা (الوجوب=ওয়াজিব, إسناده=সনদ, العبادة=ইবাদত, التكييف=তাকয়ীফ) রক্ষা করুন।'
          : 'Restructure classical Arabic VSO/nominal chains into clear, dignified formal English suitable for speech. Translate ONLY what is spoken. Smooth Gulf fillers (يعني, طيب, هذي, وش, نشوف) naturally. Never fabricate verse numbers or Hadith grades (sahih/authentic/hasan/weak) unless spoken. Preserve all spoken numbers, dates, chapter numbers, negations, scholar names, and verified terms (الوجوب=obligation/wajib, إسناده=chain, العبادة=worship, التكييف=specifying how).';
        const mt = await callGeminiFlashJson(
          effectiveKey, modModel,
          [{ text: `Translate this classical Arabic Islamic lecture excerpt into ${lang === 'bn' ? 'natural, dignified Bangladeshi Bengali (বাংলা)' : 'clear, dignified formal English'}.\n${mtRules}\n${prevAr ? `Previous Arabic context (do not re-translate): ${prevAr}\n` : ''}${prevTarget ? `Previous ${lang.toUpperCase()} context (for terminology & pronoun consistency only — do not repeat): ${prevTarget}\n` : ''}${srcBook.identified ? `Source Book: ${srcBook.book.english_title}\n` : ''}${kbHints ? `KB Glossary: ${kbHints}\n` : ''}Arabic:\n${arabic}\nReturn strict JSON: {"translation": string, "uncertain": boolean}` }],
          'Exact classical Arabic Islamic lecture translator. Zero commentary, invented Hadith grades, or fabricated citations.'
        );
        const dedup = dedupBoundaryOverlap(lastTarget, String(mt.translation || '').trim());
        const translation = dedup.text;
        const mtMs = Math.round(performance.now() - tMt);

        const safety = evaluateSafety(arabic, translation, lang);
        const blocked = safety.status === 'BLOCK_CRITICAL_ERROR' || !translation;
        const tTts = performance.now();
        let audioBase64 = '';
        let audioBytes = 0;
        if (!blocked) {
          const tts = await callGeminiTts(effectiveKey, ttsModel, translation, voiceSpec.voiceName);
          audioBase64 = tts.wavBase64;
          audioBytes = Math.floor((audioBase64.length * 3) / 4);
        }
        const ttsMs = Math.round(performance.now() - tTts);
        if (!usingPersonalKey) {
          await env.DB.prepare('UPDATE daily_quota_ledger SET modular_chunks = modular_chunks + 1 WHERE date_utc = ?').bind(todayUtc()).run();
        }
        return json({
          ok: true,
          skippedSilent: false,
          blocked,
          spokenAudioBlocked: blocked,
          contentCategory: safety.contentCategory,
          engine: { asrMtBackend: `cloudflare/${modModel}`, ttsEngine: `${ttsModel} (${voiceSpec.voiceName})`, voiceId: voiceSpec.id, voiceLabel: voiceSpec.label, voiceGender: 'male', license: voiceSpec.license },
          inputDurationSec,
          inputRms: rms,
          arabic,
          translation,
          deduplicated: { overlapWordsRemoved: dedup.overlapWordsRemoved },
          sourceBook: srcBook.identified ? { identified: true, id: srcBook.book.id, domain: srcBook.book.domain, arabicTitle: srcBook.book.arabic_title, englishTitle: srcBook.book.english_title, bengaliTitle: srcBook.book.bengali_title, author: srcBook.book.author_arabic } : { identified: false, book: null },
          kbHits: hits.map((h) => ({ kind: h.kind, id: h.id, score: h.score, arabic: h.entry.arabic || h.entry.arabic_title || '', english: h.entry.english || h.entry.english_title || '', bengali: h.entry.bengali || h.entry.bengali_title || '', source: h.entry.source_reference || '' })),
          safety,
          audioBase64,
          audioMimeType: 'audio/wav',
          audioBytes,
          timings: { asrMs, kbMs, mtMs, ttsMs, totalMs: Math.round(performance.now() - t0) },
        }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/tts/preview') {
        const body = await readJson(request);
        const voiceSpec = CLOUD_STUDIO_VOICES.find((v) => v.id === body.voiceId);
        if (!voiceSpec) {
          return json({ error: 'Use bundled preview URL on Cloudflare Pages or select a Gemini Studio male voice.' }, 400, origin, env);
        }
        if (!effectiveKey) return json({ error: 'GEMINI_API_KEY missing.' }, 503, origin, env);
        const tts = await callGeminiTts(effectiveKey, env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts', body.text || 'In Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed and Shirk.', voiceSpec.voiceName);
        if (!usingPersonalKey) {
          await env.DB.prepare('UPDATE daily_quota_ledger SET tts_previews = tts_previews + 1 WHERE date_utc = ?').bind(todayUtc()).run();
        }
        const bytes = b64ToBytes(tts.wavBase64);
        return new Response(bytes, { status: 200, headers: { 'Content-Type': tts.mimeType, 'Content-Length': String(bytes.byteLength), ...corsHeaders(origin, env) } });
      }

      return json({ error: 'Not found' }, 404, origin, env);
    } catch (err) {
      return json({ code: err.code || 'INTERNAL_ERROR', error: err.message || 'Server error' }, err.statusCode || 500, origin, env);
    }
  },
};
