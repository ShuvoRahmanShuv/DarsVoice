# DarsVoice Wave 2 — English & Bangladeshi Bengali TTS Evaluation

> **Date:** December 27, 2026  
> **Hardware:** CPU-only inference (`0 GB` GPU required for all tested voices; executed on Colab Intel Xeon CPU, 0.00 CCU spent)  
> **Playable Audio Samples:** [test-artifacts/wave2/tts_samples/](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/) (`14` WAV files, `22,050 Hz` mono 16-bit PCM)  
> **Raw Evidence:** [research/benchmark_wave2.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_wave2.json) · [task_tts_wave2_eval.json](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/colab_results/artifacts/task_tts_wave2_eval.json)

---

## 1. Individual Voice Model License Audit (CRITICAL LEGAL CATCH)

Per DarsVoice's strict compliance standard, every **individual voice checkpoint's training dataset license** was inspected directly from its Hugging Face `MODEL_CARD` — not merely the TTS engine's license:

| Voice Model | Engine License | Individual Voice / Dataset License | Public Charitable / Sponsored Safe? |
| :--- | :--- | :--- | :---: |
| **`rhasspy/piper-voices` — `bn_BD-google-medium`** (`73.23 MB`, 16 speakers) | `MIT` | **OpenSLR 37 (`CC BY-SA 4.0`) + CMU Indic (`CMU Permissive`)**; finetuned from `hifi_tts_92` (`CC BY 4.0`) | **YES** (attribution + ShareAlike on modified weights; zero `NC` restriction) |
| **`rhasspy/piper-voices` — `en_US-ryan-medium`** (`60.29 MB`, 1 speaker) | `MIT` | **Kaggle `ryanspeech` (`CC BY-NC-SA 4.0`)** — **NON-COMMERCIAL RESTRICTION!** | **NO — BLOCKED** for public charitable/sponsored deployment |
| **`rhasspy/piper-voices` — `en_US-joe-medium`** (`60.29 MB`, 1 speaker, added control) | `MIT` | **OHF-Voice (`CC0`)** + `rdh` base model (`CC0`) — **Public Domain** | **YES** (unrestricted) |
| **`EMTIAZZ/bangladeshi-bangla-tts-vits`** (`951.59 MB`, 1 female speaker) | `MPL-2.0` (`coqui-tts`) | **`Apache 2.0`** (custom Bangladeshi Bangla dataset by Emtiaz Uddin Ahmed) | **YES** (permissive; verify upstream dataset terms if redistributing training scripts) |

> **Key Takeaway:** Assuming `en_US-ryan-medium` was `MIT` because Piper is `MIT` would have introduced a **`CC BY-NC-SA 4.0` legal blocker**. Always check each voice's `MODEL_CARD`.

---

## 2. Measured CPU Performance & Audio Signal Metrics

All four voices generated clean, non-silent `22,050 Hz` mono WAV files with zero GPU memory:

| Voice | Model Size | Cold Load (s) | Avg CPU Synth (s) | Avg Audio Dur (s) | Avg CPU RTF | Speed vs RT | RMS Range (dBFS) | GPU Required |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`piper_bn_BD_google_medium`** (spk 0/1/2) | `73.23 MB` | `5.785 s` | `1.995 s` | `8.73 s` | **`0.2274`** | **`4.40×` RT** | `-18.7` to `-15.5` | `0 GB` (CPU) |
| `piper_en_US_ryan_medium` *(NC-blocked)* | `60.29 MB` | `3.125 s` | `2.135 s` | `9.02 s` | `0.2342` | `4.27×` RT | `-17.1` to `-15.5` | `0 GB` (CPU) |
| **`piper_en_US_joe_medium`** *(CC0 control)* | `60.29 MB` | `2.960 s` | **`1.389 s`** | `9.50 s` | **`0.1462`** | **`6.84×` RT** | `-21.4` to `-19.8` | `0 GB` (CPU) |
| **`emtiazz_bn_vits`** *(Apache 2.0)* | `951.59 MB` | `32.387 s` | `8.705 s` | `11.41 s` | `0.7631` | `1.31×` RT | `-17.2` to `-15.6` | `0 GB` (CPU; slow) |

---

