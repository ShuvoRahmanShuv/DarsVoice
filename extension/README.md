# DarsVoice Chrome & Edge Extension (Manifest V3)

Translate any live or recorded Arabic Islamic lecture directly inside a `youtube.com` tab using Chrome's official `tabCapture` API and offscreen Web Audio mixing.

## Prerequisites

1. Run the local DarsVoice server first from the repository root:
   ```powershell
   npm start
   ```
2. Confirm `http://127.0.0.1:3000` is running with your free-tier `GEMINI_API_KEY` configured in `.env`.

## Load in Google Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the folder:
   `C:\Shuv\Antigravity\DarsVoice\extension`
5. Pin **DarsVoice** in the Chrome toolbar.

## Load in Microsoft Edge

1. Open `edge://extensions` in Edge.
2. Enable **Developer mode** (left sidebar toggle).
3. Click **Load unpacked**.
4. Select `C:\Shuv\Antigravity\DarsVoice\extension`.

## How to Use

1. Open any Arabic lecture on YouTube (e.g. `https://youtube.com/@twjehdm` or `https://youtube.com/@wmngovksa`).
2. Click the **DarsVoice** toolbar icon.
3. Choose **English** or **বাংলা (Bengali)** and your preferred AI narrator voice.
4. Click **Translate This YouTube Tab**.
5. Adjust **Original Arabic** (0%–100% or Mute) and **Translated Voice** volumes independently without disrupting normal YouTube playback.
6. Click **Stop Translation** (or close the YouTube tab) to release the capture stream and free-tier session immediately.
