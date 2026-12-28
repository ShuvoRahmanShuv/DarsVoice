# DarsVoice Android Companion Guide

This guide covers the native Kotlin Android companion app under [`android/`](../android) and how it pairs with the mobile-first PWA at `https://darsvoice.pages.dev/dars-room`.

## Why a Native Companion Exists Alongside the Mobile PWA

Mobile browsers (including Android Chrome and Android WebView) cannot capture cross-app audio playback, do not support desktop Chrome extensions (`chrome.tabCapture`), and hardcode `ALLOW_CAPTURE_BY_SYSTEM` so third-party apps receive silence from browser tabs.

The native Android companion app solves single-phone listening using Android 10+ `AudioPlaybackCaptureConfiguration` with `MediaProjection` inside an Android 14+ compliant foreground service. You play the lecture in the official YouTube Android app while DarsVoice translates in the background and plays male-only English or Bangladeshi Bengali speech.

## Verified Debug APK Artifact

| Property | Measured Value |
| --- | --- |
| File | `android/app/build/outputs/apk/debug/app-debug.apk` (gitignored) |
| Size | `55,938,532` bytes (`53.35 MB`, unminified multi-ABI debug build) |
| SHA-256 | `C8B6CFC4DB495946A2AA254116AFBB98739B8506855CF69A0BEE65996D278CB5` |
| Application ID | `com.darsvoice.companion` |
| Version | `1.0.0` (`versionCode 1`) |
| SDK Levels | `minSdk 29` (Android 10) / `targetSdk 35` (Android 15) / `compileSdk 35` |
| Native ABIs | `arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64` |
| Launchable Activity | `com.darsvoice.companion.MainActivity` |
| Build Tooling | Gradle `8.11.1`, AGP `8.7.3`, Kotlin `2.0.21`, Temurin JDK `21.0.13.1` |
| JVM Unit Tests | `7/7` passed (`MaleVoiceCatalogTest`: 1, `PcmMathTest`: 3, `YouTubeUrlParserTest`: 3) |
| Real-Device Status | **Not yet tested on physical Samsung Galaxy A24** (`adb devices -l` returned no connected devices) |

## Permissions & Android 14+ Compliance

Declared in [`android/app/src/main/AndroidManifest.xml`](../android/app/src/main/AndroidManifest.xml) and verified with `aapt2 dump badging`:

- `INTERNET`, `ACCESS_NETWORK_STATE` — connects to the DarsVoice Cloudflare Worker (`https://darsvoice-api.bayan-studio.workers.dev`) and Gemini Live WebSocket.
- `RECORD_AUDIO` — required at runtime by Android to initialize `AudioPlaybackCapture` (no microphone recording is used).
- `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` — matches `foregroundServiceType="mediaProjection|mediaPlayback"`.
- `POST_NOTIFICATIONS` — shows persistent Pause / Resume / Stop media controls on Android 13+.
- `WAKE_LOCK` — tagged partial wake lock (`DarsVoice:LiveTranslation`, capped at 3 hours) to sustain long lectures with the screen locked.

Android 14+ lifecycle safeguards in `TranslationForegroundService`:

1. `ServiceCompat.startForeground(...)` is called with `FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION | FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK` **before** calling `MediaProjectionManager.getMediaProjection()`.
2. The `MediaProjection` consent `Intent` is treated as single-use per session.
3. `MediaProjection.Callback.onStop()` shuts down capture, WebSocket, playback, and wake lock cleanly if Android revokes capture.

## Audio Routing & Zero-Feedback Design

- **Capture (`PlaybackCaptureEngine`):** Matches `USAGE_MEDIA` and `USAGE_UNKNOWN`, and calls `.excludeUid(Process.myUid())` so DarsVoice never captures its own translated speech. Tries `16 kHz` mono PCM directly and falls back to `48 kHz` with box-average downsampling to `16 kHz`.
- **Silence detection:** If captured RMS stays below `0.008` for ~4.5 seconds (`45` × 100 ms frames), the app surfaces a clear warning instead of pretending translation is active.
- **Playback (`TranslatedAudioPlayer`):** Plays `24 kHz` mono PCM through `AudioTrack` (`USAGE_MEDIA`, `CONTENT_TYPE_SPEECH`) with `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`, independent translated volume (`0–100%`), mute toggle, and automatic pause on external audio focus loss (incoming calls) or `ACTION_AUDIO_BECOMING_NOISY` (Bluetooth/headphone disconnect).
- **Network recovery:** `ConnectivityManager.NetworkCallback` marks offline status and triggers reconnection when connectivity returns.
- **Source volume limitation:** Android does not expose independent per-app volume sliders for other apps like YouTube. DarsVoice uses `AudioFocus` ducking where the source app honors it; users adjust YouTube volume manually if needed.

