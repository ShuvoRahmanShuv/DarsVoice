# DarsVoice v2.6.2 — Release Candidate Notes (Staging Only)

> **Release Boundary:** Staging Release Candidate ONLY (`feat/v2.6.2-cinematic-hero-redesign`).  
> Production (`https://darsvoice.pages.dev`, `darsvoice-api` `2.6.1-cloud`, `darsvoice-db`, branch `main` at `68460da`, tags `v2.6.0` and `v2.6.1`) remains completely untouched pending owner review and explicit approval.

---

## 1. Summary of Changes vs. v2.6.1 `#voices`

The `#voices` showcase was rebuilt from the ground up with real sculpted 3D hardware and a deterministic 7-scholar moving-video excerpt montage:

- **Real sculpted 3D hardware instead of flat CSS cards:** Procedural Three.js / WebGL Laptop (CNC aluminum unibody, 72 `InstancedMesh` backlit keys, trackpad, speaker micro-grilles, hinge barrel), Tablet (chamfered aluminum slab, side buttons, camera dot), and Smartphone (brushed titanium body, antenna inlays, Dynamic Island, home indicator).
- **Deterministic 7-scholar moving excerpt montage (zero photos, zero random order, zero `startSeconds: 0` intros):**
  - Strictly sequential order: **Scholar 1 → 2 → 3 → 4 → 5 → 6 → 7 → Repeat** (`0 → 1 → 2 → 3 → 4 → 5 → 6 → 0`).
  - Zero `<img>` tags in `#voices`, zero `Math.random()`, zero competing timers, zero uncontrolled `loadVideoById()` loops.
  - Each scholar owns a dedicated `https://www.youtube-nocookie.com` IFrame slot managed by ONE `80 ms` epoch-guarded state machine (`IDLE → CREATING → BOOTING → SEEKING → ARMED_PAUSED → PREROLLING → READY → ACTIVE → COOLING → ARMED_PAUSED`).
  - Exactly one live scholar video is displayed at a time on whichever device holds focus; both secondary devices display quiet procedural DarsVoice Studio OLED idle artwork (`CanvasTexture`).
- **Two independent coordinated timelines:**
  - **Timeline A (3D Device Focus):** `Laptop → Tablet → Smartphone → Laptop` (`4300 ms` hold, `920 ms` curved non-colliding depth arc transitions, single-video handoff dip).
  - **Timeline B (Scholar Montage):** `~1.5–1.7 s` verified on-camera speaking excerpts with `200 ms` crossfades, buffering excluded from clip duration.
- **Staging CSP warning resolved:** Updated `buildDemoCatalog()` in [`worker/src/index.mjs`](../worker/src/index.mjs) via `resolveDemoMediaBase()` to return same-origin relative `/demo/...` URLs when routed through the Pages Service Binding (`x-darsvoice-proxy: pages-service-binding`), while preserving `env.PRODUCTION_ORIGIN`-prefixed URLs for direct `workers.dev` callers.
- **v2.6.1 regressions preserved:** Mobile Original-Arabic volume `0%–100%` fix, all 8 published Bangla tutorials, Google OAuth, guest mode, transcripts, bookmarks, SRT export, quotas, and privacy remain intact.

---

## 2. Technical Architecture & Key Engineering Fixes

