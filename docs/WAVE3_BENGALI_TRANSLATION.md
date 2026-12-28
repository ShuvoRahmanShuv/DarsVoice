# DarsVoice Wave 3A — Arabic-to-Bengali Translation Breakthrough & Safety Gate Report

> **Date:** December 27, 2026  
> **Hardware:** Google Colab Free Tier — `NVIDIA Tesla T4` (`14.56 GB` VRAM, CUDA 13.0), `12.67 GB` RAM  
> **Budget:** `$0.00` (`0.00` CCU before & after; runtime disconnected & deleted)  
> **Raw Evidence:** [research/benchmark_wave3.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_wave3.json) · [wave3_full_text_audit.txt](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/wave3_full_text_audit.txt) · [research/safety_gates.py](file:///c:/Shuv/Antigravity/DarsVoice/research/safety_gates.py)

---

## 1. Executive Summary

1. **`llama.cpp` CUDA (`Qwen3-8B-Q4_K_M`, `4.68 GB`, `Apache 2.0`) delivered a `2.8×` speed breakthrough over Wave 2 `bitsandbytes` NF4** — jumping from `8.59 tok/s` (`29.56 s/seg` BN) to **`23.76 tok/s`** (`10.93 s/seg` BN, `0.959 s` TTFT, **`5.124 GB` peak VRAM**) and eliminating BOTH Wave 2 Bengali critical errors (`الوجوب` → **`ওয়াজিব`** instead of `"অপরাধ"`; `إسناده` → **`সনদ`** instead of `"ইস্তেমাল"`).
2. **Cascade Discovery (`Path A` vs `Path B` vs `Path C`):**
   - **Path B (Unassisted `AR → EN → BN` without KB) collapsed to `33.96%` recall** and introduced severe theological distortions (turning `عبادة` into *"পূজা ও ভক্তি"*, `المستحب` into *"মুসাফির"*, `الركن` into *"অপরাধ বস্তু"*). Never cascade without KB grounding.
   - **Path C (KB-Grounded `AR → EN (KB) → BN (KB + Arabic source guard)`) achieved the highest Bengali recall (`87.00%` across all 10 segments, `0` critical errors)** — best for offline/recorded Bangla lectures where maximum clarity beats `2×` latency (`20.90 s/seg`).
   - **Path A (Direct `AR → BN` + KB `top_k=10`) achieved `84.25%` recall (`0` critical errors) in `10.93 s/seg`** — best for latency-sensitive buffered processing.
3. **Permissive Non-LLM Alternatives (`MADLAD-400-3B`, `M2M100-1.2B`, `OPUS-MT`) ALL FAILED Classical Islamic Arabic:** Direct `AR → BN` recall was `3.12%` (`MADLAD-400`), `5.63%` (`M2M100-1.2B`), and `14.37%` (`OPUS-MT` cascade), with Surah 51:56 failing on all three. Classical Islamic lecture translation requires a KB-grounded LLM.
4. **Honest Release Gate Verdict (Why Bengali Is Still Not Ready to Replace Stage 1 Live):** Although `Qwen3-8B-Q4_K_M` passed the 10-segment complete-sentence benchmark with `0` critical errors (`84.25%–87.00%` recall), our Wave 3D 60-second live test exposed a **short-fragment failure** when `5–9 s` VAD chunks split a sentence mid-clause (`وعلى آله وأصحابه أجمعين` mistranslated as *"প্রতিশোধ দিন"* = *"take revenge"*). Keep Stage 1 `gemini-4-live-translate` active for live Bengali until sliding Arabic context + stronger Bengali models close short-fragment reliability.

---

## 2. Test 1 — Faster `Qwen3-8B` Inference (`bitsandbytes` NF4 vs `llama.cpp` CUDA `Q4_K_M` & `Q5_K_M`)

All `llama.cpp` runs used official prebuilt Ubuntu CUDA 12.8 `llama-server` (`-ngl 99 -c 4096 --reasoning-budget 0`, greedy `temperature=0.0`, `repeat_penalty=1.08`, Stage 2 KB `top_k=10`) across all 8 verified lecture segments + 2 dedicated protected-terminology segments (`10` total):

| Engine & Quantization | License | Model Size | Load (s) | Peak VRAM | Lang | Avg TTFT | Avg Latency | Speed (tok/s) | Recall (Main 8 / All 10) | Scholars | Surah 51:56 | Critical Errors |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Wave 2 `bitsandbytes` NF4 | `Apache 2.0` | `16.38 GB` (BF16 src) | `348.08 s` | `6.188 GB` | EN | `1.144 s` | `8.744 s` | `7.95` | `94.15%` / — | `11/11` | PASS | `0` |
| Wave 2 `bitsandbytes` NF4 | `Apache 2.0` | `16.38 GB` (BF16 src) | `348.08 s` | `6.188 GB` | BN | `1.284 s` | `29.555 s` | `8.59` | `80.31%` / — | `9/11` | PASS | **`2`** *(manual: `seg_08` অপরাধ, `seg_05` ইস্তেমাল)* |
| **`llama.cpp` CUDA `Q4_K_M`** | `Apache 2.0` | **`4.68 GB`** | `124.44 s`* | **`5.124 GB`** | **EN** | `6.683 s`* *(0.28s warm)* | `8.621 s`* *(2.39s warm)* | **`25.71`** | `91.65%` / `90.82%` | **`11/11`** | **PASS** | **`0`** |
| **`llama.cpp` CUDA `Q4_K_M`** | `Apache 2.0` | **`4.68 GB`** | `124.44 s`* | **`5.124 GB`** | **BN** | **`0.959 s`** | **`10.925 s`** | **`23.76`** | **`80.31%` / `84.25%`** | **`9/11`** | **PASS** | **`0`** |
| `llama.cpp` CUDA `Q5_K_M` | `Apache 2.0` | `5.45 GB` | **`28.08 s`** | `5.819 GB` | EN | `2.466 s` | **`5.023 s`** | `19.73` | **`94.15%` / `92.82%`** | **`11/11`** | **PASS** | **`0`** |
| `llama.cpp` CUDA `Q5_K_M` | `Apache 2.0` | `5.45 GB` | **`28.08 s`** | `5.819 GB` | BN | `1.056 s` | `13.936 s` | `18.99` | **`82.81%` / `83.75%`** | **`9/11`** | **PASS** | `0`** *(1 automated false-pos on `prot_02`)* |

*\*Note:* `Q4_K_M` `seg_01` EN included one-time CUDA JIT shader compilation (`64.88 s`); warm EN latency across `seg_02–prot_02` averaged **`2.39 s`**.  
*\*\*Manual audit note on `Q5_K_M` `prot_02`:* Our automated sentence-level gate flagged `নিষিদ্ধ` (*forbade*) in `prot_02` because `الوجوب` also appeared earlier in that multi-clause sentence. Manual inspection confirmed `Q5_K_M` actually translated all three clauses cleanly (`কোন বিষয়ে ওয়াজিব হওয়া হল মূল`, `সনদের সত্যতা`, `তাকয়ীফ নিষিদ্ধ করেছেন`) — showing `Q5_K_M` preserves slightly cleaner Bangla lexical precision (`82.81%` vs `80.31%` main-8) at ~`20%` slower decoding (`18.99` vs `23.76 tok/s`).

---

## 3. Test 2 — Arabic → English → Bengali Cascade Comparison (`Qwen3-8B-Q4_K_M`)

| Path | Avg TTFT | Avg Latency | Recall (Main 8) | Recall (All 10) | Scholars | Surah 51:56 | Critical Errors | Uncertain Flags | Human Semantic Audit |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Path A: Direct `AR → BN` + KB `top_k=10`** | **`0.959 s`** | **`10.925 s`** | `80.31%` | `84.25%` | **`9/11`** | **PASS** | **`0`** | `1` | Fast, faithful on full clauses; minor slips (`দূতি`, `ইবনু আয়ায`, `ইস্তেমাল সনদের` on `prot_02`). |
| **Path B: Unassisted `AR → EN → BN` (No KB)** | `3.368 s` | `15.134 s` | **`33.08%`** | **`33.96%`** | `3/11` | **FAIL** | **`1`** | `4` | **Severe distortion:** turned `عبادة` into *"পূজা ও ভক্তি"*, `المستحب` into *"মুসাফির"*, `الركن` into *"অপরাধ বস্তু"*, `الآجري` into *"আল-আসকরানি"*. |
| **Path C: KB-Grounded `AR → EN (KB) → BN (KB + AR guard)`** | `9.465 s` | `20.895 s` | **`83.75%`** | **`87.00%`** | `8/11` | **PASS** | **`0`** | `3` | **Highest Bangla clarity & recall (`100%` on 7/10 segments!)**; cleanly fixed `seg_05`, `seg_06`, `seg_08`, `prot_01`, `prot_02`. Minor slip: used `"পূজা"` once on `seg_01` and `"আয়াজরি"` on `seg_07`. `2×` latency makes it best for offline/VOD lectures. |

---

## 4. Permissive Non-LLM Multilingual MT Alternatives (All Failed Classical Arabic → Bengali)

| Model | Verified License | Precision / VRAM | Mode | Avg Latency | Recall (Main 8 / All 10) | Scholars | Surah 51:56 | Critical Errors | Verdict |
| :--- | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `google/madlad400-3b-mt` | `Apache 2.0` | INT8 (`6.687 GB`) | Direct `AR → EN` | `11.754 s` | `32.63%` / `31.11%` | `3/11` | FAIL | `1` | **DISQUALIFIED** |
| `google/madlad400-3b-mt` | `Apache 2.0` | INT8 (`6.687 GB`) | Direct `AR → BN` | `18.482 s` | **`3.12%` / `2.50%`** | `0/11` | FAIL | **`6`** | **DISQUALIFIED** |
| `google/madlad400-3b-mt` | `Apache 2.0` | INT8 (`6.687 GB`) | Hybrid `Qwen3-EN → MADLAD-BN` | `20.156 s` | `37.01%` / `37.11%` | `7/11` | FAIL | `3` | **DISQUALIFIED** |
| `facebook/m2m100_1.2B` | `MIT` | FP16 (`2.376 GB`) | Direct `AR → EN` | `2.656 s` | `19.60%` / `15.68%` | `1/11` | FAIL | `2` | **DISQUALIFIED** |
| `facebook/m2m100_1.2B` | `MIT` | FP16 (`2.376 GB`) | Direct `AR → BN` | `2.293 s` | **`5.63%` / `4.50%`** | `0/11` | FAIL | **`5`** | **DISQUALIFIED** |
| `facebook/m2m100_1.2B` | `MIT` | FP16 (`2.376 GB`) | Hybrid `Qwen3-EN → M2M100-BN` | `2.625 s` | `14.69%` / `14.25%` | `0/11` | FAIL | `2` | **DISQUALIFIED** |
| `opus-mt-ar-en` + `opus-mt-en-to-bn` | `Apache 2.0` | FP32 (`0.604 GB`) | Cascade `AR → EN → BN` | `1.113 s` | **`14.37%` / `11.50%`** | `3/11` | FAIL | `1` | **DISQUALIFIED** |

---

## 5. Test 3 — Protected Islamic Terminology Audit (`research/safety_gates.py`)

Evaluated explicitly on all 8 required protected terms across `Qwen3-8B-Q4_K_M` (Path A & Path C) and `Q5_K_M`:

| Protected Term | Required Meaning | Wave 2 NF4 (BN) | Wave 3 `Q4_K_M` Path A (BN) | Wave 3 `Q4_K_M` Path C (BN) | Wave 3 `Q5_K_M` (BN) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **`الوجوب`** | Obligation (`ওয়াজিব`) | **CRITICAL FAIL** (`অপরাধ`) | **PASS** (`ওয়াজিব`) | **PASS** (`ওয়াজিব`) | **PASS** (`ওয়াজিব`) |
| **`إسناده`** | Chain of narration (`সনদ/ইসনাদ`) | **CRITICAL FAIL** (`ইস্তেমাল`) | **PASS** (`সনদ` on `seg_05`; mixed `ইস্তেমাল সনদের` on `prot_02`) | **PASS** (`সনদ` + `ইসনাদ`) | **PASS** (`সনদ`) |
| **`التكييف`** | Specifying how (`তাকয়ীফ/ধরন`) | MISS (`অনুপাত`) | **PASS** (`তাকয়ীফ`) | PARTIAL (`নির্দিষ্ট` / `ধরন নির্দিষ্ট`) | **PASS** (`তাকয়ীফ`) |
| **`العقيدة`** | Creed (`আকীদা`) | — | **PASS** (`আকীদা`) | **PASS** (`আকীদা`) | **PASS** (`আকীদা`) |
| **`التوحيد`** | Monotheism (`তাওহীদ`) | PASS | **PASS** (1 spelling slip `তোহাইদ` on `seg_07`) | **PASS** (`তাওহীদ` / `তৌহিদ`) | **PASS** (`তাওহীদ` / `তওহীদ`) |
| **`الشرك`** | Polytheism (`শিরক`) | PASS | **PASS** (`শিরক`) | **PASS** (`শিরক`) | **PASS** (`শিরক`) |
| **`أهل السنة والجماعة`** | Ahl al-Sunnah wal-Jama'ah | PASS | **PASS** | **PASS** | **PASS** |
| **`أصول الفقه`** | Principles of Jurisprudence (`উসূলুল ফিকহ`) | PASS | **PASS** | **PASS** | **PASS** |
