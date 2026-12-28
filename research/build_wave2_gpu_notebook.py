"""
Generates a focused, portable, provider-independent notebook for DarsVoice WAVE 2:
  - Resumes from `test-artifacts/darsvoice_ckpt_gpu3.zip` (skips all 4 completed tasks)
  - Experiment 1 (`mt_qwen3_8b_4bit_wave2`):
      Qwen/Qwen3-8B NF4 4-bit (FP16 compute, batch_size=1, enable_thinking=False,
      Stage 2 KB top_k=10, 2 decoding configs, 384-token budget, TTFT via streamer)
  - Experiment 3 (`asr_whisper_turbo_5min`):
      openai/whisper-large-v3-turbo FP16 on 5-minute Sheikh al-Badr Lesson 01 audio
      (15s & 30s chunks with 1.0s overlap, timestamp preservation, dedup stitching, WER/CER)
  - Experiment 2 (`tts_wave2_eval`):
      Piper bn_BD-google-medium (CC BY-SA 4.0 + CMU), Piper en_US-ryan-medium (CC BY-NC-SA 4.0
      NC-flagged), Piper en_US-joe-medium (CC0 control), and EMTIAZZ/bangladeshi-bangla-tts-vits
      (Apache 2.0) on CPU, generating actual playable WAV files.

Exports `darsvoice_ckpt_wave2.zip` (JSON artifacts + updated checkpoint + playable WAVs)
with ZERO credentials or `.env` entries.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
OUT_NB = RESEARCH_DIR / "DarsVoice_Wave2_GPU_Benchmark.ipynb"


def md(text: str) -> dict:
    return {"cell_type": "markdown", "metadata": {}, "source": [l + "\n" for l in text.strip().splitlines()]}


def code(src: str) -> dict:
    return {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": [l + "\n" for l in src.strip().splitlines()]}


def embed_files() -> dict[str, str]:
    rel_paths = [
        "knowledge-base/books.json",
        "knowledge-base/scholars.json",
        "knowledge-base/glossary.json",
        "knowledge-base/quran-hadith-rules.json",
        "research/benchmark_dataset.json",
        "research/sheikh_badr_01_5min_reference.json",
        "research/kb_retriever.py",
        "research/eval_metrics.py",
        "research/benchmark_runner.py",
        "research/wave2_benchmark.py",
        "research/portable_benchmark_runner.py",
        "research/providers/__init__.py",
        "research/providers/kaggle.py",
        "research/providers/colab.py",
        "research/providers/modal.py",
        "research/providers/huggingface_zerogpu.py",
        "research/providers/lightning.py",
    ]
    out: dict[str, str] = {}
    for rel in rel_paths:
        out[rel] = (ROOT_DIR / rel).read_text(encoding="utf-8")
    return out


def build() -> dict:
    embedded_sources = embed_files()
    ckpt_zip_path = ROOT_DIR / "test-artifacts" / "darsvoice_ckpt_gpu3.zip"
    if not ckpt_zip_path.exists():
        raise FileNotFoundError(f"Required Wave 1 checkpoint missing: {ckpt_zip_path}")
    ckpt_b64 = base64.b64encode(ckpt_zip_path.read_bytes()).decode("ascii")

    cells = [
        md(
            """
# DarsVoice — Wave 2 GPU & TTS Benchmark (Google Colab Free T4)

Resumes directly from `darsvoice_ckpt_gpu3.zip` (skipping all 4 completed tasks: `kb_retrieval`, `asr_cohere_nano`, `asr_whisper_turbo`, `mt_qwen3_4b_4bit`) and runs:
1. **Experiment 1 (`mt_qwen3_8b_4bit_wave2`)** — `Qwen/Qwen3-8B` (NF4 4-bit, FP16 compute, batch size 1, Stage 2 KB `top_k=10`, 2 decoding configs, TTFT, OOM guard)
2. **Experiment 3 (`asr_whisper_turbo_5min`)** — `openai/whisper-large-v3-turbo` on 5-minute Sheikh Abdul Razzaq al-Badr audio (`15s` & `30s` chunks with `1s` overlap, timestamp preservation, dedup stitching, verified WER/CER)
3. **Experiment 2 (`tts_wave2_eval`)** — Piper `bn_BD-google-medium`, Piper `en_US-ryan-medium` (NC flagged), Piper `en_US-joe-medium` (CC0 control), and `EMTIAZZ/bangladeshi-bangla-tts-vits` on CPU, exporting playable WAVs.