| Component | Details |
| :--- | :--- |
| **3D Engine** | Vendored single-file [`public/vendor/three.module.min.js`](../public/vendor/three.module.min.js) (`three@0.170.0`, MIT License in [`THREE_LICENSE.txt`](../public/vendor/THREE_LICENSE.txt)), `691,648 B` (`675.4 KiB`) raw / `172,158 B` (`168.1 KiB`) gzip. Zero external CDN dependency. |
| **Exact WebGL-to-CSS3D Alignment** | Pure math module [`public/js/hero-3d-math.js`](../public/js/hero-3d-math.js) projects the focused device `screenAnchor` matrix to CSS `perspective` + `matrix3d(...)` with `< 1e-4 px` corner error proven in [`scripts/test-unit.mjs`](../scripts/test-unit.mjs). Synchronous layout flush eliminates miniature flashes on `phone → laptop`. |
| **Progressive In-Buffer Step-Seek** | Unauthenticated `youtube-nocookie.com` embeds stall at `pState=-1` when initialized with `start > 0`, and hit a BotGuard cutoff at `t >= 60.0 s`. All 7 slots initialize at `0`, pre-warm sequentially (max 2 concurrent cold boots) via `computeStepSeekHop(cur, target, bufSec)` inside `bufSec - 2.0`, and stay strictly below `58.3 s`. |
| **4.8 s Silent HUD-Fade Pre-Roll** | Each slot unpauses `4.8 s` ahead of its turn (`prerollStartMs = clipStartMs - 4800`, `pointer-events: none`, `unloadModule('captions')`/`unloadModule('cc')`, `HUD_CLEAR_MS = 3600 ms`) so YouTube's transient `||` / title / `More videos` / logo overlays auto-hide completely before reveal. |
| **Warm Standby & Error Recovery** | Pre-buffering slots run at `opacity: 0.01; z-index: 1` behind the opaque `#040705` active slot. `retryCount` resets on healthy `ARMED_PAUSED` and `ACTIVE` transitions (`STALL_RETRY_MS = 14000 ms`). Failed or drifting slots never expose wrong timestamps or YouTube error screens — they revert cleanly to dark OLED Studio UI. |
| **Lazy Load & Background Pause** | Zero DOM slots/iframes in HTML (`#dv3d-video-viewport` populated lazily only when video is allowed). Pauses via `content-visibility: auto`, `contentvisibilityautostatechange`, `IntersectionObserver`, `visibilitychange`, `prefers-reduced-motion`, and `navigator.connection.saveData` / `2g`. |
| **Service Worker** | Cache bumped to `darsvoice-shell-v4-9` in [`public/sw.js`](../public/sw.js). |
| **Why Official YouTube Embeds Are Retained** | 4 of the 7 official lecture videos carry **Standard YouTube License** and 3 carry **Creative Commons Attribution (YouTube)**; no copyrighted YouTube lectures are downloaded or rehosted. |
| **Modern Web Guidance Note** | Cross-browser Three.js + CSS3D matrix projection and `content-visibility: auto` / `contentvisibilityautostatechange` were applied; the volatile `interactive-content-in-3d-scenes` (`canvas-html`) feature was not used. |

---

## 3. Verified 7-Scholar Excerpt Manifest

Source file: [`public/data/hero-scholars.json`](../public/data/hero-scholars.json) (`version: "2.6.2"`, `sequenceMode: "deterministic-sequential"`).  
Every timestamp interval was individually verified via frame-strip inspection to show the scholar clearly on camera speaking, with `clipEndMs <= 56700` safely below YouTube's `59.9 s` unauthenticated cutoff.

