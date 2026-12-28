# Stage 3 — Open-Weight Model Research, Colab Resource Audit & Benchmark Report

> **Project:** DarsVoice — Real-Time Classical Arabic Islamic Lecture Voice Translator  
> **Report Date:** December 27, 2026 (Updated with live Colab Free Tesla T4 First-3 GPU measurements)  
> **Ground-Truth Standard:** Every measured figure below comes from actual tool execution on local CPU, Gemini Free Tier, or Google Colab Free `Tesla T4`; unexecuted Wave 2 GPU benchmarks (`Qwen3-8B`, `SeamlessM4T v2`, TTS, 5-min long-duration chunking) are explicitly marked pending and never fabricated.

---

## 1. Google Colab Account & Compute Unit (CCU) Verification

Inspected directly on `https://colab.research.google.com/` via the authenticated browser session (`samshamim686@gmail.com`) with **0.00 Compute Units spent** and zero billing/purchase interactions:

| Property | Live Observed Value | Implication for DarsVoice AI Lab |
| :--- | :--- | :--- |
| **Signed-In Account** | `samshamim686@gmail.com` | Authenticated directly (no login/MFA prompt required). |
| **Colab Subscription Status** | **`You are not subscribed` (Free Tier in Colab)** | Although the Google Account tooltip shows *"Google membership"*, Colab reports **0 Compute Units** (per Google's FAQ, storage-only Google One plans, promotional trials, or non-eligible regions/accounts do not attach Colab Pro CCUs). **Action for user:** verify whether your Google AI Pro benefit is on a different email or eligible under `https://support.google.com/googleone/answer/14534406`. |
| **Available CCU Balance** | **`0.00` CCUs** (before and after inspection) | 25% of 0 CCU = `0.00` CCU budget. Only `$0` free accelerators may be used. |
| **Available Accelerators** | **`T4 GPU` (~15 GB VRAM, ~12.7 GB RAM)**, **`CPU`**, **`v5e-1 TPU`** | `T4 GPU` is selectable free — sufficient for our sequential T4-safe benchmark (`DarsVoice_AI_Lab.ipynb`) when loading strictly 1 model at a time with 4-bit NF4 quantization for Qwen3-4B/8B. |
| **Locked Accelerators** | `L4 GPU`, `A100 GPU`, `G4 GPU`, `H100 GPU`, `v6e-1 TPU`, `High-RAM` toggle | Unavailable on this Colab tier; do NOT assume >15 GB VRAM or >12.7 GB RAM. |
| **Published CCU Burn Rates** | Not published in Colab UI/FAQ | Google states CCU burn rates vary dynamically by VM/accelerator; CCUs expire after 90 days. Free tier has 12 h max runtime, idle timeouts, and no background execution. |

---

## 2. Open-Weight Candidate Specifications (Live Hugging Face API Verification)

All model IDs, licenses, gating status, and single-checkpoint download sizes were verified live via `https://huggingface.co/api/models/...` on December 25, 2026:

### 2.1 Open-Weight Arabic ASR Candidates
| Model ID | Params | Single Checkpoint Size | License | Gated | Framework / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CohereLabs/cohere-transcribe-2.0-nano`** | 450M | `0.91 GB` (safetensors) | **Apache 2.0** | No | FastConformer ED; native `transformers>=5.27.0` (`apply_transcription_request(..., language="ar")`), 14 langs incl. Arabic, auto-splits >35 s audio at quiet points, word timestamps, verbatim/clean modes. **Fits T4 easily (~1.5 GB VRAM) and CPU feasible.** |
| `CohereLabs/cohere-transcribe-2.0` | 2B | `4.29 GB` (safetensors) | **Apache 2.0** | No | Larger sibling of Nano; same `transformers>=5.27.0` API; best for 16–24 GB GPU tier. |
| `CohereLabs/cohere-transcribe-arabic-07-2026` | 2B | `4.13 GB` (safetensors) | **Apache 2.0** | Auto | Dedicated Arabic Conformer ED; requires HF token acceptance. |
| **`openai/whisper-large-v3-turbo`** | 809M | `1.62 GB` (safetensors) | **MIT** | No | 4-decoder-layer pruned Whisper; ~4–6× faster than Large V3 on T4 (~2.5 GB VRAM FP16). |
| `openai/whisper-large-v3` | 1.55B | `3.09 GB` (safetensors) | **Apache 2.0** | No | Strong MSA accuracy (~4 GB VRAM FP16); slower decoding for live streaming. |
| `tarteel-ai/whisper-base-ar-quran` | 74M | `0.29 GB` | **Apache 2.0** | No | Specialized for Qur'anic recitation; unsuitable as general lecture ASR, useful as lightweight Qur'an verifier. |

### 2.2 Open-Weight Arabic → English & Bengali Translation Candidates
| Model ID | Params | Weights (BF16) | Est. 4-bit NF4 VRAM | License | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Qwen/Qwen3-1.7B` | 1.7B | `4.06 GB` | ~`1.5 GB` | **Apache 2.0** | CPU/Edge-friendly; set `enable_thinking=False` for low latency. |
| **`Qwen/Qwen3-4B`** | 4B | `8.04 GB` | ~`3.5 GB` | **Apache 2.0** | Best quality-per-GB candidate for 8–12 GB GPUs and Colab T4; strong classical Arabic & Bengali. |
| **`Qwen/Qwen3-8B`** | 8B | `16.38 GB` | ~`5.8 GB` | **Apache 2.0** | Highest classical Arabic & Bengali fluency fitting cleanly on 15 GB T4 in 4-bit NF4. |
| `Qwen/Qwen3-14B` | 14B | `29.54 GB` | ~`10.5 GB` | **Apache 2.0** | Tight on 15 GB T4 with KV cache; best reserved for 24 GB dedicated GPUs. |
| `facebook/nllb-200-distilled-600M` | 600M | `2.46 GB` | ~`1.5 GB` (FP16) | **CC BY-NC 4.0** | Fast baseline only; cannot consume Stage 2 Islamic KB hints; excluded from public production by NC license. |

### 2.3 Direct Speech-to-Speech Comparison: `facebook/seamless-m4t-v2-large`
- **Verified Tasks:** S2ST, S2TT, T2ST, T2TT, ASR. Supports **Arabic (`arb`) speech input** and **both English (`eng`) and Bengali (`ben`) speech output** (among 35 S2ST speech output languages).
- **Verified Size & VRAM:** `9.24 GB` single safetensors download; ~`5.2–6.5 GB` VRAM in FP16 (`~10.3–12 GB` FP32).
- **Architectural & Legal Blockers:** Non-streaming chunked encoder-decoder (long inputs OOM without hard chunking; cannot consume Stage 2 Islamic KB dynamically), AND carries **`CC BY-NC 4.0`** — legally incompatible with unrestricted charitable/sponsored public deployment (see [DARSVOICE_MODEL_LICENSING.md](file:///c:/Shuv/Antigravity/DarsVoice/docs/DARSVOICE_MODEL_LICENSING.md)).

### 2.4 Open-Weight Bangladeshi Bengali & English TTS Candidates
- **Important live discovery:** **`ubiquitous/bangla-vits` returned HTTP `401` on Hugging Face** (not publicly accessible — private or removed).
- **Verified Public Replacements:**
  - **`rhasspy/piper-voices`** (`MIT`, ONNX CPU-native): `bn/bn_BD/google/medium/bn_BD-google-medium.onnx` (`76.8 MB`, Bangladeshi Bengali `bn_BD`) and `en/en_US/ryan/medium/en_US-ryan-medium.onnx` (`63.2 MB`, clear male English). Ultra-low CPU latency, zero GPU required.
  - **`EMTIAZZ/bangladeshi-bangla-tts-vits`** (`Apache 2.0`, `998 MB` Coqui VITS, female Bangladeshi Bangla voice, 22,050 Hz, CPU-capable).
  - **`EMTIAZZ/bangladeshi-bangla-tts-chatterbox-888k`** (`MIT`, Bangladeshi Bangla natural prosody; GPU recommended).
  - **`bangla-speech-processing/bangla_tts_male`** & **`bangla_tts_female`** (`MIT`, male/female Bangla VITS checkpoints).
  - **`hexgrad/Kokoro-82M`** (`Apache 2.0`, `0.33 GB`, natural fast English TTS; does not include native Bengali).
  - **`facebook/mms-tts-ben`** (`CC BY-NC 4.0`, `0.15 GB` — benchmark comparison only, excluded from public production by NC license).

---

## 3. Actual Measured Benchmark Results (Executed & Verified)

### 3.1 Local CPU Benchmarks — HP EliteBook 840 G6 (Intel i5-8265U, 8 Threads, 15.72 GB RAM, Windows 11)
| Component | Runtime | Measured Result | Artifact |
| :--- | :--- | :--- | :--- |
| **Stage 2 Selective Islamic KB (`kb_retriever.py`)** | Python 3.12 CPU | Index load **`6.29 ms`** (`125` verified entries); avg lookup **`0.691 ms`** (max `0.851 ms`); avg compact context **`464.4 chars`** (~115 tokens) | [benchmark_cpu-local.json](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/lab_results/benchmark_cpu-local.json) |
| **Stage 2 JS Islamic KB (`server/kb-retriever.mjs`)** | Node 24.20 CPU | Lookup **`0.45 ms`** across `125` entries (`ibn_taymiyyah`, `al_aqidah_al_wasitiyyah`, `tawheed_al_asma_wal_sifat` ranked top-3) | Verified via `node scripts/test-stage2-kb.mjs` |
| **Local Python ML Stack** | Windows Python 3.12 | `torch`, `transformers`, `onnxruntime`, `piper` are not installed locally; heavy ASR/LLM models belong on GPU workers/Colab lab, not CPU-only laptops. | [benchmark_cpu-local.json](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/lab_results/benchmark_cpu-local.json) |

### 3.2 Real Arabic Lecture Audio Benchmarks (Sheikh Abdul Razzaq al-Badr — *Sharh Kitab al-Tawheed*, Lesson 01)
| Engine / Pipeline | Audio Clip | Measured Latency | ASR WER / CER (Normalized) | Terminology Recall & Audible Findings |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1 Direct S2ST: `gemini-4-live-translate` (EN)** | Intro 30 s (`real_sheikh_badr_30s.wav`) | **`1,774 ms`** TTFA (`WS 1000`) | `0.00%` / `0.00%` (input transcript) | **7/7 (`100%`)** EN term recall; `38.50 s` clear 24 kHz audio (`-22.1 dB`). Minor simultaneous phrasing quirks (*"Almighty, the Almighty"*, *"by His fine names"*). |
| **Stage 1 Direct S2ST: `gemini-4-live-translate` (BN)** | Intro 30 s (`real_sheikh_badr_30s.wav`) | **`1,864 ms`** TTFA (`0.74 s` in Chromium) | `0.00%` / `0.00%` | **7/7 (`100%`)** BN term recall; `38.50 s` natural Bangla male voice (`-17.6 dB`). |
| **Stage 3 Modular ASR: `gemini-transcribe-live-1` + 100-term Stage 2 KB `custom_vocabulary`** | Intro 30 s (`real_sheikh_badr_30s.wav`) | **`1,136 ms`** first interim / `2,959 ms` first final | **`3.12%` WER / `2.96%` CER** | Detected `ar` accurately; only difference vs 30s cutoff was 2 extra trailing words (`أن يكتب`) captured cleanly at clip end. |
| **Stage 3 Modular ASR: `gemini-transcribe-live-1` + 100-term Stage 2 KB `custom_vocabulary`** | Doctrinal 30 s (`00:05:00`, `real_sheikh_badr_doctrinal_30s.wav`) | **`1,085 ms`** first interim / `2,577 ms` first final | Unscripted clip (qualitative audit) | Cleanly transcribed rapid doctrinal teaching including exact Qur'anic quotation of Surah An-Nisa 4:82 (*"ولو كان من عند غير الله لوجدوا فيه اختلافا كثيرا"*). |

### 3.3 Stage 3 Context-Aware A/B Test — Baseline vs Stage 2 Selective Islamic KB (`gemini-3.5-flash-lite`, 4 Hard Aqidah/Hadith Segments)
Measured in [benchmark_stage3_cloud_ab.json](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/lab_results/benchmark_stage3_cloud_ab.json):

| Mode | Target | Avg Latency | Term Recall | Anomalies Caught | Key Qualitative Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Baseline (No KB)** | English | `1.681 s` | `100.0%` | `0` | Inserted Markdown asterisks (`*Tawhid*`, `*shirk*`, `*Sahihayn*`) which degrade downstream TTS. |
| **Stage 2 Selective KB** | English | **`1.196 s`** | **`100.0%`** | `1` *(caught unspoken `51:56` copied from glossary text — fixed in `glossary.json`)* | Clean, speakable prose with zero Markdown formatting and consistent transliteration (`Tawheed`, `Shirk`, `Tahrif`, `Ta'til`). |
| **Baseline (No KB)** | Bengali | `1.140 s` | `88.75%` | `1` (`UNTRANSLATED_ARABIC_SCRIPT_LEAK`) | **Critical TTS defect:** leaked raw Arabic script (`عز وجل`, `«وما خلقت الجن...»`) directly into Bengali text + misspelled `ডাকড়ানো` and `আয্যা ওয়া জালা`. |
| **Stage 2 Selective KB** | Bengali | **`1.173 s`** | **`100.0%` (+11.25 pts)** | `1` *(same fixed `৫১:৫৬` glossary field)* | **Zero Arabic-script leaks**, **zero misspellings**, clean idiomatic Bangladeshi scholarly Bangla (*আহলুস সুন্নাহ ওয়াল জামাআহ*, *তাহরীফ*, *তা'তীল*, *তাকয়ীফ*, *তামসীল*, *সহীহাইন*) ready for direct TTS synthesis. |

---

## 4. Measured Colab Free Tesla T4 GPU Benchmark Results (First 3 Experiments — Completed Dec 27, 2026)

**Execution Environment Verified Live (`DarsVoice_First3_GPU_Benchmark.ipynb`):**
- **Provider:** Google Colab Free Tier (`samshamim686@gmail.com`) — **CCUs before: `0.00` · CCUs after: `0.00` · Cost: `$0.00`**
- **Hardware:** `NVIDIA Tesla T4` (`14.56 GB` CUDA VRAM / `15,360 MiB` total, compute capability `7.5`), `12.67 GB` system RAM, `112.16 GB` free disk
- **Software:** Python `3.13.18`, PyTorch `2.14.1+cu130`, CUDA `13.0`, Transformers `5.27.1`, Accelerate `1.16.0`, bitsandbytes `0.51.0`
- **Portable Resume Verified:** Imported [darsvoice_ckpt_local.zip](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/darsvoice_ckpt_local.zip) and **automatically skipped `kb_retrieval`** (0 duplicate work). Exported clean bundle [darsvoice_ckpt_gpu3.zip](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/darsvoice_ckpt_gpu3.zip) (`11,445` bytes, `0` credentials) and disconnected/deleted the T4 runtime immediately after completion.

### 4.1 Open-Weight Arabic ASR on Tesla T4 (Real 30.00 s Sheikh Abdul Razzaq al-Badr Lecture)

| Model | License | Load Time | Inference Time (30 s audio) | RTF | Est. 5s-Chunk TTFA | Peak VRAM | Norm. WER | Norm. CER | Streaming Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`openai/whisper-large-v3-turbo`** | **MIT** | **`25.05 s`** | **`2.012 s`** | **`0.0671`** (`14.9×` RT) | **`0.835 s`** | **`1.714 GB`** | **`3.12%`** | **`2.96%`** | **LIVE_STREAMING_VIABLE (Clear Winner)** |
| `CohereLabs/cohere-transcribe-2.0-nano` | Apache 2.0 | `39.67 s` | `19.225 s` | `0.6408` (`1.56×` RT) | `3.704 s` | `0.968 GB` | `6.25%` | `5.93%` | Borderline live (`9.6×` slower than Whisper Turbo) |

- **Exact Transcript Comparison:**
  - `openai/whisper-large-v3-turbo`: *"وحده لا شريك له وأشهد أن محمداً عبده ورسوله صلى الله وسلم عليه وعلى آله وأصحابه أجمعين أما بعد فنسأل الله عز وجل العظيم رب العرش العظيم بأسمائه الحسنى وصفاته العليا أن يكتب"* — **identical verbatim accuracy to `gemini-transcribe-live-1`** (the `3.12%` WER is solely the 2 extra trailing words `أن يكتب` cleanly captured at the 30 s boundary).
  - `CohereLabs/cohere-transcribe-2.0-nano`: inserted a duplicated phrase (`صلى الله عليه وسلم عليه`) and ran nearly `10×` slower on T4 (`19.23 s` vs `2.01 s`).
- **GPU Memory Release Verified:** VRAM returned to `185 MiB` between ASR runs cleanly.

### 4.2 Open-Weight Translation on Tesla T4: `Qwen/Qwen3-4B` (NF4 4-bit, `enable_thinking=False`)

- **Model Load Time:** `147.24 s` · **Peak VRAM:** **`2.826 GB`** (fits comfortably on any 6–8 GB GPU) · **Total Runtime (32 generations across 8 segments × 4 modes):** `642.14 s` (~`8.4–9.8 tok/s` under unbatched `transformers` + `bitsandbytes` NF4 on T4).

| Mode (8 Verified Classical Arabic Segments) | Avg Latency / Seg | Avg Speed | Terminology Recall | Segments w/ Anomalies | Measured Quality Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Baseline EN (No KB)** | `6.979 s` | `9.1 tok/s` | `80.49%` | `0` | **Critical doctrinal error:** mistranslated Surah 51:56 (*"إلا ليعبدون"*) as *"only to worship (them)"*; hallucinated `al-Barbahari` → *"Imam Al-Biruni"* and `Nuzhat al-Nazar` → *"Nazm al-Nuzhat"*. |
| **Stage 2 KB-Grounded EN** | `7.300 s` | `9.1 tok/s` | **`85.40%`** (`100%` on 5/8 segs) | `0` | **Fixed Surah 51:56** (*"except to worship Me"*), fixed `Ahl al-Sunnah wal-Jama'ah`, `Nuzhat al-Nazar`, `Two Sahihs`, `Usul al-Fiqh`. Still hallucinated `al-Barbahari` → *"Al-Biruni"* on dense 8-scholar `seg_07` when `top_k=6` did not include every scholar. |
| **Baseline BN (No KB)** | `23.644 s` | `9.3 tok/s` | **`8.04%`** | **`3` severe loops** | **DISQUALIFYING FAILURE:** collapsed into repetition loops (`আহম আহম আহম...`, `বাহক বাহক বাহক...`, `প্রতিমূল...`) and theological nonsense (*"আল্লাহ রাব্বে করোন"*). |
| **Stage 2 KB-Grounded BN** | `23.829 s` | `9.2 tok/s` | **`46.83%`** (`5.8×` lift) | **`2` loops** | Stage 2 KB rescued Surah 51:56 & `seg_03` (`100%` recall), but `Qwen3-4B` 4-bit STILL entered Bengali repetition loops on `seg_05`/`seg_08`, garbled scholar names (`বরাবর হারি`), and took `23.8 s/seg` due to dense Bengali subword tokenization. |

### 4.3 Evidence-Backed Next Experiments (Now Justified by T4 Data)

1. **ASR Decision Locked for Open-Weight Stack:** Adopt **`openai/whisper-large-v3-turbo` (`MIT`, `RTF=0.0671`, `1.71 GB` VRAM, `3.12%` WER)** over `Cohere Transcribe 2 Nano` for T4-class GPUs.
2. **Why Larger / Stronger Translation Models Are Now Justified:** `Qwen3-4B` (4-bit) proved **unacceptable for Classical Arabic → Bengali** (`8%` baseline / `46.8%` KB recall, repetition loops, `23.8 s/seg` latency). Before selecting an open-weight Bengali translator, we must now benchmark:
   - **`Qwen/Qwen3-8B` (4-bit NF4, Apache 2.0)** + `top_k=10` Stage 2 KB + repetition penalty (`1.08`), AND evaluate faster inference engines (`vLLM` / `llama.cpp` GGUF) to overcome `bitsandbytes`'s `9 tok/s` ceiling on T4.
   - **`facebook/seamless-m4t-v2-large` (FP16, research-only CC BY-NC comparison)** + **`Piper bn_BD`/`en_US` TTS** + **5-minute long-duration Whisper Turbo chunking** — ready to resume cleanly from [darsvoice_ckpt_gpu3.zip](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/darsvoice_ckpt_gpu3.zip) (skipping all 4 already-completed tasks!).

---

## 5. Evidence-Updated Production Architecture Recommendation (Post First-3 T4 Benchmark)

Based on verified licensing, live Stage 1 + Stage 3 A/B evidence, local hardware constraints, and the measured First-3 Tesla T4 GPU benchmarks:

1. **Reject `facebook/seamless-m4t-v2-large`, `nllb-200-*`, and `mms-tts-ben` for public production** due to **`CC BY-NC 4.0`** legal ambiguity for charitable/sponsored hosting and inability to consume Stage 2 Islamic KB hints.
2. **Primary Long-Term Open-Weight Production Stack (100% Apache 2.0 / MIT):**
   - **ASR (Confirmed T4 Winner):** **`openai/whisper-large-v3-turbo`** (`MIT`, `1.62 GB` weights, **`1.714 GB` peak VRAM**, **`RTF 0.0671` / `14.9×` RT**, **`3.12%` normalized WER**). Decisively outperformed `CohereLabs/cohere-transcribe-2.0-nano` (`Apache 2.0`, `RTF 0.6408`, `6.25%` WER).
   - **Knowledge Layer:** Stage 2 Selective Islamic KB (`<1 ms` local/D1 retrieval, 0 GPU). Increase retrieval `top_k` from `6` to `10` for scholar-dense passages so every named scholar/book is grounded.
   - **Contextual Translator (Wave 2 Required):** `Qwen/Qwen3-4B` (4-bit NF4, `Apache 2.0`, `2.83 GB` VRAM) is usable for KB-grounded English (`85.4%` recall, needs `vLLM`/`llama.cpp` serving to beat `9.1 tok/s`) but **disqualified for Classical Arabic → Bengali** (`8.04%` baseline / `46.83%` KB recall, repetition loops, `23.8 s/seg`). Wave 2 will benchmark **`Qwen/Qwen3-8B` (4-bit NF4, Apache 2.0)** with `repetition_penalty=1.08`, `top_k=10` KB grounding, and faster quantized inference engines before locking the open-weight Bengali translator.
   - **TTS (Wave 2 Benchmark):** `hexgrad/Kokoro-82M` (`Apache 2.0`) / Piper `en_US` (`MIT`) for English; Piper `bn_BD-google-medium` (`MIT`) / `EMTIAZZ/bangladeshi-bangla-tts-vits` (`Apache 2.0`) / `EMTIAZZ/bangladeshi-bangla-tts-chatterbox-888k` (`MIT`) for natural Bangladeshi Bengali.
3. **Keep Stage 1 `gemini-4-live-translate` intact** as the zero-GPU immediate baseline and optional fallback while Wave 2 open-weight GPU benchmarks finalize the Bengali translator and TTS stack.
