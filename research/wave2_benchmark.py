"""
DarsVoice Wave 2 Benchmark Module:
  1. Experiment 1 (`mt_qwen3_8b_4bit_wave2`):
     Qwen/Qwen3-8B NF4 4-bit (FP16 compute, batch size 1, enable_thinking=False)
     with Stage 2 Islamic KB grounding (`top_k=10`), comparing two sensible decoding
     configurations across all 8 verified classical Arabic lecture segments (EN & BN),
     measuring TTFT (first-token latency), tok/s, peak VRAM, terminology recall,
     scholar-name accuracy, Qur'anic quotation fidelity, repetition loops, and hallucinations.
  2. Experiment 2 (`tts_wave2_eval`):
     Open-weight English & Bangladeshi Bengali TTS evaluation with individual voice
     license verification:
       - Piper `bn_BD-google-medium` (CC BY-SA 4.0 + CMU Permissive; 16 speakers audited)
       - Piper `en_US-ryan-medium` (CC BY-NC-SA 4.0 dataset — NC restriction flagged)
       - Piper `en_US-joe-medium` (CC0 public domain — license-clean English control)
       - `EMTIAZZ/bangladeshi-bangla-tts-vits` (Apache 2.0, single female Bangladeshi speaker)
     Generates actual playable WAV files and records CPU inference time, RTF, and audio stats.
  3. Experiment 3 (`asr_whisper_turbo_5min`):
     `openai/whisper-large-v3-turbo` (MIT, FP16) on a real 5-minute (300 s) Sheikh Abdul Razzaq
     al-Badr lecture recording, comparing 15-second and 30-second chunks with 1.0-second overlap,
     timestamp preservation, overlap-deduplicated sentence reconstruction, duplicate phrase
     detection, missing-word detection, VRAM drift trace, and WER/CER against the verified
     5-minute Arabic reference transcript.
"""

from __future__ import annotations

import difflib
import gc
import json
import math
import re
import subprocess
import sys
import threading
import time
import unicodedata
import wave
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from benchmark_runner import clear_gpu_memory, get_peak_vram_gb, reset_peak_vram
from eval_metrics import (
    arabic_cer,
    arabic_wer,
    classify_streaming_feasibility,
    detect_translation_anomalies,
    terminology_recall,
)
from kb_retriever import IslamicKBRetriever, normalize_arabic

# Expanded Wave 2 TTS pronunciation benchmark covering every required Islamic term & scholarly cue
WAVE2_TTS_SENTENCES: dict[str, list[dict[str, Any]]] = {
    "en": [
        {
            "id": "en_01_tawheed_shirk_badr",
            "text": "In this lesson from Kitab al-Tawheed, Shaykh Abdul Razzaq al-Badr explains Tawheed, Shirk, Aqeedah, and the Sunnah of the Prophet, may Allah's peace and blessings be upon him.",
            "focus_terms": ["Kitab al-Tawheed", "Abdul Razzaq al-Badr", "Tawheed", "Shirk", "Aqeedah", "Sunnah"],
        },
        {
            "id": "en_02_scholars_salaf_hadith",
            "text": "Shaykh al-Islam Ibn Taymiyyah and Al-Hafiz Ibn Hajar, may Allah have mercy on them, followed the methodology of the Salaf in authentic Hadith and Tafsir.",
            "focus_terms": ["Ibn Taymiyyah", "Ibn Hajar", "Salaf", "Hadith", "Tafsir"],
        },
        {
            "id": "en_03_quran_quote_scholarly_cue",
            "text": "Allah Almighty says: And I did not create the jinn and mankind except to worship Me. This is the methodology of Ahl al-Sunnah wal-Jama'ah, and Allah knows best.",
            "focus_terms": ["jinn", "Ahl al-Sunnah wal-Jama'ah", "Allah knows best"],
        },
    ],
    "bn": [
        {
            "id": "bn_01_tawheed_shirk_badr",
            "text": "কিতাবুত তাওহীদের এই দারসে শাইখ আবদুর রাযযাক আল-বদর তাওহীদ, শিরক, আকীদা এবং নবী সাল্লাল্লাহু আলাইহি ওয়াসাল্লামের সুন্নাহ ব্যাখ্যা করেছেন।",
            "focus_terms": ["কিতাবুত তাওহীদ", "আবদুর রাযযাক আল-বদর", "তাওহীদ", "শিরক", "আকীদা", "সুন্নাহ"],
        },
        {
            "id": "bn_02_scholars_salaf_hadith",
            "text": "শাইখুল ইসলাম ইবনু তাইমিয়্যাহ এবং ইমাম বুখারী রাহিমাহুমুল্লাহ সালাফে সালিহীনের মানহাজ অনুযায়ী সহীহ হাদীস ও তাফসীর অনুসরণ করেছেন।",
            "focus_terms": ["ইবনু তাইমিয়্যাহ", "ইমাম বুখারী", "সালাফে সালিহীন", "হাদীস", "তাফসীর"],
        },
        {
            "id": "bn_03_quran_quote_scholarly_cue",
            "text": "মহান আল্লাহ বলেছেন: আর আমি জিন ও মানুষকে কেবল আমার ইবাদত করার জন্যই সৃষ্টি করেছি। এটিই আহলুস সুন্নাহ ওয়াল জামাআতের মানহাজ, এবং আল্লাহই সর্বাধিক জ্ঞাত।",
            "focus_terms": ["জিন", "ইবাদত", "আহলুস সুন্নাহ ওয়াল জামাআত", "আল্লাহই সর্বাধিক জ্ঞাত"],
        },
    ],
}

