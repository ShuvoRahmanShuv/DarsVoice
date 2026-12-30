/**
 * DarsVoice v2.4 — Pure ESM Text-to-Speech Normalizer & Sentence Boundary Chunker.
 * Zero Node-only dependencies so server/ and worker/ share exact speech preprocessing.
 *
 * Keeps visual display transcripts untouched while producing clean, natural,
 * properly paced speech input for Gemini 3.8 TTS, Kokoro-82M, Piper, and Libra-TTS.
 */

const BN_DIGIT_CHARS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBengaliDigits(str) {
  return String(str).replace(/\d/g, (d) => BN_DIGIT_CHARS[Number(d)] ?? d);
}

const BENGALI_SPEECH_FIXES = [
  ['আবদুর রাযযাক আল-বদর', 'আবদুর রাজ্জাক আল বদর'],
  ['আব্দুর রাজ্জাক আল-বদর', 'আব্দুর রাজ্জাক আল বদর'],
  ['আল-বদর', 'আল বদর'],
  ['আহলুস সুন্নাহ ওয়াল জামাআতের', 'আহলুস সুন্না ওয়াল জামাআতের'],
  ['আহলুস সুন্নাহ ওয়াল জামাআত', 'আহলুস সুন্না ওয়াল জামাআত'],
  ['আহলুস সুন্নাহর', 'আহলুস সুন্নার'],
  ['আহলুস সুন্নাহ', 'আহলুস সুন্না'],
  ['সুন্নাহর', 'সুন্নার'],
  ['সুন্নাহকে', 'সুন্নাকে'],
  ['সুন্নাহতে', 'সুন্নাতে'],
  ['সুন্নাহ', 'সুন্না'],
  ['আকীদাহর', 'আকীদার'],
  ['আকিদাহর', 'আকীদার'],
  ['আকীদাহকে', 'আকীদাকে'],
  ['আকিদাহকে', 'আকীদাকে'],
  ['আকীদাহতে', 'আকীদাতে'],
  ['আকীদাহ', 'আকীদা'],
  ['আকিদাহ', 'আকীদা'],
  ['শিরক', 'শির্ক'],
  // Longest-first inflected forms: explicit vowel letter 'আ' prevents Piper/eSpeak 'তাইমির' clipping.
  ['ইবনু তাইমিয়্যাহর', 'ইবনে তাইমিআর'],
  ['ইবনে তাইমিয়্যাহর', 'ইবনে তাইমিআর'],
  ['ইবনু তাইমিয়্যাহকে', 'ইবনে তাইমিআকে'],
  ['ইবনে তাইমিয়্যাহকে', 'ইবনে তাইমিআকে'],
  ['ইবনু তাইমিয়্যাহ', 'ইবনে তাইমিআ'],
  ['ইবনে তাইমিয়্যাহ', 'ইবনে তাইমিআ'],
  ['রাহিমাহুমুল্লাহ', 'রাহিমাহুমুল্লাহ্'],
  ['রাহিমাহুল্লাহ', 'রাহিমাহুল্লাহ্'],
  ['সহীহ', 'সহীহ্'],
  ['সহিহ', 'সহীহ্'],
  ['সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের', 'সাল্লাল্লাহু আলাইহি ওয়া সাল্লামের'],
  ['সাল্লাল্লাহু আলাইহি ওয়াসাল্লাম', 'সাল্লাল্লাহু আলাইহি ওয়া সাল্লাম'],
];

const EN_TECHNICAL_FIXES = [
  [/\b(\d+(?:\.\d+)?)\s*kHz\b/gi, '$1 kilohertz'],
  [/\b(\d+(?:\.\d+)?)\s*Hz\b/g, '$1 hertz'],
  [/\b(\d+(?:\.\d+)?)\s*ms\b/g, '$1 milliseconds'],
  [/\b(\d+(?:\.\d+)?)\s*%/g, '$1 percent'],
  [/\be\.g\.,?\s*/gi, 'for example, '],
  [/\bi\.e\.,?\s*/gi, 'that is, '],
  [/\bvs\.\s*/gi, 'versus '],
  [/\bWebSocket\b/g, 'web socket'],
];

const BN_TECHNICAL_FIXES = [
  [/\b([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*kHz\b/gi, (_, n) => `${toBengaliDigits(n)} কিলোহার্টজ`],
  [/\b([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*Hz\b/g, (_, n) => `${toBengaliDigits(n)} হার্টজ`],
  [/\b([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*ms\b/g, (_, n) => `${toBengaliDigits(n)} মিলিসেকেন্ড`],
  [/([0-9০-৯]+(?:\.[0-9০-৯]+)?)\s*%/g, (_, n) => `${toBengaliDigits(n)} শতাংশ`],
  [/\bWebSocket\b/gi, 'ওয়েবসকেট'],
  [/\bAPI\b/g, 'এপিআই'],
  [/\bTTS\b/g, 'টিটিএস'],
  [/\bASR\b/g, 'এএসআর'],
];

/**
 * Truncates text at the nearest sentence boundary (never mid-word) <= maxChars.
 */
export function truncateAtSentenceBoundary(text, maxChars = 900) {
  const s = String(text || '').trim();
  if (s.length <= maxChars) return s;
  const slice = s.slice(0, maxChars);
  const boundaryIdx = Math.max(
    slice.lastIndexOf('।'),
    slice.lastIndexOf('.'),
    slice.lastIndexOf('?'),
    slice.lastIndexOf('!'),
    slice.lastIndexOf(';')
  );
  if (boundaryIdx >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, boundaryIdx + 1).trim();
  }
  const spaceIdx = slice.lastIndexOf(' ');
  return (spaceIdx > 0 ? slice.slice(0, spaceIdx) : slice).trim();
}

/**
 * Normalizes translated display text into natural, well-paced TTS input.
 */
export function normalizeTextForSpeech(text, targetLanguage = 'en', { engine = 'gemini', maxChars = 900 } = {}) {
  let out = String(text || '').normalize('NFC').trim();
  if (!out) return '';

  // Remove markdown formatting artifacts, stray brackets, and repeated spaces
  out = out
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[\u200c\u200d]/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+([.,!?;:।])/g, '$1')
    .replace(/([।.!?])(?=[^\s"')\]]|$)/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();

  if (targetLanguage === 'bn') {
    for (const [re, repl] of BN_TECHNICAL_FIXES) {
      out = out.replace(re, repl);
    }
    // Apply phonetic fixes for local Piper/eSpeak/Libra engines; Gemini 3.8 TTS handles
    // native orthography well except hyphen-splitting & zero-width artifacts.
    if (engine !== 'gemini') {
      for (const [pat, repl] of BENGALI_SPEECH_FIXES) {
        if (out.includes(pat)) out = out.replaceAll(pat, repl);
      }
    }
    out = out.replace(/([\u0980-\u09FF])-([\u0980-\u09FF])/g, '$1 $2');
  } else {
    for (const [re, repl] of EN_TECHNICAL_FIXES) {
      out = out.replace(re, repl);
    }
    if (engine === 'gemini') {
      out = out.replace(/\bTawheed\b/g, 'Tawheed');
    }
  }

  return truncateAtSentenceBoundary(out.replace(/\s+/g, ' ').trim(), maxChars);
}
