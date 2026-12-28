"""
Lightweight selective Islamic Knowledge Base retriever for DarsVoice (Stage 2 + Stage 3).

Design goals:
- Zero GPU requirement, zero external dependencies, <2 ms lookup on CPU (i5-8265U).
- Proper Arabic normalization (strips tashkeel/harakat, tatweel, normalizes alef/ya/ta-marbuta).
- Retrieves ONLY the top-K relevant glossary, scholar, and book entries for the active
  spoken Arabic segment (~150-350 prompt tokens max) instead of dumping whole books into prompts.
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

ARABIC_DIACRITICS_RE = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
NON_WORD_RE = re.compile(r"[^\u0621-\u064A0-9A-Za-z\s]+")


def normalize_arabic(text: str) -> str:
    """Normalize Arabic text for robust matching across diacritized and ASR transcripts."""
    if not text:
        return ""
    s = ARABIC_DIACRITICS_RE.sub("", text)
    s = (
        s.replace("\u0622", "\u0627")  # آ -> ا
        .replace("\u0623", "\u0627")   # أ -> ا
        .replace("\u0625", "\u0627")   # إ -> ا
        .replace("\u0671", "\u0627")   # ٱ -> ا
        .replace("\u0649", "\u064A")   # ى -> ي
        .replace("\u0629", "\u0647")   # ة -> ه
        .replace("\u0624", "\u0648")   # ؤ -> و
        .replace("\u0626", "\u064A")   # ئ -> ي
    )
    s = NON_WORD_RE.sub(" ", s)
    return " ".join(s.split()).lower()


def strip_arabic_prefixes(token: str) -> str:
    """Light stemmer for matching Arabic proclitics (و، ف، ب، ك، ل، ال)."""
    t = token
    for pref in ("وال", "فال", "بال", "كال", "لل", "ال"):
        if t.startswith(pref) and len(t) > len(pref) + 2:
            return t[len(pref):]
    if len(t) > 4 and t[0] in ("و", "ف", "ب", "ل", "ك"):
        return t[1:]
    return t


def tokenize_arabic(text: str) -> list[str]:
    norm = normalize_arabic(text)
    if not norm:
        return []
    raw_tokens = norm.split()
    expanded: list[str] = []
    for tok in raw_tokens:
        expanded.append(tok)
        stemmed = strip_arabic_prefixes(tok)
        if stemmed != tok:
            expanded.append(stemmed)
    return expanded


class IslamicKBRetriever:
    def __init__(self, kb_dir: str | Path) -> None:
        self.kb_dir = Path(kb_dir)
        self.glossary = json.loads((self.kb_dir / "glossary.json").read_text(encoding="utf-8"))["entries"]
        self.scholars = json.loads((self.kb_dir / "scholars.json").read_text(encoding="utf-8"))["scholars"]
        self.books = json.loads((self.kb_dir / "books.json").read_text(encoding="utf-8"))["books"]
        self.rules = json.loads((self.kb_dir / "quran-hadith-rules.json").read_text(encoding="utf-8"))["rules"]

        self.documents: list[dict[str, Any]] = []
        self._build_index()

    def _build_index(self) -> None:
        for entry in self.glossary:
            phrases = [normalize_arabic(entry["arabic"])]
            tokens = set(tokenize_arabic(entry["arabic"]))
            self.documents.append(
                {
                    "kind": "term",
                    "id": entry["id"],
                    "phrases": [p for p in phrases if p],
                    "tokens": tokens,
                    "payload": entry,
                }
            )

        for scholar in self.scholars:
            phrases = [normalize_arabic(n) for n in scholar["arabic_names"]]
            tokens: set[str] = set()
            for n in scholar["arabic_names"]:
                tokens.update(tokenize_arabic(n))
            self.documents.append(
                {
                    "kind": "scholar",
                    "id": scholar["id"],
                    "phrases": [p for p in phrases if p],
                    "tokens": tokens,
                    "payload": scholar,
                }
            )

        for book in self.books:
            phrases = [normalize_arabic(book["arabic_title"])]
            tokens = set(tokenize_arabic(book["arabic_title"]))
            self.documents.append(
                {
                    "kind": "book",
                    "id": book["id"],
                    "phrases": [p for p in phrases if p],
                    "tokens": tokens,
                    "payload": book,
                }
            )

        # Compute IDF weights across all KB entries
        doc_count = max(1, len(self.documents))
        df: dict[str, int] = {}
        for doc in self.documents:
            for tok in doc["tokens"]:
                df[tok] = df.get(tok, 0) + 1
        self.idf = {tok: math.log((doc_count + 1) / (freq + 1)) + 1.0 for tok, freq in df.items()}

    def retrieve(self, arabic_segment: str, top_k: int = 6) -> list[dict[str, Any]]:
        """
        Retrieve only the top-K matching Islamic terms, scholars, and books for a spoken segment.
        Exact/normalized phrase hits score highest, followed by IDF-weighted token overlap.
        """
        norm_query = normalize_arabic(arabic_segment)
        if not norm_query:
            return []
        query_tokens = set(tokenize_arabic(arabic_segment))
        if not query_tokens:
            return []

        scored: list[tuple[float, dict[str, Any]]] = []
        for doc in self.documents:
            score = 0.0
            exact_hit = False
            for phrase in doc["phrases"]:
                if len(phrase) >= 3 and f" {phrase} " in f" {norm_query} ":
                    score += 10.0 + 0.4 * len(phrase.split())
                    exact_hit = True
                    break

            overlap = query_tokens.intersection(doc["tokens"])
            if overlap:
                idf_sum = sum(self.idf.get(t, 1.0) for t in overlap)
                coverage = len(overlap) / max(1, len(doc["tokens"]))
                # Require either exact phrase hit or strong token overlap to prevent false positives
                if exact_hit or len(overlap) >= 2 or (len(doc["tokens"]) <= 2 and coverage >= 0.5 and idf_sum >= 2.2):
                    score += idf_sum * (0.6 + coverage)

            if score > 0:
                scored.append((score, doc))

        scored.sort(key=lambda item: item[0], reverse=True)
        return [
            {"score": round(score, 3), "kind": doc["kind"], "id": doc["id"], "entry": doc["payload"]}
            for score, doc in scored[:top_k]
        ]

    def format_compact_context(
        self, arabic_segment: str, target_lang: str = "en", top_k: int = 6
    ) -> str:
        """Render a compact, token-efficient glossary hint block for LLM translation prompts."""
        hits = self.retrieve(arabic_segment, top_k=top_k)
        if not hits:
            return ""

        lines = ["Verified Islamic terminology hints for this segment:"]
        for h in hits:
            e = h["entry"]
            if h["kind"] == "term":
                target_val = e["bengali"] if target_lang == "bn" else e["english"]
                lines.append(f"- {e['arabic']} => {target_val}")
            elif h["kind"] == "scholar":
                target_val = e["bengali"] if target_lang == "bn" else e["english"]
                lines.append(f"- {e['arabic_names'][0]} => {target_val}")
            elif h["kind"] == "book":
                target_val = e["bengali_title"] if target_lang == "bn" else e["english_title"]
                lines.append(f"- {e['arabic_title']} => {target_val}")
        return "\n".join(lines)

    def export_custom_vocabulary(self, max_terms: int = 100) -> list[str]:
        """Export prioritized Arabic terms/scholars/books for ASR custom_vocabulary biasing (e.g. <=100)."""
        vocab: list[str] = []
        seen: set[str] = set()
        for item in self.scholars:
            for name in item["arabic_names"][:1]:
                if name not in seen:
                    vocab.append(name)
                    seen.add(name)
        for item in self.books:
            title = item["arabic_title"].split("(")[0].strip()
            if title not in seen:
                vocab.append(title)
                seen.add(title)
        for item in self.glossary:
            term = item["arabic"]
            if term not in seen:
                vocab.append(term)
                seen.add(term)
        return vocab[:max_terms]
