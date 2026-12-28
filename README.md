# DarsVoice — Classical Arabic Islamic Lecture Voice Translation Website

**$0 Forever · Sadaqah Jariyah · Male Narrators Only.**

A two-page professional web platform built for listening to classical Arabic Islamic lectures (Duroos) from:

- **Al-Masjid al-Haram:** `https://www.youtube.com/@twjehdm` (Live: `https://www.youtube.com/@twjehdm/streams`)
- **Al-Masjid an-Nabawi:** `https://www.youtube.com/@wmngovksa` (Live: `https://www.youtube.com/@wmngovksa/streams`)

## Primary Website Routes

1. **`/` (`http://127.0.0.1:3000/`)** — Editorial scholarly introduction page, terminology showcase, 4-step method, prerecorded male voice A/B/C demonstration, book-centred Islamic Knowledge Base showcase, Haramain sources, and honest transparency notes.
2. **`/dars-room` (`http://127.0.0.1:3000/dars-room`)** — The full live listening & voice translation studio with official YouTube IFrame player, repaired zero-dead-end Playing Companion Tab audio capture, **Mode A (Direct Live — Gemini 4 Live Translate)** and **Mode B (Modular Male TTS — Arabic ASR → Stage 2 KB → Safety Gate → Local Male Open-Weight TTS)**, real-time end-to-end Pipeline Diagnostics, separate Prerecorded Demo & Real Live Tests, Male-Only Voice Preview Studio, and optional collapsed Reference Panel.

## One-Click Launch (Windows)

- **Start:** Double-click **`Start-DarsVoice.bat`** (or the Desktop **DarsVoice** shortcut).
- **Stop:** Double-click **`Stop-DarsVoice.bat`** (safe PID-scoped shutdown — never kills unrelated Node processes).

## Documentation

- [docs/DARSVOICE_SETUP.md](docs/DARSVOICE_SETUP.md) — Complete setup, `.env`, launch, extension loading, and troubleshooting guide.
- [docs/DARSVOICE_WEBSITE_RELEASE_REPORT.md](docs/DARSVOICE_WEBSITE_RELEASE_REPORT.md) — Root-cause fixes, two-route website architecture, male narrator register, deployment guidance, and limitations.
- [docs/DARSVOICE_REAL_AUDIO_VERIFICATION.md](docs/DARSVOICE_REAL_AUDIO_VERIFICATION.md) — Actual measured live audio results (Mode A EN/BN & Mode B EN/BN).
- [docs/DARSVOICE_MODEL_LICENSING.md](docs/DARSVOICE_MODEL_LICENSING.md) — Individual model, dataset, and app licensing register.

## Verification Commands (Windows PowerShell)

```powershell
cd C:\Shuv\Antigravity\DarsVoice
npm test
node scripts/test-stage2-kb.mjs
node scripts/test-v1-features.mjs
python scripts/test-portable-lab.py
node scripts/test-modular-live.mjs
npm run verify:live -- .\public\demo\demo_arabic_tawheed.wav both
```
