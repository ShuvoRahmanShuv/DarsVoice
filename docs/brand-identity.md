# DarsVoice Brand Identity Specification (v2.3)

## 1. Brand Concept
DarsVoice represents the intersection of **Education, Voice, Translation, and Technology**:
- **Open scholarly book cradle (lower arcs):** Grounded classical Islamic knowledge (*Duroos* from primary Arabic works).
- **Symmetrical 5-bar rising acoustic waveform:** Calm, dignified spoken English and Bangladeshi Bengali male narration radiating upward from the text.
- **Center jewel dot:** Unified focus and balanced translation fidelity.

Explicit exclusions: no generic microphone icon, no crescent moon, no mosque silhouette, and no generic AI sparkle.

## 2. Official Color Palette

| Role | Hex | Usage |
| --- | --- | --- |
| Obsidian Ground | `#05110C` / `#060A08` | Primary dark app backgrounds, OG canvas, tile base |
| Deep Emerald Tile | `#0D2C20` / `#081C14` | App icon tile gradient |
| Signal Emerald | `#1EC283` / `#14B87A` / `#4BE2A7` | Primary waveform bars, lower book arc, active indicators |
| Warm Gold | `#F2D896` / `#D8B261` / `#B0812F` | Upper book leaves, harmonic waveform bars, spine jewel |
| Light-Surface Forest | `#11875D` / `#074B33` | High-contrast emerald variant on light backgrounds |
| Burnished Gold | `#D4A446` / `#9A6D1D` | High-contrast gold variant on light backgrounds |
| Notification White | `#FFFFFF` | Android monochrome status-bar & themed adaptive icon |

## 3. Logo Variants
- **`public/assets/logo.svg`:** Primary dark obsidian-emerald squircle tile with subtle gold-emerald gradient stroke, open book, and 5-bar rising waveform (`viewBox="0 0 64 64"`). Used in headers, download badges, favicon, and launcher icon renders.
- **`public/assets/logo-mark.svg`:** Transparent-background emblem in emerald + warm gold for dark surfaces, social banners, and overlays.
- **`public/assets/logo-light.svg`:** Transparent-background emblem in deep forest emerald + burnished gold for light paper or print surfaces.
- **`android/app/src/main/res/drawable/ic_stat_darsvoice.xml`:** Pure white monochrome `24dp` silhouette for Android notifications and Android 13+ themed launcher icons.

## 4. Wordmark & Typography Rules
- Always render the **DarsVoice** wordmark as live HTML/CSS or native text — never bake tiny wordmark text inside raster icon files.
- Display/headline serif: `Instrument Serif` (with italic accent on key words).
- UI/wordmark sans: `Plus Jakarta Sans`, semi-bold/bold, tight tracking (`-0.02em`).
- Arabic labels: `Amiri` (`dir="rtl" lang="ar"`).
- Bengali copy: `Noto Sans Bengali`.

## 5. Clear Space & Minimum Sizing
- Maintain minimum clear space equal to **1/4 of the mark width** on all four sides.
- Minimum digital sizes:
  - Favicon / extension toolbar: `16 × 16 px` (use squircle tile `logo.svg` / `darsvoice.ico`).
  - Header / download badge: `28 × 28 px` to `34 × 34 px`.
  - Android notification icon: `24 × 24 dp` (monochrome `ic_stat_darsvoice.xml`).
  - Android adaptive foreground: strictly centered inside the `66 × 66 dp` safe zone (`21..87` of `108 × 108 dp`).

## 6. Usage Rules
- **Do:** Keep uniform 1:1 scaling and original aspect ratio. Use `logo-light.svg` on bright backgrounds.
- **Don't:** Stretch, skew, rotate, add drop-shadow bloat, recolor bars to neon hues, or overlay text on top of the waveform bars.

## 7. Cross-Platform Asset Inventory
| Surface | File(s) | Dimensions |
| --- | --- | --- |
| Web / Header / Favicon SVG | `public/assets/logo.svg`, `logo-mark.svg`, `logo-light.svg` | Vector `64×64` |
| Web Favicon ICO | `public/assets/darsvoice.ico` | Multi-size `16/32/48/256` |
| PWA Icons | `public/assets/icon-192.png`, `public/assets/icon-512.png` | `192×192`, `512×512` |
| Social Open Graph Card | `public/assets/darsvoice-og-v23.png` | `1200×630` |
| Chrome/Edge Extension | `extension/icons/icon-16.png`, `icon-48.png`, `icon-128.png` | `16`, `48`, `128` |
| Windows Tauri 2 Desktop | `desktop/src-tauri/icons/{32x32,128x128,128x128@2x,icon}.png`, `icon.ico` | `32/128/256/512` + multi `.ico` |
| Android App & Adaptive Icon | `android/app/src/main/res/drawable/ic_{darsvoice_logo,launcher_background,launcher_foreground,stat_darsvoice}.xml` + `mipmap-anydpi-v26/ic_launcher{,_round}.xml` | `108dp` adaptive / `24dp` notification |
