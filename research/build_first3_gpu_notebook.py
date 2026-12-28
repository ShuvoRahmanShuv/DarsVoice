"""
Generates a focused, portable, provider-independent notebook for DarsVoice's
FIRST THREE CLOUD GPU EXPERIMENTS ONLY:
  1. CohereLabs/cohere-transcribe-2.0-nano (Apache 2.0, 0.91 GB)
  2. openai/whisper-large-v3-turbo (MIT, 1.62 GB)
  3. Qwen/Qwen3-4B NF4 4-bit (Apache 2.0, Baseline vs Stage 2 Islamic KB across 8 EN/BN segments)

Preserves existing research/DarsVoice_AI_Lab.ipynb untouched.
Works identically on Kaggle Free T4 x2 OR Google Colab Free T4:
- Auto-detects provider via research/providers/
- Restores the already-completed `kb_retrieval` checkpoint (NEVER re-runs kb_retrieval)
- Releases CUDA memory cleanly between every experiment
- Safely skips any model on CUDA OOM and records why
- Stops cleanly after the 3rd experiment (does NOT run Qwen3-8B or SeamlessM4T yet)
- Exports a secret-scrubbed portable checkpoint zip (`darsvoice_ckpt_gpu3.zip`)
- Contains ZERO `.env` or API keys.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
OUT_NB = RESEARCH_DIR / "DarsVoice_First3_GPU_Benchmark.ipynb"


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
        "research/kb_retriever.py",
        "research/eval_metrics.py",
        "research/benchmark_runner.py",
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
    ckpt_zip_path = ROOT_DIR / "test-artifacts" / "darsvoice_ckpt_local.zip"
    ckpt_b64 = base64.b64encode(ckpt_zip_path.read_bytes()).decode("ascii") if ckpt_zip_path.exists() else ""

    cells = [
        md(
            """
# DarsVoice — First 3 Cloud GPU Benchmarks (Portable Kaggle / Colab Free T4)

Runs **strictly three sequential T4-compatible GPU experiments**, skipping the already-completed `kb_retrieval` task from `darsvoice_ckpt_local.zip`:
1. **`asr_cohere_nano`** — `CohereLabs/cohere-transcribe-2.0-nano` (`Apache 2.0`, `0.91 GB`)
2. **`asr_whisper_turbo`** — `openai/whisper-large-v3-turbo` (`MIT`, `1.62 GB`)
3. **`mt_qwen3_4b_4bit`** — `Qwen/Qwen3-4B` NF4 4-bit (`Apache 2.0`, Baseline vs Stage 2 Islamic KB on 8 classical Arabic segments in EN & BN)

