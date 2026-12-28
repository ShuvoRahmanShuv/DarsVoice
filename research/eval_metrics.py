"""
Deterministic evaluation metrics for DarsVoice Stage 3 benchmarks.
Never relies on another AI model as sole judge: computes exact WER/CER,
domain terminology hit rates, script-leak/hallucination checks, and live streaming viability.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from kb_retriever import normalize_arabic

ARABIC_SCRIPT_RE = re.compile(r"[\u0600-\u06FF]")
VERSE_NUM_RE = re.compile(r"\b\d{1,3}:\d{1,3}\b")


def levenshtein_distance(seq_a: list[str], seq_b: list[str]) -> int:
    n, m = len(seq_a), len(seq_b)
    if n == 0:
        return m
    if m == 0:
        return n
    prev = list(range(m + 1))
    curr = [0] * (m + 1)
    for i in range(1, n + 1):
        curr[0] = i
        a_i = seq_a[i - 1]
        for j in range(1, m + 1):
            cost = 0 if a_i == seq_b[j - 1] else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev, curr = curr, prev
    return prev[m]


def arabic_wer(reference: str, hypothesis: str, normalized: bool = True) -> float:
    ref_str = normalize_arabic(reference) if normalized else " ".join(reference.split())
    hyp_str = normalize_arabic(hypothesis) if normalized else " ".join(hypothesis.split())
    ref_words = ref_str.split()
    hyp_words = hyp_str.split()
    if not ref_words:
        return 0.0 if not hyp_words else 1.0
    return round(levenshtein_distance(ref_words, hyp_words) / len(ref_words), 4)


def arabic_cer(reference: str, hypothesis: str, normalized: bool = True) -> float:
    ref_str = normalize_arabic(reference) if normalized else " ".join(reference.split())
    hyp_str = normalize_arabic(hypothesis) if normalized else " ".join(hypothesis.split())
    ref_chars = list(ref_str.replace(" ", ""))
    hyp_chars = list(hyp_str.replace(" ", ""))
    if not ref_chars:
        return 0.0 if not hyp_chars else 1.0
    return round(levenshtein_distance(ref_chars, hyp_chars) / len(ref_chars), 4)


def terminology_recall(output_text: str, expected_groups: list[list[str]]) -> dict[str, Any]:
    """
    Checks whether each required Islamic terminology group appears in the translation.
    Each group is a list of acceptable equivalents (case-insensitive substring match).
    """
    if not expected_groups:
        return {"hits": 0, "total": 0, "recall": 1.0, "missed": []}
    lower = unicodedata.normalize("NFC", output_text or "").lower()
    hits = 0
    missed: list[list[str]] = []
    for group in expected_groups:
        if any(unicodedata.normalize("NFC", term).lower() in lower for term in group):
            hits += 1
        else:
            missed.append(group)
    return {
        "hits": hits,
        "total": len(expected_groups),
        "recall": round(hits / len(expected_groups), 4),
        "missed": missed,
    }


def detect_translation_anomalies(
    source_arabic: str, translation_text: str, target_lang: str
) -> list[str]:
    """Heuristic hallucination, omission, and script-leak detector."""
    flags: list[str] = []
    src_words = len(normalize_arabic(source_arabic).split())
    out_words = len((translation_text or "").split())

    if out_words == 0:
        flags.append("EMPTY_OUTPUT")
        return flags

    ratio = out_words / max(1, src_words)
    if ratio < 0.45:
        flags.append(f"POSSIBLE_OMISSION (out/src word ratio={ratio:.2f})")
    elif ratio > 2.8:
        flags.append(f"POSSIBLE_COMMENTARY_OR_HALLUCINATION (out/src word ratio={ratio:.2f})")

    if target_lang in ("en", "bn") and ARABIC_SCRIPT_RE.search(translation_text):
        flags.append("UNTRANSLATED_ARABIC_SCRIPT_LEAK")

    # Flag invented numeric Surah:Ayah citations not mentioned in Arabic source
    src_refs = set(VERSE_NUM_RE.findall(source_arabic))
    out_refs = set(VERSE_NUM_RE.findall(translation_text))
    invented_refs = out_refs - src_refs
    if invented_refs:
        flags.append(f"UNSPOKEN_CITATION_INSERTED ({sorted(invented_refs)})")

    # Detect repetitive loops (same 3-gram repeated >= 3 times)
    tokens = translation_text.lower().split()
    if len(tokens) >= 9:
        ngrams: dict[tuple[str, str, str], int] = {}
        for i in range(len(tokens) - 2):
            g = (tokens[i], tokens[i + 1], tokens[i + 2])
            ngrams[g] = ngrams.get(g, 0) + 1
            if ngrams[g] >= 3:
                flags.append(f"REPETITION_LOOP ({' '.join(g)})")
                break

    return flags


def classify_streaming_feasibility(
    rtf: float, ttfa_sec: float, chunk_sec: float = 5.0
) -> dict[str, Any]:
    """
    Strictly distinguishes offline throughput from real-time streaming viability.
    Processing a 30-min clip in 30 min (RTF=1.0) is NOT viable for live streaming
    because queuing, buffering, and burst variance cause unbounded lag.
    """
    offline_faster_than_realtime = rtf < 1.0
    streaming_viable = (rtf <= 0.70) and (ttfa_sec <= 4.0) and (chunk_sec <= 6.0)
    if streaming_viable:
        verdict = "LIVE_STREAMING_VIABLE"
    elif offline_faster_than_realtime:
        verdict = "OFFLINE_OR_DELAYED_ONLY"
    else:
        verdict = "TOO_SLOW_FOR_REALTIME"
    return {
        "rtf": round(rtf, 4),
        "ttfa_sec": round(ttfa_sec, 3),
        "chunk_sec": chunk_sec,
        "offline_faster_than_realtime": offline_faster_than_realtime,
        "live_streaming_viable": streaming_viable,
        "verdict": verdict,
    }
