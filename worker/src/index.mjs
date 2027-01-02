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

import { KB_GLOSSARY, KB_SCHOLARS, KB_BOOKS, KB_TERMINOLOGY_BN_EN } from './kb-bundle.mjs';
import {
  GOOGLE_TOKEN_ENDPOINT,
  SESSION_COOKIE_NAME,
  buildGoogleAuthorizeUrl,
  formatPublicUser,
  formatWorkSession,
  isAllowedRedirectUri,
  parseCookies,
  randomBase64Url,
  sanitizeReturnTo,
  serializeSessionCookie,
  sha256Base64Url,
  sha256Hex,
  validateWorkSessionInput,
  verifyGoogleIdToken,
} from './auth-crypto.mjs';
import {
  GOOGLE_BOOKMARK_LIMIT,
  GOOGLE_TRANSCRIPT_LIMIT,
  GUEST_BOOKMARK_LIMIT,
  GUEST_TRANSCRIPT_LIMIT,
  GUEST_TRANSCRIPT_RETENTION_DAYS,
  GUEST_TRANSCRIPT_RETENTION_MS,
  MAX_TRANSCRIPT_BODY_BYTES,
  bookmarkLimitForRole,
  escapeLikePattern,
  formatBookmark,
  formatTranscriptDetailRecord,
  formatTranscriptSegment,
  formatTranscriptSummary,
  generateSrtFromTranscript,
  parseBookmarkQuery,
  parseHistoryQuery,
  transcriptLimitForRole,
  validateBookmarkInput,
  validateTranscriptInput,
} from './learning-core.mjs';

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