# Explicit scholar-name & Qur'an fidelity checks for Wave 2 Experiment 1
SCHOLAR_CHECK_GROUPS: dict[str, dict[str, list[list[str]]]] = {
    "seg_03_hadith_niyyat": {
        "en": [["bukhari"], ["muslim"], ["umar", "'umar", "omar"]],
        "bn": [["বুখারী", "বুখারি"], ["মুসলিম"], ["উমর", "ওমর"]],
    },
    "seg_05_mustalah_hadith": {
        "en": [["ibn hajar"]],
        "bn": [["ইবনু হাজার", "ইবনে হাজার", "হাজার"]],
    },
    "seg_07_scholars_books": {
        "en": [
            ["ahmad"],
            ["barbahari"],
            ["ajurri"],
            ["lalaka"],
            ["ibn taymiyyah", "ibn taymiyya"],
            ["ibn al-qayyim", "ibn qayyim"],
            ["ibn rajab"],
        ],
        "bn": [
            ["আহমাদ", "আহমদ"],
            ["বারবাহারী", "বারবাহারি"],
            ["আজুররী", "আজুররি", "আজুরি"],
            ["লালাকাঈ", "লালাকাই", "লালাকায়ী"],
            ["ইবনু তাইমিয়্যাহ", "ইবনে তাইমিয়্যাহ", "ইবনে তাইমিয়া", "ইবনু তাইমিয়া"],
            ["ইবনুল কাইয়্যিম", "ইবনুল কায়্যিম", "ইবনুল কাইয়িম", "ইবনে কাইয়িম"],
            ["ইবনু রজব", "ইবনে রজব"],
        ],
    },
}


def check_quran_fidelity_seg01(text: str, lang: str) -> dict[str, Any]:
    """Verifies Surah Al-Dhariyat 51:56 ('except to worship Me') is translated faithfully without pronoun corruption."""
    low = unicodedata.normalize("NFC", text or "").lower()
    if lang == "en":
        has_jinn = "jinn" in low
        has_mankind = any(w in low for w in ("mankind", "humans", "humanity", "humankind"))
        has_worship_me = any(p in low for p in ("worship me", "to worship me", "serve me"))
        bad_pronoun = any(p in low for p in ("worship them", "worship (them)", "worship him", "worship it"))
        passed = has_jinn and has_mankind and has_worship_me and not bad_pronoun
        return {
            "passed": passed,
            "has_jinn": has_jinn,
            "has_mankind": has_mankind,
            "has_worship_me": has_worship_me,
            "pronoun_corrupted": bad_pronoun,
        }
    else:
        has_jinn = any(w in low for w in ("জিন", "জ্বিন", "জ্বীন"))
        has_mankind = any(w in low for w in ("মানুষ", "মানব", "ইনসান"))
        has_worship_me = any(p in low for p in ("আমার ইবাদত", "আমারই ইবাদত", "আমার দাসত্ব", "আমাকে ইবাদত"))
        passed = has_jinn and has_mankind and has_worship_me
        return {
            "passed": passed,
            "has_jinn": has_jinn,
            "has_mankind": has_mankind,
            "has_worship_me": has_worship_me,
        }


def detect_wave2_anomalies(source_arabic: str, translation_text: str, target_lang: str) -> list[str]:
    """Extends base anomaly detection with single-token/bigram repetition loop checks."""
    flags = list(detect_translation_anomalies(source_arabic, translation_text, target_lang))
    tokens = (translation_text or "").lower().split()
    # Detect consecutive repeated tokens (e.g. 'আহম আহম আহম আহম')
    run = 1
    for i in range(1, len(tokens)):
        if tokens[i] == tokens[i - 1] and len(tokens[i]) >= 2:
            run += 1
            if run >= 4:
                flag = f"TOKEN_STUTTER_LOOP ({tokens[i]} x{run}+)"
                if not any(f.startswith("TOKEN_STUTTER_LOOP") for f in flags):
                    flags.append(flag)
                break
        else:
            run = 1
    # Detect excessive 2-gram repetition
    if len(tokens) >= 10:
        bigrams: dict[tuple[str, str], int] = {}
        for i in range(len(tokens) - 1):
            bg = (tokens[i], tokens[i + 1])
            bigrams[bg] = bigrams.get(bg, 0) + 1
            if bigrams[bg] >= 5:
                flag = f"BIGRAM_REPETITION_LOOP ({bg[0]} {bg[1]})"
                if not any(f.startswith("BIGRAM_REPETITION_LOOP") for f in flags):
                    flags.append(flag)
                break
    return flags


