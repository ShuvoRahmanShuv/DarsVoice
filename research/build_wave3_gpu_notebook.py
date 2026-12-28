"""
Generates the compact, portable, zero-credential Google Colab Free T4 notebook for DarsVoice WAVE 3:
  - Resumes from a compact JSON-only seed extracted from `test-artifacts/darsvoice_ckpt_wave2.zip`
    so ALL 7 completed Wave 1 & Wave 2 tasks are skipped automatically (0 duplicate work!).
  - Wave 3A (`wave3a_qwen3_llamacpp` + `wave3a_alt_mt_models`):
      llama.cpp CUDA (`Qwen3-8B-Q4_K_M` & `Q5_K_M`), 3-way AR->EN->BN Cascade,
      Protected Islamic Terminology Safety Gates, plus `google/madlad400-3b-mt`,
      `facebook/m2m100_1.2B`, and `OPUS-MT` cascade.
  - Wave 3B (`wave3b_vad_whisper_long`):
      Silero VAD (MIT) + Whisper Large V3 Turbo (MIT) on verified 5-minute lecture
      (20-28s recorded, 5-9s live, `ترجمة نانسي قنقر` silence gate, 1-hour continuity).
  - Wave 3C (`wave3c_pronunciation_tts`):
      Before vs After Islamic Pronunciation Engine WAVs for Piper `en_US-joe-medium` (CC0),
      `hexgrad/Kokoro-82M` (Apache-2.0, inline IPA), and Piper `bn_BD-google-medium` (CC BY-SA 4.0).
  - Wave 3D (`wave3d_realtime_e2e`):
      Sustained 60-second continuous lecture stream through the full modular pipeline
      (Silero VAD -> Whisper Turbo -> Stage 2 KB -> llama.cpp Qwen3-8B -> Safety Gate ->
      Pronunciation Engine -> Piper TTS -> Scheduled Playback Timeline).

Exports `darsvoice_ckpt_wave3.zip` (all JSON results + playable Wave 3C & 3D WAVs).
"""

from __future__ import annotations

import base64
import io
import json
import zipfile
from pathlib import Path

RESEARCH_DIR = Path(__file__).resolve().parent
ROOT_DIR = RESEARCH_DIR.parent
OUT_NB = RESEARCH_DIR / "DarsVoice_Wave3_GPU_Benchmark.ipynb"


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
        "research/safety_gates.py",
        "research/pronunciation_engine.py",
        "research/benchmark_runner.py",
        "research/wave2_benchmark.py",
        "research/vad_asr_pipeline.py",
        "research/wave3_benchmark.py",
        "research/portable_benchmark_runner.py",
        "research/providers/__init__.py",
        "research/providers/kaggle.py",
        "research/providers/colab.py",
        "research/providers/modal.py",
        "research/providers/huggingface_zerogpu.py",
        "research/providers/lightning.py",
    ]
    return {rel: (ROOT_DIR / rel).read_text(encoding="utf-8") for rel in rel_paths}


def make_json_only_wave2_seed(wave2_zip: Path) -> bytes:
    """Strips heavy Wave 2 WAVs from the seed zip so notebook upload stays <450 KB while preserving all 7 completed task checkpoints."""
    buf = io.BytesIO()
    with zipfile.ZipFile(wave2_zip, "r") as zin, zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for member in zin.infolist():
            if member.is_dir() or member.filename.endswith(".wav"):
                continue
            zout.writestr(member, zin.read(member))
    return buf.getvalue()


