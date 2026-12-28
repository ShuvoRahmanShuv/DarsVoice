"""
Reproducible, resumable benchmark engine for DarsVoice AI Lab (Stage 3).

Supports both:
- Local CPU benchmarking (`--mode cpu-local`): KB retrieval speed, eval metrics, and
  CPU-friendly Piper ONNX TTS (Bangladeshi Bengali + English) on i5-8265U.
- Colab GPU benchmarking (`--mode colab-t4`): Sequential T4-safe (15 GB VRAM / 12.7 GB RAM)
  evaluation of open-weight ASR, Quantized Qwen3/NLLB MT (with vs without Stage 2 KB),
  Meta SeamlessM4T v2 Large direct S2ST, Bengali/English TTS, and long-duration chunked
  real-time simulation.
"""

from __future__ import annotations

import argparse
import gc
import json
import os
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from eval_metrics import (
    arabic_cer,
    arabic_wer,
    classify_streaming_feasibility,
    detect_translation_anomalies,
    terminology_recall,
)
from kb_retriever import IslamicKBRetriever


def clear_gpu_memory() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass


def get_peak_vram_gb() -> float | None:
    try:
        import torch

        if torch.cuda.is_available():
            return round(torch.cuda.max_memory_allocated() / (1024**3), 3)
    except Exception:
        pass
    return None


def reset_peak_vram() -> None:
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.reset_peak_memory_stats()
    except Exception:
        pass


def collect_hardware_snapshot() -> dict[str, Any]:
    info: dict[str, Any] = {
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "platform": platform.platform(),
        "python": sys.version.split()[0],
        "cpu_count": os.cpu_count(),
        "disk_free_gb": round(shutil.disk_usage(str(ROOT_DIR)).free / (1024**3), 2),
        "gpu": None,
        "ram_gb": None,
        "packages": {},
    }
    try:
        import psutil

        info["ram_gb"] = round(psutil.virtual_memory().total / (1024**3), 2)
    except Exception:
        pass

    for pkg in ("torch", "transformers", "accelerate", "bitsandbytes", "faster_whisper", "onnxruntime", "piper"):
        try:
            mod = __import__(pkg)
            info["packages"][pkg] = getattr(mod, "__version__", "installed")
        except Exception:
            info["packages"][pkg] = None

    try:
        import torch

        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            info["gpu"] = {
                "name": props.name,
                "vram_gb": round(props.total_memory / (1024**3), 2),
                "compute_capability": f"{props.major}.{props.minor}",
                "cuda_version": torch.version.cuda,
            }
    except Exception:
        pass

    return info


def benchmark_kb_retrieval(kb_dir: Path, dataset: dict[str, Any]) -> dict[str, Any]:
    """Benchmarks Stage 2 selective KB retrieval speed and hit precision on CPU."""
    t_load0 = time.perf_counter()
    retriever = IslamicKBRetriever(kb_dir)
    load_ms = (time.perf_counter() - t_load0) * 1000

    latencies_ms: list[float] = []
    segment_reports = []
    for seg in dataset["text_translation_segments"]:
        t0 = time.perf_counter()
        hits = retriever.retrieve(seg["arabic"], top_k=6)
        ctx_en = retriever.format_compact_context(seg["arabic"], target_lang="en", top_k=6)
        ctx_bn = retriever.format_compact_context(seg["arabic"], target_lang="bn", top_k=6)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        latencies_ms.append(elapsed_ms)
        segment_reports.append(
            {
                "id": seg["id"],
                "latency_ms": round(elapsed_ms, 3),
                "hits_count": len(hits),
                "top_ids": [h["id"] for h in hits],
                "context_en_chars": len(ctx_en),
                "context_bn_chars": len(ctx_bn),
            }
        )

    return {
        "index_load_ms": round(load_ms, 2),
        "total_kb_documents": len(retriever.documents),
        "avg_lookup_ms": round(sum(latencies_ms) / max(1, len(latencies_ms)), 3),
        "max_lookup_ms": round(max(latencies_ms), 3) if latencies_ms else 0.0,
        "avg_context_chars_en": round(
            sum(r["context_en_chars"] for r in segment_reports) / max(1, len(segment_reports)), 1
        ),
        "custom_vocab_exported": len(retriever.export_custom_vocabulary(100)),
        "segments": segment_reports,
    }


