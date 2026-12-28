# DarsVoice Ultimate V1 — Release Verification & Engineering Report

> **Project:** DarsVoice V1 (`C:\Shuv\Antigravity\DarsVoice`)  
> **Operating Budget:** **$0.00** (Permanent Free Sadaqah Jariyah — zero paid APIs, billing, subscriptions, ads, or credit cards)  
> **Primary Lecture Sources:** Al-Masjid al-Haram (`https://youtube.com/@twjehdm`) and Al-Masjid an-Nabawi (`https://youtube.com/@wmngovksa`)

---

## 1. Local Installed VoiceStudio Audit (`VoiceStudio 0.6.1`)

Before installing or downloading new engines, shuv's existing installation on this laptop was inspected directly:

- **Application:** `VoiceStudio 0.6.1` (`Publisher: VoiceStudio contributors`, upstream `https://github.com/plexormedia/voicestudio`)
- **Location:** `C:\Program Files\VoiceStudio\VoiceStudio.exe` (Python 3.11 backend at `C:\Users\HP\AppData\Roaming\VoiceStudio\runtime\project`)
- **Application License:** **`AGPL-3.0-only`** (`LICENSE-NOTICE.md` verified locally)
- **Bundled Model License Registry (`75` models audited from `backend/config/model_licenses.json`):**
  - `k2-fsa/OmniVoice` & `Serveurperso/OmniVoice-GGUF`: **`CC-BY-NC`** + Boson Higgs Audio 2 + Meta Llama 3 terms — **permanently excluded** from DarsVoice.
  - `Breeze-TTS-2`, `Drama-3`, `Llama-OuteTTS`: non-commercial (`NC`) — **permanently excluded**.
  - Only `Systran/faster-whisper-small` was locally cached in `C:\Users\HP\.cache\huggingface\hub`; no permissive Bangladeshi Bengali CPU voice was cached inside VoiceStudio.
- **Architectural Decision:** **Zero AGPL code was copied from VoiceStudio into DarsVoice.** DarsVoice stays 100% permissively licensed and integrates an optional **loopback-only** OpenAI-compatible HTTP TTS adapter (`POST http://127.0.0.1:<port>/v1/audio/speech`) inside Settings (`server/local-tts-service.mjs`) so users running VoiceStudio (with permissive models) or Linux CUDA `Maya 2 Native` locally can connect without AGPL contamination.

---

## 2. Natural TTS Evaluation & Direct Listening Audit (HP EliteBook 840 G6, i5-8265U CPU)

Eight real playable WAV files were generated locally on this laptop using the isolated `.venv-tts` Python 3.12 runtime (`server/tts-worker.py --benchmark` → `test-artifacts/v1_tts_audit/v1_local_tts_benchmark.json`) and directly listened to alongside reference audio from `maya-research/maya2-native`:

| Voice ID | Engine | Verified License | CPU Synth / Audio (RTF) | RMS / Peak / Clips | Direct Auditory Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`libra_en_bob`** | `Ekam/Libra-TTS` (`documentary`) | **Apache-2.0** | `160.79 s / 23.68 s` (`RTF 6.79`) | `-23.1 / -1.5 dBFS` · `0` clips | **Best Natural English Studio Voice.** Warm, deep, calm documentary narration with natural breathing & clear pronunciation of all Islamic terms (`Kitab al-Tawheed`, `Abdul Razzaq al-Badr`, `Shirk`, `Aqidah`, `Sunnah`, `Ibn Taymiyyah`, `Salaf`). Needs GPU (`2.4 GB` VRAM) for live real-time. |
| **`libra_en_omar`** | `Ekam/Libra-TTS` (`calm`) | **Apache-2.0** | `117.88 s / 21.44 s` (`RTF 5.50`) | `-19.1 / -1.5 dBFS` · `0` clips | Warm, calm educational narrator; slightly softer on `Ibn Taymiyyah` than `bob`. |
| **`kokoro_en_george`** | `hexgrad/Kokoro-82M` (`bm_george`) | **Apache-2.0** | `27.94 s / 16.90 s` (`RTF 1.65`) | `-16.6 / -1.5 dBFS` · `0` clips | **Best CPU-Friendly Natural English Voice.** Dignified British scholarly male. Direct listening caught Piper `"Soonnah"` sounding like `"sooner"` under non-rhotic `en-gb`; fixed with a dedicated Kokoro natural Islamic lexicon (`v1_audit_kokoro_en_george_v2.wav`). |
| **`kokoro_en_michael`** | `hexgrad/Kokoro-82M` (`am_michael`) | **Apache-2.0** | `32.87 s / 18.18 s` (`RTF 1.81`) | `-22.7 / -1.5 dBFS` · `0` clips | Warm, deep American male narrator; shares Kokoro lexicon fix. |
| **`piper_en_joe`** | `Piper` (`en_US-joe-medium`) | **MIT + CC0** | `3.95 s / 14.01 s` (`RTF 0.28`) | `-21.8 / -1.5 dBFS` · `0` clips | **Ultra-Fast CPU Fallback** (`3.5×` real-time). Accurate Islamic pronunciation after normalizer (`Allah's` fixed); flatter and brisker than Libra/Kokoro. |
| **`libra_bn_omar`** | `Ekam/Libra-TTS` (`calm`) | **Apache-2.0** | `111.48 s / 14.56 s` (`RTF 7.66`) | `-15.9 / -1.5 dBFS` · `0` clips | **Standout Apache-2.0 Natural Bangla Male Voice.** Warm, dignified, measured Bangla scholarly cadence; clearly pronounced `কিতাবুত তাওহীদ`, `শাইখ আব্দুর রাজ্জাক আল বদর`, `তাওহীদ`, `শির্ক`, `আকীদা`, `সাল্লাল্লাহু আলাইহি ওয়া সাল্লামের সুন্না`, `সালাফে সালিহীনের মানহাজ`. Needs GPU (`2.4 GB` VRAM) for live speed. |
| **`libra_bn_aliya`** | `Ekam/Libra-TTS` (`calm`) | **Apache-2.0** | `96.73 s / 14.16 s` (`RTF 6.83`) | `-16.3 / -1.5 dBFS` · `0` clips | **Standout Apache-2.0 Natural Bangla Female Voice.** Calm, dignified Bangla narration with clean Islamic terminology. GPU recommended for live speed. |
| **`piper_bn_spk0`** | `Piper` (`bn_BD-google-medium`) | **MIT + CC BY-SA 4.0 & CMU** | `1.01 s / 10.11 s` (`RTF 0.10`) | `-20.6 / -1.5 dBFS` · `0` clips | **10× Real-Time Local CPU Bangla Fallback.** Clear Bangladeshi accent with normalizer; brisker/more synthetic than Libra & Maya 2 Native. |
| **`maya2-native`** *(Reference)* | `maya-research/maya2-native` | **Apache-2.0** (+ `CC BY 4.0` Mimi) | Linux CUDA 12.8 (`~9.2 GB` VRAM, 80 ms stream) | Reference audited (`bn_jahnavi.wav`, `en_siddhant.wav`) | **Highest-Tier Server-GPU Studio Voice** for future public GPU deployment (10 native `bn`+`en` voices incl. `Anirban`, `Vasant`, `Siddhant`, `Vaidehi`). |