def benchmark_qwen3_8b_wave2(
    kb_dir: Path,
    dataset: dict[str, Any],
    *,
    top_k: int = 10,
    max_new_tokens: int = 384,
) -> dict[str, Any]:
    """
    Wave 2 Experiment 1:
    Benchmarks Qwen/Qwen3-8B (NF4 4-bit, FP16 compute, batch_size=1, enable_thinking=False)
    with Stage 2 KB grounding (top_k=10), comparing two decoding configurations across
    all 8 verified Islamic segments in English and Bengali, measuring TTFT via TextIteratorStreamer.
    """
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig, TextIteratorStreamer

    clear_gpu_memory()
    reset_peak_vram()

    retriever = IslamicKBRetriever(kb_dir)
    segments = dataset["text_translation_segments"]
    model_id = "Qwen/Qwen3-8B"
    device = "cuda" if torch.cuda.is_available() else "cpu"

    decoding_configs: dict[str, dict[str, Any]] = {
        "config_a_greedy_rp108": {
            "description": "Deterministic greedy + repetition_penalty=1.08 + top_k=10 Stage 2 KB",
            "gen_kwargs": {
                "do_sample": False,
                "repetition_penalty": 1.08,
                "max_new_tokens": max_new_tokens,
            },
        },
        "config_b_lowtemp_rp112_ngram4": {
            "description": "Low-temp sampling (temp=0.25, top_p=0.90) + repetition_penalty=1.12 + no_repeat_ngram_size=4 + top_k=10 Stage 2 KB",
            "gen_kwargs": {
                "do_sample": True,
                "temperature": 0.25,
                "top_p": 0.90,
                "repetition_penalty": 1.12,
                "no_repeat_ngram_size": 4,
                "max_new_tokens": max_new_tokens,
            },
        },
    }

    report: dict[str, Any] = {
        "model_id": model_id,
        "license": "Apache-2.0",
        "quant": "nf4_4bit_fp16_compute_double_quant",
        "batch_size": 1,
        "enable_thinking": False,
        "kb_top_k": top_k,
        "max_new_tokens": max_new_tokens,
        "device": device,
        "status": "ok",
        "configs": {},
    }

    if device != "cuda":
        report["status"] = "skipped"
        report["error"] = "CUDA GPU not available; Qwen3-8B NF4 requires GPU."
        return report

    total_vram_gb = round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 2)
    report["gpu_name"] = torch.cuda.get_device_properties(0).name
    report["gpu_total_vram_gb"] = total_vram_gb

    try:
        t_load0 = time.perf_counter()
        tokenizer = AutoTokenizer.from_pretrained(model_id)
        bnb_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.float16,
            bnb_4bit_use_double_quant=True,
        )
        model = AutoModelForCausalLM.from_pretrained(
            model_id,
            quantization_config=bnb_config,
            device_map="auto",
            low_cpu_mem_usage=True,
        )
        model.eval()
        report["load_sec"] = round(time.perf_counter() - t_load0, 2)
        report["vram_after_load_gb"] = round(torch.cuda.memory_allocated() / (1024**3), 3)

        stop_ids = [tokenizer.eos_token_id]
        im_end_id = tokenizer.convert_tokens_to_ids("<|im_end|>")
        if isinstance(im_end_id, int) and im_end_id >= 0 and im_end_id not in stop_ids:
            stop_ids.append(im_end_id)

        for cfg_name, cfg_spec in decoding_configs.items():
            cfg_result: dict[str, Any] = {
                "description": cfg_spec["description"],
                "gen_kwargs": cfg_spec["gen_kwargs"],
                "languages": {},
            }
            for lang_code, lang_name in (("en", "English"), ("bn", "natural Bangladeshi Bengali (বাংলা)")):
                seg_outs: list[dict[str, Any]] = []
                prior_context = ""
                for seg in segments:
                    kb_hint = retriever.format_compact_context(seg["arabic"], target_lang=lang_code, top_k=top_k)
                    sys_prompt = (
                        f"You are a faithful, accurate translator of classical Arabic Islamic lectures into {lang_name}. "
                        "Rules: Translate ONLY what the speaker said. Preserve every scholar name, book title, Qur'anic verse, "
                        "and Hadith faithfully using the verified glossary hints provided. Do NOT add commentary, do NOT invent "
                        "Surah/Ayah numbers, do NOT repeat words, and do NOT leave untranslated Arabic script in the output. "
                        "Output ONLY the clean spoken translation text."
                    )
                    user_parts = []
                    if kb_hint:
                        user_parts.append(kb_hint)
                    if prior_context:
                        user_parts.append(f"Previous translated sentence (for continuity only): {prior_context}")
                    user_parts.append(f"Translate this classical Arabic segment into {lang_name}:\n{seg['arabic']}")
                    messages = [
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": "\n\n".join(user_parts)},
                    ]
                    try:
                        prompt_text = tokenizer.apply_chat_template(
                            messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
                        )
                    except TypeError:
                        prompt_text = tokenizer.apply_chat_template(
                            messages, tokenize=False, add_generation_prompt=True
                        )

                    inputs = tokenizer([prompt_text], return_tensors="pt").to(model.device)
                    streamer = TextIteratorStreamer(tokenizer, skip_prompt=True, skip_special_tokens=True)

                    gen_call_kwargs = {
                        **inputs,
                        **cfg_spec["gen_kwargs"],
                        "eos_token_id": stop_ids,
                        "pad_token_id": tokenizer.eos_token_id,
                        "streamer": streamer,
                    }

                    gen_error: list[BaseException] = []

                    def _run_generate() -> None:
                        try:
                            with torch.inference_mode():
                                model.generate(**gen_call_kwargs)
                        except BaseException as exc:
                            gen_error.append(exc)

                    t0 = time.perf_counter()
                    t_first: float | None = None
                    chunks_text: list[str] = []
                    worker = threading.Thread(target=_run_generate)
                    worker.start()
                    for piece in streamer:
                        if piece and t_first is None:
                            t_first = time.perf_counter()
                        chunks_text.append(piece)
                    worker.join()
                    t_end = time.perf_counter()

                    if gen_error:
                        raise gen_error[0]

                    out_text = "".join(chunks_text).strip()
                    # Strip any stray think tags if emitted
                    out_text = re.sub(r"<think>.*?</think>", "", out_text, flags=re.DOTALL).strip()
                    total_lat = t_end - t0
                    ttft = (t_first - t0) if t_first is not None else total_lat
                    out_tok_count = len(tokenizer.encode(out_text, add_special_tokens=False))
                    tps = out_tok_count / max(0.001, total_lat)
                    prior_context = out_text[-220:]

                    term_eval = terminology_recall(out_text, seg[f"must_include_{lang_code}"])
                    anomalies = detect_wave2_anomalies(seg["arabic"], out_text, lang_code)

                    scholar_eval = None
                    if seg["id"] in SCHOLAR_CHECK_GROUPS:
                        scholar_eval = terminology_recall(out_text, SCHOLAR_CHECK_GROUPS[seg["id"]][lang_code])
                    quran_eval = check_quran_fidelity_seg01(out_text, lang_code) if seg["id"] == "seg_01_tawheed_shirk_quran" else None

                    seg_outs.append(
                        {
                            "id": seg["id"],
                            "category": seg["category"],
                            "input_tokens": int(inputs["input_ids"].shape[1]),
                            "output_tokens": out_tok_count,
                            "ttft_sec": round(ttft, 3),
                            "latency_sec": round(total_lat, 3),
                            "tokens_per_sec": round(tps, 2),
                            "hit_token_cap": out_tok_count >= (max_new_tokens - 5),
                            "output": out_text,
                            "term_recall": term_eval["recall"],
                            "missed_terms": term_eval["missed"],
                            "scholar_eval": scholar_eval,
                            "quran_fidelity": quran_eval,
                            "anomalies": anomalies,
                        }
                    )

                n = max(1, len(seg_outs))
                scholar_hits = sum(x["scholar_eval"]["hits"] for x in seg_outs if x["scholar_eval"])
                scholar_tot = sum(x["scholar_eval"]["total"] for x in seg_outs if x["scholar_eval"])
                loop_count = sum(1 for x in seg_outs if any("LOOP" in a for a in x["anomalies"]))
                quran_pass = next((x["quran_fidelity"]["passed"] for x in seg_outs if x["quran_fidelity"]), None)

                cfg_result["languages"][lang_code] = {
                    "avg_ttft_sec": round(sum(x["ttft_sec"] for x in seg_outs) / n, 3),
                    "avg_latency_sec": round(sum(x["latency_sec"] for x in seg_outs) / n, 3),
                    "avg_tokens_per_sec": round(sum(x["tokens_per_sec"] for x in seg_outs) / n, 2),
                    "avg_term_recall": round(sum(x["term_recall"] for x in seg_outs) / n, 4),
                    "scholar_name_recall": round(scholar_hits / max(1, scholar_tot), 4),
                    "scholar_names_hits": f"{scholar_hits}/{scholar_tot}",
                    "quran_51_56_passed": quran_pass,
                    "segments_with_repetition_loops": loop_count,
                    "segments_with_anomalies": sum(1 for x in seg_outs if x["anomalies"]),
                    "segments_hit_token_cap": sum(1 for x in seg_outs if x["hit_token_cap"]),
                    "segments": seg_outs,
                }
            report["configs"][cfg_name] = cfg_result

        report["peak_vram_gb"] = get_peak_vram_gb()
        del model, tokenizer
    except torch.cuda.OutOfMemoryError as oom:
        report["status"] = "skipped"
        report["error"] = f"CUDA OOM on {total_vram_gb} GB GPU: {oom}"
        report["peak_vram_gb"] = get_peak_vram_gb()
    except Exception as exc:
        report["status"] = "error"
        report["error"] = f"{type(exc).__name__}: {exc}"
        report["peak_vram_gb"] = get_peak_vram_gb()
    finally:
        clear_gpu_memory()

    return report


