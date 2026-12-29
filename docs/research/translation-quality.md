# DarsVoice 2.2 — Translation Quality Research, Audit & Upgrade Plan

> **Scope:** Grounded translation-studies framework + audit of DarsVoice's verified Wave 1–3 and v2.1 baselines (`gemini-3.5-flash-lite`, `gemini-4-live-translate`, `openai/whisper-large-v3-turbo`, `snakers4/silero-vad`, and `Qwen/Qwen3-8B-Q4_K_M`).  
> **Budget:** `$0.00` (local scripts + free-tier API only).  
> **Integrity rule:** Zero fabricated citations, zero copied book passages, zero unverified accuracy claims.

---

## 1. Translation Theory Foundations Applied to Classical Islamic Lectures

### A. Mona Baker — *In Other Words: A Coursebook on Translation* (3rd ed., Routledge, 2018)

Key frameworks from Baker directly explain the failure modes observed in DarsVoice's earlier Arabic → English / Bengali runs:

1. **Equivalence at and above word level:** Classical Islamic terms (`الوجوب`, `إسناده`, `التكييف`, `العبادة`, `الركن`, `المستحب`) are non-isomorphic technical legal/theological terms. Translating them via general-domain probability maps causes severe doctrinal reversals (e.g., Wave 2 NF4 rendering `الوجوب` as *অপরাধ* = "crime", or `إسناده` as *ইস্তেমাল* = "usage"). Solution: selective, source-book-prioritized glossary grounding plus a deterministic post-translation safety gate.
2. **Grammatical & thematic cohesion (Arabic → English/Bengali):** Classical Arabic lectures rely on long chains of *wa-* (`و`), *fa-* (`ف`), resumptive pronouns (*damir*), and elliptical references back to a scholar, ruling, or verse spoken 5–15 seconds earlier. Baker's cohesion principle shows that translating isolated 5–9 s chunks breaks pronominal anaphora and discourse markers (`أما بعد`, `فإن`, `وهذا`). Solution: **dual rolling context** (both previous Arabic utterances AND previous target-language translations) marked strictly as non-retranslatable context.
3. **Pragmatic equivalence & discourse fillers:** Live Masjid al-Haram and Masjid an-Nabawi lectures mix Classical Arabic (*Fusha*) with Gulf/Najdi/Hijazi spoken discourse pivots (`يعني`, `طيب`, `هذي`, `وش`, `نشوف`, `خلّونا`, `يا إخوان`). Literal glossing of spoken fillers clogs spoken TTS delivery, while ignoring their pragmatic cue loses rhetorical emphasis or contrast. Solution: explicit instruction to smooth hesitations/stutters while preserving rhetorical transitions and natural honorifics.

### B. Eugene A. Nida & Charles R. Taber — *The Theory and Practice of Translation* (Brill, 1969)

Nida & Taber distinguish **formal correspondence** (tracking source surface syntax) from **dynamic/functional equivalence** (producing natural receptor-language syntax while preserving source meaning):

1. **Arabic VSO / nominal-chain restructuring → Bengali SOV:** Direct calquing of Arabic Verb-Subject-Object or multi-clause `قال ... أن ...` chains produces stiff, hard-to-listen-to Bengali TTS output. Restructuring into natural, dignified Subject-Object-Verb (SOV) Bangladeshi Bengali dramatically improves listening comprehension without changing meaning.
2. **Genre boundary rule (strict faithfulness vs. over-domestication):** Because Duroos contain **Qur'anic quotations, Prophetic Hadith, and legal definitions**, dynamic equivalence applies strictly to syntactic flow and clarity—**never** to paraphrasing technical terms, adding theological commentary, omitting negations (`لا شريك له`, `من غير تحريف`), or softening legal rulings (`واجب` vs. `مستحب` vs. `حرام`).

### C. Streaming ASR, VAD & Live Translation Findings

From DarsVoice's verified Wave 1–3 measurements and official model docs:

- **Silero VAD (`MIT`) + `openai/whisper-large-v3-turbo` (`MIT`):**
  - Wave 2 fixed `15s + 1s` cuts (no VAD): `58.93%` WER, `14` stitched duplicates.
  - Wave 2 fixed `30s + 1s` cuts (no VAD): `4.29%` WER, `1` silence hallucination (`ترجمة نانسي قنقر`).
  - Wave 3B pause-aligned `vad_recorded_20_28s`: **`3.57%` WER**, `0` duplicates, `0` silence hallucinations, `1.515 GB` VRAM flat across 1-hour (`3600 s`) simulation (`0.000 GB` drift).
  - Wave 3B pause-aligned `vad_live_5_9s`: **`3.57%` WER**, `1.24%` CER, `0` omitted words, `0` hallucinations, `1.521 s` first-chunk compute (`5.96×` RT).