const SUPPORTED_SOURCES = [
  { code: 'ar', label: 'Arabic (Classical Duroos)', nativeLabel: 'العربية' },
  { code: 'bn', label: 'Bangla (বাংলা)', nativeLabel: 'বাংলা' },
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'auto', label: 'Auto-Detect (AR / BN / EN)', nativeLabel: 'Auto' },
];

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
const NON_MULTI_WORD_RE = /[^\u0621-\u064A\u0980-\u09FF0-9A-Za-z\s]+/g;
const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const BENGALI_SCRIPT_RE = /[\u0980-\u09FF]/;
const VERSE_NUM_RE = /\b\d{1,3}:\d{1,3}\b/g;
const FOREIGN_SCRIPT_RE = /[\u0400-\u04FF\u0900-\u0963\u0966-\u097F\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF]/;
const TECH_ACRONYM_ALLOW = new Set(['api', 'http', 'https', 'json', 'tts', 'asr', 'khz', 'hz', 'ms', 'mb', 'gb', 'cpu', 'gpu', 'ai', 'websocket', 'pdf', 'wav', 'pcm', 'url', 'seo', 'pwa', 'ui', 'ux', 'en', 'bn', 'ar', 'ah', 'ok']);
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function normalizeMultilingual(text) {
  if (!text) return '';
  return normDigits(text)
    .normalize('NFC')
    .replace(/[\u200c\u200d]/g, '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(NON_MULTI_WORD_RE, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeTextForSpeechEdge(text, lang) {
  let out = String(text || '').normalize('NFC').trim()
    .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1')
    .replace(/[\u200c\u200d]/g, '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim();
  if (lang === 'bn') {
    const bnNum = (n) => String(n).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
    out = out
      .replace(/\b([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*kHz\b/gi, (_, n) => `${bnNum(n)} কিলোহার্টজ`)
      .replace(/\b([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*ms\b/gi, (_, n) => `${bnNum(n)} মিলিসেকেন্ড`)
      .replace(/([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*%/g, (_, n) => `${bnNum(n)} শতাংশ`)
      .replace(/\bWebSocket\b/gi, 'ওয়েবসকেট')
      .replace(/\bAPI\b/g, 'এপিআই')
      .replace(/([\u0980-\u09FF])-([\u0980-\u09FF])/g, '$1 $2');
  } else {
    out = out
      .replace(/\b(\d+(?:\.\d+)?)\s*kHz\b/gi, '$1 kilohertz')
      .replace(/\b(\d+(?:\.\d+)?)\s*ms\b/gi, '$1 milliseconds')
      .replace(/\b(\d+(?:\.\d+)?)\s*%/g, '$1 percent')
      .replace(/\bWebSocket\b/g, 'web socket');
  }
  if (out.length <= 900) return out;
  const slice = out.slice(0, 900);
  const idx = Math.max(slice.lastIndexOf('।'), slice.lastIndexOf('.'), slice.lastIndexOf('?'), slice.lastIndexOf('!'));
  return (idx >= 400 ? slice.slice(0, idx + 1) : slice.slice(0, Math.max(1, slice.lastIndexOf(' ')))).trim();
}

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

const MULTI_KB_DOCS = [
  ...KB_TERMINOLOGY_BN_EN.map((t) => {
    const phrases = [...new Set([t.en, t.bn, t.ar || '', ...(t.aliases_en || []), ...(t.aliases_bn || [])].map(normalizeMultilingual).filter((p) => p.length >= 2))];
    const tokens = new Set(phrases.flatMap((p) => p.split(' ')).filter((x) => x.length >= 2));
    return { kind: 'bn_en', id: t.id, phrases, tokens, entry: t };
  }),
  ...KB_GLOSSARY.map((e) => {
    const phrases = [...new Set([e.arabic, e.transliteration || '', ...(e.alternatives || [])].map(normalizeMultilingual).filter((p) => p.length >= 2))];
    const tokens = new Set(phrases.flatMap((p) => p.split(' ')).filter((x) => x.length >= 2));
    return { kind: 'term', id: e.id, phrases, tokens, entry: e };
  }),
  ...KB_SCHOLARS.map((s) => {
    const phrases = [...new Set([...(s.arabic_names || []), s.english || '', s.bengali || ''].map(normalizeMultilingual).filter((p) => p.length >= 2))];
    const tokens = new Set(phrases.flatMap((p) => p.split(' ')).filter((x) => x.length >= 2));
    return { kind: 'scholar', id: s.id, phrases, tokens, entry: s };
  }),
  ...KB_BOOKS.map((b) => {
    const phrases = [...new Set([b.arabic_title, b.english_title || '', b.bengali_title || '', b.transliteration || ''].map(normalizeMultilingual).filter((p) => p.length >= 2))];
    const tokens = new Set(phrases.flatMap((p) => p.split(' ')).filter((x) => x.length >= 2));
    return { kind: 'book', id: b.id, phrases, tokens, entry: b };
  }),
];

function retrieveKbMultilingual(query, srcLang = 'auto', topK = 8, activeBookId = null) {
  if (srcLang === 'ar') return retrieveKb(query, topK, activeBookId);
  const normQ = normalizeMultilingual(query);
  if (!normQ) return [];
  const padded = ` ${normQ} `;
  const qToks = new Set(normQ.split(' ').filter((x) => x.length >= 2));
  const scored = [];
  for (const d of MULTI_KB_DOCS) {
    let score = 0;
    let exact = false;
    for (const ph of d.phrases) {
      if (ph.length >= 2 && padded.includes(` ${ph} `)) { score += 11 + Math.min(6, ph.split(' ').length * 1.4); exact = true; break; }
    }
    if (!exact) {
      let overlap = 0;
      for (const t of qToks) if (d.tokens.has(t)) overlap += 1;
      if (overlap >= 2) score += overlap * 2.1;
    }
    if (activeBookId && d.kind === 'book' && d.id === activeBookId) score = Math.max(score + 20, 200);
    if (d.kind === 'bn_en' && score > 0) score += 2;
    if (score >= 2.8) scored.push({ kind: d.kind, id: d.id, score: Number(score.toFixed(2)), entry: d.entry });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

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

const ALLOWED_HYPHEN_REDUPS = new Set([
  'ধীরে', 'মাঝে', 'আস্তে', 'পাশে', 'সাথে', 'কখনো', 'বার', 'এক', 'ছোট', 'বড়', 'ভালো',
  'নতুন', 'ভিন্ন', 'আলাদা', 'নিজ', 'একটু', 'দিন', 'মাস', 'বছর', 'সকাল', 'রাত',
  'fifty', 'bye', 'so', 'no', 'blah',
]);
const SENTENCE_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out',
  'has', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see', 'two', 'who', 'did', 'get', 'let',
  'put', 'say', 'she', 'too', 'use', 'that', 'this', 'with', 'from', 'they', 'been', 'have', 'were',
  'will', 'into', 'than', 'then', 'them', 'what', 'when', 'your', 'also', 'only', 'just', 'about',
  'এবং', 'কিন্তু', 'তবে', 'হলো', 'হয়', 'করা', 'করে', 'করেছেন', 'একটি', 'এই', 'সেই', 'তার', 'তাঁর',
  'জন্য', 'থেকে', 'নিয়ে', 'দিয়ে', 'হয়ে', 'বলে',
]);
const BN_NOMINAL_SUFFIXES = [
  'গুলোর', 'সমূহের', 'টির', 'টার', 'গুলো', 'গুলি', 'সমূহ', 'েরা', 'ের', 'এর', 'তে', 'কে', 'টি', 'টা', 'গণ', 'রা', 'র', 'ে', 'ও', 'ই',
];

function dedupBoundaryOverlap(prevText, currText, minWords = 2, maxWords = 8) {
  const prevRaw = String(prevText || '').trim();
  const currRaw = String(currText || '').trim();
  if (!prevRaw || !currRaw) return { text: currRaw, overlapWordsRemoved: 0, duplicateSentenceRemoved: false };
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
      if (rem.length > 0) return { text: rem, overlapWordsRemoved: k, duplicateSentenceRemoved: false };
    }
  }
  const currSentences = currRaw.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
  if (currSentences.length >= 2) {
    const prevSentences = prevRaw.split(/(?<=[.!?।])\s+/).map((s) => s.trim()).filter(Boolean);
    const contentWords = (s) => new Set(s.split(/\s+/).map(normTok).filter((w) => w.length >= 3 && !SENTENCE_STOPWORDS.has(w)));
    const prevWords = contentWords(prevSentences[prevSentences.length - 1] || prevRaw);
    const firstWords = contentWords(currSentences[0]);
    if (firstWords.size >= 3 && prevWords.size >= 3) {
      let shared = 0;
      for (const w of firstWords) if (prevWords.has(w)) shared += 1;
      if (shared >= 3 && shared / firstWords.size >= 0.75 && firstWords.size - shared <= 1) {
        const remaining = currSentences.slice(1).join(' ').trim();
        if (remaining) return { text: remaining, overlapWordsRemoved: currSentences[0].split(/\s+/).filter(Boolean).length, duplicateSentenceRemoved: true };
      }
    }
  }
  return { text: currRaw, overlapWordsRemoved: 0, duplicateSentenceRemoved: false };
}

function matchesTermMorphEdge(candidate, lowOut, targetLanguage) {
  const cand = String(candidate || '').normalize('NFC').toLowerCase().trim();
  if (cand.length < 2 || cand.length > 36) return false;
  const hay = String(lowOut || '').normalize('NFC').toLowerCase();
  if (!hay) return false;
  if (targetLanguage === 'bn') {
    if (hay.includes(cand)) return true;
    if (cand.length < 3) return false;
    const stems = cand.endsWith('হ') && cand.length >= 4 ? [cand, cand.slice(0, -1)] : [cand];
    const tokens = hay.split(/[\s,.;:!?'"()\[\]{}।—–\-/]+/).filter(Boolean);
    for (const tok of tokens) {
      for (const st of stems) {
        if (tok === st) return true;
        if (tok.startsWith(st) && BN_NOMINAL_SUFFIXES.includes(tok.slice(st.length))) return true;
      }
    }
    return false;
  }
  if (cand.length < 3) return hay.includes(cand);
  return new RegExp(`\\b${cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es|'s|’s)?\\b`, 'i').test(hay);
}

function shouldRefineEdge(hits, translation, targetLanguage, safety, modelUncertain, forceTwoPass) {
  if (forceTwoPass || modelUncertain || !String(translation || '').trim()) return true;
  if (safety.criticalCount > 0 || (safety.warnings && safety.warnings.length > 0)) return true;
  const lowOut = String(translation || '').normalize('NFC').toLowerCase();
  for (const h of (hits || []).slice(0, 6)) {
    const dom = h.entry?.domain || h.kind;
    const highPrio = h.kind === 'term' || h.kind === 'scholar' || (h.kind === 'bn_en' && (['islamic', 'proper_noun', 'technical'].includes(dom) || Number(h.score || 0) >= 12));
    if (!highPrio) continue;
    const rawTarget = targetLanguage === 'bn' ? (h.entry?.bengali || h.entry?.bn || '') : (h.entry?.english || h.entry?.en || '');
    const aliases = targetLanguage === 'bn' ? (h.entry?.aliases_bn || []) : (h.entry?.aliases_en || h.entry?.alternatives || []);
    const variants = [];
    if (rawTarget) {
      const base = String(rawTarget).split('—')[0].trim();
      const paren = base.match(/\(([^)]+)\)/);
      const core = base.split('(')[0].trim();
      if (core) variants.push(core);
      if (paren?.[1]) for (const p of paren[1].split(/[,/]/)) if (p.trim()) variants.push(p.trim());
    }
    for (const a of aliases) { const c = String(a || '').split('(')[0].split('—')[0].trim(); if (c) variants.push(c); }
    const uniq = [...new Set(variants.map((v) => v.normalize('NFC').toLowerCase()).filter((v) => v.length >= 2 && v.length <= 36))];
    if (uniq.length > 0 && !uniq.some((v) => matchesTermMorphEdge(v, lowOut, targetLanguage))) return true;
  }
  return false;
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

function evaluateSafety(arabic, translation, lang, sourceLanguage = 'ar') {
  const normAr = normalizeArabic(arabic);
  const lowSrc = String(arabic || '').normalize('NFC').toLowerCase();
  const lowOut = String(translation || '').normalize('NFC').toLowerCase();
  const criticalErrors = [];
  const warnings = [];
  const protectedHits = [];
  if (!String(translation || '').trim()) {
    return { status: 'FLAG_UNCERTAIN', passed: false, action: 'hold_for_review', confidence: 0, criticalCount: 0, criticalErrors: [], warnings: ['EMPTY_TRANSLATION'], flags: [{ severity: 'warning', detail: 'EMPTY_TRANSLATION' }], protectedHits: [], containsQuranOrHadithCue: false, contentCategory: 'translation' };
  }
  if (FOREIGN_SCRIPT_RE.test(translation)) criticalErrors.push('FOREIGN_SCRIPT_CORRUPTION');
  if (ARABIC_SCRIPT_RE.test(translation)) warnings.push('UNTRANSLATED_ARABIC_SCRIPT_LEAK');
  if (lang === 'en' && sourceLanguage === 'bn' && BENGALI_SCRIPT_RE.test(translation)) warnings.push('UNTRANSLATED_BENGALI_SCRIPT_LEAK');
  if (lang === 'bn' && sourceLanguage === 'en') {
    const latin = (translation.match(/[A-Za-z]{2,}/g) || []).filter((w) => !TECH_ACRONYM_ALLOW.has(w.toLowerCase()));
    if (latin.length >= 4) warnings.push(`UNTRANSLATED_ENGLISH_PROSE (${latin.slice(0, 4).join(', ')})`);
  }
  if (sourceLanguage === 'bn' || sourceLanguage === 'en' || sourceLanguage === 'auto') {
    const biGuards = [
      { bn: ['ইবাদত', 'ইবাদাত'], en: ['worship', 'ibadah'], badBn: ['পূজা'], badEn: [] },
      { bn: ['ওয়াজিব', 'আবশ্যক', 'বাধ্যতামূলক', 'ফরয'], en: ['obligatory', 'obligation', 'wajib', 'duty'], badBn: ['অপরাধ', 'গুনাহ'], badEn: ['crime', 'sin'] },
      { bn: ['শিরক', 'শির্ক'], en: ['shirk', 'polytheism'], badBn: ['একত্ববাদ'], badEn: ['monotheism'] },
      { bn: ['সনদ', 'ইসনাদ'], en: ['chain of narration', 'isnad'], badBn: ['ইস্তেমাল', 'ব্যবহার'], badEn: ['usage'] },
    ];
    for (const bg of biGuards) {
      const srcHits = sourceLanguage === 'bn' ? bg.bn : sourceLanguage === 'en' ? bg.en : [...bg.bn, ...bg.en];
      if (!srcHits.some((v) => lowSrc.includes(v.normalize('NFC').toLowerCase()))) continue;
      for (const bad of (lang === 'bn' ? bg.badBn : bg.badEn)) {
        if (lowOut.includes(bad.normalize('NFC').toLowerCase())) criticalErrors.push(`CRITICAL_REVERSAL (${bad})`);
      }
    }
  }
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
  // Repetition / stutter check (3x whitespace tokens + unwanted hyphenated doubles)
  const rToks = lowOut.split(/\s+/).filter(Boolean);
  for (let i = 0; i < rToks.length - 2; i += 1) {
    if (rToks[i].length >= 3 && rToks[i] === rToks[i + 1] && rToks[i] === rToks[i + 2]) {
      warnings.push(`REPETITION_STUTTER (${rToks[i]})`);
      break;
    }
  }
  const hyphenDupRe = /(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{3,})\s*[-–—]\s*\1(?=$|[^\p{L}\p{M}])/gu;
  let hdMatch;
  while ((hdMatch = hyphenDupRe.exec(lowOut)) !== null) {
    const word = hdMatch[1];
    if (!ALLOWED_HYPHEN_REDUPS.has(word)) {
      warnings.push(`REPETITION_STUTTER (${word}-${word})`);
      break;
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
    h['Access-Control-Allow-Credentials'] = 'true';
    h['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, x-darsvoice-csrf, x-user-gemini-key, x-idempotency-key';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}

function json(data, status, origin, env, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin, env), ...extraHeaders },
  });
}

function isAllowedPagesHost(urlObj, env) {
  return isAllowedOrigin(urlObj.origin, env) && urlObj.hostname.endsWith('.pages.dev');
}

function resolveCookieMode(urlObj, origin, env) {
  const isHttps = urlObj.protocol === 'https:';
  const sameOriginOrPages = isAllowedPagesHost(urlObj, env) || !origin || origin === urlObj.origin;
  if (sameOriginOrPages) {
    // First-party host-only cookies (no Domain=, HttpOnly, Secure on HTTPS, SameSite=Lax).
    return { isHttps, crossSite: false };
  }
  const explicitCrossSite = String(env.COOKIE_SAMESITE || '').trim().toLowerCase() === 'none';
  return { isHttps, crossSite: isHttps && explicitCrossSite };
}

function resolveAppOrigin(urlObj, env) {
  if (isAllowedPagesHost(urlObj, env)) {
    return urlObj.origin;
  }
  return env.PRODUCTION_ORIGIN || 'https://darsvoice.pages.dev';
}

function redirectEdge(location, setCookieHeader = null) {
  const h = { Location: location, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (setCookieHeader) h['Set-Cookie'] = setCookieHeader;
  return new Response(null, { status: 302, headers: h });
}

function getTierLimitsEdge(role, env) {
  if (role === 'google') {
    return {
      tier: 'google',
      dailySessionLimit: Number(env.AUTH_DAILY_SESSION_LIMIT || 25),
      dailyMinutesLimit: Number(env.AUTH_DAILY_MINUTES_LIMIT || 120),
      dailyChunksLimit: Number(env.AUTH_DAILY_CHUNKS_LIMIT || 240),
      maxConcurrentSessions: Number(env.AUTH_MAX_CONCURRENT_SESSIONS || 2),
    };
  }
  return {
    tier: 'guest',
    dailySessionLimit: Number(env.GUEST_DAILY_SESSION_LIMIT || 8),
    dailyMinutesLimit: Number(env.GUEST_DAILY_MINUTES_LIMIT || 30),
    dailyChunksLimit: Number(env.GUEST_DAILY_CHUNKS_LIMIT || 80),
    maxConcurrentSessions: Number(env.GUEST_MAX_CONCURRENT_SESSIONS || 1),
  };
}

async function resolveSessionEdge(env, rawToken) {
  if (!rawToken || rawToken.length < 16 || rawToken.length > 256) return null;
  try {
    const tokenHash = await sha256Hex(rawToken);
    const now = Date.now();
    const row = await env.DB.prepare(
      `SELECT s.token_hash, s.user_id, s.kind, s.expires_at_ms, s.revoked_at_ms,
              u.id, u.email, u.display_name, u.avatar_url, u.role, u.created_at_ms
         FROM auth_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    ).bind(tokenHash).first();
    if (!row || row.revoked_at_ms !== null || Number(row.expires_at_ms) <= now) return null;
    await env.DB.prepare('UPDATE auth_sessions SET last_seen_at_ms = ? WHERE token_hash = ?').bind(now, tokenHash).run();
    return { tokenHash, user: formatPublicUser(row) };
  } catch {
    return null;
  }
}

async function getAccountQuotaEdge(env, user, ipHash) {
  const role = user?.role === 'google' ? 'google' : 'guest';
  const limits = getTierLimitsEdge(role, env);
  const dateUtc = todayUtc();
  const nextResetMs = Date.parse(`${dateUtc}T00:00:00.000Z`) + 24 * 3600_000;
  try {
    const uRow = user?.id
      ? await env.DB.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').bind(user.id, dateUtc).first()
      : null;
    const ipRow = role !== 'google' && ipHash
      ? await env.DB.prepare('SELECT * FROM ip_daily_usage WHERE ip_hash = ? AND date_utc = ?').bind(ipHash, dateUtc).first()
      : null;
    const sessionsStarted = Math.max(Number(uRow?.sessions_started || 0), Number(ipRow?.guest_sessions_started || 0));
    const audioSec = Math.max(Number(uRow?.total_audio_seconds || 0), Number(ipRow?.guest_audio_seconds || 0));
    const chunks = Math.max(Number(uRow?.modular_chunks || 0), Number(ipRow?.guest_modular_chunks || 0));
    return {
      accountTier: limits.tier,
      todayDateUtc: dateUtc,
      nextResetUtc: new Date(nextResetMs).toISOString(),
      sessionsStartedToday: sessionsStarted,
      dailySessionLimit: limits.dailySessionLimit,
      dailyMinutesUsed: Number((audioSec / 60).toFixed(2)),
      dailyMinutesLimit: limits.dailyMinutesLimit,
      modularChunksToday: chunks,
      dailyChunksLimit: limits.dailyChunksLimit,
      ttsPreviewsToday: Number(uRow?.tts_previews || 0),
      activeSessions: Number(uRow?.active_sessions || 0),
      maxConcurrentSessions: limits.maxConcurrentSessions,
    };
  } catch {
    return {
      accountTier: limits.tier,
      todayDateUtc: dateUtc,
      nextResetUtc: new Date(nextResetMs).toISOString(),
      sessionsStartedToday: 0,
      dailySessionLimit: limits.dailySessionLimit,
      dailyMinutesUsed: 0,
      dailyMinutesLimit: limits.dailyMinutesLimit,
      modularChunksToday: 0,
      dailyChunksLimit: limits.dailyChunksLimit,
      ttsPreviewsToday: 0,
      activeSessions: 0,
      maxConcurrentSessions: limits.maxConcurrentSessions,
    };
  }
}

async function consumeQuotaEdge(env, user, ipHash, kind, idemKey) {
  const role = user?.role === 'google' ? 'google' : 'guest';
  const userId = user?.id || `anon:${ipHash.slice(0, 24)}`;
  const limits = getTierLimitsEdge(role, env);
  const dateUtc = todayUtc();
  const now = Date.now();
  try {
    if (idemKey) {
      const clean = String(idemKey).trim().slice(0, 128);
      if (clean) {
        const res = await env.DB.prepare(
          'INSERT OR IGNORE INTO quota_idempotency (idempotency_key, user_id, kind, created_at_ms) VALUES (?, ?, ?, ?)'
        ).bind(`${kind}:${userId}:${clean}`, userId, kind, now).run();
        if (Number(res?.meta?.changes || 0) === 0) {
          return { ok: true, idempotentReplay: true };
        }
      }
    }
    if (kind === 'session_start') {
      const q = await getAccountQuotaEdge(env, user, ipHash);
      if (q.dailyMinutesUsed >= limits.dailyMinutesLimit) {
        return { ok: false, code: role === 'guest' ? 'GUEST_DAILY_MINUTES_LIMIT' : 'ACCOUNT_DAILY_MINUTES_LIMIT', error: `Daily listening limit (${limits.dailyMinutesLimit} min) reached.` };
      }
      if (role !== 'google' && ipHash) {
        // Atomic single-statement conditional gate on D1 primary prevents concurrent TOCTOU over-admission.
        const gate = await env.DB.prepare(
          `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
           SELECT ?, ?, 1, 0, 0, ?
            WHERE COALESCE((SELECT guest_sessions_started FROM ip_daily_usage WHERE ip_hash = ? AND date_utc = ?), 0) < ?
              AND COALESCE((SELECT sessions_started FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?
           ON CONFLICT(ip_hash, date_utc) DO UPDATE SET
             guest_sessions_started = ip_daily_usage.guest_sessions_started + 1,
             updated_at_ms = excluded.updated_at_ms
           WHERE ip_daily_usage.guest_sessions_started < ?
             AND COALESCE((SELECT sessions_started FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?`
        ).bind(
          ipHash, dateUtc, now,
          ipHash, dateUtc, limits.dailySessionLimit,
          userId, dateUtc, limits.dailySessionLimit,
          limits.dailySessionLimit,
          userId, dateUtc, limits.dailySessionLimit
        ).run();
        if (Number(gate?.meta?.changes || 0) !== 1) {
          return { ok: false, code: 'GUEST_DAILY_SESSION_LIMIT', error: `Daily session limit (${limits.dailySessionLimit}) reached.` };
        }
        await env.DB.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           VALUES (?, ?, 1, 0, 0, 0, 1, ?)
           ON CONFLICT(user_id, date_utc) DO UPDATE SET sessions_started = sessions_started + 1, active_sessions = active_sessions + 1, updated_at_ms = excluded.updated_at_ms`
        ).bind(userId, dateUtc, now).run();
      } else {
        const gate = await env.DB.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           SELECT ?, ?, 1, 0, 0, 0, 1, ?
            WHERE COALESCE((SELECT sessions_started FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?
           ON CONFLICT(user_id, date_utc) DO UPDATE SET
             sessions_started = user_daily_usage.sessions_started + 1,
             active_sessions = user_daily_usage.active_sessions + 1,
             updated_at_ms = excluded.updated_at_ms
           WHERE user_daily_usage.sessions_started < ?`
        ).bind(userId, dateUtc, now, userId, dateUtc, limits.dailySessionLimit, limits.dailySessionLimit).run();
        if (Number(gate?.meta?.changes || 0) !== 1) {
          return { ok: false, code: 'ACCOUNT_DAILY_SESSION_LIMIT', error: `Daily session limit (${limits.dailySessionLimit}) reached.` };
        }
      }
    } else if (kind === 'chunk') {
      if (role !== 'google' && ipHash) {
        // Atomic single-statement conditional gate on D1 primary prevents concurrent TOCTOU over-admission.
        const gate = await env.DB.prepare(
          `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
           SELECT ?, ?, 0, 0, 1, ?
            WHERE COALESCE((SELECT guest_modular_chunks FROM ip_daily_usage WHERE ip_hash = ? AND date_utc = ?), 0) < ?
              AND COALESCE((SELECT modular_chunks FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?
           ON CONFLICT(ip_hash, date_utc) DO UPDATE SET
             guest_modular_chunks = ip_daily_usage.guest_modular_chunks + 1,
             updated_at_ms = excluded.updated_at_ms
           WHERE ip_daily_usage.guest_modular_chunks < ?
             AND COALESCE((SELECT modular_chunks FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?`
        ).bind(
          ipHash, dateUtc, now,
          ipHash, dateUtc, limits.dailyChunksLimit,
          userId, dateUtc, limits.dailyChunksLimit,
          limits.dailyChunksLimit,
          userId, dateUtc, limits.dailyChunksLimit
        ).run();
        if (Number(gate?.meta?.changes || 0) !== 1) {
          return { ok: false, code: 'GUEST_DAILY_CHUNKS_LIMIT', error: `Daily modular chunk limit (${limits.dailyChunksLimit}) reached.` };
        }
        await env.DB.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           VALUES (?, ?, 0, 0, 1, 0, 0, ?)
           ON CONFLICT(user_id, date_utc) DO UPDATE SET modular_chunks = modular_chunks + 1, updated_at_ms = excluded.updated_at_ms`
        ).bind(userId, dateUtc, now).run();
      } else {
        const gate = await env.DB.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           SELECT ?, ?, 0, 0, 1, 0, 0, ?
            WHERE COALESCE((SELECT modular_chunks FROM user_daily_usage WHERE user_id = ? AND date_utc = ?), 0) < ?
           ON CONFLICT(user_id, date_utc) DO UPDATE SET
             modular_chunks = user_daily_usage.modular_chunks + 1,
             updated_at_ms = excluded.updated_at_ms
           WHERE user_daily_usage.modular_chunks < ?`
        ).bind(userId, dateUtc, now, userId, dateUtc, limits.dailyChunksLimit, limits.dailyChunksLimit).run();
        if (Number(gate?.meta?.changes || 0) !== 1) {
          return { ok: false, code: 'ACCOUNT_DAILY_CHUNKS_LIMIT', error: `Daily modular chunk limit (${limits.dailyChunksLimit}) reached.` };
        }
      }
    }
    return { ok: true, idempotentReplay: false };
  } catch (err) {
    if (/no such table/i.test(String(err?.message || ''))) {
      return { ok: true, idempotentReplay: false };
    }
    throw err;
  }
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

function buildInstruction(targetLang, sourceBook, sourceLanguage = 'ar') {
  if (sourceLanguage === 'bn' && targetLang === 'en') {
    return 'Translate this live Bangla (Bangladeshi Bengali) speech faithfully into clear, natural, native-sounding English. Preserve code-switched English technical terms (API latency, caching, WebSocket), proper nouns (Dhaka, scholars, books), numbers, dates, percentages, and Islamic terminology (Allah, Tawheed, Shirk, Sunnah, Aqidah, Wajib) accurately without commentary. If silent or unclear, remain silent.';
  }
  if (sourceLanguage === 'en' && targetLang === 'bn') {
    return 'Translate this live English speech faithfully into clear, natural Bangladeshi Bengali (বাংলা, SOV word order). Keep technical acronyms intelligible (API, WebSocket, kHz), preserve numbers, dates, percentages, and proper nouns, and use accurate Islamic terminology (আল্লাহ, তাওহীদ, শিরক, সুন্নাহ, আকীদা, সনদ, ওয়াজিব, ইবাদত). Never use "পূজা" for worship or "অপরাধ" for obligation. If silent or unclear, remain silent.';
  }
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

function extractBalancedObjEdge(raw) {
  const start = raw.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

function parseGeminiJsonEdge(raw, expectedSchema = 'asr_mt') {
  const cleaned = String(raw || '').trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!cleaned) { const e = new Error('Gemini Flash returned an empty response.'); e.code = 'EMPTY_MODEL_RESPONSE'; throw e; }
  let obj = null;
  try { obj = JSON.parse(cleaned); } catch {
    const bal = extractBalancedObjEdge(cleaned);
    if (bal) { try { obj = JSON.parse(bal); } catch { obj = null; } }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    const tm = cleaned.match(/"translation"\s*:\s*"((?:\\.|[^"\\])*)"/);
    const sm = cleaned.match(/"(?:source_transcript|arabic_transcript)"\s*:\s*"((?:\\.|[^"\\])*)"/);
    let tr = '', src = '';
    if (tm) { try { tr = JSON.parse(`"${tm[1]}"`); } catch {} }
    if (sm) { try { src = JSON.parse(`"${sm[1]}"`); } catch {} }
    if (tr.trim() || src.trim()) {
      obj = { is_speech: true, source_transcript: src, arabic_transcript: src, translation: tr, uncertain: true, uncertain_spans: [] };
    } else {
      const e = new Error('Could not parse structured JSON from Gemini Flash response.');
      e.code = 'MALFORMED_JSON';
      throw e;
    }
  }
  if (expectedSchema === 'mt') {
    const tr = typeof obj.translation === 'string' ? obj.translation.trim() : '';
    if (!tr) { const e = new Error('Gemini Flash MT JSON missing translation.'); e.code = 'MALFORMED_JSON'; throw e; }
    return { translation: tr, uncertain: Boolean(obj.uncertain) };
  }
  const src = typeof obj.source_transcript === 'string' ? obj.source_transcript : (typeof obj.arabic_transcript === 'string' ? obj.arabic_transcript : '');
  return {
    is_speech: typeof obj.is_speech === 'boolean' ? obj.is_speech : Boolean(src.trim()),
    detected_language: typeof obj.detected_language === 'string' ? obj.detected_language : '',
    source_transcript: src,
    arabic_transcript: src,
    translation: typeof obj.translation === 'string' ? obj.translation : '',
    uncertain: Boolean(obj.uncertain),
    uncertain_spans: Array.isArray(obj.uncertain_spans) ? obj.uncertain_spans.filter((x) => typeof x === 'string') : [],
  };
}

async function callGeminiFlashJson(apiKey, model, parts, systemInstruction, expectedSchema = 'asr_mt') {
  let jsonRetries = 0;
  while (true) {
    const activeParts = jsonRetries === 0 ? parts : [...parts, { text: 'Return ONE valid minified JSON object only with properly escaped quotes and no markdown.' }];
    let res;
    let data = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      res = await fetch(`${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: activeParts }],
          systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      });
      data = await res.json().catch(() => null);
      if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 3) break;
      const ra = Number.parseFloat(res.headers.get('retry-after') || '');
      const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(5000, Math.round(ra * 1000)) : 1400 * attempt;
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (!res.ok) {
      const err = new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
      err.statusCode = res.status;
      err.code = res.status === 429 ? 'RESOURCE_EXHAUSTED' : res.status === 503 ? 'UPSTREAM_503' : 'GEMINI_ERROR';
      throw err;
    }
    const raw = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    try {
      return parseGeminiJsonEdge(raw, expectedSchema);
    } catch (pe) {
      if ((pe.code === 'MALFORMED_JSON' || pe.code === 'EMPTY_MODEL_RESPONSE') && jsonRetries < 1) {
        jsonRetries += 1;
        continue;
      }
      pe.code = 'MALFORMED_JSON_EXHAUSTED';
      pe.statusCode = 502;
      throw pe;
    }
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

function resolveDemoMediaBase(request, env) {
  if (request?.headers?.get('x-darsvoice-proxy') === 'pages-service-binding') {
    return '';
  }
  return String(env?.PRODUCTION_ORIGIN || 'https://darsvoice.pages.dev').replace(/\/+$/, '');
}

function buildDemoCatalog(apiKeyConfigured, mediaBase = '') {
  const base = String(mediaBase || '').replace(/\/+$/, '');
  return {
    id: 'tawheed_salaf_demo',
    title: 'Classical Arabic Lecture Demonstration — Tawheed, Shirk & the Salaf',
    provenance: 'Locally generated redistributable classical Arabic educational sample (zero third-party copyright restrictions).',
    recordingType: 'Prerecorded Verified Demo (male narrators only)',
    originalAudioUrl: `${base}/demo/demo_arabic_tawheed.wav`,
    englishTracks: [
      { id: 'demo_en_kokoro', label: 'English Male — George (Kokoro-82M, Apache-2.0)', engine: 'Kokoro-82M ONNX', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: `${base}/demo/demo_en_kokoro_george.wav`, limitation: 'Prerecorded sample rendered via local Kokoro-82M ONNX.' },
      { id: 'demo_en_libra', label: 'English Male — Bob Documentary (Libra-TTS, Apache-2.0)', engine: 'Ekam/Libra-TTS', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: `${base}/demo/voices/libra_en_bob.wav`, limitation: 'Prerecorded documentary excerpt.' },
    ],
    bengaliTracks: [
      { id: 'demo_bn_libra', label: 'বাংলা পুরুষ — ওমর প্রাকৃতিক কণ্ঠ (Libra-TTS, Apache-2.0)', engine: 'Ekam/Libra-TTS', gender: 'male', license: 'Apache-2.0', mode: 'Prerecorded Verified Demonstration', url: `${base}/demo/demo_bn_libra_omar.wav`, limitation: 'Prerecorded Bangla male studio narration.' },
      { id: 'demo_bn_piper', label: 'বাংলা পুরুষ — বর্ণনাকারী ১ দ্রুত সিপিইউ (Piper bn_BD)', engine: 'Piper bn_BD-google-medium', gender: 'male', license: 'MIT + CC BY-SA 4.0 & CMU', mode: 'Prerecorded Verified Demonstration', url: `${base}/demo/demo_bn_piper_spk0.wav`, limitation: 'Ultra-fast local CPU male fallback.' },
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

      const ip = request.headers.get('CF-Connecting-IP') || 'local';
      const ipHash = await sha256Hex(`${env.IP_HASH_SALT || 'dv'}:${ip}`);
      const cookies = parseCookies(request.headers.get('Cookie'));
      const rawSessionToken = cookies[SESSION_COOKIE_NAME] || '';
      const resolvedAuth = await resolveSessionEdge(env, rawSessionToken);
      const googleAuthConfigured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI);
      const authPayload = {
        authenticated: Boolean(resolvedAuth?.user && resolvedAuth.user.role === 'google'),
        mode: resolvedAuth?.user ? resolvedAuth.user.role : 'guest',
        googleAuthConfigured,
        user: resolvedAuth?.user || null,
      };
      const cookieMode = resolveCookieMode(url, origin, env);
      const appOrigin = resolveAppOrigin(url, env);
      const isHttps = cookieMode.isHttps;

      if (request.method === 'GET' && pathname === '/api/auth/me') {
        const acctQuota = await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash);
        return json({ ...authPayload, auth: authPayload, quota: acctQuota }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/auth/google/start') {
        const rate = await bumpIpRate(env, ipHash, 'auth_start', Number(env.AUTH_STARTS_PER_HOUR || 20));
        if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Too many sign-in attempts this hour.' }, 429, origin, env);
        if (!googleAuthConfigured) return json({ code: 'GOOGLE_AUTH_NOT_CONFIGURED', error: 'Google Sign-In is not configured on this Worker.' }, 503, origin, env);
        const allowlist = [env.GOOGLE_REDIRECT_URI, ...String(env.ALLOWED_REDIRECT_URIS || '').split(',').map((s) => s.trim()).filter(Boolean)];
        if (!isAllowedRedirectUri(env.GOOGLE_REDIRECT_URI, allowlist)) return json({ code: 'INVALID_REDIRECT_CONFIG', error: 'Redirect URI not allowlisted.' }, 500, origin, env);
        const state = randomBase64Url(24);
        const stateHash = await sha256Hex(state);
        const nonce = randomBase64Url(24);
        const codeVerifier = randomBase64Url(32);
        const codeChallenge = await sha256Base64Url(codeVerifier);
        const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'));
        const guestUserId = resolvedAuth?.user?.role === 'guest' ? resolvedAuth.user.id : null;
        const now = Date.now();
        await env.DB.prepare('DELETE FROM oauth_states WHERE expires_at_ms <= ?').bind(now).run();
        await env.DB.prepare(
          'INSERT INTO oauth_states (state_hash, nonce, code_verifier, guest_user_id, return_to, redirect_uri, expires_at_ms, used_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)'
        ).bind(stateHash, nonce, codeVerifier, guestUserId, returnTo, env.GOOGLE_REDIRECT_URI, now + 600_000).run();
        return redirectEdge(buildGoogleAuthorizeUrl({ clientId: env.GOOGLE_CLIENT_ID, redirectUri: env.GOOGLE_REDIRECT_URI, state, nonce, codeChallenge }));
      }

      if (request.method === 'GET' && pathname === '/api/auth/google/callback') {
        const rate = await bumpIpRate(env, ipHash, 'auth_callback', 30);
        if (!rate.ok) return redirectEdge(`${appOrigin}/dars-room?auth_error=rate_limited`);
        if (!googleAuthConfigured || url.searchParams.get('error')) {
          return redirectEdge(`${appOrigin}/dars-room?auth_error=oauth_denied`);
        }
        const code = url.searchParams.get('code') || '';
        const stateParam = url.searchParams.get('state') || '';
        if (!code || stateParam.length < 16) return redirectEdge(`${appOrigin}/dars-room?auth_error=invalid_state`);
        const stateHash = await sha256Hex(stateParam);
        const now = Date.now();
        const st = await env.DB.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').bind(stateHash).first();
        if (!st || st.used_at_ms !== null || Number(st.expires_at_ms) <= now) {
          return redirectEdge(`${appOrigin}/dars-room?auth_error=invalid_state`);
        }
        const mark = await env.DB.prepare('UPDATE oauth_states SET used_at_ms = ? WHERE state_hash = ? AND used_at_ms IS NULL').bind(now, stateHash).run();
        if (Number(mark?.meta?.changes || 0) !== 1) return redirectEdge(`${appOrigin}/dars-room?auth_error=invalid_state`);
        try {
          const tokRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
              redirect_uri: st.redirect_uri, grant_type: 'authorization_code', code_verifier: st.code_verifier,
            }).toString(),
          });
          const tokData = await tokRes.json().catch(() => null);
          if (!tokRes.ok || !tokData?.id_token) throw new Error('Token exchange failed');
          const claims = await verifyGoogleIdToken({ idToken: tokData.id_token, expectedClientId: env.GOOGLE_CLIENT_ID, expectedNonce: st.nonce });
          const existing = await env.DB.prepare('SELECT id FROM users WHERE google_sub = ?').bind(claims.sub).first();
          const userId = existing ? existing.id : `usr_${randomBase64Url(18)}`;
          if (existing) {
            await env.DB.prepare('UPDATE users SET email = ?, email_verified = 1, display_name = ?, avatar_url = ?, updated_at_ms = ? WHERE id = ?')
              .bind(claims.email, claims.displayName, claims.avatarUrl, now, userId).run();
          } else {
            await env.DB.prepare('INSERT INTO users (id, google_sub, email, email_verified, display_name, avatar_url, role, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 1, ?, ?, \'google\', ?, ?)')
              .bind(userId, claims.sub, claims.email, claims.displayName, claims.avatarUrl, now, now).run();
          }
          if (resolvedAuth?.tokenHash) {
            await env.DB.prepare('UPDATE auth_sessions SET revoked_at_ms = ? WHERE token_hash = ? AND revoked_at_ms IS NULL').bind(now, resolvedAuth.tokenHash).run();
          }
          if (st.guest_user_id && st.guest_user_id !== userId) {
            const linked = await env.DB.prepare('SELECT google_user_id FROM account_links WHERE guest_user_id = ?').bind(st.guest_user_id).first();
            if (!linked) {
              await env.DB.prepare('INSERT INTO account_links (guest_user_id, google_user_id, linked_at_ms) VALUES (?, ?, ?)').bind(st.guest_user_id, userId, now).run();
              await env.DB.prepare('UPDATE saved_work_sessions SET user_id = ?, updated_at_ms = ? WHERE user_id = ?').bind(userId, now, st.guest_user_id).run();
              await env.DB.batch([
                env.DB.prepare(
                  `DELETE FROM bookmarks WHERE user_id = ? AND transcript_id IN (SELECT id FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?)`
                ).bind(st.guest_user_id, st.guest_user_id, now),
                env.DB.prepare(
                  `DELETE FROM transcript_segments WHERE user_id = ? AND transcript_id IN (SELECT id FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?)`
                ).bind(st.guest_user_id, st.guest_user_id, now),
                env.DB.prepare(
                  'DELETE FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?'
                ).bind(st.guest_user_id, now),
                env.DB.prepare('UPDATE transcript_records SET user_id = ?, expires_at_ms = NULL, updated_at_ms = ? WHERE user_id = ?').bind(userId, now, st.guest_user_id),
                env.DB.prepare('UPDATE transcript_segments SET user_id = ? WHERE user_id = ?').bind(userId, st.guest_user_id),
                env.DB.prepare('UPDATE bookmarks SET user_id = ?, updated_at_ms = ? WHERE user_id = ?').bind(userId, now, st.guest_user_id),
              ]);
              const dateUtc = todayUtc();
              const gUsage = await env.DB.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').bind(st.guest_user_id, dateUtc).first();
              if (gUsage) {
                await env.DB.prepare(
                  `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
                   VALUES (?, ?, ?, ?, ?, ?, 0, ?)
                   ON CONFLICT(user_id, date_utc) DO UPDATE SET
                     sessions_started = sessions_started + excluded.sessions_started,
                     total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds,
                     modular_chunks = modular_chunks + excluded.modular_chunks,
                     tts_previews = tts_previews + excluded.tts_previews,
                     updated_at_ms = excluded.updated_at_ms`
                ).bind(userId, dateUtc, gUsage.sessions_started || 0, gUsage.total_audio_seconds || 0, gUsage.modular_chunks || 0, gUsage.tts_previews || 0, now).run();
                await env.DB.prepare('DELETE FROM user_daily_usage WHERE user_id = ?').bind(st.guest_user_id).run();
              }
              await env.DB.prepare('UPDATE auth_sessions SET revoked_at_ms = ? WHERE user_id = ? AND revoked_at_ms IS NULL').bind(now, st.guest_user_id).run();
            }
          }
          const newRaw = randomBase64Url(32);
          const newHash = await sha256Hex(newRaw);
          await env.DB.prepare('INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, revoked_at_ms, created_at_ms, last_seen_at_ms, ip_hash) VALUES (?, ?, \'google\', ?, NULL, ?, ?, ?)')
            .bind(newHash, userId, now + 14 * 24 * 3600_000, now, now, ipHash).run();
          const cookieHdr = serializeSessionCookie(newRaw, { isHttps, crossSite: cookieMode.crossSite, maxAgeSec: 14 * 24 * 3600 });
          return redirectEdge(`${appOrigin}${sanitizeReturnTo(st.return_to)}`, cookieHdr);
        } catch {
          return redirectEdge(`${appOrigin}/dars-room?auth_error=verification_failed`);
        }
      }

      if (request.method === 'GET' && pathname === '/api/bootstrap') {
        const csrfToken = await signCsrfToken(env.CSRF_SIGNING_SECRET || 'fallback-dev-only');
        const ledger = await getLedgerRow(env);
        const acctQuota = await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash);
        return json({
          version: '2.6.2-cloud',
          csrfToken,
          auth: authPayload,
          learningLimits: {
            guestTranscripts: GUEST_TRANSCRIPT_LIMIT,
            googleTranscripts: GOOGLE_TRANSCRIPT_LIMIT,
            guestBookmarks: GUEST_BOOKMARK_LIMIT,
            googleBookmarks: GOOGLE_BOOKMARK_LIMIT,
            guestRetentionDays: GUEST_TRANSCRIPT_RETENTION_DAYS,
          },
          apiKeyConfigured: Boolean(env.GEMINI_API_KEY),
          model: env.GEMINI_TRANSLATE_MODEL || 'gemini-4-live-translate',
          modularBackendReady: Boolean(env.GEMINI_API_KEY),
          maleOnly: true,
          sources: SUPPORTED_SOURCES,
          targets: SUPPORTED_TARGETS,
          voices: SUPPORTED_LIVE_VOICES,
          cloudStudioVoices: CLOUD_STUDIO_VOICES,
          localTts: { localWorkerAvailable: false, maleOnly: true, voices: STATIC_PREVIEW_MALE_VOICES },
          kbStats: { books: KB_BOOKS.length, scholars: KB_SCHOLARS.length, glossary: KB_GLOSSARY.length, bnEnTerms: KB_TERMINOLOGY_BN_EN.length, totalDocuments: KB_DOCS.length + KB_TERMINOLOGY_BN_EN.length },
          recentSessions: [],
          quota: { ...formatQuota(ledger, env), account: acctQuota },
          channels: [
            { name: 'Al-Masjid al-Haram', arabicName: 'المسجد الحرام', handle: '@twjehdm', url: 'https://www.youtube.com/@twjehdm', streamsUrl: 'https://www.youtube.com/@twjehdm/streams' },
            { name: 'Al-Masjid an-Nabawi', arabicName: 'المسجد النبوي', handle: '@wmngovksa', url: 'https://www.youtube.com/@wmngovksa', streamsUrl: 'https://www.youtube.com/@wmngovksa/streams' },
          ],
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/work-sessions') {
        if (!resolvedAuth?.user) return json({ sessions: [] }, 200, origin, env);
        const res = await env.DB.prepare('SELECT * FROM saved_work_sessions WHERE user_id = ? ORDER BY updated_at_ms DESC LIMIT 50').bind(resolvedAuth.user.id).all();
        return json({ sessions: (res?.results || []).map(formatWorkSession) }, 200, origin, env);
      }

      // ===== v2.6 Transcript History, Bookmarks & Honest SRT Export (GET, D1 Parity) =====
      const purgeExpiredEdge = async (uid, nowMs) => {
        await env.DB.batch([
          env.DB.prepare(
            `DELETE FROM bookmarks WHERE user_id = ? AND transcript_id IN (SELECT id FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?)`
          ).bind(uid, uid, nowMs),
          env.DB.prepare(
            `DELETE FROM transcript_segments WHERE user_id = ? AND transcript_id IN (SELECT id FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?)`
          ).bind(uid, uid, nowMs),
          env.DB.prepare(
            'DELETE FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?'
          ).bind(uid, nowMs),
        ]);
      };

      if (request.method === 'GET' && pathname === '/api/transcripts') {
        const query = parseHistoryQuery(url.searchParams);
        if (!resolvedAuth?.user) {
          return json({
            transcripts: [],
            total: 0,
            limit: query.limit,
            offset: query.offset,
            hasMore: false,
            limits: { maxTranscripts: GUEST_TRANSCRIPT_LIMIT, retentionDays: GUEST_TRANSCRIPT_RETENTION_DAYS },
          }, 200, origin, env);
        }
        const now = Date.now();
        await purgeExpiredEdge(resolvedAuth.user.id, now);
        const clauses = ['user_id = ?', '(expires_at_ms IS NULL OR expires_at_ms > ?)'];
        const params = [resolvedAuth.user.id, now];
        if (query.sourceLang && query.sourceLang !== 'all') {
          clauses.push('source_language = ?');
          params.push(query.sourceLang);
        }
        if (query.targetLang && query.targetLang !== 'all') {
          clauses.push('target_language = ?');
          params.push(query.targetLang);
        }
        if (query.q) {
          const pat = `%${escapeLikePattern(query.q)}%`;
          clauses.push("(title LIKE ? ESCAPE '\\' OR source_transcript LIKE ? ESCAPE '\\' OR translated_transcript LIKE ? ESCAPE '\\')");
          params.push(pat, pat, pat);
        }
        const whereSql = clauses.join(' AND ');
        const orderSql = query.sort === 'oldest' ? 'ASC' : 'DESC';
        const cntRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM transcript_records WHERE ${whereSql}`).bind(...params).first();
        const total = Number(cntRow?.cnt || 0);
        const listRes = await env.DB.prepare(
          `SELECT id, user_id, work_session_id, title, video_id, source_url, source_language, target_language,
                  translation_mode, source_transcript, translated_transcript, segment_count, timing_verified,
                  duration_ms, created_at_ms, updated_at_ms, expires_at_ms
             FROM transcript_records
            WHERE ${whereSql}
            ORDER BY created_at_ms ${orderSql}, id ${orderSql}
            LIMIT ? OFFSET ?`
        ).bind(...params, query.limit, query.offset).all();
        const rows = listRes?.results || [];
        const role = resolvedAuth.user.role === 'google' ? 'google' : 'guest';
        return json({
          transcripts: rows.map(formatTranscriptSummary),
          total,
          limit: query.limit,
          offset: query.offset,
          hasMore: query.offset + rows.length < total,
          limits: {
            maxTranscripts: transcriptLimitForRole(role),
            retentionDays: role === 'google' ? null : GUEST_TRANSCRIPT_RETENTION_DAYS,
          },
        }, 200, origin, env);
      }

      const trEdgeSrtMatch = pathname.match(/^\/api\/transcripts\/([A-Za-z0-9_-]{3,80})\/srt$/);
      if (trEdgeSrtMatch && request.method === 'GET') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const now = Date.now();
        const tRow = await env.DB.prepare(
          'SELECT * FROM transcript_records WHERE id = ? AND user_id = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)'
        ).bind(trEdgeSrtMatch[1], resolvedAuth.user.id, now).first();
        if (!tRow) return json({ error: 'Transcript not found.' }, 404, origin, env);
        const segRes = await env.DB.prepare(
          'SELECT * FROM transcript_segments WHERE transcript_id = ? AND user_id = ? ORDER BY seq ASC'
        ).bind(trEdgeSrtMatch[1], resolvedAuth.user.id).all();
        const langParam = (url.searchParams.get('lang') || 'target').toLowerCase();
        const srtOut = generateSrtFromTranscript({
          transcript: formatTranscriptDetailRecord(tRow),
          segments: (segRes?.results || []).map(formatTranscriptSegment),
          lang: langParam,
        });
        if (!srtOut.ok) {
          return json({ code: srtOut.code, error: srtOut.error }, srtOut.status, origin, env);
        }
        return new Response(srtOut.srt, {
          status: 200,
          headers: {
            'Content-Type': 'application/x-subrip; charset=utf-8',
            'Content-Disposition': srtOut.contentDisposition,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            ...corsHeaders(origin, env),
          },
        });
      }

      const trEdgeMatch = pathname.match(/^\/api\/transcripts\/([A-Za-z0-9_-]{3,80})$/);
      if (trEdgeMatch && request.method === 'GET') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const now = Date.now();
        const tRow = await env.DB.prepare(
          'SELECT * FROM transcript_records WHERE id = ? AND user_id = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)'
        ).bind(trEdgeMatch[1], resolvedAuth.user.id, now).first();
        if (!tRow) return json({ error: 'Transcript not found.' }, 404, origin, env);
        const segRes = await env.DB.prepare(
          'SELECT * FROM transcript_segments WHERE transcript_id = ? AND user_id = ? ORDER BY seq ASC'
        ).bind(trEdgeMatch[1], resolvedAuth.user.id).all();
        const bmRes = await env.DB.prepare(
          `SELECT b.*, t.title AS transcript_title
             FROM bookmarks b JOIN transcript_records t ON t.id = b.transcript_id
            WHERE b.transcript_id = ? AND b.user_id = ?
            ORDER BY b.created_at_ms DESC`
        ).bind(trEdgeMatch[1], resolvedAuth.user.id).all();
        return json({
          transcript: formatTranscriptDetailRecord(tRow),
          segments: (segRes?.results || []).map(formatTranscriptSegment),
          bookmarks: (bmRes?.results || []).map(formatBookmark),
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/bookmarks') {
        const query = parseBookmarkQuery(url.searchParams);
        if (!resolvedAuth?.user) {
          return json({
            bookmarks: [],
            total: 0,
            limit: query.limit,
            offset: query.offset,
            hasMore: false,
            limits: { maxBookmarks: GUEST_BOOKMARK_LIMIT },
          }, 200, origin, env);
        }
        const now = Date.now();
        await purgeExpiredEdge(resolvedAuth.user.id, now);
        const clauses = ['b.user_id = ?', '(t.expires_at_ms IS NULL OR t.expires_at_ms > ?)'];
        const params = [resolvedAuth.user.id, now];
        if (query.transcriptId) {
          clauses.push('b.transcript_id = ?');
          params.push(query.transcriptId);
        }
        if (query.q) {
          const pat = `%${escapeLikePattern(query.q)}%`;
          clauses.push("(b.title LIKE ? ESCAPE '\\' OR COALESCE(b.excerpt_text,'') LIKE ? ESCAPE '\\' OR t.title LIKE ? ESCAPE '\\')");
          params.push(pat, pat, pat);
        }
        const whereSql = clauses.join(' AND ');
        const cntRow = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM bookmarks b JOIN transcript_records t ON t.id = b.transcript_id WHERE ${whereSql}`
        ).bind(...params).first();
        const total = Number(cntRow?.cnt || 0);
        const listRes = await env.DB.prepare(
          `SELECT b.*, t.title AS transcript_title
             FROM bookmarks b JOIN transcript_records t ON t.id = b.transcript_id
            WHERE ${whereSql}
            ORDER BY b.created_at_ms DESC, b.id DESC
            LIMIT ? OFFSET ?`
        ).bind(...params, query.limit, query.offset).all();
        const rows = listRes?.results || [];
        return json({
          bookmarks: rows.map(formatBookmark),
          total,
          limit: query.limit,
          offset: query.offset,
          hasMore: query.offset + rows.length < total,
          limits: { maxBookmarks: bookmarkLimitForRole(resolvedAuth.user.role) },
        }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/demo/catalog') {
        return json(buildDemoCatalog(Boolean(env.GEMINI_API_KEY), resolveDemoMediaBase(request, env)), 200, origin, env);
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
        const aq = await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash);
        return json({ apiKeyConfigured: Boolean(env.GEMINI_API_KEY), quota: { ...formatQuota(ledger, env), account: aq } }, 200, origin, env);
      }

      if (request.method === 'GET' && pathname === '/api/diagnostics') {
        const ledger = await getLedgerRow(env);
        return json({ ok: true, service: 'darsvoice-cloud', apiKeyConfigured: Boolean(env.GEMINI_API_KEY), kbLoaded: true, quota: formatQuota(ledger, env) }, 200, origin, env);
      }

      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)) {
        const csrf = request.headers.get('x-darsvoice-csrf') || '';
        const okCsrf = await verifyCsrfToken(csrf, env.CSRF_SIGNING_SECRET || 'fallback-dev-only');
        if (!okCsrf) {
          return json({ error: 'Invalid or expired session token. Reload the page.' }, 403, origin, env);
        }
      }

      if (request.method === 'POST' && pathname === '/api/auth/guest') {
        if (resolvedAuth?.user) {
          const aq = await getAccountQuotaEdge(env, resolvedAuth.user, ipHash);
          return json({ auth: authPayload, quota: aq }, 200, origin, env);
        }
        const rate = await bumpIpRate(env, ipHash, 'guest_provision', Number(env.GUEST_PROVISIONS_PER_HOUR || 15));
        if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Too many guest sessions created this hour.' }, 429, origin, env);
        const now = Date.now();
        const userId = `gst_${randomBase64Url(18)}`;
        const rawTok = randomBase64Url(32);
        const tokHash = await sha256Hex(rawTok);
        await env.DB.prepare("INSERT INTO users (id, google_sub, email, email_verified, display_name, avatar_url, role, created_at_ms, updated_at_ms) VALUES (?, NULL, NULL, 0, 'Guest', NULL, 'guest', ?, ?)")
          .bind(userId, now, now).run();
        await env.DB.prepare("INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, revoked_at_ms, created_at_ms, last_seen_at_ms, ip_hash) VALUES (?, ?, 'guest', ?, NULL, ?, ?, ?)")
          .bind(tokHash, userId, now + 30 * 24 * 3600_000, now, now, ipHash).run();
        const gUser = { id: userId, role: 'guest', displayName: 'Guest', email: null, avatarUrl: null, createdAtMs: now };
        const cookieHdr = serializeSessionCookie(rawTok, { isHttps, crossSite: cookieMode.crossSite, maxAgeSec: 30 * 24 * 3600 });
        const aq = await getAccountQuotaEdge(env, gUser, ipHash);
        return json({ auth: { authenticated: false, mode: 'guest', googleAuthConfigured, user: gUser }, quota: aq }, 200, origin, env, { 'Set-Cookie': cookieHdr });
      }

      if (request.method === 'POST' && pathname === '/api/auth/logout') {
        if (rawSessionToken) {
          await env.DB.prepare('UPDATE auth_sessions SET revoked_at_ms = ? WHERE token_hash = ? AND revoked_at_ms IS NULL')
            .bind(Date.now(), await sha256Hex(rawSessionToken)).run();
        }
        const clearHdr = serializeSessionCookie('', { isHttps, crossSite: cookieMode.crossSite, clear: true });
        return json({ ok: true }, 200, origin, env, { 'Set-Cookie': clearHdr });
      }

      if (request.method === 'DELETE' && pathname === '/api/account') {
        if (!resolvedAuth?.user || resolvedAuth.user.role !== 'google') return json({ error: 'Google sign-in required.' }, 401, origin, env);
        const body = await readJson(request);
        if (body.confirm !== 'DELETE') return json({ error: 'Confirmation required: {"confirm":"DELETE"}.' }, 400, origin, env);
        const uid = resolvedAuth.user.id;
        const anonKey = `deleted:${(await sha256Hex(uid)).slice(0, 24)}`;
        const dateUtc = todayUtc();
        const now = Date.now();
        const usage = await env.DB.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').bind(uid, dateUtc).first();
        if (usage) {
          await env.DB.prepare(
            `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?)
             ON CONFLICT(user_id, date_utc) DO UPDATE SET
               sessions_started = sessions_started + excluded.sessions_started,
               total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds,
               modular_chunks = modular_chunks + excluded.modular_chunks,
               tts_previews = tts_previews + excluded.tts_previews,
               updated_at_ms = excluded.updated_at_ms`
          ).bind(anonKey, dateUtc, usage.sessions_started || 0, usage.total_audio_seconds || 0, usage.modular_chunks || 0, usage.tts_previews || 0, now).run();
        }
        await env.DB.batch([
          env.DB.prepare('DELETE FROM bookmarks WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM transcript_segments WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM transcript_records WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM user_daily_usage WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM quota_idempotency WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM account_links WHERE google_user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM saved_work_sessions WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM users WHERE id = ?').bind(uid),
        ]);
        const clearHdr = serializeSessionCookie('', { isHttps, crossSite: cookieMode.crossSite, clear: true });
        return json({ ok: true, deleted: true }, 200, origin, env, { 'Set-Cookie': clearHdr });
      }

      if (request.method === 'POST' && pathname === '/api/work-sessions') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const body = await readJson(request);
        const check = validateWorkSessionInput(body, { partial: false });
        if (!check.ok) return json({ error: check.error }, 400, origin, env);
        const cntRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM saved_work_sessions WHERE user_id = ?').bind(resolvedAuth.user.id).first();
        if (Number(cntRow?.cnt || 0) >= 50) return json({ code: 'WORK_SESSION_LIMIT', error: 'Maximum 50 saved sessions.' }, 429, origin, env);
        const id = `ws_${randomBase64Url(12)}`;
        const now = Date.now();
        const v = check.value;
        await env.DB.prepare(
          'INSERT INTO saved_work_sessions (id, user_id, title, video_id, source_url, source_language, target_language, translation_mode, voice_id, active_book_id, speed, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, resolvedAuth.user.id, v.title, v.videoId, v.sourceUrl, v.sourceLanguage, v.targetLanguage, v.translationMode, v.voiceId, v.activeBookId, v.speed, now, now).run();
        const row = await env.DB.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').bind(id, resolvedAuth.user.id).first();
        return json({ session: formatWorkSession(row) }, 201, origin, env);
      }

      const wsEdgeMatch = pathname.match(/^\/api\/work-sessions\/([A-Za-z0-9_-]{3,80})$/);
      if (wsEdgeMatch && request.method === 'PATCH') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const body = await readJson(request);
        const check = validateWorkSessionInput(body, { partial: true });
        if (!check.ok) return json({ error: check.error }, 400, origin, env);
        const ex = await env.DB.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').bind(wsEdgeMatch[1], resolvedAuth.user.id).first();
        if (!ex) return json({ error: 'Work session not found.' }, 404, origin, env);
        const v = check.value;
        await env.DB.prepare(
          'UPDATE saved_work_sessions SET title = ?, video_id = ?, source_url = ?, source_language = ?, target_language = ?, translation_mode = ?, voice_id = ?, active_book_id = ?, speed = ?, updated_at_ms = ? WHERE id = ? AND user_id = ?'
        ).bind(
          v.title ?? ex.title, v.videoId !== undefined ? v.videoId : ex.video_id, v.sourceUrl !== undefined ? v.sourceUrl : ex.source_url,
          v.sourceLanguage ?? ex.source_language, v.targetLanguage ?? ex.target_language, v.translationMode ?? ex.translation_mode,
          v.voiceId ?? ex.voice_id, v.activeBookId !== undefined ? v.activeBookId : ex.active_book_id, v.speed ?? ex.speed,
          Date.now(), wsEdgeMatch[1], resolvedAuth.user.id
        ).run();
        const upd = await env.DB.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').bind(wsEdgeMatch[1], resolvedAuth.user.id).first();
        return json({ session: formatWorkSession(upd) }, 200, origin, env);
      }

      if (wsEdgeMatch && request.method === 'DELETE') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const del = await env.DB.prepare('DELETE FROM saved_work_sessions WHERE id = ? AND user_id = ?').bind(wsEdgeMatch[1], resolvedAuth.user.id).run();
        if (Number(del?.meta?.changes || 0) === 0) return json({ error: 'Work session not found.' }, 404, origin, env);
        return json({ ok: true, deleted: true }, 200, origin, env);
      }

      // ===== v2.6 Transcript History & Bookmarks Mutations (D1 Parity) =====
      if (request.method === 'POST' && pathname === '/api/transcripts') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const rate = await bumpIpRate(env, ipHash, 'learning_write', 120);
        if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Too many save requests this hour.' }, 429, origin, env);
        const body = await readJson(request, MAX_TRANSCRIPT_BODY_BYTES);
        const check = validateTranscriptInput(body);
        if (!check.ok) return json({ error: check.error }, 400, origin, env);

        const now = Date.now();
        const uid = resolvedAuth.user.id;
        const role = resolvedAuth.user.role === 'google' ? 'google' : 'guest';
        await purgeExpiredEdge(uid, now);
        const maxRecs = transcriptLimitForRole(role);
        const cntRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM transcript_records WHERE user_id = ?').bind(uid).first();
        if (Number(cntRow?.cnt || 0) >= maxRecs) {
          return json({ code: 'TRANSCRIPT_LIMIT', error: `Saved transcript limit (${maxRecs}) reached for your ${role === 'google' ? 'Google' : 'Guest'} tier.` }, 429, origin, env);
        }

        const v = check.value;
        const id = `tr_${randomBase64Url(12)}`;
        const expiresAtMs = role === 'google' ? null : now + GUEST_TRANSCRIPT_RETENTION_MS;
        const segRowsToInsert = v.segments.map((seg) => ({ ...seg, id: `sg_${randomBase64Url(12)}` }));

        await env.DB.prepare(
          `INSERT INTO transcript_records (
             id, user_id, work_session_id, title, video_id, source_url, source_language, target_language,
             translation_mode, source_transcript, translated_transcript, segment_count, timing_verified,
             duration_ms, created_at_ms, updated_at_ms, expires_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id, uid, v.workSessionId, v.title, v.videoId, v.sourceUrl, v.sourceLanguage, v.targetLanguage,
          v.translationMode, v.sourceTranscript, v.translatedTranscript, v.segmentCount, v.timingVerified ? 1 : 0,
          v.durationMs, now, now, expiresAtMs
        ).run();

        try {
          for (let i = 0; i < segRowsToInsert.length; i += 50) {
            const slice = segRowsToInsert.slice(i, i + 50);
            await env.DB.batch(
              slice.map((seg) =>
                env.DB.prepare(
                  `INSERT INTO transcript_segments (id, transcript_id, user_id, seq, start_ms, end_ms, source_text, translated_text, timing_verified)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                ).bind(seg.id, id, uid, seg.seq, seg.startMs, seg.endMs, seg.sourceText, seg.translatedText, seg.timingVerified ? 1 : 0)
              )
            );
          }
        } catch (segErr) {
          await env.DB.batch([
            env.DB.prepare('DELETE FROM transcript_segments WHERE transcript_id = ? AND user_id = ?').bind(id, uid),
            env.DB.prepare('DELETE FROM transcript_records WHERE id = ? AND user_id = ?').bind(id, uid),
          ]).catch(() => {});
          throw segErr;
        }

        const savedRow = await env.DB.prepare('SELECT * FROM transcript_records WHERE id = ? AND user_id = ?').bind(id, uid).first();
        const segOut = await env.DB.prepare('SELECT * FROM transcript_segments WHERE transcript_id = ? AND user_id = ? ORDER BY seq ASC').bind(id, uid).all();
        return json({
          transcript: formatTranscriptDetailRecord(savedRow),
          segments: (segOut?.results || []).map(formatTranscriptSegment),
        }, 201, origin, env);
      }

      if (request.method === 'DELETE' && pathname === '/api/transcripts') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const body = await readJson(request);
        if (body.confirm !== 'DELETE_ALL_HISTORY') {
          return json({ error: 'Confirmation required: send {"confirm":"DELETE_ALL_HISTORY"}.' }, 400, origin, env);
        }
        const uid = resolvedAuth.user.id;
        const [bmDel, , trDel] = await env.DB.batch([
          env.DB.prepare('DELETE FROM bookmarks WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM transcript_segments WHERE user_id = ?').bind(uid),
          env.DB.prepare('DELETE FROM transcript_records WHERE user_id = ?').bind(uid),
        ]);
        return json({
          ok: true,
          deletedTranscripts: Number(trDel?.meta?.changes || 0),
          deletedBookmarks: Number(bmDel?.meta?.changes || 0),
        }, 200, origin, env);
      }

      if (trEdgeMatch && request.method === 'DELETE') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const uid = resolvedAuth.user.id;
        const tid = trEdgeMatch[1];
        const exists = await env.DB.prepare('SELECT id FROM transcript_records WHERE id = ? AND user_id = ?').bind(tid, uid).first();
        if (!exists) return json({ error: 'Transcript not found.' }, 404, origin, env);
        const [bmDel] = await env.DB.batch([
          env.DB.prepare('DELETE FROM bookmarks WHERE transcript_id = ? AND user_id = ?').bind(tid, uid),
          env.DB.prepare('DELETE FROM transcript_segments WHERE transcript_id = ? AND user_id = ?').bind(tid, uid),
          env.DB.prepare('DELETE FROM transcript_records WHERE id = ? AND user_id = ?').bind(tid, uid),
        ]);
        return json({ ok: true, deleted: true, deletedBookmarks: Number(bmDel?.meta?.changes || 0) }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/bookmarks') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const rate = await bumpIpRate(env, ipHash, 'learning_write', 120);
        if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Too many bookmark requests this hour.' }, 429, origin, env);
        const body = await readJson(request);
        const check = validateBookmarkInput(body, { partial: false });
        if (!check.ok) return json({ error: check.error }, 400, origin, env);

        const uid = resolvedAuth.user.id;
        const role = resolvedAuth.user.role === 'google' ? 'google' : 'guest';
        const now = Date.now();
        const v = check.value;
        const parent = await env.DB.prepare(
          'SELECT id, title, work_session_id FROM transcript_records WHERE id = ? AND user_id = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)'
        ).bind(v.transcriptId, uid, now).first();
        if (!parent) return json({ code: 'TRANSCRIPT_NOT_FOUND', error: 'Referenced transcript not found.' }, 404, origin, env);

        let resolvedTimestampMs = v.timestampMs;
        let resolvedExcerpt = v.excerptText;
        if (v.segmentId) {
          const seg = await env.DB.prepare(
            'SELECT id, start_ms, source_text, translated_text, timing_verified FROM transcript_segments WHERE id = ? AND transcript_id = ? AND user_id = ?'
          ).bind(v.segmentId, v.transcriptId, uid).first();
          if (!seg) return json({ code: 'INVALID_SEGMENT', error: 'Referenced transcript segment not found.' }, 400, origin, env);
          if (resolvedTimestampMs === null && Number(seg.timing_verified) === 1 && seg.start_ms !== null) {
            resolvedTimestampMs = Number(seg.start_ms);
          }
          if (!resolvedExcerpt) {
            resolvedExcerpt = String(seg.translated_text || seg.source_text || '').slice(0, 800) || null;
          }
        }

        const maxBm = bookmarkLimitForRole(role);
        const cntRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM bookmarks WHERE user_id = ?').bind(uid).first();
        if (Number(cntRow?.cnt || 0) >= maxBm) {
          return json({ code: 'BOOKMARK_LIMIT', error: `Bookmark limit (${maxBm}) reached for your ${role === 'google' ? 'Google' : 'Guest'} tier.` }, 429, origin, env);
        }

        const id = `bm_${randomBase64Url(12)}`;
        await env.DB.prepare(
          `INSERT INTO bookmarks (id, user_id, transcript_id, segment_id, work_session_id, bookmark_kind, title, excerpt_text, timestamp_ms, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(id, uid, v.transcriptId, v.segmentId, v.workSessionId || parent.work_session_id || null, v.bookmarkKind, v.title, resolvedExcerpt, resolvedTimestampMs, now, now).run();
        const saved = await env.DB.prepare(
          'SELECT b.*, t.title AS transcript_title FROM bookmarks b JOIN transcript_records t ON t.id = b.transcript_id WHERE b.id = ? AND b.user_id = ?'
        ).bind(id, uid).first();
        return json({ bookmark: formatBookmark(saved) }, 201, origin, env);
      }

      const bmEdgeMatch = pathname.match(/^\/api\/bookmarks\/([A-Za-z0-9_-]{3,80})$/);
      if (bmEdgeMatch && request.method === 'PATCH') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const body = await readJson(request);
        const check = validateBookmarkInput(body, { partial: true });
        if (!check.ok) return json({ error: check.error }, 400, origin, env);
        const uid = resolvedAuth.user.id;
        const ex = await env.DB.prepare('SELECT * FROM bookmarks WHERE id = ? AND user_id = ?').bind(bmEdgeMatch[1], uid).first();
        if (!ex) return json({ error: 'Bookmark not found.' }, 404, origin, env);
        const v = check.value;
        await env.DB.prepare(
          'UPDATE bookmarks SET title = ?, excerpt_text = ?, timestamp_ms = ?, updated_at_ms = ? WHERE id = ? AND user_id = ?'
        ).bind(
          v.title !== undefined ? v.title : ex.title,
          v.excerptText !== undefined ? v.excerptText : ex.excerpt_text,
          v.timestampMs !== undefined ? v.timestampMs : ex.timestamp_ms,
          Date.now(),
          bmEdgeMatch[1],
          uid
        ).run();
        const upd = await env.DB.prepare(
          'SELECT b.*, t.title AS transcript_title FROM bookmarks b JOIN transcript_records t ON t.id = b.transcript_id WHERE b.id = ? AND b.user_id = ?'
        ).bind(bmEdgeMatch[1], uid).first();
        return json({ bookmark: formatBookmark(upd) }, 200, origin, env);
      }

      if (bmEdgeMatch && request.method === 'DELETE') {
        if (!resolvedAuth?.user) return json({ error: 'Active session required.' }, 401, origin, env);
        const del = await env.DB.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?').bind(bmEdgeMatch[1], resolvedAuth.user.id).run();
        if (Number(del?.meta?.changes || 0) === 0) return json({ error: 'Bookmark not found.' }, 404, origin, env);
        return json({ ok: true, deleted: true }, 200, origin, env);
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
        const sourceText = String(body.sourceText || body.arabic || '').slice(0, 2000);
        const sourceLanguage = ['ar', 'bn', 'en', 'auto'].includes(body.sourceLanguage) ? body.sourceLanguage : 'ar';
        const translation = String(body.translation || '').slice(0, 3000);
        const lang = body.targetLanguage === 'bn' ? 'bn' : 'en';
        const lectureTitle = String(body.lectureTitle || '').slice(0, 300);
        const activeBookId = body.activeBookId ? String(body.activeBookId) : null;
        const srcBook = activeBookId
          ? { identified: Boolean(KB_BOOKS.find((b) => b.id === activeBookId)), book: KB_BOOKS.find((b) => b.id === activeBookId) || null }
          : identifySourceBook(`${lectureTitle} ${sourceText}`);
        const refs = retrieveKbMultilingual(sourceText, sourceLanguage, 8, srcBook.book?.id || null).map((h) => ({
          kind: h.kind, id: h.id, score: h.score,
          arabic: h.entry.arabic || h.entry.ar || h.entry.arabic_title || h.entry.arabic_names?.[0] || '',
          english: h.entry.english || h.entry.en || h.entry.english_title || '',
          bengali: h.entry.bengali || h.entry.bn || h.entry.bengali_title || '',
          source: h.entry.source_reference || h.entry.verified_editions?.[0] || h.entry.known_for || '',
        }));
        return json({
          sourceBook: srcBook.identified
            ? { identified: true, id: srcBook.book.id, domain: srcBook.book.domain, arabicTitle: srcBook.book.arabic_title, englishTitle: srcBook.book.english_title, bengaliTitle: srcBook.book.bengali_title, author: srcBook.book.author_arabic }
            : { identified: false, book: null },
          references: refs,
          safety: evaluateSafety(sourceText, translation, lang, sourceLanguage),
        }, 200, origin, env);
      }

      const userKey = (request.headers.get('x-user-gemini-key') || '').trim();
      const usingPersonalKey = Boolean(userKey);
      const effectiveKey = (userKey || env.GEMINI_API_KEY || '').trim();

      if (request.method === 'POST' && pathname === '/api/session/token') {
        const body = await readJson(request);
        const srcLang = ['ar', 'bn', 'en', 'auto'].includes(body.sourceLanguage) ? body.sourceLanguage : 'ar';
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
          const aqCheck = await consumeQuotaEdge(env, resolvedAuth?.user || null, ipHash, 'session_start', request.headers.get('x-idempotency-key') || '');
          if (!aqCheck.ok) {
            return json({ code: aqCheck.code, error: aqCheck.error, quota: { ...formatQuota(ledger, env), account: await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash) } }, 429, origin, env);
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
              systemInstruction: { parts: [{ text: buildInstruction(lang, srcBook.book, srcLang) }] },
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
          const uid = resolvedAuth?.user?.id || `anon:${ipHash.slice(0, 24)}`;
          const now = Date.now();
          await env.DB.prepare(
            `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
             VALUES (?, ?, 0, ?, 0, 0, 0, ?)
             ON CONFLICT(user_id, date_utc) DO UPDATE SET total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds, updated_at_ms = excluded.updated_at_ms`
          ).bind(uid, todayUtc(), delta, now).run().catch(() => {});
          if (resolvedAuth?.user?.role !== 'google') {
            await env.DB.prepare(
              `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
               VALUES (?, ?, 0, ?, 0, ?)
               ON CONFLICT(ip_hash, date_utc) DO UPDATE SET guest_audio_seconds = guest_audio_seconds + excluded.guest_audio_seconds, updated_at_ms = excluded.updated_at_ms`
            ).bind(ipHash, todayUtc(), delta, now).run().catch(() => {});
          }
        }
        const ledger = await getLedgerRow(env);
        const aq = await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash);
        return json({ ok: true, quota: { ...formatQuota(ledger, env), account: aq } }, 200, origin, env);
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
        const uid = resolvedAuth?.user?.id || `anon:${ipHash.slice(0, 24)}`;
        await env.DB.prepare(
          'UPDATE user_daily_usage SET active_sessions = CASE WHEN active_sessions > 0 THEN active_sessions - 1 ELSE 0 END, updated_at_ms = ? WHERE user_id = ? AND date_utc = ?'
        ).bind(Date.now(), uid, todayUtc()).run().catch(() => {});
        const ledger = await getLedgerRow(env);
        const aq = await getAccountQuotaEdge(env, resolvedAuth?.user || null, ipHash);
        return json({ ok: true, quota: { ...formatQuota(ledger, env), account: aq } }, 200, origin, env);
      }

      if (request.method === 'POST' && pathname === '/api/modular/translate-chunk') {
        const body = await readJson(request, MAX_MODULAR_BODY);
        const t0 = performance.now();
        const srcLang = ['ar', 'bn', 'en', 'auto'].includes(body.sourceLanguage) ? body.sourceLanguage : 'ar';
        const lang = body.targetLanguage === 'bn' ? 'bn' : 'en';
        const voiceSpec = CLOUD_STUDIO_VOICES.find((v) => v.id === body.voiceId) || CLOUD_STUDIO_VOICES[0];
        if (!effectiveKey) {
          return json({ code: 'API_KEY_MISSING', error: 'GEMINI_API_KEY missing.' }, 503, origin, env);
        }
        if (!usingPersonalKey) {
          const rate = await bumpIpRate(env, ipHash, 'chunk', Number(env.IP_CHUNKS_PER_HOUR || 120));
          if (!rate.ok) return json({ code: 'RATE_LIMITED', error: 'Hourly modular chunk cap reached for this IP.' }, 429, origin, env);
          const aqChunk = await consumeQuotaEdge(env, resolvedAuth?.user || null, ipHash, 'chunk', request.headers.get('x-idempotency-key') || '');
          if (!aqChunk.ok) return json({ code: aqChunk.code, error: aqChunk.error }, 429, origin, env);
        }
        if (!body.pcm16kBase64) return json({ error: 'Missing pcm16kBase64' }, 400, origin, env);
        const rawPcm = b64ToBytes(body.pcm16kBase64);
        const aligned = rawPcm.subarray(0, rawPcm.byteLength - (rawPcm.byteLength % 2));
        if (aligned.byteLength < 3200) return json({ error: 'Audio chunk too short' }, 400, origin, env);
        const rms = Number(rmsInt16Bytes(aligned).toFixed(4));
        const inputDurationSec = Number((aligned.byteLength / 32000).toFixed(2));
        if (rms < SILENCE_RMS_THRESHOLD) {
          return json({ ok: true, skippedSilent: true, sourceLanguage: srcLang, detectedLanguage: 'none', reason: `Silent chunk (RMS ${rms.toFixed(4)}).`, inputDurationSec, inputRms: rms, audioBytes: 0, audioBase64: '', timings: { asrMs: 0, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - t0) } }, 200, origin, env);
        }

        const modModel = env.GEMINI_MODULAR_MODEL || 'gemini-3.5-flash-lite';
        const ttsModel = env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
        const wavIn = buildWavFromPcm16k(aligned);
        const prevSrcArr = (Array.isArray(body.rollingSourceContext) && body.rollingSourceContext.length ? body.rollingSourceContext : (Array.isArray(body.rollingArabicContext) ? body.rollingArabicContext : [])).slice(-4).map((s) => String(s || '').trim()).filter(Boolean);
        const prevSrc = prevSrcArr.join(' | ');
        const lastSrc = prevSrcArr.length ? prevSrcArr[prevSrcArr.length - 1] : '';
        const prevTargetList = Array.isArray(body.rollingTargetContext) ? body.rollingTargetContext.slice(-3).map((s) => String(s || '').trim()).filter(Boolean) : [];
        const prevTarget = prevTargetList.join(' | ');
        const lastTarget = prevTargetList.length ? prevTargetList[prevTargetList.length - 1] : '';

        const tAsr = performance.now();
        const asr = await callGeminiFlashJson(
          effectiveKey, modModel,
          [
            { inlineData: { mimeType: 'audio/wav', data: bytesToB64(wavIn) } },
            { text: `Source hint: ${srcLang} | Target: ${lang}.${prevSrc ? ` Previous source context (do not repeat or hallucinate): ${prevSrc}` : ''}${prevTarget ? ` Previous target context: ${prevTarget}` : ''} Return strict JSON: {"is_speech": boolean, "detected_language": "ar"|"bn"|"en"|"mixed", "source_transcript": string, "translation": string, "uncertain_spans": string[], "uncertain": boolean}` },
          ],
          `High-accuracy speech recognizer and faithful simultaneous translator (${srcLang} -> ${lang}). Preserve code-switched technical terms, proper nouns, numbers, dates, and Islamic terminology with zero commentary or fabricated citations. If silent/noise, set is_speech=false.`
        );
        const asrMs = Math.round(performance.now() - tAsr);
        let sourceTranscript = String(asr.source_transcript || asr.arabic_transcript || '').trim();
        const detectedLanguage = String(asr.detected_language || srcLang);
        if (!asr.is_speech || !sourceTranscript) {
          return json({ ok: true, skippedSilent: true, sourceLanguage: srcLang, detectedLanguage: 'none', reason: 'No intelligible speech detected.', inputDurationSec, inputRms: rms, audioBytes: 0, audioBase64: '', timings: { asrMs, kbMs: 0, mtMs: 0, ttsMs: 0, totalMs: Math.round(performance.now() - t0) } }, 200, origin, env);
        }
        const sDedup = dedupBoundaryOverlap(lastSrc, sourceTranscript);
        if (sDedup.text) sourceTranscript = sDedup.text;

        const tKb = performance.now();
        const srcBook = body.activeBookId
          ? { identified: Boolean(KB_BOOKS.find((b) => b.id === body.activeBookId)), book: KB_BOOKS.find((b) => b.id === body.activeBookId) || null }
          : identifySourceBook(`${body.lectureTitle || ''} ${sourceTranscript}`);
        const hits = retrieveKbMultilingual(sourceTranscript, srcLang === 'auto' ? detectedLanguage : srcLang, 8, srcBook.book?.id || null);
        const kbHints = hits.map((h) => `${h.entry.arabic || h.entry.bn || h.entry.en || h.entry.arabic_title || ''} => ${lang === 'bn' ? (h.entry.bengali || h.entry.bn || h.entry.bengali_title || '') : (h.entry.english || h.entry.en || h.entry.english_title || '')}`).join('; ');
        const kbMs = Math.round(performance.now() - tKb);

        let rawTranslation = String(asr.translation || '').trim();
        let safety = evaluateSafety(sourceTranscript, dedupBoundaryOverlap(lastTarget, rawTranslation).text, lang, srcLang === 'auto' ? detectedLanguage : srcLang);
        const tMt = performance.now();
        let refinementTriggered = shouldRefineEdge(hits, rawTranslation, lang, safety, Boolean(asr.uncertain), Boolean(body.forceTwoPass));
        if (refinementTriggered) {
          const mt = await callGeminiFlashJson(
            effectiveKey, modModel,
            [{ text: `Refine this ${srcLang} -> ${lang} translation naturally and faithfully.\n${prevSrc ? `Previous source context: ${prevSrc}\n` : ''}${prevTarget ? `Previous ${lang.toUpperCase()} context: ${prevTarget}\n` : ''}${srcBook.identified ? `Source Book: ${srcBook.book.english_title}\n` : ''}${kbHints ? `KB Glossary: ${kbHints}\n` : ''}${safety.flags?.length ? `Fix issues: ${safety.flags.map((f) => f.detail).join('; ')}\n` : ''}Source:\n${sourceTranscript}\nDraft:\n${rawTranslation}\nReturn strict JSON: {"translation": string, "uncertain": boolean}` }],
            'Exact multilingual translator for Bangla, English, and classical Arabic Islamic lectures. Zero commentary or fabricated citations.',
            'mt'
          );
          rawTranslation = String(mt.translation || rawTranslation).trim();
        }
        const dedup = dedupBoundaryOverlap(lastTarget, rawTranslation);
        const translation = dedup.text;
        const mtMs = Math.round(performance.now() - tMt);

        safety = evaluateSafety(sourceTranscript, translation, lang, srcLang === 'auto' ? detectedLanguage : srcLang);
        const blocked = safety.status === 'BLOCK_CRITICAL_ERROR' || !translation;
        const tTts = performance.now();
        let audioBase64 = '';
        let audioBytes = 0;
        if (!blocked) {
          const tts = await callGeminiTts(effectiveKey, ttsModel, normalizeTextForSpeechEdge(translation, lang), voiceSpec.voiceName);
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
          sourceLanguage: srcLang,
          detectedLanguage,
          refinementTriggered,
          contentCategory: safety.contentCategory,
          engine: { asrMtBackend: `cloudflare/${modModel}`, ttsEngine: `${ttsModel} (${voiceSpec.voiceName})`, voiceId: voiceSpec.id, voiceLabel: voiceSpec.label, voiceGender: 'male', license: voiceSpec.license },
          inputDurationSec,
          inputRms: rms,
          arabic: sourceTranscript,
          sourceTranscript,
          translation,
          deduplicated: { sourceOverlapRemoved: sDedup.overlapWordsRemoved, overlapWordsRemoved: dedup.overlapWordsRemoved },
          sourceBook: srcBook.identified ? { identified: true, id: srcBook.book.id, domain: srcBook.book.domain, arabicTitle: srcBook.book.arabic_title, englishTitle: srcBook.book.english_title, bengaliTitle: srcBook.book.bengali_title, author: srcBook.book.author_arabic } : { identified: false, book: null },
          kbHits: hits.map((h) => ({ kind: h.kind, id: h.id, score: h.score, arabic: h.entry.arabic || h.entry.ar || h.entry.arabic_title || '', english: h.entry.english || h.entry.en || h.entry.english_title || '', bengali: h.entry.bengali || h.entry.bn || h.entry.bengali_title || '', source: h.entry.source_reference || '' })),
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
