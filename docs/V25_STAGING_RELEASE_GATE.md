# DarsVoice v2.5 — Production-Like Staging & Authentication Release Gate

**Base Commits:** v2.4 `c3c062c` · v2.5 `54e4edf` (both local-only)  
**Scope:** Same-origin cookie architecture, isolated Cloudflare staging infrastructure, real-browser E2E matrix, live staging D1 security/quota verification, and OAuth setup gate.  
**Production Status:** Live `v2.3.0-cloud` (`darsvoice.pages.dev`, `darsvoice-api`, `darsvoice-db`) was **NOT** altered, migrated, or deployed to. Zero `git push`, zero tags, zero paid services (`\$0.00`).

## A. Cookie Architecture Findings & Final Design

### Root Problem Identified
The v2.3/v2.4 topology served the frontend on `https://darsvoice.pages.dev` and the API on `https://darsvoice-api.bayan-studio.workers.dev` (two distinct registrable eTLD+1 sites: `pages.dev` vs `workers.dev`). `SameSite=Lax` cookies are **not** sent on cross-site `fetch()` requests even with `credentials: 'include'`, while `SameSite=None` cookies are blocked or partitioned by Safari ITP and privacy-hardened browsers.

### Final Architecture Implemented
Same-origin API proxy via **Cloudflare Pages Function + Worker Service Binding**:

```text
Browser (https://darsvoice-staging.pages.dev)
  └── fetch('/api/*', { credentials: 'include' })
        └── functions/api/[[path]].js (Pages Function)
              └── env.API_WORKER.fetch(upstreamReq) (internal Service Binding, redirect: 'manual')
                    └── darsvoice-api-staging Worker
                          └── darsvoice-staging-db (Cloudflare D1, APAC)
```

### Cookie Attributes (Verified Live on Staging)
- `dv_session=<opaque-256-bit>; Path=/; HttpOnly; Max-Age=<ttl>; SameSite=Lax; Secure`
- Host-only (**no `Domain=` attribute**), `SameSite=Lax` (no `SameSite=None` on same-origin traffic), `HttpOnly`, `Secure` on HTTPS, zero auth tokens in `localStorage`.
- `functions/api/[[path]].js` preserves HTTP methods, paths, query strings, bodies, `Cookie`, `Origin`, `x-darsvoice-csrf`, `x-user-gemini-key`, `x-idempotency-key`, `CF-Connecting-IP`, `302` OAuth redirects (`redirect: 'manual'`), and **multiple `Set-Cookie` headers** via `getSetCookie()`, while stripping any leaked `*.workers.dev` CORS headers.
- `public/js/runtime-config.js` routes `darsvoice.pages.dev`, `darsvoice-staging.pages.dev`, and their preview subdomains to `''` (same-origin `/api/*`), keeping `https://darsvoice-api.bayan-studio.workers.dev` exclusively for Windows Tauri (`tauri.localhost`).

### Trade-Offs vs Alternatives
- **vs `SameSite=None; Secure` cross-site:** Avoids Safari ITP and third-party-cookie blocking, reduces CSRF attack surface, and hides `*.workers.dev` from browser API calls.
- **vs Custom Domain (`api.<domain>` + `<domain>`):** No custom domain is owned or configured on this account; Pages Function + Service Binding achieves true same-origin security at `\$0.00` without purchasing a domain.

## B. Isolated Staging Infrastructure & D1 Migration

