"""
DarsVoice Wave 3C — Reusable Islamic Pronunciation Engine for English & Bengali TTS.

Purpose:
  Fixes TTS grapheme-to-phoneme (G2P) mispronunciations of Arabic/Islamic terms
  (e.g., Piper English pronouncing 'Sunnah' -> 'son of' and 'Allah's' -> 'Alice',
  or Bangla VITS/Piper mangling 'শিরক', 'সুন্নাহ', 'আকীদাহ', 'আল-বদর', 'ইসলাম')
  WITHOUT replacing any theological term with a misleading word.

Supported backends:
  - `kokoro_en`: Uses Kokoro/Misaki native inline IPA syntax `[Word](/ipa/)` —
    keeps exact display text while feeding exact authentic IPA phonemes!
  - `piper_en`: Uses Piper inline phoneme brackets `[[ ... ]]` (eSpeak IPA) or safe
    orthographic pronunciation guides when inline phoneme mode is unavailable.
  - `piper_bn`: Uses safe Bangladeshi Bengali phonetic normalization (preserving exact
    Arabic/Islamic terms while fixing eSpeak-NG's hyphen splitting, trailing 'হ' epenthesis,
    and consonant cluster drops like 'শিরক' -> 'শির্ক').
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

# Authentic IPA pronunciation dictionary for English Islamic terms (Misaki/Kokoro & eSpeak-compatible)
ENGLISH_ISLAMIC_LEXICON: list[dict[str, str]] = [
    # Longest phrases FIRST so multi-word phrases match before single tokens
    {
        "pattern": r"\bAhl al-Sunnah wal-Jama['’]?ah\b",
        "term": "Ahl al-Sunnah wal-Jama'ah",
        "kokoro_ipa": "[Ahl](/ˈɑːhl/) [al-Sunnah](/æl sˈʊnə/) [wal-Jama'ah](/wæl dʒæmˈɑːʔə/)",
        "piper_phonetic": "Ahl al-Soonnah wal-Jamaa-ah",
        "espeak_ipa": "ˈɑːhl æl sˈʊnə wæl dʒæmˈɑːə",
    },
    {
        "pattern": r"\bShaykh al-Islam\b",
        "term": "Shaykh al-Islam",
        "kokoro_ipa": "[Shaykh](/ʃˈeɪx/) [al-Islam](/æl ɪslˈɑːm/)",
        "piper_phonetic": "Shaykh al-Islaam",
        "espeak_ipa": "ʃˈeɪx æl ɪslˈɑːm",
    },
    {
        "pattern": r"\bKitab al-Tawheed\b",
        "term": "Kitab al-Tawheed",
        "kokoro_ipa": "[Kitab](/kɪtˈɑːb/) [al-Tawheed](/æl tɑʊhˈiːd/)",
        "piper_phonetic": "Kitaab al-Tawheed",
        "espeak_ipa": "kɪtˈɑːb æl taʊhˈiːd",
    },
    {
        "pattern": r"\bAbdul Razzaq al-Badr\b",
        "term": "Abdul Razzaq al-Badr",
        "kokoro_ipa": "[Abdul](/ˈɑːbdʊl/) [Razzaq](/ræzzˈɑːk/) [al-Badr](/æl bˈɑːdr/)",
        "piper_phonetic": "Ahbdool Rahzzaaq al-Bahdr",
        "espeak_ipa": "ˈɑːbdʊl ræzˈɑːq æl bˈædr",
    },
    {
        "pattern": r"\bAl-Badr\b|\bal-Badr\b",
        "term": "al-Badr",
        "kokoro_ipa": "[al-Badr](/æl bˈɑːdr/)",
        "piper_phonetic": "al-Bahdr",
        "espeak_ipa": "æl bˈædr",
    },
    {
        "pattern": r"\bIbn Taymiyyah\b",
        "term": "Ibn Taymiyyah",
        "kokoro_ipa": "[Ibn](/ˈɪbn/) [Taymiyyah](/taɪmˈiːjə/)",
        "piper_phonetic": "Ibn Tay-mee-yah",
        "espeak_ipa": "ˈɪbn taɪmˈiːjə",
    },
    {
        "pattern": r"\bIbn Hajar\b",
        "term": "Ibn Hajar",
        "kokoro_ipa": "[Ibn](/ˈɪbn/) [Hajar](/hˈædʒær/)",
        "piper_phonetic": "Ibn Hah-jar",
        "espeak_ipa": "ˈɪbn hˈædʒær",
    },
    {
        "pattern": r"\bAllah Almighty\b",
        "term": "Allah Almighty",
        "kokoro_ipa": "[Allah](/ɑːlˈlɑː/) Almighty",
        "piper_phonetic": "Ullah Almighty",
        "espeak_ipa": "ɑːlˈlɑː ɔːlmˈaɪti",
    },
    {
        "pattern": r"\bAllah['’]s\b",
        "term": "Allah's",
        "kokoro_ipa": "[Allah's](/ɑːlˈlɑːz/)",
        "piper_phonetic": "Ullahz",
        "espeak_ipa": "ɑːlˈlɑːz",
    },
    {
        "pattern": r"\bAllah\b",
        "term": "Allah",
        "kokoro_ipa": "[Allah](/ɑːlˈlɑː/)",
        "piper_phonetic": "Ullah",
        "espeak_ipa": "ɑːlˈlɑː",
    },
    {
        "pattern": r"\bSunnah\b",
        "term": "Sunnah",
        "kokoro_ipa": "[Sunnah](/sˈʊnə/)",
        "piper_phonetic": "Soonnah",
        "espeak_ipa": "sˈʊnə",
    },
    {
        "pattern": r"\bTawheed\b|\bTawhid\b",
        "term": "Tawheed",
        "kokoro_ipa": "[Tawheed](/taʊhˈiːd/)",
        "piper_phonetic": "Tow-heed",
        "espeak_ipa": "taʊhˈiːd",
    },
    {
        "pattern": r"\bShirk\b",
        "term": "Shirk",
        "kokoro_ipa": "[Shirk](/ʃˈɪrk/)",
        "piper_phonetic": "Sheerk",
        "espeak_ipa": "ʃˈɪrk",
    },
    {
        "pattern": r"\bAqeedah\b|\bAqidah\b",
        "term": "Aqidah",
        "kokoro_ipa": "[Aqidah](/ɑːkˈiːdə/)",
        "piper_phonetic": "Ah-kee-dah",
        "espeak_ipa": "ɑːkˈiːdə",
    },
    {
        "pattern": r"\bSalaf\b",
        "term": "Salaf",
        "kokoro_ipa": "[Salaf](/sˈæləf/)",
        "piper_phonetic": "Sah-lahf",
        "espeak_ipa": "sˈæləf",
    },
    {
        "pattern": r"\bHadith\b",
        "term": "Hadith",
        "kokoro_ipa": "[Hadith](/hædˈiːθ/)",
        "piper_phonetic": "Hah-deeth",
        "espeak_ipa": "hædˈiːθ",
    },
    {
        "pattern": r"\bTafsir\b",
        "term": "Tafsir",
        "kokoro_ipa": "[Tafsir](/tæfsˈiːr/)",
        "piper_phonetic": "Tahf-seer",
        "espeak_ipa": "tæfsˈiːr",
    },
    {
        "pattern": r"\bShaykh\b",
        "term": "Shaykh",
        "kokoro_ipa": "[Shaykh](/ʃˈeɪx/)",
        "piper_phonetic": "Shaykh",
        "espeak_ipa": "ʃˈeɪx",
    },
]

# Safe Bangladeshi Bengali TTS phonetic normalizer
# Fixes exact Wave 2 auditory bugs without changing any theological term's meaning:
#   - 'আল-বদর' -> 'আল বদর' (stops hyphen vowel-insertion 'Alo Bodor')
#   - 'শিরক' -> 'শির্ক' (restores crisp 'rk' cluster so Piper/VITS stops saying 'shiro')
#   - 'সুন্নাহ' -> 'সুন্নাহ্' / 'সুন্না' (eliminates 'shunno'/'shunnonaho')
#   - 'আকীদাহ' -> 'আকীদা' (standard Bangla phonetic form; eliminates trailing '-ho')
#   - 'তাফসীর' -> 'তাফসির' (crisp Bangladeshi vowel length)
#   - 'ইবনু তাইমিয়্যাহ' -> 'ইবনে তাইমিয়া' (eliminates 'Ibonu Taimiyyaho')
#   - 'রাহিমাহুমুল্লাহ' -> 'রাহিমাহুমুল্লাহ্' (prevents trailing '-ho')
#   - 'সহীহ' -> 'সহীহ্' (prevents 'shohio')
BENGALI_TTS_RULES: list[tuple[str, str, str]] = [
    # (source_pattern, normalized_for_tts, reason)
    ("আবদুর রাযযাক আল-বদর", "আবদুর রাজ্জাক আল বদর", "Remove hyphen pause-split and normalize double-z for Bangla G2P"),
    ("আব্দুর রাজ্জাক আল-বদর", "আব্দুর রাজ্জাক আল বদর", "Remove hyphen pause-split in Al-Badr"),
    ("আল-বদর", "আল বদর", "Remove hyphen in Al-Badr"),
    ("আহলুস সুন্নাহ ওয়াল জামাআতের", "আহলুস সুন্না ওয়াল জামাআতের", "Remove trailing 'হ' epenthesis before inflection"),
    ("আহলুস সুন্নাহ ওয়াল জামাআত", "আহলুস সুন্না ওয়াল জামাআত", "Remove trailing 'হ' epenthesis in Ahl al-Sunnah"),
    ("আহলুস সুন্নাহর", "আহলুস সুন্নার", "Preserve possessive suffix without epenthetic '-ho-'"),
    ("আহলুস সুন্নাহ", "আহলুস সুন্না", "Remove trailing 'হ' epenthesis in Sunnah"),
    ("সুন্নাহর", "সুন্নার", "Preserve possessive suffix on Sunnah without '-ho-'"),
    ("সুন্নাহকে", "সুন্নাকে", "Preserve object suffix on Sunnah"),
    ("সুন্নাহতে", "সুন্নাতে", "Preserve locative suffix on Sunnah"),
    ("সুন্নাহ", "সুন্না", "Fix eSpeak/VITS misreading 'সুন্নাহ' as 'shunno'/'shunnonaho'"),
    ("আকীদাহর", "আকীদার", "Preserve possessive suffix on Aqidah without '-ho-'"),
    ("আকিদাহর", "আকীদার", "Preserve possessive suffix on Aqidah without '-ho-'"),
    ("আকীদাহকে", "আকীদাকে", "Preserve object suffix on Aqidah"),
    ("আকিদাহকে", "আকীদাকে", "Preserve object suffix on Aqidah"),
    ("আকীদাহ", "আকীদা", "Prevent trailing '-ho' on 'আকীদাহ'"),
    ("আকিদাহ", "আকীদা", "Prevent trailing '-ho' on 'আকিদাহ'"),
    ("শিরক", "শির্ক", "Use explicit ref conjunct so Bangla TTS pronounces final 'k' instead of 'shiro'"),
    # Longest-first inflected forms: explicit vowel letter 'আ' stops Piper/eSpeak 'তাইমির' clipping
    ("ইবনু তাইমিয়্যাহর", "ইবনে তাইমিআর", "Verified via Piper WAV: prevents 'তাইমির' clipping & '-হো-' epenthesis"),
    ("ইবনে তাইমিয়্যাহর", "ইবনে তাইমিআর", "Verified via Piper WAV: prevents 'তাইমির' clipping & '-হো-' epenthesis"),
    ("ইবনু তাইমিয়্যাহকে", "ইবনে তাইমিআকে", "Preserve object suffix without clipping to 'তাইমিকে'"),
    ("ইবনে তাইমিয়্যাহকে", "ইবনে তাইমিআকে", "Preserve object suffix without clipping to 'তাইমিকে'"),
    ("ইবনু তাইমিয়্যাহ", "ইবনে তাইমিআ", "Prevent 'Ibonu Taimiyyaho' epenthetic vowels"),
    ("ইবনে তাইমিয়্যাহ", "ইবনে তাইমিআ", "Prevent trailing '-ho' on Taymiyyah"),
    ("রাহিমাহুমুল্লাহ", "রাহিমাহুমুল্লাহ্", "Add hasanta to silence trailing schwa on final হ"),
    ("রাহিমাহুল্লাহ", "রাহিমাহুল্লাহ্", "Add hasanta to silence trailing schwa on final হ"),
    ("সহীহ", "সহীহ্", "Add hasanta to prevent 'shohio' pronunciation"),
    ("সহিহ", "সহীহ্", "Normalize Sahih with final hasanta"),
    ("সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের", "সাল্লাল্লাহু আলাইহি ওয়া সাল্লামের", "Add subtle breath boundary before wa-sallam"),
    ("সাল্লাল্লাহু আলাইহি ওয়াসাল্লাম", "সাল্লাল্লাহু আলাইহি ওয়া সাল্লাম", "Add subtle breath boundary before wa-sallam"),
    ("কিতাবুত তাওহীদ", "কিতাবুত তাওহীদ", "Verified crisp pronunciation in Wave 2"),
    ("তাওহীদ", "তাওহীদ", "Verified crisp pronunciation in Wave 2"),
    ("মানহাজ", "মানহাজ", "Verified crisp pronunciation in Wave 2"),
    ("বুখারী", "বুখারী", "Verified crisp pronunciation in Wave 2"),
    ("তাফসীর", "তাফসীর", "Verified crisp pronunciation in Wave 2"),
]


def normalize_for_tts(text: str, lang: str, engine: str = "piper") -> dict[str, Any]:
    """
    Normalizes clean display text into engine-appropriate TTS input text.
    Never modifies the visual transcript shown to the user; returns both
    `original_text`, `tts_text`, and `applied_rules`.
    """
    src = unicodedata.normalize("NFC", text or "").strip()
    applied: list[str] = []

    if lang == "en":
        # Single-pass regex substitution (longest phrases first) prevents nested double-wrapping
        # such as `[Allah's](/.../)` being re-matched by `\bAllah\b`.
        group_map: dict[str, dict[str, str]] = {}
        pattern_parts: list[str] = []
        for idx, item in enumerate(ENGLISH_ISLAMIC_LEXICON):
            gname = f"G{idx}"
            group_map[gname] = item
            pattern_parts.append(f"(?P<{gname}>{item['pattern']})")
        combined_re = re.compile("|".join(pattern_parts), flags=re.IGNORECASE)

        def _repl(match: re.Match[str]) -> str:
            gname = match.lastgroup
            assert gname is not None
            item = group_map[gname]
            if engine == "kokoro":
                repl = item["kokoro_ipa"]
            elif engine == "piper_ipa":
                repl = f"[[ {item['espeak_ipa']} ]]"
            else:
                repl = item["piper_phonetic"]
            applied.append(f"{item['term']} -> {repl}")
            return repl

        out = combined_re.sub(_repl, src)
        return {"original_text": src, "tts_text": out, "lang": lang, "engine": engine, "applied_rules": applied}

    if lang == "bn":
        out = src
        # Clean zero-width artifacts and normalize punctuation spacing
        out = out.replace("\u200c", "").replace("\u200d", "")
        for pat_str, repl_str, reason in BENGALI_TTS_RULES:
            if pat_str in out and pat_str != repl_str:
                out = out.replace(pat_str, repl_str)
                applied.append(f"{pat_str} -> {repl_str} ({reason})")
        # Remove remaining hyphens between Bangla words so TTS doesn't insert 'alo'/'o'
        out = re.sub(r"([\u0980-\u09FF])-([\u0980-\u09FF])", r"\1 \2", out)
        return {"original_text": src, "tts_text": out, "lang": lang, "engine": engine, "applied_rules": applied}

    return {"original_text": src, "tts_text": src, "lang": lang, "engine": engine, "applied_rules": []}


# Dedicated Wave 3C Pronunciation Evaluation Sentences covering EVERY requested word
WAVE3_PRONUNCIATION_SUITE: dict[str, list[dict[str, Any]]] = {
    "en": [
        {
            "id": "w3_en_01_core_terms",
            "text": "Allah Almighty commanded Tawheed and forbade Shirk. The Sunnah and Aqidah of the Salaf are clear.",
            "target_terms": ["Allah", "Allah Almighty", "Tawheed", "Shirk", "Sunnah", "Aqidah", "Salaf"],
        },
        {
            "id": "w3_en_02_scholars",
            "text": "Shaykh Abdul Razzaq al-Badr teaches Kitab al-Tawheed, citing Ibn Taymiyyah and Ahl al-Sunnah wal-Jama'ah, may Allah's peace and blessings be upon the Prophet.",
            "target_terms": ["Al-Badr", "Ibn Taymiyyah", "Allah's", "Ahl al-Sunnah wal-Jama'ah"],
        },
    ],
    "bn": [
        {
            "id": "w3_bn_01_core_terms",
            "text": "তাওহীদ, শিরক, আকীদাহ এবং সুন্নাহ সম্পর্কে সালাফে সালিহীনের মানহাজ অত্যন্ত স্পষ্ট।",
            "target_terms": ["তাওহীদ", "শিরক", "আকীদাহ", "সুন্নাহ", "মানহাজ"],
        },
        {
            "id": "w3_bn_02_scholars",
            "text": "শাইখ আব্দুর রাজ্জাক আল-বদর ইমাম বুখারী ও তাফসীর থেকে ইবনু তাইমিয়্যাহ রাহিমাহুমুল্লাহর সহীহ বক্তব্য ব্যাখ্যা করেছেন।",
            "target_terms": ["আব্দুর রাজ্জাক আল-বদর", "বুখারী", "তাফসীর", "ইবনু তাইমিয়্যাহ", "সহীহ"],
        },
    ],
}