# ---------------------------------------------------------------------------
# Experiment 3: Five-Minute Whisper Turbo Chunking (15s vs 30s + 1s overlap)
# ---------------------------------------------------------------------------

def stitch_overlapped_chunks(chunk_texts: list[str], max_overlap_words: int = 12) -> dict[str, Any]:
    """
    Reconstructs a continuous lecture transcript from overlapping chunk outputs by finding
    the longest normalized Arabic suffix-prefix overlap at each boundary.
    Also counts seam duplicates removed and remaining repeated n-grams.
    """
    if not chunk_texts:
        return {"stitched_text": "", "seam_merges": [], "removed_overlap_words": 0}

    stitched_words = chunk_texts[0].split()
    seam_merges: list[dict[str, Any]] = []
    removed_total = 0

    for idx in range(1, len(chunk_texts)):
        next_words = chunk_texts[idx].split()
        if not next_words:
            continue
        prev_norm = [normalize_arabic(w) for w in stitched_words[-max_overlap_words:]]
        next_norm = [normalize_arabic(w) for w in next_words[:max_overlap_words]]

        best_k = 0
        max_k = min(len(prev_norm), len(next_norm))
        # Exact suffix-prefix match on normalized Arabic words
        for k in range(max_k, 0, -1):
            if prev_norm[-k:] == next_norm[:k] and any(prev_norm[-k:]):
                best_k = k
                break
        # Fallback: tolerate 1-word boundary mismatch when 3+ word overlap matches near boundary
        if best_k == 0 and max_k >= 3:
            for k in range(min(max_k, 6), 1, -1):
                if prev_norm[-k:] == next_norm[1 : k + 1]:
                    best_k = k + 1
                    break

        seam_merges.append(
            {
                "boundary_index": idx,
                "matched_words": best_k,
                "dropped_prefix": " ".join(next_words[:best_k]) if best_k > 0 else "",
            }
        )
        removed_total += best_k
        stitched_words.extend(next_words[best_k:])

    return {
        "stitched_text": " ".join(stitched_words),
        "seam_merges": seam_merges,
        "removed_overlap_words": removed_total,
    }


