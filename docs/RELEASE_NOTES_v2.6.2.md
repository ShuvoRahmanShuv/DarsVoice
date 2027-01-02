# DarsVoice v2.6.2 — Production Release Notes

**Free Forever (\$0) · Verified Male Narrators Only · Production Release**

## Highlights

1. **Approved 5-Scholar Local 3D Showcase (`#voices`)**
   - Migrated from runtime YouTube embeds to a single locally hosted `1280×720`, `30 fps`, silent H.264 looping MP4 (`public/media/hero-scholars-montage.mp4`, `2.40 MB`, `yuv420p`, `bt709`).
   - Zero YouTube API requests or iframes on the homepage showcase; frame-locked across sculpted Three.js Laptop, Tablet, and Smartphone devices (`Laptop → Tablet → Smartphone`).
   - Five verifiably authorized excerpts included (`IslamHouse.com` Open Reuse Policy + `@twjehDM` official CC BY creator MP4s).
   - **Honest unresolved audit:** **Shaykh Prof. Dr. Sulayman al-Ruhayli** and **Shaykh Salih Al al-Shaykh** remain explicitly excluded because no creator-authorized downloadable on-camera video exists yet. Full provenance lives in `docs/SCHOLAR_VIDEO_ATTRIBUTION.md` and `public/data/hero-scholars.json`.

2. **Permanent Android Auto-Update System (`com.darsvoice.companion`, `v2.6.2`, `versionCode 5`)**
   - Automatic update discovery (startup & foreground with 6-hour cooldown, never interrupting active live translation) plus manual **Settings → About DarsVoice → Check for Updates**.
   - One-tap native `PackageInstaller` update flow with progress bar, SHA-256 checksum verification, package identity & signing-certificate check, Android 8+ unknown-app permission guidance, cancel/retry, and optional/mandatory update modes.
   - User preferences (language, male voice, original/translated volume, auto-duck, server URL) now persist across restarts and in-place updates.
   - **One-time migration notice for legacy builds (`v2.2.0–v2.6.1`):** Previous GitHub Releases were signed with ephemeral runner debug keys that no longer exist. Starting with `v2.6.2`, DarsVoice uses a permanent 4096-bit RSA release keystore (cert SHA-256: `b33d6ba39f2720739b6f8f211cc4be633864dfca1437af3d67de2c0306c68327`). Uninstall any older debug build once, install `v2.6.2`, and every future release upgrades seamlessly in place.

3. **Permanent Windows Tauri 2 Signed Auto-Updater (`v2.6.2`)**
   - Integrated `tauri-plugin-updater` and `tauri-plugin-process` with pinned Ed25519 signature verification (never disabled).
   - Startup update check + **Settings → About DarsVoice → Check for Updates**, download progress bar, signature verification, passive NSIS/MSI install, and automatic relaunch.
   - Keeps direct Windows `.exe` and `.msi` download links operational.

4. **Unified CI/CD & Backend Parity (`2.6.2-cloud`)**
   - Worker `resolveDemoMediaBase()` serves same-origin `/demo/...` URLs behind the Pages Service Binding (eliminating CSP warnings on Staging/Production).
   - Hardened `.github/workflows/release.yml` fails closed on missing signing keys, computes SHA-256 and minisign metadata via `scripts/generate-release-manifests.mjs`, never overwrites prior releases, and verifies production endpoints.
   - Preserves all v2.4, v2.5, v2.6, and v2.6.1 features (zero D1 migrations required).