## 3. Direct Human-Auditory Evaluation (All 14 WAV Files Listened To)

Automated metrics (`RMS`, `RTF`) cannot detect mispronounced theological terms. Every single generated WAV file was listened to directly and audited for **Tawheed, Shirk, Aqeedah, Sunnah, Hadith, Salaf, Ibn Taymiyyah, Abdul Razzaq al-Badr, and Islamic scholarly expressions**:

### 3.1 Bangladeshi Bengali Voices

#### A. Piper `bn_BD-google-medium` (`spk0`, `spk1`, `spk2`)
- **Speaker Audition (`bn_01`):**
  - **`speaker_id=0`** ([piper_bn_BD_google_medium_spk0_bn_01_tawheed_shirk_badr.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_bn_BD_google_medium_spk0_bn_01_tawheed_shirk_badr.wav)): Best overall — crisp, steady male Bangladeshi pace (`7.87 s`), clear articulation.
  - **`speaker_id=1`** ([piper_bn_BD_google_medium_spk1_bn_01_tawheed_shirk_badr.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_bn_BD_google_medium_spk1_bn_01_tawheed_shirk_badr.wav)): Deeper, slightly slower (`9.16 s`), also well-suited for calm lecture narration.
  - **`speaker_id=2`** ([piper_bn_BD_google_medium_spk2_bn_01_tawheed_shirk_badr.wav](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_bn_BD_google_medium_spk2_bn_01_tawheed_shirk_badr.wav)): Slightly more breathy/nasal (`8.98 s`).
- **Pronunciation Strengths:** Clearly intelligible on `কিতাবুত তাওহীদ`, `আকীদা`, `ইমাম বুখারী`, `সালাফে সালিহীন`, `মানহাজ`, `তাফসীর`, `জিন ও মানুষকে`, `ইবাদত`, and `আল্লাহই সর্বাধিক জ্ঞাত`.
- **Audible Weaknesses Reported Honestly:**
  1. **Robotic `espeak-ng` edge:** Audible slight metallic buzz typical of `espeak-ng` + VITS models.
  2. **`শিরক` (Shirk):** Final `ক` was swallowed/weakened, sounding like **"shiro" / "shirok"**.
  3. **`সুন্নাহ` (Sunnah):** Trailing `হ` caused misreading as **"shunno" / "shunnao"**.
  4. **Trailing `হ` epenthesis:** `ইবনু তাইমিয়্যাহ`, `রাহিমাহুমুল্লাহ`, `সহীহ`, and `আহলুস সুন্নাহ` received an extra audible `-ho`/`-o` vowel at the end.
  5. **Hyphen slurring:** `আবদুর রাযযাক আল-বদর` ran together without a clean pause at the hyphen.

#### B. `EMTIAZZ/bangladeshi-bangla-tts-vits` (`Apache 2.0`, Female Voice)
- **Samples Audited:** [emtiazz_bn_vits_bn_01](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/emtiazz_bn_vits_bn_01_tawheed_shirk_badr.wav), [bn_02](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/emtiazz_bn_vits_bn_02_scholars_salaf_hadith.wav), [bn_03](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/emtiazz_bn_vits_bn_03_quran_quote_scholarly_cue.wav).
- **Pronunciation Strengths:** Noticeably **warmer, smoother, more natural human Bangladeshi timbre** than Piper (minimal synthetic buzz, pleasant female newsreader cadence).
- **Audible Weaknesses Reported Honestly:**
  1. **Worse Arabic/Islamic conjunct & loanword glitches than Piper:**
     - `ইসলাম` slurred into **"Ishonam"**!
     - `আল-বদর` split at the hyphen into **"Alo Bodor"** (*"light Badr"*)!
     - `সুন্নাহ` became **"shunnonaho"**!
     - `শিরক` lost final `ক` (**"shiro"**).
     - `ইবনু তাইমিয়্যাহ` → **"Ibonu Taimiyyaho"**; `সহীহ` → **"shohio"**; `রাহিমাহুমুল্লাহ` → **"Rahimahumullaho"**.
  2. **Heavy CPU & Memory Cost:** `951.6 MB` checkpoint (`13×` larger than Piper), `32.4 s` cold load, and **`RTF 0.7631`** on CPU (`8.7 s` per sentence — too tight for real-time CPU streaming with zero burst margin).
  3. **Single female speaker only:** Less ideal when matching male Masjid al-Haram / Nabawi scholars unless a male Bangladeshi voice is also available.

