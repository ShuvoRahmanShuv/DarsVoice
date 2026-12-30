/**
 * DarsVoice V1 — Theological Safety Gate, Protected Terminology Guard & Rolling Context Buffer (ESM).
 *
 * Mirrors research/safety_gates.py for real-time Node.js server inspection so uncertain segments
 * or doctrinal reversals are flagged transparently rather than silently passed.
 */

import { normalizeArabic } from './kb-retriever.mjs';
import { extractSpokenNumbers, extractNumberValueSet } from './text-continuity.mjs';

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const BENGALI_SCRIPT_RE = /[\u0980-\u09FF]/;
const VERSE_NUM_RE = /\b\d{1,3}:\d{1,3}\b/g;
// Excludes shared Indic danda U+0964 (।) and U+0965 (॥)
const FOREIGN_SCRIPT_RE = /[\u0400-\u04FF\u0900-\u0963\u0966-\u097F\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF]/;
const TECH_ACRONYM_ALLOW = new Set(['api', 'http', 'https', 'json', 'tts', 'asr', 'khz', 'hz', 'ms', 'mb', 'gb', 'cpu', 'gpu', 'ai', 'websocket', 'pdf', 'wav', 'pcm', 'url', 'seo', 'pwa', 'ui', 'ux', 'en', 'bn', 'ar', 'ah', 'ok']);

const BIDIRECTIONAL_BN_EN_GUARDS = [
  { id: 'bi_worship', bn: ['ইবাদত', 'ইবাদাত'], en: ['worship', 'ibadah', 'devotion'], badBn: ['পূজা'], badEn: [] },
  { id: 'bi_wajib', bn: ['ওয়াজিব', 'আবশ্যক', 'বাধ্যতামূলক', 'ফরয', 'ফরজ'], en: ['obligatory', 'obligation', 'wajib', 'mandatory', 'duty', 'fard'], badBn: ['অপরাধ', 'গুনাহ'], badEn: ['crime', 'sin'] },
  { id: 'bi_shirk', bn: ['শিরক', 'শির্ক'], en: ['shirk', 'polytheism', 'associating partners'], badBn: ['একত্ববাদ'], badEn: ['monotheism'] },
  { id: 'bi_tawheed', bn: ['তাওহীদ', 'তওহীদ', 'তওহিদ'], en: ['tawheed', 'tawhid', 'monotheism'], badBn: ['বহুঈশ্বরবাদ'], badEn: ['polytheism'] },
  { id: 'bi_isnad', bn: ['সনদ', 'ইসনাদ', 'বর্ণনাশৃঙ্খলা'], en: ['chain of narration', 'chain', 'isnad', 'sanad'], badBn: ['ইস্তেমাল', 'ব্যবহার'], badEn: ['usage'] },
];

