# DarsVoice — Hardware-Tiered & Lifetime-Free Public Deployment Architecture

> **Mission:** Deliver a reliable, real-time classical Arabic → English / Bengali voice translator for 1–3+ hour Islamic lectures that remains **$0 to users forever** — no subscriptions, no ads, no paid tiers, no mandatory API keys for end users, and **never** running public inference on Google Colab.

---

## 1. Hard Engineering Truths (Zero Wishful Thinking)

1. **Open-source weights do NOT equal free cloud hosting.** Running `Qwen3-8B` + `Cohere Transcribe 2` continuously for thousands of simultaneous listeners requires real GPU hardware.
2. **Google Colab is strictly a research lab**, never a public production server (prohibited by Colab ToS, ephemeral 12-hour disconnects, idle timeouts, zero SLA).
3. **Offline throughput (`RTF < 1.0`) is NOT live streaming.** Processing a 30-minute lecture in 28 minutes (`RTF = 0.93`) fails as a live translator because audio queues drift behind the speaker, pauses stall output, and first-audio latency becomes unacceptable. True live streaming requires **`RTF <= 0.65–0.70`** (headroom for bursts), **utterance chunking (`3–6 s` VAD windows)**, **first-audio latency `<= 3.5–4.0 s`**, and **bounded memory over 3+ hours**.
4. **Users on CPU-only laptops (like HP EliteBook 840 G6 — Intel i5-8265U, Intel UHD 620, 16 GB RAM)** cannot run `Whisper Large V3` + `Qwen3-8B` simultaneously in real time locally. The architecture must support multiple hardware tiers seamlessly.

---

## 2. Four-Tier Hardware & Inference Matrix

| Tier | Target Hardware | ASR Engine | KB Retrieval | Translation Engine | TTS Engine (EN / BN) | Live Streaming Feasibility & Trade-Off |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Tier 0: Zero-GPU Client + Hybrid Free Edge (Current Stage 1 + Stage 6)** | Any laptop/phone (including HP EliteBook 840 G6 i5-8265U, Samsung A24) | `gemini-4-live-translate` (Direct S2ST, Free Tier BYOK/auth) **or** `gemini-transcribe-live-1` (100-term Islamic vocab) | Local/D1 `<1 ms` (`kb-retriever.mjs`) | Direct S2ST **or** Free Tier Flash LLM + Stage 2 KB | Direct 24 kHz audio **or** Local Piper ONNX / `gemini-3.8-flash-lite-tts` | **Live-viable (`~1.5–3.5 s` TTFA)** with zero local GPU load. Limited by upstream Free Tier TPM (`20K TPM` = 1 stream/key); suitable as personal/early-access mode, NOT single-key global public hosting. |
| **Tier 1: Local CPU-Only Offline / Low-Memory Fallback** | HP EliteBook 840 G6 (i5-8265U, 4C/8T, 16 GB RAM, no NVIDIA GPU) | `faster-whisper` (`small` INT8, CPU) or `Cohere Transcribe 2 Nano` ONNX/INT8 | Local CPU **`0.69 ms`** (`kb_retriever.py`) | `Qwen3-1.7B` Q4_K_M (`llama.cpp`, ~8–14 tok/s on CPU) | **Piper ONNX** (`en_US-ryan-medium` 63 MB, `bn_BD-google-medium` 77 MB) | **Delayed live / near-real-time (`~6–12 s` lag)**; works 100% offline forever at `$0` cost. Acceptable fallback, lower classical Arabic accuracy than GPU tiers. |
| **Tier 2: Consumer GPU / Volunteer Community Worker (8–12 GB VRAM)** | RTX 3060 12 GB / RTX 4060 8 GB / Colab T4-class 15 GB | `CohereLabs/cohere-transcribe-2.0-nano` (`Apache 2.0`, 0.91 GB, ~1.5 GB VRAM) | CPU **`<1 ms`** | `Qwen/Qwen3-4B` INT4 NF4 (`Apache 2.0`, ~3.5 GB VRAM) | `hexgrad/Kokoro-82M` (`0.33 GB`, EN) + `EMTIAZZ/bangladeshi-bangla-tts-vits` / Piper `bn_BD` (`Apache 2.0 / MIT`, CPU/GPU ~0.5 GB) | **TRUE LIVE STREAMING (`~2.5–4.0 s` TTFA, total ~5.5–6.5 GB VRAM)**. 100% Apache 2.0/MIT. One consumer 8–12 GB GPU serves **1–3 concurrent live streams** cleanly. |
| **Tier 3: Dedicated Charitable / Sponsored GPU Server (24 GB VRAM)** | Single RTX 3090/4090 or NVIDIA L4 (24 GB VRAM, e.g. sponsored Islamic waqf / university / charitable compute) | `CohereLabs/cohere-transcribe-2.0` (2B, `Apache 2.0`, ~4.5 GB VRAM) or `Nano` batched | Cloudflare D1 / Edge Worker (`<1 ms`) | `Qwen/Qwen3-8B` INT4/FP8 via `vLLM` continuous batching (~7–10 GB VRAM + KV cache) | `Kokoro-82M` (EN) + `EMTIAZZ` Bangla VITS / Chatterbox (BN) | **SCALE-READY LIVE BROADCAST**: **Key architectural superpower for Haramain lectures** — 10,000 listeners watching the SAME Al-Masjid al-Haram live stream only need **ONE** inference pipeline! Translate once → fan out Opus audio via CDN/WebRTC/HLS to unlimited listeners at near-zero compute! |

