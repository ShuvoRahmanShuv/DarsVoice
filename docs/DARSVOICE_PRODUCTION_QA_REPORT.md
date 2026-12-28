# DarsVoice v2.1 — Production Release & QA Report

Date: 2026-12-28  
Operating budget spent: **$0.00** (Cloudflare Free Tier + Gemini Free Tier + local open-weight tooling)

---

## 1. Public Website URLs (Live & Verified)
- **Home (`/`):** `https://darsvoice.pages.dev/` (`HTTP 200 OK`)
- **Dars Room (`/dars-room`):** `https://darsvoice.pages.dev/dars-room` (`HTTP 200 OK`)
- **Companion Player (`/player`):** `https://darsvoice.pages.dev/player` (`HTTP 200 OK`)
- **Latest Cloudflare Pages deployment:** `https://05512f6b.darsvoice.pages.dev`
- **Cloudflare Worker API (`darsvoice-api`):** `https://darsvoice-api.bayan-studio.workers.dev` (Version `1e131a56-ab08-4979-aeb7-b006b21e9fdd`, `7 ms` startup, D1 `darsvoice-db` ID `33307b28-c293-41c6-9b8a-f9e9c40d1e88`)
- **Local Preview (also running v2.1):** `http://127.0.0.1:3000/` and `http://127.0.0.1:3000/dars-room`
- Existing `bayan-studio` and `shuvorahmanshuv` Cloudflare projects and D1 databases were untouched.

---

## 2. Git & Deployment Status
- Local Git repository initialized on branch `main` with **repo-level identity only** (`Shuvo Rahman <ShuvoRahmanShuv@users.noreply.github.com>`); global Git config was left untouched.
- Remote check `git ls-remote https://github.com/ShuvoRahmanShuv/DarsVoice.git` returned `Repository not found` — the GitHub repository does not exist yet (and the workstation SSH key is bound to another account), so code was committed **locally only** without pushing. Exact local commit SHA is reported in the delivery message.
- Cloudflare Worker and Pages were deployed directly via authenticated Wrangler CLI (`4.177.0`).

---

## 3. Exact Root Cause of the Previous Silent Live Translation Bug
Inspecting live `/api/diagnostics` and client code proved four compounding causes:
1. **15× `Tab capture cancelled or failed: Not supported`:** In old `public/js/dars-room.js`, `startTabCaptureAndTranslate()` awaited `playback.ensureRunning()` and `modularClient.ensureAudioContext()` *before* calling `navigator.mediaDevices.getDisplayMedia()`, risking loss of user activation, and passed rigid constraints (`video: { displaySurface: 'browser' }`, `audio: { suppressLocalAudioPlayback: true }`, `selfBrowserSurface: 'exclude'`, `systemAudio: 'exclude'`) with zero fallback.
2. **Hardcoded `AudioContext({ sampleRate: 24000 })`:** Both `public/js/pcm-playback-engine.js` and `extension/pcm-playback-engine.js` forced 24 kHz hardware contexts instead of native hardware sample rate + `createBuffer(1, len, 24000)` resampling, and had no post-gain `AnalyserNode` before `ctx.destination` to verify true audible output.
3. **Un-ducked default mix & missing independent output mute:** Original Arabic defaulted to `12%` with no auto-ducking, no `suppressLocalAudioPlayback` doubled-audio check, and no independent **Mute Voice** button.
4. **Mode B silent lag & redirect loop discovered in QA:** Mode B originally waited `4.2–9.5s` buffering + `~12–14s` CPU TTS with no cloud TTS option; also, initial Cloudflare Pages deployment hit `ERR_TOO_MANY_REDIRECTS` on `/dars-room` because `public/_redirects` duplicated Pages' native `.html` clean-URL rewrite (removed & redeployed cleanly).

---

