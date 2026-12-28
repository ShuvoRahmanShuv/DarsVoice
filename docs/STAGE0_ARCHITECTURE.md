# Stage 0 — Architecture Research & Free-First Feasibility Analysis

> **Project:** DarsVoice — Real-Time Classical Arabic Islamic Lecture Voice Translator  
> **Primary Sources:** Al-Masjid al-Haram (`youtube.com/@twjehdm`) & Al-Masjid an-Nabawi (`youtube.com/@wmngovksa`)  
> **Budget Constraint:** **$0.00** (no paid APIs, no credit card, no paid GPUs, no paid fallbacks)  
> **Verification Date:** December 25, 2026 (verified against official Gemini API documentation via MCP and current provider rate-limit specifications)

---

## 1. Executive Decision

**Selected Stage 1 Architecture (Direct Speech-to-Speech):**  
**`gemini-4-live-translate`** over **`BidiGenerateContentConstrained` (`v1beta` WebSocket)** authenticated with **short-lived server-minted ephemeral tokens** (`POST /v1beta/auth_tokens`), paired with an **isolated official YouTube IFrame Player tab** (`getDisplayMedia` with `suppressLocalAudioPlayback: true` and immediate video-track teardown) and a local **Web Audio API 16 kHz capture / 24 kHz gapless sequential playback engine**.

**Planned Stage 3 Advanced Mode (Knowledge-Base-Grounded Pipeline):**  
**`gemini-transcribe-live-1`** (streaming Arabic ASR with up to 1,000 `custom_vocabulary` terms; best accuracy at ≤100 curated active terms) → **RAG Glossary Lookup** (Cloudflare D1 / local JSON Islamic Knowledge Base) → **`gemini-4-hydrogen` / `gemini-3.8-flash`** (Free Tier contextual translation with theological fidelity guardrails) → **`gemini-3.8-flash-lite-tts`** (Free Tier streaming/chunked neural TTS) or local **Piper TTS** fallback when API TTS quota is constrained.

---

## 2. Official API & Component Verification

### 2.1 Gemini 4 Live Translate (`gemini-4-live-translate`)
Verified from official Gemini Live API documentation (`v1beta`):

| Property | Verified Specification |
| :--- | :--- |
| **Model ID** | `gemini-4-live-translate` (Stable; drop-in successor to `gemini-3.5-live-translate-preview`) |
| **API Surface** | `BidiGenerateContent` WebSocket (`v1beta` required; **not** Live Interactions WebRTC) |
| **Source / Target Languages** | 70+ languages (4,900+ pairs). **Verified supported:** Arabic (`ar`), English (`en`), Bengali (`bn`). |
| **Audio Format** | **Input:** Raw 16-bit LE mono PCM @ **16 kHz** (`audio/pcm;rate=16000`), 100 ms chunks (`3,200 bytes`).<br>**Output:** Raw 16-bit LE mono PCM @ **24 kHz**. |
| **Optional Transcripts** | `inputAudioTranscription: {}` and `outputAudioTranscription: {}` return synchronized `inputTranscription` & `outputTranscription` alongside `AUDIO` output (`responseModalities: ["AUDIO"]`). |
| **Setup-Time System Instruction** | Supported in initial `setup` message **only** (`systemInstruction`). Suitable for concise register/glossary instructions. Cannot be updated mid-session; does **not** support tools, thinking, or text input. |
| **Voice Output** | Default: instant speaker voice replication (omit `speechConfig`). Optional fixed studio voice via `generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName` (sibling of `translationConfig`, e.g., `Fola`, `Charon`, `Fenrir`, `Kore`, `Puck`). Custom Voices API IDs fail (`400 INVALID_ARGUMENT`). |
| **Session Limits** | `<2 s` translation start; `16,384` input / `32,768` output tokens; **up to 60 minutes** continuous session lifetime with transparent refreshes and `GoAway` (~50 s `timeLeft` notice). **120 s client inactivity timeout** (closes with WS `1008` / HTTP `409 ABORTED`, no `GoAway`). |
| **Free-Tier Quota & Cost** | **Free of charge** on Gemini API Free Tier. **`20,000 TPM`** (RPM/RPD not separately published; governed by TPM & concurrent session limits). Audio input consumes `25 tokens/sec` (`1,500 tokens/min`). Free Tier audio may be used to improve Google products. *(Paid Tier pricing is irrelevant because Paid Tier is strictly forbidden under the $0 rule.)* |
| **Ephemeral Token Security** | Server calls `POST /v1beta/auth_tokens` with `x-goog-api-key`, `uses: 1`, `newSessionExpireTime` (60 s), `expireTime` (30 min default, <20 h max), and locked `bidiGenerateContentSetup`. Client connects directly to `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=<token.name>`. Permanent API key never touches frontend code. |