def detect_duplicate_phrases_arabic(text: str, min_ngram: int = 2, max_ngram: int = 5) -> list[dict[str, Any]]:
    """Finds immediately repeated consecutive Arabic phrases (e.g. 'قال الله قال الله') indicative of seam duplication."""
    words = normalize_arabic(text).split()
    dups: list[dict[str, Any]] = []
    i = 0
    while i < len(words):
        found = False
        for n in range(max_ngram, min_ngram - 1, -1):
            if i + 2 * n <= len(words) and words[i : i + n] == words[i + n : i + 2 * n]:
                dups.append({"word_index": i, "ngram_len": n, "phrase": " ".join(words[i : i + n])})
                i += 2 * n
                found = True
                break
        if not found:
            i += 1
    return dups


def diff_missing_and_extra_words(reference_ar: str, hypothesis_ar: str) -> dict[str, Any]:
    """Aligns normalized Arabic reference vs hypothesis to list omitted and inserted/duplicated words."""
    ref_w = normalize_arabic(reference_ar).split()
    hyp_w = normalize_arabic(hypothesis_ar).split()
    sm = difflib.SequenceMatcher(None, ref_w, hyp_w, autojunk=False)
    omitted: list[str] = []
    inserted: list[str] = []
    substituted: list[dict[str, str]] = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "delete":
            omitted.extend(ref_w[i1:i2])
        elif tag == "insert":
            inserted.extend(hyp_w[j1:j2])
        elif tag == "replace":
            substituted.append({"ref": " ".join(ref_w[i1:i2]), "hyp": " ".join(hyp_w[j1:j2])})
    return {
        "ref_word_count": len(ref_w),
        "hyp_word_count": len(hyp_w),
        "omitted_word_count": len(omitted),
        "inserted_word_count": len(inserted),
        "substitution_spans": len(substituted),
        "omitted_words_sample": omitted[:30],
        "inserted_words_sample": inserted[:30],
        "substitutions_sample": substituted[:20],
    }