**Budget:** `$0.00` free tier only, zero credentials embedded, full VRAM cleanup between models, runtime disconnected after export.
"""
        ),
        md("## 1. Bootstrap Portable Workspace & Restore `darsvoice_ckpt_gpu3.zip`"),
        code(
            f"""
import base64, json, os, platform, shutil, subprocess, sys, time
from pathlib import Path

IS_KAGGLE = bool(os.environ.get("KAGGLE_KERNEL_RUN_TYPE") or Path("/kaggle/working").exists())
IS_COLAB = bool(os.environ.get("COLAB_RELEASE_TAG") or Path("/content").exists())

REPO_DIR = Path("/kaggle/working/darsvoice_repo") if IS_KAGGLE else Path("/content/darsvoice_repo")
HF_CACHE = Path("/kaggle/tmp/darsvoice_hf_cache") if IS_KAGGLE else Path("/content/hf_cache")
REPO_DIR.mkdir(parents=True, exist_ok=True)
HF_CACHE.mkdir(parents=True, exist_ok=True)
os.environ["HF_HOME"] = str(HF_CACHE)
os.environ["HUGGINGFACE_HUB_CACHE"] = str(HF_CACHE / "hub")
os.environ["TOKENIZERS_PARALLELISM"] = "false"

EMBEDDED = {json.dumps(embedded_sources, ensure_ascii=False)}
for rel, content in EMBEDDED.items():
    p = REPO_DIR / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(content, encoding="utf-8")

CKPT_IN_ZIP = REPO_DIR / "darsvoice_ckpt_gpu3.zip"
CKPT_IN_ZIP.write_bytes(base64.b64decode({json.dumps(ckpt_b64)}))
print("Restored Wave 1 checkpoint bundle:", CKPT_IN_ZIP, f"({{CKPT_IN_ZIP.stat().st_size}} bytes)")

os.chdir(REPO_DIR)
if str(REPO_DIR / "research") not in sys.path:
    sys.path.insert(0, str(REPO_DIR / "research"))

from providers import detect_provider, sample_gpu_utilization
adapter = detect_provider()
print("Detected provider:", adapter.name, "|", adapter.display_name)
print("GPU snapshot:", json.dumps(sample_gpu_utilization(), indent=2))
"""
        ),
        md("## 2. Install Core Dependencies & Slice 5-Minute Sheikh al-Badr Lecture Audio"),
        code(
            """
MARKER = REPO_DIR / ".deps_ok_wave2_core"
if not MARKER.exists():
    subprocess.run(["apt-get", "update", "-qq"], check=False)
    subprocess.run(["apt-get", "install", "-y", "-qq", "espeak-ng"], check=False)
    subprocess.check_call([
        sys.executable, "-m", "pip", "install", "-q", "-U",
        "transformers[torch,audio]>=5.27.0",
        "accelerate>=1.0.0",
        "bitsandbytes>=0.45.0",
        "soundfile",
        "sentencepiece",
        "protobuf",
        "psutil",
        "piper-tts",
    ])
    MARKER.write_text("ok")

import torch, transformers, accelerate, bitsandbytes, psutil
print("PyTorch:", torch.__version__, "| CUDA:", torch.version.cuda, "| CUDA available:", torch.cuda.is_available())
print("Transformers:", transformers.__version__, "| Accelerate:", accelerate.__version__, "| bitsandbytes:", bitsandbytes.__version__)
print("RAM GB:", round(psutil.virtual_memory().total / (1024**3), 2), "| Disk free GB:", round(shutil.disk_usage(str(REPO_DIR)).free / (1024**3), 2))

if torch.cuda.is_available():
    for i in range(torch.cuda.device_count()):
        p = torch.cuda.get_device_properties(i)
        print(f"GPU[{i}]: {p.name} | VRAM={p.total_memory/(1024**3):.2f} GB | cc={p.major}.{p.minor}")

ARCHIVE_MP3 = "https://archive.org/download/ketab-eltawhid_Badr/01.mp3"
(REPO_DIR / "test-artifacts" / "wave2").mkdir(parents=True, exist_ok=True)
WAV_5M = REPO_DIR / "test-artifacts" / "wave2" / "sheikh_badr_01_5min.wav"
if not WAV_5M.exists():
    subprocess.check_call([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", "00:00:10", "-t", "300", "-i", ARCHIVE_MP3,
        "-ac", "1", "-ar", "16000", str(WAV_5M)
    ])
