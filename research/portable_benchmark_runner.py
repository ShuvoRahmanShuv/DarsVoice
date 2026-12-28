"""
DarsVoice Portable Multi-Provider Benchmark Runner (Stage 3 Research Infrastructure).

Runs DarsVoice's prioritized Arabic ASR, Stage 2 Islamic KB retrieval, Qwen3 4-bit
Arabic->EN/BN translation, SeamlessM4T v2 comparison, Bangladeshi/English TTS, and
long-duration chunking experiments sequentially across independent free GPU providers
(Kaggle, Colab, Modal, Hugging Face ZeroGPU, Lightning AI, or Local CPU).

Key guarantees:
- Auto-detects execution environment via research/providers/.
- Saves complete metadata after EVERY completed task (model config, random seed,
  software versions, GPU utilization, load time, inference speed, peak VRAM, results).
- Releases GPU memory after EVERY task so a single 15 GB T4 never OOMs.
- Supports portable cross-provider checkpoint bundles (`--export-bundle` / `--import-bundle`)
  without assuming shared filesystems or shared GPU memory.
- Strictly refuses to bundle `.env` or any file matching secret/API-key patterns.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import random
import re
import shutil
import sys
import time
import zipfile
from pathlib import Path
from typing import Any

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
if str(RESEARCH_DIR) not in sys.path:
    sys.path.insert(0, str(RESEARCH_DIR))

from benchmark_runner import (
    benchmark_asr_models,
    benchmark_kb_retrieval,
    benchmark_mt_models,
    benchmark_piper_cpu_tts,
    benchmark_seamless_m4t_v2,
    collect_hardware_snapshot,
)
from wave2_benchmark import (
    benchmark_qwen3_8b_wave2,
    benchmark_tts_wave2,
    benchmark_whisper_turbo_5min,
)
from wave3_benchmark import (
    benchmark_wave3a_alt_mt_models,
    benchmark_wave3a_qwen3_llamacpp,
    benchmark_wave3b_vad_whisper,
    benchmark_wave3c_pronunciation_tts,
    benchmark_wave3d_realtime_e2e,
)
from providers import ProviderAdapter, detect_provider, sample_gpu_utilization

# Strict ordered priorities: lightweight CPU & T4-compatible 4-bit tasks FIRST;
# larger 8B/heavy tasks ONLY after 4-bit T4 baseline evidence is recorded.
ORDERED_TASKS: list[str] = [
    "kb_retrieval",
    "tts_piper_cpu",
    "asr_cohere_nano",
    "asr_whisper_turbo",
    "mt_qwen3_4b_4bit",
    "mt_qwen3_8b_4bit",
    "s2st_seamless_m4t_v2",
    "long_duration_5m",
]

TASK_MODEL_CONFIGS: dict[str, dict[str, Any]] = {
    "kb_retrieval": {"engine": "IslamicKBRetriever", "kb_dir": "knowledge-base", "top_k": 6, "gpu_required": False},
    "tts_piper_cpu": {
        "engine": "piper-onnx-cpu",
        "voices": [
            "rhasspy/piper-voices:bn/bn_BD/google/medium/bn_BD-google-medium.onnx",
            "rhasspy/piper-voices:en/en_US/ryan/medium/en_US-ryan-medium.onnx",
        ],
        "license": "MIT",
        "gpu_required": False,
    },
    "asr_cohere_nano": {
        "model_id": "CohereLabs/cohere-transcribe-2.0-nano",
        "dtype": "fp16",
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "asr_whisper_turbo": {
        "model_id": "openai/whisper-large-v3-turbo",
        "dtype": "fp16",
        "license": "MIT",
        "gpu_required": True,
    },
    "mt_qwen3_4b_4bit": {
        "model_id": "Qwen/Qwen3-4B",
        "quant": "nf4_4bit",
        "enable_thinking": False,
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "mt_qwen3_8b_4bit": {
        "model_id": "Qwen/Qwen3-8B",
        "quant": "nf4_4bit",
        "enable_thinking": False,
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "s2st_seamless_m4t_v2": {
        "model_id": "facebook/seamless-m4t-v2-large",
        "dtype": "fp16",
        "chunk_sec": 12.0,
        "license": "CC-BY-NC-4.0 (research-only)",
        "gpu_required": True,
    },
    "long_duration_5m": {
        "model_id": "CohereLabs/cohere-transcribe-2.0-nano",
        "chunk_sec": 6.0,
        "duration_sec": 300.0,
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "mt_qwen3_8b_4bit_wave2": {
        "model_id": "Qwen/Qwen3-8B",
        "quant": "nf4_4bit_fp16_compute",
        "batch_size": 1,
        "kb_top_k": 10,
        "enable_thinking": False,
        "max_new_tokens": 384,
        "decoding_configs": ["config_a_greedy_rp108", "config_b_lowtemp_rp112_ngram4"],
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "asr_whisper_turbo_5min": {
        "model_id": "openai/whisper-large-v3-turbo",
        "dtype": "fp16",
        "duration_sec": 300.0,
        "chunk_modes": ["15s+1s_overlap", "30s+1s_overlap"],
        "license": "MIT",
        "gpu_required": True,
    },
    "tts_wave2_eval": {
        "engine": "piper-onnx-cpu + coqui-vits-cpu",
        "voices": [
            "rhasspy/piper-voices:bn_BD-google-medium (CC BY-SA 4.0 + CMU)",
            "rhasspy/piper-voices:en_US-ryan-medium (CC BY-NC-SA 4.0 — NC FLAGGED)",
            "rhasspy/piper-voices:en_US-joe-medium (CC0 Public Domain)",
            "EMTIAZZ/bangladeshi-bangla-tts-vits (Apache-2.0)",
        ],
        "gpu_required": False,
    },
    "wave3a_qwen3_llamacpp": {
        "engine": "llama.cpp CUDA",
        "model_repo": "Qwen/Qwen3-8B-GGUF",
        "quants": ["Q4_K_M", "Q5_K_M"],
        "tests": ["faster_inference", "ar_en_bn_cascade", "protected_terminology_safety_gates"],
        "license": "Apache-2.0",
        "gpu_required": True,
    },
    "wave3a_alt_mt_models": {
        "models": [
            "google/madlad400-3b-mt (Apache-2.0)",
            "facebook/m2m100_1.2B (MIT)",
            "Helsinki-NLP/opus-mt-ar-en + shhossain/opus-mt-en-to-bn (Apache-2.0)",
        ],
        "gpu_required": True,
    },
    "wave3b_vad_whisper_long": {
        "vad": "snakers4/silero-vad (MIT)",
        "asr": "openai/whisper-large-v3-turbo (MIT)",
        "modes": ["vad_recorded_20_28s", "vad_live_5_9s", "silence_hallucination_gate", "1h_continuity"],
        "gpu_required": True,
    },
    "wave3c_pronunciation_tts": {
        "engines": [
            "Piper en_US-joe-medium (MIT + CC0)",
            "hexgrad/Kokoro-82M (Apache-2.0, inline IPA)",
            "Piper bn_BD-google-medium spk0 (MIT + CC BY-SA 4.0/CMU)",
        ],
        "gpu_required": False,
    },
    "wave3d_realtime_e2e": {
        "pipeline": "Silero VAD -> Whisper Turbo -> Stage 2 KB -> llama.cpp Qwen3-8B -> Safety Gate -> Pronunciation Engine -> Piper TTS -> Scheduler",
        "duration_sec": 60.0,
        "gpu_required": True,
    },
}

FORBIDDEN_BUNDLE_FILENAMES = {
    ".env",
    ".env.local",
    ".env.production",
    "kaggle.json",
    "credentials.json",
    "token.json",
    ".modal.toml",
}
FORBIDDEN_BUNDLE_EXTENSIONS = {".key", ".pem", ".p12", ".pfx"}
SECRET_CONTENT_PATTERNS = [
    re.compile(r"GEMINI_API_KEY\s*=\s*\S+"),
    re.compile(r"NVIDIA_API_KEY\s*=\s*\S+"),
    re.compile(r"HF_TOKEN\s*=\s*\S+"),
    re.compile(r"\bAIza[0-9A-Za-z_\-]{25,}\b"),
    re.compile(r"\bAQ\.[0-9A-Za-z_\-]{25,}\b"),
    re.compile(r"\bnvapi-[0-9A-Za-z_\-]{20,}\b"),
    re.compile(r"\bhf_[0-9A-Za-z]{20,}\b"),
]


def set_deterministic_seed(seed: int) -> None:
    random.seed(seed)
    os.environ["PYTHONHASHSEED"] = str(seed)
    try:
        import numpy as np

        np.random.seed(seed)
    except Exception:
        pass
    try:
        import torch

        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
    except Exception:
        pass


def is_secret_file(path: Path) -> tuple[bool, str]:
    """Returns (True, reason) if a file looks like credentials or contains API keys."""
    name_lower = path.name.lower()
    if name_lower in FORBIDDEN_BUNDLE_FILENAMES or name_lower.startswith(".env."):
        return True, f"forbidden filename ({path.name})"
    if path.suffix.lower() in FORBIDDEN_BUNDLE_EXTENSIONS:
        return True, f"forbidden key extension ({path.suffix})"
    if path.suffix.lower() in {".json", ".txt", ".md", ".log", ".yaml", ".yml", ".toml", ".cfg", ".ini"}:
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in SECRET_CONTENT_PATTERNS:
                if pat.search(text):
                    return True, f"secret token pattern matched in {path.name}"
        except Exception:
            pass
    return False, ""


def load_checkpoint_state(state_path: Path) -> dict[str, Any]:
    if state_path.exists():
        return json.loads(state_path.read_text(encoding="utf-8"))
    return {
        "schema_version": "1.0.0",
        "project": "DarsVoice",
        "created_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "completed_tasks": {},
        "runs": [],
    }


def save_checkpoint_state(state_path: Path, state: dict[str, Any]) -> None:
    state["updated_utc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def export_checkpoint_bundle(checkpoint_dir: Path, artifacts_dir: Path, bundle_zip: Path) -> dict[str, Any]:
    """
    Exports portable JSON checkpoints & WAV outputs into a clean zip archive for
    cross-provider handoff, strictly excluding secrets and multi-GB model weights.
    """
    bundle_zip.parent.mkdir(parents=True, exist_ok=True)
    included: list[str] = []
    skipped_secrets: list[dict[str, str]] = []
    manifest_hashes: dict[str, str] = {}

    with zipfile.ZipFile(bundle_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for label, folder in (("checkpoints", checkpoint_dir), ("artifacts", artifacts_dir)):
            if not folder.exists():
                continue
            for file_path in sorted(folder.rglob("*")):
                if not file_path.is_file():
                    continue
                # Never bundle multi-GB model weights
                if file_path.suffix.lower() in {".safetensors", ".bin", ".pth", ".pt", ".gguf", ".onnx"}:
                    continue
                is_sec, reason = is_secret_file(file_path)
                if is_sec:
                    skipped_secrets.append({"file": str(file_path.name), "reason": reason})
                    continue
                arcname = f"{label}/{file_path.relative_to(folder).as_posix()}"
                zf.write(file_path, arcname=arcname)
                included.append(arcname)
                manifest_hashes[arcname] = hashlib.sha256(file_path.read_bytes()).hexdigest()[:16]

        manifest = {
            "schema_version": "1.0.0",
            "exported_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "included_files": included,
            "sha256_prefix": manifest_hashes,
            "excluded_secret_files_count": len(skipped_secrets),
        }
        zf.writestr("bundle_manifest.json", json.dumps(manifest, indent=2))

    return {
        "bundle_path": str(bundle_zip),
        "included_count": len(included),
        "excluded_secrets": skipped_secrets,
    }


def import_checkpoint_bundle(bundle_zip: Path, checkpoint_dir: Path, artifacts_dir: Path) -> dict[str, Any]:
    """Imports a portable checkpoint zip from a previous provider cleanly with path-traversal guard."""
    if not bundle_zip.exists():
        raise FileNotFoundError(f"Checkpoint bundle not found: {bundle_zip}")

    checkpoint_dir.mkdir(parents=True, exist_ok=True)
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    restored: list[str] = []

    with zipfile.ZipFile(bundle_zip, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            norm = Path(member.filename)
            if norm.is_absolute() or ".." in norm.parts:
                raise ValueError(f"Unsafe path in bundle: {member.filename}")
            if member.filename == "bundle_manifest.json":
                continue
            parts = norm.parts
            if len(parts) < 2 or parts[0] not in ("checkpoints", "artifacts"):
                continue
            base = checkpoint_dir if parts[0] == "checkpoints" else artifacts_dir
            target = base.joinpath(*parts[1:])
            target.parent.mkdir(parents=True, exist_ok=True)
            data = zf.read(member)
            # Re-verify no secret file sneaks in on import
            if target.name.lower() in FORBIDDEN_BUNDLE_FILENAMES or target.suffix.lower() in FORBIDDEN_BUNDLE_EXTENSIONS:
                continue
            target.write_bytes(data)
            restored.append(member.filename)

    return {"bundle_path": str(bundle_zip), "restored_count": len(restored), "restored_files": restored}


def execute_single_task(
    task_name: str,
    adapter: ProviderAdapter,
    dataset: dict[str, Any],
    artifacts_dir: Path,
    seed: int,
) -> dict[str, Any]:
    """Dispatches one atomic benchmark task and wraps it with full telemetry."""
    set_deterministic_seed(seed)
    gpu_before = sample_gpu_utilization()
    t0 = time.perf_counter()

    if task_name == "kb_retrieval":
        payload = benchmark_kb_retrieval(ROOT_DIR / "knowledge-base", dataset)
        metrics_summary = {
            "model_loading_sec": round(payload["index_load_ms"] / 1000.0, 4),
            "inference_speed": f"{payload['avg_lookup_ms']} ms/segment",
            "peak_vram_gb": 0.0,
        }
    elif task_name == "tts_piper_cpu":
        payload = benchmark_piper_cpu_tts(dataset, artifacts_dir / "tts_wavs")
        metrics_summary = {
            "model_loading_sec": None,
            "inference_speed": {k: v.get("avg_rtf") for k, v in payload.get("voices", {}).items() if isinstance(v, dict)},
            "peak_vram_gb": 0.0,
        }
    elif task_name == "asr_cohere_nano":
        audio_30s = ROOT_DIR / dataset["audio_sources"][0]["local_path"]
        ref_ar = dataset["audio_sources"][0]["reference_arabic"]
        runs = benchmark_asr_models(audio_30s, ref_ar, ["CohereLabs/cohere-transcribe-2.0-nano"])
        payload = runs[0]
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": f"RTF={payload.get('rtf')}",
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "asr_whisper_turbo":
        audio_30s = ROOT_DIR / dataset["audio_sources"][0]["local_path"]
        ref_ar = dataset["audio_sources"][0]["reference_arabic"]
        runs = benchmark_asr_models(audio_30s, ref_ar, ["openai/whisper-large-v3-turbo"])
        payload = runs[0]
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": f"RTF={payload.get('rtf')}",
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "mt_qwen3_4b_4bit":
        runs = benchmark_mt_models(
            ROOT_DIR / "knowledge-base",
            dataset,
            [{"model_id": "Qwen/Qwen3-4B", "quant": "4bit"}],
            max_segments=8,
        )
        payload = runs[0]
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {k: v.get("avg_latency_sec") for k, v in payload.get("modes", {}).items()},
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "mt_qwen3_8b_4bit":
        runs = benchmark_mt_models(
            ROOT_DIR / "knowledge-base",
            dataset,
            [{"model_id": "Qwen/Qwen3-8B", "quant": "4bit"}],
            max_segments=8,
        )
        payload = runs[0]
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {k: v.get("avg_latency_sec") for k, v in payload.get("modes", {}).items()},
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "s2st_seamless_m4t_v2":
        audio_30s = ROOT_DIR / dataset["audio_sources"][0]["local_path"]
        payload = benchmark_seamless_m4t_v2(audio_30s, artifacts_dir / "s2st_wavs")
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {k: v.get("rtf") for k, v in payload.get("targets", {}).items()},
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "long_duration_5m":
        payload = _run_long_duration_5m_cohere(artifacts_dir)
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": f"RTF={payload.get('overall_rtf')}",
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "mt_qwen3_8b_4bit_wave2":
        payload = benchmark_qwen3_8b_wave2(ROOT_DIR / "knowledge-base", dataset, top_k=10, max_new_tokens=384)
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {
                cfg: {lc: lv.get("avg_tokens_per_sec") for lc, lv in cv.get("languages", {}).items()}
                for cfg, cv in payload.get("configs", {}).items()
            },
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "asr_whisper_turbo_5min":
        wav_5m = ROOT_DIR / "test-artifacts" / "wave2" / "sheikh_badr_01_5min.wav"
        ref_5m = RESEARCH_DIR / "sheikh_badr_01_5min_reference.json"
        payload = benchmark_whisper_turbo_5min(wav_5m, ref_5m)
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {mk: f"RTF={mv.get('rtf')}" for mk, mv in payload.get("modes", {}).items()},
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "tts_wave2_eval":
        payload = benchmark_tts_wave2(artifacts_dir / "tts_wave2_wavs")
        metrics_summary = {
            "model_loading_sec": {
                k: v.get("load_sec") for k, v in payload.get("voices", {}).items() if isinstance(v, dict)
            },
            "inference_speed": {
                k: f"RTF={v.get('avg_rtf')}" for k, v in payload.get("voices", {}).items() if isinstance(v, dict)
            },
            "peak_vram_gb": 0.0,
        }
    elif task_name == "wave3a_qwen3_llamacpp":
        payload = benchmark_wave3a_qwen3_llamacpp(ROOT_DIR / "knowledge-base", dataset, artifacts_dir.parent)
        metrics_summary = {
            "model_loading_sec": {k: v.get("load_sec") for k, v in payload.get("quant_benchmarks", {}).items()},
            "inference_speed": {
                k: {lc: lv.get("avg_tokens_per_sec") for lc, lv in v.get("languages", {}).items()}
                for k, v in payload.get("quant_benchmarks", {}).items()
            },
            "peak_vram_gb": max(
                [v.get("peak_vram_gb") or 0.0 for v in payload.get("quant_benchmarks", {}).values()] or [0.0]
            ),
        }
    elif task_name == "wave3a_alt_mt_models":
        pivots = None
        q3_art = artifacts_dir / "task_wave3a_qwen3_llamacpp.json"
        if q3_art.exists():
            try:
                pivots = json.loads(q3_art.read_text(encoding="utf-8")).get("experiment_results", {}).get("qwen3_en_pivots")
            except Exception:
                pivots = None
        payload = benchmark_wave3a_alt_mt_models(dataset, qwen3_en_pivots=pivots)
        metrics_summary = {
            "model_loading_sec": {k: v.get("load_sec") for k, v in payload.get("models", {}).items()},
            "inference_speed": {
                k: {mk: mv.get("avg_latency_sec") for mk, mv in v.get("modes", {}).items()}
                for k, v in payload.get("models", {}).items()
            },
            "peak_vram_gb": max(
                [v.get("peak_vram_gb") or 0.0 for v in payload.get("models", {}).values()] or [0.0]
            ),
        }
    elif task_name == "wave3b_vad_whisper_long":
        wav_5m = ROOT_DIR / "test-artifacts" / "wave2" / "sheikh_badr_01_5min.wav"
        ref_5m = RESEARCH_DIR / "sheikh_badr_01_5min_reference.json"
        payload = benchmark_wave3b_vad_whisper(wav_5m, ref_5m, run_1hour_continuity=True)
        metrics_summary = {
            "model_loading_sec": payload.get("load_sec"),
            "inference_speed": {mk: f"RTF={mv.get('rtf')}" for mk, mv in payload.get("modes", {}).items()},
            "peak_vram_gb": payload.get("peak_vram_gb"),
        }
    elif task_name == "wave3c_pronunciation_tts":
        payload = benchmark_wave3c_pronunciation_tts(artifacts_dir / "wave3_tts_wavs")
        metrics_summary = {
            "model_loading_sec": {k: v.get("load_sec") for k, v in payload.get("engines", {}).items() if isinstance(v, dict)},
            "inference_speed": "CPU before/after pairs",
            "peak_vram_gb": 0.0,
        }
    elif task_name == "wave3d_realtime_e2e":
        wav_5m = ROOT_DIR / "test-artifacts" / "wave2" / "sheikh_badr_01_5min.wav"
        payload = benchmark_wave3d_realtime_e2e(
            wav_5m, ROOT_DIR / "knowledge-base", artifacts_dir.parent, artifacts_dir / "wave3_e2e_wavs", stream_duration_sec=60.0
        )
        metrics_summary = {
            "model_loading_sec": None,
            "inference_speed": {
                lc: f"first_audio={lv.get('first_translated_audio_latency_sec')}s rtf={lv.get('sustained_pipeline_rtf')}"
                for lc, lv in payload.get("languages", {}).items()
            },
            "peak_vram_gb": max(payload.get("asr_peak_vram_gb") or 0.0, payload.get("mt_peak_vram_gb") or 0.0),
        }
    else:
        raise ValueError(f"Unknown task: {task_name}")

    runtime_sec = round(time.perf_counter() - t0, 3)
    gpu_after = sample_gpu_utilization()
    cleanup_note = adapter.post_task_cleanup()

    task_status = "completed"
    if isinstance(payload, dict) and payload.get("status") in ("error", "skipped"):
        task_status = payload["status"]

    return {
        "task": task_name,
        "status": task_status,
        "provider": adapter.name,
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "random_seed": seed,
        "model_config": TASK_MODEL_CONFIGS[task_name],
        "runtime_duration_sec": runtime_sec,
        "gpu_utilization_before": gpu_before,
        "gpu_utilization_after": gpu_after,
        **metrics_summary,
        "cleanup_note": cleanup_note,
        "experiment_results": payload,
    }


def _run_long_duration_5m_cohere(artifacts_dir: Path) -> dict[str, Any]:
    """5-minute (50 x 6s chunks) streaming stability & VRAM drift test on real Sheikh al-Badr audio."""
    import subprocess
    import torch
    import soundfile as sf
    from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

    wav_5m = artifacts_dir / "sheikh_badr_5min.wav"
    if not wav_5m.exists():
        wav_5m.parent.mkdir(parents=True, exist_ok=True)
        subprocess.check_call(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", "00:01:00", "-t", "300",
                "-i", "https://archive.org/download/ketab-eltawhid_Badr/01.mp3",
                "-ac", "1", "-ar", "16000", str(wav_5m),
            ]
        )

    audio, sr = sf.read(str(wav_5m), dtype="float32")
    chunk_samples = 6 * sr
    chunks = [audio[i : i + chunk_samples] for i in range(0, len(audio), chunk_samples) if len(audio[i : i + chunk_samples]) >= sr]

    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    model_id = "CohereLabs/cohere-transcribe-2.0-nano"

    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()

    t_load0 = time.perf_counter()
    proc = AutoProcessor.from_pretrained(model_id)
    mdl = AutoModelForSpeechSeq2Seq.from_pretrained(model_id, torch_dtype=dtype, device_map="auto" if device == "cuda" else None)
    load_sec = round(time.perf_counter() - t_load0, 2)

    chunk_times: list[float] = []
    vram_trace: list[float] = []
    t_total0 = time.perf_counter()
    for idx, ch in enumerate(chunks):
        t0 = time.perf_counter()
        inp = proc.apply_transcription_request(ch, sampling_rate=sr, language="ar").to(mdl.device, dtype=mdl.dtype)
        with torch.inference_mode():
            out = mdl.generate(**inp)
        _ = proc.decode(out, skip_special_tokens=True, audio_chunk_index=inp["audio_chunk_index"])[0]
        chunk_times.append(time.perf_counter() - t0)
        if idx % 10 == 0 and torch.cuda.is_available():
            vram_trace.append(round(torch.cuda.memory_allocated() / (1024**3), 3))

    total_sec = time.perf_counter() - t_total0
    total_audio_sec = len(audio) / sr
    peak_vram = round(torch.cuda.max_memory_allocated() / (1024**3), 3) if torch.cuda.is_available() else 0.0
    del mdl, proc
    return {
        "status": "ok",
        "model_id": model_id,
        "load_sec": load_sec,
        "total_audio_sec": round(total_audio_sec, 1),
        "chunks_processed": len(chunks),
        "total_compute_sec": round(total_sec, 2),
        "overall_rtf": round(total_sec / max(0.01, total_audio_sec), 4),
        "avg_chunk_latency_sec": round(sum(chunk_times) / max(1, len(chunk_times)), 3),
        "max_chunk_latency_sec": round(max(chunk_times), 3) if chunk_times else 0.0,
        "vram_trace_gb": vram_trace,
        "peak_vram_gb": peak_vram,
    }


def append_usage_ledger(
    ledger_path: Path,
    adapter: ProviderAdapter,
    hardware: dict[str, Any],
    executed_records: list[dict[str, Any]],
) -> None:
    if not ledger_path.exists():
        return
    ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
    total_sec = round(sum(r.get("runtime_duration_sec", 0.0) for r in executed_records), 3)
    entry = {
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "provider": adapter.name,
        "gpu": hardware.get("gpu", {}).get("name") if hardware.get("gpu") else "CPU",
        "tasks_executed": [r["task"] for r in executed_records],
        "statuses": {r["task"]: r["status"] for r in executed_records},
        "total_runtime_sec": total_sec,
    }
    ledger.setdefault("session_history", []).append(entry)
    if adapter.name in ledger.get("providers", {}):
        prov = ledger["providers"][adapter.name]
        if "runs_executed" in prov:
            prov["runs_executed"] = int(prov.get("runs_executed", 0)) + 1
        if "used_hours_this_period" in prov:
            prov["used_hours_this_period"] = round(float(prov.get("used_hours_this_period", 0.0)) + (total_sec / 3600.0), 4)
    ledger["last_updated_utc"] = entry["timestamp_utc"]
    ledger_path.write_text(json.dumps(ledger, indent=2, ensure_ascii=False), encoding="utf-8")


def run_portable_campaign(
    *,
    provider_override: str | None = None,
    tasks: list[str] | None = None,
    seed: int = 42,
    force: bool = False,
    import_bundle_path: Path | None = None,
    export_bundle_path: Path | None = None,
    work_dir_override: Path | None = None,
    update_ledger: bool = False,
) -> dict[str, Any]:
    adapter = detect_provider(override=provider_override)
    paths = adapter.get_paths(ROOT_DIR)
    if work_dir_override is not None:
        from providers import ProviderPaths

        paths = ProviderPaths(
            work_dir=work_dir_override,
            hf_cache_dir=work_dir_override / "hf_cache",
            checkpoint_dir=work_dir_override / "checkpoints",
            artifacts_dir=work_dir_override / "artifacts",
            persistent_storage_note="Custom work_dir override.",
        )

    adapter.configure_environment(paths)

    if import_bundle_path:
        import_checkpoint_bundle(import_bundle_path, paths.checkpoint_dir, paths.artifacts_dir)

    state_path = paths.checkpoint_dir / "checkpoint_state.json"
    state = load_checkpoint_state(state_path)
    hardware = collect_hardware_snapshot()
    dataset = json.loads((RESEARCH_DIR / "benchmark_dataset.json").read_text(encoding="utf-8"))

    target_tasks = tasks if tasks else list(ORDERED_TASKS)
    run_summary: list[dict[str, Any]] = []
    skipped_completed: list[str] = []
    blocked_preflight: list[dict[str, str]] = []

    for task_name in target_tasks:
        if task_name in state["completed_tasks"] and not force:
            skipped_completed.append(task_name)
            continue

        ok, reason = adapter.preflight_check(task_name, hardware, allow_paid=False)
        if not ok:
            blocked_preflight.append({"task": task_name, "reason": reason})
            continue

        record = execute_single_task(task_name, adapter, dataset, paths.artifacts_dir, seed)
        record["hardware_snapshot"] = {
            "gpu_name": hardware["gpu"]["name"] if hardware.get("gpu") else None,
            "vram_gb": hardware["gpu"]["vram_gb"] if hardware.get("gpu") else 0.0,
            "cuda_version": hardware["gpu"]["cuda_version"] if hardware.get("gpu") else None,
            "ram_gb": hardware.get("ram_gb"),
            "pytorch_version": hardware.get("packages", {}).get("torch"),
            "software_versions": hardware.get("packages", {}),
            "python": hardware.get("python"),
            "platform": hardware.get("platform"),
        }

        per_task_file = paths.artifacts_dir / f"task_{task_name}.json"
        per_task_file.parent.mkdir(parents=True, exist_ok=True)
        per_task_file.write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8")

        state["runs"].append(
            {
                "task": task_name,
                "provider": adapter.name,
                "status": record["status"],
                "timestamp_utc": record["timestamp_utc"],
                "runtime_duration_sec": record["runtime_duration_sec"],
                "artifact": per_task_file.name,
            }
        )
        if record["status"] == "completed":
            state["completed_tasks"][task_name] = {
                "provider": adapter.name,
                "completed_utc": record["timestamp_utc"],
                "random_seed": seed,
                "model_config": record["model_config"],
                "artifact": per_task_file.name,
            }

        save_checkpoint_state(state_path, state)
        run_summary.append(record)

    if update_ledger and run_summary:
        append_usage_ledger(RESEARCH_DIR / "provider_usage.json", adapter, hardware, run_summary)

    export_info = None
    if export_bundle_path:
        export_info = export_checkpoint_bundle(paths.checkpoint_dir, paths.artifacts_dir, export_bundle_path)

    return {
        "provider": adapter.name,
        "provider_display": adapter.display_name,
        "native_workflow": adapter.native_workflow,
        "hardware": hardware,
        "executed_count": len(run_summary),
        "executed_tasks": [r["task"] for r in run_summary],
        "skipped_completed": skipped_completed,
        "blocked_preflight": blocked_preflight,
        "checkpoint_state_path": str(state_path),
        "export_info": export_info,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="DarsVoice Portable Multi-Provider GPU Benchmark Runner")
    parser.add_argument("--provider", default=None, help="Override provider detection (kaggle|colab|modal|huggingface_zerogpu|lightning|local_cpu)")
    parser.add_argument("--tasks", default="kb_retrieval", help="Comma-separated tasks or 'all'")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--force", action="store_true", help="Re-run already completed tasks")
    parser.add_argument("--import-bundle", default=None, help="Path to portable checkpoint .zip from another provider")
    parser.add_argument("--export-bundle", default=None, help="Export portable checkpoint .zip after running")
    parser.add_argument("--update-usage-ledger", action="store_true", help="Append run summary to research/provider_usage.json")
    args = parser.parse_args()

    selected = ORDERED_TASKS if args.tasks.strip().lower() == "all" else [t.strip() for t in args.tasks.split(",") if t.strip()]
    summary = run_portable_campaign(
        provider_override=args.provider,
        tasks=selected,
        seed=args.seed,
        force=args.force,
        import_bundle_path=Path(args.import_bundle) if args.import_bundle else None,
        export_bundle_path=Path(args.export_bundle) if args.export_bundle else None,
        update_ledger=args.update_usage_ledger,
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