## 4. Architecture of the Repaired Live Audio Pipeline
- **Two-route Cloudflare Pages frontend (`public/`):** Zero secrets in JS/HTML/CSS. Routes API calls to `darsvoice-api` via `public/js/runtime-config.js` on `*.pages.dev` and same-origin `''` on localhost.
- **Mode A — Direct Live AI (`gemini-4-live-translate`):** Primary low-latency baseline for **both English & Bangladeshi Bengali** (`~1.4–1.8 s` TTFA). Worker mints single-use ephemeral tokens (`POST /v1beta/auth_tokens`) locking model, male voice, target language, and source-book system prompt.
- **Mode B — Modular KB-Grounded Studio (`server/modular-service.mjs` & Worker `/api/modular/translate-chunk`):** `16 kHz Int16 PCM` → RMS silence gate (`0.004`) → Pass 1 Arabic ASR (`gemini-3.5-flash-lite`) → Stage 2 selective 214-entry Islamic KB retrieval (source-book prioritized) → Pass 2 KB-grounded translation (rolling Arabic context) → Stage 3 Theological Safety Gate (blocks critical reversals & unspoken citations *before* TTS; includes negation-inversion guard) → Stage 4 **Gemini 3.8 Flash-Lite TTS** verified male voices (`Charon`, `Orus`, `Alnilam`, `Algieba`, `Fenrir`, `Puck`) in cloud/local, plus local ONNX male voices on localhost.
- **Capture & Output Graph:** Synchronous `unlockSync()` inside click gesture → 2-tier `getDisplayMedia()` cascade → `AudioWorklet` 16 kHz mono PCM → `BufferSource -> GainNode -> AnalyserNode -> AudioContext.destination`. Defaults: **Original Arabic `5%`**, **Translated Voice `100%`**, independent **Mute Arabic** + **Mute Voice**, **Auto-Ducking ON** (`0.3×` ramp during speech, `450 ms` smooth restore). `suppressLocalAudioPlayback` is inspected to prevent doubled audio. Honest Companion Tab (`/player`) and Manifest V3 Chrome/Edge extension (`extension/`, v1.1.0, `default originalVolume: 5%`) support desktop tab audio capture without circumventing browser security or DRM.

---

## 5. Real English & Bengali Audio Evidence (Live Production & Endurance)

### 5.1 Live Chromium Browser Tests on `https://darsvoice.pages.dev/dars-room`
| Pipeline / Mode | Target | Input Frames / RMS | Output Bytes | Decoded Samples / Dur | Dest Output RMS | TTFA | Result |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- |
| Mode A Direct (`auto`) | EN | `460 / 46.0s` (`0.2670`) | `1,664.1 KB` | `852,000 / 35.5s` | **`0.3696`** | `1733 ms` | **PASS** (Mute/Pause/Resume verified, 0 errors) |
| Mode A Direct (`auto`) | BN | `154 / 15.4s` (stopped cleanly) | `562.5 KB` | `288,000 / 12.0s` | **`0.3312`** | `1673 ms` | **PASS** (Stop → `Idle` verified) |
| Mode B Cloud (`gemini_charon`) | EN | `360 / 36.0s` (`0.2893`) | `930.8 KB` | `922,080 / 19.2s` | **`0.4138`** | `5723 ms` | **PARTIAL PASS** (Real audio + Book + 6 KB hits + 4 warnings; later chunks hit transient `503`/`429` before pacing fix) |

### 5.2 10.0-Minute Continuous Real Lecture Endurance Test (via Live Cloudflare Worker)
Source: real Shaykh 'Abd al-Razzaq al-Badr *Sharh Kitab al-Tawheed Lesson 01* (`test-artifacts/wave2/sheikh_badr_01_5min.wav` × 2 continuous passes = `600 s` per language, streamed at `2.0×` pace; male voice `Charon`). Full JSON: `test-artifacts/production_qa/endurance_report.json`.

| Test | Input Dur | Wall Time | TTFA | Output Chunks / Bytes | Output Audio Dur | Output RMS | Close Code |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Silence (`6s` zeros) | `6.0 s` | `12.1 s` | `null` | `43` / `516,000 B` | `10.75 s` | **`0.0000`** | `WS 1000` (zero fabrication, `""` transcript) |
| Continuous EN (`Charon`) | `600.0 s` | `376.8 s` | `1364 ms` | `1503` / `18,036,000 B` | `375.75 s` | **`0.1019`** | `WS 1000` (zero drops) |
| Continuous BN (`Charon`) | `600.0 s` | `378.8 s` | `1524 ms` | `1510` / `18,120,000 B` | `377.50 s` | **`0.1045`** | `WS 1000` (zero drops) |

**Direct listening audit (verified on captured files):**
- `test-artifacts/production_qa/prod_input_arabic_30s.wav`: Authentic Arabic opening of Shaykh al-Badr's lesson.
- `test-artifacts/production_qa/prod_endurance_en.wav`: Crisp, calm, faithful male English speech (*"He is One, with no partner... Beautiful Names and Lofty Attributes... a proof for us, not against us"*).
- `test-artifacts/production_qa/prod_endurance_bn.wav`: Natural, dignified Bangladeshi Bengali male speech (*"তিনি একক, তাঁর কোনো অংশীদার নেই... আমাদের পক্ষে দলীল বানান, বিপক্ষে নয়"*). Honest minor note: raw output transcript contained one untranslated Arabic word (`خالص`) while spoken audio rendered it cleanly as `খালিস`.

