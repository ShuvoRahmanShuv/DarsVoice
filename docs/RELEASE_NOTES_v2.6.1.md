# DarsVoice v2.6.1 — Pre-v2.7 Polish & Experience Upgrade

Release date: 2027-01-01  
Branch baseline: `main` (v2.6.0 preserved intact; zero database migrations)

## Highlights

### 1. Mobile Original-Arabic Volume Fix (0%–100%, Zero 8% Floor)
- **Root cause:** Android's `DarsVoiceScreen.kt` (`valueRange = if (isActive) 0.08f..1.0f`) and `MainActivity.kt` (`coerceIn(8, 100)` / `coerceIn(0.08f, 1.0f)`) enforced a hard 8% active-session floor, `EmbeddedYouTubePlayer.kt` lacked explicit `mute()` at `0%`, and `PcmMath.kt` (`maxGain = 6.5f`) under-boosted quiet `1%–2%` capture. On Web, `dars-room.js` did not sync `#original-volume` directly to inline `state.mainYtPlayer`, `ensureYtApi()` returned early when `window.YT.Player` already existed, and auto-ducking had a `0.015` lift floor.
- **Android companion (`v2.6.1`, `versionCode 4`)**
  - Added pure helper `OriginalVolumeControl.kt` (`0%`–`100%` integer precision, exact mute/unmute restoration) and unit tests `OriginalVolumeControlTest.kt`.
  - Removed the `8%` floor in `MainActivity.kt` and `DarsVoiceScreen.kt` (`valueRange = 0.0f..1.0f`, `steps = 99`), added a dedicated **Mute / Unmute** button, and added a non-blocking hint noting that `0%` true mute silences WebView `AudioPlaybackCapture` output during active Android capture.
  - Updated `EmbeddedYouTubePlayer.kt` (`setVolume(0)` + `mute()` at `0%`; `unMute()` + `setVolume(pct)` for `1%–100%`) and tuned `PcmMath.applyAdaptiveGain()` (`ADAPTIVE_GAIN_MIN_RMS = 0.00025f`, `maxGain = 32.0f`, `0.92` peak limiter).
  - Verified Gradle `testDebugUnitTest assembleDebug --no-daemon` (`BUILD SUCCESSFUL`, exit `0`).
- **Web Dars Room**
  - Added pure helper module `public/js/volume-control.js` and updated `public/js/dars-room.js`, `public/dars-room.html` (`step="1"`), and `public/styles.css` (2.5rem touch target following Modern Web Guidance, separate WebKit/Firefox pseudo-elements, `progress()` + `calc()` fallback).
  - Verified full range `0, 1, 2, 5, 8, 10, 25, 50, 75, 100%`, mute/unmute restoration, language/mode persistence, `sessionStorage` reload persistence, and independence from Translated Voice in headless Chrome & Edge `390×844` mobile emulation.

### 2. Three-Device Cinematic Orbital Hero (`#voices`)
- Redesigned only `#voices` (`public/index.html`, `public/styles.css`, `public/js/hero-devices.js`, `public/data/hero-scholars.json`) with a two-column layout:
  - Left: compact **Male Voice Options** panel retaining *"Calm, dignified male voices. Ready in one tap."*, dynamically hydrated from `/api/tts/voices` with one-tap previews (`George`, `ওমর`, `Bob`).
  - Right: GPU-composited 3D orbital showcase (`Laptop → Tablet → Smartphone`) cycling 7 verified official live-camera scholar embeds (zero scraping, rehosting, AI faces, or implied endorsement):
    1. Shaykh Dr. Salih al-Usaymi — `kmtbMxtb5ZY` (`@wmngovksa`)
    2. Shaykh Dr. Salih al-Fawzan — `VRnMrS18spU` (`@twjehDM`)
    3. Shaykh Prof. Dr. Sulayman al-Ruhayli — `ENRYh63IGEQ` (`@sualruhaily`)
    4. Shaykh Prof. Dr. Abd al-Razzaq al-Badr — `GNY_QKHw0RU` (`@wmngovksa`)
    5. Shaykh Prof. Dr. Hasan Bukhari — `t9eCzb7tN5Y` (`@twjehDM`)
    6. Shaykh Salih Al al-Shaykh — `r-2EHZu_1x0` (`@wmngovksa`)
    7. Shaykh Prof. Dr. Abd al-Rahman al-Sudais — `eYIDb-U10s4` (`@twjehDM`)
- Lazy official stills offscreen, max 1 muted `youtube-nocookie.com` iframe on the spotlight foreground device, automatic pause on hidden tab / offscreen / `prefers-reduced-motion` / `saveData` + `2g`, WCAG 2.2.2 Pause/Resume control, zero horizontal overflow across desktop, tablet, and `390×844` mobile.

