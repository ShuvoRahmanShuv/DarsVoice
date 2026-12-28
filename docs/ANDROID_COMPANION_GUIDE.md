# DarsVoice Android Companion Guide (v2.1)

This guide covers the native Kotlin Android app under [`android/`](../android), how it achieves single-screen YouTube playback + live spoken translation, and how it connects seamlessly with the mobile website at `https://darsvoice.pages.dev/dars-room`.

## Root Cause of the Original Android Failure & v2.1 Fix

Four concrete defects prevented same-player translation in the earlier companion build (`ffa10ec`):

1. **No embedded YouTube player:** `DarsVoiceScreen.kt` forced users to switch manually between DarsVoice and the external YouTube app.
2. **Whole-UID capture exclusion:** `PlaybackCaptureEngine.kt` called `.excludeUid(Process.myUid())`, which blocked capturing audio from an embedded WebView inside `com.darsvoice.companion`.
3. **No output capture-exclusion policy:** `TranslatedAudioPlayer.kt` played on `USAGE_MEDIA` without `.setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE)`, which would have looped translated speech back into capture once `excludeUid` was removed.
4. **Double-ducking on embedded WebView:** Requesting `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` dispatched `onAudioFocusChange(-3)` back to DarsVoice's own Chromium `AudioFocusDelegate`, stacking OS ducking on top of the lowered YouTube volume slider.

### v2.1 Architecture Fixes

- **Embedded Official YouTube Player (`EmbeddedYouTubePlayer.kt`):** Hosts YouTube's IFrame Player API with `origin=https://darsvoice.pages.dev` (prevents Error 153), reports title/state/seek events to Kotlin, automatically lowers original video volume to `22%` during translation (`100%` when stopped), flushes stale speech on seeks `> 2.5s`, and pauses/resumes with video state.
- **Same-UID Capture + Kernel Output Isolation:** `android:allowAudioPlaybackCapture="true"` is enabled, `.excludeUid(Process.myUid())` is removed, and `TranslatedAudioPlayer` sets `AudioAttributes.ALLOW_CAPTURE_BY_NONE` on both its `AudioTrack` and `AudioFocusRequest`.
- **Speech-Preserving AGC (`PcmMath.applyAdaptiveGain`):** Boosts quiet ducked speech toward `0.11` RMS (`maxGain = 6.5x`) while leaving true silence (`rawRms < 0.0015`) untouched so silence is never amplified into noise.
- **Zero Self-Ducking in Embedded Mode:** `MainActivity` disables OS `AudioFocus` ducking when translating its own embedded WebView (`SELF_DUCK_COUNT=0`), keeping it enabled only for external YouTube app capture.
- **1-Tap Consent on Android 14+:** Uses `MediaProjectionConfig.createConfigForDefaultDisplay()` so Android's system dialog defaults directly to `Share entire screen` / `Share screen` without manual dropdown changes.
- **Seamless Web-to-App Deep Links:** Supports `darsvoice://open?v=VIDEO_ID&url=...&lang=en|bn&voice=Charon&autostart=1` and `https://darsvoice.pages.dev/dars-room?...` (plus `ACTION_SEND` YouTube sharing). Mobile web hands off directly via `intent://open?...` with URL-encoded `S.browser_fallback_url` back to `/dars-room?...&android_install=1`.

## Verified Debug APK Artifact

| Property | Measured Value |
| --- | --- |
| File | `android/app/build/outputs/apk/debug/app-debug.apk` (gitignored) |
| Size | `56,061,182` bytes (`53.46 MB`, unminified multi-ABI debug build) |
| SHA-256 | `B30B38A5FB453A87C344C7C6427F6C4DB24B1C67CB1CCBA6C6717F40EE948344` |
| Application ID | `com.darsvoice.companion` |
| Version | `1.0.0` (`versionCode 1`) |
| SDK Levels | `minSdk 29` (Android 10) / `targetSdk 35` (Android 15) / `compileSdk 35` |
| Native ABIs | `arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64` |
| Build Tooling | Gradle `8.11.1`, AGP `8.7.3`, Kotlin `2.0.21`, Temurin JDK `21.0.13.1` |
| Compiler Warnings | `0` Kotlin warnings (`Icons.AutoMirrored.Filled.OpenInNew` updated) |
| JVM Unit Tests | `9/9` passed (`MaleVoiceCatalogTest`: `1`, `PcmMathTest`: `4`, `YouTubeUrlParserTest`: `4`) |
| Android Emulator | Verified on `Pixel_7` AVD (Android 17 / API 37, software SwiftShader) |
| Physical Galaxy A24 | **Not yet physically verified** (`adb devices -l` returned empty) |

## Measured Emulator Verification Results (`Pixel_7`, API 37)

