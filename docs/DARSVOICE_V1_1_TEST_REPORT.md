# DarsVoice V1.1 — Release Verification & Test Evidence Report

> **Date:** December 27, 2026  
> **Local URL:** `http://127.0.0.1:3000`  
> **Operating Cost:** **$0.00** (Zero paid APIs, billing, credits, subscriptions, or ads)

---

## 1. Automated Unit, Integration, KB, Extension & Zero-Rickroll Tests

| Command | Result | Exit Code | Key Evidence |
| :--- | :--- | :--- | :--- |
| `npm test` (`scripts/test-unit.mjs`) | **8/8 PASS** | `0` | All 6 YouTube URL formats + `origin=` embed param; arbitrary text (`alharamdars`) and handles (`@twjehdm`) rejected; PCM math, ephemeral tokens, quota guard, server CSRF/CSP, GoAway refresh. |
| `node scripts/test-stage2-kb.mjs` | **PASS** | `0` | `200` verified Islamic KB docs (`61` books, `48` scholars, `91` glossary terms), `0.97 ms` lookup. |
| `node scripts/test-v1-features.mjs` | **6/6 PASS** | `0` | Source-book rank #1 priority; safety gate blocks `الوجوب -> অপরাধ` and `العبادة -> পূজা`; zero NC voices; `/api/demo/catalog` + HTTP `206 Partial Content` Range seeking on `/demo/demo_arabic_tawheed.wav`; `/api/test-mode/local-pipeline`; MV3 manifest/PNG IHDR (`16/48/128`)/CSP/offscreen boundaries; zero Rickroll ID (`dQw4w9WgXcQ`) anywhere in app or tests; `Start-DarsVoice.bat` & `Stop-DarsVoice.bat` verified. |
| `python scripts/test-portable-lab.py` | **4/4 PASS** | `0` | Multi-provider detection, `$0` preflight guards, checkpoint scrubber, schema integrity. |
| `node --check extension/*.js` | **ALL PASS** | `0` | Every Manifest V3 extension script syntax-verified cleanly (`background.js`, `offscreen.js`, `popup.js`, `pcm-*.js`, `gemini-live-client.js`). |

---

## 2. One-Click Launcher Verification (`Start-DarsVoice.bat` / `Stop-DarsVoice.bat`)

- **Start Test:** `Start-DarsVoice.bat --no-browser` spawned detached `node server/index.mjs`, saved PID (`10236`) to `data/darsvoice.pid`, waited for HTTP `200` on `/api/health`, and exited `0`.
- **Duplicate Prevention Test:** Running `Start-DarsVoice.bat --no-browser` a second time detected healthy server and exited `0` with `[OK] DarsVoice is already running at http://127.0.0.1:3000 (duplicate server prevented).`
- **Safe PID-Scoped Stop Test:** Running `Stop-DarsVoice.bat` verified PID `10236` was `node.exe` running `server/index.mjs`, stopped only that PID (`[OK] Stopped DarsVoice server (PID 10236).`), and removed `data/darsvoice.pid` without affecting unrelated Node processes.
- **Desktop Shortcut:** Created `C:\Users\HP\Desktop\DarsVoice.lnk` pointing to `C:\Shuv\Antigravity\DarsVoice\Start-DarsVoice.bat` with custom `public/assets/darsvoice.ico`.

---

## 3. Live Spoken Translation Verification (Gemini 4 Live Translate)

Command: `npm run verify:live -- .\public\demo\demo_arabic_tawheed.wav both` (**Exit Code `0`**)

| Direction | Close Status | First-Audio TTFA | Output Duration (24 kHz) | Output RMS | Saved Playable WAV |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Arabic → English** | `WS 1000 (ok)` | **`1,747 ms` (`1.75 s`)** | `53.50 s` | `0.1031` | `test-artifacts/translated_en.wav` |
| **Arabic → Bengali** | `WS 1000 (ok)` | **`1,723 ms` (`1.72 s`)** | `53.50 s` | `0.0954` | `test-artifacts/translated_bn.wav` |

Both outputs preserved `Tawheed` / `তাওহীদ`, `singling out Allah in worship` / `আল্লাহ তাআলাকে ইবাদতে একক করা`, the exact Qur'anic verse (Surah Adh-Dhariyat 51:56), `Shirk` / `শিরক`, and `righteous predecessors` / `সালাফে সালেহীন` with zero doctrinal errors.

---

## 4. Bundled Demo & Voice Studio WAV Inventory (Audited Directly by Listening)