### 3.2 English Voices (`en_US-ryan-medium` & `en_US-joe-medium`)
- **Samples Audited:** [ryan_en_01](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_ryan_medium_en_01_tawheed_shirk_badr.wav), [ryan_en_02](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_ryan_medium_en_02_scholars_salaf_hadith.wav), [ryan_en_03](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_ryan_medium_en_03_quran_quote_scholarly_cue.wav), [joe_en_01](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_joe_medium_en_01_tawheed_shirk_badr.wav), [joe_en_02](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_joe_medium_en_02_scholars_salaf_hadith.wav), [joe_en_03](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave2/tts_samples/piper_en_US_joe_medium_en_03_quran_quote_scholarly_cue.wav).
- **CRITICAL MISPRONUNCIATIONS HEARD IN BOTH ENGLISH VOICES (Unacceptable Without Phonetic Lexicon):**
  1. **`"Sunnah"` → `"son of"`** (*"and the son of the Prophet"* instead of *"and the Sunnah of the Prophet"*!) — **severe semantic distortion!**
  2. **`"Allah's"` → `"Alice"`** (*"may Alice peace and blessings be upon him"*!) and `"Allah Almighty"` → **`"Al Almighty"`** in `joe`.
  3. **Systematic Arabic loanword mangling:** `Tawheed` → *"Toheed"*, `Aqeedah` → *"Akida"*, `Abdul Razzaq al-Badr` → *"Abdul Rizzack al-Batter/al-Better"*, `Hadith` → *"Had-ith"*, `Tafsir` → *"Taf-ser"*, `Ahl al-Sunnah wal-Jama'ah` → *"all al-son-uh wall jam-ah"*.
- **Timbre & Speed:** `ryan` sounds slightly cleaner and livelier than `joe`, while `joe` is faster (`RTF 0.1462` vs `0.2342`), deeper, slightly quieter (`-20 dBFS`), and legally unrestricted (`CC0`).

---

## 4. Mandatory Fix & TTS Recommendation

1. **Mandatory Zero-Cost Phonetic Pre-Normalizer Before TTS (Both Languages):**
   - **Bengali TTS pre-normalizer:** Remove hyphens in Arabic names (`আল-বদর` → `আল বদর`), test hasanta/shortened endings for trailing `হ` (`সুন্নাহ` → `সুন্না`, `সহীহ` → `সহি`, `তাইমিয়্যাহ` → `তাইমিয়া`, `রাহিমাহুমুল্লাহ` → `রাহিমাহুমুল্লা`), and tune `শিরক` spelling (`শিরিক` vs `শির্ক`) with auditory verification.
   - **English TTS IPA / phonetic lexicon:** Pass explicit Piper `[[ ... ]]` IPA phoneme overrides for the top 80 Stage 2 Islamic terms (`Allah` / `Allah's`, `Sunnah`, `Tawheed`, `Shirk`, `Aqeedah`, `Hadith`, `Tafsir`, `Salaf`, `Ibn Taymiyyah`, `al-Badr`, `Ahl al-Sunnah wal-Jama'ah`).
2. **Current Best Open-Weight Choices:**
   - **Bangladeshi Bengali:** **`Piper bn_BD-google-medium` (`speaker_id=0` / `1`, `CC BY-SA 4.0 + CMU`, `RTF 0.227` CPU, `73 MB`)** + Bangla phonetic pre-normalizer. Keep `EMTIAZZ` VITS as an offline quality reference (too slow on CPU at `RTF 0.763` and worse on `ইসলাম`/`আল-বদর`).
   - **English:** **`Piper en_US-joe-medium` (`CC0`, `RTF 0.146` CPU, `60 MB`)** + mandatory IPA Islamic pronunciation lexicon — OR evaluate `hexgrad/Kokoro-82M` (`Apache 2.0`) in Wave 3 for higher naturalness. **Permanently reject `en_US-ryan-medium`** for public production due to its `CC BY-NC-SA 4.0` dataset license.
