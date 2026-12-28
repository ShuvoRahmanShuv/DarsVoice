# DarsVoice — Website Release Report (v2.0)

Date: 2026-12-28  
Operating budget spent: **$0.00**  
Local preview server: **Active** at `http://127.0.0.1:3000` (Home `/` · Dars Room `/dars-room` · Companion `/player.html`)  
Public deployment status: **Not publicly deployed yet** (see Section 6 for the `$0` split architecture plan)

---

## 1. Root-Cause Diagnosis: Why Prior Builds Produced No Audible Voice

Auditing the previous V1/V1.1 code and ledger (`data/quota-ledger.json`, `data/recent-sessions.json`) uncovered four concrete failures:

1. **Silent two-click dead-end in `startTabCaptureAndTranslate()`:** Clicking Start opened `/player.html?v=<ID>` paused (`cueVideoById`) and hit `return;` without ever calling `getDisplayMedia()` or `/api/session/token`. A second click sent a `BroadcastChannel` `PLAY` message blocked by background-tab autoplay, streaming silence.
2. **Missing Mode B backend execution route:** Selecting the modular studio option had no server endpoint and silently routed back into the broken Gemini capture path.
3. **Zero end-to-end audio/silence instrumentation:** The UI had no way to distinguish a silent capture track, a stalled WebSocket, an empty API response, or a suspended `AudioContext`.
4. **Non-male voices still present:** `Kore`, `Aoede`, `Fola`, `kokoro_en_emma`, `libra_en_sofia`, and `libra_bn_aliya` remained in config, APIs, extension dropdowns, or disk artifacts.

---

## 2. Website Architecture & Modern Web Design System

Inspired by the scholarly manuscript heritage aesthetic of `learnfahm.com` (original DarsVoice identity, zero copied assets, zero academy/membership/paid features):

- **`/` (`public/index.html` + `public/js/home.js`):** Editorial introduction with 11 sections — navigation, hero (*"Understand the Duroos. Beyond language."*), bilingual Arabic/English/Bengali manuscript passage card, voice-first philosophy, 4-step method, prerecorded male-only A/B/C demo workstation (`orig_ar` / English / বাংলা), 6 classical book references, official Haramain channels (`@twjehdm` and `@wmngovksa`), honest transparency & limitations, CTA, and footer.
- **`/dars-room` (`public/dars-room.html` + `public/js/dars-room.js`):** Full listening studio featuring validated YouTube URL parsing (all 6 official formats; zero Rickroll/placeholder fallback), official channel detection (`@twjehdm`, `@wmngovksa`), zero-dead-end 2-step companion-tab capture (`1. Open Playing Companion Tab` + `2. Start Translation (Select Tab Audio)` always invoking `getDisplayMedia()` immediately), Mode A vs Mode B engine selector with honest active-engine indicator, live End-to-End Audio Pipeline Diagnostics drawer, separate Prerecorded Demo vs Executable Live Tests (`Test Mode A Live` & `Test Mode B Live`), Male Voice Preview Studio (`8` cards), and collapsed-by-default Scholarly Reference & Safety Gate panel.
- **`/player.html` (`public/player.html` + `public/js/player-page.js`):** Companion tab supporting `?v=<ID>&autoplay=1`, immediate `PLAYER_STATE` broadcast, and visible manual unmuted-play fallback when browsers block autoplay.
- **Design System (`public/styles.css`):** Obsidian Forest (`#07120d`), restrained antique brass (`#d8b467`), selective cream parchment (`#f6efe0`), `Cormorant Garamond`, `Manrope`, `Amiri`, and `Noto Sans Bengali`. Built using **Modern Web Guidance** patterns: CSS `light-dark()` color tokens (with valid CSS syntax verified after fixing non-color `light-dark()` uses on `.geo-backdrop` and `--shadow-*`), native range sliders, `:root:has(...)` Light/Dark/System theme switching, semantic landmarks, and responsive breakpoints down to `390px`. Left-edge `.chapter-rail` is hidden below `1560px` so it never overlaps hero text at `1440×900`.

---

## 3. Strict Male-Only Voice Inventory & Licensing

**Zero female voices exist anywhere** in server catalogs, UI selects, voice cards, demo files, extension popup, or verification scripts. Deleted `public/demo/voices/kokoro_en_emma.wav`, `public/demo/voices/libra_bn_aliya.wav`, and `test-artifacts/v1_tts_audit/v1_audit_libra_bn_aliya.wav`; removed `Kore`, `Aoede`, and `Fola` completely.

