/**
 * Concise setup-time system instructions & verified male-only voice list
 * for gemini-4-live-translate and Mode B contextual translation.
 *
 * Translation-quality grounding (v2.2):
 *   - Mona Baker (In Other Words, 2018): word/above-word technical term equivalence,
 *     cross-chunk cohesion, and Gulf/spoken discourse filler pragmatics.
 *   - Nida & Taber (The Theory and Practice of Translation, 1969): dynamic syntactic
 *     restructuring (Classical Arabic VSO/nominal chains -> natural dignified Bengali SOV)
 *     while keeping strict formal fidelity on Qur'an, Hadith, legal rulings, and negations.
 *
 * All selectable preset voices were verified against GET /v1beta/voices
 * (gender === 'male'). Female voices are permanently excluded.
 */

export const SUPPORTED_SOURCES = Object.freeze({
  ar: { code: 'ar', label: 'Arabic (Classical Duroos)', nativeLabel: 'العربية' },
  bn: { code: 'bn', label: 'Bangla (বাংলা)', nativeLabel: 'বাংলা' },
  en: { code: 'en', label: 'English', nativeLabel: 'English' },
  auto: { code: 'auto', label: 'Auto-Detect (AR / BN / EN)', nativeLabel: 'Auto' },
});

export const SUPPORTED_TARGETS = Object.freeze({
  en: {
    code: 'en',
    label: 'English',
    nativeLabel: 'English',
  },
  bn: {
    code: 'bn',
    label: 'Bengali',
    nativeLabel: 'বাংলা',
  },
});

export const SUPPORTED_VOICES = Object.freeze([
  { id: 'auto', label: 'Match Lecturer Voice (Male Scholar Default)', gender: 'male' },
  { id: 'Charon', label: 'Charon — Calm, Deep Male', gender: 'male' },
  { id: 'Orus', label: 'Orus — Firm, Authoritative Male', gender: 'male' },
  { id: 'Alnilam', label: 'Alnilam — Steady, Measured Male', gender: 'male' },
  { id: 'Algieba', label: 'Algieba — Smooth, Warm Male', gender: 'male' },
  { id: 'Fenrir', label: 'Fenrir — Clear, Resonant Male', gender: 'male' },
  { id: 'Iapetus', label: 'Iapetus — Crisp Male', gender: 'male' },
  { id: 'Puck', label: 'Puck — Clear Neutral Male', gender: 'male' },
]);

const BASE_GLOSSARY_EN = [
  'Translate this live classical Arabic Islamic lecture (dars) faithfully into clear, dignified, formal English.',
  'Act strictly as a simultaneous interpreter: translate only what the scholar says, without adding personal commentary, summaries, or extra explanations.',
  'Use accurate Islamic terminology consistently: Allah (never "God" when preserving direct liturgical phrases), Tawheed (Islamic monotheism), Shirk (associating partners with Allah), Sunnah, Bid\'ah (religious innovation), Aqidah (creed), Fiqh (jurisprudence), Hadith, Sahih (authentic), Da\'if (weak), Taqwa (God-consciousness/piety), Iman (faith), Ihsan, Salaf (righteous predecessors), and Tafsir (exegesis).',
  'Render Quranic verses and Prophetic Hadith quotations faithfully and reverently without fabricating words, verse numbers, or Hadith authenticity grades (never add "sahih", "authentic", "hasan", or "weak" unless the speaker actually says it).',
  'Preserve all spoken numbers, dates, Hijri years, chapter/section numbers, scholar names, companions, and book titles exactly (e.g., Ibn Taymiyyah, Imam Ahmad, al-Bukhari, Muslim, Ibn al-Qayyim, Kitab al-Tawheed).',
  'Smooth out spoken Gulf/lecture fillers and hesitations (such as يعني, طيب, هذي, وش, نشوف) into natural dignified English transitions without dropping rhetorical emphasis or meaning.',
  'If the speaker pauses or audio is unclear, remain silent rather than inventing missing phrases.',
].join(' ');

