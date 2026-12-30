# DarsVoice v2.5 — Practical Security Audit & Threat Report

**Date:** December 30, 2026  
**Scope:** Local Node.js backend (`server/`), Cloudflare Workers API (`worker/src/`), D1 migration (`worker/migrations/0002_v25_accounts_quotas.sql`), shared crypto/validation (`worker/src/auth-crypto.mjs`), and web studio (`public/`).  
**Production Status:** Live `v2.3.0` (`3361d1c0595a762a6a07c2b2a37d33c8b2e6d399`) was **NOT** modified, scanned destructively, or deployed to. All testing ran locally with ephemeral keys and in-memory SQLite/D1 adapters.

## 1. Threat Model & Assets Protected

| Asset | Primary Threats | Enforced Controls |
| --- | --- | --- |
| Google Account Identity (`users.google_sub`) | Forged JWTs, `alg: none`, HS256 key confusion, wrong `iss`/`aud`/`nonce`, expired tokens, unverified emails, email-only takeover | `RS256` signature check against Google JWKS (`crypto.subtle`), strict `kid`, `iss`, `aud`, `exp`, `iat`, `nonce`, `sub`, `email_verified === true`; immutable `sub` as external key |
| OAuth Flow (`oauth_states`) | Login CSRF, state replay, authorization-code interception, open redirects | 192-bit random `state` (stored only as SHA-256 hash), single-use atomic consumption (`used_at_ms IS NULL`), PKCE `S256`, exact `redirect_uri` allowlist, strict relative `returnTo` allowlist |
| Session Tokens (`auth_sessions`) | Token theft via XSS/storage, database leak, session fixation, replay after logout | 256-bit opaque tokens in `HttpOnly` cookies (zero `localStorage` tokens), **only SHA-256 hashes** stored in DB, pre-login token rotation/revocation, server-side revocation on logout |
| Saved Work Sessions (`saved_work_sessions`) | IDOR, cross-account leakage, mass assignment, stored XSS, SQL injection | Strict `WHERE id = ? AND user_id = ?` scoping on every read/update/delete, explicit field allowlist ignoring `userId`/`role`/`id`, `https://` YouTube URL check, DOM `textContent` rendering, parameterized SQL exclusively |
| Free-Tier Quotas (`user_daily_usage`, `ip_daily_usage`, `quota_idempotency`) | Guest cookie clearing, guest-to-Google upgrade reset, retry double-charging, concurrent bursts | Salted SHA-256 IP daily floor for guests, atomic usage sum on guest-to-Google upgrade, `x-idempotency-key` deduplication, UTC reset boundaries, separate guest vs Google limits, IP rate limiting on auth routes |
| API Keys & Secrets | Frontend exposure, diagnostics leakage, accidental commits | Permanent `GEMINI_API_KEY` and `GOOGLE_CLIENT_SECRET` strictly server-side; `DiagnosticsBuffer` strips 16 secret/token/cookie/code/audio field names; `.env` remains gitignored |

## 2. Audit Checklist Results

### Authentication
- **OAuth state & nonce attacks:** Mitigated. Single-use hashed `state` + constant-time `nonce` equality + PKCE `S256`. Verified in `scripts/test-v25-accounts-security.mjs`.
- **Invalid token acceptance:** Mitigated. Forged RSA signatures, `alg: none`, wrong issuer/audience/nonce, expired tokens, and `email_verified: false` are all rejected before session creation.
- **Session fixation & replay:** Mitigated. Pre-login session token hash is revoked on Google login and replaced with a fresh 256-bit opaque token; logout revokes the DB row immediately.
- **Account takeover / linking:** Mitigated. `account_links` prevents re-linking a guest row to multiple Google accounts; `guest_user_id` is bound server-side in `oauth_states` at `/start`, never accepted from query/body.

### Authorization
- **IDOR & cross-account leakage:** Mitigated. Tested cross-user `GET`, `PATCH`, and `DELETE` on both Node SQLite and Worker D1 shim; unauthorized access returns `404` with zero data mutation.
- **Privilege escalation:** Mitigated. `role` is derived strictly from server DB (`'guest'` vs `'google'`); `DELETE /api/account` rejects guests with `401`.
- **Untrusted user identifiers:** Mitigated. Client-supplied `userId`, `user_id`, `role`, and `id` fields are dropped by `validateWorkSessionInput`.