> **Permanently Disqualified Voices:** `rhasspy/piper-voices` `en_US-ryan-medium` (`CC BY-NC-SA 4.0`), `k2-fsa/OmniVoice` (`CC-BY-NC`), `facebook/seamless-m4t-v2-large` (`CC BY-NC 4.0`), and `facebook/mms-tts-ben` (`CC BY-NC 4.0`).

---

## 3. Selected Production & Modular Architecture

| Layer | Active Desktop Live Default ($0 Free Tier) | Open-Weight Modular Stack (Verified GPU / Local) |
| :--- | :--- | :--- |
| **Voice Activity Detection** | Built-in live stream framing | `snakers4/silero-vad` (`MIT`, 0 hallucinations in 1 h stress test) |
| **Arabic ASR** | Direct S2ST (`gemini-4-live-translate`) | `openai/whisper-large-v3-turbo` (`MIT`, `3.57%` WER on 5-min VAD lecture, `20.34×` RT, `1.52–1.74 GB` VRAM) |
| **Islamic Knowledge Base** | Stage 2 KB (`200` verified docs) + Source-Book priority injection into setup prompt | Selective BM25/TF-IDF retrieval (`server/kb-retriever.mjs` / `research/kb_retriever.py`, `~1–3 ms` lookup) prioritizing lecture source book first |
| **English Translation** | `gemini-4-live-translate` (`1.77 s` TTFA) | `Qwen/Qwen3-8B-Q4_K_M` (`Apache-2.0`, `llama.cpp` CUDA `23.76 tok/s`, `5.12 GB` VRAM, `94.15%` recall, `11/11` scholars) |
| **Bengali Translation** | **`gemini-4-live-translate` retained as active live baseline** (`1.86 s` TTFA) | `Qwen/Qwen3-8B-Q4_K_M` (`87.00%` KB-grounded EN-pivot on full sentences; **held from public live default** due to short-fragment live context errors caught in Wave 3D) |
| **Theological Safety Gate** | Live reference inspection (`server/safety-gate.mjs` + `/api/kb/inspect`) | `research/safety_gates.py` + `server/safety-gate.mjs` guarding `14` critical Islamic terms (`الوجوب`, `إسناده`, `العبادة`, `التوحيد`, `الشرك`, `العقيدة`, `السنة`, `البدعة`, `أهل السنة والجماعة`, `التكييف`, `الفضل`, `الركن`, `المستحب`, `السلف`) |
| **Natural TTS** | Direct live audio + live `/api/tts/preview` auditions | **GPU Server:** `maya-research/maya2-native` (BN/EN) & `Ekam/Libra-TTS` (EN/BN) · **Local CPU:** `Kokoro-82M` (EN) & `Piper` (`bn_BD-google-medium`, `en_US-joe-medium`) |

---

## 4. Stage 2 Islamic Knowledge Base Expansion Summary