const BASE_GLOSSARY_BN = [
  'এই সরাসরি ক্লাসিক্যাল আরবি ইসলামি দারস (বক্তব্য) স্পষ্ট, মার্জিত ও প্রমিত বাংলাদেশি বাংলায় (স্বাভাবিক কর্তা-কর্ম-ক্রিয়া বা SOV বাক্যগঠনে) বিশ্বস্তভাবে অনুবাদ করুন।',
  'শুধুমাত্র একজন তাৎক্ষণিক দোভাষীর মতো আলেমের কথা অনুবাদ করুন; নিজের কোনো ব্যাখ্যা, মন্তব্য বা অতিরিক্ত কথা যোগ করবেন না।',
  'ইসলামি পরিভাষা সঠিকভাবে ও ধারাবাহিকভাবে ব্যবহার করুন: আল্লাহ, তাওহীদ, শিরক, সুন্নাহ, বিদআত, আকীদা, ফিকহ, হাদীস, সহীহ, হাসান, যঈফ, তাকওয়া, ঈমান, ইহসান, সালাফ এবং তাফসীর; ইবাদতের অর্থে কখনো "পূজা" বা ওয়াজিবের অর্থে কখনো "অপরাধ" ব্যবহার করবেন না।',
  'কুরআনের আয়াত ও রাসূলুল্লাহ (সাল্লাল্লাহু আলাইহি ওয়া সাল্লাম)-এর হাদীসের উদ্ধৃতি শ্রদ্ধার সাথে ও নির্ভুলভাবে অনুবাদ করুন; বক্তা না বললে কোনো সূরা-আয়াত নম্বর বা হাদীসের মান (সহীহ/হাসান/যঈফ) নিজে থেকে বানিয়ে বলবেন না।',
  'বক্তার বলা সকল সংখ্যা, সন, হিজরী তারিখ, অধ্যায়/পরিচ্ছেদ নম্বর এবং প্রসিদ্ধ আলেম, সাহাবী ও কিতাবের নাম হুবহু সংরক্ষণ করুন (যেমন: ইবনু তাইমিয়্যাহ, ইমাম আহমাদ, বুখারী, মুসলিম, ইবনুল কাইয়্যিম, কিতাবুত তাওহীদ)।',
  'কথ্য ও খালিজি লেকচারের বিরতিসূচক শব্দ (যেমন يعني, طيب, هذي, وش, نشوف) হুবহু আক্ষরিক না করে স্বাভাবিক ও মর্যাদাপূর্ণ বাংলা সংযোগশব্দে রূপান্তর করুন, তবে কোনো অর্থ বা গুরুত্ব বাদ দেবেন না।',
  'বক্তা থামলে বা শব্দ অস্পষ্ট হলে মনগড়া কিছু না বলে নীরব থাকুন।',
].join(' ');