- **Original Classical Arabic Sample:** `public/demo/demo_arabic_tawheed.wav` (`43.80 s`, 24 kHz mono, `-18 LUFS`, locally generated redistributable sample).
- **Synchronized English Demo Track:** `public/demo/demo_en_kokoro_george.wav` (`40.83 s`, Kokoro-82M `Apache-2.0`, `RTF 0.88` on i5-8265U CPU).
- **Synchronized Bangladeshi Bengali Demo Tracks:**
  - `public/demo/demo_bn_libra_omar.wav` (`58.34 s`, Ekam/Libra-TTS `Apache-2.0`, calm human-like Bangla studio narrator; GPU recommended for live real-time).
  - `public/demo/demo_bn_piper_spk0.wav` (`44.69 s`, Piper `bn_BD-google-medium`, `MIT + CC BY-SA 4.0 & CMU`, `RTF 0.10` CPU real-time).
- **10 Installed Voice Studio Previews (`public/demo/voices/`):** `kokoro_en_george.wav`, `kokoro_en_michael.wav`, `kokoro_en_emma.wav`, `libra_en_bob.wav`, `libra_en_omar.wav`, `piper_en_joe.wav`, `libra_bn_omar.wav`, `libra_bn_aliya.wav`, `piper_bn_spk0.wav`, `piper_bn_spk1.wav`.

---

## 5. Live Chromium Browser Verification (Zero Console Errors)

- **Real Haramain Video Tested:** `https://www.youtube.com/watch?v=-S9k3I-EoiM` (*الدروس العلمية لفضيلة الشيخ د.علي بن فهد أبابطين - جامع الإمام الترمذي*, sourced directly from official `https://www.youtube.com/@wmngovksa/videos`). Loaded cleanly into official `YT.Player` (`Player: Ready (Cued)`, title fetched automatically, thumbnail & play button rendered, zero Rickroll, zero Error 153).
- **Invalid & Channel Inputs:** `alharamdars` cleanly rejected (`Player: Empty`, `0` iframes); `https://youtube.com/@twjehdm` opened `#channel-detect-card` (`Open Official Channel` + `Open Live Dars Streams`, `0` iframes, zero invented IDs).
- **Demo Library & A/B Switching:** Played Original Arabic (`0:02`), switched to English (`Kokoro-82M George`, `0:04`), switched to বাংলা (`Libra-TTS Omar`, `0:07`), seeked cleanly (`0:03`), paused cleanly; **Local Pipeline Test Mode** returned **`Local Component Test Passed (PASS)`** with `6` Stage 2 KB hits, `4` protected terms checked, `0` critical errors.
- **Voice Studio & Mode Separation:** All `10` installed voice cards rendered and filtered cleanly (`বাংলা` = `4`, `Female` = `2`), real English & Bengali previews played cleanly; Mode 1 (`Direct Live AI Voice`) strictly displayed Gemini voices while Mode 2 (`Studio Modular Pipeline`) displayed local open-weight voices + Bengali safety hold warning.
- **Themes & Responsive Viewports:** Defaulted to **Obsidian Dark** on fresh load (`#theme-toggle-label = "Dark"`), toggled cleanly to **Parchment Light** and **System**, and confirmed **zero horizontal overflow** across `1440px`, `1280px`, `768px` (tablet), and `390px` (mobile, even with the YouTube lecture loaded: `#studio` width `345.88px <= 390px`).
- **Saved Screenshots:**
  - `docs/screenshots/v1_1_hero_and_studio_dark.png`
  - `docs/screenshots/v1_1_demo_workstation_dark.png`

---

## 6. Honest Remaining Limitations (Not Claimed as Complete)

1. **Cross-Origin YouTube Play-Click Inside Sandboxed Webview:** Browser automation verified `Player: Ready (Cued)` with the real Al-Masjid an-Nabawi video thumbnail and title inside the YouTube iframe, while automated clicks inside the cross-origin `youtube.com` subframe were blocked by the browser sandbox policy — click Play directly in your desktop Chrome/Edge browser to confirm live playback on your machine.
2. **Unpacked Chrome/Edge Extension Tab Capture:** Manifest V3 structure, exact PNG icons, JS syntax, Pause/Resume, offscreen boundaries, and server CORS are verified, while Chrome's interactive `tabCapture` consent flow requires loading `C:\Shuv\Antigravity\DarsVoice\extension` inside your desktop Chrome/Edge browser (`chrome://extensions`).
3. **Bengali Open-Weight Modular Live Path:** Remains intentionally safety-held behind Mode 1 (`gemini-4-live-translate`) until short-fragment Bengali context passes live human-verified release gates.
4. **3-Hour Continuous Live Soak Test:** Proactive token renewal and `goAway` replacement are implemented and unit-tested; a continuous 3-hour wall-clock Haramain stream soak test has not yet been executed.