**Key Operational Insight for Free Tier (`20,000 TPM`):**  
At `1,500 input tokens/min` (`25 tokens/s`), a single user listening to one continuous lecture fits within `20,000 TPM`. However, a **public shared single Free Tier API key** serving multiple simultaneous users would breach `20,000 TPM` immediately (`429 RESOURCE_EXHAUSTED` / WS `1011`). Therefore:
- Local/personal use uses the user's own Free Tier key on the local server (minting ephemeral tokens).
- Public deployment (Stage 6) must enforce authenticated per-user quotas or BYOK (Bring Your Own Free-Tier Key) proxied strictly through server-side token minting — never an unauthenticated shared public key.

---

### 2.2 Gemini Transcribe Live 1 (`gemini-transcribe-live-1`) — High-Accuracy Streaming ASR
- **Surface:** `BidiGenerateContent` WebSocket (`v1beta`), ephemeral tokens via `BidiGenerateContentConstrained`.
- **Arabic & Custom Vocabulary:** 88 languages with auto-detection (`input_transcription.language_code`), native 8 kHz / 16 kHz PCM, up to **1,000 `custom_vocabulary` terms** (official docs note best accuracy with ≤100 terms — ideal for biasing recognition toward classical Islamic terminology, book titles, and scholar names such as *al-Ajurri*, *Ibn Taymiyyah*, *Shirk*, *Tawheed al-Uluhiyyah*).
- **Modes:** `VERBATIM` (exact words) and `SMART` (disfluency cleanup).
- **Free Tier & Limits:** **Free of charge** on Free Tier (**`50,000 TPM`**). Maximum continuous streaming duration is **10 minutes per connection** (requires automated seamless reconnection before the 10-min boundary for 60-min lectures). Word-level timestamps and diarization are unsupported (`400 INVALID_ARGUMENT`).

---

### 2.3 Groq Whisper Large V3 (`whisper-large-v3` / `whisper-large-v3-turbo`) — Fallback Assessment
- **Free-Tier Limits (subject to live Groq Console verification):**
  - Audio Seconds per Hour (ASH): **1,800 s/hr** (30 min/hr)
  - Audio Seconds per Day (ASD): **7,200 s/day** (2 hr/day)
  - Requests per Minute (RPM): **10 RPM**
  - Requests per Day (RPD): **100 RPD** (organization-wide)
- **Why Groq Whisper is NOT viable as primary real-time engine:** It is a non-streaming HTTP upload endpoint, not a streaming WebSocket. Even at 10-second chunks (already 10 s+ lag), **100 RPD caps daily use to ~16.7 minutes/day**. At 30-second chunks, latency exceeds 30 s and daily cap is ~50 min.
- **Valid Role:** Short-clip offline benchmark verification (Stage 7) or emergency chunked ASR fallback if Gemini Transcribe quota is exhausted.

---

### 2.4 Classical Arabic → English & Bengali Translation & TTS Options

