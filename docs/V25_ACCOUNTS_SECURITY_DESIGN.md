# DarsVoice v2.5 — Accounts, Security & Reliability Architecture Design

**Status:** Implemented locally (NOT deployed to production `v2.3.0`).
**Budget Constraint:** `\$0.00` — zero paid auth SaaS, zero external npm runtime dependencies.
**Shared Primitives:** Standard Web Crypto API (`crypto.subtle`) across Node.js 24 (`server/`) and Cloudflare Workers (`worker/`), plus SQLite schema parity between local `node:sqlite` (`DatabaseSync`) and Cloudflare D1.

## 1. Account Architecture

DarsVoice keeps its existing dual-backend parity without introducing a third-party auth vendor:

- **Shared pure crypto & validation module:** `worker/src/auth-crypto.mjs` (imported directly by both `server/index.mjs` and `worker/src/index.mjs`). Handles cryptographically random opaque session tokens, SHA-256 token hashing, PKCE `S256` challenge derivation, constant-time string comparisons, cookie serialization (`HttpOnly`, environment-appropriate `SameSite`/`Secure`), strict callback/`returnTo` allowlisting, Google JWKS `RS256` ID-token signature & claims verification, and strict saved-work-session schema validation.
- **Unified SQL schema:** `worker/migrations/0001_init.sql` (existing `daily_quota_ledger` + `ip_rate_limits`) extended cleanly by `worker/migrations/0002_v25_accounts_quotas.sql`.
  - **Local backend (`server/`):** `server/account-store.mjs` uses Node 24's built-in `node:sqlite` (`DatabaseSync`) running the exact `0001` + `0002` migration SQL files inside `data/darsvoice.sqlite` (or `:memory:` for tests).
  - **Edge backend (`worker/`):** `worker/src/index.mjs` runs identical parameterized D1 prepared statements against `env.DB`.