def build() -> dict:
    embedded_sources = embed_files()
    wave2_zip = ROOT_DIR / "test-artifacts" / "darsvoice_ckpt_wave2.zip"
    if not wave2_zip.exists():
        raise FileNotFoundError(f"Wave 2 checkpoint missing: {wave2_zip}")
    seed_b64 = base64.b64encode(make_json_only_wave2_seed(wave2_zip)).decode("ascii")

    prior_7 = [
        "kb_retrieval",
        "asr_cohere_nano",
        "asr_whisper_turbo",
        "mt_qwen3_4b_4bit",
        "mt_qwen3_8b_4bit_wave2",
        "asr_whisper_turbo_5min",
        "tts_wave2_eval",
    ]

    cells = [
        md(
            """
# DarsVoice — Wave 3 GPU & Real-Time Pipeline Benchmark (Colab Free T4)

Resumes directly from `darsvoice_ckpt_wave2.zip` (skipping all 7 completed Wave 1 & Wave 2 tasks) and executes:
1. **Wave 3A (`wave3a_qwen3_llamacpp` + `wave3a_alt_mt_models`)** — `llama.cpp` CUDA (`Qwen3-8B` `Q4_K_M` & `Q5_K_M`), 3-way Arabic → English → Bengali cascade, Protected Islamic Terminology Safety Gates, plus `MADLAD-400-3B`, `M2M100-1.2B`, and `OPUS-MT`.
2. **Wave 3B (`wave3b_vad_whisper_long`)** — Silero VAD (`MIT`) + `whisper-large-v3-turbo` (`20–28 s` recorded, `5–9 s` live, `ترجمة نانسي قنقر` silence gate, 1-hour simulated continuity).
3. **Wave 3C (`wave3c_pronunciation_tts`)** — Before/After Islamic Pronunciation Engine WAVs for Piper `en_US-joe-medium` (`CC0`), `Kokoro-82M` (`Apache 2.0`, inline IPA), and Piper `bn_BD-google-medium` (`CC BY-SA 4.0`).
4. **Wave 3D (`wave3d_realtime_e2e`)** — Sustained 60-second end-to-end modular pipeline test (`VAD -> Whisper -> KB -> llama.cpp Qwen3-8B -> Safety Gate -> Pronunciation -> Piper TTS -> Scheduler`).

**Budget:** `$0.00` free tier only, zero credentials, full VRAM cleanup between tasks, disconnect runtime after download.
"""
        ),
        md("## 1. Bootstrap Portable Workspace & Restore Wave 2 Checkpoint Seed"),
        code(
            f"""
import base64, json, os, shutil, subprocess, sys, time
from pathlib import Path

IS_COLAB = bool(os.environ.get("COLAB_RELEASE_TAG") or Path("/content").exists())
REPO_DIR = Path("/content/darsvoice_repo")
HF_CACHE = Path("/content/hf_cache")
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

CKPT_IN_ZIP = REPO_DIR / "darsvoice_ckpt_wave2_seed.zip"
CKPT_IN_ZIP.write_bytes(base64.b64decode({json.dumps(seed_b64)}))
print("Restored Wave 2 checkpoint seed:", CKPT_IN_ZIP, f"({{CKPT_IN_ZIP.stat().st_size}} bytes)")

os.chdir(REPO_DIR)
if str(REPO_DIR / "research") not in sys.path:
    sys.path.insert(0, str(REPO_DIR / "research"))

from providers import detect_provider, sample_gpu_utilization
adapter = detect_provider()
print("Detected provider:", adapter.name, "|", adapter.display_name)
print("GPU snapshot:", json.dumps(sample_gpu_utilization(), indent=2))
"""
        ),
        md("## 2. Install Wave 3 Dependencies (`silero-vad`, `piper-tts`, `kokoro`, `bitsandbytes`, `sentencepiece`) & Prepare 5-Min Audio"),
        code(
            """
MARKER = REPO_DIR / ".deps_ok_wave3"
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
        "sacremoses",
        "psutil",
        "silero-vad",
        "piper-tts",
    ])
    # Install Kokoro-82M best-effort (kokoro 0.9.4 pins <3.13 in metadata despite working on 3.13)
    k_res = subprocess.run([
        sys.executable, "-m", "pip", "install", "-q", "--ignore-requires-python", "kokoro==0.9.4", "misaki[en]"
    ], capture_output=True, text=True)
    print("kokoro best-effort install rc:", k_res.returncode)
    MARKER.write_text("ok")

import torch, transformers, psutil
print("PyTorch:", torch.__version__, "| CUDA:", torch.version.cuda, "| CUDA avail:", torch.cuda.is_available())
print("Transformers:", transformers.__version__, "| RAM GB:", round(psutil.virtual_memory().total/(1024**3), 2), "| Disk free GB:", round(shutil.disk_usage(str(REPO_DIR)).free/(1024**3), 2))
if torch.cuda.is_available():
    p = torch.cuda.get_device_properties(0)
    print(f"GPU[0]: {p.name} | VRAM={p.total_memory/(1024**3):.2f} GB | cc={p.major}.{p.minor}")

ARCHIVE_MP3 = "https://archive.org/download/ketab-eltawhid_Badr/01.mp3"
(REPO_DIR / "test-artifacts" / "wave2").mkdir(parents=True, exist_ok=True)
WAV_5M = REPO_DIR / "test-artifacts" / "wave2" / "sheikh_badr_01_5min.wav"
if not WAV_5M.exists():
    subprocess.check_call([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-ss", "00:00:10", "-t", "300", "-i", ARCHIVE_MP3,
        "-ac", "1", "-ar", "16000", str(WAV_5M)
    ])
print("5-min Sheikh al-Badr WAV ready:", WAV_5M, f"({WAV_5M.stat().st_size} bytes)")
"""
        ),
        md("## 3. Wave 3A — Bengali Translation Breakthrough (`llama.cpp` Q4_K_M/Q5_K_M + Cascade + MADLAD-400 + M2M100 + OPUS-MT)"),
        code(
            f"""
from portable_benchmark_runner import run_portable_campaign

PRIOR_7 = {json.dumps(prior_7)}
CKPT_3A = REPO_DIR / "darsvoice_ckpt_wave3a.zip"

res_3a = run_portable_campaign(
    tasks=PRIOR_7 + ["wave3a_qwen3_llamacpp", "wave3a_alt_mt_models"],
    seed=42,
    import_bundle_path=CKPT_IN_ZIP,
    export_bundle_path=CKPT_3A,
)
print("Wave 3A done. Skipped:", len(res_3a["skipped_completed"]), "| Executed:", res_3a["executed_tasks"], "| Blocked:", res_3a["blocked_preflight"])
assert not res_3a["blocked_preflight"], f"Blocked: {{res_3a['blocked_preflight']}}"
"""
        ),
        md("## 4. Wave 3B (Silero VAD + Whisper 5m/1h) -> Wave 3C (Pronunciation TTS) -> Wave 3D (60s E2E Modular Pipeline) & Export"),
        code(
            """
CKPT_OUT = REPO_DIR / "darsvoice_ckpt_wave3.zip"

res_3bcd = run_portable_campaign(
    tasks=PRIOR_7 + [
        "wave3a_qwen3_llamacpp",
        "wave3a_alt_mt_models",
        "wave3b_vad_whisper_long",
        "wave3c_pronunciation_tts",
        "wave3d_realtime_e2e",
    ],
    seed=42,
    export_bundle_path=CKPT_OUT,
)
print("Wave 3B/C/D done. Executed:", res_3bcd["executed_tasks"], "| Blocked:", res_3bcd["blocked_preflight"])
assert not res_3bcd["blocked_preflight"], f"Blocked: {res_3bcd['blocked_preflight']}"
print("Final Wave 3 bundle ready:", CKPT_OUT, f"({CKPT_OUT.stat().st_size} bytes)")

if IS_COLAB:
    try:
        from google.colab import files
        files.download(str(CKPT_OUT))
    except Exception as e:
        print("Auto-download note:", e)
print("ALL WAVE 3 EXPERIMENTS FINISHED! Disconnect and delete your Colab T4 runtime now.")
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