export function buildTranslationInstruction(targetLanguageCode, { sourceLanguage = 'ar', sourceBook = null } = {}) {
  const src = isValidSourceLanguage(sourceLanguage) ? sourceLanguage : 'ar';
  let base;
  if (src === 'bn' && targetLanguageCode === 'en') {
    base = [
      'Translate this live Bangla (Bangladeshi Bengali) speech faithfully into clear, natural, native-sounding English.',
      'Handle Bangla-English code-switching naturally while preserving English technical terms (e.g., API latency, caching, WebSocket), proper nouns (Dhaka, scholars, books), numbers, dates, and percentages accurately.',
      'Smooth spoken fillers (মানে, আসলে, দেখুন) naturally without dropping core meaning or adding personal commentary.',
      'Use standard Islamic terminology accurately when religious topics occur: Allah, Tawheed, Shirk, Sunnah, Aqidah, Fiqh, Hadith, Sahih, Da\'if, Wajib, Ibn Taymiyyah, Kitab al-Tawheed.',
      'If the speaker pauses or audio is unclear, remain silent rather than inventing phrases.',
    ].join(' ');
  } else if (src === 'en' && targetLanguageCode === 'bn') {
    base = [
      'Translate this live English speech faithfully into clear, natural, dignified Bangladeshi Bengali (বাংলা, natural SOV word order).',
      'Keep standard technical acronyms intelligible (API, WebSocket, JSON, kHz) and preserve all spoken numbers, dates, percentages, and proper nouns accurately.',
      'Smooth spoken conversational fillers naturally without adding commentary or dropping meaning.',
      'Use accurate Islamic terminology when religious topics occur: আল্লাহ, তাওহীদ, শিরক, সুন্নাহ, আকীদা, ফিকহ, হাদীস, সনদ, ওয়াজিব, ইবাদত (never use "পূজা" for worship or "অপরাধ" for obligation).',
      'If the speaker pauses or audio is unclear, remain silent rather than inventing phrases.',
    ].join(' ');
  } else if (src === 'auto') {
    base = targetLanguageCode === 'bn'
      ? `Detect whether the speaker uses Arabic, English, or mixed speech and translate faithfully into natural, dignified Bangladeshi Bengali (বাংলা). ${BASE_GLOSSARY_BN}`
      : `Detect whether the speaker uses Arabic, Bangla, or mixed speech and translate faithfully into clear, natural, dignified English. ${BASE_GLOSSARY_EN}`;
  } else {
    base = targetLanguageCode === 'bn' ? BASE_GLOSSARY_BN : BASE_GLOSSARY_EN;
  }
  if (!sourceBook) return base;
  const bookTitle =
    targetLanguageCode === 'bn'
      ? `${sourceBook.bengali_title || sourceBook.english_title} (${sourceBook.arabic_title})`
      : `${sourceBook.english_title} (${sourceBook.arabic_title})`;
  const authorName = sourceBook.author_arabic || '';
  const suffix =
    targetLanguageCode === 'bn'
      ? ` এই দারসের মূল উৎস গ্রন্থ হলো: ${bookTitle}${authorName ? ` — লেখক: ${authorName}` : ''}। এই গ্রন্থের পরিভাষা ও উদ্ধৃতি অগ্রাধিকার দিন।`
      : ` Primary source book for this lecture: ${bookTitle}${authorName ? ` by ${authorName}` : ''}. Prioritize this book's terminology and scholarly context.`;
  return `${base}${suffix}`;
}

