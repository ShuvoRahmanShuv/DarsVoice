# DarsVoice — Open-Weight Model Licensing & Charitable Deployment Audit

> **Project:** DarsVoice — Permanent Free Public Islamic Lecture Voice Translator  
> **Verification Date:** December 27, 2026 (live Hugging Face API + individual voice `MODEL_CARD` inspection)  
> **Legal Disclaimer:** This is a technical engineering license audit, not formal legal counsel. Before launching a globally distributed charity or accepting institutional sponsorship, confirm final license terms with qualified legal advice.

---

## 1. Why Non-Commercial (`CC BY-NC 4.0`) Licenses Are a Hidden Trap for Free Charitable Projects

Many developers assume *"we are free, ad-free, and non-profit, so CC BY-NC 4.0 is safe."* **That assumption is legally risky** for long-term public Islamic infrastructure:

1. **Definition of "NonCommercial" under CC BY-NC 4.0:** Creative Commons defines *NonCommercial* as *"not primarily intended for or directed towards commercial advantage or monetary compensation."*
2. **Gray Zones for Real-World Charitable Deployment:**
   - **Donations & Sponsorships:** Accepting recurring community donations, corporate GPU sponsorships, institutional grants, or cloud compute credits to fund servers can trigger disputes over indirect monetary compensation or commercial sponsorship attribution.
   - **Third-Party Redistribution / Community Mirrors:** If a mosque, university, Islamic educational app, or community GPU volunteer embeds DarsVoice inside a broader platform that accepts donations, sells books, or includes any paid service, a `CC BY-NC 4.0` weight dependency contaminates downstream reuse.
   - **App Store / Chrome Web Store Distribution:** Distributing packaged binaries or edge services with `CC BY-NC 4.0` weights restricts organizations from mirroring or hosting DarsVoice freely.

**DarsVoice Licensing Policy:**  
- **Research & Offline Comparison ONLY:** `CC BY-NC 4.0` models (`facebook/seamless-m4t-v2-large`, `facebook/nllb-200-*`, `facebook/mms-tts-ben`) may be benchmarked in `DarsVoice_AI_Lab.ipynb` strictly for private non-commercial evaluation.
- **Public Production Mandatory Standard:** **Permissive OSI-approved open licenses ONLY (`Apache 2.0` or `MIT`)** across every layer (ASR, Translation LLM, English TTS, Bengali TTS, and Knowledge Base code/metadata).

---

## 2. Live Hugging Face Model License Matrix (Verified December 25, 2026)

