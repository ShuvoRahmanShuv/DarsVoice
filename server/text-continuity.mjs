/**
 * DarsVoice 2.2 — Text Continuity, Boundary-Overlap Deduplication & Spoken Numeral Extraction.
 * Pure ESM with zero Node-only APIs so server/ and worker/ can share identical logic.
 */

const EASTERN_ARABIC_DIGITS = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

const BENGALI_DIGITS = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

const ARABIC_WORD_NUMBERS = [
  ['ثلاثمائة', '300'], ['اربعمائة', '400'], ['خمسمائة', '500'],
  ['ستمائة', '600'], ['سبعمائة', '700'], ['ثمانمائة', '800'],
  ['تسعمائة', '900'], ['مائة', '100'], ['مئة', '100'], ['الف', '1000'],
  ['اربعون', '40'], ['اربعين', '40'], ['ثلاثون', '30'], ['ثلاثين', '30'],
  ['خمسون', '50'], ['خمسين', '50'], ['ستون', '60'], ['ستين', '60'],
  ['سبعون', '70'], ['سبعين', '70'], ['ثمانون', '80'], ['ثمانين', '80'],
  ['تسعون', '90'], ['تسعين', '90'], ['عشرون', '20'], ['عشرين', '20'],
  ['عشرة', '10'], ['عشر', '10'], ['تسعة', '9'], ['تسع', '9'],
  ['ثمانية', '8'], ['ثماني', '8'], ['سبعة', '7'], ['سبع', '7'],
  ['ستة', '6'], ['ست', '6'], ['خمسة', '5'], ['خمس', '5'],
  ['اربعة', '4'], ['اربع', '4'], ['ثلاثة', '3'], ['ثلاث', '3'],
  ['اثنان', '2'], ['اثنين', '2'], ['واحد', '1'], ['الأول', '1'], ['الاول', '1'],
  ['الثاني', '2'], ['الثالث', '3'], ['الرابع', '4'], ['الخامس', '5'],
  ['السادس', '6'], ['السابع', '7'], ['الثامن', '8'], ['التاسع', '9'], ['العاشر', '10'],
];

const LATIN_WORD_NUMBERS = [
  ['one', '1'], ['first', '1'], ['two', '2'], ['second', '2'], ['three', '3'], ['third', '3'],
  ['four', '4'], ['fourth', '4'], ['five', '5'], ['fifth', '5'], ['six', '6'], ['sixth', '6'],
  ['seven', '7'], ['seventh', '7'], ['eight', '8'], ['eighth', '8'], ['nine', '9'], ['ninth', '9'],
  ['ten', '10'], ['tenth', '10'], ['twenty', '20'], ['thirty', '30'], ['forty', '40'], ['fifty', '50'],
];

const BN_WORD_NUMBERS = [
  ['এক', '1'], ['প্রথম', '1'], ['দুই', '2'], ['দ্বিতীয়', '2'], ['তিন', '3'], ['তৃতীয়', '3'],
  ['চার', '4'], ['চতুর্থ', '4'], ['পাঁচ', '5'], ['পঞ্চম', '5'], ['ছয়', '6'], ['ষষ্ঠ', '6'],
  ['সাত', '7'], ['সপ্তম', '7'], ['আট', '8'], ['অষ্টম', '8'], ['নয়', '9'], ['নবম', '9'],
  ['দশ', '10'], ['দশম', '10'], ['চল্লিশ', '40'], ['পঞ্চাশ', '50'],
];

export function normalizeDigits(text) {
  return String(text || '').replace(/[٠-٩۰-۹০-৯]/g, (ch) => {
    return EASTERN_ARABIC_DIGITS[ch] ?? BENGALI_DIGITS[ch] ?? ch;
  });
}

function normalizeToken(tok) {
  return normalizeDigits(tok)
    .normalize('NFC')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Strips repeated leading words in `currentText` that exactly duplicate the tail of `previousText`
 * (caused by overlapping audio chunks or lecturer phrase restarts across chunk boundaries).
 * Preserves legitimate repetitions that occur entirely within `currentText`.
 */
export function deduplicateBoundaryOverlap(previousText, currentText, { minWords = 2, maxWords = 8 } = {}) {
  const prevRaw = String(previousText || '').trim();
  const currRaw = String(currentText || '').trim();
  if (!prevRaw || !currRaw) {
    return { text: currRaw, overlapWordsRemoved: 0, matchedPhrase: '' };
  }

  const prevTokens = prevRaw.split(/\s+/).map(normalizeToken).filter(Boolean);
  const currOriginal = currRaw.split(/\s+/).filter(Boolean);
  const currTokens = currOriginal.map(normalizeToken);

  const upper = Math.min(maxWords, prevTokens.length, currTokens.length);
  for (let k = upper; k >= minWords; k -= 1) {
    let matches = true;
    for (let i = 0; i < k; i += 1) {
      const p = prevTokens[prevTokens.length - k + i];
      const c = currTokens[i];
      if (!p || !c || p !== c) {
        matches = false;
        break;
      }
    }
    if (matches) {
      // Never swallow the entire segment — leave remaining text if any, otherwise keep empty only if exact echo
      const remaining = currOriginal.slice(k).join(' ').replace(/^[,;:—–\-।]+\s*/, '').trim();
      if (remaining.length === 0 && k < currOriginal.length) continue;
      return {
        text: remaining,
        overlapWordsRemoved: k,
        matchedPhrase: currOriginal.slice(0, k).join(' '),
      };
    }
  }

  return { text: currRaw, overlapWordsRemoved: 0, matchedPhrase: '' };
}

/**
 * Extracts explicit numeric digits (and chapter:verse markers) for drift verification.
 * Returns normalized ASCII digit strings, excluding single-letter noise.
 */
export function extractSpokenNumbers(text) {
  const norm = normalizeDigits(text);
  const matches = norm.match(/\b\d+(?::\d+)?\b/g) || [];
  return [...new Set(matches)];
}

/**
 * Extracts soft number cues (including Arabic/EN/BN words) used to avoid false positives
 * when Arabic writes a number in words (e.g., "أربعون") and EN/BN prints digits ("40").
 */
export function extractNumberValueSet(text) {
  const values = new Set(extractSpokenNumbers(text));
  const cleaned = normalizeDigits(text)
    .normalize('NFC')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .toLowerCase();

  for (const [word, val] of [...ARABIC_WORD_NUMBERS, ...LATIN_WORD_NUMBERS, ...BN_WORD_NUMBERS]) {
    const normWord = word.replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627').toLowerCase();
    if (cleaned.includes(normWord)) {
      values.add(val);
    }
  }
  return values;
}
