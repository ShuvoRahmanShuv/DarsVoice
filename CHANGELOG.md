# Changelog

All notable changes to DarsVoice are documented in this file.

## [2.6.2] — 2027-01-02

### Added
- **Local Authorized 5-Scholar 3D Showcase (`#voices`):** Replaced runtime YouTube embeds with a single seamless-loop `1280×720` `30 fps` silent H.264 MP4 (`public/media/hero-scholars-montage.mp4`, `2.40 MB`, `bt709`/`yuv420p`) assembled strictly from authorized open-reuse sources (IslamHouse.com + `@twjehDM` CC BY creator MP4s).
- **Full Attribution & Unresolved Audit:** Added `docs/SCHOLAR_VIDEO_ATTRIBUTION.md` and `public/data/hero-scholars.json` (`2.6.2-local`) honestly documenting the 5 acquired scholars and the 2 unresolved scholars (Sulayman al-Ruhayli & Salih Al al-Shaykh).
- **Permanent Android Auto-Update System:** Native `PackageInstaller`-based update discovery, progress bar, SHA-256 verification, signing-certificate verification, unknown-sources permission flow, `UpdateInstallResultReceiver`, active-session deferral, and `Settings → About DarsVoice` update controls (`com.darsvoice.companion`, `versionCode 5`).
- **Persistent Android User Preferences:** Language, selected male voice, volume levels, auto-duck, and server preference persist across restarts and same-signature upgrades.
- **Permanent Windows Tauri 2 Signed Auto-Updater:** Added `tauri-plugin-updater` + `tauri-plugin-process`, pinned Ed25519 public key verification, passive NSIS/MSI update installation with restart, and `Settings → About DarsVoice` UI (`public/js/desktop-updater.js`).
- **Unified Release Infrastructure:** Added `scripts/generate-release-manifests.mjs`, `/releases/android/latest.json` and `/releases/windows/latest.json` schema, hardened `.github/workflows/release.yml` (fail-closed signing checks, immutable versioned release assets, Cloudflare Pages deploy + endpoint smoke checks), and `scripts/test-v262-release-ecosystem.mjs`.

### Fixed
- **Same-Origin Demo Media URLs:** Worker `resolveDemoMediaBase()` returns relative `/demo/...` paths behind the Pages Service Binding (`2.6.2-cloud`).
- **Service Worker Media Streaming:** `public/sw.js` (`darsvoice-shell-v4-13` + `darsvoice-media-v4-12`) serves RFC 9110 `206 Partial Content` slices from cached full `200 OK` MP4 responses and bypasses `/releases/*` and `/release-meta.json`.
- **Local Server MIME Types:** Added `.mp4`, `.webm`, `.jpg`, and `.webp` MIME types and caching in `server/index.mjs`.

### Security & Signing Continuity Note
- Prior Android GitHub Releases (`v2.2.0–v2.6.1`) were signed with ephemeral runner debug keys. Starting with `v2.6.2`, DarsVoice Android uses a permanent release keystore stored outside Git (`SHA-256: b33d6ba39f2720739b6f8f211cc4be633864dfca1437af3d67de2c0306c68327`). Existing debug-build users must uninstall once and install `v2.6.2` to receive seamless in-place updates from `v2.6.3` onward.

## [2.6.1] — 2027-01-01
- Fixed mobile Original Arabic volume slider (`0%–100%` without 8% floor), published all 8 official tutorials, and added initial three-device showcase.

## [2.6.0] — 2026-12-31
- Learning Experience release: Transcript History, Bookmarks, UTF-8 SRT export with honest timing verification, Tutorial catalogue, and 10-category Help Centre.

## [2.5.0] — 2026-12-30
- Google OAuth 2.0/OIDC sign-in, guest mode with seamless upgrade migration, same-origin Pages Service Binding proxy, and server-enforced per-user quotas on D1.

## [2.4.0] — 2026-12-29
- Translation quality hardening: multilingual BN/EN KB retrieval, TTS normalizer, malformed JSON recovery, adaptive Pass 2 refinement, and boundary overlap deduplication.

## [2.3.0] — 2026-12-29
- Direct Worker streaming APK download (`/download/android`), brand identity refresh, OG image, and Tauri 2 Windows companion improvements.

## [2.2.0] — 2026-12-29
- Kotlin Android companion app, Windows 11 Tauri 2 desktop app, motion polish, and bKash voluntary support cleanup.