- **Identity model:**
  - **Guests** receive a server-generated anonymous user row (`role = 'guest'`, `google_sub = NULL`) and an opaque 256-bit session token (`dv_session` cookie). Only the **SHA-256 hex hash** of the token is stored in `auth_sessions`.
  - **Authenticated users** sign in with Google OpenID Connect (`role = 'google'`, keyed permanently by Google's immutable `sub`, never email alone).

## 2. Google OIDC Authorization Code + PKCE Flow

```mermaid
sequenceDiagram
  actor User as Browser / Studio
  participant App as DarsVoice API (Node / Worker)
  participant DB as SQLite / Cloudflare D1
  participant Google as Google OIDC & JWKS

  User->>App: GET /api/auth/google/start?returnTo=/dars-room
  App->>App: Rate limit IP, sanitize returnTo, check OAuth config & redirect URI allowlist
  App->>App: Generate random state, nonce, PKCE code_verifier & S256 code_challenge
  App->>DB: Store SHA-256(state), nonce, code_verifier, guest_user_id, expires_at (10m)
  App-->>User: 302 Redirect to accounts.google.com/o/oauth2/v2/auth
  User->>Google: Consent & Sign-In
  Google-->>User: 302 Redirect to /api/auth/google/callback?code=...&state=...
  User->>App: GET /api/auth/google/callback
  App->>DB: Atomically consume SHA-256(state) (single-use, unexpired)
  App->>Google: POST oauth2.googleapis.com/token (code + code_verifier + client_secret)
  Google-->>App: id_token (RS256 JWT)
  App->>Google: Fetch/cache JWKS oauth2/v3/certs
  App->>App: Verify RS256 sig, iss, aud, exp, iat, nonce, sub, email_verified=true
  App->>DB: BEGIN IMMEDIATE: upsert user by sub, revoke old token_hash, mint new hashed session, migrate guest work sessions & merge daily usage (no quota reset!)
  App-->>User: 302 Redirect to sanitized returnTo + Set-Cookie: dv_session=<opaque>; HttpOnly
```

### Cookie Strategy (Local Same-Origin vs Production Cross-Origin)

- **Local HTTP (`http://127.0.0.1:3000`):** `dv_session=<opaque>; Path=/; HttpOnly; SameSite=Lax; Max-Age=<ttl>` (same-origin HTTP cannot set `Secure`).
- **Production HTTPS cross-site (`darsvoice.pages.dev` -> `darsvoice-api.bayan-studio.workers.dev`):** `dv_session=<opaque>; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=<ttl>`.
- **Double CSRF Defense:** All state-changing API routes (`POST`, `PATCH`, `PUT`, `DELETE`) require **both** an allowlisted `Origin` check (credentialed CORS never uses `*`) **and** the valid `x-darsvoice-csrf` token (per-process random locally; HMAC-SHA256 signed at edge).

## 3. Database Migration Plan (`0002_v25_accounts_quotas.sql`)

| Table | Purpose | Sensitive Data? |
| --- | --- | --- |
| `users` | Guest and Google accounts keyed by `id` (`google_sub UNIQUE`) | Google `sub`, verified email, display name, HTTPS avatar URL only |
| `auth_sessions` | Opaque session lookup via `token_hash` (SHA-256), expiration, revocation | **No plaintext tokens**; salted `ip_hash` only |
| `oauth_states` | Single-use OIDC `state_hash`, `nonce`, `code_verifier`, `guest_user_id`, `return_to` | Short-lived (10 min), deleted/marked used on callback |
| `saved_work_sessions` | Saved studio metadata (YouTube URL/ID, title, languages, mode, voice, book, speed) | **No raw audio**, no transcripts/bookmarks (out of scope until v2.6) |
| `user_daily_usage` | Per-user UTC daily counters (`sessions_started`, `total_audio_seconds`, `modular_chunks`, `tts_previews`, `active_sessions`) | Numeric counters only |
| `ip_daily_usage` | Salted IP-hash daily guest usage floor (blocks cookie-clearing quota resets) | Salted SHA-256 hash + numeric counters |
| `quota_idempotency` | Prevents double-charging on network retries (`x-idempotency-key`) | Key string + timestamp |
| `account_links` | Prevents duplicate guest-to-Google migration & records link idempotency | Anonymous IDs + timestamp |

## 4. API Contract

| Endpoint | Method | Auth / CSRF | Behavior |
| --- | --- | --- | --- |
| `/api/auth/me` | `GET` | Optional cookie | Returns `{ authenticated, mode, googleAuthConfigured, user, quota }` |
| `/api/auth/guest` | `POST` | CSRF | Provisions or returns existing anonymous guest session cookie (`dv_session`) |
| `/api/auth/google/start` | `GET` | Rate-limited | Initiates PKCE OIDC redirect (or `503 GOOGLE_AUTH_NOT_CONFIGURED` if env vars missing) |
| `/api/auth/google/callback` | `GET` | Single-use `state` | Exchanges code, verifies RS256 ID token, rotates session, migrates guest, redirects safely |
| `/api/auth/logout` | `POST` | CSRF | Revokes session hash server-side and clears `dv_session` cookie |
| `/api/account` | `DELETE` | CSRF + Google auth | Deletes user, sessions, saved work sessions, and links; retains anonymized quota hash until UTC reset |
| `/api/work-sessions` | `GET` | Session cookie | Lists only the caller's saved work sessions (newest first, max 50) |
| `/api/work-sessions` | `POST` | CSRF + Session | Validates & creates a saved work session owned by caller (`userId` in body ignored) |
| `/api/work-sessions/:id` | `PATCH` | CSRF + Session | Updates caller-owned session (`404` if missing or owned by another user) |
| `/api/work-sessions/:id` | `DELETE` | CSRF + Session | Deletes caller-owned session (`404` if missing or owned by another user) |
| `/api/bootstrap` | `GET` | Optional cookie | Backward-compatible bootstrap plus `auth` and account-aware `quota` |
| `/api/session/token`, `/heartbeat`, `/end`, `/api/modular/translate-chunk`, `/api/tts/preview` | `POST` | CSRF + optional cookie | Enforces account-aware guest/Google quotas + global free-tier guard; cookie-less legacy clients operate in IP-bounded guest mode |

## 5. Guest-to-Google Upgrade & Anti-Quota-Reset Strategy

1. When a guest starts Google Sign-In, the server binds `guest_user_id` into `oauth_states` (never trusted from query params or body).
2. On successful callback, inside one atomic transaction:
   - Existing `account_links` entry for `guest_user_id` prevents duplicate migration.
   - Guest's `saved_work_sessions` move to `google_user_id`, skipping exact duplicates matching `(video_id, title, translation_mode)`.
   - Today's `user_daily_usage` counts (`sessions_started`, `total_audio_seconds`, `modular_chunks`, `tts_previews`) are **summed** into the Google account's daily row so upgrading never resets daily quota.
   - All prior guest `auth_sessions` and the pre-login `token_hash` are revoked; a fresh session token is issued (session fixation protection).
3. Clearing or swapping the guest cookie does **not** reset guest quota because `ip_daily_usage` enforces a salted-IP daily floor for all guest requests.

## 6. Threat Model Summary (STRIDE)

| Threat | Mitigation |
| --- | --- |
| **Spoofing** (forged ID tokens / `alg: none` / stolen profiles) | Strictly require `RS256` + matching Google JWKS `kid`, `iss`, `aud`, `exp`, `iat`, `nonce`, `sub`, `email_verified === true`; never trust client-supplied profile fields. |
| **Tampering** (OAuth CSRF, open redirect, mass assignment, SQLi) | Single-use hashed `state` + PKCE `S256`; strict `returnTo` allowlist; schema allowlist rejecting `userId`/`role`; parameterized SQL exclusively. |
| **Repudiation / Abuse** (quota reset via retry/cookie swap/concurrency) | `quota_idempotency` keys, `ip_daily_usage` guest floor, atomic SQL updates, UTC date boundaries, guest-to-Google usage merge, auth route IP rate limiting. |
| **Information Disclosure** (IDOR, leaked secrets/tokens, XSS) | Strict `WHERE id = ? AND user_id = ?` ownership; SHA-256 session hashes; `HttpOnly` cookies; `DiagnosticsBuffer` secret scrubbing; DOM `textContent` rendering + CSP. |
| **Elevation of Privilege** (guest deleting/accessing accounts or bypassing limits) | `role` checked strictly from server DB lookup; `DELETE /api/account` requires `role === 'google'`; separate configurable guest vs authenticated quotas. |

## 7. Legacy Client Compatibility Matrix

| Client | Cookie Support | `sourceLanguage` Omitted? | v2.5 Compatibility |
| --- | --- | --- | --- |
| Web Studio (`public/dars-room.html`) | Full (`credentials: 'include'`) | Sends explicit value | Full Guest + Google Sign-In + Saved Work Sessions |
| Android Companion (`com.darsvoice.companion`) | Not yet (CSRF only) | Defaults to `'ar'` | Seamless backward-compatible IP-bounded Guest Mode |
| Windows Tauri (`desktop/`) | WebView + Worker CORS | Sends explicit or default `'ar'` | Seamless Guest Mode (`tauri.localhost` allowlisted) |
| Chrome Extension (`extension/`) | CSRF only | Defaults to `'ar'` | Seamless Guest Mode (`chrome-extension://` allowlisted) |

Cross-platform Google account sync across Android/Extension/Desktop is deferred to a future release using the same `auth_sessions` bearer-token table design.