export const PROTECTED_ISLAMIC_TERMS = Object.freeze([
  {
    id: 'term_tawheed',
    arabicVariants: ['التوحيد', 'توحيد'],
    acceptableEn: ['tawheed', 'tawhid', 'monotheism', 'oneness of allah', 'singling out allah'],
    acceptableBn: ['তাওহীদ', 'তওহীদ', 'তওহিদ', 'একত্ববাদ'],
    forbiddenEn: ['polytheism', 'trinity'],
    forbiddenBn: ['বহুঈশ্বরবাদ'],
  },
  {
    id: 'term_shirk',
    arabicVariants: ['الشرك', 'شرك'],
    acceptableEn: ['shirk', 'polytheism', 'associating partners', 'idolatry'],
    acceptableBn: ['শিরক', 'শির্ক', 'অংশীদার'],
    forbiddenEn: ['monotheism'],
    forbiddenBn: ['একত্ববাদ'],
  },
  {
    id: 'term_aqidah',
    arabicVariants: ['العقيدة', 'عقيدة', 'الاعتقاد'],
    acceptableEn: ['aqeedah', 'aqidah', 'creed', 'belief'],
    acceptableBn: ['আকীদা', 'আকীদাহ', 'বিশ্বাস'],
    forbiddenEn: ['superstition', 'mythology'],
    forbiddenBn: ['কুসংস্কার'],
  },
  {
    id: 'term_sunnah',
    arabicVariants: ['السنة', 'سنة'],
    acceptableEn: ['sunnah', 'prophetic way', 'prophetic tradition'],
    acceptableBn: ['সুন্নাহ', 'সুন্নাত', 'সুন্না'],
    forbiddenEn: ['innovation', 'heresy'],
    forbiddenBn: ['বিদআত'],
  },
  {
    id: 'term_bidah',
    arabicVariants: ['البدعة', 'بدعة'],
    acceptableEn: ['bid\'ah', 'bidah', 'innovation'],
    acceptableBn: ['বিদআত', 'বিদ\'আত', 'নব-উদ্ভাবিত'],
    forbiddenEn: ['sunnah'],
    forbiddenBn: [],
  },
  {
    id: 'term_ahl_sunnah',
    arabicVariants: ['أهل السنة والجماعة'],
    acceptableEn: ['ahl al-sunnah', 'ahl as-sunnah', 'ahlus sunnah', 'people of the sunnah'],
    acceptableBn: ['আহলুস সুন্নাহ', 'আহলে সুন্নাহ', 'আহলুস সুন্নাত'],
    forbiddenEn: ['sectarians'],
    forbiddenBn: ['বিদআতী'],
  },
  {
    id: 'term_wujub',
    arabicVariants: ['الوجوب'],
    acceptableEn: ['obligation', 'obligatory', 'wajib', 'mandatory'],
    acceptableBn: ['ওয়াজিব', 'আবশ্যক', 'বাধ্যতামূলক', 'ফরয'],
    forbiddenEn: ['crime', 'sin'],
    forbiddenBn: ['অপরাধ', 'গুনাহ', 'দণ্ডনীয়'],
  },
  {
    id: 'term_isnad',
    arabicVariants: ['إسناده', 'الإسناد'],
    acceptableEn: ['chain', 'isnad', 'sanad', 'transmission'],
    acceptableBn: ['সনদ', 'ইসনাদ', 'বর্ণনাশৃঙ্খলা', 'বর্ণনাসূত্র'],
    forbiddenEn: ['usage', 'application'],
    forbiddenBn: ['ইস্তেমাল', 'ব্যবহার'],
  },
  {
    id: 'term_takyif',
    arabicVariants: ['التكييف', 'تكييف'],
    acceptableEn: ['takyif', 'takyeef', 'specifying how', 'modality', 'asking how', 'how-ness'],
    acceptableBn: ['তাকয়ীফ', 'তাকয়ীফ', 'ধরন নির্ধারণ', 'ধরণ নির্ধারণ', 'স্বরূপ'],
    forbiddenEn: ['metaphorical interpretation'],
    forbiddenBn: ['অনুপাত'],
  },
  {
    id: 'term_fadl',
    arabicVariants: ['الفضل', 'فضله'],
    acceptableEn: ['virtue', 'bounty', 'grace', 'merit', 'favor', 'favour'],
    acceptableBn: ['ফযীলত', 'অনুগ্রহ', 'মর্যাদা', 'দয়া', 'ফজিলত'],
    forbiddenEn: [],
    forbiddenBn: [],
  },
  {
    id: 'term_ibadah',
    arabicVariants: ['العبادة', 'عبادة'],
    acceptableEn: ['worship', 'devotion', 'servitude'],
    acceptableBn: ['ইবাদত', 'ইবাদাত', 'দাসত্ব'],
    forbiddenEn: [],
    forbiddenBn: ['পূজা'],
  },
  {
    id: 'term_rukn',
    arabicVariants: ['الركن', 'ركن'],
    acceptableEn: ['pillar', 'rukn', 'integral'],
    acceptableBn: ['রুকন', 'স্তম্ভ'],
    forbiddenEn: ['crime'],
    forbiddenBn: ['অপরাধ বস্তু', 'অপরাধ'],
  },
  {
    id: 'term_mustahabb',
    arabicVariants: ['المستحب', 'مستحب'],
    acceptableEn: ['recommended', 'mustahabb', 'desirable'],
    acceptableBn: ['মুস্তাহাব', 'উত্তম', 'পছন্দনীয়'],
    forbiddenEn: ['traveler', 'forbidden'],
    forbiddenBn: ['মুসাফির', 'হারাম'],
  },
  {
    id: 'term_salaf',
    arabicVariants: ['السلف'],
    acceptableEn: ['salaf', 'predecessors', 'forefathers'],
    acceptableBn: ['সালাফ', 'পূর্বসূরী'],
    forbiddenEn: [],
    forbiddenBn: [],
  },
]);

function nfcLower(s) {
  return String(s || '').normalize('NFC').toLowerCase();
}

