# DarsVoice v2.6.2 — Release Candidate Notes (Staging Only)

> **Release Boundary:** Staging Release Candidate ONLY (`feat/v2.6.2-cinematic-hero-redesign`).  
> Production (`https://darsvoice.pages.dev`, `darsvoice-api` `2.6.1-cloud`, `darsvoice-db`, branch `main` at `68460da`, tags `v2.6.0` and `v2.6.1`) remains completely untouched pending owner review and explicit approval.

---

## 1. Summary of Changes vs. v2.6.1 `#voices`

The `#voices` showcase was rebuilt from the ground up to resolve the visual and architectural defects in v2.6.1:

- **Real sculpted 3D hardware instead of flat CSS cards:** Procedural Three.js / WebGL Laptop (CNC aluminum unibody, 72 `InstancedMesh` backlit keys, trackpad, speaker micro-grilles, hinge barrel), Tablet (chamfered aluminum slab, side buttons, camera dot), and Smartphone (brushed titanium body, antenna inlays, Dynamic Island, home indicator).
- **Actual moving official lecture video instead of static photos or duplicate frames:** Zero `<img>` tags in `#voices`. Exactly one active `youtube-nocookie.com` video player is displayed at a time on whichever device holds focus; both secondary devices display understated procedural DarsVoice Studio OLED idle artwork (`CanvasTexture`).
- **Two independent coordinated timelines:**
  - **Timeline A (3D Device Focus):** `Laptop → Tablet → Smartphone → Laptop` (`4300 ms` hold, `920 ms` curved non-colliding depth arc transitions, single-video handoff dip).
  - **Timeline B (Scholar Montage):** `~1750 ms` double-buffered rotation across 7 verified official scholar lecture embeds, keeping the live video visible while buffering the next clip.
- **Compact Male Voice panel & clutter removal:** Preserved `"Calm, dignified male voices. Ready in one tap."`, one-line description, live `/api/tts/voices` male chip hydration, minimal `Play` previews (`George`, `ওমর`, `Bob`), `All Male Voices →`, and discreet `Pause` / `Resume` control. Removed the old theater topbar, footer, scholar roster, and redundant copy below the showcase.
- **v2.6.1 regressions preserved:** Mobile Original-Arabic volume `0%–100%` fix, all 8 published Bangla tutorials, Google OAuth, guest mode, transcripts, bookmarks, SRT export, quotas, and privacy remain intact.

---

## 2. 3D Technical Architecture & Key Engineering Fixes

| Component | Details |
| :--- | :--- |
| **3D Engine** | Vendored single-file [`public/vendor/three.module.min.js`](../public/vendor/three.module.min.js) (`three@0.170.0`, MIT License in [`THREE_LICENSE.txt`](../public/vendor/THREE_LICENSE.txt)), `691,648 B` (`675.4 KiB`) raw / `172,158 B` (`168.1 KiB`) gzip. Zero external CDN dependency, zero `three.core.js` split. |
| **Lighting & Materials** | Procedural `PMREMGenerator` studio softbox environment, ACESFilmic tone mapping (`exposure: 1.32`), brushed anodized aluminum roughness canvas, dynamic contact shadow planes. |
| **Exact WebGL-to-CSS3D Alignment** | Pure math module [`public/js/hero-3d-math.js`](../public/js/hero-3d-math.js) projects the focused device `screenAnchor` matrix to CSS `perspective` + `matrix3d(...)` with `< 1e-4 px` corner error proven in [`scripts/test-unit.mjs`](../scripts/test-unit.mjs). Synchronous layout flush (`void videoHost.offsetWidth`) eliminates miniature flashes on `phone → laptop` transitions. |
| **Pre-Buffer Anti-Throttle** | Active slot uses opaque `#040705` backing at `z-index: 2`; buffering standby slot stays at `opacity: 0.01; z-index: 1` and `videoHost` remains `visibility: visible; opacity >= 0.005` while `isVideoAllowed()` is true so Chromium does not freeze cross-origin video decoding. |
| **YouTube Mid-Stream `-1` Stall Fix** | Isolated CDP probes proved passing `start > 0` in `playerVars` or `loadVideoById()` (or seeking past the opening buffered segment) freezes long YouTube lecture embeds at `pState=-1` / `3`. Setting `startSeconds: 0` (omitting `start`) allowed all 7/7 scholars to reach `pState=1` on `https://www.youtube-nocookie.com` in `124–603 ms` (`1575 ms` cold boot). |
| **Active-Slot Error Recovery** | `onError` records `ev.data` as `errorCode` in `window.__darsvoiceHeroDebug.slotStates`. If the active slot errors without a ready standby slot, `recoverFailedActiveSlot()` clears `videoReady` so the focused screen falls back cleanly to its dark OLED DarsVoice UI instead of a black cavity or pause/error overlay. |
| **Lazy Load & Background Pause** | Zero Three.js import, WebGL loop, or iframe bytes until approaching viewport. Respects `content-visibility: auto`, `contentvisibilityautostatechange`, `IntersectionObserver`, `visibilitychange`, `prefers-reduced-motion`, and `navigator.connection.saveData` / `2g`. |
| **Graceful WebGL Fallback** | Non-photo architectural fallback layout renders automatically if WebGL is unavailable or context is lost. |
| **Service Worker** | Cache bumped to `darsvoice-shell-v4-8` in [`public/sw.js`](../public/sw.js), precaching `three.module.min.js`, `hero-3d-math.js`, and `hero-3d-scene.js`. |
| **Modern Web Guidance Note** | Standard cross-browser Three.js + CSS3D matrix projection and `content-visibility: auto` / `contentvisibilityautostatechange` were applied; the volatile `interactive-content-in-3d-scenes` (`canvas-html`) feature was not used. |