---

## 6. Screenshots & Recording Note
All four live production Chromium screenshots (`0` console/HTTP ≥ 400 errors on load):
1. Home `/` (`1440×900`): [prod_home_desktop.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/prod_home_desktop.png)
2. Dars Room `/dars-room` (`FqjswWGKFF4`, auto-detected `Book: The Book of Islamic Monotheism`, `5%` orig / `100%` voice / Auto-duck ON): [prod_dars_room_desktop.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/prod_dars_room_desktop.png)
3. Live Mode A Diagnostics (`1664.1 KB`, `852,000` samples, `0.3696` Dest Output RMS, live waveform): [prod_live_diagnostics.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/prod_live_diagnostics.png)
4. Mobile `/dars-room` (`390×844`, `374.67px` body width, `0` horizontal overflow): [prod_mobile_390.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/prod_mobile_390.png)

*(Screen recording note: No desktop screen-recording binary was installed in the sandbox, so real captured input/output WAV files plus live screenshots provide the verifiable evidence.)*

---

## 7. Translation Accuracy Evaluation (214-Entry KB)
Expanded `knowledge-base/glossary.json` (+14 verified terms → **`105` terms, `48` scholars, `61` books = `214` total KB documents**), rebuilt `worker/src/kb-bundle.mjs` (`103 KB`), and added negation-inversion detection (`NEGATION_INVERSION_RISK`) to `server/safety-gate.mjs`.

Benchmark (`scripts/eval-human-benchmark.mjs` on `research/benchmark_dataset.json`, `gemini-3.5-flash-lite` + KB, paced at `5.2s`/call; full output `test-artifacts/production_qa/benchmark_eval_v2.json`):
| Language | Segments | Terminology Recall | Critical Doctrinal Errors | Negation Warnings |
| :--- | ---: | ---: | ---: | ---: |
| English (`en`) | `8 / 8` | **`97.62%`** (`41/42`) | **`0`** | **`0`** |
| Bangladeshi Bengali (`bn`) | `8 / 8` | **`90.48%`** (`38/42`) | **`0`** | **`0`** |

*(Caveat: Recall, critical-reversal blocking, and negation checks are automated metrics; full semantic fidelity requires human scholarly review against `humanReference`. DarsVoice displays an educational-use disclaimer and does not claim 100% accuracy.)*

---

## 8. Male-Only Voice Quality Comparison
All leftover non-male reference files were deleted (`maya2_bn_jahnavi.wav`, `libra_ar_aliya.mp3`, `libra_en_nina.mp3`). **Zero female voices exist anywhere** in UI, API, extension, or disk catalogs. Side-by-side clips live in `test-artifacts/production_qa/voice_compare/`.

| Voice / Engine | Language | Naturalness & Islamic Pronunciation (Direct Listening) | Latency / Mode |
| :--- | :--- | :--- | :--- |
| **`gemini-3.8-flash-lite-tts` `Charon`** | EN & BN | **Strongest overall** — warm, calm, mature scholarly timbre; accurate `Tawheed`, `Shirk`, `Aqeedah`, `Sunnah`, `Salaf`, `তাওহীদ`, `শিরক`, `আকীদাহ`, `সালাফে সালিহীন` | `~3.8–4.2s` WAV (Cloud Free Tier) |
| **`gemini-3.8-flash-lite-tts` `Orus`** | EN & BN | Crisp, firm documentary male delivery; accurate EN & BN Islamic terminology | `~3.2–3.6s` WAV (Cloud Free Tier) |
| `gemini-4-live-translate` (`Charon` / `auto`) | EN & BN | Very natural live simultaneous flow (`prod_endurance_en.wav` & `prod_endurance_bn.wav`); occasional minor Arabic loanword leak in BN text transcript | `~1.4–1.8s` TTFA (Live WS) |
| `Kokoro-82M` `George` (`Apache-2.0`) | EN | Dignified British male fallback; slightly steadier cadence than Gemini 3.8 | Local CPU `~0.9x RTF` |
| `Libra-TTS` `Omar` (`Apache-2.0`) | BN | Warm Bangladeshi male fallback; needs GPU for live streaming | GPU `2.4 GB VRAM` / Preview |
| `Piper bn_BD` `spk0` (`MIT + CC BY-SA`) | BN | Intelligible ultra-fast fallback; brisker/more synthetic cadence | Local CPU `0.10x RTF` |

