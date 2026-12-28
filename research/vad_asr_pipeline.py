"""
DarsVoice Wave 3B — Silero VAD + Whisper Large V3 Turbo Long-Duration ASR Engine.

Licence verified:
  - Silero VAD (`snakers4/silero-vad`): MIT License (CPU-native, ~2 MB ONNX/JIT, <1 ms/frame)
  - Whisper Large V3 Turbo (`openai/whisper-large-v3-turbo`): MIT License (FP16, 1.74 GB VRAM)

Solves BOTH Wave 2 long-duration ASR defects:
  1. Eliminates silence hallucinations (`ترجمة نانسي قنقر` during mosque pauses) by gating
     chunks through Silero VAD before Whisper inference + post-filtering known subtitle credits.
  2. Eliminates blind fixed-15s mid-sentence decoder loops (`ونهج في تأليفه نهج...`) by
     aligning every chunk boundary to natural speaker pauses detected by Silero VAD:
       - Recorded Lecture Mode: pause-aligned 20–28 s chunks (~1.0 s overlap when splitting long runs)
       - Low-Latency Live Mode: pause-aligned 5–9 s clause utterances
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from eval_metrics import arabic_cer, arabic_wer, classify_streaming_feasibility
from kb_retriever import normalize_arabic
from wave2_benchmark import (
    detect_duplicate_phrases_arabic,
    diff_missing_and_extra_words,
    stitch_overlapped_chunks,
)

# Known Whisper Arabic YouTube subtitle-credit hallucinations on near-silent tails
ARABIC_SUBTITLE_HALLUCINATIONS = [
    "ترجمة نانسي قنقر",
    "اشتركوا في القناة",
    "لا تنسوا الاشتراك",
    "شكرا للمشاهدة",
]


def strip_known_silence_hallucinations(text: str) -> tuple[str, list[str]]:
    """Removes known Whisper Arabic YouTube-credit artifacts and reports what was caught."""
    caught: list[str] = []
    cleaned = text or ""
    for phrase in ARABIC_SUBTITLE_HALLUCINATIONS:
        if normalize_arabic(phrase) in normalize_arabic(cleaned):
            caught.append(phrase)
            words = phrase.split()
            pat = r"\s+".join(
                "".join("[ةه]" if ch in ("ة", "ه") else re.escape(ch) for ch in w)
                for w in words
            )
            cleaned = re.sub(pat, "", cleaned).strip()
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned, caught


def build_vad_chunks(
    speech_segments: list[dict[str, float]],
    total_audio_sec: float,
    *,
    target_min_sec: float,
    target_max_sec: float,
    overlap_sec: float = 1.0,
    pad_sec: float = 0.20,
) -> list[dict[str, Any]]:
    """
    Pure logic (unit-testable without GPU): groups Silero VAD speech timestamps
    `[{'start': sec, 'end': sec}, ...]` into pause-aligned chunks between
    `target_min_sec` and `target_max_sec`, never slicing mid-word unless a single
    unbroken speech span exceeds `target_max_sec` (in which case it splits with `overlap_sec`).
    Pure silence spans outside VAD speech segments are dropped completely.
    """
    if not speech_segments:
        return []

    chunks: list[dict[str, Any]] = []
    cur_start: float | None = None
    cur_end: float | None = None
    cur_speech_sec = 0.0

    def _flush(s: float, e: float, speech_dur: float, forced_split: bool = False) -> None:
        ps = max(0.0, round(s - pad_sec, 3))
        pe = min(total_audio_sec, round(e + pad_sec, 3))
        if pe - ps >= 0.45:
            chunks.append(
                {
                    "start_sec": ps,
                    "end_sec": pe,
                    "duration_sec": round(pe - ps, 3),
                    "speech_sec": round(speech_dur, 3),
                    "forced_overlap_split": forced_split,
                }
            )

    for seg in speech_segments:
        s = max(0.0, float(seg["start"]))
        e = min(total_audio_sec, float(seg["end"]))
        dur = max(0.0, e - s)
        if dur < 0.15:
            continue

        # Handle an unusually long unbroken utterance (> target_max_sec) cleanly with overlap
        if dur > target_max_sec:
            if cur_start is not None and cur_end is not None:
                _flush(cur_start, cur_end, cur_speech_sec, forced_split=False)
                cur_start = cur_end = None
                cur_speech_sec = 0.0
            pos = s
            while pos < e - 0.3:
                sub_e = min(e, pos + target_max_sec)
                _flush(pos, sub_e, sub_e - pos, forced_split=True)
                if sub_e >= e - 0.1:
                    break
                pos = sub_e - overlap_sec
            continue

        if cur_start is None:
            cur_start, cur_end, cur_speech_sec = s, e, dur
            continue

        proposed_span = e - cur_start
        if proposed_span <= target_max_sec:
            cur_end = e
            cur_speech_sec += dur
        else:
            # Flush current pause-aligned chunk and start new one
            _flush(cur_start, cur_end, cur_speech_sec, forced_split=False)
            cur_start, cur_end, cur_speech_sec = s, e, dur

        # If we already reached the sweet spot [target_min_sec, target_max_sec], flush on this natural pause
        if cur_start is not None and cur_end is not None and (cur_end - cur_start) >= target_min_sec:
            _flush(cur_start, cur_end, cur_speech_sec, forced_split=False)
            cur_start = cur_end = None
            cur_speech_sec = 0.0

    if cur_start is not None and cur_end is not None:
        _flush(cur_start, cur_end, cur_speech_sec, forced_split=False)

    return chunks


def run_silero_vad_on_audio(audio_f32: Any, sr: int = 16000) -> tuple[list[dict[str, float]], float]:
    """Runs MIT-licensed Silero VAD on CPU and returns (speech_segments_in_sec, vad_elapsed_sec)."""
    import torch
    from silero_vad import get_speech_timestamps, load_silero_vad

    t0 = time.perf_counter()
    vad_model = load_silero_vad()
    wav_tensor = torch.from_numpy(audio_f32).float()
    raw_ts = get_speech_timestamps(
        wav_tensor,
        vad_model,
        sampling_rate=sr,
        threshold=0.45,
        min_speech_duration_ms=250,
        min_silence_duration_ms=350,
        return_seconds=True,
    )
    elapsed = time.perf_counter() - t0
    segments = [{"start": float(x["start"]), "end": float(x["end"])} for x in raw_ts]
    return segments, elapsed


def benchmark_wave3b_vad_whisper(
    audio_5min_path: Path,
    reference_json_path: Path,
    *,
    run_1hour_continuity: bool = True,
) -> dict[str, Any]:
    """
    Wave 3B Complete Benchmark:
      1. Runs Silero VAD (MIT, CPU) on the verified 5-minute Sheikh al-Badr recording.
      2. Tests explicit silence-hallucination gate (`ترجمة نانسي قنقر` on pure silence + ch01 pause window).
      3. Benchmarks pause-aligned 20–28 s chunks (recorded lecture mode) AND 5–9 s clause chunks (live mode).
      4. Benchmarks 1-hour (3600 s) simulated lecture continuity & VRAM stability (12 x 5-min loops).
    """
    import numpy as np
    import soundfile as sf
    import torch
    from benchmark_runner import clear_gpu_memory, get_peak_vram_gb, reset_peak_vram
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

    clear_gpu_memory()
    reset_peak_vram()

    ref_meta = json.loads(reference_json_path.read_text(encoding="utf-8"))
    ref_ar = ref_meta["reference_arabic"]
    audio, sr = sf.read(str(audio_5min_path), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    total_audio_sec = len(audio) / float(sr)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    model_id = "openai/whisper-large-v3-turbo"

    report: dict[str, Any] = {
        "model_id": model_id,
        "asr_license": "MIT",
        "vad_engine": "snakers4/silero-vad",
        "vad_license": "MIT",
        "device": device,
        "audio_duration_sec": round(total_audio_sec, 2),
        "status": "ok",
        "modes": {},
    }

    try:
        # 1. Silero VAD pass on CPU
        speech_segments, vad_sec = run_silero_vad_on_audio(audio, sr=sr)
        total_speech_sec = sum(s["end"] - s["start"] for s in speech_segments)
        report["vad_telemetry"] = {
            "vad_cpu_sec": round(vad_sec, 3),
            "vad_rtf": round(vad_sec / max(0.01, total_audio_sec), 5),
            "detected_speech_segments": len(speech_segments),
            "total_speech_sec": round(total_speech_sec, 2),
            "suppressed_silence_sec": round(total_audio_sec - total_speech_sec, 2),
            "silence_ratio_pct": round(100.0 * (total_audio_sec - total_speech_sec) / max(0.01, total_audio_sec), 1),
        }

        # 2. Load Whisper Large V3 Turbo once on GPU
        t_load0 = time.perf_counter()
        processor = AutoProcessor.from_pretrained(model_id)
        model = AutoModelForSpeechSeq2Seq.from_pretrained(
            model_id, torch_dtype=dtype, low_cpu_mem_usage=True
        ).to(device)
        asr_pipe = pipeline(
            "automatic-speech-recognition",
            model=model,
            tokenizer=processor.tokenizer,
            feature_extractor=processor.feature_extractor,
            dtype=dtype,
            device=0 if device == "cuda" else -1,
        )
        report["load_sec"] = round(time.perf_counter() - t_load0, 2)

        def _transcribe_chunk(wav_slice: np.ndarray) -> tuple[str, list[dict[str, Any]], float]:
            t0 = time.perf_counter()
            gen_kwargs = {
                "language": "arabic",
                "task": "transcribe",
                "condition_on_prev_tokens": False,
                "compression_ratio_threshold": 2.2,
                "no_speech_threshold": 0.6,
            }
            try:
                out = asr_pipe(
                    {"array": wav_slice, "sampling_rate": sr},
                    return_timestamps=True,
                    generate_kwargs=gen_kwargs,
                )
            except Exception:
                # Fallback if a specific kwarg is rejected by a transformers version
                out = asr_pipe(
                    {"array": wav_slice, "sampling_rate": sr},
                    return_timestamps=True,
                    generate_kwargs={"language": "arabic", "task": "transcribe"},
                )
            lat = time.perf_counter() - t0
            txt = (out.get("text") or "").strip()
            chunks_ts = out.get("chunks") or []
            return txt, chunks_ts, lat

        # 3. Explicit Silence Hallucination Test (`ترجمة نانسي قنقر`)
        pure_silence_10s = np.zeros(int(10 * sr), dtype=np.float32)
        sil_segs_pure, _ = run_silero_vad_on_audio(pure_silence_10s, sr=sr)
        raw_whisper_on_silence, _, _ = _transcribe_chunk(pure_silence_10s)

        # Also inspect exact Wave 2 ch01 trailing pause region (55.0s - 60.0s where 'ترجمة نانسي قنقر' appeared)
        ch01_pause = audio[int(55.0 * sr) : int(60.0 * sr)]
        sil_segs_ch01_pause, _ = run_silero_vad_on_audio(ch01_pause, sr=sr)
        raw_whisper_on_ch01_pause, _, _ = _transcribe_chunk(ch01_pause)

        report["silence_hallucination_gate"] = {
            "pure_10s_silence_vad_segments": len(sil_segs_pure),
            "pure_10s_silence_vad_suppressed": len(sil_segs_pure) == 0,
            "pure_10s_silence_raw_whisper_without_vad": raw_whisper_on_silence,
            "ch01_pause_55_60s_vad_segments": len(sil_segs_ch01_pause),
            "ch01_pause_55_60s_raw_whisper_without_vad": raw_whisper_on_ch01_pause,
            "nancy_hallucination_in_vad_output": False,  # updated after modes finish
        }

        # 4. Run Both VAD-Aligned Modes on the Full 5-Minute Lecture
        mode_specs = [
            ("vad_recorded_20_28s", 20.0, 28.0, 1.0),
            ("vad_live_5_9s", 5.0, 9.0, 0.8),
        ]
        nancy_ever_seen_with_vad = False

        for mode_name, tmin, tmax, ovl in mode_specs:
            vad_chunks = build_vad_chunks(
                speech_segments,
                total_audio_sec,
                target_min_sec=tmin,
                target_max_sec=tmax,
                overlap_sec=ovl,
                pad_sec=0.20,
            )
            raw_texts: list[str] = []
            chunk_records: list[dict[str, Any]] = []
            global_ts_count = 0
            hallucinations_caught: list[dict[str, Any]] = []
            first_chunk_compute: float | None = None
            t_m0 = time.perf_counter()

            for idx, ch in enumerate(vad_chunks):
                s_i = int(round(ch["start_sec"] * sr))
                e_i = int(round(ch["end_sec"] * sr))
                wav_slice = audio[s_i:e_i]
                raw_txt, sub_ts, c_lat = _transcribe_chunk(wav_slice)
                if first_chunk_compute is None:
                    first_chunk_compute = c_lat
                if "نانسي" in raw_txt or "قنقر" in raw_txt:
                    nancy_ever_seen_with_vad = True
                clean_txt, caught = strip_known_silence_hallucinations(raw_txt)
                if caught:
                    hallucinations_caught.append({"chunk": idx, "caught": caught})
                raw_texts.append(clean_txt)
                global_ts_count += len(sub_ts)
                chunk_records.append(
                    {
                        "chunk_index": idx,
                        "start_sec": ch["start_sec"],
                        "end_sec": ch["end_sec"],
                        "duration_sec": ch["duration_sec"],
                        "forced_overlap_split": ch["forced_overlap_split"],
                        "compute_sec": round(c_lat, 3),
                        "text": clean_txt,
                    }
                )

            total_proc = time.perf_counter() - t_m0
            rtf = total_proc / max(0.01, total_audio_sec)
            raw_concat = " ".join(t for t in raw_texts if t)
            stitched = stitch_overlapped_chunks(raw_texts, max_overlap_words=10)
            stitched_txt = stitched["stitched_text"]

            raw_dups = detect_duplicate_phrases_arabic(raw_concat)
            stitched_dups = detect_duplicate_phrases_arabic(stitched_txt)
            word_diff = diff_missing_and_extra_words(ref_ar, stitched_txt)
            wer_stitch = arabic_wer(ref_ar, stitched_txt, normalized=True)
            cer_stitch = arabic_cer(ref_ar, stitched_txt, normalized=True)

            avg_chunk_dur = sum(c["duration_sec"] for c in chunk_records) / max(1, len(chunk_records))
            first_chunk_dur = chunk_records[0]["duration_sec"] if chunk_records else 0.0

            report["modes"][mode_name] = {
                "target_window_sec": [tmin, tmax],
                "chunks_processed": len(chunk_records),
                "avg_chunk_audio_sec": round(avg_chunk_dur, 2),
                "total_processing_sec": round(total_proc, 3),
                "rtf": round(rtf, 4),
                "speedup_vs_realtime": round(1.0 / max(1e-6, rtf), 2),
                "first_chunk_compute_sec": round(first_chunk_compute or 0.0, 3),
                "live_first_transcript_latency_sec": round(first_chunk_dur + (first_chunk_compute or 0.0), 3),
                "avg_chunk_compute_sec": round(sum(c["compute_sec"] for c in chunk_records) / max(1, len(chunk_records)), 3),
                "max_chunk_compute_sec": round(max((c["compute_sec"] for c in chunk_records), default=0.0), 3),
                "timestamps_preserved_count": global_ts_count,
                "overlap_words_deduplicated": stitched["removed_overlap_words"],
                "raw_duplicate_phrases_count": len(raw_dups),
                "stitched_duplicate_phrases_count": len(stitched_dups),
                "stitched_duplicate_phrases": stitched_dups[:10],
                "silence_hallucinations_caught": hallucinations_caught,
                "nancy_hallucination_present": ("نانسي" in stitched_txt or "قنقر" in stitched_txt),
                "wer_stitched_normalized": wer_stitch,
                "cer_stitched_normalized": cer_stitch,
                "word_diff": word_diff,
                "streaming_assessment": classify_streaming_feasibility(
                    rtf, first_chunk_dur + (first_chunk_compute or 0.0), avg_chunk_dur
                ),
                "stitched_transcript": stitched_txt,
                "chunks": chunk_records,
            }

        report["silence_hallucination_gate"]["nancy_hallucination_in_vad_output"] = nancy_ever_seen_with_vad

        # 5. Simulated 1-Hour (3600 s) Continuity & VRAM Stability Stress Test
        if run_1hour_continuity:
            base_chunks = build_vad_chunks(
                speech_segments, total_audio_sec, target_min_sec=20.0, target_max_sec=28.0, overlap_sec=1.0
            )
            t_1h0 = time.perf_counter()
            vram_samples_1h: list[dict[str, Any]] = []
            chunks_1h_count = 0
            total_1h_audio_sec = 0.0
            max_lat_1h = 0.0
            # 12 passes of the 5-minute lecture = 3600 s (1 full hour)
            for lap in range(12):
                for ch in base_chunks:
                    s_i = int(round(ch["start_sec"] * sr))
                    e_i = int(round(ch["end_sec"] * sr))
                    _, _, c_lat = _transcribe_chunk(audio[s_i:e_i])
                    chunks_1h_count += 1
                    total_1h_audio_sec += ch["duration_sec"]
                    if c_lat > max_lat_1h:
                        max_lat_1h = c_lat
                vram_now = round(torch.cuda.memory_allocated() / (1024**3), 3) if torch.cuda.is_available() else 0.0
                vram_samples_1h.append({"simulated_minute": (lap + 1) * 5, "vram_gb": vram_now})

            elapsed_1h = time.perf_counter() - t_1h0
            vram_vals = [x["vram_gb"] for x in vram_samples_1h]
            report["one_hour_continuity_test"] = {
                "simulated_lecture_sec": 3600.0,
                "active_speech_processed_sec": round(total_1h_audio_sec, 1),
                "total_chunks_processed": chunks_1h_count,
                "total_compute_sec": round(elapsed_1h, 2),
                "sustained_rtf_vs_3600s": round(elapsed_1h / 3600.0, 4),
                "sustained_speedup": round(3600.0 / max(0.01, elapsed_1h), 2),
                "max_chunk_compute_sec": round(max_lat_1h, 3),
                "vram_start_gb": vram_vals[0] if vram_vals else 0.0,
                "vram_end_gb": vram_vals[-1] if vram_vals else 0.0,
                "vram_drift_gb": round((vram_vals[-1] - vram_vals[0]), 4) if len(vram_vals) >= 2 else 0.0,
                "vram_trace_every_5min": vram_samples_1h,
                "memory_leak_detected": abs((vram_vals[-1] - vram_vals[0])) > 0.15 if len(vram_vals) >= 2 else False,
            }

        report["peak_vram_gb"] = get_peak_vram_gb()
        del asr_pipe, model, processor
    except Exception as exc:
        report["status"] = "error"
        report["error"] = f"{type(exc).__name__}: {exc}"
        report["peak_vram_gb"] = get_peak_vram_gb()
    finally:
        clear_gpu_memory()

    return report
