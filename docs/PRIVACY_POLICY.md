# DarsVoice Privacy Policy

**Last Updated:** December 31, 2026  
**Scope:** Local Node.js server (`server/`), Cloudflare Pages website (`https://darsvoice.pages.dev` and staging `https://darsvoice-staging.pages.dev`), and Cloudflare Workers API (`darsvoice-api` / `darsvoice-api-staging`).

This Privacy Policy reflects DarsVoice's actual code-level data flows in v2.6. We do not sell personal data, show ads, or charge subscription fees.

## 1. Data We Collect & Store

### A. Guest Mode (Default — No Sign-In Required)
- A random anonymous user identifier (e.g., `gst_...`) and an opaque session cookie (`dv_session`).
- Only the **SHA-256 hash** of the session token is stored in the database (`auth_sessions`).
- Salted SHA-256 hashes of client IP addresses (`ip_hash`) and numeric daily/hourly usage counters (`ip_rate_limits`, `ip_daily_usage`, `user_daily_usage`) enforce free-tier limits and prevent abuse. Raw IP addresses are **not** stored in D1/SQLite.

### B. Optional Google Sign-In (OpenID Connect)
If you choose to sign in with Google (where configured), we request only `openid email profile` and store:
- Google's immutable account subject identifier (`sub`), used as the permanent account key.
- Verified email address (`email_verified = true`).
- Display name and HTTPS profile photo URL (`avatar_url`).
- We do **not** store Google passwords, OAuth access tokens, or refresh tokens in the database or in browser `localStorage`.

### C. Saved Work Sessions
When you save a Dars Room session, we store metadata: title, YouTube URL / 11-character video ID, source language, target language, translation mode, selected male voice ID, optional source book ID, playback speed, and timestamps.

### D. Transcript History & Bookmarks (Added in v2.6 — Text & Timings Only)
When you explicitly click **Save to History** or create a bookmark inside Dars Room, DarsVoice stores:
- **Transcript History (`transcript_records`, `transcript_segments`):** Lecture title, optional YouTube video ID/URL, source/target languages, translation mode, separated original source transcript, translated transcript, optional segment rows, and verified audio chunk timing bounds (`start_ms`, `end_ms`, `timing_verified`) when captured via Studio Male TTS (Mode B).
- **Bookmarks (`bookmarks`):** Bookmark kind (`transcript`, `segment`, `timestamp`, or `passage`), title, optional excerpt text (max 800 chars), optional timestamp, and linked transcript/segment IDs.
- **No Raw Audio Stored:** DarsVoice does **not** permanently store raw audio recordings or microphone streams in transcript history or bookmarks.

## 2. Stored User History vs Third-Party Processing

- **DarsVoice Storage (D1 / Local SQLite):** Saved work sessions, transcript history, and bookmarks are stored inside Cloudflare D1 on cloud deployments (or local SQLite on self-hosted Node instances) strictly scoped to your `user_id`.
- **Transient External AI Processing (Google Gemini API):** Live audio chunks captured from your active playback (16 kHz Int16 PCM) are transmitted **transiently** over HTTPS/WSS to Google's Gemini API (`gemini-4-live-translate`, `gemini-3.5-flash-lite`, `gemini-3.8-flash-lite-tts`) for recognition, translation, and speech synthesis.
  - **Honest Retention Notice:** DarsVoice operates on Google's Gemini API Free Tier. We do **not** claim "zero data retention" for third-party API calls; processing by Google is governed by Google's Gemini API Terms of Service and Privacy Policy.
- **Local TTS (Optional on Self-Hosted / Desktop):** On the local Node.js server with `.venv-tts` installed, Kokoro-82M, Piper, and Libra-TTS synthesize audio locally on your machine without sending translated text to an external TTS service.
- **Cloudflare Infrastructure & YouTube:** Hosting runs on Cloudflare Pages, Workers, and D1. Lecture video playback and future approved tutorial embeds use YouTube's official IFrame Player API, subject to YouTube's Terms and Privacy Policy.

## 3. Cookies & Local Storage

- `dv_session`: Strictly necessary `HttpOnly` session cookie containing an opaque random token (30-day TTL for guests, 14-day TTL for Google users). On Cloudflare Pages (`darsvoice.pages.dev` and `darsvoice-staging.pages.dev`), `/api/*` requests flow through a same-origin Pages Function Service Binding, keeping `dv_session` host-only, `HttpOnly; Secure; SameSite=Lax` (no third-party `SameSite=None` cookie required on browser traffic). On local HTTP it uses `HttpOnly; SameSite=Lax`.
- Theme preference (`darsvoice-theme-v11`) may be stored in `localStorage`. No authentication tokens are placed in `localStorage`.

## 4. Optional Personal Gemini API Key (BYOK)

If you enter a personal Gemini API key in Studio Settings (`x-user-gemini-key`), it is kept strictly in memory for that tab/request, forwarded only to Google's API to fulfill your request, and **never** stored, cached, or logged by DarsVoice.

## 5. Logging & Diagnostics

Server diagnostics and ring-buffer events intentionally strip `apiKey`, `token`, `wsUrl`, `cookie`, `authorization`, `id_token`, `idToken`, `access_token`, `accessToken`, `refresh_token`, `refreshToken`, `code`, `code_verifier`, `codeVerifier`, `state`, `nonce`, `client_secret`, `clientSecret`, `audioBase64`, and `pcm16kBase64`.

## 6. Storage Limits, Retention & Real Deletion

| Tier | Transcript Cap | Bookmark Cap | Transcript Retention |
| --- | ---: | ---: | --- |
| Guest (`role = 'guest'`) | `25` | `100` | Automatic **30-day** expiry (expired rows excluded & purged) |
| Google (`role = 'google'`) | `200` | `500` | Retained until deleted by the user |

- **OAuth states:** Single-use and expire automatically after 10 minutes.
- **Sessions:** Guest sessions expire after 30 days; Google sessions expire after 14 days (or immediately on logout/deletion).
- **Guest upgrade:** When a guest upgrades to Google Sign-In, active non-expired guest transcripts, segments, and bookmarks migrate to the Google account (clearing the 30-day guest expiry), while expired guest transcripts are purged.
- **Single transcript deletion (`DELETE /api/transcripts/:id`):** Immediately deletes the transcript plus all attached segments and bookmarks (zero orphaned records).
- **Bulk history deletion (`DELETE /api/transcripts`):** Requires `{ "confirm": "DELETE_ALL_HISTORY" }` and deletes all transcript history, segments, and bookmarks owned by the caller.
- **Full account deletion (`DELETE /api/account`):** Authenticated Google users can delete their account directly from the Dars Room Account dialog. Deletion immediately removes your `users` profile, all `auth_sessions`, `saved_work_sessions`, `transcript_records`, `transcript_segments`, `bookmarks`, and `account_links`. To prevent free-tier quota-reset abuse, today's numeric daily usage count moves to a one-way hashed anonymous key (`deleted:<sha256-prefix>`) and resets at 00:00 UTC.

## 7. Contact & Open Source

DarsVoice is an open-source educational project: [https://github.com/ShuvoRahmanShuv/DarsVoice](https://github.com/ShuvoRahmanShuv/DarsVoice).  
Voluntary bKash Send Money support (`01643844182`) happens exclusively inside the official bKash app — DarsVoice never collects financial credentials, PINs, or OTPs.
