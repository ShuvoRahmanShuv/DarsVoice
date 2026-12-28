"""
DarsVoice Wave 3D — Experimental Open-Weight Modular Pipeline (Isolated Branch).

IMPORTANT:
  This experimental pipeline runs completely independently of Stage 1 (`server/index.mjs`
  and `gemini-4-live-translate`). Do NOT replace Stage 1 until Bengali semantic quality
  and real-time latency pass all safety gates.

Architecture:
  Audio Source (16 kHz mono WAV / live PCM stream)
    -> Silero VAD (MIT, CPU, pause-aligned 5-9s live or 20-28s recorded)
    -> Whisper Large V3 Turbo (MIT, FP16 GPU)
    -> Stage 2 Selective Islamic KB Retriever (CPU, <1 ms, top_k=10)
    -> Local llama.cpp Server (Qwen3-8B GGUF Q4_K_M/Q5_K_M, Apache-2.0)
    -> Theological Safety Gate & Uncertainty Flagger (blocks critical reversals)
    -> Islamic Pronunciation Engine (EN IPA/phonetic & BN safe normalization)
    -> Piper CPU TTS (en_US-joe CC0 / bn_BD-google CC BY-SA 4.0)
    -> Scheduled Gapless Audio Playback Queue (WAV export or stream output)
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parents[2]
RESEARCH_DIR = ROOT_DIR / "research"
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from kb_retriever import IslamicKBRetriever
from pronunciation_engine import normalize_for_tts
from safety_gates import assess_translation_safety
from vad_asr_pipeline import build_vad_chunks, strip_known_silence_hallucinations


@dataclass
class ScheduledAudioSegment:
    index: int
    source_start_sec: float
    source_end_sec: float
    arabic_text: str
    translated_text: str
    tts_input_text: str
    safety_status: str
    safety_confidence: float
    safety_warnings: list[str]
    wav_path: str | None
    audio_duration_sec: float
    scheduled_play_start_sec: float
    scheduled_play_end_sec: float


class GaplessPlaybackScheduler:
    """
    Deterministic playback queue scheduler ensuring zero overlapping voice playback,
    explicit gap tracking, and clean flagging of blocked/uncertain segments.
    """

    def __init__(self, inter_utterance_breath_sec: float = 0.15):
        self.cursor_sec: float = 0.0
        self.inter_utterance_breath_sec = inter_utterance_breath_sec
        self.total_gap_sec: float = 0.0
        self.gap_count: int = 0
        self.schedule: list[ScheduledAudioSegment] = []

    def enqueue(
        self,
        *,
        index: int,
        source_start_sec: float,
        source_end_sec: float,
        ready_at_sec: float,
        arabic_text: str,
        translated_text: str,
        tts_input_text: str,
        safety_report: dict[str, Any],
        wav_path: str | None,
        audio_duration_sec: float,
    ) -> ScheduledAudioSegment:
        if self.cursor_sec == 0.0:
            play_start = ready_at_sec
        elif ready_at_sec > self.cursor_sec:
            self.total_gap_sec += ready_at_sec - self.cursor_sec
            self.gap_count += 1
            play_start = ready_at_sec
        else:
            play_start = self.cursor_sec

        play_end = play_start + audio_duration_sec
        self.cursor_sec = play_end + self.inter_utterance_breath_sec

        item = ScheduledAudioSegment(
            index=index,
            source_start_sec=source_start_sec,
            source_end_sec=source_end_sec,
            arabic_text=arabic_text,
            translated_text=translated_text,
            tts_input_text=tts_input_text,
            safety_status=safety_report["status"],
            safety_confidence=safety_report["confidence"],
            safety_warnings=list(safety_report["critical_errors"]) + list(safety_report["warnings"]),
            wav_path=wav_path,
            audio_duration_sec=round(audio_duration_sec, 3),
            scheduled_play_start_sec=round(play_start, 3),
            scheduled_play_end_sec=round(play_end, 3),
        )
        self.schedule.append(item)
        return item

    def summary(self) -> dict[str, Any]:
        return {
            "total_scheduled_segments": len(self.schedule),
            "first_audio_sec": self.schedule[0].scheduled_play_start_sec if self.schedule else None,
            "total_gap_events": self.gap_count,
            "total_gap_sec": round(self.total_gap_sec, 3),
            "blocked_critical_count": sum(1 for x in self.schedule if x.safety_status == "BLOCK_CRITICAL_ERROR"),
            "flagged_uncertain_count": sum(1 for x in self.schedule if x.safety_status == "FLAG_UNCERTAIN"),
        }


def dry_run_pipeline_logic(sample_arabic: str, target_lang: str, sample_translation: str) -> dict[str, Any]:
    """
    Zero-GPU isolated verification of the modular pipeline stages (KB retrieval ->
    Safety Gate -> Pronunciation Engine -> Gapless Playback Scheduler).
    """
    retriever = IslamicKBRetriever(ROOT_DIR / "knowledge-base")
    cleaned_ar, stripped = strip_known_silence_hallucinations(sample_arabic)
    kb_ctx = retriever.format_compact_context(cleaned_ar, target_lang=target_lang, top_k=10)
    safety = assess_translation_safety("dry_run_01", cleaned_ar, sample_translation, target_lang)

    # Never silently pass a blocked critical doctrinal error to spoken output!
    if safety["status"] == "BLOCK_CRITICAL_ERROR":
        spoken_text = (
            "[Uncertain segment flagged — review required]"
            if target_lang == "en"
            else "[অনিশ্চিত অংশ চিহ্নিত — যাচাই প্রয়োজন]"
        )
    else:
        spoken_text = sample_translation

    pron = normalize_for_tts(spoken_text, lang=target_lang, engine="piper")
    sched = GaplessPlaybackScheduler()
    seg = sched.enqueue(
        index=0,
        source_start_sec=0.0,
        source_end_sec=6.5,
        ready_at_sec=9.2,
        arabic_text=cleaned_ar,
        translated_text=sample_translation,
        tts_input_text=pron["tts_text"],
        safety_report=safety,
        wav_path=None,
        audio_duration_sec=5.4,
    )
    return {
        "cleaned_arabic": cleaned_ar,
        "hallucinations_stripped": stripped,
        "kb_context_chars": len(kb_ctx),
        "safety_gate": safety,
        "pronunciation_normalized": pron,
        "scheduled_segment": seg.__dict__,
        "scheduler_summary": sched.summary(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="DarsVoice Wave 3D Experimental Modular Pipeline")
    parser.add_argument("--dry-run", action="store_true", help="Run zero-GPU logic self-check")
    parser.add_argument("--lang", choices=["en", "bn"], default="bn")
    args = parser.parse_args()

    if args.dry_run:
        sample_ar = "فإن أعظم ما أمر الله به هو التوحيد والشرك ترجمة نانسي قنقر"
        sample_tr = (
            "Indeed, the greatest command Allah Almighty gave is Tawheed and forbidding Shirk in the Sunnah."
            if args.lang == "en"
            else "তাওহীদ, শিরক এবং সুন্নাহ সম্পর্কে শাইখ আব্দুর রাজ্জাক আল-বদর আলোচনা করেছেন।"
        )
        print(json.dumps(dry_run_pipeline_logic(sample_ar, args.lang, sample_tr), indent=2, ensure_ascii=False))
        return

    print("Use research/DarsVoice_Wave3_GPU_Benchmark.ipynb (Colab T4) or connect a local llama-server on 127.0.0.1:8081.")


if __name__ == "__main__":
    main()