### 3.1 Mode A — Direct Gemini Live Voices (`GET /v1beta/voices` confirmed `gender: "male"`)
| Voice ID | Description | Live WS `setupComplete` |
| :--- | :--- | :--- |
| `auto` | Match Lecturer Voice (Male Scholar Default) | Default / Active |
| `Charon` | Calm, Deep Male | `ACCEPTED` |
| `Orus` | Firm, Authoritative Male | `ACCEPTED` |
| `Alnilam` | Steady, Measured Male | `ACCEPTED` |
| `Algieba` | Smooth, Warm Male | Listed in API as `male` |
| `Fenrir` | Clear, Resonant Male | `ACCEPTED` |
| `Iapetus` | Crisp Male | Listed in API as `male` |
| `Puck` | Clear Neutral Male | `ACCEPTED` |

### 3.2 Mode B — Local Open-Weight Male Narrators (`8` Cards)
| Voice ID | Language | Engine | License | Runtime Note |
| :--- | :--- | :--- | :--- | :--- |
| `kokoro_en_george` | EN | Kokoro-82M (ONNX) | `Apache-2.0` | Default EN · CPU `~0.9x RTF` |
| `kokoro_en_michael` | EN | Kokoro-82M (ONNX) | `Apache-2.0` | CPU `~1.2x RTF` |
| `libra_en_bob` | EN | Libra-TTS (ONNX) | `Apache-2.0` | GPU live / CPU preview |
| `libra_en_omar` | EN | Libra-TTS (ONNX) | `Apache-2.0` | GPU live / CPU preview |
| `piper_en_joe` | EN | Piper ONNX | `MIT + CC0 Public Domain` | CPU `0.28x RTF` |
| `libra_bn_omar` | BN | Libra-TTS (ONNX) | `Apache-2.0` | GPU live / CPU preview |
| `piper_bn_spk0` | BN | Piper ONNX (`bn_BD`) | `MIT + CC-BY-SA 4.0 & CMU` | Default BN · CPU `0.10x RTF` |
| `piper_bn_spk1` | BN | Piper ONNX (`bn_BD`) | `MIT + CC-BY-SA 4.0 & CMU` | CPU `0.08x RTF` |

Excluded permanently: `en_US-ryan-medium` (NC dataset), `OmniVoice`, `SeamlessM4T`, `mms-tts-ben` (CC BY-NC), and all AGPL code copied from VoiceStudio 0.6.1. Maya 2 Native male voices (`Anirban`, `Vasant`, `Siddhant`) are documented strictly as an optional external loopback integration.

---

## 4. Translation Engine Separation & Safety

- **Mode A (`gemini-4-live-translate`):** Direct speech-to-speech live baseline for **both English and Bengali** (`~1.7–1.8 s` TTFA). Best live default for Bengali today.
- **Mode B (`server/modular-service.mjs`):** Genuine `16 kHz PCM` → RMS silence gate (`0.004`) → Pass 1 Arabic ASR (`gemini-3.5-flash-lite` or optional `LOCAL_MODULAR_URL`) → Stage 2 selective KB retrieval (source-book prioritized) → Pass 2 KB-grounded translation → Stage 3 Theological Safety Gate (blocks critical doctrinal reversals before TTS) → Stage 4 verified male-only local ONNX TTS.
  - **Important caveat:** Mode B **English** (`kokoro_en_george`) is usable for buffered listening (`~14.5 s` per chunk on CPU). Mode B **Bengali** remains labeled **experimental** on short live fragments; keep Mode A as the live Bengali baseline.
- The UI explicitly distinguishes Mode A (Gemini server voice) from Mode B (local open-weight narrator) so auditioning a local card never implies it changes Gemini's direct voice.

---

## 5. Verification Summary & Screenshots

### 5.1 Automated & Live Suites (all exit `0`)
- `npm test` — `8/8` passed
- `node scripts/test-stage2-kb.mjs` — `200` verified docs, `0.88 ms` retrieval
- `node scripts/test-v1-features.mjs` — `6/6` passed (male-only enforcement, `/dars-room`, `/api/diagnostics`, zero Rickroll)
- `python scripts/test-portable-lab.py` — `4/4` passed
- `npm run verify:live -- .\public\demo\demo_arabic_tawheed.wav both` — Mode A EN (`TTFA 1708 ms`, `53.50 s`) & BN (`TTFA 1808 ms`, `53.50 s`) passed and directly audited by listening
- `node scripts/test-modular-live.mjs` — Mode B EN (`kokoro_en_george`, `14536 ms`) & BN (`piper_bn_spk0`, `7741 ms`) passed (`Safety=PASS`, `critical=0`) and directly audited by listening
- `node --check` — all `extension/*.js` and `public/js/*.js` valid
- Secret-leak scan — `0` real keys outside `.env`; all `4` checkpoint `.zip` files `CLEAN` (only match in repo text files is the synthetic test fixture inside `scripts/test-portable-lab.py`)

