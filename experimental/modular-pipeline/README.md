# DarsVoice Wave 3D — Experimental Open-Weight Modular Pipeline

> **Status:** Experimental Integration Branch — **DO NOT replace Stage 1 (`server/index.mjs` + `gemini-4-live-translate`) yet.**

## Purpose

This directory isolates DarsVoice's open-weight modular speech-translation pipeline so we can develop, test, and benchmark every stage without touching or regressing the working Stage 1 Gemini Live Translate baseline (`8/8` passing tests).

## Pipeline Stages

1. **Voice Activity Detection:** `snakers4/silero-vad` (`MIT`, CPU) — strips mosque pauses/silence (`ترجمة نانسي قنقر` prevention) and slices audio strictly on natural speaker pauses (`5–9 s` live clauses or `20–28 s` recorded lecture segments).
2. **Arabic ASR:** `openai/whisper-large-v3-turbo` (`MIT`, FP16 GPU, `1.74 GB` VRAM).
3. **Islamic Knowledge Layer:** Stage 2 Selective Islamic KB (`<1 ms` CPU, `top_k=10` retrieval across `125` source-verified books, scholars, and glossary entries).
4. **Translation Engine:** `llama.cpp` CUDA local server (`Qwen3-8B` GGUF `Q4_K_M`/`Q5_K_M`, `Apache 2.0`).
5. **Theological Safety Gate (`research/safety_gates.py`):** Blocks critical semantic reversals (`الوجوب` → *"crime"*, corrupted Qur'anic pronouns, foreign-script collapse) and flags uncertain segments conservatively instead of silently emitting errors.
6. **Islamic Pronunciation Engine (`research/pronunciation_engine.py`):** Applies authentic English IPA / phonetic overrides (`Sunnah`, `Allah's`, `Tawheed`, `Aqidah`, `al-Badr`, `Ibn Taymiyyah`) and safe Bangla phonetic normalization (`শিরক` → `শির্ক`, `সুন্নাহ` → `সুন্না`, `আল-বদর` → `আল বদর`).
7. **Open CPU TTS + Gapless Scheduler:** Piper `en_US-joe-medium` (`CC0`) / `Kokoro-82M` (`Apache 2.0`) for English and Piper `bn_BD-google-medium` (`CC BY-SA 4.0` + CMU) for Bangladeshi Bengali, scheduled sequentially with zero overlapping audio.

## Local Dry-Run Verification (Zero GPU)

```powershell
python experimental/modular-pipeline/modular_pipeline.py --dry-run --lang bn
python experimental/modular-pipeline/modular_pipeline.py --dry-run --lang en
```
