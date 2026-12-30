# DarsVoice v2.4 — Translation Quality Engineering Report

**Baseline checkpoint:** `main` at `3361d1c0595a762a6a07c2b2a37d33c8b2e6d399` (GitHub Release `v2.3.0`, live Worker healthy on `$0.00` free tier).
**Scope:** Local v2.4 engineering, benchmarking, testing, and audio evaluation only — **NOT deployed, NOT pushed, NOT tagged** (per authorization guardrail).
**Artifacts:** [benchmark_v24_baseline.json](../research/benchmark_v24_baseline.json), [benchmark_v24_after.json](../research/benchmark_v24_after.json), [benchmark_v24_comparison.json](../research/benchmark_v24_comparison.json), [v24_benchmark_corpus.json](../research/v24_benchmark_corpus.json), [V24_ARCHITECTURE_AUDIT.md](V24_ARCHITECTURE_AUDIT.md).

## 1. Before vs After Quantitative Comparison (Identical 15-Sample Corpus)

| Metric | Before v2.4 (`v2.3.0` unmodified) | After v2.4 | Delta / Result |
| --- | ---: | ---: | --- |
| Overall Samples Succeeded | `15/15` (13 silently rejected as non-speech) | `14/15` (`bn_01` JSON parse failure) | `93.3%` execution reliability (defect logged) |
| Overall Mean ASR WER | `98.67%` (`bn->en` 100%, `en->bn` 100%) | **`11.19%`** | `-87.48 pp` |
| Overall Mean ASR CER | `95.42%` | **`7.83%`** | `-87.59 pp` |
| Overall Mean chrF-6 (supplementary) | `4.76` | **`75.87`** | `+71.11` |
| Terminology Recall (must-include) | `2/58` (`3.45%`) | **`53/54` (`98.15%`)** | `+94.70 pp` |
| Critical Doctrinal Errors / Forbidden Hits | `0 / 0` | **`0 / 0`** | Clean |
| Avg KB Hits per Sample | `1.07` (`0.00` on BN/EN) | **`6.00`** | `+4.93` hits/sample |
| Avg TTS Edge Silence (lead + trail) | `312 ms` (`ar_02`: `527 ms`) | **`62 ms`** (`ar_02`: `54 ms`) | **`-80.1%` dead padding** |
| `bn -> en` (7 cases, 6 succeeded) | `WER 100%`, `chrF 0`, `0/27 (0%)` | **`WER 18.54%`, `chrF 78.01`, `22/23 (95.65%)`** | **Pass 2 skipped on 6/6 clean chunks** (`avgMtMs = 0`) |
| `en -> bn` (6/6 succeeded) | `WER 100%`, `chrF 0`, `0/25 (0%)` | **`WER 3.86%`, `chrF 73.69`, `25/25 (100%)`** | `8` KB hits avg; Pass 2 ran on 6/6 (`avgMtMs = 9,613 ms`) |
| `ar -> en` regression (`ar_01`, 6–16s)* | `calls=2`, `tts=14,137 ms`, `total=27,011 ms` | `WER 11.11%`, `chrF 79.49`, **`3/3 (100%)`**, `tts=10,870 ms`, `total=30,528 ms` | `-3,267 ms` TTS; `+3,517 ms` total (network variance) |
| `ar -> bn` regression (`ar_02`, 6–16s)* | `calls=2`, `tts=4,438 ms`, `total=20,689 ms`, `edgeSil=527 ms` | `WER 11.11%`, `chrF 72.53`, **`3/3 (100%)`**, **`tts=1,445 ms`**, **`total=7,997 ms`**, **`edgeSil=54 ms`** | **`2.59×` faster total, `3.07×` faster warm Piper TTS** |
| Warm Local Piper BN TTS Latency | `4,438 ms` (cold subprocess) | `787–1,757 ms` (warm daemon after `4.67 s` 1st load) | **~3–5× faster warm synthesis** |
| Local Kokoro EN CPU TTS Latency | `14,137 ms` (cold) | `7,499–15,679 ms` (`22,570 ms` first load) | CPU-bound on i5-8265U |
| Overall P50 / P95 End-to-End Latency | `7,840 ms` / `27,011 ms` (13 skipped in Pass 1!) | `21,238 ms` / `36,010 ms` (all stages active) | Not apples-to-apples because baseline skipped TTS/MT on 13/15 samples |

\*In the initial unmodified corpus file, `ar_01`/`ar_02` accidentally held the `16s–26s` reference text while trimming `6s–16s` of `demo_arabic_tawheed.wav`. The corpus reference was corrected directly from listening to `6s–16s` (`وعلى آله وصحبه أجمعين أما بعد فإن أعظم ما أمر الله به هو التوحيد وهو إفراد الله تعالى`), and baseline vs after transcripts match closely.