export function buildModularTranslationRules(targetLanguageCode, { sourceLanguage = 'ar' } = {}) {
  const isBn = targetLanguageCode === 'bn';
  const src = isValidSourceLanguage(sourceLanguage) ? sourceLanguage : 'ar';
  if (src === 'bn' && !isBn) {
    return [
      '- Translate ONLY what the speaker actually said in Bangla (or mixed Bangla-English). Do not add commentary or invented facts.',
      '- Convert natural Bangla SOV phrasing into fluent, natural, native-sounding spoken English with proper punctuation.',
      '- Preserve Bangla-English code-switched technical terms (e.g., API latency, caching, WebSocket), proper nouns (e.g., Dhaka, Ibn Taymiyyah, Kitab al-Tawheed), dates, numbers, and percentages exactly.',
      '- Smooth conversational fillers (মানে, আসলে, দেখুন) naturally without losing nuance or emphasis.',
      '- Maintain consistent Islamic terms: Allah, Tawheed, Shirk, Sunnah, Aqidah, worship (Ibadah), obligatory (Wajib), chain of narration (isnad).',
      '- Never fabricate verse citations or Hadith grades unless explicitly spoken.',
    ];
  }
  if (src === 'en' && isBn) {
    return [
      '- শুধুমাত্র বক্তা ইংরেজিতে যা বলেছেন তাই অনুবাদ করুন। কোনো ব্যক্তিগত ব্যাখ্যা বা বানানো তথ্য যোগ করবেন না।',
      '- ইংরেজি বাক্যগঠন আক্ষরিক নকল না করে স্বাভাবিক, প্রাঞ্জল ও মর্যাদাপূর্ণ বাংলাদেশি বাংলা বাক্যগঠনে (SOV) রূপান্তর করুন।',
      '- সকল সংখ্যা, তারিখ, শতকরা হার (%), একক (যেমন 16 kHz = ১৬ কিলোহার্টজ) এবং স্থান/ব্যক্তি/গ্রন্থের নাম (যেমন ঢাকা, শাইখ আব্দুর রাজ্জাক আল-বদর, ইবনু তাইমিয়্যাহ) নির্ভুলভাবে রক্ষা করুন।',
      '- প্রয়োজনীয় প্রযুক্তিগত শব্দ (যেমন WebSocket, API) স্পষ্টভাবে রাখুন বা স্বাভাবিক বাংলায় লিখুন।',
      '- ইসলামি পরিভাষা ধারাবাহিকভাবে রক্ষা করুন: তাওহীদ, শিরক, আকীদা, সুন্নাহ, ইবাদত (কখনো "পূজা" নয়), ওয়াজিব/আবশ্যক (কখনো "অপরাধ" নয়), সনদ (কখনো "ইস্তেমাল" নয়)।',
      '- বক্তা না বললে আয়াত নম্বর বা হাদীসের মান (সহীহ/হাসান/যঈফ) যুক্ত করবেন না।',
    ];
  }
  return isBn
    ? [
        '- শুধুমাত্র বক্তা যা বলেছেন তাই অনুবাদ করুন। কোনো ব্যক্তিগত ব্যাখ্যা, মন্তব্য বা উদ্ভাবিত সূত্র যোগ করবেন না।',
        '- আরবি বাক্যগঠন (VSO/নামবাচক শৃঙ্খলা) আক্ষরিক নকল না করে প্রাকৃতিক, মর্যাদাপূর্ণ বাংলাদেশি বাংলা বাক্যগঠনে (SOV) রূপান্তর করুন, যাতে শুনে বুঝতে সহজ হয়।',
        '- কথ্য ও খালিজি সংযোগশব্দ (যেমন يعني, طيب, هذي, وش, نشوف) স্বাভাবিক বাংলা রূপে মসৃণ করুন, কিন্তু কোনো মূল বক্তব্য বা গুরুত্ব বাদ দেবেন না।',
        '- কুরআনের আয়াত ও হাদীসের উদ্ধৃতিতে বক্তা না বললে কোনো সূরা/আয়াত নম্বর বা হাদীসের মান (সহীহ/হাসান/যঈফ) নিজে থেকে যুক্ত করবেন না।',
        '- সকল সংখ্যা, তারিখ, হিজরী সন, অধ্যায় ও পরিচ্ছেদ নম্বর এবং আলেম ও কিতাবের নাম নির্ভুলভাবে রক্ষা করুন।',
        '- না-বোধক বাক্য অক্ষুণ্ণ রাখুন (যেমন: لا شريك له = তাঁর কোনো শরীক নেই, من غير تحريف ولا تعطيل = কোনো বিকৃতি বা অস্বীকার ছাড়া)।',
        '- যাচাইকৃত ইসলামি পরিভাষা ধারাবাহিকভাবে বজায় রাখুন (الوجوب = ওয়াজিব/আবশ্যক, إسناده = সনদ/ইসনাদ, العبادة = ইবাদত, التكييف = তাকয়ীফ/ধরন নির্ধারণ)।',
      ]
    : [
        '- Translate ONLY what the speaker actually said. Never add commentary, extra explanations, or invented references.',
        '- Restructure classical Arabic VSO/nominal chains into clear, natural, dignified English prose suitable for spoken audio.',
        '- Smooth out spoken Gulf/lecture fillers (e.g., يعني, طيب, هذي, وش, نشوف) into natural transitions without dropping meaning or rhetorical emphasis.',
        '- Never fabricate verse numbers, surah names, or Hadith grades (sahih/authentic/hasan/da\'if/weak/fabricated) unless explicitly spoken by the lecturer.',
        '- Preserve all spoken numbers, dates, Hijri years, chapter numbers, scholar names, and classical book titles accurately.',
        '- Preserve negation structures faithfully (e.g., لا شريك له = no partner, من غير تحريف ولا تعطيل = without distortion or negation, وما خلقت إلا = I did not create except).',
        '- Respect verified Islamic terminology consistently (e.g., الوجوب = obligation/wajib, إسناده = its chain of narration, العبادة = worship, التكييف = specifying how).',
      ];
}

export function isValidSourceLanguage(code) {
  return Object.prototype.hasOwnProperty.call(SUPPORTED_SOURCES, code);
}

export function isValidTargetLanguage(code) {
  return Object.prototype.hasOwnProperty.call(SUPPORTED_TARGETS, code);
}

export function isValidVoiceId(voiceId) {
  return SUPPORTED_VOICES.some((v) => v.id === voiceId);
}
