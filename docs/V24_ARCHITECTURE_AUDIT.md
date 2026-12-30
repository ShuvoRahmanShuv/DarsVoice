# DarsVoice v2.4 — Architecture Audit & Technical Debt Assessment

**Checkpoint verified:** `main` at `3361d1c0595a762a6a07c2b2a37d33c8b2e6d399` (GitHub Release `v2.3.0`, 13 assets, clean working tree).
**Live Worker health verified:** `https://darsvoice-api.bayan-studio.workers.dev/api/health` (`ok: true`, `tier: FREE_TIER_ONLY`, `maleOnly: true`, `apiKeyConfigured: true`, `modularReady: true`, `model: gemini-4-live-translate`, `ttsModel: gemini-3.8-flash-lite-tts`).

## 1. Existing Architecture & Client Consumption

| Client | Entry / Backend Contract | Consumed Endpoints |
| --- | --- | --- |
| Web Home & Dars Room (`public/`) | `dars-room.js`, `gemini-live-client.js`, `modular-live-client.js` | `GET /api/bootstrap`, `POST /api/session/token`, `POST /api/modular/translate-chunk`, `POST /api/kb/inspect`, `POST /api/tts/preview` |
| Chrome/Edge MV3 Extension (`extension/`) | Captures YouTube tab audio and relays via CORS loopback / Worker | `/api/bootstrap`, `/api/session/token` |
| Native Android (`com.darsvoice.companion`) | `DarsVoiceBackendClient.kt` + `GeminiLiveWebSocketClient.kt` | `GET /api/bootstrap`, `POST /api/kb/inspect`, `POST /api/session/token`, `/api/session/{heartbeat,end,rate-limit}` (omits `sourceLanguage` — defaults to `'ar'`) |
| Windows 11 Desktop (`desktop/src-tauri/`) | Tauri 2 shell loading `public/dars-room.html` with WASAPI loopback + host playback | Same web API contract |
| Edge API (`worker/src/index.mjs`) | Cloudflare Workers Free + D1 counters + bundled KB (`worker/src/kb-bundle.mjs`) | All routes mirrored with Web Crypto HMAC CSRF and strict allowlisted `/download/android` |
| Local Server (`server/index.mjs`) | Node.js ESM + local `.venv-tts` (`kokoro_onnx`, `piper`, `libra_tts`) | Same API contract + local CPU ONNX synthesis |

## 2. Current Translation Pipelines (v2.3.0)

- **Mode A (Direct Live):** `16 kHz Int16 LE mono PCM` → `BidiGenerateContentConstrained` WebSocket (`gemini-4-live-translate`) → `24 kHz PCM` → `PcmPlaybackEngine`. System instructions hardcode classical Arabic Islamic lectures (`ar -> en`, `ar -> bn`).
- **Mode B (Modular Studio):** `16 kHz Int16 LE mono PCM` → RMS silence gate (`0.004`) → Pass 1 `gemini-3.5-flash-lite` Arabic-only ASR → Stage 2 `IslamicKBRetriever` → Pass 2 `gemini-3.5-flash-lite` KB-grounded MT → `evaluateSegmentSafety` → Stage 4 TTS (`gemini-3.8-flash-lite-tts` male preset OR `LocalTtsService` spawning `.venv-tts/Scripts/python.exe server/tts-worker.py`).

## 3. Verified Defects & Bottlenecks Identified in v2.3.0

1. **Bengali Script Erased by KB Retriever (Critical for `bn -> en`):** `NON_WORD_RE = /[^\u0621-\u064A0-9A-Za-z\s]+/g` in both `server/kb-retriever.mjs` and `worker/src/index.mjs` deletes all Bengali Unicode codepoints (`\u0980-\u09FF`), producing zero KB terminology hits for Bangla utterances.
2. **Arabic-Only Hardcoding Across Mode B & Mode A:** Pass 1 ASR instructions, Pass 2 MT rules, KB indexing (`glossary.json` indexed only on `entry.arabic`), and Safety Gate guards assume classical Arabic source speech. There is no `sourceLanguage` selector (`ar` / `bn` / `en` / `auto`) or bidirectional `bn ↔ en` terminology store.
3. **Unprimed ASR & No Language Detection:** Pass 1 ASR receives zero rolling context, zero domain vocabulary/proper-noun hints, zero code-switching guidance, and returns no `detected_language`.
4. **Always-Two-Pass Sequential Latency & No Retry/Backoff in Node:** Mode B unconditionally makes two sequential `gemini-3.5-flash-lite` network requests per chunk even when Pass 1 already has complete context, driving P95 latency spikes above 10s (already observed in `research/benchmark_v22_results.json`: `seg_03` 17,550 ms, `seg_09` 13,143 ms). `server/modular-service.mjs` also lacks retry/backoff on transient `503`/`429` errors.
5. **Cold Python Subprocess Per Local TTS Chunk:** `server/local-tts-service.mjs` spawns a fresh Python process via `execFileAsync` on every uncached chunk, reloading ONNX models repeatedly even though `server/tts-worker.py` defines singleton globals (`_LIBRA_INSTANCE`, `_KOKORO_INSTANCE`, `_PIPER_CACHE`).
6. **Raw Unnormalized Cloud TTS Input & Mid-Word Truncation:** `synthesizeGeminiStudioMaleWav()` forwards raw translation text directly (no unit/percentage/acronym expansion, no Bangla phonetic pronunciation fixes, no prosody punctuation cleanup) and hard-cuts at `.slice(0, 900)` mid-word.
7. **Forced-Cut Audio Slicing & Silence Seams in Client Playback:** `public/js/modular-live-client.js` drops buffer continuity with zero overlap when hitting `MAX_SPEECH_BUFFER_SEC = 9.0` (risking mid-word truncation), buffers longer than needed (`MIN_SPEECH_BUFFER_SEC = 5.0`), and plays decoded WAV buffers without trimming dead leading/trailing silence or adding smooth edge fades.
8. **Safety Gate Blind Spots for `bn ↔ en`:** `server/safety-gate.mjs` checks Arabic-script leaks, spoken Arabic numerals, and Arabic term triggers only; it does not distinguish acceptable technical acronyms (`API`, `WebSocket`, `kHz`, `JSON`) from untranslated prose leaks in `en -> bn`.

## 4. Compatibility & Budget Constraints

- `$0.00` operating budget — strictly existing free-tier Gemini API + local open-weight ONNX engines (male voices only).
- Full backward compatibility for Android/Windows/Extension clients that omit `sourceLanguage` (default `'ar'`).
- No database migrations required (D1 schema tracks only numeric rate-limit counters and salted IP hashes).