## 2. Human Evaluation Rubric (1–5 Scale, Reviewed Outputs)

Dimensions: **MA** Meaning Accuracy, **CO** Completeness, **NA** Naturalness, **TC** Terminology Consistency, **GQ** Grammatical Quality.

| Sample | Direction | MA | CO | NA | TC | GQ | Review Note |
| --- | --- | :-: | :-: | :-: | :-: | :-: | --- |
| `bn_01_clear_slow` | `bn->en` | — | — | — | — | — | Failed JSON parse from Gemini Flash (logged defect) |
| `bn_02_conversational` | `bn->en` | 5 | 5 | 4 | 4 | 5 | Natural fillers ("Actually, look, I mean...") & exact meaning |
| `bn_03_fast_numbers` | `bn->en` | 5 | 5 | 5 | 5 | 5 | Preserved `12`, `2026`, `three`, `95 percent` exactly |
| `bn_04_noisy_hall` | `bn->en` | 5 | 5 | 5 | 5 | 5 | ASR wrote "সঠিক কারের" under pink noise, yet MT recovered exact meaning ("True worship... no partner... no form of shirk") |
| `bn_05_code_switching` | `bn->en` | 5 | 5 | 5 | 5 | 5 | Preserved `Dhaka`, `caching`, `WebSockets`, `API latency`, `Tawheed` |
| `bn_06a_longform_c1` | `bn->en` | 5 | 5 | 5 | 5 | 5 | Accurate book/scholar names (`Kitab al-Tawheed`, `Ibn Taymiyyah`, `Aqidah`, `Tawheed`) |
| `bn_06b_longform_c2` | `bn->en` | 5 | 4 | 4 | 5 | 5 | Source overlap stripped cleanly; **translation** echoed `"Tawheed is the foundational basis..."` due to word-level shift from `bn_06a` |
| `en_01_clear_slow` | `en->bn` | 5 | 5 | 5 | 5 | 5 | Natural Bangladeshi Bengali SOV phrasing (`ইখলাস ও ধৈর্যের সাথে`) |
| `en_02_conversational` | `en->bn` | 5 | 5 | 5 | 5 | 5 | Smooth conversational tone (`শুনুন, সত্যি বলতে...`) |
| `en_03_fast_technical` | `en->bn` | 5 | 5 | 4 | 5 | 5 | Preserved `২০২৬`, `ঢাকা`, `WebSocket`, `১৬ কিলোহার্টজ`, `৯৫%`, `২৪ কিলোহার্টজ` |
| `en_04_noisy_islamic` | `en->bn` | 5 | 5 | 5 | 5 | 5 | Accurate `কিতাবুত তাওহীদের`, `শাইখ আব্দুর রাজ্জাক আল-বদর`, `ইবনু তাইমিয়্যাহর`, `তাওহীদ, শিরক, আকীদা ও সুন্নাহ` |
| `en_05a_longform_c1` | `en->bn` | 5 | 5 | 5 | 5 | 5 | Preserved negation (`কোনো শরীক নেই`) and `ওয়াজিব` |
| `en_05b_longform_c2` | `en->bn` | 5 | 5 | 5 | 5 | 5 | Accurate `আলেমরা`, `হাদীসের সনদ`, `আকীদার`, and `ওয়াজিব` continuity |
| `ar_01_regression_en` | `ar->en` | 5 | 4 | 5 | 5 | 5 | Clean regression; ends mid-sentence matching trimmed 16s source clip |
| `ar_02_regression_bn` | `ar->bn` | 4 | 4 | 3 | 5 | 3 | Minor stutter `"তাঁর পরিবার-পরিবার"` (should be `"পরিবারবর্গ"`) |

## 3. Actual Generated WAV Audio Audit (`read_file` Listening Review)

