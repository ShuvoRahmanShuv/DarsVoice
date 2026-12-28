# DarsVoice Wave 2 — Classical Arabic Translation Benchmark (`Qwen/Qwen3-8B` NF4 4-bit)

> **Date:** December 27, 2026  
> **Hardware:** Google Colab Free Tier — `NVIDIA Tesla T4` (`14.56 GB` CUDA VRAM / `15,360 MiB`, cc `7.5`), `12.67 GB` RAM  
> **Budget:** `$0.00` (`0.00` CCU before, `0.00` CCU after; runtime disconnected & deleted immediately)  
> **Raw Evidence:** [research/benchmark_wave2.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_wave2.json) · [task_mt_qwen3_8b_4bit_wave2.json](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/colab_results/artifacts/task_mt_qwen3_8b_4bit_wave2.json)

---

## 1. Executive Summary

- **`Qwen/Qwen3-8B` (`Apache 2.0`, NF4 4-bit, FP16 compute, batch size 1, `enable_thinking=False`) fits comfortably on a 15 GB Tesla T4** at **`5.670 GB`** after load and **`6.188 GB` peak VRAM** (`8.37 GB` headroom).
- **Major quality leap with `config_a_greedy_rp108` (`do_sample=False`, `repetition_penalty=1.08`, Stage 2 Islamic KB `top_k=10`, `max_new_tokens=384`):**
  - **English:** Terminology recall rose from `85.40%` (`Qwen3-4B`) to **`94.15%`**, scholar-name accuracy reached **`11/11` (`100.0%`)**, Surah 51:56 fidelity **passed**, with **`0` repetition loops** and **`0` anomalies**.
  - **Bengali:** Terminology recall jumped from `8.04%` (`Qwen3-4B` baseline) / `46.83%` (`Qwen3-4B` + KB) to **`80.31%`**, scholar-name accuracy reached **`9/11` (`81.82%`)**, Surah 51:56 fidelity **passed**, with **`0` repetition loops**, **`0` Arabic script leaks**, and **`0` token cap hits**.
- **Critical Decoding Discovery (`config_b_lowtemp_rp112_ngram4`):** Adding **`no_repeat_ngram_size=4`** (`temp=0.25, top_p=0.90, rp=1.12`) **catastrophically broke Bengali** (`2.50%` recall, `0/11` scholars, multilingual garbage across Devanagari/Thai/Assamese) and degraded English (`83.84%` recall, `7/11` scholars, injected Chinese/Vietnamese/Cyrillic tokens). **Hard rule:** never apply token-level `no_repeat_ngram_size` to byte-level BPE multilingual models generating Bengali.
- **Honest Production Verdict:**
  - **English (`Qwen3-8B` Config A + KB `top_k=10`):** Strong open-weight candidate for **assisted/delayed lecture translation** (requires `vLLM` or `llama.cpp` GGUF serving to exceed `8 tok/s` for live latency, plus minor Aqidah/Mustalah prompt refinement).
  - **Bengali (`Qwen3-8B` Config A + KB `top_k=10`):** **NOT YET ready for unsupervised public live Bengali deployment.** Despite eliminating repetition loops and boosting recall to `80.31%`, manual human inspection caught a **severe doctrinal mistranslation on `seg_08`** (`الوجوب` / *obligation* translated as `"অপরাধ অপরাধ হওয়া অপরাধ"` = *"crime"*) and **`29.56 s/segment`** latency under `bitsandbytes` NF4 due to dense Bengali tokenization (`169–348` tokens/segment). Keep Stage 1 `gemini-4-live-translate` as the active live baseline while Wave 3 tests Bengali-stronger open models (`Gemma 3 12B IT` 4-bit / `IndicTrans2` / `vLLM`).

---

## 2. Quantitative Comparison: `Qwen3-4B` (Wave 1) vs `Qwen3-8B` (Wave 2) on Tesla T4

All runs evaluated on the same 8 verified classical Islamic Arabic segments (`research/benchmark_dataset.json`):