| Component | Free Option | Hosting / Hardware Reality | Classical Arabic & Islamic Quality |
| :--- | :--- | :--- | :--- |
| **Cloud LLM Translation (Stage 3 Option B)** | `gemini-4-hydrogen` / `gemini-3.8-flash` / `gemini-3.5-flash-lite` (Free Tier) | $0 cloud API; no local GPU needed; rate-limited by Free Tier RPM/RPD | **High** — understands classical *Fusha*, *i'rab*, Qur'anic/Hadith style, and can consume targeted RAG glossary chunks per utterance. |
| **Local Encoder-Decoder MT** | `NLLB-200-distilled-600M` (INT8 ONNX / CTranslate2) | Runs locally on i5-8265U CPU (~0.5–2 s/sentence, ~1.2 GB RAM); **$0 hosting only locally** (cloud hosting would cost $) | **Low–Moderate** — trained primarily on modern web text (FLORES-200); literal/fragile on classical Arabic & theological terms; no glossary prompt support. |
| **Local Quantized LLM** | `Qwen2.5-3B` or `Gemma-3-4B` (Q4_K_M GGUF via `llama.cpp`) | Runs locally on 16 GB RAM i5-8265U CPU (~3–6 s/sentence; 7B+ drops to 2–8 tok/s — too slow for real-time); cloud GPU is NOT free | **Moderate–Good** — supports glossary prompting, strong EN & BN, but too slow on CPU-only laptops for live simultaneous speech. |
| **Multimodal Open-Source S2ST** | `SeamlessM4T v2` (~1.3B–2.3B) | Too heavy for real-time on CPU-only hardware (i5-8265U); requires paid GPU if hosted in cloud | **Moderate** — decent MSA, poor classical Islamic terminology; cannot accept domain glossaries. |
| **Cloud Neural TTS (Stage 3 Option B)** | `gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts` (Free Tier) | $0 cloud API; 100–130+ languages incl. EN & BN; 24 kHz PCM | **High** — natural EN & BN voices, studio clarity. Subject to Free Tier RPM/RPD limits. |
| **Local Neural TTS (Zero-Quota Fallback)** | **Piper TTS** (`en_US` + `bn_BD` ONNX) | Runs locally on CPU at <100 ms latency; $0 offline | **Moderate** — intelligible EN & BN, flatter prosody than neural cloud voices, zero quota ceiling. |
| **Browser Built-in TTS** | `window.speechSynthesis` | 100% browser-local, zero latency | **Low** — OS-dependent, robotic, inconsistent Bengali (`bn-BD`) voices on Windows. |
| **Cloudflare Free Stack (Stage 6)** | Pages (unlimited static) + Workers (`100k req/d`, 10 ms CPU) + D1 (`5M reads/d`, `100k writes/d`, 5 GB) | $0, no credit card needed for Workers Free / Pages / D1 | **Ideal for orchestration, auth, quota ledger, and Islamic Knowledge Base index** (Workers AI `10k neurons/d` is too small for continuous lecture audio). |

---

## 3. Concise Architecture Comparison

| Architecture | Expected Accuracy (Classical Islamic Arabic) | End-to-End Latency | Arabic Support | Bengali (`bn`) Support | Free-Tier Limits | Hardware Requirements | Key API / Technical Limitations |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **A. Direct S2ST: `gemini-4-live-translate` (Stage 1 Primary)** | **Good** (concise setup-time Islamic glossary + register; unverified until Stage 1/7 audio benchmark) | **~1.5–3.0 s** (`<2 s` model start + audio buffering) | **Strong** (`ar`, native continuous stream) | **Official (`bn`)** — direct speech synthesis | Free Tier: **`20,000 TPM`** (~1,500 in-tok/min per stream); 60-min session life | Any browser + lightweight Node/CF Worker (0 local GPU/RAM pressure) | Setup-only `systemInstruction` (cannot dynamically RAG-query a large KB mid-session); 120 s idle timeout; voice replication can drift across pauses unless preset voice selected. |
| **B. Modular Cloud Pipeline: `gemini-transcribe-live-1` + D1/Local Islamic KB + `gemini-3.8-flash` / `gemini-4-hydrogen` + `gemini-3.8-flash-lite-tts` (Stage 3 Advanced)** | **Highest** (100-term ASR vocab biasing + dynamic retrieved glossary entries + strict theological prompt + context window) | **~3.5–6.5 s** (utterance boundary + LLM + TTS first chunk) | **Very Strong** (`custom_vocabulary` biasing for scholars/books/terms) | **Very Strong** (LLM + 100+ lang Gemini TTS) | Transcribe: `50k TPM` (10-min reconnects); LLM & TTS share Free Tier RPM/RPD caps | Any browser + Node/CF Worker + D1 | Higher latency than Option A; 3 separate Free Tier quotas to monitor; 10-min ASR reconnect choreography required. |
| **C. Hybrid Free Fallback: Groq `whisper-large-v3` + Gemini Flash / Local NLLB + Piper TTS** | **Moderate** (no live streaming VAD; NLLB struggles on classical *Fusha*) | **~12–35 s** (chunking + HTTP roundtrip + TTS) | Good MSA; misses rare classical proper nouns without hints | Good (Gemini/Piper) or Literal (NLLB) | Groq: **100 RPD**, 30 min/hr, 2 hr/day | CPU laptop (for local NLLB/Piper) or cloud APIs | **100 RPD hard blocker** makes real-time continuous lectures infeasible on Groq free tier. |
| **D. Fully Local CPU Stack (`faster-whisper` + `Qwen2.5-3B` / `NLLB` + `Piper`)** | **Low–Moderate** (small Whisper weak on mosque reverb + classical Arabic; NLLB weak on classical syntax) | **~8–25 s+** (often lags behind real-time on i5-8265U) | Weak on small Whisper; large-v3 non-real-time on CPU | Moderate (`bn-BD` Piper flat) | Unlimited ($0 forever) | **High CPU load** on i5-8265U (4C/8T, 16 GB RAM, no NVIDIA GPU); heavy battery/thermal drain | Cannot keep up in real-time with high-accuracy classical Arabic models without a dedicated GPU. |