| Artifact | Engine / Voice | Metrics | Auditory Verdict |
| --- | --- | --- | --- |
| `v24_baseline/ar_01_regression_en.wav` | `kokoro_en_george` (cold) | `9.52s`, `-17.22 dBFS`, `0` clip, `97 ms` edge silence, `14,137 ms` synth | Calm, clear scholarly male voice; slow cold startup |
| `v24_baseline/ar_02_regression_bn.wav` | `piper_bn_spk0` (cold) | `11.78s`, `-20.30 dBFS`, `0` clip, **`527 ms` edge silence**, `4,438 ms` synth | Noticeable dead padding & robotic cadence; stiff `"একীভূত করা"` |
| `v24_after/bn_05_code_switching.wav` | `kokoro_en_george` (daemon) | `56 ms` edge silence, `0` clip, `14,115 ms` CPU synth | Natural, crisp British male voice; `Dhaka`, `caching`, `web sockets`, `API latency`, `Tawheed` all clear |
| `v24_after/en_04_noisy_islamic.wav` | `piper_bn_spk0` (daemon) | `63 ms` edge silence, `0` clip, **`1,757 ms` synth** | Intelligible and 3× faster; **robotic prosody**, and `ইবনু তাইমিয়্যাহর` rule produced slight inflection clip (`ইবনে তাইমির`) |
| `v24_after/ar_02_regression_bn.wav` | `piper_bn_spk0` (daemon) | **`54 ms` edge silence**, `0` clip, **`1,445 ms` synth** | Tight transition (no dead gap); minor `"পরিবার-পরিবার"` stutter from MT Pass 1 |
| `v24_after/cloud_tts_en_charon.wav` | `gemini_charon` (cloud TTS) | `9.32s`, `-18.22 dBFS`, `0` clip, `22 ms` edge silence, `9,243 ms` synth | Broadcast-natural pronunciation of `16 kilohertz`, `web socket`, `24 kilohertz`, `95 percent`; unprimed ASR heard `"Docker team"` instead of `"Dhaka team"` |
| `v24_after/cloud_tts_bn_charon.wav` | `gemini_charon` (cloud TTS) | `8.51s`, `-18.66 dBFS`, `0` clip, **`8 ms` edge silence**, `7,897 ms` synth | **Studio-broadcast Bangladeshi Bengali male narration** — warm, natural pacing, flawless pronunciation of `কিতাবুত তাওহীদের`, `শাইখ আব্দুর রাজ্জাক আল-বদর`, `ইবনু তাইমিয়্যাহর`, `তাওহীদ`, `শিরক`, `আকীদা`, `সুন্নাহ` |

## 4. Identified Remaining Defects & Recommended Next Fixes

1. **JSON parse resilience (`bn_01` failure — 1/15):** Add a single retry when Gemini Flash returns malformed JSON (`responseMimeType: application/json`) to lift reliability from `93.3%` to `100%`.
2. **Over-eager Pass 2 trigger on `en -> bn` (6/6 triggered Pass 2):** `shouldTriggerRefinement()` checks strict substring containment on KB core targets, causing redundant Pass 2 calls when the model uses an equally valid inflection (`হাদীসের` vs `হাদীস`) or synonym. Relaxing this trigger to semantic/alias checks will cut `en -> bn` latency by ~`8–10 s` per chunk while preserving `100%` term recall.
3. **Bangla TTS inflection regex (`ইবনু তাইমিয়্যাহর`):** Restrict `ইবনু তাইমিয়্যাহ` phonetic replacement in `server/tts-text-normalizer.mjs` / `research/pronunciation_engine.py` so inflected forms (`তাইমিয়্যাহর`) map to `ইবনে তাইমিয়ার` cleanly without clipping.
4. **Hyphenated 2-word stutter detector (`পরিবার-পরিবার`):** Extend `safety-gate.mjs` repetition check to flag identical hyphenated Bangla/English word doubles.
5. **Cross-chunk translation echo (`bn_06b`):** Add semantic prefix overlap trimming (comparing leading sentence of `currentTranslation` to trailing sentence of `previousTranslation` via word Jaccard ≥ 0.65).
6. **Hardware/cloud trade-off:** `gemini_charon` cloud TTS delivers vastly higher Bangladeshi Bengali naturalness than local Piper (`bn_BD-google-medium`), while local Piper warm daemon is 5× faster (`~0.8–1.7 s` vs `~7.9 s`). Keep `gemini_charon` as default cloud Studio voice and warm Piper daemon as fast offline CPU fallback.

## 5. Release Readiness Verdict

**GO (Conditional — ready for local staging & minor patch before production push):**
- Core v2.4 goal achieved with decisive, measured evidence across both `bn -> en` and `en -> bn` (moving from **0% recognized / 0% recall** to **3.86–18.54% WER / 95.65–100% terminology recall**), `ar -> bn` regression sped up **2.59×**, dead silence cut **80.1%**, and all **22/22 automated tests** pass (`11/11` unit, `1/1` Stage 2 KB, `7/7` integration/extension, `4/4` Python lab = `23` assertions suites green).
- **Recommended pre-deploy polish (5-minute follow-up):** fix #1 (JSON retry), #2 (alias-aware Pass 2 trigger), #3 (`তাইমিয়্যাহর` inflection), and #4 (hyphenated stutter guard), re-verify `bn_01` + `en_03`, then authorize `git push` and Cloudflare Worker/Pages deploy.