---

## 3. Verified 7-Scholar Official Embed Manifest

Source file: [`public/data/hero-scholars.json`](../public/data/hero-scholars.json) (`version: "2.6.2"`).  
All 7 entries are official institutional or scholar channel embeds via the YouTube IFrame Player API (`https://www.youtube-nocookie.com`), verified `16:9` widescreen on-camera footage via YouTube `oEmbed`, `playabilityStatus: OK`, `playableInEmbed: true`, and mid-video frame inspection (`1.jpg` / `2.jpg` / `3.jpg`). Zero static scholar photos, zero rehosting, zero scraping, zero AI faces, and no personal scholar endorsement implied.

| # | Scholar | Channel | Video ID | `startSeconds` | Basis |
| :--- | :--- | :--- | :--- | :---: | :--- |
| 1 | Shaykh Dr. Salih al-Fawzan | [`@dralfawzann`](https://www.youtube.com/@dralfawzann) | `jiq-rhlAt5w` | `0` | Replaces vertical Short `VRnMrS18spU` (all 5 `@twjehDM` al-Fawzan candidates were static banners/split-screen). |
| 2 | Shaykh Prof. Dr. Sulayman al-Ruhayli | [`@sualruhaily`](https://www.youtube.com/@sualruhaily) | `ENRYh63IGEQ` | `0` | Standard YouTube Embed (`official-youtube-embed`). |
| 3 | Shaykh Prof. Dr. Abd al-Razzaq al-Badr | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `GNY_QKHw0RU` | `0` | Standard YouTube Embed (`official-youtube-embed`). |
| 4 | Shaykh Dr. Salih al-Usaymi | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `kmtbMxtb5ZY` | `0` | Standard YouTube Embed (`official-youtube-embed`). |
| 5 | Shaykh Prof. Dr. Hasan Bukhari | [`@twjehDM`](https://www.youtube.com/@twjehDM) | `t9eCzb7tN5Y` | `0` | Standard YouTube Embed (`official-youtube-embed`). |
| 6 | Shaykh Salih Al al-Shaykh | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `r-2EHZu_1x0` | `0` | Standard YouTube Embed (`official-youtube-embed`). |
| 7 | Shaykh Prof. Dr. Abd al-Rahman al-Sudais | [`@twjehDM`](https://www.youtube.com/@twjehDM) | `eYIDb-U10s4` | `0` | Standard YouTube Embed (`official-youtube-embed`). |

---

## 4. Measured Performance & Verification Results

### Cross-Browser Visual QA (Local D3D11 ANGLE)
Harness: `scratch/v262-qa/capture_and_verify.mjs` (outside Git repo).

| Browser | Engine / ANGLE | FPS Estimate | Distinct Scholars Played | `<img>` in `#voices` | Overflow (`1440`/`1280`/`820`/`390`) | `reduced-motion` Iframes | `saveData`/`2g` Iframes | Console / CSP Errors |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Chrome | `webgl-three` / `d3d11` | `42` | `7/7` | `0` | `false` (all 4) | `0` | `0` | `0` / `0` |
| Edge | `webgl-three` / `d3d11` | `33` | `6/7` (#7 `ready=true`, `t=0.58s`) | `0` | `false` (all 4) | `0` | `0` | `0` / `0`* |

*\*Edge built-in extension noise (`Receiving end does not exist.`) is filtered; zero `chrome.runtime` calls exist in `public/js/*.js`.*

### Motion Recording (`ffprobe`)
- **File:** `scratch/v262-qa/v262_showcase_motion.mp4` (`220` CDP screencast frames)
- **Codec / Container:** `h264`, `1280×720`, `yuv420p`, `bt709`, `11/1 fps`, `duration: 20.000000 s`, `size: 743,226 B`
- **Contact Sheet:** `scratch/v262-qa/v262_motion_sheet.jpg` (4×4 grid inspected visually)
- **Still Captures Inspected:** `chrome_desktop_1440_laptop.png`, `chrome_desktop_1440_tablet.png`, `chrome_desktop_1440_phone.png`, `chrome_desktop_1280.png`, `chrome_tablet_820.png`, `chrome_mobile_390.png`, `chrome_reduced_motion.png`, `edge_desktop_1440_laptop.png`, `edge_mobile_390.png` (plus `test_dpr1_mobile.png`, `fresh_mobile_390_dpr2.png`, `test_dpr2_flat2d.png`).

### Known Verification Observations (Transparent)
- **Headless CDP `deviceScaleFactor: 2` OOPIF artifact:** In headless Chromium/Edge with CDP `Emulation.setDeviceMetricsOverride({ deviceScaleFactor: 2 })`, cross-origin YouTube OOPIFs render at `1/dpr` scale (`50%×50%` top-left quarter) in **both** CSS `matrix3d` and flat 2D `translate/scale` (`test_dpr2_flat2d.png`), while `dpr: 1` renders full edge-to-edge 16:9 (`test_dpr1_mobile.png`). Real physical HiDPI device verification (Samsung Galaxy A24) remains owner-deferred.
- **Opening intro frames (`t=0..2s`):** Because YouTube lecture embeds require `startSeconds: 0` to avoid the mid-stream `-1` stall, some clips briefly show their official channel opening title graphic before cutting to the scholar on camera.

### Automated Regression Suite
| Check | Result |
| :--- | :--- |
| `node --check` (10 JS/MJS files) | PASS (exit `0`) |
| `npm test` (`scripts/test-unit.mjs`) | PASS (`14/14`, exit `0`) |
| `node scripts/test-v1-features.mjs` | PASS (`7/7`, exit `0`) |
| `node scripts/test-stage2-kb.mjs` | PASS (`214 docs, lookup=0.70 ms`, exit `0`) |
| `node scripts/test-v25-accounts-security.mjs` | PASS (`5/5`, exit `0`) |
| `node scripts/test-v26-learning.mjs` | PASS (`6/6`, exit `0`) |
| `node scripts/test-v261-mobile-volume.mjs --browser chrome` | PASS (`390×844`, exit `0`) |
| `node scripts/test-v261-mobile-volume.mjs --browser edge` | PASS (`390×844`, exit `0`) |
| Android `.\gradlew.bat testDebugUnitTest --no-daemon` | PASS (`ANDROID_EXIT=0`, `BUILD SUCCESSFUL`) |

---

## 5. Rollback & Production Release Gate

- **Production untouched:** `darsvoice.pages.dev`, `darsvoice-api` (`2.6.1-cloud`), `darsvoice-db`, `main` (`68460da`), `v2.6.0`, and `v2.6.1` were not altered. No database migrations were added.
- **Rollback path:** Revert to `v2.6.1` (`68460da`) at any time, or do not merge `feat/v2.6.2-cinematic-hero-redesign` into `main`.
- **Files intentionally unchanged:** `public/release-meta.json`, `scripts/verify-v26-production.mjs`, `android/`, and all database migrations.