Full audio evidence and metrics: [DARSVOICE_REAL_AUDIO_VERIFICATION.md](file:///c:/Shuv/Antigravity/DarsVoice/docs/DARSVOICE_REAL_AUDIO_VERIFICATION.md).

### 5.2 Real Chromium Verification Screenshots (`0` console errors, `0` HTTP ≥ 400 errors)
1. Home `/` desktop (`1440×900`): [website_home_desktop.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_home_desktop.png)
2. Dars Room `/dars-room` desktop (`1440×900`, `@twjehdm` channel card, zero iframes): [website_dars_room_desktop.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_dars_room_desktop.png)
3. Real Haramain lecture `FqjswWGKFF4` loaded (*Sharh Kitab al-Tawheed*): [website_youtube_lecture.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_youtube_lecture.png)
4. Live Mode A in-browser Diagnostics (`160` frames, `0.2549` RMS, `Yes / Yes`, `609.4 KB`, `1796 ms` TTFA, `AudioContext: running`, `Play Start: 1`): [website_live_translation_diagnostics.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_live_translation_diagnostics.png)
5. Male Voice Preview Studio (`8` male cards, zero female options): [website_male_voices.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_male_voices.png)
6. Mobile `/dars-room` (`390×844`, `0` horizontal overflow on both `/` and `/dars-room`): [website_mobile_390.png](file:///c:/Shuv/Antigravity/DarsVoice/docs/screenshots/website_mobile_390.png)

---

## 6. `$0` Infrastructure & Public Deployment Plan (Not Deployed Publicly Yet)

- **Current state:** Running locally at `http://127.0.0.1:3000` (`Start-DarsVoice.bat` / `Stop-DarsVoice.bat`). **No public deployment has been made** and no credit card, paid plan, or public shared API key is active.
- **Recommended `$0` split architecture when ready for public preview:**
  1. **Static frontend (`public/`):** Deploy to **Cloudflare Pages** (free tier). Zero secrets in static files.
  2. **Ephemeral token & quota broker:** Deploy a minimal **Cloudflare Worker + D1** ledger enforcing per-session limits, rate limits, and Turnstile/user-supplied key isolation. Never expose a permanent shared Gemini API key to anonymous public traffic.
  3. **Modular open-weight GPU/TTS compute:** Future volunteer/sponsored self-hosted node via `LOCAL_MODULAR_URL` — never serve public users from temporary Colab notebooks. Avoid Cloudflare R2 unless truly needed.

---

## 7. Honest Remaining Limitations & Follow-Ups

1. **Cross-origin YouTube iframe visual in headless Chromium:** `youtube.com/embed/FqjswWGKFF4` returned HTTP `200`, loaded the exact Arabic title, and reported `Player: Ready (Cued)`, but the headless screenshot rendered a navy/blank frame. Verify live visual playback directly in desktop Chrome/Edge.
2. **Interactive tab-capture consent:** `getDisplayMedia()` and the unpacked Manifest V3 Chrome/Edge extension (`extension/`) require a real user click on the browser share dialog — cannot be silently bypassed by automation.
3. **Mode B live Bengali caveat:** Keep Mode A (`gemini-4-live-translate`) selected for live Bengali lectures; Mode B Bengali remains experimental on short fragments.
4. **Long-duration soak testing:** 1–3+ hour live lecture endurance has not yet been runtime-soaked end-to-end (session renewal & quota guards are unit-tested).
5. **Minor non-blocking polish items:**
   - Male voice preview button label stays `"Play Male Preview"` during playback instead of toggling to `"Pause"`.
   - On `/dars-room`, add slightly more horizontal gap (`dir="auto"`) between an Arabic lecture title and `Open on YouTube ↗`.
   - `Algieba` and `Iapetus` are verified `gender: "male"` in `/v1beta/voices` but were not individually WS-swept during the 5-voice live probe.
