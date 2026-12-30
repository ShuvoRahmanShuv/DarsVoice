# DarsVoice v2.4 — Carry-Forward Hardening & Benchmark Integrity Report

**Baseline Commit:** `3361d1c0595a762a6a07c2b2a37d33c8b2e6d399` (`v2.3.0`, live production untouched).  
**Scope:** Local v2.4 carry-forward defect closure (3.1–3.7) and regression verification — **NOT deployed, NOT pushed, NOT tagged**.  
**Preserved Historical Artifacts (unmodified):** `research/benchmark_v24_baseline.json`, `research/benchmark_v24_after.json`, `research/benchmark_v24_comparison.json`.  
**New Hardened Artifact:** `research/benchmark_v24_hardened.json` (audio under `test-artifacts/v24_hardened/`).

## 1. Carry-Forward Defects Confirmed, Fixed & Measured

| # | Defect | Root Cause Confirmed | Fix Applied | Verified Evidence |
| --- | --- | --- | --- | --- |
| 3.1 | `bn_01_clear_slow` malformed JSON failure | `callGeminiFlashJson` retried HTTP `429`/`503` but not `200 OK` malformed/empty JSON | Added `parseAndValidateGeminiJson()` (fence strip, balanced `{...}` recovery, safe field extraction, strict schema check) + **at most 1 bounded retry** (`MALFORMED_JSON_EXHAUSTED` after 2 calls; zero infinite loops) in `server/modular-service.mjs` and `worker/src/index.mjs` | Unit test passes (recovers at 2 calls, caps persistent failure at 2 calls). Live hardened run: **`15/15` (`100%`) executed**, `bn_01` passed (`WER 18.2%`, `4/4` terms, `chrF 74.08`, `calls=1`). |
| 3.2 | `en -> bn` Pass 2 over-execution (`6/6`, `avgMtMs = 9,613 ms`) | Exact substring check missed Bangla nominal inflections (`হাদীসের`, `আকীদার`), parenthetical synonyms (`ল্যাটেন্সি`), and curated aliases | Added `matchesTargetTermMorphologically()` with closed curated Bangla suffix allowlist + English plural/possessive boundary check + priority filter (`islamic`, `proper_noun`, `technical`, `score >= 12`) + `sessionGlossary` lock check in `server/modular-service.mjs` and `worker/src/index.mjs` | Unit tests verify inflections skip Pass 2 while missing Islamic terms trigger Pass 2 and unrelated words (`ইতিহাস` vs `হাদীস`) do not falsely match. Live `en -> bn`: Pass 2 dropped from **`6/6` to `4/6`**, `avgMtMs` fell **`9,613 ms -> 5,200 ms` (`-45.9%`)**. |
| 3.3 | Piper BN clipping on `ইবনু তাইমিয়্যাহর` (`ইবনে তাইমির`) | eSpeak-NG BN G2P drops `য়া` before `র`/`কে` | Tested 10 phonetic candidates on real `piper_bn_spk0` WAVs via listening audit; explicit vowel letter `আ` (`ইবনে তাইমিআর`, `ইবনে তাইমিআকে`, `আকীদার`, `সুন্নার`) added longest-first in `server/tts-text-normalizer.mjs` and `research/pronunciation_engine.py` | Direct WAV audit of `test-artifacts/v24_hardened/en_04_noisy_islamic.wav` confirmed crystal-clear **`"ইবনে তাইমিয়ার উদ্ধৃতি দিয়েছেন"`** with zero clipping. |
| 3.4 | Hyphenated double repetition (`পরিবার-পরিবার`) missed | Safety gate checked only 3x space-separated tokens, and JS `\p{L}` omits Bengali combining vowel signs (`\p{M}`) | Extended `server/safety-gate.mjs` and `worker/src/index.mjs` with `/(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{3,})\s*[-–—]\s*\1(?=$|[^\p{L}\p{M}])/gu` + curated natural reduplication allowlist (`ধীরে-ধীরে`, `মাঝে-মাঝে`, `ছোট-বড়`, etc.) | Unit tests flag `পরিবার-পরিবার` and allow `ধীরে-ধীরে`, `মাঝে-মাঝে`, `ছোট-বড়`, `আল-বদর`. Live `ar_02_regression_bn` produced clean `"তাঁর পরিবারবর্গ"`. |
| 3.5 | Cross-chunk paraphrased sentence echo (`bn_06b`) | Exact token-prefix matcher missed paraphrased sentence boundary repeats | Added overlap-aware leading-sentence deduplication to `server/text-continuity.mjs` and `worker/src/index.mjs` (triggers only when `currSentences.length >= 2`, `>= 3` shared content words, `>= 75%` overlap, `<= 1` novel word) | Unit tests strip `bn_06b` echo while preserving distinct opposite sentence (`"Shirk destroys..."`). |
| 3.6 | Local Kokoro CPU latency on i5-8265U | Profiled default ONNX Runtime vs pinned `intra_op_num_threads=4, inter_op_num_threads=1` + `LocalTtsService` warm daemon & `_memCache` | **No threading change applied** (default ORT measured faster than pinned 4t/1i). Kept warm daemon + 48-entry LRU memory cache and cloud `gemini_charon` default intact | See Section 3 measurements below. |

## 2. Before vs Hardened Benchmark Summary (Identical 15-Sample Corpus)