def benchmark_whisper_turbo_5min(
    audio_5min_path: Path,
    reference_json_path: Path,
) -> dict[str, Any]:
    """
    Wave 2 Experiment 3:
    Benchmarks openai/whisper-large-v3-turbo (MIT, FP16) on an actual 5-minute Arabic lecture
    comparing 15-second and 30-second chunks with 1.0-second overlap.
    """
    import soundfile as sf
    import torch
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

    clear_gpu_memory()
    reset_peak_vram()

    ref_meta = json.loads(reference_json_path.read_text(encoding="utf-8"))
    ref_ar = ref_meta["reference_arabic"]

    if not audio_5min_path.exists():
        audio_5min_path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.check_call(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", str(int(ref_meta.get("start_sec", 10))),
                "-t", str(int(ref_meta.get("duration_sec", 300))),
                "-i", ref_meta["lawful_audio_source"],
                "-ac", "1", "-ar", "16000", str(audio_5min_path),
            ]
        )

    audio, sr = sf.read(str(audio_5min_path), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    total_audio_sec = len(audio) / float(sr)

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    model_id = "openai/whisper-large-v3-turbo"

    report: dict[str, Any] = {
        "model_id": model_id,
        "license": "MIT",
        "device": device,
        "audio_source": ref_meta["lawful_audio_source"],
        "audio_duration_sec": round(total_audio_sec, 2),
        "reference_verification": ref_meta["verification_method"],
        "status": "ok",
        "modes": {},
    }

    try:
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

        for mode_name, chunk_sec, overlap_sec in (
            ("chunk_15s_overlap_1s", 15.0, 1.0),
            ("chunk_30s_overlap_1s", 30.0, 1.0),
        ):
            stride_sec = chunk_sec - overlap_sec
            chunk_records: list[dict[str, Any]] = []
            raw_texts: list[str] = []
            vram_trace: list[dict[str, Any]] = []
            global_segments: list[dict[str, Any]] = []

            start_sec = 0.0
            chunk_idx = 0
            t_mode0 = time.perf_counter()
            first_chunk_compute_sec: float | None = None

            while start_sec < total_audio_sec - 0.5:
                end_sec = min(total_audio_sec, start_sec + chunk_sec)
                s_idx = int(round(start_sec * sr))
                e_idx = int(round(end_sec * sr))
                chunk_wav = audio[s_idx:e_idx]
                if len(chunk_wav) < int(0.5 * sr):
                    break

                t_c0 = time.perf_counter()
                try:
                    out = asr_pipe(
                        {"array": chunk_wav, "sampling_rate": sr},
                        return_timestamps=True,
                        generate_kwargs={"language": "arabic", "task": "transcribe"},
                    )
                except Exception:
                    out = asr_pipe(
                        {"array": chunk_wav, "sampling_rate": sr},
                        generate_kwargs={"language": "arabic", "task": "transcribe"},
                    )
                c_lat = time.perf_counter() - t_c0
                if first_chunk_compute_sec is None:
                    first_chunk_compute_sec = c_lat

                c_text = (out.get("text") or "").strip()
                raw_texts.append(c_text)

                # Preserve global timestamps for sub-segments returned by Whisper
                local_chunks = out.get("chunks") or []
                mapped_ts = []
                for lc in local_chunks:
                    ts = lc.get("timestamp") or (0.0, end_sec - start_sec)
                    ts_s = round(start_sec + (ts[0] if ts[0] is not None else 0.0), 2)
                    ts_e = round(start_sec + (ts[1] if ts[1] is not None else (end_sec - start_sec)), 2)
                    mapped_ts.append({"start": ts_s, "end": ts_e, "text": (lc.get("text") or "").strip()})
                    global_segments.append({"chunk": chunk_idx, "start": ts_s, "end": ts_e, "text": (lc.get("text") or "").strip()})

                vram_now = round(torch.cuda.memory_allocated() / (1024**3), 3) if torch.cuda.is_available() else 0.0
                if chunk_idx % 3 == 0:
                    vram_trace.append({"chunk": chunk_idx, "audio_pos_sec": round(start_sec, 1), "vram_gb": vram_now})

                chunk_records.append(
                    {
                        "chunk_index": chunk_idx,
                        "start_sec": round(start_sec, 2),
                        "end_sec": round(end_sec, 2),
                        "compute_sec": round(c_lat, 3),
                        "text": c_text,
                        "sub_timestamps_count": len(mapped_ts),
                    }
                )
                chunk_idx += 1
                if end_sec >= total_audio_sec - 0.1:
                    break
                start_sec += stride_sec

            total_compute_sec = time.perf_counter() - t_mode0
            rtf = total_compute_sec / max(0.01, total_audio_sec)

            raw_concat = " ".join(t for t in raw_texts if t)
            stitch_info = stitch_overlapped_chunks(raw_texts, max_overlap_words=12)
            stitched_text = stitch_info["stitched_text"]

            raw_dups = detect_duplicate_phrases_arabic(raw_concat)
            stitched_dups = detect_duplicate_phrases_arabic(stitched_text)

            wer_raw = arabic_wer(ref_ar, raw_concat, normalized=True)
            cer_raw = arabic_cer(ref_ar, raw_concat, normalized=True)
            wer_stitched = arabic_wer(ref_ar, stitched_text, normalized=True)
            cer_stitched = arabic_cer(ref_ar, stitched_text, normalized=True)
            word_diff = diff_missing_and_extra_words(ref_ar, stitched_text)

            # Key Islamic term survival across full 5 minutes
            norm_stitched = normalize_arabic(stitched_text)
            key_hits = [kt for kt in ref_meta.get("key_terms_arabic", []) if normalize_arabic(kt) in norm_stitched]
            key_missed = [kt for kt in ref_meta.get("key_terms_arabic", []) if normalize_arabic(kt) not in norm_stitched]

            report["modes"][mode_name] = {
                "chunk_sec": chunk_sec,
                "overlap_sec": overlap_sec,
                "stride_sec": stride_sec,
                "chunks_processed": len(chunk_records),
                "total_processing_sec": round(total_compute_sec, 3),
                "rtf": round(rtf, 4),
                "speedup_vs_realtime": round(1.0 / max(1e-6, rtf), 2),
                "first_chunk_compute_sec": round(first_chunk_compute_sec or 0.0, 3),
                "live_first_transcript_latency_sec": round(chunk_sec + (first_chunk_compute_sec or 0.0), 3),
                "avg_chunk_compute_sec": round(sum(c["compute_sec"] for c in chunk_records) / max(1, len(chunk_records)), 3),
                "max_chunk_compute_sec": round(max((c["compute_sec"] for c in chunk_records), default=0.0), 3),
                "timestamps_preserved_count": len(global_segments),
                "overlap_words_deduplicated": stitch_info["removed_overlap_words"],
                "seam_merges": stitch_info["seam_merges"],
                "raw_duplicate_phrases_count": len(raw_dups),
                "raw_duplicate_phrases": raw_dups[:15],
                "stitched_duplicate_phrases_count": len(stitched_dups),
                "stitched_duplicate_phrases": stitched_dups[:15],
                "wer_raw_normalized": wer_raw,
                "cer_raw_normalized": cer_raw,
                "wer_stitched_normalized": wer_stitched,
                "cer_stitched_normalized": cer_stitched,
                "word_diff": word_diff,
                "key_terms_preserved": f"{len(key_hits)}/{len(ref_meta.get('key_terms_arabic', []))}",
                "key_terms_missed": key_missed,
                "vram_trace": vram_trace,
                "streaming_assessment": classify_streaming_feasibility(rtf, chunk_sec + (first_chunk_compute_sec or 0.0), chunk_sec),
                "stitched_transcript": stitched_text,
                "chunks": chunk_records,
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


# ---------------------------------------------------------------------------
# Experiment 2: Open-Weight English & Bangladeshi Bengali TTS Evaluation
# ---------------------------------------------------------------------------

def measure_wav_stats(wav_path: Path) -> dict[str, Any]:
    """Computes exact duration, sample rate, RMS dBFS, and peak dBFS of a generated PCM WAV."""
    import numpy as np

    with wave.open(str(wav_path), "rb") as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)

    dur = nframes / float(max(1, sr))
    if sw == 2:
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        samples = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        samples = np.zeros(1, dtype=np.float32)

    rms = float(np.sqrt(np.mean(samples**2))) if len(samples) else 0.0
    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    rms_db = round(20.0 * math.log10(max(rms, 1e-9)), 2)
    peak_db = round(20.0 * math.log10(max(peak, 1e-9)), 2)
    return {
        "sample_rate_hz": sr,
        "channels": ch,
        "duration_sec": round(dur, 3),
        "file_bytes": wav_path.stat().st_size,
        "rms_dbfs": rms_db,
        "peak_dbfs": peak_db,
    }


def _synthesize_piper_wav(voice: Any, text: str, wav_path: Path, speaker_id: int | None = None) -> float:
    """Calls PiperVoice.synthesize_wav across piper-tts >=1.2 / >=1.3 API variants cleanly."""
    t0 = time.perf_counter()
    with wave.open(str(wav_path), "wb") as wf:
        try:
            from piper.config import SynthesisConfig

            syn_cfg = SynthesisConfig(speaker_id=speaker_id) if speaker_id is not None else SynthesisConfig()
            voice.synthesize_wav(text, wf, syn_config=syn_cfg)
        except (ImportError, TypeError, AttributeError):
            if hasattr(voice, "synthesize_wav"):
                try:
                    voice.synthesize_wav(text, wf)
                except TypeError:
                    voice.synthesize(text, wf, speaker_id=speaker_id)
            else:
                voice.synthesize(text, wf, speaker_id=speaker_id)
    return time.perf_counter() - t0


def benchmark_tts_wave2(out_wav_dir: Path) -> dict[str, Any]:
    """
    Wave 2 Experiment 2:
    Evaluates Piper bn_BD-google-medium, Piper en_US-ryan-medium (NC flagged),
    Piper en_US-joe-medium (CC0 control), and EMTIAZZ/bangladeshi-bangla-tts-vits (Apache 2.0)
    on CPU, saving actual playable WAVs for human auditory inspection.
    """
    out_wav_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "status": "ok",
        "device_target": "CPU (0 GB GPU required for Piper; CPU measured for EMTIAZZ VITS)",
        "voices": {},
    }

    # --- 1. Piper ONNX voices on CPU ---
    piper_specs = [
        {
            "key": "piper_bn_BD_google_medium",
            "lang": "bn",
            "repo": "rhasspy/piper-voices",
            "onnx": "bn/bn_BD/google/medium/bn_BD-google-medium.onnx",
            "engine_license": "MIT",
            "voice_dataset_license": "CC BY-SA 4.0 (OpenSLR 37) + CMU Permissive (CMU Indic); finetuned from hifi_tts_92 (CC BY 4.0)",
            "public_charitable_compatible": True,
            "speaker_ids": [0, 1, 2],  # Sample 3 distinct Bangladeshi speakers on sentence 1, full suite on speaker 0
        },
        {
            "key": "piper_en_US_ryan_medium",
            "lang": "en",
            "repo": "rhasspy/piper-voices",
            "onnx": "en/en_US/ryan/medium/en_US-ryan-medium.onnx",
            "engine_license": "MIT",
            "voice_dataset_license": "CC BY-NC-SA 4.0 (Kaggle ryanspeech) — NON-COMMERCIAL RESTRICTION!",
            "public_charitable_compatible": False,
            "speaker_ids": [None],
        },
        {
            "key": "piper_en_US_joe_medium",
            "lang": "en",
            "repo": "rhasspy/piper-voices",
            "onnx": "en/en_US/joe/medium/en_US-joe-medium.onnx",
            "engine_license": "MIT",
            "voice_dataset_license": "CC0 (OHF-Voice dataset + CC0 rdh base model) — Public Domain",
            "public_charitable_compatible": True,
            "speaker_ids": [None],
        },
    ]

    try:
        from huggingface_hub import hf_hub_download
        from piper.voice import PiperVoice

        for spec in piper_specs:
            vkey = spec["key"]
            vrec: dict[str, Any] = {
                "repo": f"{spec['repo']}/{spec['onnx']}",
                "engine_license": spec["engine_license"],
                "voice_dataset_license": spec["voice_dataset_license"],
                "public_charitable_compatible": spec["public_charitable_compatible"],
                "gpu_required": False,
                "status": "ok",
                "samples": [],
            }
            try:
                t_dl0 = time.perf_counter()
                onnx_path = hf_hub_download(spec["repo"], spec["onnx"])
                cfg_path = hf_hub_download(spec["repo"], spec["onnx"] + ".json")
                voice = PiperVoice.load(onnx_path, config_path=cfg_path, use_cuda=False)
                vrec["load_sec"] = round(time.perf_counter() - t_dl0, 3)
                vrec["model_size_mb"] = round(Path(onnx_path).stat().st_size / (1024**2), 2)

                sentences = WAVE2_TTS_SENTENCES[spec["lang"]]
                # Full 3-sentence benchmark on primary speaker
                primary_spk = spec["speaker_ids"][0]
                for s in sentences:
                    spk_tag = f"_spk{primary_spk}" if primary_spk is not None else ""
                    wav_name = f"{vkey}{spk_tag}_{s['id']}.wav"
                    wav_path = out_wav_dir / wav_name
                    synth_sec = _synthesize_piper_wav(voice, s["text"], wav_path, speaker_id=primary_spk)
                    stats = measure_wav_stats(wav_path)
                    rtf = synth_sec / max(0.01, stats["duration_sec"])
                    vrec["samples"].append(
                        {
                            "sentence_id": s["id"],
                            "speaker_id": primary_spk,
                            "text": s["text"],
                            "focus_terms": s["focus_terms"],
                            "wav_file": wav_name,
                            "cpu_synth_sec": round(synth_sec, 3),
                            "rtf": round(rtf, 4),
                            **stats,
                        }
                    )
                # Also audition extra speakers on sentence 1 for multi-speaker bn_BD voice
                for extra_spk in spec["speaker_ids"][1:]:
                    s0 = sentences[0]
                    wav_name = f"{vkey}_spk{extra_spk}_{s0['id']}.wav"
                    wav_path = out_wav_dir / wav_name
                    synth_sec = _synthesize_piper_wav(voice, s0["text"], wav_path, speaker_id=extra_spk)
                    stats = measure_wav_stats(wav_path)
                    rtf = synth_sec / max(0.01, stats["duration_sec"])
                    vrec["samples"].append(
                        {
                            "sentence_id": s0["id"],
                            "speaker_id": extra_spk,
                            "text": s0["text"],
                            "focus_terms": s0["focus_terms"],
                            "wav_file": wav_name,
                            "cpu_synth_sec": round(synth_sec, 3),
                            "rtf": round(rtf, 4),
                            **stats,
                        }
                    )

                vrec["avg_cpu_synth_sec"] = round(
                    sum(x["cpu_synth_sec"] for x in vrec["samples"]) / max(1, len(vrec["samples"])), 3
                )
                vrec["avg_rtf"] = round(
                    sum(x["rtf"] for x in vrec["samples"]) / max(1, len(vrec["samples"])), 4
                )
            except Exception as exc:
                vrec["status"] = "error"
                vrec["error"] = f"{type(exc).__name__}: {exc}"
            report["voices"][vkey] = vrec
    except Exception as exc:
        report["voices"]["piper_error"] = {"status": "error", "error": f"{type(exc).__name__}: {exc}"}

    # --- 2. EMTIAZZ/bangladeshi-bangla-tts-vits (Apache 2.0, Coqui VITS) ---
    emtiazz_rec: dict[str, Any] = {
        "repo": "EMTIAZZ/bangladeshi-bangla-tts-vits",
        "engine_license": "MPL-2.0 (Coqui TTS / coqui-tts fork)",
        "voice_dataset_license": "Apache-2.0 (model card; custom Bangladeshi Bangla female speaker, 998 MB VITS)",
        "public_charitable_compatible": True,
        "gpu_required": False,
        "status": "ok",
        "samples": [],
    }
    try:
        from huggingface_hub import hf_hub_download
        from TTS.utils.synthesizer import Synthesizer

        t_dl0 = time.perf_counter()
        ckpt_path = hf_hub_download("EMTIAZZ/bangladeshi-bangla-tts-vits", "pytorch_model.pth")
        cfg_path = hf_hub_download("EMTIAZZ/bangladeshi-bangla-tts-vits", "config.json")
        synth = Synthesizer(tts_checkpoint=ckpt_path, tts_config_path=cfg_path, use_cuda=False)
        emtiazz_rec["load_sec"] = round(time.perf_counter() - t_dl0, 3)
        emtiazz_rec["model_size_mb"] = round(Path(ckpt_path).stat().st_size / (1024**2), 2)

        for s in WAVE2_TTS_SENTENCES["bn"]:
            wav_name = f"emtiazz_bn_vits_{s['id']}.wav"
            wav_path = out_wav_dir / wav_name
            t0 = time.perf_counter()
            wav_arr = synth.tts(s["text"])
            synth.save_wav(wav_arr, str(wav_path))
            synth_sec = time.perf_counter() - t0
            stats = measure_wav_stats(wav_path)
            rtf = synth_sec / max(0.01, stats["duration_sec"])
            emtiazz_rec["samples"].append(
                {
                    "sentence_id": s["id"],
                    "speaker_id": "female_single",
                    "text": s["text"],
                    "focus_terms": s["focus_terms"],
                    "wav_file": wav_name,
                    "cpu_synth_sec": round(synth_sec, 3),
                    "rtf": round(rtf, 4),
                    **stats,
                }
            )
        emtiazz_rec["avg_cpu_synth_sec"] = round(
            sum(x["cpu_synth_sec"] for x in emtiazz_rec["samples"]) / max(1, len(emtiazz_rec["samples"])), 3
        )
        emtiazz_rec["avg_rtf"] = round(
            sum(x["rtf"] for x in emtiazz_rec["samples"]) / max(1, len(emtiazz_rec["samples"])), 4
        )
        del synth
    except Exception as exc:
        emtiazz_rec["status"] = "error"
        emtiazz_rec["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        gc.collect()

    report["voices"]["emtiazz_bn_vits"] = emtiazz_rec
    return report