### API Security
- **CORS:** Allowlisted origins only (`PRODUCTION_ORIGIN`, `*.darsvoice.pages.dev`, `127.0.0.1:3000`, `localhost:3000`, `tauri.localhost`, `chrome-extension://`). Credentialed responses (`Access-Control-Allow-Credentials: true`) NEVER use wildcard `*`.
- **CSRF:** Double defense on every `POST`, `PATCH`, `PUT`, `DELETE` under `/api/`: strict `Origin` check plus valid `x-darsvoice-csrf` token (HMAC-SHA256 at edge, CSPRNG token locally).
- **Input validation & mass assignment:** Strict schema checks on titles, 11-char YouTube IDs, YouTube hosts (blocking `javascript:` URLs), allowed male voices only, speed range `0.75–1.35`.
- **Rate limiting & body caps:** `16 KB` JSON body cap (`2 MB` audio chunk cap); hourly IP rate limits on `/api/auth/google/start`, `/api/auth/google/callback`, `/api/auth/guest`, `/api/session/token`, `/api/modular/translate-chunk`.
- **SQL injection:** Zero string-interpolated SQL values across `server/account-store.mjs` and `worker/src/index.mjs`; verified with `"Kitab al-Tawheed'; DROP TABLE users;--"` payload.
- **Open redirects:** `sanitizeReturnTo()` permits only `['/', '/dars-room', '/dars-room.html']`; verified rejecting `https://evil.example/steal` and `//evil.com`.

### Application Security
- **XSS & CSP:** All user-controlled session titles, names, and emails render strictly via `textContent` / DOM properties (zero `innerHTML` on user input); avatar `src` sanitized to `https://` only. CSP updated to allow `https://*.googleusercontent.com` in `img-src` only.
- **Secure cookies:** `HttpOnly` always; `Secure; SameSite=None` on HTTPS cross-origin Cloudflare Workers; `SameSite=Lax` on local HTTP.
- **Dependencies:** **Zero** third-party npm runtime dependencies added (`package.json` uses Node 24 built-ins and standard Web Crypto).

## 3. Issues Found & Fixed During This Audit

1. **Medium — `alg: none` error ordering (`worker/src/auth-crypto.mjs`):** Decoding the empty signature segment threw `'Malformed JWT encoding'` before validating `header.alg === 'RS256'`. Moved `alg` + `kid` validation ahead of signature decoding so unsigned JWTs always fail explicitly at algorithm verification.
2. **Medium — Worker heartbeat/end/quota parity (`worker/src/index.mjs`):** Edge `/api/session/heartbeat`, `/api/session/end`, and `/api/quota` initially omitted updating/returning `user_daily_usage` / `ip_daily_usage` / `active_sessions`. Wired D1 parity updates so guest audio-minute floors and active-session releases stay consistent with local Node.
3. **Low — Diagnostics secret scrubbing (`server/index.mjs`):** Extended `DiagnosticsBuffer` redaction list from 5 keys to 16 keys (adding `cookie`, `authorization`, `id_token`, `access_token`, `refresh_token`, `code`, `code_verifier`, `state`, `nonce`, `client_secret`, and camelCase variants).

## 4. Remaining Risks & Pre-Deployment Prerequisites (Non-Critical for Local Code)

| Item | Severity | Status / Action Required Before Production Release |
| --- | --- | --- |
| Google OAuth Client Credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`) | Operational Blocker for Live Sign-In | **Not yet configured** in `.env` or Cloudflare Worker Secrets. Must be provisioned in Google Cloud Console before enabling live Google Sign-In. |
| Production D1 Migration (`0002_v25_accounts_quotas.sql`) | Deployment Prerequisite | **Not executed on remote D1** (guardrail). Apply with `wrangler d1 migrations apply darsvoice-db --remote` only when authorized to deploy v2.5. |
| Cross-site `SameSite=None` third-party cookie blocking | Medium UX Risk (Safari / strict privacy browsers) | If Safari ITP blocks cross-origin `darsvoice.pages.dev` -> `workers.dev` cookies, add a custom domain / Worker route under one registrable domain (e.g. `api.<domain>` + `<domain>`) so cookies become first-party `SameSite=Lax`. |
| Worker `CSRF_SIGNING_SECRET` / `IP_HASH_SALT` fallback literals | Low (when Secrets set) | Ensure real random secrets are configured in Cloudflare Worker Secrets before production deploy (do not rely on `'fallback-dev-only'`). |
| Native Android/Windows/Extension Google Sync | Out of Scope (v2.5) | Older native/extension clients intentionally remain in backward-compatible IP-bounded guest mode; bearer-token mobile auth is deferred. |