| Component | Staging Resource (Active) | Production Resource (Untouched) |
| --- | --- | --- |
| Pages Project | `darsvoice-staging` (`https://darsvoice-staging.pages.dev`) | `darsvoice` (`https://darsvoice.pages.dev`) |
| Pages Config | `staging-pages/wrangler.toml` + `staging-pages/functions/api/[[path]].js` | None yet (no production Pages deploy performed) |
| Worker | `darsvoice-api-staging` (`worker/wrangler.staging.toml`) | `darsvoice-api` (`worker/wrangler.toml`, `2.3.0-cloud`) |
| D1 Database | `darsvoice-staging-db` (`e7a47eb6-5c45-400f-b5dd-2c93e932c2e3`, APAC) | `darsvoice-db` (`33307b28-c293-41c6-9b8a-f9e9c40d1e88`) |
| Secrets Set | Separate random `CSRF_SIGNING_SECRET`, separate random `IP_HASH_SALT`, `GEMINI_API_KEY` | Untouched |
| OAuth Secrets | **Not configured** (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` absent) | Not configured |

Migrations `0001_init.sql` and `0002_v25_accounts_quotas.sql` were applied **only** to `darsvoice-staging-db`. Verified tables on remote APAC D1: `account_links`, `auth_sessions`, `daily_quota_ledger`, `ip_daily_usage`, `ip_rate_limits`, `oauth_states`, `quota_idempotency`, `saved_work_sessions`, `user_daily_usage`, `users` (plus D1 internals `d1_migrations`, `sqlite_sequence`, `_cf_KV`).

## C. Real-Browser Guest Persistence Matrix (`scripts/test-v25-browser-e2e.mjs`)

Fixed Windows temp-profile teardown (`EPERM`) cleanly using `Browser.close` -> wait/fallback `taskkill /PID <pid> /T /F` -> retry `rmSync`. All 4 runs exited with code **`0`**:

| Target | Browser | Same-Origin `/api/*` | Cookie Flags | Refresh Persist | Full Restart Persist | Parallel Guest Dedup | D1 Saved Session CRUD | Console/Page Errors |
| --- | --- | :-: | --- | :-: | :-: | :-: | :-: | :-: |
| Local (`127.0.0.1`) | Chrome desktop | `6/6` | `HttpOnly; Lax; host-only` | PASS | PASS | PASS | PASS | `0 / 0` |
| Staging (`darsvoice-staging.pages.dev`) | Chrome desktop | `6/6` | `HttpOnly; Secure; Lax; host-only` | PASS | PASS | PASS | PASS | `0 / 0` |
| Staging (`darsvoice-staging.pages.dev`) | Edge desktop | `6/6` | `HttpOnly; Secure; Lax; host-only` | PASS | PASS | PASS | PASS | `0 / 0` |
| Staging (`darsvoice-staging.pages.dev`) | Chrome mobile UA (`390×844`) | `6/6` | `HttpOnly; Secure; Lax; host-only` | PASS | PASS | PASS | PASS | `0 / 0` |

*Honest note:* Mobile UA verifies viewport/UA behavior inside desktop Chromium, not physical Android hardware. Physical Safari/iOS hardware was unavailable; protocol-level compatibility is ensured by first-party `SameSite=Lax; Secure; HttpOnly` cookies (no third-party cookie requirement).

## D. Google OAuth Setup Instructions & Exact Blocker

Real Google OAuth end-to-end callback verification is **blocked** because no Google Cloud OAuth 2.0 Web Client credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) exist in `.env` or Cloudflare staging secrets.

To unblock staging OAuth verification (never paste secrets in chat):
1. In Google Cloud Console -> **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID -> Web application**:
   - **Name:** `DarsVoice Staging`
   - **Authorized JavaScript origins:** `https://darsvoice-staging.pages.dev`
   - **Authorized redirect URIs:** `https://darsvoice-staging.pages.dev/api/auth/google/callback`
2. Configure OAuth consent screen (`openid`, `email`, `profile`; add test Google accounts while in Testing mode).
3. Upload secrets ONLY to staging Worker (PowerShell):
   ```powershell
   $W = "npx wrangler"
   wrangler secret put GOOGLE_CLIENT_ID --config worker/wrangler.staging.toml
   wrangler secret put GOOGLE_CLIENT_SECRET --config worker/wrangler.staging.toml
   ```
4. For future production (only after release approval), create a **separate** OAuth client with redirect URI `https://darsvoice.pages.dev/api/auth/google/callback`.

Verified on live staging today without credentials:
- `GET /api/auth/google/start` returns `503 GOOGLE_AUTH_NOT_CONFIGURED`.
- `GET /api/auth/google/callback?code=fake&state=fake` safely redirects `302` to `https://darsvoice-staging.pages.dev/dars-room?auth_error=oauth_denied` with no session cookie.
- Cryptographic RS256 JWKS, state/nonce/PKCE, guest linking, session rotation, wrong audience/issuer/signature, expired token, and duplicate account checks all passed locally via `scripts/test-v25-accounts-security.mjs` with runtime-generated RSA-2048 keys.

## E. Real Staging Security & D1 Quota Results (`scripts/verify-v25-staging.mjs`)

- **Real bug caught & fixed on staging D1:** Initial live concurrency burst (`78/80` seeded, 4 parallel requests) exposed a TOCTOU read-then-write race in `consumeQuotaEdge()`, admitting `[200,200,200,200]` (`ip_chunks = 82`). Replaced with a single-statement atomic conditional `INSERT ... SELECT ... WHERE ... ON CONFLICT ... DO UPDATE ... WHERE` gate checking `meta.changes === 1`, AND hardened the `catch` block to fail closed on unexpected DB errors (only allowing fallback on `no such table` for unmigrated environments). Re-verified on live staging D1: **`statuses=[429,429,200,200], ip_chunks=80`**!
- All 10 staging checks passed (`verify-v25-staging.mjs`), including IDOR (`404`), mass-assignment rejection, CSRF (`403`), CORS (`403`), tampered cookies, guest `DELETE /api/account` (`401`), logout revocation (`revoked_at_ms` confirmed in D1 + replay rejected), expired session rejection, UTC day reset, idempotency deduplication, IP floor anti-reset (`429` after clearing cookie), live `DELETE /api/account` PII purge + `deleted:<sha256-prefix>` quota preservation, and full synthetic row cleanup.

## F. Product-Policy Quota Limits (Flagged for Owner Approval)

| Tier | Sessions / Day | Minutes / Day | Chunks / Day | Concurrent | Reset Boundary |
| --- | ---: | ---: | ---: | ---: | --- |
| Guest | `8` | `30 min` | `80` | `1` | `00:00 UTC` |
| Authenticated (Google) | `25` | `120 min` | `240` | `2` | `00:00 UTC` |

All limits remain environment-configurable (`GUEST_DAILY_*`, `AUTH_DAILY_*` in `worker/wrangler.toml`, `worker/wrangler.staging.toml`, and `server/config.mjs`). On shared Gemini Free Tier quotas (`DAILY_SESSION_LIMIT = 40`, `DAILY_MINUTES_LIMIT = 180` global), a single authenticated user could consume up to `66%` of the shared daily minutes ceiling — **confirm these numbers before public release.**

## G. Local vs Staging vs Production Matrix

| Surface | Local | Staging | Production |
| --- | --- | --- | --- |
| v2.5 Backend & D1 Schema | PASS (`node:sqlite`, `29/29` unit/sec/proxy tests) | PASS (real APAC D1, `10/10` security/quota/deletion) | Untouched (`v2.3.0-cloud`) |
| Same-Origin Cookie Proxy | PASS (`pages-proxy` unit test) | PASS (`HttpOnly; Secure; SameSite=Lax`, host-only) | Not deployed |
| Browser Matrix | Chrome E2E PASS (`0` errors) | Chrome, Edge, mobile-UA PASS (`0` errors) | Untouched |
| Physical Android / Safari iOS | Not available | Not available (protocol-compatible) | Untouched |
| Legacy Clients (Android/Tauri/Ext) | PASS (unit tests) | PASS (`verify-v25-staging.mjs`) | Untouched |
| Real Google OAuth Callback | PASS (mocked RSA-2048 JWKS) | **BLOCKED** (missing staging OAuth creds) | Not configured |