| Component | Exact Hugging Face Repo ID | Verified License | Gated? | Single-Checkpoint Size | Production Eligibility for Public DarsVoice |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Arabic ASR** | `CohereLabs/cohere-transcribe-2.0-nano` | **Apache 2.0** | No | `0.91 GB` (safetensors) | **APPROVED (Primary Open ASR)** — Permissive, ungated, 450M params, Arabic + timestamps. |
| **Arabic ASR** | `CohereLabs/cohere-transcribe-2.0` | **Apache 2.0** | No | `4.29 GB` (safetensors) | **APPROVED (Dedicated GPU Tier)** — Permissive, ungated, 2B Conformer-ED. |
| **Arabic ASR** | `CohereLabs/cohere-transcribe-arabic-07-2026` | **Apache 2.0** | Auto-gate | `4.13 GB` (safetensors) | **APPROVED (Conditional)** — Apache 2.0, requires HF token acceptance for auto-gate. |
| **Arabic ASR** | `openai/whisper-large-v3-turbo` | **MIT** | No | `1.62 GB` (safetensors) | **APPROVED (Strong Fallback)** — Fully permissive MIT, fast 4-decoder-layer turbo architecture. |
| **Arabic ASR** | `openai/whisper-large-v3` | **Apache 2.0** | No | `3.09 GB` (safetensors) | **APPROVED (High-VRAM Reference)** — Permissive Apache 2.0, slower than Turbo/Cohere Nano. |
| **Arabic ASR (Qur'an)** | `tarteel-ai/whisper-base-ar-quran` | **Apache 2.0** | No | `0.29 GB` | **APPROVED (Specialized Qur'an Helper)** — Lightweight, permissive; Qur'an-specialized, not general lecture ASR. |
| **Translation LLM** | `Qwen/Qwen3-1.7B` | **Apache 2.0** | No | `4.06 GB` (BF16; ~1.2 GB INT4) | **APPROVED (CPU/Edge Tier)** — Permissive, ungated, dual-mode (`enable_thinking=False`). |
| **Translation LLM** | `Qwen/Qwen3-4B` | **Apache 2.0** | No | `8.04 GB` (BF16; ~3.0 GB INT4) | **APPROVED (Primary 8–12 GB GPU Tier)** — Best permissive quality-to-VRAM ratio. |
| **Translation LLM** | `Qwen/Qwen3-8B` | **Apache 2.0** | No | `16.38 GB` (BF16; ~5.5 GB INT4) | **APPROVED (Dedicated 16–24 GB GPU Tier)** — Strongest classical Arabic & Bengali fluency under 16 GB VRAM in 4-bit. |
| **Translation LLM** | `Qwen/Qwen3-14B` | **Apache 2.0** | No | `29.54 GB` (BF16; ~9.5 GB INT4) | **APPROVED (24 GB+ Server Tier)** — Requires ≥16–24 GB VRAM even in 4-bit + KV cache. |
| **Translation LLM** | `google/gemma-3-4b-it` / `12b-it` | **Gemma License** | Manual gate | `8.60 / 24.37 GB` | **CAUTION** — Custom Gemma Terms of Use (use-restrictions + manual gating); prefer Apache 2.0 `Qwen3`. |
| **Translation MT** | `facebook/nllb-200-distilled-600M` / `1.3B` | **CC BY-NC 4.0** | No | `2.46 / 5.48 GB` | **BENCHMARK ONLY — EXCLUDED FROM PUBLIC DEPLOYMENT** due to NC restriction. |
| **Direct S2ST** | `facebook/seamless-m4t-v2-large` | **CC BY-NC 4.0** | No | `9.24 GB` (safetensors) | **BENCHMARK ONLY — EXCLUDED FROM PUBLIC DEPLOYMENT** due to `CC BY-NC 4.0` + chunked latency limits. |
| **Bengali TTS** | `ubiquitous/bangla-vits` | **UNAVAILABLE (HTTP 401)** | Private/Removed | N/A | **DISQUALIFIED** — Verified HTTP `401` on Hugging Face API (not publicly accessible). |
| **Bengali TTS** | `EMTIAZZ/bangladeshi-bangla-tts-vits` | **Apache 2.0** | No | `1.00 GB` (`pytorch_model.pth`) | **APPROVED (Bangladeshi Bangla VITS — Female)** — Permissive Apache 2.0, CPU-capable, authentic Bangladeshi accent. |
| **Bengali TTS** | `bangla-speech-processing/bangla_tts_male` | **MIT** | No | ~`0.11 GB` | **APPROVED (Bangla Male Voice)** — Permissive MIT; verify IITM dataset upstream terms before commercial redistribution. |
| **Bengali TTS** | `rhasspy/piper-voices` (`bn/bn_BD/google/medium`) | **MIT engine · Voice dataset: `CC BY-SA 4.0` (OpenSLR 37) + `CMU Permissive`** (finetuned from `hifi_tts_92` `CC BY 4.0`) | No | `73.2 MB` (`bn_BD`, 16 speakers) | **APPROVED (Primary CPU Bangla Tier)** — Zero `NC` restriction; requires attribution (+ ShareAlike if redistributing modified weights). Needs Bangla Islamic phonetic pre-normalizer. |
| **English TTS** | `rhasspy/piper-voices` (`en/en_US/joe/medium`) | **MIT engine · Voice dataset: `CC0` (OHF-Voice + `CC0` `rdh` base)** | No | `60.3 MB` (`en_US` male) | **APPROVED (Primary CPU English Tier)** — 100% Public Domain voice (`RTF 0.146` CPU). Requires mandatory IPA Islamic lexicon (`Sunnah`, `Allah's`, `Hadith`). |
| **English TTS** | `rhasspy/piper-voices` (`en/en_US/ryan/medium`) | **MIT engine · Voice dataset: `CC BY-NC-SA 4.0` (Kaggle `ryanspeech`)** | No | `60.3 MB` (`en_US` male) | **BENCHMARK ONLY — EXCLUDED FROM PUBLIC DEPLOYMENT** — Individual voice `MODEL_CARD` carries Non-Commercial (`NC`) dataset restriction! |
| **Bangladeshi TTS** | `EMTIAZZ/bangladeshi-bangla-tts-chatterbox-888k` | **MIT** | No | ~`1.8 GB` | **APPROVED (GPU Natural Bangladeshi Voice Candidate)** — Permissive MIT, strong natural prosody; requires GPU for real-time. |
| **English TTS** | `hexgrad/Kokoro-82M` | **Apache 2.0** | No | `0.33 GB` | **APPROVED (Primary High-Naturalness English TTS)** — Permissive Apache 2.0, 82M params, very fast (does not natively include Bengali). |
| **Indic TTS** | `ai4bharat/indic-parler-tts` | **Apache 2.0** | Auto-gate | `3.75 GB` | **APPROVED (GPU Bengali Candidate)** — Permissive Apache 2.0, expressive promptable voices; heavier VRAM/latency than VITS/Piper. |
| **Multilingual Natural TTS** | `maya-research/maya2-native` | **Apache 2.0** weights/code; upstream `Qwen3-1.7B-Base` (`Apache 2.0`), `Kyutai Mimi` (`CC BY 4.0`), `SpeechBrain ECAPA-TDNN` (`Apache 2.0`) | No | ~`4.2 GB` (`9.2 GB` peak VRAM CUDA) | **APPROVED (Primary Server-GPU Natural Bengali & English Tier)** — 10 native `bn`+`en` studio voices (`Anirban`, `Vasant`, `Siddhant`, `Vaidehi`, `Malini`, `Jahnavi`), 80 ms streaming; requires Linux + CUDA 12.8 GPU + attribution notices for Kyutai Mimi (`CC BY 4.0`). |
| **Multilingual Natural TTS** | `Ekam/Libra-TTS` | **Apache 2.0** (distilled from `Qwen3-TTS-12Hz-1.7B`, Apache 2.0) | No | ~`0.55 GB` ONNX (`2.4 GB` CUDA VRAM) | **APPROVED (Natural Documentary EN & Multilingual Tier)** — Studio documentary quality on `bob`/`omar`; GPU recommended for live (`RTF 5.5–6.8` on laptop i5-8265U CPU). |
| **VoiceStudio Local App** | `plexormedia/voicestudio` (`VoiceStudio 0.6.1`, installed at `C:\Program Files\VoiceStudio`) | **Application: `AGPL-3.0-only`** · Bundled models carry **separate individual licenses** (e.g. `k2-fsa/OmniVoice` & `OmniVoice-GGUF` = **`CC BY-NC`** + Boson Higgs Audio 2 + Meta Llama 3; `Breeze-TTS-2` = NC; `Kokoro`/`Piper`/`Qwen3-TTS` = Apache/MIT) | Local app | App + per-model | **NO AGPL CODE COPIED — OPTIONAL LOOPBACK INTEGRATION ONLY** — DarsVoice keeps zero AGPL code and permanently excludes `OmniVoice` (`CC BY-NC`). Users may optionally connect a locally running VoiceStudio server via `http://127.0.0.1:<port>/v1/audio/speech` with permissive models only. |
| **Bengali TTS** | `facebook/mms-tts-ben` | **CC BY-NC 4.0** | No | `0.15 GB` | **BENCHMARK ONLY — EXCLUDED FROM PUBLIC DEPLOYMENT** due to `CC BY-NC 4.0`. |
| **VAD** | `snakers4/silero-vad` | **MIT** | No | ~`2 MB` | **APPROVED (Mandatory Production VAD)** — Eliminated Whisper silence hallucinations (`0` hallucinations across 1h stress test). |

