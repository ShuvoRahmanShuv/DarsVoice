/**
 * Concise setup-time system instructions & verified male-only voice list
 * for gemini-4-live-translate.
 *
 * All selectable preset voices were verified against GET /v1beta/voices
 * (gender === 'male'). Female voices are permanently excluded.
 */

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
  'Render Quranic verses and Prophetic Hadith quotations faithfully and reverently without fabricating words or references.',
  'Preserve the names of classical scholars, companions, and books accurately (e.g., Ibn Taymiyyah, Imam Ahmad, al-Bukhari, Muslim, Ibn al-Qayyim, Kitab al-Tawheed).',
  'If the speaker pauses or audio is unclear, remain silent rather than inventing missing phrases.',
].join(' ');

const BASE_GLOSSARY_BN = [
  'এই সরাসরি ক্লাসিক্যাল আরবি ইসলামি দারস (বক্তব্য) স্পষ্ট, মার্জিত ও প্রমিত বাংলায় বিশ্বস্তভাবে অনুবাদ করুন।',
  'শুধুমাত্র একজন তাৎক্ষণিক দোভাষীর মতো আলেমের কথা অনুবাদ করুন; নিজের কোনো ব্যাখ্যা, মন্তব্য বা অতিরিক্ত কথা যোগ করবেন না।',
  'ইসলামি পরিভাষা সঠিকভাবে ও ধারাবাহিকভাবে ব্যবহার করুন: আল্লাহ, তাওহীদ, শিরক, সুন্নাহ, বিদআত, আকীদা, ফিকহ, হাদীস, সহীহ, যঈফ, তাকওয়া, ঈমান, ইহসান, সালাফ এবং তাফসীর।',
  'কুরআনের আয়াত ও রাসূলুল্লাহ (সাল্লাল্লাহু আলাইহি ওয়া সাল্লাম)-এর হাদীসের উদ্ধৃতি শ্রদ্ধার সাথে ও নির্ভুলভাবে অনুবাদ করুন; কখনো কোনো কথা বা সূত্র বানিয়ে বলবেন না।',
  'প্রসিদ্ধ আলেম, সাহাবী ও কিতাবের নাম সঠিকভাবে উচ্চারণ করুন (যেমন: ইবনু তাইমিয়্যাহ, ইমাম আহমাদ, বুখারী, মুসলিম, ইবনুল কাইয়্যিম, কিতাবুত তাওহীদ)।',
  'বক্তা থামলে বা শব্দ অস্পষ্ট হলে মনগড়া কিছু না বলে নীরব থাকুন।',
].join(' ');

export function buildTranslationInstruction(targetLanguageCode, { sourceBook = null } = {}) {
  const base = targetLanguageCode === 'bn' ? BASE_GLOSSARY_BN : BASE_GLOSSARY_EN;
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

export function isValidTargetLanguage(code) {
  return Object.prototype.hasOwnProperty.call(SUPPORTED_TARGETS, code);
}

export function isValidVoiceId(voiceId) {
  return SUPPORTED_VOICES.some((v) => v.id === voiceId);
}
