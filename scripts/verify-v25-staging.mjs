/**
 * DarsVoice v2.5 — Real Staging Infrastructure, Security, D1 Quota & Account Deletion Verifier.
 *
 * Targets ONLY isolated staging:
 *   - Pages + Service Binding: https://darsvoice-staging.pages.dev
 *   - D1 Database: darsvoice-staging-db (worker/wrangler.staging.toml)
 *
 * NEVER touches production darsvoice.pages.dev, darsvoice-api, or darsvoice-db!
 * NEVER prints raw session cookie values or secrets.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sha256Hex } from '../worker/src/auth-crypto.mjs';

const STAGING_ORIGIN = 'https://darsvoice-staging.pages.dev';
const WRANGLER_BIN = 'C:/Users/HP/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/bin/wrangler.js';
const STAGING_CONFIG = 'worker/wrangler.staging.toml';
const STAGING_DB = 'darsvoice-staging-db';

// Guardrail: refuse to ever point at production!
if (STAGING_ORIGIN.includes('//darsvoice.pages.dev') || STAGING_DB === 'darsvoice-db') {
  throw new Error('SAFETY ABORT: Staging script must never target production!');
}

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

function d1Exec(sql) {
  const r = spawnSync(
    'node',
    [WRANGLER_BIN, 'd1', 'execute', STAGING_DB, '--remote', '--config', STAGING_CONFIG, '--json', '--command', sql],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } }
  );
  if (r.status !== 0) {
    throw new Error(`D1 exec failed (${r.status}): ${r.stderr || r.stdout}`);
  }
  const parsed = JSON.parse(r.stdout);
  return parsed?.[0]?.results || [];
}

function extractCookie(res, name = 'dv_session') {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const raw = list.length ? list : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const h of raw) {
    const m = h.match(new RegExp(`(?:^|,)\\s*${name}=([^;]*)`));
    if (m) return { header: h, value: m[1] };
  }
  return { header: '', value: '' };
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

async function main() {
  const cleanupUserIds = new Set();
  const cleanupTokenHashes = new Set();
  const cleanupWorkIds = new Set();
  const cleanupIpHashes = new Set();
  const cleanupAnonKeys = new Set();

  const runTag = `stg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const zeroPcmB64 = Buffer.alloc(4000).toString('base64'); // 125ms silence -> $0, zero Gemini API calls!

  let csrf = '';
  let guestACookie = '';
  let guestAId = '';
  let guestBCookie = '';
  let guestBId = '';

  try {
    // 1. Health & Bootstrap via Pages Function -> Service Binding -> Staging Worker -> Staging D1
    await check('staging-proxy: /api/health & /api/bootstrap return v2.5.0-cloud via same-origin binding', async () => {
      const h = await fetch(`${STAGING_ORIGIN}/api/health`);
      assert.equal(h.status, 200);
      const bRes = await fetch(`${STAGING_ORIGIN}/api/bootstrap`, { headers: { Origin: STAGING_ORIGIN } });
      assert.equal(bRes.status, 200);
      assert.equal(bRes.headers.get('access-control-allow-origin'), STAGING_ORIGIN);
      assert.equal(bRes.headers.get('access-control-allow-credentials'), 'true');
      const b = await bRes.json();
      assert.match(b.version, /^2\.(5|6)\.0-cloud$/);
      assert.equal(b.maleOnly, true);
      assert.equal(b.auth.googleAuthConfigured, false);
      assert.ok(b.csrfToken && b.csrfToken.length >= 20);
      csrf = b.csrfToken;
    });

    // 2. First-party Cookie Flags (HttpOnly; Secure; SameSite=Lax; host-only, no Domain=)
    await check('staging-cookies: guest Set-Cookie is HttpOnly, Secure, SameSite=Lax, Path=/, host-only', async () => {
      const rA = await fetch(`${STAGING_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: '{}',
      });
      assert.equal(rA.status, 200);
      const cA = extractCookie(rA);
      assert.ok(cA.value.length >= 20, 'Expected opaque dv_session cookie');
      assert.ok(/HttpOnly/i.test(cA.header), 'Must be HttpOnly');
      assert.ok(/Secure/i.test(cA.header), 'Must be Secure');
      assert.ok(/SameSite=Lax/i.test(cA.header), 'Must be SameSite=Lax');
      assert.ok(/Path=\//i.test(cA.header), 'Must set Path=/');
      assert.equal(/SameSite=None/i.test(cA.header), false, 'Must NOT use SameSite=None');
      assert.equal(/Domain=/i.test(cA.header), false, 'Must be host-only (no Domain=)');
      guestACookie = `dv_session=${cA.value}`;
      const bodyA = await rA.json();
      guestAId = bodyA.auth.user.id;
      cleanupUserIds.add(guestAId);
      cleanupTokenHashes.add(await sha256Hex(cA.value));

      const rB = await fetch(`${STAGING_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: '{}',
      });
      assert.equal(rB.status, 200);
      const cB = extractCookie(rB);
      guestBCookie = `dv_session=${cB.value}`;
      guestBId = (await rB.json()).auth.user.id;
      cleanupUserIds.add(guestBId);
      cleanupTokenHashes.add(await sha256Hex(cB.value));
    });

    // 3. Cross-user IDOR, Mass Assignment, Validation & Saved Sessions on real staging D1
    let createdWorkId = '';
    await check('staging-d1-idor: CRUD, ownership isolation, validation & mass-assignment shield', async () => {
      const cr = await fetch(`${STAGING_ORIGIN}/api/work-sessions`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
        body: JSON.stringify({
          title: `Staging-IDOR-${runTag}`,
          videoId: 'AbCdEfGhIjK',
          sourceUrl: 'https://www.youtube.com/watch?v=AbCdEfGhIjK',
          targetLanguage: 'bn',
          voiceId: 'Charon',
          userId: 'attacker_spoof',
          role: 'google',
        }),
      });
      assert.equal(cr.status, 201);
      const ws = (await cr.json()).session;
      createdWorkId = ws.id;
      cleanupWorkIds.add(ws.id);

      // Verify ownership stored in real staging D1 is guestAId, never spoofed
      const rows = d1Exec(`SELECT user_id, title FROM saved_work_sessions WHERE id = '${ws.id}';`);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].user_id, guestAId);

      // Guest B cannot list, PATCH, or DELETE Guest A's session
      const bList = await (await fetch(`${STAGING_ORIGIN}/api/work-sessions`, { headers: { Origin: STAGING_ORIGIN, Cookie: guestBCookie } })).json();
      assert.equal(bList.sessions.some((x) => x.id === ws.id), false);
      const bPatch = await fetch(`${STAGING_ORIGIN}/api/work-sessions/${encodeURIComponent(ws.id)}`, {
        method: 'PATCH',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestBCookie },
        body: JSON.stringify({ title: 'Tampered' }),
      });
      assert.equal(bPatch.status, 404);
      const bDel = await fetch(`${STAGING_ORIGIN}/api/work-sessions/${encodeURIComponent(ws.id)}`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: guestBCookie },
      });
      assert.equal(bDel.status, 404);

      // Validation blocks javascript: URL and non-male voice
      const badUrl = await fetch(`${STAGING_ORIGIN}/api/work-sessions`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
        body: JSON.stringify({ title: 'Bad', sourceUrl: 'javascript:alert(1)' }),
      });
      assert.equal(badUrl.status, 400);
      const badVoice = await fetch(`${STAGING_ORIGIN}/api/work-sessions`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
        body: JSON.stringify({ title: 'Bad', voiceId: 'female_test' }),
      });
      assert.equal(badVoice.status, 400);

      // Guest A updates & deletes cleanly
      const aPatch = await fetch(`${STAGING_ORIGIN}/api/work-sessions/${encodeURIComponent(ws.id)}`, {
        method: 'PATCH',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
        body: JSON.stringify({ title: `Staging-Updated-${runTag}` }),
      });
      assert.equal(aPatch.status, 200);
      const aDel = await fetch(`${STAGING_ORIGIN}/api/work-sessions/${encodeURIComponent(ws.id)}`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
      });
      assert.equal(aDel.status, 200);
    });

    // 4. CSRF, CORS, Invalid Cookie & Privilege Escalation
    await check('staging-security: CSRF 403, CORS 403, invalid cookie rejected, guest DELETE /api/account 401', async () => {
      const noCsrf = await fetch(`${STAGING_ORIGIN}/api/work-sessions`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', Cookie: guestACookie },
        body: JSON.stringify({ title: 'No CSRF' }),
      });
      assert.equal(noCsrf.status, 403);

      const evilCors = await fetch(`${STAGING_ORIGIN}/api/auth/me`, {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(evilCors.status, 403);

      const badCookie = await (await fetch(`${STAGING_ORIGIN}/api/auth/me`, {
        headers: { Cookie: 'dv_session=totally_invalid_tampered_cookie_123456' },
      })).json();
      assert.equal(badCookie.user, null);

      const privEsc = await fetch(`${STAGING_ORIGIN}/api/account`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(privEsc.status, 401);
    });

    // 5. Logout Revocation & Session Replay Rejection on Real Staging D1
    await check('staging-d1-logout: logout revokes session hash in staging D1 and replay fails', async () => {
      const logoutRes = await fetch(`${STAGING_ORIGIN}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestBCookie },
        body: '{}',
      });
      assert.equal(logoutRes.status, 200);
      assert.ok(/Max-Age=0/i.test(extractCookie(logoutRes).header));

      const replay = await (await fetch(`${STAGING_ORIGIN}/api/auth/me`, {
        headers: { Cookie: guestBCookie },
      })).json();
      assert.equal(replay.user, null, 'Replayed logged-out cookie MUST be rejected');

      const hashB = [...cleanupTokenHashes][1];
      const dbRow = d1Exec(`SELECT revoked_at_ms FROM auth_sessions WHERE token_hash = '${hashB}';`);
      assert.ok(dbRow.length === 1 && dbRow[0].revoked_at_ms !== null, 'revoked_at_ms must be populated in D1');
    });

    // 6. Session Expiration & UTC Midnight Reset on Real Staging D1
    await check('staging-d1-expiry-utc: expired session rejected & yesterday UTC usage resets to 0 today', async () => {
      const expUserId = `gst_exp_${runTag}`;
      const expRawTok = crypto.randomBytes(32).toString('base64url');
      const expHash = await sha256Hex(expRawTok);
      const past = Date.now() - 120_000;
      cleanupUserIds.add(expUserId);
      cleanupTokenHashes.add(expHash);
      d1Exec(
        `INSERT INTO users (id, role, display_name, email_verified, created_at_ms, updated_at_ms) VALUES ('${expUserId}', 'guest', 'Expired Test', 0, ${past}, ${past});` +
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, created_at_ms, last_seen_at_ms) VALUES ('${expHash}', '${expUserId}', 'guest', ${past}, ${past}, ${past});` +
        `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms) VALUES ('${expUserId}', '2026-12-29', 8, 1800, 80, 0, 0, ${past});`
      );
      const expMe = await (await fetch(`${STAGING_ORIGIN}/api/auth/me`, {
        headers: { Cookie: `dv_session=${expRawTok}` },
      })).json();
      assert.equal(expMe.user, null, 'Expired session MUST return user: null');

      // Now extend expiry into future and verify yesterday UTC row resets to 0 today
      const future = Date.now() + 3600_000;
      d1Exec(`UPDATE auth_sessions SET expires_at_ms = ${future} WHERE token_hash = '${expHash}';`);
      const liveMe = await (await fetch(`${STAGING_ORIGIN}/api/auth/me`, {
        headers: { Cookie: `dv_session=${expRawTok}` },
      })).json();
      assert.equal(liveMe.user.id, expUserId);
      assert.equal(liveMe.quota.modularChunksToday, 0, 'Yesterday UTC usage must reset to 0 today');
    });

    // 7. Real Staging D1 Quotas, Idempotency, Concurrency Cap & Anti-Reset Floor (zero Gemini spend!)
    await check('staging-d1-quotas: idempotency dedups, 80-chunk cap enforced under concurrency & IP floor blocks reset', async () => {
      // Grab guestA's ip_hash from real staging D1 auth_sessions
      const sessRows = d1Exec(`SELECT ip_hash FROM auth_sessions WHERE user_id = '${guestAId}' LIMIT 1;`);
      assert.equal(sessRows.length, 1);
      const testIpHash = sessRows[0].ip_hash;
      cleanupIpHashes.add(testIpHash);

      const dateUtc = todayUtc();
      const now = Date.now();
      // Reset today's test row cleanly, then test 1 chunk + duplicate idempotency key
      d1Exec(
        `DELETE FROM user_daily_usage WHERE user_id = '${guestAId}' AND date_utc = '${dateUtc}';` +
        `DELETE FROM ip_daily_usage WHERE ip_hash = '${testIpHash}' AND date_utc = '${dateUtc}';`
      );
      const idemKey = `idem-${runTag}`;
      const c1 = await fetch(`${STAGING_ORIGIN}/api/modular/translate-chunk`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie, 'x-idempotency-key': idemKey },
        body: JSON.stringify({ pcm16kBase64: zeroPcmB64, targetLanguage: 'en' }),
      });
      assert.equal(c1.status, 200);
      const c1Retry = await fetch(`${STAGING_ORIGIN}/api/modular/translate-chunk`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie, 'x-idempotency-key': idemKey },
        body: JSON.stringify({ pcm16kBase64: zeroPcmB64, targetLanguage: 'en' }),
      });
      assert.equal(c1Retry.status, 200);
      const u1 = d1Exec(`SELECT modular_chunks FROM user_daily_usage WHERE user_id = '${guestAId}' AND date_utc = '${dateUtc}';`);
      assert.equal(Number(u1?.[0]?.modular_chunks || 0), 1, 'Idempotency key MUST prevent double-counting in real staging D1');

      // Seed guestA at 78/80 chunks, fire 4 concurrent silent chunks -> verify cap blocks excess!
      d1Exec(
        `UPDATE user_daily_usage SET modular_chunks = 78, updated_at_ms = ${now} WHERE user_id = '${guestAId}' AND date_utc = '${dateUtc}';` +
        `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms) VALUES ('${testIpHash}', '${dateUtc}', 0, 0, 78, ${now}) ON CONFLICT(ip_hash, date_utc) DO UPDATE SET guest_modular_chunks = 78;`
      );
      const statuses = await Promise.all(
        [1, 2, 3, 4].map(() =>
          fetch(`${STAGING_ORIGIN}/api/modular/translate-chunk`, {
            method: 'POST',
            headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestACookie },
            body: JSON.stringify({ pcm16kBase64: zeroPcmB64, targetLanguage: 'en' }),
          }).then((r) => r.status)
        )
      );
      const okCount = statuses.filter((s) => s === 200).length;
      const cappedCount = statuses.filter((s) => s === 429).length;
      const ipFinal = d1Exec(`SELECT guest_modular_chunks FROM ip_daily_usage WHERE ip_hash = '${testIpHash}' AND date_utc = '${dateUtc}';`);
      console.log(`  INFO  Real staging D1 concurrency burst statuses=${JSON.stringify(statuses)}, ip_chunks=${ipFinal?.[0]?.guest_modular_chunks}`);
      assert.equal(okCount, 2, `Expected strictly 2 admitted requests from 78/80, got ${JSON.stringify(statuses)}`);
      assert.equal(cappedCount, 2, `Expected strictly 2 capped (429) requests from 78/80, got ${JSON.stringify(statuses)}`);
      assert.equal(Number(ipFinal?.[0]?.guest_modular_chunks || 0), 80, 'Atomic D1 gate must NOT exceed 80');
      // After cap reached, clearing guest cookie must STILL be blocked by ip_daily_usage floor!
      const afterCap = await fetch(`${STAGING_ORIGIN}/api/modular/translate-chunk`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({ pcm16kBase64: zeroPcmB64, targetLanguage: 'en' }),
      });
      assert.equal(afterCap.status, 429, 'Clearing cookie MUST NOT reset guest quota on real staging D1');
    });

    // 8. Real Staging D1 Account Deletion (DELETE /api/account)
    await check('staging-d1-delete: DELETE /api/account purges PII/sessions & anonymizes quota counter', async () => {
      const gUid = `usr_del_${runTag}`;
      const gSub = `sub_del_${runTag}`;
      const gTok = crypto.randomBytes(32).toString('base64url');
      const gHash = await sha256Hex(gTok);
      const gWsId = `ws_del_${runTag}`;
      const dateUtc = todayUtc();
      const now = Date.now();
      const anonKey = `deleted:${(await sha256Hex(gUid)).slice(0, 24)}`;
      cleanupUserIds.add(gUid);
      cleanupTokenHashes.add(gHash);
      cleanupWorkIds.add(gWsId);
      cleanupAnonKeys.add(anonKey);

      d1Exec(
        `INSERT INTO users (id, google_sub, email, email_verified, display_name, role, created_at_ms, updated_at_ms) VALUES ('${gUid}', '${gSub}', 'delete-test@example.com', 1, 'Delete Test', 'google', ${now}, ${now});` +
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, created_at_ms, last_seen_at_ms) VALUES ('${gHash}', '${gUid}', 'google', ${now + 3600_000}, ${now}, ${now});` +
        `INSERT INTO saved_work_sessions (id, user_id, title, target_language, translation_mode, voice_id, speed, created_at_ms, updated_at_ms) VALUES ('${gWsId}', '${gUid}', 'To Delete', 'en', 'direct-live', 'auto', 1.0, ${now}, ${now});` +
        `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms) VALUES ('${gUid}', '${dateUtc}', 3, 120, 7, 1, 0, ${now});`
      );

      const meBefore = await (await fetch(`${STAGING_ORIGIN}/api/auth/me`, { headers: { Cookie: `dv_session=${gTok}` } })).json();
      assert.equal(meBefore.authenticated, true);
      assert.equal(meBefore.user.role, 'google');

      const delRes = await fetch(`${STAGING_ORIGIN}/api/account`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: `dv_session=${gTok}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(delRes.status, 200);
      assert.ok(/Max-Age=0/i.test(extractCookie(delRes).header));

      const leftUsers = d1Exec(`SELECT COUNT(*) AS c FROM users WHERE id = '${gUid}';`);
      const leftSess = d1Exec(`SELECT COUNT(*) AS c FROM auth_sessions WHERE user_id = '${gUid}';`);
      const leftWork = d1Exec(`SELECT COUNT(*) AS c FROM saved_work_sessions WHERE id = '${gWsId}';`);
      const anonRow = d1Exec(`SELECT sessions_started, modular_chunks FROM user_daily_usage WHERE user_id = '${anonKey}' AND date_utc = '${dateUtc}';`);
      assert.equal(Number(leftUsers?.[0]?.c || 0), 0);
      assert.equal(Number(leftSess?.[0]?.c || 0), 0);
      assert.equal(Number(leftWork?.[0]?.c || 0), 0);
      assert.equal(Number(anonRow?.[0]?.sessions_started || 0), 3, 'Anonymized quota counter must persist until UTC reset');
      assert.equal(Number(anonRow?.[0]?.modular_chunks || 0), 7);
    });

    // 9. Google OAuth Unconfigured Safety on Live Staging
    await check('staging-oauth-blocker: /start returns honest 503 & /callback redirects safely without cookie', async () => {
      const startRes = await fetch(`${STAGING_ORIGIN}/api/auth/google/start`, { redirect: 'manual' });
      assert.equal(startRes.status, 503);
      const startBody = await startRes.json();
      assert.equal(startBody.code, 'GOOGLE_AUTH_NOT_CONFIGURED');

      const cbRes = await fetch(`${STAGING_ORIGIN}/api/auth/google/callback?code=fake&state=fake`, { redirect: 'manual' });
      assert.equal(cbRes.status, 302);
      const loc = cbRes.headers.get('location') || '';
      assert.ok(loc.startsWith(`${STAGING_ORIGIN}/dars-room?auth_error=`), `Unexpected callback redirect: ${loc}`);
      assert.equal(extractCookie(cbRes).value, '', 'Failed callback must NOT set session cookie');
    });

    // 10. Legacy Client Compatibility (Android, Windows Tauri, Chrome Extension)
    await check('staging-legacy-clients: Android (no cookie/Origin), Tauri & Chrome Extension remain compatible', async () => {
      // Android DarsVoiceBackendClient.kt pattern (no Origin, no Cookie, no sourceLanguage)
      const andBoot = await (await fetch(`${STAGING_ORIGIN}/api/bootstrap`)).json();
      const andKb = await fetch(`${STAGING_ORIGIN}/api/kb/inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': andBoot.csrfToken },
        body: JSON.stringify({ lectureTitle: 'Kitab al-Tawheed', arabic: 'التوحيد', translation: 'Tawheed', targetLanguage: 'en' }),
      });
      assert.equal(andKb.status, 200);

      // Windows Tauri
      const tauriBoot = await fetch(`${STAGING_ORIGIN}/api/bootstrap`, { headers: { Origin: 'http://tauri.localhost' } });
      assert.equal(tauriBoot.status, 200);
      assert.equal(tauriBoot.headers.get('access-control-allow-origin'), 'http://tauri.localhost');

      // Chrome Extension
      const extBoot = await fetch(`${STAGING_ORIGIN}/api/bootstrap`, { headers: { Origin: 'chrome-extension://abcdefghijklmnop' } });
      assert.equal(extBoot.status, 200);
      assert.equal(extBoot.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop');
    });
  } finally {
    // Clean up all synthetic test rows from staging D1
    const stmts = [];
    for (const id of cleanupWorkIds) stmts.push(`DELETE FROM saved_work_sessions WHERE id = '${id}';`);
    for (const h of cleanupTokenHashes) stmts.push(`DELETE FROM auth_sessions WHERE token_hash = '${h}';`);
    for (const uid of cleanupUserIds) {
      stmts.push(`DELETE FROM user_daily_usage WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM quota_idempotency WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM users WHERE id = '${uid}';`);
    }
    for (const k of cleanupAnonKeys) stmts.push(`DELETE FROM user_daily_usage WHERE user_id = '${k}';`);
    for (const iph of cleanupIpHashes) stmts.push(`DELETE FROM ip_daily_usage WHERE ip_hash = '${iph}';`);
    stmts.push(`DELETE FROM quota_idempotency WHERE idempotency_key LIKE '%idem-${runTag}%';`);
    try {
      d1Exec(stmts.join(' '));
      console.log('CLEANUP  Removed synthetic test rows from darsvoice-staging-db.');
    } catch (err) {
      console.error('CLEANUP WARNING:', err.message);
    }
  }

  console.log(`\nAll ${passed} real staging security, D1 quota & compatibility checks passed.`);
}

main().catch((err) => {
  console.error('STAGING VERIFICATION FAILED:', err);
  process.exit(1);
});