| Metric | After v2.4 (`benchmark_v24_after.json`) | Hardened v2.4 (`benchmark_v24_hardened.json`) | Honest Interpretation |
| --- | ---: | ---: | --- |
| Execution Success | `14/15` (`93.3%`) | **`15/15` (`100.0%`)** | `bn_01` recovered cleanly |
| Non-Silent Samples Transcribed | `14/14` attempted | `13/15` (`bn_05`, `bn_06a` skipped!) | **New finding:** Gemini Flash falsely returned `is_speech: false` on 2 loud synthetic BN clips (`RMS 0.1597`, `0.0953`) |
| Overall WER / CER / chrF-6 (all 15) | `11.19%` / `7.83%` / `75.87` | `20.55%` / `17.52%` / `61.97` | Skewed by the 2 false-negative `is_speech: false` skips (`100%` WER penalty each) |
| Term Recall (all 15 vs transcribed) | `53/54` (`98.15%`) | `48/58` (`82.76%` all) / **`48/49` (`97.96%` transcribed)** | Only miss in transcribed set: ASR heard `"Docker"` instead of `"Dhaka"` on `en_03` |
| `en -> bn` Pass 2 Trigger Rate & Avg `mtMs` | `6/6` (`9,613 ms`) | **`4/6` (`5,200 ms`, `-45.9%`)** | `en_03` and `en_04` skipped Pass 2 with intact quality |
| `en -> bn` WER / Term Recall | `3.86%` / `25/25` (`100%`) | `3.94%` / `24/25` (`96.0%`) | Virtually identical; 1 proper-noun ASR error (`Docker`) |
| Critical Errors / Forbidden Hits | `0 / 0` | **`0 / 0`** | Clean across all 15 runs |
| Avg TTS Edge Silence (lead + trail) | `62 ms` | **`58 ms`** | Down from `312 ms` in v2.3 baseline |
| Total Upstream Gemini HTTP Calls | — | `21` | `bn->en` averaged `1.0` call/sample |
| Cloud Studio TTS (`gemini_charon`) | EN `9.24s`, BN `7.90s` | EN `8.25s` (`10.43s` dur), BN `7.95s` (`9.45s` dur) | Faster-than-real-time BN cloud narration retained as default |

## 3. Kokoro-82M CPU Profiling (`i5-8265U`, 8 logical CPUs)

Fixed 18-word English Islamic sentence (`9.28 s` output audio), measured in `.venv-tts`:

| Configuration | Load Time | Run 1 (Cold) | Run 2 (Warm) | Warm RTF | Peak Working Set |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default ONNX Runtime (`kokoro_onnx`) | `1.899 s` | `5.520 s` | **`7.693 s`** | **`0.829×`** | `785.9 MB` |
| Pinned `intra=4, inter=1, ORT_ENABLE_ALL` | `1.186 s` | `6.523 s` | `8.480 s` | `0.914×` | `789.5 MB` |
| `LocalTtsService` warm daemon + `_memCache` hit | — | `6,006 ms` (miss) | **`0 ms`** (cache hit) | — | Same daemon process |

**Decision:** Keep default ONNX Runtime threading (empirically faster on this CPU) and warm daemon + 48-entry LRU memory cache. Cloud `gemini_charon` remains the recommended default for natural EN/BN voices; local Kokoro/Piper remain optional offline CPU fallbacks.

## 4. Benchmark Integrity & Methodology Disclosures (Fix 3.7)

1. **Corpus composition:** Only **2 of 15** samples (`ar_01`, `ar_02`) are real classical Arabic lecture clips (trimmed from `demo_arabic_tawheed.wav`); the remaining **13 of 15** (`bn_01`–`bn_06b`, `en_01`–`en_05b`) are **locally synthesized TTS recordings**. This corpus is **not** statistically representative of diverse real human Bangla/English speakers, regional accents, overlapping speech, or hall acoustics.
2. **Sample size caveats:** `n = 15` overall (`n = 7` for `bn->en`, `n = 6` for `en->bn`, `n = 1` each for `ar->en`/`ar->bn`). Reported P50/P95 latencies are descriptive snapshots of this single run only — sensitive to network jitter and free-tier variance — **not** population SLA estimates.
3. **Human vs automated evaluation:** Automated metrics (WER, CER, chrF-6, keyword recall, silence ms) come strictly from `scripts/benchmark-v24.mjs`. Listening observations reflect direct agent audio inspection via `read_file` and **must not** be represented as independent human panel scoring.
4. **Historical baseline comparability:** As noted in `V24_TRANSLATION_QUALITY_REPORT.md`, the original v2.3.0 baseline silently dropped 13/15 BN/EN samples before MT/TTS, so total-latency comparisons against `benchmark_v24_baseline.json` are non-apples-to-apples; `benchmark_v24_after.json` vs `benchmark_v24_hardened.json` is the true apples-to-apples comparison.

## 5. Remaining Open v2.4 Issues (Honest Backlog)

1. **Stochastic `gemini-3.5-flash-lite` false-negative VAD (`bn_05`, `bn_06a`):** On 2 loud synthetic BN clips (`RMS 0.1597` and `0.0953`), Pass 1 returned `is_speech: false`. Recommended future mitigation: if `inputRms >= 0.04` and Pass 1 returns `is_speech: false`, perform 1 bounded fallback retry with an explicit speech-present hint (left out of v2.4 hardening patch to avoid silent extra API spend).
2. **Proper-noun phonetic drift in unprimed EN ASR (`Dhaka` -> `Docker`):** Appeared again in `en_03_fast_technical`; expanding contextual priming with common location/proper-noun hints would mitigate it.
3. **Real-speaker human corpus:** Gathering consented human-recorded Bangladeshi Bengali and accented English speech clips (with independent human reference transcripts) remains necessary before claiming general population accuracy.