---

## 4. Local vs. External Component Split

- **Runs Locally (Browser + Lightweight Server / Edge):**
  - Official YouTube IFrame Player API playback (`/player.html`) + `BroadcastChannel` state sync (play/pause/stop).
  - Chrome `getDisplayMedia` tab audio capture (`suppressLocalAudioPlayback: true`, immediate video-track teardown).
  - `AudioWorklet` anti-aliased downsampling (`48/44.1 kHz → 16 kHz Int16 LE mono PCM`, 100 ms framing, RMS energy metering).
  - Local `GainNode` mixer (independent Original Arabic volume `0–100%` without attenuating the Arabic input fed to Gemini).
  - Sequential gapless `24 kHz Int16 → Float32` playback scheduler (strict single-queue monotonic scheduling — **zero overlapping or duplicate speech**).
  - Quota ledger, token minting gatekeeper, rate-limit circuit breaker, and Stage 2/3 Islamic Knowledge Base index (local JSON → Cloudflare D1 in Stage 6).
- **Runs Externally (Free Tier Only):**
  - Ephemeral token minting (`POST /v1beta/auth_tokens`).
  - Real-time speech-to-speech inference (`gemini-4-live-translate` over `BidiGenerateContentConstrained`).
  - Stage 3 Option B (when enabled): `gemini-transcribe-live-1` + `gemini-3.8-flash` / `gemini-4-hydrogen` + `gemini-3.8-flash-lite-tts`.

---

## 5. YouTube Capture Architecture (100% Policy-Compliant, Zero Feedback Loop)

Browsers prohibit reading audio from cross-origin `<iframe src="https://www.youtube.com/embed/...">` via `createMediaElementSource`. Downloading streams or extracting private media URLs is strictly prohibited.

**Solved cleanly using official browser & YouTube APIs:**
1. **Stage 1 (Desktop Web App — Isolated Official Player Tab):**
   - User pastes any YouTube watch/live URL (e.g., from `@twjehdm` or `@wmngovksa`) in the main DarsVoice app.
   - DarsVoice opens an isolated same-origin `/player.html?v=<videoId>` tab containing **only** the official **YouTube IFrame Player API** (or user can capture any existing open YouTube tab).
   - Main DarsVoice tab calls `navigator.mediaDevices.getDisplayMedia({ video: true, audio: { suppressLocalAudioPlayback: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, selfBrowserSurface: 'exclude' })`, immediately calls `videoTrack.stop()`, and routes the isolated Arabic audio track into two branches:
     - **Branch 1 (Arabic Monitor):** `Source → GainNode(originalVolume) → Speakers` (allows muting or lowering Arabic to e.g. 12%).
     - **Branch 2 (Translator Input):** `Source → AudioWorklet(16 kHz PCM) → Gemini 4 Live Translate` (always full 100% clean Arabic signal).
   - Because translated English/Bengali audio plays **only** in the main DarsVoice tab (not the captured player tab), **audio feedback loops are structurally impossible**, and `suppressLocalAudioPlayback: true` silences only raw YouTube speakers — never DarsVoice's translated voice.
   - `BroadcastChannel('darsvoice-player')` automatically stops/pauses the Gemini session when YouTube playback stops/pauses (protecting Free Tier quota and preventing 120 s idle `1008` disconnects).
2. **Stage 4 (Chrome Extension):** Uses Chrome's official `chrome.tabCapture` API directly on any YouTube tab while routing translated playback through the Extension Offscreen Document / Side Panel (same zero-feedback guarantee without a second tab).