Expanded via `scripts/expand_kb_v1.py` from `125` → **`200` verified documents**:
- **`61` Verified Classical & Contemporary Books (`knowledge-base/books.json`):**
  - All `18` named Aqidah/Tawheed/Manhaj works (*Kitab al-Sunnah* of Abdullah ibn Ahmad, *As-Sunnah* of al-Khallal, *Sharh Usul I'tiqad* of al-Lalaka'i, *Ash-Shari'ah* of al-Ajurri, *Al-Ibanah al-Kubra* of Ibn Battah, *Kitab al-Tawhid* of Ibn Khuzaymah, *Sharh al-Sunnah* of al-Barbahari, *Lum'at al-I'tiqad*, *Al-Wasitiyyah*, *Al-Hamawiyyah*, *At-Tadmuriyyah*, *Kitab al-Tawhid*, *Al-Usool ath-Thalatha*, *Al-Qawa'id al-Arba'*, *Kashf al-Shubuhat*, *Nawaqid al-Islam*, *Fath al-Majid*, and *Ad-Durar as-Saniyyah* compiled by Abd al-Rahman ibn Qasim al-Najdi, 16 vols.).
  - All canonical Hadith collections (*Sahih al-Bukhari*, *Sahih Muslim*, *Sunan Abi Dawud*, *Jami' al-Tirmidhi*, *Sunan al-Nasa'i*, *Sunan Ibn Majah*, *Muwatta Malik*, *Musnad Ahmad*), clearly distinguished from commentaries (*Fath al-Bari*, *Sharh Sahih Muslim*, *Awn al-Ma'bud*, *Tuhfat al-Ahwadhi*, *Umdat al-Qari* — with accurate madhhab/theological attribution and zero mislabeling as Salafi), plus Mustalah (*Nukhbat al-Fikar*, *Nuzhat al-Nazar*, *Al-Bayquniyyah*, *Taysir Mustalah al-Hadith*).
  - Tafsir (*al-Tabari*, *Ibn Kathir*, *as-Sa'di*, *Adwa al-Bayan*, *Muqaddimah fi Usul al-Tafsir*), Fiqh & Usul (*Al-Mughni*, *Umdat al-Fiqh*, *Zad al-Mustaqni'*, *Ar-Rawd al-Murbi'*, *Ash-Sharh al-Mumti'*, *Al-Mulakhkhas al-Fiqhi*, *Rawdat al-Nazir*, *Al-Waraqat*, *Al-Usul min Ilm al-Usul*), and all `8` Classical Arabic Grammar & Lexicography works (*Al-Ajurrumiyyah*, *Alfiyyat Ibn Malik*, *Qatr an-Nada*, *Mughni al-Labib*, *Shadha al-Arf*, *Maqayis al-Lughah*, *Lisan al-Arab*, *Taj al-Arus*).
- **`48` Verified Scholars (`knowledge-base/scholars.json`)** including classical imams and contemporary scholars (Ibn Baz, Ibn Uthaymeen, al-Albani, Salih al-Fawzan, Abd al-Muhsin al-Abbad, Abd al-Razzaq al-Badr).
- **`91` Structured Arabic–English–Bengali Glossary Entries (`knowledge-base/glossary.json`)** with transliteration, contextual notes, source provenance, and confidence scores.
- **Source-Book Priority Rule:** `server/kb-retriever.mjs` identifies the lecture's source book (or explicitly reports `Source book: Not identified`) and pins that book at top retrieval priority over generic entries.

---

## 5. Known Limitations & Honest Boundaries

1. **Bengali Open-Weight Modular Live Path:** Held back from live public default because Wave 3D caught a short-fragment Bengali hallucination on isolated 4–6 s VAD clips (`u01`). `gemini-4-live-translate` remains the active live Bengali baseline until sentence-complete buffered chunking passes human-reviewed live testing.
2. **CPU vs. GPU TTS Latency:** `Libra-TTS` (`Apache-2.0`) achieves studio-grade narration in both English and Bangla (`RTF 5.5–7.7` on 4-core i5-8265U CPU) and requires a modest GPU (`2.4 GB` VRAM) for live real-time streaming; `Maya 2 Native` requires Linux + CUDA 12.8 (`~9.2 GB` VRAM). On CPU-only laptops, `Kokoro-82M` (EN) and `Piper` (EN/BN) serve rapid local synthesis while `Libra-TTS` previews are disk-cached in `data/tts-previews/`.
3. **Long-Duration (1–3+ Hour) Validation:** Proactive pre-expiry token renewal (`2 min` before TTL), `goAway` socket replacement, reconnect backoff, rolling context retention, and 1-hour simulated Silero VAD + Whisper memory stability (`0.000 GB` drift) are implemented and verified in isolated tests; a live 3-hour continuous wall-clock Haramain stream soak test has not yet been executed in this session.
4. **Chrome/Edge Extension Runtime Testing:** Manifest V3 structure, exact IHDR PNG icons (`16/48/128`), stateless `chrome.storage.session` locking, CSP compliance, offscreen API boundaries, and loopback server CORS are verified via automated checks; live `chrome://extensions` unpacked tabCapture on `youtube.com` requires loading the `extension/` folder in shuv's desktop Chrome/Edge browser.