| Model & Configuration | Lang | Load (s) | Peak VRAM | Avg TTFT | Avg Latency / Seg | Speed (tok/s) | Term Recall | Scholar Names | Surah 51:56 | Rep. Loops | Token Cap Hits |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `Qwen3-4B` NF4 Baseline (No KB) | EN | `147.24` | `2.826 GB` | N/A | `6.979 s` | `9.1` | `80.49%` | Missed Barbahari | **FAIL** (*worship them*) | `0` | `0` |
| `Qwen3-4B` NF4 + KB (`top_k=6`) | EN | `147.24` | `2.826 GB` | N/A | `7.300 s` | `9.1` | `85.40%` | Missed Barbahari | PASS | `0` | `0` |
| **`Qwen3-8B` NF4 Config A (greedy, `rp=1.08`, KB `top_k=10`)** | **EN** | `348.08` | **`6.188 GB`** | **`1.144 s`** *(0.54 s warm)* | **`8.744 s`** | `7.95` | **`94.15%`** | **`11/11 (100%)`** | **PASS** | **`0`** | **`0`** |
| `Qwen3-8B` NF4 Config B (`temp=0.25, rp=1.12, ngram=4`) | EN | `348.08` | `6.188 GB` | `0.710 s` | `8.440 s` | `8.14` | `83.84%` | `7/11 (63.6%)` | PASS *(corrupted text)* | `0` | `0` |
| `Qwen3-4B` NF4 Baseline (No KB) | BN | `147.24` | `2.826 GB` | N/A | `23.644 s` | `9.3` | `8.04%` | Collapsed | **FAIL** | **`3`** | `3` |
| `Qwen3-4B` NF4 + KB (`top_k=6`) | BN | `147.24` | `2.826 GB` | N/A | `23.829 s` | `9.2` | `46.83%` | Garbled | PASS | **`2`** | `2` |
| **`Qwen3-8B` NF4 Config A (greedy, `rp=1.08`, KB `top_k=10`)** | **BN** | `348.08` | **`6.188 GB`** | **`1.284 s`** | `29.555 s` | `8.59` | **`80.31%`** | **`9/11 (81.8%)`** | **PASS** | **`0`** | **`0`** |
| `Qwen3-8B` NF4 Config B (`temp=0.25, rp=1.12, ngram=4`) | BN | `348.08` | `6.188 GB` | `1.357 s` | `30.634 s` | `8.48` | **`2.50%`** | **`0/11 (0.0%)`** | **FAIL** | `0` | `1` |

*Hardware telemetry:* GPU utilization rose from `0%` (`3 MiB`, `34°C`) pre-run to `57%` (`76°C`) during generation, releasing cleanly to `235 MiB` after `clear_gpu_memory()`. Note that `seg_01` EN included one-time CUDA kernel warm-up (`TTFT=5.365 s`); warm EN TTFT on `seg_02`–`seg_08` averaged **`0.541 s`**, and warm BN TTFT averaged **`1.284 s`**.

---

## 3. Manual Human Semantic & Hallucination Audit (`Config A` Outputs)

Automated recall metrics alone miss subtle theological errors. Every generated sentence was inspected manually:

### 3.1 English (`config_a_greedy_rp108`) — High Fidelity with 2 Subtle Nuances
- **Wins:**
  - `seg_01` (Tawheed/Shirk + Surah 51:56): Exact Qur'anic wording (*"And I did not create the jinn and mankind except to worship Me."*), crisp Tawheed/Shirk definitions.
  - `seg_03` (Hadith of Intentions) & `seg_04` (Hadith of Bid'ah): Accurate, natural, zero Markdown, zero invented verse/hadith numbers.
  - `seg_07` (8 Classical Scholars & Books): **100% scholar recall (`11/11` across suite)** — raising KB `top_k` from `6` to `10` completely eliminated Wave 1's `al-Barbahari → Al-Biruni` hallucination!
- **Subtle Flaws Caught by Manual Audit:**
  - `seg_02` (Al-Wasitiyyah): Rendered `تكييف` (*specifying how*) as `"metaphorical interpretation"` (which describes *ta'wil*, not *takyif* — a genuine Aqidah distinction).
  - `seg_05` (Mustalah al-Hadith): Rendered `إلى منتهاه` (*"to its end"*) as `"to the Companion"` — subtle semantic over-specification (a *sahih* chain can terminate at the Prophet ﷺ, a Companion, or a Tabi'i).

### 3.2 Bengali (`config_a_greedy_rp108`) — Major Leap, Still Unfit for Unsupervised Public Use
- **Wins:**
  - `seg_01`, `seg_03`, `seg_04`, `seg_06`: Clear, fluent Bangladeshi scholarly Bangla (`100%` term recall on all 4 segments), zero Arabic script leaks, accurate Surah 51:56 (*"আর আমি জিন ও মানুষকে কেবল আমার ইবাদত করার জন্যই সৃষ্টি করেছি"*), accurate Hadith of Niyyat & Bid'ah, accurate five *Ahkam* (`ওয়াজিব, মুস্তাহাব, মুবাহ, মাকরূহ ও হারাম`).
  - `seg_07`: Correctly named `ইমাম আহমাদ`, `ইমাম বারবাহারী`, `ইমাম আজুররী`, `ইমাম লালাকাঈ`, `ইবনু তাইমিয়্যাহ`, and `জামিউল উলূম ওয়াল হিকাম` (minor phonetic spellings `ইবনু কায়েম`, `ইবনু রাজব`, and one Latin-script slip `হানbal`).
- **Disqualifying Flaws Caught by Manual Audit:**
  - **`seg_08` (Severe Doctrinal Mistranslation):** Translated `هو الوجوب` (*"is obligation / ওয়াজিব"*) as **`"অপরাধ অপরাধ হওয়া অপরাধ"`** (*"crime, being a crime, crime"*) — inverting a religious obligation into a crime!
  - **`seg_05` (Wrong Islamic Term):** Translated `إسناده` (*chain of narration / সনদ*) as **`"ইস্তেমাল"`** (*usage*) and dropped *shudhudh* (`شذوذ`).
  - **`seg_02` (Literal Aqidah Drift):** Rendered `تحريف / تعطيل / تكييف / تمثيل` as awkward literal Bangla (`বিস্তার`, `অপসারণ`, `অনুপাত`, `চিত্রণ`) despite KB hints.
  - **`seg_04`:** Garbled `"شديد"` as `"মোক্তার"` (`"বিদআতের মোক্তার সতর্ক করা হয়েছে"`).
  - **Tokenization & Speed Bottleneck:** Qwen3's BPE tokenizer consumes **`169–348` output tokens per single Bengali sentence** (`3.5–4.2×` more tokens than English for the same meaning!), turning `8.6 tok/s` into **`20.7–40.3 s` latency per sentence**.

---

## 4. Why `Config B` (`no_repeat_ngram_size=4`) Catastrophically Failed

In `config_b_lowtemp_rp112_ngram4`, adding `no_repeat_ngram_size=4` caused:
- **Bengali recall collapse (`80.31% → 2.50%`)**: Every 3-byte UTF-8 Bengali Unicode code point (`\xE0\xA6..` / `\xE0\xA7..`) splits into multiple byte-level BPE tokens in Qwen3. Banning any repeated 4-token sequence quickly outlawed common Bengali letter combinations (`আল্লাহ`, `হাদীস`, `ইবাদত`), forcing the decoder into Devanagari (`आহলস`, `গ্রন्थকায়`), Thai (`ฮาফিজ`), Assamese (`কৰা`), and corrupted non-words.
- **English multilingual token leaks**: Even in English, banning 4-token n-grams on repeated scholarly formulas (*"may Allah's peace and blessings..."*) forced `create` → Chinese `创造`, `and` → Vietnamese `và`, `al-Asqalani` → Cyrillic `al-Asqalани`, `ibn` → Arabic `ibن`, `scholars` → Chinese `学者`.

**Permanent Engineering Rule:** Never enable `no_repeat_ngram_size` on Qwen3 / byte-level BPE models. Use deterministic greedy decoding with mild `repetition_penalty=1.05–1.08` and explicit `<|im_end|>` stopping instead.

---

## 5. Candidate Modular Audio Pipeline Integration Design

Based on Waves 1–2 empirical measurements, here is the **candidate open-weight modular pipeline** (kept strictly parallel to Stage 1 `gemini-4-live-translate` — **do NOT replace Stage 1 yet**):

```text
[Arabic Lecture Audio (16 kHz mono PCM)]
        │
        ▼
[1. Silero VAD (CPU, MIT, <5 ms)]
    - Strips mosque silences & pauses (prevents Whisper 'ترجمة نانسي قنقر' hallucinations)
    - Emits natural speech-pause segments:
        • Live mode: 6–10 s speech-aligned utterances (never blind 15 s cuts)
        • VOD / Delayed mode: 25–30 s chunks + 1.0–1.5 s overlap
        │
        ▼
[2. openai/whisper-large-v3-turbo (MIT, FP16, 1.74 GB VRAM, RTF 0.049)]
    - Transcribes Arabic + global timestamps + suffix-prefix overlap deduplication
        │
        ▼
[3. Stage 2 Selective Islamic KB Retriever (CPU, <1 ms, top_k=10)]
    - Injects verified Arabic->EN/BN glossary + scholar/book names (~150 tokens)
        │
        ▼
[4. Translation LLM (Apache 2.0, quantized + fast serving engine)]
    - EN candidate: Qwen/Qwen3-8B (Q4_K_M / AWQ via vLLM or llama.cpp, greedy, rp=1.08)
    - BN candidate: HOLD — Wave 3 must benchmark Bengali-stronger open weights
      (Gemma-3-12B-IT 4-bit / IndicTrans2 / NLLB-free permissive models) before deploying BN
        │
        ▼
[5. Islamic Phonetic Pre-Normalizer (CPU, <1 ms)]
    - Fixes espeak-ng / VITS loanword bugs ('Sunnah'->IPA/phonetic, 'Allah's', Bangla trailing 'হ'/'শিরক')
        │
        ▼
[6. Open CPU TTS Engine (0 GB GPU)]
    - EN: Piper en_US-joe-medium (CC0, RTF 0.146) or Kokoro-82M (Apache-2.0)
    - BN: Piper bn_BD-google-medium spk0 (CC BY-SA 4.0 + CMU, RTF 0.227)
        │
        ▼
[7. Web Audio Queue / Streaming Playback (Gapless PCM 22.05/24 kHz)]
```

### Offline Chunk Processing vs True Low-Latency Live Translation

| Dimension | Offline / Delayed Lecture Mode (VOD, 1–3 h) | True Low-Latency Live Mode (Haramain Stream) |
| :--- | :--- | :--- |
| **ASR Chunking** | `25–30 s` VAD-aligned chunks + `1 s` overlap (`RTF 0.049`, `4.29%` WER) | `5–8 s` VAD clause-boundary utterances (`<0.8 s` compute) |
| **First-Audio Latency** | `32–45 s` (acceptable for pre-recorded Dars / VOD dubbing) | Target **`<= 4.0–6.0 s`** end-to-end |
| **MT Serving Requirement** | `bitsandbytes` NF4 (`8 tok/s`) works offline (`29 s/seg` BN) | **MUST use `vLLM` / `llama.cpp` GGUF (`>= 35–60 tok/s`)** + sentence-streamed TTS |
| **Current Live Readiness** | **EN ready for pilot**; BN needs Wave 3 model upgrade | **NOT READY YET** — keep Stage 1 `gemini-4-live-translate` (`1.8 s` TTFA) active until Wave 3 closes BN quality + `vLLM` streaming latency |
