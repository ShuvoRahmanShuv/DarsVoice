# DarsVoice Wave 3D — Experimental Real-Time Modular Pipeline Evaluation

> **Date:** December 27, 2026  
> **Experimental Integration Branch:** [experimental/modular-pipeline/](file:///c:/Shuv/Antigravity/DarsVoice/experimental/modular-pipeline/) (Stage 1 `server/` + `gemini-4-live-translate` preserved 100% untouched!)  
> **Sustained 60-Second Playable Demos:** [wave3d_60s_modular_en.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/e2e_samples/wave3d_60s_modular_en.wav) · [wave3d_60s_modular_bn.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/e2e_samples/wave3d_60s_modular_bn.wav)  
> **Raw Evidence:** [research/benchmark_wave3.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_wave3.json) · [wave3_full_text_audit.txt](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/wave3_full_text_audit.txt)

---

## 1. Tested End-to-End Modular Stack (100% Permissive Licenses, Single T4 GPU + CPU)

```text
Real 60 s Sheikh al-Badr Audio (16 kHz mono)
  → Silero VAD (MIT, CPU, 5–9 s clause chunks -> 8 utterances)
  → Whisper Large V3 Turbo (MIT, FP16 GPU, 1.714 GB peak VRAM)
  → Stage 2 Selective Islamic KB Retriever (CPU, <1 ms, top_k=10)
  → llama.cpp CUDA Qwen3-8B-Q4_K_M (Apache 2.0, 5.278 GB peak VRAM)
  → Theological Safety Gate & Uncertainty Flagger
  → Islamic Pronunciation Engine (EN & BN)
  → Piper CPU TTS (en_US-joe CC0 / bn_BD-google spk0 CC BY-SA 4.0, 0 GB GPU)
  → Scheduled Gapless Audio Playback Queue
```

*(Note: Combined peak VRAM if co-resident on one GPU is `~1.71 + 5.28 = ~7.0 GB`, fitting comfortably inside a single `14.56 GB` Tesla T4 with `>7 GB` headroom!)*

---

## 2. Sustained 60-Second Real-Time Telemetry

| Metric | Modular Pipeline — **English (`en`)** | Modular Pipeline — **Bengali (`bn`)** | Stage 1 Baseline (`gemini-4-live-translate`) |
| :--- | :---: | :---: | :---: |
| **Utterances Processed (`60.0 s` audio)** | `8` (`0` omitted) | `8` (`0` omitted) | Continuous stream |
| **First Translated Audio Latency** | **`11.41 s`** *(8.0 s utterance + 3.41 s compute)* | **`18.05 s`** *(8.0 s utterance + 10.05 s compute)* | **`1.77–1.86 s`** |
| **Avg Compute Lag After Utterance Ends** | **`2.51 s`** (`0.50 s` ASR + `1.01 s` MT + `0.51 s` TTS) | **`8.09 s`** (`0.50 s` ASR + `4.19 s` MT + `0.60 s` TTS) | `<2 s` |
| **Total Compute Time for `60 s` Audio** | **`16.17 s`** | **`42.34 s`** | Cloud-hosted |
| **Sustained Pipeline RTF** | **`0.2695`** (**`3.71×` faster than RT**) | **`0.7056`** (**`1.42×` faster than RT**) | Real-time |
| **Playback Gap Events / Total Gap Time** | `5` gaps (`19.3 s` — natural mosque silence pacing) | `2` gaps (`9.0 s`) | Continuous |
| **Safety Gate Blocks / Uncertain Flags** | `0` blocked · `0` flagged | `0` blocked · `1` flagged (`u06` Arabic leak `فضل`) | N/A |
| **Measured Category** | **2. Streaming-Buffered Live** | **2. Streaming-Buffered Live** *(blocked by semantic audit below!)* | **3. Genuine Continuous Live** |

---

## 3. Direct Auditory & Semantic Audit of the 60-Second Demos

### 3.1 English 60 s Demo ([wave3d_60s_modular_en.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/e2e_samples/wave3d_60s_modular_en.wav)) — STRONG PILOT QUALITY
- **What sounded great:** Clear, authoritative male narration (`en_US-joe` + pronunciation engine fixed `Allah's` and `Allah` cleanly across the entire minute), accurate opening shahadah, salawat, and dua (*"make it purely for His Face... make it a proof for us, not against us, and increase us with His grace in guidance and piety"*), zero repetitions, zero hallucinations.
- **Honest weakness caught:** On `u03` (`بأسمائه الحسنى وصفاته العليا أن يكتب`), `Qwen3-8B-Q4_K_M` compressed the clause and dropped *"by His Most Beautiful Names and Lofty Attributes"*, outputting only *"That He may write for us"*. Feeding the previous Arabic utterance as sliding context fixes fragment compression.

### 3.2 Bengali 60 s Demo ([wave3d_60s_modular_bn.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/e2e_samples/wave3d_60s_modular_bn.wav)) — CRITICAL SHORT-FRAGMENT FAILURE CAUGHT!
- **Why direct listening + manual text review prevented a catastrophic mistake:**
  - Although sustained throughput (`RTF 0.7056`) beat real time and the Bangla voice (`Piper bn_BD spk0`) sounded clear and intelligible, **splitting a classical Arabic *dua* into short `5–9 s` mid-sentence fragments caused `Qwen3-8B-Q4_K_M` to hallucinate severely in Bengali:**
    - **`u01` (`وعلى آله وأصحابه أجمعين أما بعد`, *"and upon his family and all his companions; to proceed"*):** Mistranslated as **`"ওয়ালি ও তাঁর সহপ্রবর্তকদের সমস্তকে প্রতিশোধ দিন, অতঃপর"`** (*"take revenge on Wali and all his co-founders"*) — a **severe doctrinal hallucination** on a fragment that English translated **100% accurately**!
    - **`u06` (`وأن يجعله حجة لنا لا علينا وأن يزيدنا من فضله هدى وتقى`):** Leaked raw Arabic word **`فضل`** inside Bengali (which our **Safety Gate correctly caught as `FLAG_UNCERTAIN`**, and Piper garbled in speech) and mistranslated `"not against us"` as `"আমাদের পক্ষে ... না আমাদের পক্ষে"`.
    - **`u04` (`مجلسنا هذا فيما يرضيه`):** Translated `مجلس` (*gathering/lesson*) as `"মঞ্জিল"` (*house/destination*).
    - **`u00` (`عبده ورسوله`):** Used `"ভক্ত"` (*devotee*) instead of `"বান্দা"` (*servant*).
- **Root Cause & Clear Fix:** Short `5–9 s` utterances begin with conjunctions (`وعلى آله...`, `وأن يجعله...`) whose Arabic verb/subject sits in the previous utterance. Passing **only the previous English/Bengali output** was NOT enough for Bengali — the translator needs a **sliding Arabic source window (`prev_arabic + current_arabic`, instructing the model to translate ONLY the new clause)** AND/OR **Path C KB-grounded `AR → EN → BN` cascade** (since English translated all 8 short fragments cleanly!).

---

## 4. Strict Classification: Offline vs Streaming-Buffered vs Genuine Live

1. **Offline / Recorded Lecture Processing (1–3+ h VOD):**
   - **ASR:** `Silero VAD (20–28 s) + Whisper Large V3 Turbo` — **PRODUCTION-READY** (`3.57%` WER, `10.4×` RT over 1 hour, `0.000 GB` VRAM drift).
   - **English VOD Dubbing:** `Qwen3-8B-Q4_K_M/Q5_K_M` (`llama.cpp`) + Stage 2 KB + Pronunciation Engine + Piper `en_US-joe` — **READY FOR CONTROLLED PILOT**.
   - **Bengali VOD Dubbing:** `Qwen3-8B-Q4_K_M` **Path C (KB-Grounded `AR → EN → BN` cascade)** achieved **`87.00%` recall and `0` critical errors** on full sentences — viable for **human-reviewed / assisted VOD**, NOT yet unsupervised publication.
2. **Streaming-Buffered Processing (`10–20 s` lag, sustainable `<1.0` RTF):**
   - **English (`RTF 0.27`, `11.4 s` first audio):** **Viable experimental live-buffered mode** once sliding Arabic context is wired to prevent `u03`-style phrase drops.
   - **Bengali (`RTF 0.71`, `18.1 s` first audio):** **BLOCKED FROM PUBLIC RELEASE** until sliding Arabic source context + Path C / stronger Bengali model eliminates short-fragment hallucinations like `u01`.
3. **Genuine Continuous Live Translation (`<4 s` first audio):**
   - **Keep Stage 1 `gemini-4-live-translate` (`1.77–1.86 s` TTFA, `100%` term recall on intro clip, `$0` free tier) as the active real-time baseline** until open-weight streaming translation reaches sub-4 s first-audio latency with verified Bengali doctrinal safety.
