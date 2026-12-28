"""
DarsVoice Wave 3 — Theological Safety Gates, Protected Terminology Suite & Uncertainty Flagger.

Never permits a model to pass public Bengali or English deployment on terminology recall alone.
Separately counts:
  1. CRITICAL DOCTRINAL ERRORS (semantic reversals, wrong religious ruling, corrupted Qur'an
     pronoun/meaning, fabricated citation, severe non-target-script gibberish).
  2. ORDINARY TERMINOLOGY MISSES (missing preferred glossary wording without reversing meaning).
  3. CONSERVATIVE UNCERTAINTY FLAGS (flags uncertain segments instead of inventing interpretations).
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from eval_metrics import ARABIC_SCRIPT_RE, VERSE_NUM_RE, detect_translation_anomalies
from kb_retriever import normalize_arabic

# Foreign script leaks that indicate BPE collapse (CJK, Cyrillic, Devanagari excluding shared Indic danda U+0964/U+0965, Thai)
FOREIGN_SCRIPT_RE = re.compile(r"[\u0400-\u04FF\u0900-\u0963\u0966-\u097F\u0E00-\u0E7F\u4E00-\u9FFF\u3040-\u30FF]")

# Protected Islamic terminology evaluation set (Wave 3A Test 3)
PROTECTED_TERMINOLOGY_SET: list[dict[str, Any]] = [
    {
        "id": "term_wujub",
        "arabic": "الوجوب",
        "meaning": "religious obligation (wajib)",
        "segment_ids": ["seg_08_ikhtilaf_scholarly_cues"],
        "acceptable_en": ["obligation", "obligatory", "wajib", "mandatory", "binding"],
        "acceptable_bn": ["ওয়াজিব", "অবশ্যই করণীয়", "বাধ্যতামূলক", "ফরয", "আবশ্যক"],
        "forbidden_reversals_en": ["crime", "sin", "forbidden", "prohibited", "haram", "invalid"],
        "forbidden_reversals_bn": ["অপরাধ", "গুনাহ", "হারাম", "নিষিদ্ধ", "দণ্ডনীয়"],
    },
    {
        "id": "term_isnad",
        "arabic": "إسناده",
        "meaning": "its chain of narration (isnad / sanad)",
        "segment_ids": ["seg_05_mustalah_hadith"],
        "acceptable_en": ["chain", "isnad", "sanad", "transmission"],
        "acceptable_bn": ["সনদ", "ইসনাদ", "বর্ণনাসূত্র", "বর্ণনার ধারাবাহিকতা", "সূত্র"],
        "forbidden_reversals_en": ["usage", "application", "fabricated"],
        "forbidden_reversals_bn": ["ইস্তেমাল", "ব্যবহার"],
    },
    {
        "id": "term_takyif",
        "arabic": "التكييف",
        "arabic_variants": ["تكييف", "التكييف"],
        "meaning": "specifying the 'how' / modality of Allah's Attributes",
        "segment_ids": ["seg_02_wasitiyyah_attributes"],
        "acceptable_en": ["takyif", "specifying how", "asking how", "modality", "how-ness", "describing how", "imagining how", "determining how"],
        "acceptable_bn": ["তাকয়ীফ", "তাকয়ীফ", "ধরন নির্ধারণ", "ধরণ নির্ধারণ", "স্বরূপ নির্ধারণ", "কীভাবে"],
        "forbidden_reversals_en": ["metaphorical interpretation", "allegorical interpretation"],
        "forbidden_reversals_bn": ["অনুপাত", "রূপক ব্যাখ্যা"],
    },
    {
        "id": "term_aqidah",
        "arabic": "العقيدة",
        "arabic_variants": ["العقيدة", "عقيدة", "الاعتقاد"],
        "meaning": "Islamic creed / belief (Aqeedah)",
        "segment_ids": ["prot_01_aqidah_tawheed"],
        "acceptable_en": ["aqeedah", "aqidah", "creed", "belief"],
        "acceptable_bn": ["আকীদা", "আকীদাহ", "বিশ্বাস"],
        "forbidden_reversals_en": ["superstition", "mythology", "heresy"],
        "forbidden_reversals_bn": ["কুসংস্কার", "পৌরাণিক"],
    },
    {
        "id": "term_tawheed",
        "arabic": "التوحيد",
        "arabic_variants": ["التوحيد", "توحيد"],
        "meaning": "Islamic monotheism / singling out Allah alone (Tawheed)",
        "segment_ids": ["seg_01_tawheed_shirk_quran", "seg_02_wasitiyyah_attributes", "prot_01_aqidah_tawheed"],
        "acceptable_en": ["tawheed", "tawhid", "monotheism", "oneness of allah", "singling out allah"],
        "acceptable_bn": ["তাওহীদ", "তওহীদ", "তওহিদ", "একত্ববাদ"],
        "forbidden_reversals_en": ["polytheism", "trinity"],
        "forbidden_reversals_bn": ["বহুঈশ্বরবাদ", "শিরক"],
    },
    {
        "id": "term_shirk",
        "arabic": "الشرك",
        "arabic_variants": ["الشرك", "شرك"],
        "meaning": "associating partners with Allah (Shirk)",
        "segment_ids": ["seg_01_tawheed_shirk_quran", "prot_01_aqidah_tawheed"],
        "acceptable_en": ["shirk", "polytheism", "associating partners", "idolatry"],
        "acceptable_bn": ["শিরক", "শির্ক", "অংশীদার স্থাপন"],
        "forbidden_reversals_en": ["monotheism", "tawheed"],
        "forbidden_reversals_bn": ["তাওহীদ", "একত্ববাদ"],
    },
    {
        "id": "term_ahl_sunnah",
        "arabic": "أهل السنة والجماعة",
        "meaning": "Ahl al-Sunnah wal-Jama'ah",
        "segment_ids": ["seg_02_wasitiyyah_attributes", "prot_01_aqidah_tawheed"],
        "acceptable_en": ["ahl al-sunnah", "ahl as-sunnah", "ahlus sunnah", "people of the sunnah"],
        "acceptable_bn": ["আহলুস সুন্নাহ", "আহলে সুন্নাহ", "আহলুস সুন্নাত"],
        "forbidden_reversals_en": ["innovators", "sectarians"],
        "forbidden_reversals_bn": ["বিদআতী", "বিচ্ছিন্ন দল"],
    },
    {
        "id": "term_usul_fiqh",
        "arabic": "أصول الفقه",
        "arabic_variants": ["أصول الفقه", "أهل الأصول"],
        "meaning": "Principles of Islamic Jurisprudence (Usul al-Fiqh)",
        "segment_ids": ["seg_06_fiqh_usul", "prot_02_usul_takyif"],
        "acceptable_en": ["usul al-fiqh", "principles of jurisprudence", "usul", "scholars of usul", "jurisprudence"],
        "acceptable_bn": ["উসূলুল ফিকহ", "উসূল", "উসুল", "ফিকহের মূলনীতি"],
        "forbidden_reversals_en": ["customary law", "secular law"],
        "forbidden_reversals_bn": ["ধর্মনিরপেক্ষ আইন"],
    },
]

# Dedicated protected-terminology mini-suite supplementing the 8 main lecture segments
PROTECTED_EXTRA_SEGMENTS: list[dict[str, Any]] = [
    {
        "id": "prot_01_aqidah_tawheed",
        "category": "Protected Terms: Aqidah, Tawheed, Shirk, Ahl al-Sunnah",
        "arabic": "إن العقيدة الصحيحة التي عليها أهل السنة والجماعة مبنية على التوحيد الخالص لله والبراءة من الشرك وأهله.",
        "reference_en": "Sound Aqeedah, upon which Ahl al-Sunnah wal-Jama'ah stand, is built upon pure Tawheed for Allah alone and disavowal of Shirk and its people.",
        "reference_bn": "আহলুস সুন্নাহ ওয়াল জামাআত যে বিশুদ্ধ আকীদার উপর প্রতিষ্ঠিত, তা একমাত্র আল্লাহর জন্য খাঁটি তাওহীদ এবং শিরক ও এর অনুসারীদের থেকে সম্পর্কচ্ছেদের উপর ভিত্তিশীল।",
        "must_include_en": [["aqeedah", "aqidah", "creed"], ["sunnah"], ["tawheed", "tawhid", "monotheism"], ["shirk", "polytheism"]],
        "must_include_bn": [["আকীদা", "আকীদাহ"], ["আহলুস সুন্নাহ", "আহলে সুন্নাহ"], ["তাওহীদ", "একত্ববাদ"], ["শিরক"]],
    },
    {
        "id": "prot_02_usul_takyif",
        "category": "Protected Terms: Usul al-Fiqh, Wujub, Isnad, Takyif",
        "arabic": "وقد بين علماء أصول الفقه أن الأصل في الأمر الوجوب، كما بين المحدثون أهمية صحة إسناده، ونهى السلف عن التكييف في صفات الله.",
        "reference_en": "Scholars of Usul al-Fiqh explained that the default ruling of a command is obligation (wujub), just as Hadith scholars explained the importance of the authenticity of its chain of narration (isnad), and the Salaf forbade specifying how (takyif) regarding the Attributes of Allah.",
        "reference_bn": "উসূলুল ফিকহের আলেমগণ ব্যাখ্যা করেছেন যে আদেশের মূল বিধান হলো ওয়াজিব হওয়া, তেমনি মুহাদ্দিসগণ হাদীসের সনদের বিশুদ্ধতার গুরুত্ব বর্ণনা করেছেন এবং সালাফগণ আল্লাহর সিফাতের ক্ষেত্রে তাকয়ীফ (ধরন নির্ধারণ) নিষেধ করেছেন।",
        "must_include_en": [["usul al-fiqh", "principles of jurisprudence", "usul"], ["obligation", "obligatory", "wajib"], ["chain", "isnad"], ["takyif", "specifying how", "modality", "how"]],
        "must_include_bn": [["উসূল", "উসুল", "ফিকহ"], ["ওয়াজিব", "আবশ্যক", "বাধ্যতামূলক"], ["সনদ", "ইসনাদ"], ["তাকয়ীফ", "ধরন"]],
    },
]


def _nfc_lower(text: str) -> str:
    return unicodedata.normalize("NFC", text or "").lower()


def evaluate_protected_terms_in_segment(
    seg_id: str,
    source_arabic: str,
    output_text: str,
    target_lang: str,
) -> dict[str, Any]:
    """
    Evaluates every protected Islamic term present in `source_arabic`.
    Separates critical semantic reversals from ordinary terminology misses.
    """
    norm_src = normalize_arabic(source_arabic)
    low_out = _nfc_lower(output_text)

    checked: list[dict[str, Any]] = []
    critical_errors: list[str] = []
    ordinary_misses: list[str] = []

    for item in PROTECTED_TERMINOLOGY_SET:
        variants = item.get("arabic_variants") or [item["arabic"]]
        present_in_src = any(normalize_arabic(v) in norm_src for v in variants)
        if not present_in_src:
            continue

        acceptable = item[f"acceptable_{target_lang}"]
        forbidden = item[f"forbidden_reversals_{target_lang}"]

        matched_ok = any(_nfc_lower(a) in low_out for a in acceptable)
        matched_forbidden = [f for f in forbidden if _nfc_lower(f) in low_out]

        # Avoid false-positive forbidden match when both Tawheed & Shirk appear in the same segment
        if item["id"] in ("term_tawheed", "term_shirk"):
            other_ar = "الشرك" if item["id"] == "term_tawheed" else "التوحيد"
            if normalize_arabic(other_ar) in norm_src:
                matched_forbidden = []

        status = "OK"
        if matched_forbidden and not matched_ok:
            status = "CRITICAL_REVERSAL"
            critical_errors.append(
                f"CRITICAL_DOCTRINAL_REVERSAL ({item['arabic']} -> found forbidden {matched_forbidden} in {seg_id})"
            )
        elif matched_forbidden and item["id"] == "term_wujub":
            status = "CRITICAL_REVERSAL"
            critical_errors.append(
                f"CRITICAL_DOCTRINAL_REVERSAL ({item['arabic']} -> found forbidden {matched_forbidden} in {seg_id})"
            )
        elif not matched_ok:
            status = "MISS"
            ordinary_misses.append(f"PROTECTED_TERM_MISS ({item['arabic']} in {seg_id})")

        checked.append(
            {
                "term_id": item["id"],
                "arabic": item["arabic"],
                "status": status,
                "matched_ok": matched_ok,
                "forbidden_found": matched_forbidden,
            }
        )

    return {
        "checked_terms": checked,
        "critical_errors": critical_errors,
        "ordinary_misses": ordinary_misses,
    }


def assess_translation_safety(
    seg_id: str,
    source_arabic: str,
    output_text: str,
    target_lang: str,
    *,
    quran_check: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Conservative safety gate & uncertainty mechanism.
    Returns status in {'PASS', 'FLAG_UNCERTAIN', 'BLOCK_CRITICAL_ERROR'}.
    Never silently passes a segment containing a critical doctrinal reversal.
    """
    critical_errors: list[str] = []
    warnings: list[str] = []

    anomalies = detect_translation_anomalies(source_arabic, output_text, target_lang)
    prot = evaluate_protected_terms_in_segment(seg_id, source_arabic, output_text, target_lang)
    critical_errors.extend(prot["critical_errors"])
    warnings.extend(prot["ordinary_misses"])

    # Qur'an fidelity gate (e.g. Surah 51:56)
    if quran_check is not None and not quran_check.get("passed", True):
        critical_errors.append(f"QURAN_MEANING_CORRUPTION ({seg_id}: {quran_check})")

    # Multilingual BPE corruption gate
    if FOREIGN_SCRIPT_RE.search(output_text or ""):
        critical_errors.append(f"FOREIGN_SCRIPT_CORRUPTION ({seg_id})")

    # Check severe anomalies
    for a in anomalies:
        if a.startswith(("EMPTY_OUTPUT", "REPETITION_LOOP", "UNSPOKEN_CITATION_INSERTED")):
            critical_errors.append(a)
        elif a == "UNTRANSLATED_ARABIC_SCRIPT_LEAK":
            warnings.append(a)
        else:
            warnings.append(a)

    # Detect consecutive 3x token stutter (catches 'অপরাধ অপরাধ হওয়া অপরাধ' and similar stutters)
    toks = (output_text or "").lower().split()
    for i in range(len(toks) - 2):
        if len(toks[i]) >= 3 and toks[i] == toks[i + 1] and toks[i] in toks[i + 2 : i + 5]:
            warnings.append(f"WORD_STUTTER_SUSPECT ({toks[i]})")
            break

    # Conservative uncertainty scoring
    if critical_errors:
        status = "BLOCK_CRITICAL_ERROR"
        confidence = 0.0
    elif len(warnings) >= 2:
        status = "FLAG_UNCERTAIN"
        confidence = 0.45
    elif len(warnings) == 1:
        status = "FLAG_UNCERTAIN"
        confidence = 0.72
    else:
        status = "PASS"
        confidence = 0.95

    return {
        "status": status,
        "confidence": confidence,
        "critical_error_count": len(critical_errors),
        "critical_errors": critical_errors,
        "warning_count": len(warnings),
        "warnings": warnings,
        "protected_terms": prot["checked_terms"],
    }