- **Direct Open-Weight Bengali MT Comparison (`Qwen3-8B-Q4_K_M` vs Non-LLMs):**
  - Non-LLM multilingual models (`MADLAD-400-3B` `3.12%`, `M2M100-1.2B` `5.63%`, `OPUS-MT` `14.37%`) failed Classical Arabic → Bengali and failed Surah 51:56.
  - `Qwen3-8B-Q4_K_M` (`llama.cpp` CUDA) reached `84.25%` (Path A direct) and `87.00%` (Path C KB-grounded EN pivot), eliminating both Wave 2 critical errors—but mid-clause 5–9 s fragments still caused severe mistranslation (`وعلى آله وأصحابه أجمعين` → *"take revenge"*), proving why live mode requires rolling context and Gemini Live/Flash free-tier baselines.
- **v2.1 `gemini-3.5-flash-lite` + Stage 2 KB (214 entries) Baseline (`benchmark_eval_v2.json`, 8 segments):**
  - English: **`97.62%`** terminology recall, `0` critical errors, `0` negation warnings, `1881 ms` avg latency.
  - Bengali: **`90.48%`** terminology recall, `0` critical errors, `0` negation warnings, `3976 ms` avg latency.

---

## 2. Specific Pipeline Gaps Identified Before v2.2

| # | Gap in DarsVoice v2.1 | Failure Risk in Live 1–3 h Duroos | v2.2 Fix Implemented |
| :-: | :--- | :--- | :--- |
| 1 | **Single-language rolling context only** (`rollingArabicContext`) | Pronoun/verb drift and inconsistent term choice across consecutive English or Bengali chunks (e.g., switching `তাওহীদ` ↔ `একত্ববাদ` or `Imam` ↔ `scholar`). | Dual rolling context (`rollingArabicContext` + `rollingTargetContext`, last 3–4 utterances, strictly marked non-retranslatable). |
| 2 | **No boundary-overlap deduplication** | When pause-aligned audio chunks overlap or a speaker restarts a phrase across boundaries, TTS repeats words twice. | Pure ESM `server/text-continuity.mjs` (`deduplicateBoundaryOverlap`) strips exact leading 2–8 word overlaps against previous target output while preserving legitimate repetitions inside one utterance. |
| 3 | **Missing Gulf/spoken filler & syntax restructuring guidance** | Live Haramain lectures mix Classical Arabic with `يعني`, `طيب`, `هذي`, `وش`, `نشوف`; literal calques hurt Bengali listening clarity. | Updated `server/prompts.mjs`, `server/modular-service.mjs`, and `worker/src/index.mjs` with Nida-Taber Arabic VSO → Bengali SOV flow + smooth Gulf/spoken filler handling. |
| 4 | **No guard for unspoken Hadith grades or numeral/date/chapter drift** | A model may hallucinate `Sahih`/`Authentic`/`সহীহ`/`হাসান`/`জয়ীফ` when the speaker only said `روى حديثا`, or alter spoken numbers (`40`, `51:56`, `656`, `5`). | Added `extractSpokenNumbers` (`server/text-continuity.mjs`) + `UNSPOKEN_GRADE_INSERTED` and `NUMERAL_DRIFT_RISK` rules in `server/safety-gate.mjs` and mirrored in `worker/src/index.mjs`. |
| 5 | **Benchmark blind to spoken transitions, numerals, continuity & uncertain Hadith** | Original 8 segments only tested clean written Classical Arabic sentences. | Expanded `research/benchmark_dataset.json` from `8` → `12` segments (`seg_09_gulf_spoken_transition`, `seg_10_numbers_dates_chapters`, `seg_11_context_continuity_pair`, `seg_12_uncertain_hadith_guard`). |

---

## 3. v2.2 BEFORE vs AFTER Benchmark Results (`gemini-3.5-flash-lite`)

Measured via `node scripts/eval-human-benchmark.mjs` (`32` total API calls, paced at `5.2 s` inside the `$0.00` free-tier `15 RPM` limit). Raw JSON: [research/benchmark_v22_results.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_v22_results.json). The benchmark dataset (`research/benchmark_dataset.json`, 12 segments) was **not** modified to inflate scores.