print("Real 5-min Sheikh al-Badr audio ready:", WAV_5M, f"({WAV_5M.stat().st_size} bytes)")
"""
        ),
        md("## 3. Run GPU Experiments Sequentially (Experiment 1: Qwen3-8B 4-bit -> Experiment 3: 5-Min Whisper Turbo)"),
        code(
            """
from portable_benchmark_runner import run_portable_campaign

CKPT_MID_ZIP = REPO_DIR / "darsvoice_ckpt_wave2_gpu.zip"

gpu_summary = run_portable_campaign(
    tasks=[
        "kb_retrieval",
        "asr_cohere_nano",
        "asr_whisper_turbo",
        "mt_qwen3_4b_4bit",
        "mt_qwen3_8b_4bit_wave2",
        "asr_whisper_turbo_5min",
    ],
    seed=42,
    import_bundle_path=CKPT_IN_ZIP,
    export_bundle_path=CKPT_MID_ZIP,
)
print("GPU phase complete. Skipped:", gpu_summary["skipped_completed"], "| Executed:", gpu_summary["executed_tasks"], "| Blocked:", gpu_summary["blocked_preflight"])
assert not gpu_summary["blocked_preflight"], f"Preflight unexpectedly blocked tasks: {gpu_summary['blocked_preflight']}"
"""
        ),
        md("## 4. Run Experiment 2 (English & Bangladeshi Bengali TTS on CPU) & Export Final Wave 2 Bundle"),
        code(
            """
# Best-effort install of Coqui TTS fork for EMTIAZZ/bangladeshi-bangla-tts-vits AFTER GPU tasks are saved
os.environ["TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD"] = "1"
coqui_install = subprocess.run(
    [sys.executable, "-m", "pip", "install", "-q", "coqui-tts", "bangla", "bnnumerizer", "bnunicodenormalizer"],
    capture_output=True, text=True
)
print("coqui-tts install exit code:", coqui_install.returncode)
if coqui_install.returncode != 0:
    print("coqui-tts stderr tail:", coqui_install.stderr[-500:])

CKPT_OUT_ZIP = REPO_DIR / "darsvoice_ckpt_wave2.zip"

tts_summary = run_portable_campaign(
    tasks=[
        "kb_retrieval",
        "asr_cohere_nano",
        "asr_whisper_turbo",
        "mt_qwen3_4b_4bit",
        "mt_qwen3_8b_4bit_wave2",
        "asr_whisper_turbo_5min",
        "tts_wave2_eval",
    ],
    seed=42,
    export_bundle_path=CKPT_OUT_ZIP,
)

paths = adapter.get_paths(REPO_DIR)
wave2_digest = {"skipped": tts_summary["skipped_completed"], "executed_tts_phase": tts_summary["executed_tasks"], "tasks": {}}
for t in ["mt_qwen3_8b_4bit_wave2", "asr_whisper_turbo_5min", "tts_wave2_eval"]:
    f = paths.artifacts_dir / f"task_{t}.json"
    if f.exists():
        rec = json.loads(f.read_text(encoding="utf-8"))
        wave2_digest["tasks"][t] = {
            "status": rec.get("status"),
            "runtime_duration_sec": rec.get("runtime_duration_sec"),
            "peak_vram_gb": rec.get("peak_vram_gb"),
            "model_loading_sec": rec.get("model_loading_sec"),
            "inference_speed": rec.get("inference_speed"),
        }

print("=== DARSVOICE_WAVE2_COMPLETE ===")
print(json.dumps(wave2_digest, indent=2, ensure_ascii=False))
print("Final Wave 2 bundle:", CKPT_OUT_ZIP, f"({CKPT_OUT_ZIP.stat().st_size} bytes)")

if IS_COLAB:
    try:
        from google.colab import files
        files.download(str(CKPT_OUT_ZIP))
    except Exception as e:
        print("Auto-download skipped:", e)
print("DONE! Disconnect and delete your Colab T4 runtime now so zero free quota is wasted.")
"""
        ),
    ]

    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python", "version": "3.11"},
            "accelerator": "GPU",
            "colab": {"provenance": [], "gpuType": "T4"},
        },
        "cells": cells,
    }


if __name__ == "__main__":
    nb = build()
    OUT_NB.write_text(json.dumps(nb, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Built {OUT_NB} ({len(nb['cells'])} cells, {OUT_NB.stat().st_size / 1024:.1f} KB)")