def benchmark_asr_models(
    audio_path: Path, reference_arabic: str, models: list[str]
) -> list[dict[str, Any]]:
    """Sequentially benchmarks open-weight Arabic ASR models on GPU/CPU with full VRAM cleanup."""
    import torch
    import soundfile as sf

    audio_data, sr = sf.read(str(audio_path), dtype="float32")
    if audio_data.ndim > 1:
        audio_data = audio_data.mean(axis=1)
    duration_sec = len(audio_data) / sr
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32

    results: list[dict[str, Any]] = []
    for model_id in models:
        clear_gpu_memory()
        reset_peak_vram()
        entry: dict[str, Any] = {
            "model_id": model_id,
            "device": device,
            "audio_duration_sec": round(duration_sec, 2),
            "status": "ok",
        }
        try:
            t_load0 = time.perf_counter()
            if "cohere-transcribe" in model_id.lower():
                from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

                processor = AutoProcessor.from_pretrained(model_id)
                model = AutoModelForSpeechSeq2Seq.from_pretrained(
                    model_id, torch_dtype=dtype, device_map="auto" if device == "cuda" else None
                )
                entry["load_sec"] = round(time.perf_counter() - t_load0, 2)

                t_inf0 = time.perf_counter()
                inputs = processor.apply_transcription_request(
                    str(audio_path), language="ar"
                ).to(model.device, dtype=model.dtype)
                with torch.inference_mode():
                    outputs = model.generate(**inputs)
                text = processor.decode(
                    outputs, skip_special_tokens=True, audio_chunk_index=inputs["audio_chunk_index"]
                )[0]
                inf_sec = time.perf_counter() - t_inf0
                del model, processor, inputs, outputs
            else:
                from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor, pipeline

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
                entry["load_sec"] = round(time.perf_counter() - t_load0, 2)

                t_inf0 = time.perf_counter()
                gen_kwargs = {"language": "arabic", "task": "transcribe"} if "whisper" in model_id.lower() else {}
                out = asr_pipe(str(audio_path), generate_kwargs=gen_kwargs)
                text = out["text"].strip()
                inf_sec = time.perf_counter() - t_inf0
                del asr_pipe, model, processor

            rtf = inf_sec / max(0.01, duration_sec)
            entry.update(
                {
                    "inference_sec": round(inf_sec, 3),
                    "rtf": round(rtf, 4),
                    "peak_vram_gb": get_peak_vram_gb(),
                    "transcript": text,
                    "wer_normalized": arabic_wer(reference_arabic, text, normalized=True),
                    "cer_normalized": arabic_cer(reference_arabic, text, normalized=True),
                    "streaming_assessment": classify_streaming_feasibility(rtf, min(inf_sec, 5.0 * rtf + 0.5)),
                }
            )
        except Exception as exc:
            entry["status"] = "error"
            entry["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            clear_gpu_memory()
        results.append(entry)

    return results


def benchmark_mt_models(
    kb_dir: Path,
    dataset: dict[str, Any],
    models: list[dict[str, Any]],
    max_segments: int = 8,
) -> list[dict[str, Any]]:
    """
    Benchmarks open-weight Arabic -> English & Bengali translation models
    WITH vs WITHOUT Stage 2 selective Islamic KB retrieval.
    """
    import torch

    retriever = IslamicKBRetriever(kb_dir)
    segments = dataset["text_translation_segments"][:max_segments]
    device = "cuda" if torch.cuda.is_available() else "cpu"
    results: list[dict[str, Any]] = []

    for spec in models:
        model_id = spec["model_id"]
        quant = spec.get("quant", "4bit")
        clear_gpu_memory()
        reset_peak_vram()

        model_report: dict[str, Any] = {
            "model_id": model_id,
            "quant": quant,
            "device": device,
            "status": "ok",
            "modes": {},
        }
        try:
            t_load0 = time.perf_counter()
            if "nllb" in model_id.lower():
                from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

                tokenizer = AutoTokenizer.from_pretrained(model_id, src_lang="arb_Arab")
                model = AutoModelForSeq2SeqLM.from_pretrained(
                    model_id,
                    torch_dtype=torch.float16 if device == "cuda" else torch.float32,
                ).to(device)
                model_report["load_sec"] = round(time.perf_counter() - t_load0, 2)

                for lang_code, nllb_code in (("en", "eng_Latn"), ("bn", "ben_Beng")):
                    mode_key = f"baseline_{lang_code}"
                    seg_outs = []
                    for seg in segments:
                        t0 = time.perf_counter()
                        inputs = tokenizer(seg["arabic"], return_tensors="pt").to(device)
                        with torch.inference_mode():
                            gen = model.generate(
                                **inputs,
                                forced_bos_token_id=tokenizer.convert_tokens_to_ids(nllb_code),
                                max_new_tokens=220,
                            )
                        out_text = tokenizer.batch_decode(gen, skip_special_tokens=True)[0].strip()
                        lat = time.perf_counter() - t0
                        term_eval = terminology_recall(out_text, seg[f"must_include_{lang_code}"])
                        anomalies = detect_translation_anomalies(seg["arabic"], out_text, lang_code)
                        seg_outs.append(
                            {
                                "id": seg["id"],
                                "latency_sec": round(lat, 3),
                                "output": out_text,
                                "term_recall": term_eval["recall"],
                                "missed_terms": term_eval["missed"],
                                "anomalies": anomalies,
                            }
                        )
                    model_report["modes"][mode_key] = _summarize_mt_runs(seg_outs)
                del model, tokenizer
            else:
                from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

                tokenizer = AutoTokenizer.from_pretrained(model_id)
                load_kwargs: dict[str, Any] = {"device_map": "auto" if device == "cuda" else None}
                if device == "cuda" and quant == "4bit":
                    load_kwargs["quantization_config"] = BitsAndBytesConfig(
                        load_in_4bit=True,
                        bnb_4bit_quant_type="nf4",
                        bnb_4bit_compute_dtype=torch.float16,
                        bnb_4bit_use_double_quant=True,
                    )
                elif device == "cuda" and quant == "8bit":
                    load_kwargs["quantization_config"] = BitsAndBytesConfig(load_in_8bit=True)
                else:
                    load_kwargs["torch_dtype"] = torch.float16 if device == "cuda" else torch.float32

                model = AutoModelForCausalLM.from_pretrained(model_id, **load_kwargs)
                model_report["load_sec"] = round(time.perf_counter() - t_load0, 2)

                for use_kb in (False, True):
                    for lang_code, lang_name in (("en", "English"), ("bn", "Bengali (Bangla)")):
                        mode_key = f"{'kb_grounded' if use_kb else 'baseline'}_{lang_code}"
                        seg_outs = []
                        prior_context = ""
                        for seg in segments:
                            kb_hint = (
                                retriever.format_compact_context(seg["arabic"], target_lang=lang_code, top_k=6)
                                if use_kb
                                else ""
                            )
                            sys_prompt = (
                                f"You are a faithful simultaneous translator of classical Arabic Islamic lectures into {lang_name}. "
                                "Translate strictly what the speaker said. Do not add commentary or invent verse/hadith numbers. "
                                "Output ONLY the final translation text."
                            )
                            user_parts = []
                            if kb_hint:
                                user_parts.append(kb_hint)
                            if prior_context:
                                user_parts.append(f"Previous translated sentence (context only): {prior_context}")
                            user_parts.append(f"Translate this Arabic segment into {lang_name}:\n{seg['arabic']}")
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
                            t0 = time.perf_counter()
                            with torch.inference_mode():
                                gen = model.generate(
                                    **inputs,
                                    max_new_tokens=220,
                                    do_sample=False,
                                    pad_token_id=tokenizer.eos_token_id,
                                )
                            new_tokens = gen[0][inputs["input_ids"].shape[1]:]
                            out_text = tokenizer.decode(new_tokens, skip_special_tokens=True).strip()
                            lat = time.perf_counter() - t0
                            tps = len(new_tokens) / max(0.001, lat)
                            prior_context = out_text[-220:]

                            term_eval = terminology_recall(out_text, seg[f"must_include_{lang_code}"])
                            anomalies = detect_translation_anomalies(seg["arabic"], out_text, lang_code)
                            seg_outs.append(
                                {
                                    "id": seg["id"],
                                    "latency_sec": round(lat, 3),
                                    "tokens_per_sec": round(tps, 1),
                                    "output": out_text,
                                    "term_recall": term_eval["recall"],
                                    "missed_terms": term_eval["missed"],
                                    "anomalies": anomalies,
                                }
                            )
                        model_report["modes"][mode_key] = _summarize_mt_runs(seg_outs)
                del model, tokenizer

            model_report["peak_vram_gb"] = get_peak_vram_gb()
        except Exception as exc:
            model_report["status"] = "error"
            model_report["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            clear_gpu_memory()

        results.append(model_report)

    return results


def _summarize_mt_runs(seg_outs: list[dict[str, Any]]) -> dict[str, Any]:
    n = max(1, len(seg_outs))
    avg_lat = sum(x["latency_sec"] for x in seg_outs) / n
    avg_recall = sum(x["term_recall"] for x in seg_outs) / n
    anomaly_count = sum(1 for x in seg_outs if x["anomalies"])
    return {
        "avg_latency_sec": round(avg_lat, 3),
        "avg_term_recall": round(avg_recall, 4),
        "segments_with_anomalies": anomaly_count,
        "segments": seg_outs,
    }


def benchmark_seamless_m4t_v2(audio_path: Path, out_dir: Path) -> dict[str, Any]:
    """Benchmarks facebook/seamless-m4t-v2-large S2ST (Arabic -> English & Bengali speech)."""
    import torch
    import soundfile as sf

    clear_gpu_memory()
    reset_peak_vram()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    model_id = "facebook/seamless-m4t-v2-large"
    report: dict[str, Any] = {
        "model_id": model_id,
        "license": "CC BY-NC 4.0 (Non-Commercial)",
        "device": device,
        "status": "ok",
        "targets": {},
    }
    try:
        from transformers import AutoProcessor, SeamlessM4Tv2Model

        audio_data, sr = sf.read(str(audio_path), dtype="float32")
        if audio_data.ndim > 1:
            audio_data = audio_data.mean(axis=1)
        # Process a 12-second chunk to keep VRAM bounded on 15 GB T4 and test chunked feasibility
        chunk_sec = min(12.0, len(audio_data) / sr)
        chunk = audio_data[: int(chunk_sec * sr)]

        t_load0 = time.perf_counter()
        processor = AutoProcessor.from_pretrained(model_id)
        model = SeamlessM4Tv2Model.from_pretrained(model_id, torch_dtype=dtype).to(device)
        report["load_sec"] = round(time.perf_counter() - t_load0, 2)
        out_sr = model.config.sampling_rate

        out_dir.mkdir(parents=True, exist_ok=True)
        for lang_key, tgt_code in (("en", "eng"), ("bn", "ben")):
            t0 = time.perf_counter()
            audio_inputs = processor(audios=chunk, sampling_rate=sr, return_tensors="pt").to(device)
            if dtype == torch.float16 and "input_features" in audio_inputs:
                audio_inputs["input_features"] = audio_inputs["input_features"].to(dtype)
            with torch.inference_mode():
                out_audio = model.generate(**audio_inputs, tgt_lang=tgt_code)[0].cpu().numpy().squeeze()
            inf_sec = time.perf_counter() - t0
            wav_path = out_dir / f"seamless_m4t_v2_{lang_key}.wav"
            sf.write(str(wav_path), out_audio, out_sr)
            out_dur = len(out_audio) / out_sr
            rtf = inf_sec / max(0.01, chunk_sec)
            report["targets"][lang_key] = {
                "tgt_lang_code": tgt_code,
                "input_chunk_sec": round(chunk_sec, 2),
                "output_duration_sec": round(out_dur, 2),
                "inference_sec": round(inf_sec, 3),
                "rtf": round(rtf, 4),
                "wav_path": str(wav_path),
                "streaming_assessment": classify_streaming_feasibility(rtf, inf_sec, chunk_sec),
            }

        report["peak_vram_gb"] = get_peak_vram_gb()
        del model, processor
    except Exception as exc:
        report["status"] = "error"
        report["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        clear_gpu_memory()

    return report


def benchmark_piper_cpu_tts(dataset: dict[str, Any], out_dir: Path) -> dict[str, Any]:
    """Benchmarks MIT-licensed Piper ONNX TTS on CPU for both bn_BD and en_US."""
    out_dir.mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {"engine": "piper-onnx-cpu", "license": "MIT", "status": "ok", "voices": {}}
    try:
        from huggingface_hub import hf_hub_download
        from piper.voice import PiperVoice
        import wave
    except Exception as exc:
        report["status"] = "skipped"
        report["error"] = f"Missing dependency ({exc}); install piper-tts huggingface_hub"
        return report

    voice_specs = {
        "bn_BD": ("rhasspy/piper-voices", "bn/bn_BD/google/medium/bn_BD-google-medium.onnx"),
        "en_US": ("rhasspy/piper-voices", "en/en_US/ryan/medium/en_US-ryan-medium.onnx"),
    }
    for key, (repo, rel_onnx) in voice_specs.items():
        lang_key = "bn" if key.startswith("bn") else "en"
        try:
            t_dl0 = time.perf_counter()
            onnx_path = hf_hub_download(repo, rel_onnx)
            cfg_path = hf_hub_download(repo, rel_onnx + ".json")
            voice = PiperVoice.load(onnx_path, config_path=cfg_path)
            load_sec = time.perf_counter() - t_dl0

            samples = []
            for idx, text in enumerate(dataset["tts_pronunciation_suite"][lang_key]):
                wav_path = out_dir / f"piper_{key}_{idx+1}.wav"
                t0 = time.perf_counter()
                with wave.open(str(wav_path), "wb") as wf:
                    voice.synthesize_wav(text, wf)
                synth_sec = time.perf_counter() - t0
                with wave.open(str(wav_path), "rb") as wf:
                    dur_sec = wf.getnframes() / float(wf.getframerate())
                samples.append(
                    {
                        "text": text,
                        "synth_sec": round(synth_sec, 3),
                        "audio_sec": round(dur_sec, 2),
                        "rtf": round(synth_sec / max(0.01, dur_sec), 4),
                        "wav_path": str(wav_path),
                    }
                )
            report["voices"][key] = {
                "repo": f"{repo}/{rel_onnx}",
                "load_sec": round(load_sec, 2),
                "avg_rtf": round(sum(s["rtf"] for s in samples) / max(1, len(samples)), 4),
                "samples": samples,
            }
        except Exception as exc:
            report["voices"][key] = {"status": "error", "error": f"{type(exc).__name__}: {exc}"}

    return report


def save_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="DarsVoice AI Lab Benchmark Runner")
    parser.add_argument("--mode", choices=["cpu-local", "colab-t4"], default="cpu-local")
    parser.add_argument("--out-dir", default=str(ROOT_DIR / "test-artifacts" / "lab_results"))
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    results_path = out_dir / f"benchmark_{args.mode}.json"

    dataset = json.loads((RESEARCH_DIR / "benchmark_dataset.json").read_text(encoding="utf-8"))
    results: dict[str, Any] = (
        json.loads(results_path.read_text(encoding="utf-8"))
        if results_path.exists() and not args.force
        else {}
    )

    results["hardware"] = collect_hardware_snapshot()
    results["kb_retrieval"] = benchmark_kb_retrieval(ROOT_DIR / "knowledge-base", dataset)
    save_json(results_path, results)
    print("Saved hardware + Stage 2 KB retrieval benchmark:", results["kb_retrieval"]["avg_lookup_ms"], "ms avg")

    if args.mode == "cpu-local":
        results["piper_cpu_tts"] = benchmark_piper_cpu_tts(dataset, out_dir / "tts_wavs")
        save_json(results_path, results)
        print("Saved CPU-local benchmark to", results_path)
        return

    # Colab T4 sequential GPU campaign (strictly 1 model in VRAM at a time)
    audio_30s = ROOT_DIR / dataset["audio_sources"][0]["local_path"]
    ref_ar = dataset["audio_sources"][0]["reference_arabic"]

    if "asr" not in results or args.force:
        results["asr"] = benchmark_asr_models(
            audio_30s,
            ref_ar,
            models=[
                "CohereLabs/cohere-transcribe-2.0-nano",
                "openai/whisper-large-v3-turbo",
                "openai/whisper-large-v3",
            ],
        )
        save_json(results_path, results)

    if "mt" not in results or args.force:
        results["mt"] = benchmark_mt_models(
            ROOT_DIR / "knowledge-base",
            dataset,
            models=[
                {"model_id": "facebook/nllb-200-distilled-600M", "quant": "fp16"},
                {"model_id": "Qwen/Qwen3-4B", "quant": "4bit"},
                {"model_id": "Qwen/Qwen3-8B", "quant": "4bit"},
            ],
            max_segments=8,
        )
        save_json(results_path, results)

    if "seamless_m4t_v2" not in results or args.force:
        results["seamless_m4t_v2"] = benchmark_seamless_m4t_v2(audio_30s, out_dir / "s2st_wavs")
        save_json(results_path, results)

    if "piper_cpu_tts" not in results or args.force:
        results["piper_cpu_tts"] = benchmark_piper_cpu_tts(dataset, out_dir / "tts_wavs")
        save_json(results_path, results)

    print("Colab T4 benchmark complete:", results_path)


if __name__ == "__main__":
    main()