| Language | Window | Recall (BEFORE v2.1) | Recall (AFTER v2.2) | Delta | Critical Errors | Unspoken Grades | Numeral Warnings | Negation Warnings | Avg Latency |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **English (`en`)** | Main 8 | `97.62%` (41/42) | `92.86%` (39/42) | `-4.76%` | `0 -> 0` | `0 -> 0` | `0 -> 0` | `0 -> 0` | `1881 ms -> 4504 ms` |
| **English (`en`)** | **Full 12** | **`98.31%`** (58/59) | **`94.92%`** (56/59) | **`-3.39%`** | **`0 -> 0`** | **`0 -> 0`** | **`0 -> 0`** | **`0 -> 0`** | `3049 ms -> 4556 ms` |
| **Bengali (`bn`)** | Main 8 | `90.48%` (38/42) | `85.71%` (36/42) | `-4.77%` | `0 -> 0` | `0 -> 0` | `0 -> 0` | `0 -> 0` | `3976 ms -> 5396 ms` |
| **Bengali (`bn`)** | **Full 12** | **`91.53%`** (54/59) | **`86.44%`** (51/59) | **`-5.09%`** | **`0 -> 0`** | **`0 -> 0`** | **`0 -> 0`** | **`0 -> 0`** | `3896 ms -> 5562 ms` |

### Honest Human Semantic Audit of Every Diff (Why Automated String Recall Dipped)

1. **Zero safety regressions & zero hallucinations across all 24 outputs:** Both EN and BN achieved `0` critical errors, `0` unspoken Hadith grades (notably `seg_12_uncertain_hadith_guard` cleanly preserved uncertainty without injecting `"sahih"` / `"সহীহ"`), `0` numeral drift warnings (`seg_10` preserved `12`, `3`, `728` in both ASCII and Bengali digits `১২`, `৩`, `৭২৮`), and `0` negation warnings.
2. **Orthographic / synonym misses counted by strict substring matching (meaning actually preserved):**
   - `seg_06` EN: `"unlawful"` instead of `"prohibited"` / `"haram"`.
   - `seg_07` EN: `"Kitab al-Tawhid"` (missing double-`e`) and `"al-Lalika'i"` (vowel spelling vs `"lalaka"`).
   - `seg_06` BN: `"মাকরুহ"` (missing long-`ূ` vs `"মাকরূহ"`).
   - `seg_07` BN: `"বারবাহারি"`, `"আজুরি"`, `"লালকাই"` (vowel length variants; all 8 scholars actually present).
   - `seg_08` BN: `"মতপার্থক্য"` (accurate synonym vs `"মতভেদ"`).
   - `seg_11` BN: `"নিয়্যত"` (alternate spelling vs `"নিয়ত"`).
   - `seg_12` BN: `"সততা"` (accurate synonym vs `"সত্যবাদিতা"`).
3. **Two genuine minor BN quality defects flagged for future prompt tuning:**
   - `seg_02` BN omitted explicit `"নাম"` in `"তাওহীদুল আসমা ওয়াস সিফাত"` (used the transliterated compound without repeating `"নাম ও গুণাবলি"`).
   - `seg_05` BN glossed `علة` (*hidden defect*) awkwardly as `"অসুস্থতা (ত্রুটি)"` (*illness/defect*) instead of `"ইল্লাত (সূক্ষ্ম ত্রুটি)"`.
4. **False-positive safety bug discovered & fixed in v2.2 review:** `seg_10_numbers_dates_chapters` (`سنة 728 للهجرة`) triggered `FLAG_UNCERTAIN: PROTECTED_TERM_MISS (term_sunnah)` because bare `سنة` ("year") normalized identically to `سنة` ("Sunnah"). Both `server/safety-gate.mjs` and `worker/src/index.mjs` now exclude bare `سنة` followed by digits or `هجر`/`للهجر` while keeping `السنة` and `سنة النبي` strictly guarded.
5. **Latency trade-off:** Longer Nida-Taber/Baker instructions plus dual rolling context increased free-tier `gemini-3.5-flash-lite` avg latency by `+1.51 s` (EN) and `+1.67 s` (BN). For live speech, keep `gemini-4-live-translate` as Mode A baseline and reserve Mode B modular pipeline for grounded study playback.
