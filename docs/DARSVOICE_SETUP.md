# DarsVoice — Setup, Launch & Troubleshooting Guide

**$0 Operating Budget · Male Narrators Only · Permanent Local Keys.**

## 1. Prerequisites

- **Windows 10/11** with **Node.js 20+** (verified on `v24.20.0`).
- **Google Chrome** or **Microsoft Edge** (for official tab audio capture and the Manifest V3 extension).
- **Optional (already installed in this workspace):**
  - `ffmpeg` (for CLI live audio verification scripts).
  - `.venv-tts` (Python 3.12 virtualenv containing `kokoro-onnx`, `piper-tts`, and `libra-tts[onnx]` for local male narrator voice previews and Mode B modular TTS).

## 2. Environment Configuration (`.env`)

Your permanent Gemini API key stays strictly inside server-side `.env` (gitignored, never exposed to browsers):

```powershell
Copy-Item .env.example .env
```

Set:
```env
GEMINI_API_KEY=your_free_tier_ai_studio_key
```

To get a free-tier key (no credit card required), visit `https://aistudio.google.com/apikey`.

## 3. Launch & Shutdown

### One-Click (Recommended on Windows)
- **Start:** Double-click **`Start-DarsVoice.bat`** in `C:\Shuv\Antigravity\DarsVoice` (or the **DarsVoice** Desktop shortcut).
  - Checks Node.js, prevents duplicate servers, waits until `http://127.0.0.1:3000/api/health` returns HTTP `200`, and opens Chrome or Edge.
- **Stop:** Double-click **`Stop-DarsVoice.bat`** to stop only DarsVoice's recorded PID cleanly.

### Terminal (Windows PowerShell)
```powershell
cd C:\Shuv\Antigravity\DarsVoice
npm start
```

### Website Routes
- **Home / Editorial Landing Page:** `http://127.0.0.1:3000/`
- **Dars Room (Listening & Translation Studio):** `http://127.0.0.1:3000/dars-room`
- **Playing Companion Tab:** `http://127.0.0.1:3000/player.html`

## 4. Chrome / Edge Browser Extension (Manifest V3)

Use this whenever a YouTube lecture disables embedding (Error `101`/`150`/`153`) or when you prefer translating directly on `youtube.com`:

1. Start the local DarsVoice server first (`Start-DarsVoice.bat` or `npm start`).
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select: `C:\Shuv\Antigravity\DarsVoice\extension`.
5. Open any Arabic lecture tab on `youtube.com`, click the **DarsVoice** toolbar icon, choose **English** or **বাংলা**, pick a **Male** narrator voice, and click **Translate This YouTube Tab**.

## 5. How to Get Audible Translated Voice From YouTube

Because browsers prohibit JavaScript from reading audio inside a cross-origin YouTube iframe directly:

1. Open `http://127.0.0.1:3000/dars-room`.
2. Paste a valid YouTube lecture URL (`watch?v=`, `youtu.be/`, `/live/`, `/embed/`, `/shorts/`, or mobile URL) and click **Load Lecture**.
   - Note: `https://youtube.com/@twjehdm` and `https://youtube.com/@wmngovksa` are **channel URLs**, not single videos. Click **Live Dars** or **Official Channel** to pick a specific lecture URL.
3. Click **1. Open Playing Companion Tab** (opens `/player.html?v=<ID>&autoplay=1`). Verify the video is actually playing unmuted (`Companion Tab: Playing Audio ✓`).
4. Switch back to `/dars-room`, choose **Mode A (Direct Live AI)** or **Mode B (Modular Male TTS)**, select **English** or **বাংলা** and a **male** voice, and click **2. Start Translation (Select Tab Audio)**.
5. In Chrome's tab picker, choose the **DarsVoice — Isolated YouTube Lecture Player** tab (or your open `youtube.com` tab) and make sure **"Also share tab audio"** is checked!
6. Open the **Diagnostics** drawer at any time to confirm real non-zero `Input Frames`, `Peak Input RMS > 0.004`, `API / WS Setup = Yes / Yes`, `Output Audio Bytes > 0`, and `Play Start >= 1`.

## 6. Troubleshooting

- **"Captured audio track has been silent for ~4 seconds (RMS < 0.004)":** The YouTube video is paused, muted, or the wrong tab was selected. Click Play inside the companion tab and verify its YouTube volume slider is at 100%.
- **Embedding Disabled (YouTube Error 101 / 150 / 153):** Click **Open on YouTube**, then translate that tab via **Start Translation** or the Chrome/Edge extension.
- **Port 3000 already in use:** Run `Stop-DarsVoice.bat`, then run `Start-DarsVoice.bat`.
- **Voice preview returns error:** Verify `.venv-tts\Scripts\python.exe` exists; pre-bundled male preview WAVs in `public/demo/voices/` work instantaneously without Python synthesis.