**Budget & Safety:** `$0` free tier only, zero credentials embedded, full GPU VRAM release between experiments, safe OOM skip, stops before Qwen3-8B / SeamlessM4T.
"""
        ),
        md("## 1. Bootstrap Portable Workspace & Restore Local Checkpoint (`kb_retrieval` Already Done)"),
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

LOCAL_CKPT_B64 = {json.dumps(ckpt_b64)}
CKPT_IN_ZIP = REPO_DIR / "darsvoice_ckpt_local.zip"
if LOCAL_CKPT_B64:
    CKPT_IN_ZIP.write_bytes(base64.b64decode(LOCAL_CKPT_B64))
    print("Restored portable checkpoint bundle:", CKPT_IN_ZIP, f"({{CKPT_IN_ZIP.stat().st_size}} bytes)")

os.chdir(REPO_DIR)
if str(REPO_DIR / "research") not in sys.path:
    sys.path.insert(0, str(REPO_DIR / "research"))

from providers import detect_provider, sample_gpu_utilization
adapter = detect_provider()
print("Detected provider:", adapter.name, "|", adapter.display_name)
print("GPU snapshot:", json.dumps(sample_gpu_utilization(), indent=2))
"""
        ),
        md("## 2. Install Verified Dependencies (`transformers>=5.27.0` + `bitsandbytes`) & Fetch Real Sheikh al-Badr 30s Audio"),
        code(
            """
MARKER = REPO_DIR / ".deps_ok_first3"
if not MARKER.exists():
    subprocess.check_call([
        sys.executable, "-m", "pip", "install", "-q", "-U",
        "transformers[torch,audio]>=5.27.0",
        "accelerate>=1.0.0",
        "bitsandbytes>=0.45.0",
        "soundfile",
        "sentencepiece",
        "protobuf",
        "psutil",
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

# Download lawful public Archive.org Sheikh Abdul Razzaq al-Badr Kitab al-Tawheed Lesson 01 (30s intro + 30s doctrinal)
ARCHIVE_MP3 = "https://archive.org/download/ketab-eltawhid_Badr/01.mp3"
(REPO_DIR / "test-artifacts").mkdir(parents=True, exist_ok=True)
WAV_30S = REPO_DIR / "test-artifacts" / "real_sheikh_badr_30s.wav"
if not WAV_30S.exists():
    subprocess.check_call([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", "00:00:10", "-t", "30", "-i", ARCHIVE_MP3,
        "-ac", "1", "-ar", "16000", str(WAV_30S)
    ])
print("Real Sheikh al-Badr 30s audio ready:", WAV_30S, f"({WAV_30S.stat().st_size} bytes)")
"""
        ),
        md("## 3. Run First 3 GPU Experiments Sequentially (Skipping Completed `kb_retrieval`)"),
        code(
            """
from portable_benchmark_runner import run_portable_campaign

CKPT_OUT_ZIP = REPO_DIR / "darsvoice_ckpt_gpu3.zip"

summary = run_portable_campaign(
    tasks=["kb_retrieval", "asr_cohere_nano", "asr_whisper_turbo", "mt_qwen3_4b_4bit"],
    seed=42,
    import_bundle_path=CKPT_IN_ZIP if CKPT_IN_ZIP.exists() else None,
    export_bundle_path=CKPT_OUT_ZIP,
)

# Load detailed per-task metrics from exported artifacts directory
paths = adapter.get_paths(REPO_DIR)
details = {}
for t in ["asr_cohere_nano", "asr_whisper_turbo", "mt_qwen3_4b_4bit"]:
    f = paths.artifacts_dir / f"task_{t}.json"
    if f.exists():
        rec = json.loads(f.read_text(encoding="utf-8"))
        # Compact MT outputs slightly for clean console printout while keeping full JSON inside zip
        if t == "mt_qwen3_4b_4bit" and isinstance(rec.get("experiment_results", {}).get("modes"), dict):
            compact_modes = {}
            for mk, mv in rec["experiment_results"]["modes"].items():
                compact_modes[mk] = {
                    "avg_latency_sec": mv.get("avg_latency_sec"),
                    "avg_term_recall": mv.get("avg_term_recall"),
                    "segments_with_anomalies": mv.get("segments_with_anomalies"),
                    "sample_seg01": mv.get("segments", [{}])[0].get("output", "")[:260],
                    "sample_seg02": mv.get("segments", [{}, {}])[1].get("output", "")[:260] if len(mv.get("segments", [])) > 1 else "",
                }
            rec_print = {k: v for k, v in rec.items() if k != "experiment_results"}
            rec_print["experiment_summary"] = {
                "model_id": rec["experiment_results"].get("model_id"),
                "quant": rec["experiment_results"].get("quant"),
                "status": rec["experiment_results"].get("status"),
                "error": rec["experiment_results"].get("error"),
                "load_sec": rec["experiment_results"].get("load_sec"),
                "peak_vram_gb": rec["experiment_results"].get("peak_vram_gb"),
                "modes": compact_modes,
            }
            details[t] = rec_print
        else:
            details[t] = rec

final_report = {
    "campaign_summary": summary,
    "task_details": details,
}

print("=== DARSVOICE_FIRST3_GPU_RESULTS_START ===")
print(json.dumps(final_report, indent=2, ensure_ascii=False))
print("=== DARSVOICE_FIRST3_GPU_RESULTS_END ===")
print("Portable checkpoint exported to:", CKPT_OUT_ZIP)
if IS_COLAB:
    try:
        from google.colab import files
        files.download(str(CKPT_OUT_ZIP))
    except Exception as e:
        print("Auto-download skipped:", e)
print("STOP HERE: Disconnect/stop your GPU runtime now so zero free quota is wasted!")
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