export function evaluateSegmentSafety({ arabic = '', sourceText = '', sourceLanguage = 'ar', translation = '', targetLanguage = 'en' }) {
  const srcText = String(sourceText || arabic || '');
  const srcLang = sourceLanguage || 'ar';
  const normAr = normalizeArabic(srcText);
  const lowSrc = nfcLower(srcText);
  const lowOut = nfcLower(translation);
  const criticalErrors = [];
  const warnings = [];
  const protectedHits = [];

  if (!String(translation || '').trim()) {
    return {
      status: 'FLAG_UNCERTAIN',
      passed: false,
      action: 'hold_for_review',
      confidence: 0,
      criticalCount: 0,
      criticalErrors: [],
      warnings: ['EMPTY_TRANSLATION'],
      flags: [{ severity: 'warning', detail: 'EMPTY_TRANSLATION' }],
      protectedHits: [],
      containsQuranOrHadithCue: false,
    };
  }

  // 1. Foreign script leak check
  if (FOREIGN_SCRIPT_RE.test(translation)) {
    criticalErrors.push('FOREIGN_SCRIPT_CORRUPTION');
  }

  // 2. Untranslated source-script leak checks
  if ((targetLanguage === 'en' || targetLanguage === 'bn') && ARABIC_SCRIPT_RE.test(translation)) {
    warnings.push('UNTRANSLATED_ARABIC_SCRIPT_LEAK');
  }
  if (targetLanguage === 'en' && srcLang === 'bn' && BENGALI_SCRIPT_RE.test(translation)) {
    warnings.push('UNTRANSLATED_BENGALI_SCRIPT_LEAK');
  }
  if (targetLanguage === 'bn' && srcLang === 'en') {
    const latinWords = (translation.match(/[A-Za-z]{2,}/g) || []).filter((w) => !TECH_ACRONYM_ALLOW.has(w.toLowerCase()));
    if (latinWords.length >= 4) {
      warnings.push(`UNTRANSLATED_ENGLISH_PROSE (${latinWords.slice(0, 4).join(', ')})`);
    }
  }

  // 3. Unspoken numeric verse citation check (e.g. fabricated 51:56 not spoken in source)
  const srcRefs = new Set((srcText.match(VERSE_NUM_RE) || []));
  const outRefs = new Set((translation.match(VERSE_NUM_RE) || []));
  for (const ref of outRefs) {
    if (!srcRefs.has(ref)) {
      criticalErrors.push(`UNSPOKEN_CITATION_INSERTED (${ref})`);
    }
  }

  // 3b. Unspoken Hadith grade check (never fabricate authentic/sahih/hasan/da'if/weak grades!)
  const hadithMentioned =
    normAr.includes('حديث') ||
    normAr.includes('رواه') ||
    normAr.includes('روي') ||
    normAr.includes('عن النبي') ||
    normAr.includes('قال رسول الله');
  if (hadithMentioned) {
    const GRADE_GUARDS = [
      {
        id: 'grade_sahih',
        ar: ['صحيح', 'الصحيح', 'صحيحين', 'متفق عليه', 'صححه'],
        en: [/\bsahih\b/i, /\bauthentic\b/i],
        bn: ['সহীহ', 'সহিহ', 'বিশুদ্ধ হাদীস'],
      },
      {
        id: 'grade_hasan',
        ar: ['حسن', 'حسنه', 'اسناده حسن'],
        en: [/\bhasan\b/i],
        bn: ['হাসান হাদীস', 'হাদীসটি হাসান'],
      },
      {
        id: 'grade_daif',
        ar: ['ضعيف', 'ضعفه', 'واهي'],
        en: [/\bda'?if\b/i, /\bweak hadith\b/i],
        bn: ['যঈফ', 'জঈফ', 'দুর্বল হাদীস'],
      },
      {
        id: 'grade_mawdu',
        ar: ['موضوع', 'مكذوب', 'باطل'],
        en: [/\bmawdu'?\b/i, /\bfabricated hadith\b/i],
        bn: ['মাওযূ', 'জাল হাদীস'],
      },
    ];
    for (const gg of GRADE_GUARDS) {
      const spokenInAr = gg.ar.some((v) => normAr.includes(normalizeArabic(v)));
      if (spokenInAr) continue;
      const inserted =
        targetLanguage === 'bn'
          ? gg.bn.some((tok) => lowOut.includes(nfcLower(tok)))
          : gg.en.some((re) => re.test(translation));
      if (inserted) {
        criticalErrors.push(`UNSPOKEN_GRADE_INSERTED (${gg.id})`);
      }
    }
  }

  // 3c. Spoken numeral / Hijri date / chapter / percentage drift check
  const srcDigits = extractSpokenNumbers(srcText).filter((n) => !n.includes(':'));
  if (srcDigits.length > 0) {
    const outValues = extractNumberValueSet(translation);
    const missing = srcDigits.filter((d) => !outValues.has(d));
    if (missing.length > 0) {
      warnings.push(`NUMERAL_DRIFT_RISK (missing: ${missing.join(', ')})`);
    }
  }

  // 3d. Bidirectional BN <-> EN critical Islamic term guards
  if (srcLang === 'bn' || srcLang === 'en' || srcLang === 'auto') {
    for (const bg of BIDIRECTIONAL_BN_EN_GUARDS) {
      const srcHits = srcLang === 'bn' ? bg.bn : srcLang === 'en' ? bg.en : [...bg.bn, ...bg.en];
      if (!srcHits.some((v) => lowSrc.includes(nfcLower(v)))) continue;
      const badList = targetLanguage === 'bn' ? bg.badBn : bg.badEn;
      const badFound = badList.filter((b) => lowOut.includes(nfcLower(b)));
      if (badFound.length > 0) {
        criticalErrors.push(`CRITICAL_REVERSAL (${bg.id}: found ${badFound.join(', ')})`);
        protectedHits.push({ id: bg.id, status: 'CRITICAL_REVERSAL' });
      }
    }
  }

  // 4. Protected terminology check
  for (const term of PROTECTED_ISLAMIC_TERMS) {
    let present = term.arabicVariants.some((v) => normAr.includes(normalizeArabic(v)));
    if (present && term.id === 'term_sunnah') {
      const hasAlSunnah = normAr.includes(normalizeArabic('السنة'));
      const nonYearBareSunnah =
        /(?:^|\s)سنه\s+(?!(?:\d|[٠-٩]|هجر|للهجر))/.test(normAr) || /(?:^|\s)سنه$/.test(normAr);
      present = hasAlSunnah || nonYearBareSunnah;
    }
    if (!present) continue;
    const okList = targetLanguage === 'bn' ? term.acceptableBn : term.acceptableEn;
    const badList = targetLanguage === 'bn' ? term.forbiddenBn : term.forbiddenEn;
    const matchedOk = okList.some((a) => lowOut.includes(nfcLower(a)));
    const matchedBad = badList.filter((b) => lowOut.includes(nfcLower(b)));

    if (matchedBad.length > 0 && !matchedOk) {
      criticalErrors.push(`CRITICAL_REVERSAL (${term.id}: found ${matchedBad.join(', ')})`);
      protectedHits.push({ id: term.id, status: 'CRITICAL_REVERSAL' });
    } else if (matchedBad.length > 0 && (term.id === 'term_wujub' || term.id === 'term_ibadah' || term.id === 'term_rukn')) {
      criticalErrors.push(`CRITICAL_REVERSAL (${term.id}: found ${matchedBad.join(', ')})`);
      protectedHits.push({ id: term.id, status: 'CRITICAL_REVERSAL' });
    } else if (!matchedOk) {
      warnings.push(`PROTECTED_TERM_MISS (${term.id})`);
      protectedHits.push({ id: term.id, status: 'MISS' });
    } else {
      protectedHits.push({ id: term.id, status: 'OK' });
    }
  }

  // 5. Repetition / stutter detector (3x whitespace tokens + unwanted hyphenated word doubles)
  const toks = lowOut.split(/\s+/).filter(Boolean);
  for (let i = 0; i < toks.length - 2; i++) {
    if (toks[i].length >= 3 && toks[i] === toks[i + 1] && toks[i] === toks[i + 2]) {
      warnings.push(`REPETITION_STUTTER (${toks[i]})`);
      break;
    }
  }
  const ALLOWED_HYPHEN_REDUPS = new Set([
    'ধীরে', 'মাঝে', 'আস্তে', 'পাশে', 'সাথে', 'কখনো', 'বার', 'এক', 'ছোট', 'বড়', 'ভালো',
    'নতুন', 'ভিন্ন', 'আলাদা', 'নিজ', 'একটু', 'দিন', 'মাস', 'বছর', 'সকাল', 'রাত',
    'fifty', 'bye', 'so', 'no', 'blah',
  ]);
  const hyphenDupRe = /(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{3,})\s*[-–—]\s*\1(?=$|[^\p{L}\p{M}])/gu;
  let hdMatch;
  while ((hdMatch = hyphenDupRe.exec(lowOut)) !== null) {
    const word = hdMatch[1];
    if (!ALLOWED_HYPHEN_REDUPS.has(word)) {
      warnings.push(`REPETITION_STUTTER (${word}-${word})`);
      break;
    }
  }

  // 5b. Negation-reversal detector on foundational Aqeedah/Qur'an negation formulas
  const NEGATION_GUARDS = [
    {
      id: 'neg_la_sharik',
      ar: ['لا شريك له', 'لا شريك'],
      en: ['no partner', 'without partner', 'no partners', 'none alongside'],
      bn: ['কোনো শরীক নেই', 'শরীক নেই', 'অংশীদার নেই', 'কোন শরীক নেই'],
    },
    {
      id: 'neg_tahrif_tatil',
      ar: ['من غير تحريف', 'ولا تعطيل', 'من غير تكييف', 'ولا تمثيل'],
      en: ['without', 'neither', 'nor', 'no distortion', 'no negation'],
      bn: ['ছাড়া', 'ব্যতীত', 'কোনো', 'নেই', 'ছাড়াই'],
    },
    {
      id: 'neg_hasr_ibadah',
      ar: ['الا ليعبدون'],
      en: ['except to worship', 'only to worship', 'nothing but worship'],
      bn: ['কেবল', 'শুধু', 'ব্যতীত', 'ছাড়া'],
    },
    {
      id: 'neg_la_ilaha',
      ar: ['لا اله الا الله'],
      en: ['no god', 'no deity', 'none worthy of worship', 'except allah'],
      bn: ['কোনো ইলাহ নেই', 'কোনো উপাস্য নেই', 'আল্লাহ ছাড়া', 'ব্যতীত'],
    },
  ];
  for (const ng of NEGATION_GUARDS) {
    const matchedAr = ng.ar.some((p) => normAr.includes(normalizeArabic(p)));
    if (!matchedAr) continue;
    const cues = targetLanguage === 'bn' ? ng.bn : ng.en;
    const preserved = cues.some((c) => lowOut.includes(nfcLower(c)));
    if (!preserved) {
      warnings.push(`NEGATION_INVERSION_RISK (${ng.id})`);
    }
  }

  // 6. Identify Qur'an or Hadith quotation cues for the optional reference panel
  const containsQuranOrHadithCue =
    normAr.includes('قال الله') ||
    normAr.includes('قوله تعالي') ||
    normAr.includes('قال النبي') ||
    normAr.includes('قال رسول الله') ||
    normAr.includes('في الصحيحين') ||
    normAr.includes('رواه البخاري') ||
    normAr.includes('رواه مسلم');

  let status = 'PASS';
  let confidence = 0.95;
  if (criticalErrors.length > 0) {
    status = 'BLOCK_CRITICAL_ERROR';
    confidence = 0;
  } else if (warnings.length >= 2) {
    status = 'FLAG_UNCERTAIN';
    confidence = 0.48;
  } else if (warnings.length === 1) {
    status = 'FLAG_UNCERTAIN';
    confidence = 0.72;
  }

  const flags = [
    ...criticalErrors.map((detail) => ({ severity: 'critical', detail })),
    ...warnings.map((detail) => ({ severity: 'warning', detail })),
  ];

  const uncertaintyReason =
    criticalErrors.length > 0
      ? 'Held for review due to a critical terminology, script, or unspoken-citation check.'
      : warnings.length > 0
        ? 'Flagged for scholarly double-check (partial segment, omitted term, or negation cue).'
        : null;

  return {
    status,
    passed: criticalErrors.length === 0,
    action: criticalErrors.length > 0 ? 'hold_for_review' : warnings.length > 0 ? 'flag_reference' : 'pass',
    confidence,
    contentCategory: containsQuranOrHadithCue ? 'direct_quotation_cue' : 'translation',
    uncertaintyReason,
    educationalDisclaimer: 'AI-assisted educational translation; not guaranteed 100% accurate. Verify with primary texts and qualified scholars.',
    criticalCount: criticalErrors.length,
    criticalErrors,
    warnings,
    flags,
    protectedHits,
    containsQuranOrHadithCue,
  };
}