| Check | Measured Evidence |
| --- | --- |
| Deep-link handoff (`en` & `bn`) | `darsvoice://open?v=FqjswWGKFF4&lang=bn&voice=Charon` loaded `الدروس العلمية لفضيلة الشيخ أ.د. عبدالرزاق بن عبدالمحسن البدر - كتاب شرح كتاب التوحيد` directly inside DarsVoice with `বাংলা` + `Charon · Deep Male` pre-selected and grounded in `The Book of Islamic Monotheism`. |
| 1-tap system consent | `MediaProjectionConfig.createConfigForDefaultDisplay()` opened directly to `Share entire screen` + `Share screen` ([android_final_1tap_consent.png](screenshots/android_final_1tap_consent.png)). |
| `AudioFlinger` output isolation | `Track 65` (`TranslatedAudioPlayer`) confirmed `flags=0x1E00 (FLAG_DEEP_BUFFER + FLAG_NO_MEDIA_PROJECTION + FLAG_MUTE_HAPTIC + FLAG_NO_SYSTEM_CAPTURE)`. `0.0000` feedback leaked across hundreds of frames while `translatorSpeaking=true`. |
| Same-player WebView capture | Embedded WebView `AAudio` (`Track 71`) routed into `AudioOut_1D` (`AUDIO_DEVICE_OUT_REMOTE_SUBMIX`) and captured real non-zero lecture audio (`frame=855 rawRms=0.0055 rawPeak=0.0171 sentRms=0.0357`). |
| Live Gemini connection | Both English (`lang=en, voice=auto`) and Bengali (`lang=bn, voice=Charon`) minted free-tier ephemeral tokens and reached `ws_setup_complete` cleanly with `0` crashes (`FATAL EXCEPTION`: none). |
| Self-ducking elimination | Final APK logged `SELF_DUCK_COUNT=0` (zero `onAudioFocusChange(-3)` events sent back to embedded WebView). |
| Emulator software limit | Under software `SwiftShader`, embedded WebView video buffered/underran heavily (`0.0000` on stalled frames), so Gemini returned silent keepalive audio (`rms=0.0000`) during those stalls. **Sustained audible speech translation from a live playing YouTube lecture still requires physical Samsung Galaxy A24 testing.** |

## Permissions & Security

Verified in the built APK via `aapt2 dump badging` / `xmltree`:

- `android:allowAudioPlaybackCapture="true"`, `android:hardwareAccelerated="true"`, `android:usesCleartextTraffic="true"` (kept for optional USB `http://127.0.0.1:3000` dev backend — move to a debug-only `network_security_config.xml` before any Play Store release).
- `INTERNET`, `ACCESS_NETWORK_STATE`, `RECORD_AUDIO` (required by Android to initialize `AudioPlaybackCapture`; no microphone recording), `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS`, `WAKE_LOCK`.
- Android 14+ ordering enforced in `TranslationForegroundService`: `ServiceCompat.startForeground(...)` runs with `mediaProjection|mediaPlayback` type flags **before** `getMediaProjection()`, with single-use projection consent and `MediaProjection.Callback.onStop()` cleanup.
- Zero API keys embedded in the APK; ephemeral session tokens are minted server-side by `https://darsvoice-api.bayan-studio.workers.dev`.
- Male-only narrator catalog (`auto`, `Charon`, `Orus`, `Alnilam`, `Algieba`, `Fenrir`, `Puck`). Zero female voices exist anywhere in code or UI.
- Operating budget: `$0.00` (free-tier Gemini Live + free Cloudflare Worker/D1).

## Installing on Samsung Galaxy A24

### Option A — Direct APK Transfer (No Developer Tools Needed)

1. Copy `android/app/build/outputs/apk/debug/app-debug.apk` to your phone.
2. Open it in **My Files**, allow installation from that source when prompted, and launch **DarsVoice**.
3. Open **Settings → Apps → DarsVoice → Battery → Unrestricted** so One UI does not stop long 1–3+ hour lectures.

### Option B — USB via ADB (Windows PowerShell)

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices -l
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r "C:\Shuv\Antigravity\DarsVoice\android\app\build\outputs\apk\debug\app-debug.apk"
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" shell am start -n com.darsvoice.companion/.MainActivity
```

## Rebuilding from Source (Windows PowerShell)

Use **Temurin JDK 21** (Android Studio's bundled OpenJDK 25 is incompatible with Gradle `8.11.1`):

```powershell
$env:JAVA_HOME = 'C:\Users\HP\.jdks\temurin-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
Set-Location 'C:\Shuv\Antigravity\DarsVoice\android'
.\gradlew.bat testDebugUnitTest assembleDebug --no-daemon
```

## Remaining Real-Device Verification Checklist (Samsung Galaxy A24)

1. Paste a live/recorded Haramain lecture URL (e.g., `https://www.youtube.com/watch?v=FqjswWGKFF4`) or tap **Open & Translate in App** from `https://darsvoice.pages.dev/dars-room`.
2. Confirm smooth hardware-accelerated YouTube playback with zero buffering stalls.
3. Tap **Translate** and accept the 1-tap system consent prompt.
4. Confirm continuous non-silent input RMS in Diagnostics (`Info` icon) and clear audible **English** male speech.
5. Repeat in **বাংলা** (`Charon` or `Match Lecturer`).
6. Confirm zero echo/feedback loop on both phone speaker and headphones.
7. Test Pause, Resume, Seek, Stop, notification controls, incoming call pause, Bluetooth disconnect pause, and 10–15 min continuous listening.
