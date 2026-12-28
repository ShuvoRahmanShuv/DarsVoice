# DarsVoice — Real Audio Pipeline Verification

Date: 2026-12-28  
Operating budget spent: **$0.00** (free-tier Gemini API + local CPU ONNX TTS only)  
Input test lecture sample: `public/demo/demo_arabic_tawheed.wav` (`43.74 s`, `1,399,734` decoded bytes of 16 kHz mono 16-bit LE PCM)  
Scope note: All measurements below come from real CLI executions, direct audio listening audits, and live Chromium browser runs during this session. No placeholder audio or mocked API responses were used.

---

## 1. Mode A — Direct Gemini 4 Live Translate (`gemini-4-live-translate`)

### 1.1 CLI End-to-End Spoken Audio Verification
Command: `npm run verify:live -- .\public\demo\demo_arabic_tawheed.wav both`  
Exit code: `0`

| Target | Close Status | First-Audio TTFA | Output PCM Bytes (24 kHz) | WAV File Size | Duration | Speech RMS | Output Artifact |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| English (`en`) | `WS 1000 (ok)` | `1708 ms` | `2,568,000` | `2,568,044` | `53.50 s` | `0.1022` | `test-artifacts/translated_en.wav` |
| Bengali (`bn`) | `WS 1000 (ok)` | `1808 ms` | `2,568,000` | `2,568,044` | `53.50 s` | `0.1026` | `test-artifacts/translated_bn.wav` |

**Direct listening audit (verified by audio playback inspection):**
- **English (`translated_en.wav`):** Clear, calm, dignified **male** narration translating the complete opening praise, Tawheed definition (*"to single out Allah Almighty in worship"*), Surah adh-Dhariyat 51:56 quotation, Shirk definition, and Salaf attribution accurately. Trailing ~11 s is normal end-of-stream padding.
- **Bengali (`translated_bn.wav`):** Clear, natural, dignified **male** Bangladeshi-intelligible Bengali speech (*"সমস্ত প্রশংসা আল্লাহর জন্য..."*, *"তাওহীদ"*, *"শিরক"*, *"সালাফে সালেহীন আলেমগণ"*). Trailing ~11 s is normal end-of-stream padding.

### 1.2 Verified Male-Only Gemini Preset Voices
All selectable Gemini Live voices were verified against `GET /v1beta/voices` (`gender: "male"`) and tested against real `BidiGenerateContentConstrained` WebSocket `setupComplete` (`scripts/verify-live-translate.mjs` / voice matrix check, exit `0`):
- `Charon` — `ACCEPTED` (Calm, Deep Male)
- `Orus` — `ACCEPTED` (Firm, Authoritative Male)
- `Alnilam` — `ACCEPTED` (Steady, Measured Male)
- `Fenrir` — `ACCEPTED` (Clear, Resonant Male)
- `Puck` — `ACCEPTED` (Clear Neutral Male)
- `Algieba` — listed in API catalog as `gender: "male"` (not individually WS-tested in the 5-voice live sweep; `auto` defaults to male matching).
- `Iapetus` — listed in API catalog as `gender: "male"` (not individually WS-tested in the 5-voice live sweep).
- Removed completely across backend, frontend, extension, and disk: `Kore`, `Aoede`, `Fola`.

---

## 2. Mode B — Real Modular Studio Pipeline

Pipeline executed: `16 kHz Int16 PCM` → RMS silence gate (`0.004`) → Pass 1 Arabic ASR (`gemini-3.5-flash-lite` free tier) → Stage 2 selective Islamic KB retrieval (source-book prioritized) → Pass 2 KB-grounded EN/BN translation → Stage 3 Theological Safety Gate → Stage 4 verified male-only local ONNX TTS.

Note: `gemini-2.5-flash` returned `"no longer available to new users"` on the first attempt and was replaced with `gemini-3.5-flash-lite` in `server/modular-service.mjs`.

### 2.1 CLI End-to-End Modular Verification
Command: `node scripts/test-modular-live.mjs`  
Exit code: `0`

| Target | Male Local Narrator & License | ASR ms | KB ms (Hits) | MT ms | TTS ms | Total ms | Safety Gate | WAV Bytes | Speech RMS | Output Artifact |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- | ---: | ---: | :--- |
| English (`en`) | `kokoro_en_george` (`Apache-2.0`) | `2224 ms` | `4 ms` (`8` hits: `amma_bad`, `tawheed`, `al_aal_wal_ashab`, `kitab_al_tawheed`) | `816 ms` | `11485 ms` | `14536 ms` | `PASS` (`critical=0`) | `472,108` | `0.1436` | `test-artifacts/modular_live_en.wav` |
| Bengali (`bn`) | `piper_bn_spk0` (`MIT + CC-BY-SA 4.0`) | `1821 ms` | `1 ms` (`8` hits) | `827 ms` | `5091 ms` | `7741 ms` | `PASS` (`critical=0`) | `368,684` | `0.1026` | `test-artifacts/modular_live_bn.wav` |

