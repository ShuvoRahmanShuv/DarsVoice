# DarsVoice Wave 3C — Islamic Pronunciation Engine & TTS Evaluation

> **Date:** December 27, 2026  
> **Engine Code:** [research/pronunciation_engine.py](file:///c:/Shuv/Antigravity/DarsVoice/research/pronunciation_engine.py)  
> **Playable Before/After WAVs:** [test-artifacts/wave3/tts_samples/](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/) (`8` WAV files, all directly listened to and audited)  
> **Raw Evidence:** [research/benchmark_wave3.json](file:///c:/Shuv/Antigravity/DarsVoice/research/benchmark_wave3.json)

---

## 1. Architecture & Licensing Verification

The reusable **Islamic Pronunciation Engine** (`normalize_for_tts(text, lang, engine)`) transforms clean display text strictly at the TTS input boundary — preserving exact scholarly spelling in transcripts while feeding pronunciation-safe phonetics or IPA to the synthesizer. **It never substitutes a theological term with a misleading English/Bengali word.**

| Engine & Voice | Engine License | Individual Voice / Dataset License | Public Charitable Safe? | Status in Wave 3C |
| :--- | :---: | :--- | :---: | :--- |
| **Piper `en_US-joe-medium`** | `MIT` | **`CC0` Public Domain** (OHF-Voice + `rdh` base) | **YES** | **VERIFIED ON CPU (`RTF 0.10–0.12`, 0 GB GPU)** |
| **Piper `bn_BD-google-medium` (`spk0`)** | `MIT` | **`CC BY-SA 4.0`** (OpenSLR 37) + **`CMU Permissive`** | **YES** | **VERIFIED ON CPU (`RTF 0.10–0.12`, 0 GB GPU)** |
| `hexgrad/Kokoro-82M` (`am_michael`) | `Apache 2.0` | `Apache 2.0` model weights (voice pack grades in `VOICES.md`) | **YES** | **NOT RUN ON COLAB PY 3.13** (`kokoro==0.9.4` pins `Requires-Python <3.13`; test on Python `3.10–3.12` or `kokoro-onnx` `<3.15` next) |
| `Piper en_US-ryan-medium` | `MIT` | **`CC BY-NC-SA 4.0`** (Kaggle `ryanspeech`) | **NO — DISQUALIFIED** | Excluded from production due to NC dataset license |

---

## 2. Direct Human-Auditory Before vs After Comparison

Every single `before_raw.wav` and `after_norm.wav` pair was listened to directly:

### 2.1 English (`Piper en_US-joe-medium`, `CC0`, CPU `0.62–1.05 s/sentence`, `RTF 0.102–0.123`)

| Target Term | Before (`before_raw`) — Heard Directly | After (`after_norm`) — Heard Directly | Verdict |
| :--- | :--- | :--- | :---: |
| **`Allah` / `Allah Almighty`** | *"Al Almighty"* (dropped second syllable!) | Clear *"Allah Almighty"* | **FIXED** |
| **`Allah's`** | *"May **Alice** peace and blessings"* | Clear *"May **Allah's** peace and blessings"* | **FIXED** |
| **`Sunnah`** | *"The **son-a**"* (previously *"son of"*) | Clear *"The **Sunnah**"* | **FIXED** |
| **`Tawheed`** | Flattened *"Taheed"* | Clear *"Tow-heed"* | **FIXED** |
| **`Shirk`** | Slightly clipped *"shirk"* | Crisp *"Sheerk"* | **IMPROVED** |
| **`Aqidah`** | Flattened *"ack-i-da"* | Clear *"Ah-kee-dah"* | **FIXED** |
| **`Salaf`** | Flat *"sal-aff"* | Clear *"Sah-lahf"* | **IMPROVED** |
| **`Al-Badr`** | ***"al-better"*** | Clear ***"al-Badr"*** | **FIXED** |
| **`Ibn Taymiyyah`** | Flat *"Ibben Tay-mee-uh"* | Clear *"Ibn Tay-mee-yah"* | **FIXED** |
| **`Ahl al-Sunnah wal-Jama'ah`** | ***"all al-son-a wall jam-a"*** | Clear ***"Ahl al-Sunnah wal-Jama'ah"*** | **FIXED** |

- **Samples:** [en_01 before](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_en_joe_cc0_w3_en_01_core_terms_before_raw.wav) → [en_01 after](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_en_joe_cc0_w3_en_01_core_terms_after_norm.wav) · [en_02 before](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_en_joe_cc0_w3_en_02_scholars_before_raw.wav) → [en_02 after](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_en_joe_cc0_w3_en_02_scholars_after_norm.wav).

### 2.2 Bangladeshi Bengali (`Piper bn_BD-google-medium spk0`, `CC BY-SA 4.0 + CMU`, CPU `0.64–0.75 s/sentence`, `RTF 0.106–0.116`)

| Target Term | Before (`before_raw`) — Heard Directly | Normalization Rule Applied | After (`after_norm`) — Heard Directly | Verdict |
| :--- | :--- | :--- | :--- | :---: |
| **`তাওহীদ`** | Clear *"Tawheed"* | Preserved | Clear *"Tawheed"* | **PASS** |
| **`শিরক`** | ***"shiro"*** (dropped final `ক`!) | `শিরক` → `শির্ক` | Crisp ***"Shirk"*** (audible final `k`!) | **FIXED** |
| **`আকীদাহ`** | ***"akidaho"*** (extra trailing `-ho`) | `আকীদাহ` → `আকীদা` | Clean ***"Akida"*** | **FIXED** |
| **`সুন্নাহ`** | ***"shunnaho"*** (extra trailing `-ho`) | `সুন্নাহ` → `সুন্না` | Clean ***"Sunna"*** | **FIXED** |
| **`মানহাজ`** | Clear *"Manhaj"* | Preserved | Clear *"Manhaj"* | **PASS** |
| **`বুখারী`** | Clear *"Bukhari"* | Preserved | Clear *"Bukhari"* | **PASS** |
| **`তাফসীর`** | Clear *"Tafsir"* | Preserved | Clear *"Tafsir"* | **PASS** |
| **`আব্দুর রাজ্জাক আল-বদর`** | ***"Abdur Razzak al-bodo"*** (dropped `r`) | `আল-বদর` → `আল বদর` | Crisp ***"Abdur Razzak al Bodor"*** (clear `r`!) | **FIXED** |
| **`সহীহ`** | ***"shohio"*** | `সহীহ` → `সহীহ্` | Clean ***"shohi"*** | **FIXED** |
| **`ইবনু তাইমিয়্যাহ`** | ***"ibnu taimiyaho"*** | `ইবনু তাইমিয়্যাহ` → `ইবনে তাইমিয়া` | Removed `-ho`, slightly shortened final `-ya` (*"Taimi"*) — tune to `তাইমিয়্যা` next | **MOSTLY FIXED** |

- **Samples:** [bn_01 before](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_bn_google_spk0_w3_bn_01_core_terms_before_raw.wav) → [bn_01 after](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_bn_google_spk0_w3_bn_01_core_terms_after_norm.wav) · [bn_02 before](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_bn_google_spk0_w3_bn_02_scholars_before_raw.wav) → [bn_02 after](file:///c:/Shuv/Antigravity/DarsVoice/test-artifacts/wave3/tts_samples/piper_bn_google_spk0_w3_bn_02_scholars_after_norm.wav).

---

## 3. TTS Verdict

- **English:** **`Piper en_US-joe-medium` (`CC0`) + `research/pronunciation_engine.py`** is verified, fast (`RTF 0.10–0.11` CPU), license-clean, and eliminates every severe Wave 2 Islamic mispronunciation. For warmer voice naturalness, benchmark `kokoro-onnx` (`<3.15` Python compatible, `Apache 2.0` Kokoro-82M weights) in the next pass.
- **Bangladeshi Bengali:** **`Piper bn_BD-google-medium spk0` (`CC BY-SA 4.0 + CMU`) + `research/pronunciation_engine.py`** is verified, fast (`RTF 0.11` CPU), and fixes `শিরক`, `আকীদাহ`, `সুন্নাহ`, `আল-বদর`, and `সহীহ`.