---

## 3. The Haramain Broadcast Fan-Out Multiplier (How DarsVoice Stays Free Globally)

This is the single most important architectural insight for lifetime-free global sustainability:

- In a generic voice translator, 5,000 users = 5,000× GPU inference cost (financially impossible at `$0`).
- For **Al-Masjid al-Haram (`@twjehdm`)** and **Al-Masjid an-Nabawi (`@wmngovksa`)**, thousands of Muslims listen to the **exact same live lecture stream** (or the same popular recorded *Kitab al-Tawheed* playlist)!
- Therefore, DarsVoice's permanent public architecture separates **Two Planes**:
  1. **Shared Live & Cached Dars Plane (1-to-Many Broadcast):**
     - A single sponsored/charitable GPU worker (or federated volunteer GPU worker pool) translates each active Haramain live lecture **once into English** and **once into Bengali** (~2× streams total regardless of whether 50 or 50,000 people are listening!).
     - Translated audio chunks (`24 kHz Opus` @ 24 kbps = ~3 KB/sec) and verified segment metadata are fanned out via lightweight **Cloudflare Workers + Pages + D1** (Free Tier: unlimited static assets, `100k` worker req/day, `5M` D1 reads/day, `5 GB` D1 storage).
     - For recorded Haramain lectures, verified translations can be cached/indexed per official YouTube `videoId` + timestamp (without rehosting YouTube video!) so repeat listeners consume **0 GPU compute**.
  2. **On-Demand Personal Plane (Any Arbitrary Lecture):**
     - Users with a local GPU (Tier 2) or CPU (Tier 1) run DarsVoice locally at `$0` with zero cloud quota.
     - Users without local GPUs can connect via Tier 0 (their own optional Free Tier Gemini API key, or a community volunteer GPU worker queue with fair-share rate limits).

---

## 4. Long-Duration Stability Architecture (1–3+ Hour Lectures)

To sustain 1, 2, and 3+ hour lectures without memory leaks, audio drift, or mid-lesson crashes:

1. **VAD-Segmented Streaming Pipeline (3–6 s Utterance Windows):**
   - Client/worker runs lightweight `Silero VAD` (CPU, <1 ms) to split continuous Arabic speech at natural scholar pauses (`300–450 ms` silence) with a hard max window of `6–8 s` so latency never stalls during rapid continuous speech.
2. **Sliding Context Memory (Fixed O(1) Token Budget):**
   - Never grow the LLM conversation history unboundedly over 3 hours!
   - Keep a **rolling 3-sentence summary / last 250 tokens** of prior translated output + **top-6 Stage 2 Islamic KB hints (`~120 tokens`)** per utterance → constant `~500–700` input tokens per call from Minute 1 to Minute 180 (zero VRAM creep, zero KV-cache OOM!).
3. **ASR & Session Lifecycle Recovery:**
   - On `gemini-transcribe-live-1` (10-min hard WS cap), schedule proactive overlap reconnect at `8m 45s` with `500 ms` ring-buffer overlap so zero Arabic words are dropped across the boundary.
   - On `gemini-4-live-translate` (60-min cap), honor `GoAway` (`timeLeft`) with atomic single-socket swap (already implemented & unit-tested in Stage 1 `public/js/gemini-live-client.js`).
   - On open-weight GPU workers, pin fixed batch sizes, enforce `torch.inference_mode()`, clear transient tensors per chunk, and monitor GPU VRAM delta per 100 chunks.
4. **Audio Synchronization & Anti-Overlap Playback:**
   - Every translated TTS audio segment carries monotonic sequence IDs (`seq_id`) and enters the single-queue `PcmPlaybackEngine` scheduler (`public/js/pcm-playback-engine.js`).
   - If translation briefly lags behind fast speech (>4.5 s backlog), apply slight playback speed-up (`1.08×` time-stretch) or trim dead silence between sentences — **never** overlap two voices simultaneously.

---

## 5. Control Plane: Lightweight Free Cloudflare Stack

| Cloudflare Service | Free Tier Allowance | Exact DarsVoice Role |
| :--- | :--- | :--- |
| **Cloudflare Pages** | Unlimited static requests & bandwidth | Hosts DarsVoice minimal web app (`public/`), zero paid CDN fees. |
| **Cloudflare Workers** | `100,000 req/day`, 10 ms CPU/req | Ephemeral token gatekeeper, authenticated rate-limit checks, worker registry/routing, Stage 2 KB API. |
| **Cloudflare D1** | `5M row reads/day`, `100k writes/day`, `5 GB` | Stores Stage 2 verified Islamic Knowledge Base (`books`, `scholars`, `glossary`), user/fair-use quota ledgers, and lecture metadata. |
| **Cloudflare R2** | **Avoided by default** | Not used unless a verified zero-cost object caching need arises. |