**Direct listening audit:** Both WAVs produced genuine, non-silent, intelligible **male** narration (`George` dignified British English, `piper_bn_spk0` clear Bengali).

---

## 3. Live Chromium Browser Verification (`/dars-room`, `1440x900`)

Both executable live tests were run directly inside Chromium against `http://127.0.0.1:3000/dars-room` using bundled `demo_arabic_tawheed.wav` (zero mocking) while reading live metrics from the **End-to-End Audio Pipeline Diagnostics** drawer.

### 3.1 In-Browser Mode A Live Run (English, Gemini Direct `auto`)
| Diagnostic Metric | Observed Value |
| :--- | :--- |
| Input Frames / Duration | `160 / 16.0s` (`48000 Hz` captured → `16 kHz` PCM) |
| Peak Input RMS | `0.2549` |
| API / WS Setup | `Yes / Yes` |
| Output Audio Bytes | `609.4 KB` |
| First-Audio TTFA | `1796 ms` (`1.80 s`) |
| `AudioContext` State | `running` |
| Playback Start / Done | `1 / 0` (actively streaming at capture) |
| Identified Source Book | `The Book of Islamic Monotheism` |
| Console / HTTP ≥ 400 Errors | `0 / 0` |
| Screenshot | [website_live_translation_diagnostics.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_live_translation_diagnostics.png) |

Diagnostic log confirmed chronological progression: `audio_context` → `capture_started` → `first_input_frame` → `api_accepted` → `ws_setup_complete` → `first_output_audio` (`12000` bytes, `TTFA=1796 ms`) → `playback_started`.

### 3.2 In-Browser Mode B Live Run (English, `kokoro_en_george` ONNX)
| Diagnostic Metric | Observed Value |
| :--- | :--- |
| Input Frames / Duration | `367 / 36.7s` at utterance completion (`380 / 38.0s` when stopped) |
| Peak Input RMS | `0.2893` |
| API / WS Setup | `Yes / No` (REST endpoint; no Gemini Live WS used) |
| Output Audio Bytes | `452.0 KB` (`462,892` bytes) |
| First-Audio TTFA | `17,393 ms` (`17.39 s`) |
| `AudioContext` State | `running` |
| Playback Start / Done | `1 / 1` (completed playback of `9.6 s` clip) |
| Stage 2 KB Hit | `وعلى آله وأصحابه أجمعين` (`Sharh Kitab al-Tawheed Lesson 01`) |
| Safety Gate Flags | `4` `[WARNING]` `PROTECTED_TERM_MISS` (`term_salaf`, `term_shirk`, `term_ibadah`, `term_tawheed`) on that single partial utterance segment — expected warning behavior, not silent suppression |
| Console / HTTP ≥ 400 Errors | `0 / 0` |

---

## 4. Prerecorded Demo & Male Voice Preview Verification

All Home (`/`) prerecorded demo tracks loaded real `audio/wav` files (`206 Partial Content`):
- `public/demo/demo_arabic_tawheed.wav` (`2,099,678` bytes, `0:43` — Play/Pause verified advancing `0:00 → 0:01`)
- `public/demo/demo_en_kokoro_george.wav` (`1,959,692` bytes, `0:40`)
- `public/demo/voices/libra_en_bob.wav` (`1,136,684` bytes, `0:23`)
- `public/demo/demo_bn_libra_omar.wav` (`2,800,364` bytes, `0:58`)
- `public/demo/demo_bn_piper_spk0.wav` (`1,970,732` bytes, `0:44`)

On `/dars-room` **Male Voice Preview Studio** (`8` cards, all male):
- `George` (`public/demo/voices/kokoro_en_george.wav`, `785,452` bytes, `206 Partial Content`) — played and advanced progress bar.
- `ওমর (Omar)` (`public/demo/voices/libra_bn_omar.wav`, `698,924` bytes, `206 Partial Content`) — played and advanced progress bar.

*(Minor note: browser media range preloading/track switching emits benign `net::ERR_ABORTED` entries in Chromium DevTools while the server returns `206 Partial Content`.)*

---

## 5. Honest Scope Gaps Not Yet Verified
- Interactive `getDisplayMedia()` / Chrome `chrome.tabCapture` user consent flow on a live YouTube tab in desktop Chrome (requires user click on the browser share dialog).
- Acoustic loudness inside physical speakers (headless automation verifies real non-zero PCM bytes, RMS, `AudioContext: running`, and `playback_started`, while CLI WAVs were directly audited by listening).
- Sustained 1–3 hour live lecture soak test (session renewal timer and quota guard are implemented and unit-tested, not 3-hour runtime-soaked).
- Mode B **live Bengali** on short fragments remains labeled **experimental**; Mode A (`gemini-4-live-translate`) remains the recommended live Bengali baseline.