*(Honest note: No blind A/B test against paid ElevenLabs was run, so we do not claim formal ElevenLabs equivalence. Gemini 3.8 `Charon` is our clearest free-tier scholarly male voice.)*

---

## 9. Security & API Quota Report
- **Zero secrets leaked:** `GEMINI_API_KEY`, `IP_HASH_SALT`, and `CSRF_SIGNING_SECRET` reside strictly in Cloudflare Worker Secrets (and local `.env`, gitignored). Verified `LIVE_FRONTEND_ZERO_SECRETS` on deployed Pages JS.
- **Edge protections verified live:** `POST /api/session/token` without CSRF → **`403`**; disallowed `Origin: https://evil.example` → **`403`**; CSP restricts scripts/frames/connections; `permissions-policy: geolocation=(), display-capture=(self)`.
- **D1 privacy & quota protection (`darsvoice-db`):** Stores ONLY salted SHA-256 IP hashes and numeric counters — zero audio, transcripts, or PII. Enforces `40` daily sessions, `180` daily minutes, `12` token mints/IP/hour, `120` modular chunks/IP/hour, plus optional RAM-only personal Gemini API key input in Settings.
- **Verified Free Tier API limit:** `gemini-3.5-flash-lite` enforces **`15 RPM`** on Free Tier (plus occasional transient `503` high-demand spikes). Worker now retries `503` once (`1500 ms`), and Mode B client chunks are paced to `5.0–9.0s` (`~<=13 RPM`).
- **Actual cost:** **$0.00**. For global unlimited public concurrency, sponsored compute or user-supplied free keys are required — free tiers cannot serve unlimited anonymous traffic.

---

## 10. Honest Remaining Limitations
1. **Browser cross-origin YouTube capture:** Standard web apps cannot read audio inside a cross-origin YouTube iframe directly. Real YouTube live translation requires **Desktop Chrome/Edge** tab audio sharing (with *"Also share tab audio"* checked) or the optional unpacked extension (`extension/`). Mobile browsers & embedded WebViews block `getDisplayMedia()`.
2. **Interactive OS picker & physical speakers:** End-to-end audio was verified via real PCM bytes, decoded sample counts, post-gain `AnalyserNode` `Dest Output RMS` (`0.33–0.41`), and direct listening of captured WAVs; the native Chrome screen-share picker dialog requires your manual click.
3. **Headless iframe paint:** YouTube's cross-origin iframe rendered navy/blank inside headless Chromium screenshots while HTTP `200`, Arabic title, and `Player: Ready (Cued)` succeeded.
4. **Mode B Free Tier pacing:** Keep **Mode A (Direct Live AI)** selected for continuous live English/Bengali lectures. Use Mode B (`Charon` Studio) for sentence-buffered KB-grounded listening.
5. **1–3+ hour endurance:** 10.0-minute continuous EN and 10.0-minute continuous BN streams passed cleanly (`WS 1000`); multi-hour live soak tests have not yet been executed.

---

## 11. Simple Instructions to Test Right Now (shuv)
1. Open **`https://darsvoice.pages.dev/dars-room`** in **desktop Google Chrome or Microsoft Edge**.
2. Paste **`https://www.youtube.com/watch?v=FqjswWGKFF4`** (or any Haramain lecture from `@twjehdm` / `@wmngovksa`) and click **Load Lecture** — confirm `Book: The Book of Islamic Monotheism` appears automatically.
3. Choose **English** or **বাংলা**, leave **Mode A: Direct Live AI** selected (recommended), and confirm **Original Arabic = `5%`**, **Translated Voice = `100%`**, and **Auto-duck** is checked.
4. Click **1. Open Playing Companion Tab** and press **Play** (keep YouTube at 100% volume inside that tab).
5. Switch back to **Dars Room**, click **2. Start Translation (Select Tab Audio)**, pick the playing YouTube tab, **check "Also share tab audio"**, and click **Share**.
6. Wait `~2 seconds` — you should hear clear **male** English or Bengali narration while original Arabic stays softly at 5% and auto-ducks! Open **Diagnostics** anytime to inspect real input RMS, decoded samples, and `Dest Output RMS`.
7. **Quick no-YouTube check:** Scroll to **Real Live Inference Tests** and click **Test Mode A Live (Gemini Direct)** — no tab sharing required!
