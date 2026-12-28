# DarsVoice — Portable Multi-Provider Research Architecture

> **Purpose:** Run DarsVoice's Stage 3 open-weight AI research sequentially across independent free GPU providers (Kaggle, Google Colab, Hugging Face ZeroGPU, optional Modal, and Local CPU) with zero duplicate compute, zero shared-filesystem assumptions, zero credential leakage, and `$0` automatic expenditure.

---

## 1. Architectural Principles

1. **Native Workflows Only (Zero Fake Cloud APIs):** Every provider runs through its own sanctioned execution model (Kaggle Notebook, Colab Notebook, Modal CLI job, Hugging Face Gradio Space, or local script). No provider adapter spoofs sessions, automates logins, or tunnels public services.
2. **Never Assume Shared Disk or Shared GPU Memory:** Each provider runs isolated tasks and exports a clean, self-contained **Portable Checkpoint Bundle (`.zip`)** containing:
   - `checkpoints/checkpoint_state.json` — Completed task registry (`provider`, `timestamp_utc`, `random_seed`, `model_config`, `artifact`).
   - `artifacts/task_<name>.json` — Full telemetry per experiment (`gpu_name`, `vram_gb`, `ram_gb`, `cuda_version`, `pytorch_version`, `software_versions`, `runtime_duration_sec`, `gpu_utilization_before/after`, `model_loading_sec`, `inference_speed`, `peak_vram_gb`, `experiment_results`).
   - `artifacts/*.wav` — Compact synthesized audio samples for human/audible verification.
   - `bundle_manifest.json` — SHA-256 prefixes and excluded-secret audit count.
   - **Never bundled:** Multi-GB weights (`.safetensors`, `.bin`, `.pth`, `.onnx`, `.gguf`) or any credentials.