## Backend, Security & Cost Discipline

- **Default backend:** `https://darsvoice-api.bayan-studio.workers.dev` (free-tier Cloudflare Worker + D1, tested with no `Origin` header: `GET /api/bootstrap` and `POST /api/kb/inspect` both return HTTP `200`).
- **Optional USB dev backend:** `http://127.0.0.1:3000` (requires `adb reverse tcp:3000 tcp:3000`). Note: `android:usesCleartextTraffic="true"` is currently enabled for this local USB workflow and should be restricted to a debug network security config before any public store release.
- **Zero embedded secrets:** No API keys are compiled into the APK. Ephemeral session tokens are minted server-side. Optional user-supplied personal Gemini keys remain in memory only for the current session.
- **Male-only narrator catalog:** Strictly mirrors the website (`auto`, `Charon`, `Orus`, `Alnilam`, `Algieba`, `Fenrir`, `Puck`). Zero female voices exist in code or UI.
- **Operating budget:** `$0.00` (Gemini Live free tier + free Cloudflare Worker/D1 quotas).

## Installing on Samsung Galaxy A24

### Option A — USB via ADB (Windows PowerShell)

1. On the Galaxy A24: **Settings → About phone → Software information**, tap **Build number** 7 times.
2. Open **Settings → Developer options** and enable **USB debugging**.
3. Connect the phone via USB, accept the RSA debugging prompt, and run:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices -l
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r "C:\Shuv\Antigravity\DarsVoice\android\app\build\outputs\apk\debug\app-debug.apk"
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" shell am start -n com.darsvoice.companion/.MainActivity
```

### Option B — Direct APK Sideload

1. Copy `android/app/build/outputs/apk/debug/app-debug.apk` to the phone over USB or local transfer.
2. Verify SHA-256 matches `C8B6CFC4DB495946A2AA254116AFBB98739B8506855CF69A0BEE65996D278CB5`.
3. Tap the APK in **My Files**, allow installation from that source when prompted, and open **DarsVoice**.

### Samsung One UI Battery Setting (Important for 1–3+ Hour Lectures)

Go to **Settings → Apps → DarsVoice → Battery → Unrestricted**. Without this, One UI may kill the background foreground service during long screen-off listening sessions.

## Rebuilding from Source (Windows PowerShell)

Use **Temurin JDK 21** (Android Studio's bundled OpenJDK 25 is incompatible with Gradle `8.11.1`):

```powershell
$env:JAVA_HOME = 'C:\Users\HP\.jdks\temurin-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
Set-Location 'C:\Shuv\Antigravity\DarsVoice\android'
.\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
```

## Known Platform & Quality Limitations

- **Source app capture restrictions:** Some YouTube videos (DRM-protected or restricted media) and all Android Chrome/WebView tabs return silent buffers under `AudioPlaybackCapture`. DarsVoice detects silence honestly and does not attempt to bypass OS or DRM restrictions.
- **Bengali live baseline:** Uses Gemini Live Translate directly (no unsafe experimental modular Bengali output).
- **Audio quality / unminified debug build:** Debug APK packages all ABIs and extended icons (`53.35 MB`); a signed release build with R8 and ABI splits will be substantially smaller.
- **Compiler deprecation notice (non-blocking):** `DarsVoiceScreen.kt:585` uses `Icons.Filled.VolumeOff`/`VolumeUp` instead of `Icons.AutoMirrored.Filled.*`.

## 15-Point Real-Device Verification Checklist (Galaxy A24)

Run these manually once the phone is connected or sideloaded (none have been claimed passed yet):

1. Runtime `RECORD_AUDIO` and `POST_NOTIFICATIONS` prompts appear and grant cleanly.
2. Android `MediaProjection` capture consent dialog opens and returns cleanly.
3. Official YouTube Android app plays an Arabic lecture (e.g., from `@twjehdm` or `@wmngovksa`).
4. Diagnostics show non-silent input RMS (`>= 0.008`) and increasing input duration.
5. Live English (`en`) translation starts and produces audible male speech.
6. Live Bengali (`bn`) translation starts and produces audible male speech.
7. Zero echo/feedback loop (DarsVoice does not translate its own output).
8. Switching from DarsVoice to YouTube keeps translation playing.
9. Locking the screen keeps audio active with battery set to **Unrestricted**.
10. Notification **Pause**, **Resume**, and **Stop** actions work reliably.
11. `AudioFocus` ducking behavior checked against YouTube playback.
12. Translated volume slider (`0–100%`) and Mute toggle respond immediately.
13. Bluetooth/headphone disconnect pauses cleanly (`ACTION_AUDIO_BECOMING_NOISY`).
14. Incoming call pauses cleanly on audio focus loss.
15. Sustained `10–15` minute continuous lecture check (check drops, reconnects, and thermal/battery use).