| # | `id` | `displayName` | `sourceChannel` | `videoId` | `prerollStartMs` | `clipStartMs` | `clipEndMs` | License |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| 1 | `salih-al-fawzan` | Shaykh Dr. Salih al-Fawzan | [`@dralfawzann`](https://www.youtube.com/@dralfawzann) | `jiq-rhlAt5w` | `44700` | `49500` | `51100` | Creative Commons Attribution (YouTube) |
| 2 | `sulayman-al-ruhayli` | Shaykh Prof. Dr. Sulayman al-Ruhayli | [`@sualruhaily`](https://www.youtube.com/@sualruhaily) | `ENRYh63IGEQ` | `18200` | `23000` | `24600` | Standard YouTube License |
| 3 | `abd-al-razzaq-al-badr` | Shaykh Prof. Dr. Abd al-Razzaq al-Badr | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `GNY_QKHw0RU` | `50400` | `55200` | `56700` | Standard YouTube License |
| 4 | `salih-al-usaymi` | Shaykh Dr. Salih al-Usaymi | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `kmtbMxtb5ZY` | `5700` | `10500` | `12100` | Standard YouTube License |
| 5 | `hasan-bukhari` | Shaykh Prof. Dr. Hasan Bukhari | [`@twjehDM`](https://www.youtube.com/@twjehDM) | `t9eCzb7tN5Y` | `11200` | `16000` | `17600` | Creative Commons Attribution (YouTube) |
| 6 | `salih-al-al-shaykh` | Shaykh Salih Al al-Shaykh | [`@wmngovksa`](https://www.youtube.com/@wmngovksa) | `r-2EHZu_1x0` | `11200` | `16000` | `17600` | Standard YouTube License |
| 7 | `abd-al-rahman-al-sudais` | Shaykh Prof. Dr. Abd al-Rahman al-Sudais | [`@twjehDM`](https://www.youtube.com/@twjehDM) | `eYIDb-U10s4` | `11200` | `16000` | `17600` | Creative Commons Attribution (YouTube) |

---

## 4. Measured Performance & Cross-Browser Verification

### Local D3D11 Montage QA (`verify_v262_montage.mjs`)

| Browser | Engine / ANGLE | FPS | Sequence (`clipHistory[0..7]`) | Clip Durations (`seq 1..7`) | `maxGapMs` | `failed` | Pause/Resume | Tab Visibility | `reduced-motion` / `saveData` | Console / CSP |
| :--- | :--- | :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Chrome | `webgl-three` / `d3d11` | `34` | `[0,1,2,3,4,5,6,0]` | `1603, 1672, 1271, 1616, 1609, 1603, 1594 ms` | `542 ms` | `[]` | PASS | PASS | `0` / `0` iframes | `0` / `0` |
| Edge | `webgl-three` / `d3d11` | `18–28` | `[0,1,2,3,4,5,6,0]` | `1666, 1601, 1365, 1753, 1770, 1601, 1356 ms` | `393 ms` | `[]` | PASS | PASS | `0` / `0` iframes | `0` / `0` |

### Motion Recording (`ffprobe`)
- **File:** `scratch/v262-qa/v262_montage_motion.mp4` (`358` CDP screencast frames)
- **Format:** `h264`, `1280×720`, `yuv420p`, `bt709`, `15/1 fps`, `duration: 23.866667 s`, `size: 1,081,803 B`
- **Strips & Contact Sheet:** `scratch/v262-qa/chrome_all_7_strip.jpg`, `edge_all_7_strip.jpg`, `v262_montage_sheet.jpg`
- **Individual Frames & Responsive Shots:** `chrome_scholar_1..7_*.png`, `edge_scholar_1..7_*.png`, `chrome_1440_laptop/tablet/phone.png`, `chrome_mobile_390.png`, `chrome_reduced_motion.png`, `edge_1440_laptop.png`.

### Known Verification Observations
- **Headless CDP `deviceScaleFactor: 2` OOPIF artifact:** In headless Chromium/Edge with CDP `Emulation.setDeviceMetricsOverride({ deviceScaleFactor: 2 })`, cross-origin YouTube OOPIFs render at `1/dpr` scale (`50%×50%`) in both CSS `matrix3d` and flat 2D `translate/scale`; `dpr: 1` renders full edge-to-edge 16:9. Physical Samsung Galaxy A24 verification remains owner-deferred.
- **Transient snapshot timing:** In the local Chrome run, `chrome_scholar_3_abd-al-razzaq-al-badr.png` snapped just as clip #3 faded out (`56.35 s → 56.55 s`), while `edge_all_7_strip.jpg` panel 3 and `v262_montage_sheet.jpg` show `al-Badr` clearly on camera across both Laptop and Phone.

### Regression Suite Summary
All automated checks pass (see session delivery report for exact exit codes): `node --check`, `npm test` (`15/15`), `test-v1-features.mjs` (`7/7`), `test-stage2-kb.mjs`, `test-v25-accounts-security.mjs` (`5/5`), `test-v26-learning.mjs` (`6/6`), `test-v261-mobile-volume.mjs` (Chrome & Edge `390×844`), and Android `gradlew.bat testDebugUnitTest --no-daemon`.

---

## 5. Rollback & Production Release Gate

- **Production untouched:** `darsvoice.pages.dev`, `darsvoice-api` (`2.6.1-cloud`), `darsvoice-db`, `main` (`68460da`), `v2.6.0`, and `v2.6.1` were not altered.
- **Rollback path:** Remain on `v2.6.1` (`68460da`) or revert `feat/v2.6.2-cinematic-hero-redesign`.

---

## 6. Video Visibility & Cinematic Motion Repair (Staging RC2)

Follow-up repair addressing real-user blank startup delay (`22.6–33.5 s`), decoder/FPS collapse (`10–21 FPS`), miniature-video `phone → laptop` resize lag, and unsynchronized abrupt cuts:

- **Fixed 5-slot recycled `YT.Player` pool (`public/js/hero-devices.js`):** Replaced the 7 simultaneous iframes + `allSlotsWarmed()` boot gate with 5 persistent reusable slots using `loadVideoById({ videoId, startSeconds: 0 })` + stale-timestamp guard (`RECYCLING`). Scholar 1 reveals immediately when ready (no waiting for Scholars 3–7); Slots `0–2` boot together so `al-Badr` arms cleanly ahead of Scholar 1 finish.
- **Constant `480×270` GPU-scaled OOPIF stage (`public/index.html`, `public/styles.css`):** YouTube iframes stay permanently at `480×270` CSS px (`--dv3d-video-scale`: laptop `1.38`, tablet `1.12`, phone `0.415`), eliminating both the async `phone → laptop` miniature-frame glitch and ABR `720p` multi-decode saturation on integrated GPUs.
- **True `420 ms` overlapping crossfades + synchronized camera/device choreography (`public/js/hero-3d-math.js`, `public/js/hero-devices.js`, `public/styles.css`):** Outgoing clips hold solid at `opacity: 1; z-index: 2` while incoming clips dissolve `0 → 1; z-index: 3` over `420 ms` (`cubic-bezier(0.37, 0, 0.63, 1)`). Device sweeps lock to every 2 scholars (`DEVICES`: `Laptop → Tablet → Smartphone → Laptop`, pre-cued `380 ms` ahead of clip end) with coordinated camera dolly, pan anticipation, and subtle crossfade breathing.
- **Manifest & preroll calibration (`public/data/hero-scholars.json`):** Preserved all 7 verified scholars, order, `videoId`s, licenses, and `clipStartMs`; standardized clip length to `1900 ms` (`clipEndMs <= 57100 ms`, `2.8 s` headroom before YouTube's `59.9 s` cutoff) and `prerollStartMs = clipStartMs - 4000 ms` (`HUD_CLEAR_MS = 3400 ms`, `PREROLL_LEAD_MS = 4250 ms`, `SOFT_GRACE_MS = 1100 ms`).
- **WebGL & compositor optimization (`public/js/hero-3d-scene.js`):** Removed 60 Hz `getBoundingClientRect()` / `offsetWidth` forced reflows from `renderFrame()`, consolidated 5 → 3 lights, switched `titaniumEdge`/`trackpad`/`cameraLens` to `MeshStandardMaterial`, switched `floorPlane` to `MeshBasicMaterial`, downsized idle `CanvasTexture`s (`512px`/`256px`, `anisotropy: 1`), set `pixelRatio = 1`, `stencil: false`, cached style writes, and bumped Service Worker cache to `darsvoice-shell-v4-11`. Added `preconnect` hints for `youtube-nocookie.com` and `youtube.com` in `public/index.html`.
- **Crossfade visibility & HUD-fade fix (`dbccd2a`):** Fixed `setWrapVisual()` keeping active crossfading wraps `visibility: 'visible'` (`active || opacity > 0`) and committing `opacity: 0` on `requestAnimationFrame` before starting the `420 ms` dissolve so every even-numbered scholar (`al-Ruhayli`, `al-Usaymi`, `al-al-Shaykh`) renders visibly with zero black screen flashes. Restored `prerollStartMs = clipStartMs - 4600 ms` and `HUD_CLEAR_MS = 4000 ms` (`PREROLL_LEAD_MS = 4750 ms`) to clear YouTube's transient `||` / title overlays cleanly before reveal.

### Live Staging RC2 Results (`https://darsvoice-staging.pages.dev/`, Deployment `393e2d8c`, NO `--autoplay-policy` flag)

| Profile | SW Cache | `firstLiveMs` | `maxGapMs` | `fpsLive` (avg / max) | Sequence | Active DOM Verified | `iframes` / `created` | `failed` | Console / DarsVoice CSP |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: |
| Chrome `1280×720` (recording) | `darsvoice-shell-v4-11` | `18,927 ms` | `729 ms` | `24 / 29` (with JPEG screencast) | `[0,1,2,3,4,5,6,0,1]` | `7/9` sampled | `5 / 5` | `[]` | `0 / 0` |
| Edge `1440×900` | `darsvoice-shell-v4-11` | `20,728 ms` | `1,038 ms` | `31 / 42` | `[0,1,2,3,4,5,6,0,1]` | `9/9` | `5 / 5` | `[]` | `0 / 0` |
| Mobile Chrome `390×844` | `darsvoice-shell-v4-11` | `17,780 ms` | `5,043 ms` | `32 / 49` | `[0,1,2,3,4,5,6,0,1]` | `9/9` | `5 / 5` | `[]` | `0 / 0` |
| Headed Chrome (native `dpr=1.5`) | `darsvoice-shell-v4-11` | `21,771 ms` | `6,158 ms` | `23 / 26` (Intel UHD 620 ceiling) | `[0,1,2,3,4,5,6,0,1]` | `5/9` sampled | `5 / 5` | `[]` | `0 / 0` |
| `prefers-reduced-motion` | `darsvoice-shell-v4-11` | — | — | — | — | — | `0 / 0` | `[]` | `0 / 0` |
| `saveData` / `2g` | `darsvoice-shell-v4-11` | — | — | — | — | — | `0 / 0` | `[]` | `0 / 0` |

- **Pause/Resume & Visibility:** Chrome `pauseCheck` (`paused: live=false`, `resumed: live=true`) and `visCheck` (`whileHiddenLive: false`, `afterVisibleLive: true`) passed.
- **After-motion recording (`ffprobe` + visual frame inspection):** `scratch/v262-qa/v262_after_motion.mp4` (`h264`, `1280×720`, `SAR 1:1`, `DAR 16:9`, `yuv420p`, `tv`, `bt709`, `30 fps`, `19.633 s`, `1,475,610 B`). Zero `blackdetect` hits, zero `freezedetect` hits. All 7 scholars visually verified moving cleanly with zero black screens, zero YouTube `||`/title overlays, and zero `phone → laptop` miniature-frame glitches.
- **Staging backend health:** `node scripts/verify-v26-staging.mjs` passed `8/8`. Production (`https://darsvoice.pages.dev/`, `darsvoice-api` `2.6.1-cloud`, `main` `68460da`, tags `v2.6.0`/`v2.6.1`) remains untouched.