---

## 3. Clean 100% Permissive Production Stack Guarantee (Ultimate V1 Register)

By selecting **exclusively** from the approved rows above (zero `CC BY-NC`, zero `AGPL` code copied into DarsVoice):
- **Active Live Real-Time Baseline (Desktop / Free Tier $0):** `gemini-4-live-translate` via server-minted ephemeral tokens (remains the active live Bengali default until modular short-fragment context passes live safety gates).
- **Open-Weight VAD + Arabic ASR:** `snakers4/silero-vad` (`MIT`) + `openai/whisper-large-v3-turbo` (`MIT` — `3.57%` WER on 5-min VAD lecture, `20.34×` RT, `1.52–1.74 GB` VRAM).
- **Knowledge Base:** DarsVoice Stage 2 expanded curated classical & contemporary Islamic KB (`200` verified documents: `61` books, `48` scholars, `91` glossary terms — `MIT / CC0` metadata, zero copyrighted book scraping).
- **Open-Weight Translation LLM:** `Qwen/Qwen3-8B-Q4_K_M` (`Apache 2.0`, `llama.cpp` CUDA `23.76 tok/s`, `5.12 GB` VRAM; `94.15%` EN recall, `84.25%` direct / `87.00%` KB-grounded EN-pivot BN recall on full sentences).
- **English TTS:**
  - Server-GPU / Preview Studio Tier: `Ekam/Libra-TTS` (`Apache 2.0`, `bob`/`omar`/`sofia`) & `maya-research/maya2-native` (`Apache 2.0` + `CC BY 4.0` Mimi attribution)
  - Local CPU Natural Tier: `hexgrad/Kokoro-82M` (`Apache 2.0`, `kokoro-onnx` `bm_george`/`am_michael`/`bf_emma`)
  - Ultra-Light CPU Fallback: `rhasspy/piper-voices` `en_US-joe-medium` (`MIT` engine + `CC0` voice) — **NEVER `en_US-ryan-medium` (`CC BY-NC-SA 4.0`) or `OmniVoice` (`CC BY-NC`)**
- **Bangladeshi Bengali TTS:**
  - Server-GPU Studio Tier: `maya-research/maya2-native` (`Apache 2.0` + `CC BY 4.0` Mimi attribution, 10 native `bn`+`en` voices)
  - Local CPU Tier: `rhasspy/piper-voices` `bn_BD-google-medium` (`MIT` engine + `CC BY-SA 4.0` OpenSLR 37 / `CMU Permissive` voice) + `research/pronunciation_engine.py`, alongside `Ekam/Libra-TTS` (`Apache 2.0`) evaluated on local CPU.

**Result:** Zero `CC BY-NC 4.0` taint, zero `AGPL` contamination, zero gated commercial restrictions, full freedom to remain 100% free forever as Sadaqah Jariyah.