3. **Strict Secret Scrubber on Export & Import:** [portable_benchmark_runner.py](file:///c:/Shuv/Antigravity/DarsVoice/research/portable_benchmark_runner.py) automatically excludes forbidden filenames (`.env`, `.env.*`, `kaggle.json`, `credentials.json`, `token.json`, `.modal.toml`, `*.key`, `*.pem`) AND scans text/JSON artifacts for secret token patterns (`GEMINI_API_KEY=`, `NVIDIA_API_KEY=`, `HF_TOKEN=`, Google API keys, `nvapi-...`, `hf_...`).
4. **T4-First 4-Bit Priority Ordering:** Every GPU experiment starts on 15–16 GB T4-compatible checkpoints (`Cohere Transcribe 2 Nano` 0.91 GB → `Whisper Large V3 Turbo` 1.62 GB → `Qwen3-4B` NF4 4-bit ~3.5 GB) before escalating to `Qwen3-8B` 4-bit (~5.8 GB), `SeamlessM4T v2` FP16 (~5.5 GB), or 5/15/30-minute long-duration sweeps. Larger GPUs (24–48 GB) are used **only** when T4 benchmark evidence proves they are required.
5. **Strict Research-vs-Production Separation:** All 6 research providers are strictly offline R&D infrastructure. Production DarsVoice runs independently on Cloudflare Pages/Workers/D1 + Stage 1 baseline + future dedicated/charitable Apache 2.0/MIT GPU broadcast workers (see [DARSVOICE_DEPLOYMENT_ARCHITECTURE.md](file:///c:/Shuv/Antigravity/DarsVoice/docs/DARSVOICE_DEPLOYMENT_ARCHITECTURE.md)).

---

## 2. Module Layout

```text
research/
├── providers/
│   ├── __init__.py               # ProviderAdapter base, detect_provider(), nvidia-smi utilization sampler
│   ├── kaggle.py                 # Kaggle T4 x2 adapter (/kaggle/working vs ephemeral /kaggle/tmp cache)
│   ├── colab.py                  # Colab Free T4 / CCU-guarded adapter (/content/hf_cache + optional Drive)
│   ├── modal.py                  # Modal Volume adapter + native `modal run` T4 job template (card-gated)
│   ├── huggingface_zerogpu.py    # ZeroGPU Gradio short-burst adapter (blocks long-duration/public serving)
│   └── lightning.py              # Lightning AI adapter (CPU-only unless verified free credits; notes BD 403)
├── portable_benchmark_runner.py  # Unified sequential runner, telemetry collector, zip checkpoint handoff
├── provider_usage.json           # Verified quota, hardware, card/geo status & session usage ledger
├── benchmark_runner.py           # Underlying ASR/MT/S2ST/TTS/KB benchmark implementations
├── benchmark_dataset.json        # Independently verified 10-item classical Arabic & TTS benchmark dataset
├── kb_retriever.py               # Stage 2 <1 ms selective Arabic Islamic KB retriever
├── eval_metrics.py               # Deterministic Arabic WER/CER, terminology recall, anomaly & RTF checks
├── build_notebook.py             # Generates research/DarsVoice_AI_Lab.ipynb
└── DarsVoice_AI_Lab.ipynb        # Self-contained 19-cell Colab/Kaggle-ready notebook
```

---

## 3. Sequential Cross-Provider Handoff Workflow

```mermaid
flowchart LR
    A["Local CPU (HP EliteBook)<br/>kb_retrieval + tts_piper_cpu"] -->|Export clean zip| B["Colab Free T4 (0 CCU)<br/>asr_cohere_nano + asr_whisper_turbo + mt_qwen3_4b_4bit"]
    B -->|Export clean zip<br/>Disconnect runtime| C["Kaggle Free T4 x2 (30 hr/wk)<br/>mt_qwen3_8b_4bit + s2st_seamless_m4t_v2 + long_duration_5m"]
    C -->|Export clean zip<br/>Stop session| D["Local Repo Synthesis<br/>Update STAGE3_OPEN_MODEL_BENCHMARK.md & provider_usage.json"]
```

### Exact Commands Per Provider

1. **Step 1 — Local CPU Baseline (HP EliteBook 840 G6, Windows PowerShell):**
   ```powershell
   python research/portable_benchmark_runner.py --tasks kb_retrieval --export-bundle test-artifacts/darsvoice_ckpt_step1.zip --update-usage-ledger
   ```
2. **Step 2 — Resume on Colab Free T4 (or Kaggle T4 x2) without repeating `kb_retrieval`:**
   ```bash
   python research/portable_benchmark_runner.py \
     --import-bundle darsvoice_ckpt_step1.zip \
     --tasks kb_retrieval,asr_cohere_nano,asr_whisper_turbo,mt_qwen3_4b_4bit \
     --export-bundle darsvoice_ckpt_step2.zip
   ```
   - `kb_retrieval` is automatically listed under `skipped_completed` (0 duplicate compute).
   - After each GPU task completes, the runner logs peak VRAM, GPU utilization, load time, inference speed, random seed, and software versions, then flushes CUDA memory cleanly before loading the next model.
   - Immediately disconnect/stop the notebook runtime after exporting `darsvoice_ckpt_step2.zip`.
3. **Step 3 — Continue Heavy/Long-Duration Tasks on Kaggle `T4 x2` (30 hrs/week):**
   ```bash
   python research/portable_benchmark_runner.py \
     --import-bundle darsvoice_ckpt_step2.zip \
     --tasks mt_qwen3_8b_4bit,s2st_seamless_m4t_v2,long_duration_5m \
     --export-bundle darsvoice_ckpt_step3.zip
   ```

---

## 4. Built-In Safety & Budget Guardrails

| Guardrail | Enforcement Mechanism |
| :--- | :--- |
| **`$0` Budget Lock** | `preflight_check(..., allow_paid=False)` rejects any call requesting paid compute. |
| **Card-Required Provider Lock** | `ModalAdapter` blocks execution unless `DARSVOICE_MODAL_COMPUTE_CREDITS_VERIFIED=1` is explicitly set after configuring a `$0` out-of-pocket Workspace budget. |
| **Lightning Credit & Geo Guard** | `LightningAdapter` blocks GPU tasks unless `DARSVOICE_LIGHTNING_FREE_CREDITS_VERIFIED=1` and a CUDA GPU is present; `provider_usage.json` marks Bangladesh HTTP 403 geo-block. |
| **ZeroGPU Burst Cap** | `HuggingFaceZeroGPUAdapter` restricts `supported_tasks` to short-burst benchmarks and explicitly rejects `long_duration_5m`. |
| **Zero Secret Leakage** | `export_checkpoint_bundle()` and `import_checkpoint_bundle()` both block `.env`, `kaggle.json`, key files, and secret regex patterns before writing any archive byte. |
| **VRAM OOM Prevention** | Sequential single-task execution + explicit `gc.collect()`, `torch.cuda.empty_cache()`, and `torch.cuda.ipc_collect()` after every model. |