### 3. Official Tutorial Videos (All 8 Published on `@ShuvoRahmanShuv`)
- Produced 8 real-UI `1920×1080` walkthrough MP4s (`H.264`, `yuv420p` / `bt709`, `48 kHz` AAC, zero instruments, `Charon` Bangla male narration), 8 custom `1280×720` thumbnails, and 8 local `.en.srt` subtitle files.
- Public playlist: **DarsVoice Official Tutorials** — https://www.youtube.com/playlist?list=PLZ-ILvqhVPkI *(created and public; `oEmbed 200`; currently `0` videos pending a quick owner bulk-add in YouTube Studio — intentionally kept unset as `playlistUrl: null` in `public/data/tutorials.json` so the site never links to an empty playlist)*
- Verified `oEmbed 200 OK` videos (all on `https://www.youtube.com/@ShuvoRahmanShuv`):
  1. `01` — Your First Arabic Lecture Translation (`0:51`) — https://www.youtube.com/watch?v=p-qby2QV-ys *(manual `en` captions)*
  2. `02` — Test Male Voices Without a YouTube Video (`0:37`) — https://www.youtube.com/watch?v=77PPRZzAy_Y *(auto `bn` + translated `en` captions)*
  3. `03` — Echo-Free Audio Routing & Auto-Ducking (`0:47`) — https://www.youtube.com/watch?v=gJW-VfXDTJk *(manual `en` captions)*
  4. `04` — Direct Live AI vs Studio Male TTS (Mode A vs Mode B) (`0:47`) — https://www.youtube.com/watch?v=V3JsbOl7S0w *(manual `en` captions)*
  5. `05` — Grounding Classical Books & Monitoring Safety Flags (`0:32`) — https://www.youtube.com/watch?v=4TBrlfUy1_M *(manual `en` captions)*
  6. `06` — Saving Transcript History & Creating Bookmarks (`0:36`) — https://www.youtube.com/watch?v=yGVvovnxdoU *(manual `en` captions)*
  7. `07` — Exporting Honest UTF-8 Bangla & English SRT Subtitles (`0:38`) — https://www.youtube.com/watch?v=-BApW_8o_6c *(manual `en` captions)*
  8. `08` — Guest Mode, Google Sign-In & Deleting Your Data (`0:39`) — https://www.youtube.com/watch?v=M74o8t-KZRg *(auto `bn` + translated `en` captions)*
- Integrated verified IDs into `public/data/tutorials.json` (plus optional **Full Playlist ↗** button support in `public/js/tutorials.js`, ready once `PLZ-ILvqhVPkI` contains the 8 videos).

### 4. Service Worker & Version Sync
- Updated `server/index.mjs` (`2.6.1`), `worker/src/index.mjs` (`2.6.1-cloud`), `public/sw.js` (`darsvoice-shell-v4-7` including `/js/volume-control.js`, `/js/hero-devices.js`, `/data/hero-scholars.json`), and `public/release-meta.json` (`v2.6.1`).
- Preserved Google OAuth, guest mode, Transcript History, Bookmarks, honest SRT export, Help Centre, Privacy Policy, quotas, and zero-migration D1 compatibility.

## Manual Verification Checklist (Samsung Galaxy A24 — Pending Owner Hardware)
Physical Samsung Galaxy A24 hardware was not connected during release automation. Verify manually after installing `DarsVoice-Android.apk` (`v2.6.1`, `versionCode 4`):
1. Open DarsVoice on Samsung Galaxy A24, paste a live/recorded Arabic lecture URL, and press **Load Lecture**.
2. Before starting translation, drag **Original Arabic** down to `0%`, `1%`, `2%`, `5%`, `10%`, `50%`, `100%` and confirm `%` readout and audible level change cleanly.
3. Start translation and confirm **Original Arabic** still drags smoothly to `0%`, `1%`, and `2%` without snapping back to `8%`.
4. Confirm `0%` produces true mute (with the non-blocking capture notice displayed) while **Translated Voice** stays at `100%`; tap **Unmute** and verify exact previous percentage restores.
5. Switch target language (`EN` ↔ `বাংলা`) and mode (Direct Live ↔ Studio Male TTS) and confirm **Original Arabic** keeps its chosen level.
6. Confirm `/tutorials` plays embedded videos cleanly, and confirm `/` `#voices` displays cleanly with zero horizontal scroll.

## Known Notes
- Physical Samsung Galaxy A24 hardware verification remains deferred to the project owner.
- All 8 `.en.srt` files were generated locally; 6/8 videos (`#1, #3, #4, #5, #6, #7`) carry uploaded manual `en` caption tracks on YouTube, while `#2` and `#8` currently serve YouTube's auto `bn` / auto-translated `en` caption tracks.
- Playlist `https://www.youtube.com/playlist?list=PLZ-ILvqhVPkI` (`DarsVoice Official Tutorials`) is created and Public (`oEmbed 200`), currently at `0` videos because Studio UIA playlist checkbox automation did not persist; `playlistUrl` is intentionally `null` in `tutorials.json` until the owner bulk-adds the 8 videos in YouTube Studio Content.
- Descriptions & chapters were confirmed live on `#1` and `#6`; `#2, #3, #4, #7` had `Save` clicked after paste in Studio (CDN cache may still lag), while `#5` and `#8` skipped `Save` during UIA automation and should be spot-checked in Studio.
