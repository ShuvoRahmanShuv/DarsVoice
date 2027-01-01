/**
 * DarsVoice v2.5 — Comprehensive Accounts, Auth, Guest Mode, Saved Sessions,
 * Per-User Quotas, Security & Backward-Compatibility Verification Suite.
 *
 * Tests BOTH:
 *   1. Local Node.js server (`server/index.mjs` + `server/account-store.mjs` via `node:sqlite`)
 *   2. Cloudflare Workers edge handler (`worker/src/index.mjs` via an in-memory D1 SQLite adapter)
 *
 * Generates real ephemeral RSA-2048 JWKS signing keys via Web Crypto API (`crypto.subtle`)
 * — zero fake signature bypasses, zero external secrets, zero network calls!
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDarsVoiceServer } from '../server/index.mjs';
import { LocalAccountStore } from '../server/account-store.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';
import worker from '../worker/src/index.mjs';
import { clearJwksCacheForTests, verifyGoogleIdToken } from '../worker/src/auth-crypto.mjs';
import { onRequest as pagesApiProxy } from '../functions/api/[[path]].js';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'worker', 'migrations');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

function b64uEncode(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function generateRsaFixture(kid = 'test-key-1') {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  pubJwk.kid = kid;
  pubJwk.use = 'sig';
  pubJwk.alg = 'RS256';
  const signJwt = async (claims, headerOverride = {}) => {
    const header = { alg: 'RS256', typ: 'JWT', kid, ...headerOverride };
    const h = b64uEncode(JSON.stringify(header));
    const p = b64uEncode(JSON.stringify(claims));
    const data = new TextEncoder().encode(`${h}.${p}`);
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, data));
    return `${h}.${p}.${b64uEncode(sig)}`;
  };
  return { kid, jwks: { keys: [pubJwk] }, signJwt, pair };
}

function extractCookieValue(setCookieHeader, name = 'dv_session') {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : (setCookieHeader ? [setCookieHeader] : []);
  for (const c of list) {
    const m = c.match(new RegExp(`(?:^|,)\\s*${name}=([^;]*)`));
    if (m) return m[1];
  }
  return '';
}

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const v = res.headers.get('set-cookie');
  return v ? [v] : [];
}

/**
 * In-memory Cloudflare D1 shim backed by real SQLite (`node:sqlite` DatabaseSync)
 * executing the exact `0001_init.sql` + `0002_v25_accounts_quotas.sql` migrations!
 */
function createD1SqliteShim() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0001_init.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0002_v25_accounts_quotas.sql'), 'utf8'));
  const makeStmt = (sql) => {
    let args = [];
    return {
      bind(...params) {
        args = params.map((p) => (p === undefined ? null : p));
        return this;
      },
      async first() {
        return db.prepare(sql).get(...args) ?? null;
      },
      async all() {
        return { results: db.prepare(sql).all(...args) };
      },
      async run() {
        const info = db.prepare(sql).run(...args);
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      },
    };
  };
  return {
    _db: db,
    prepare(sql) { return makeStmt(sql); },
    async batch(stmts) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT;');
        return out;
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch {}
        throw err;
      }
    },
  };
}

// =========================================================================
// 1. Cryptographic Google OIDC ID Token Verification (RS256 JWKS)
// =========================================================================
await test('auth-crypto: accepts valid RS256 Google ID token & rejects forged/alg:none/bad claims', async () => {
  clearJwksCacheForTests();
  const rsa = await generateRsaFixture('k1');
  const other = await generateRsaFixture('k1');
  const nowSec = Math.floor(Date.now() / 1000);
  const validClaims = {
    iss: 'https://accounts.google.com',
    aud: 'test-client.apps.googleusercontent.com',
    sub: '112233445566778899',
    email: 'shuv@example.com',
    email_verified: true,
    name: 'Shuv Test',
    picture: 'https://lh3.googleusercontent.com/a/avatar',
    nonce: 'expected-nonce-123',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  };
  const jwksFetcher = async () => rsa.jwks;
  const goodJwt = await rsa.signJwt(validClaims);
  const verified = await verifyGoogleIdToken({
    idToken: goodJwt,
    expectedClientId: validClaims.aud,
    expectedNonce: validClaims.nonce,
    jwksFetcher,
    nowSec,
  });
  assert.equal(verified.sub, '112233445566778899');
  assert.equal(verified.email, 'shuv@example.com');
  assert.equal(verified.avatarUrl, 'https://lh3.googleusercontent.com/a/avatar');

  // Forged signature (signed with different key carrying same kid)
  const forgedJwt = await other.signJwt(validClaims);
  await assert.rejects(() => verifyGoogleIdToken({ idToken: forgedJwt, expectedClientId: validClaims.aud, expectedNonce: validClaims.nonce, jwksFetcher, nowSec }), /signature/i);

  // alg: none attack
  const noneJwt = `${b64uEncode(JSON.stringify({ alg: 'none', kid: 'k1' }))}.${b64uEncode(JSON.stringify(validClaims))}.`;
  await assert.rejects(() => verifyGoogleIdToken({ idToken: noneJwt, expectedClientId: validClaims.aud, expectedNonce: validClaims.nonce, jwksFetcher, nowSec }), /algorithm/i);

  // Bad issuer, audience, nonce, expired, unverified email
  for (const [label, patch, re] of [
    ['wrong iss', { iss: 'https://evil.example' }, /issuer/i],
    ['wrong aud', { aud: 'wrong-client' }, /audience/i],
    ['wrong nonce', { nonce: 'other-nonce' }, /nonce/i],
    ['expired', { exp: nowSec - 120 }, /expired/i],
    ['unverified email', { email_verified: false }, /verified/i],
  ]) {
    const bad = await rsa.signJwt({ ...validClaims, ...patch });
    await assert.rejects(
      () => verifyGoogleIdToken({ idToken: bad, expectedClientId: validClaims.aud, expectedNonce: validClaims.nonce, jwksFetcher, nowSec }),
      re,
      `Expected rejection for ${label}`
    );
  }
});

// =========================================================================
// 2. Local Node Server Full E2E: Guest, Google OIDC, Upgrade, IDOR, Quotas, Security, Legacy Clients
// =========================================================================
await test('local-server-v25: Google OIDC, guest upgrade, anti-quota-reset, IDOR, CSRF, delete account & legacy compat', async () => {
  const rsa = await generateRsaFixture('local-k1');
  const tmpLedger = path.join(os.tmpdir(), `dv-v25-quota-${Date.now()}.json`);
  const accountStore = new LocalAccountStore({ dbPath: ':memory:', migrationsDir: MIGRATIONS_DIR });
  const clientId = 'dv-test-client.apps.googleusercontent.com';
  const clientSecret = 'dv-super-secret-oauth-value';
  const testConfig = {
    rootDir: ROOT,
    publicDir: path.join(ROOT, 'public'),
    dataDir: os.tmpdir(),
    host: '127.0.0.1',
    port: 0,
    geminiApiKey: 'FAKE_LOCAL_SERVER_GEMINI_KEY',
    translateModel: 'gemini-4-live-translate',
    apiVersion: 'v1beta',
    maxConcurrentSessions: 3,
    freeTierTpmLimit: 20000,
    tpmSafetyRatio: 0.85,
    dailySessionLimit: 40,
    dailyMinutesLimit: 180,
    ephemeralTokenTtlMinutes: 30,
    googleClientId: clientId,
    googleClientSecret: clientSecret,
    googleRedirectUri: 'http://127.0.0.1:0/api/auth/google/callback',
    allowedRedirectUris: [],
    sessionSecret: 'test-session-secret',
    ipHashSalt: 'test-salt',
    accountQuotaLimits: {
      guestDailySessionLimit: 2,
      guestDailyMinutesLimit: 10,
      guestDailyChunksLimit: 3,
      guestMaxConcurrentSessions: 1,
      authDailySessionLimit: 5,
      authDailyMinutesLimit: 60,
      authDailyChunksLimit: 10,
      authMaxConcurrentSessions: 2,
    },
  };

  let pendingNonce = '';
  let nextClaimsSub = 'google-sub-alpha';
  let nextClaimsEmail = 'alpha@example.com';
  let nextClaimsName = 'Alpha Listener';

  const quotaGuard = new FreeTierQuotaGuard(testConfig, tmpLedger);
  const { server } = createDarsVoiceServer({
    config: testConfig,
    quotaGuard,
    accountStore,
    jwksFetcher: async () => rsa.jwks,
    oauthTokenFetcher: async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const idToken = await rsa.signJwt({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: nextClaimsSub,
        email: nextClaimsEmail,
        email_verified: true,
        name: nextClaimsName,
        picture: 'https://lh3.googleusercontent.com/a/alpha',
        nonce: pendingNonce,
        iat: nowSec - 5,
        exp: nowSec + 3600,
      });
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'DO_NOT_STORE_ACCESS_TOKEN' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    mintTokenImpl: async ({ targetLanguage, voiceId }) => ({
      token: 'ephem',
      wsUrl: 'wss://generativelanguage.googleapis.com/mock?access_token=ephem',
      model: 'models/gemini-4-live-translate',
      targetLanguage,
      voiceId,
      expireTime: new Date(Date.now() + 1800_000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
    }),
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  testConfig.googleRedirectUri = `${baseUrl}/api/auth/google/callback`;
  testConfig.allowedRedirectUris = [testConfig.googleRedirectUri];

  try {
    // Privacy page served with CSP
    const privRes = await fetch(`${baseUrl}/privacy`);
    assert.equal(privRes.status, 200);
    assert.ok((await privRes.text()).includes('Privacy'));

    const boot = await (await fetch(`${baseUrl}/api/bootstrap`)).json();
    const csrf = boot.csrfToken;
    assert.equal(boot.auth.googleAuthConfigured, true);

    // Disallowed origin rejected (CORS)
    const badOrigin = await fetch(`${baseUrl}/api/auth/me`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(badOrigin.status, 403);

    // Tampered/invalid cookie treated as unauthenticated
    const badCookieMe = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: 'dv_session=tampered_invalid_token_value' } })).json();
    assert.equal(badCookieMe.authenticated, false);
    assert.equal(badCookieMe.user, null);

    // Guest provisioning (first-time guest)
    const guestRes = await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
      body: '{}',
    });
    assert.equal(guestRes.status, 200);
    const guestSetCookies = getSetCookies(guestRes).join('; ');
    assert.ok(/HttpOnly/i.test(guestSetCookies), 'Session cookie MUST be HttpOnly');
    const guestCookie = `dv_session=${extractCookieValue(guestSetCookies)}`;
    const guestBody = await guestRes.json();
    assert.equal(guestBody.auth.user.role, 'guest');

    // Returning guest retains exact same anonymous ID
    const guestMe = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: guestCookie } })).json();
    assert.equal(guestMe.user.id, guestBody.auth.user.id);

    // Guest saves a work session (and mass-assignment fields like userId/role are ignored!)
    const wsCreate = await fetch(`${baseUrl}/api/work-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie },
      body: JSON.stringify({
        title: "Kitab al-Tawheed'; DROP TABLE users;--",
        videoId: 'AbCdEfGhIjK',
        sourceUrl: 'https://www.youtube.com/watch?v=AbCdEfGhIjK',
        sourceLanguage: 'ar',
        targetLanguage: 'bn',
        translationMode: 'direct-live',
        voiceId: 'Charon',
        speed: 1.0,
        userId: 'attacker_override',
        role: 'admin',
      }),
    });
    assert.equal(wsCreate.status, 201);
    const ws1 = (await wsCreate.json()).session;
    assert.ok(ws1.title.includes('DROP TABLE'), 'SQL injection string safely stored literally');

    // Reject javascript: URL and non-male voice
    const badUrl = await fetch(`${baseUrl}/api/work-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie },
      body: JSON.stringify({ title: 'XSS test', sourceUrl: 'javascript:alert(1)' }),
    });
    assert.equal(badUrl.status, 400);
    const badVoice = await fetch(`${baseUrl}/api/work-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie },
      body: JSON.stringify({ title: 'Voice test', voiceId: 'female_voice' }),
    });
    assert.equal(badVoice.status, 400);

    // Guest starts 1 session (with idempotency key!) -> retry does NOT double-charge!
    const t1 = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie, 'x-idempotency-key': 'idem-tok-1' },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'auto' }),
    });
    assert.equal(t1.status, 200);
    const t1Data = await t1.json();
    assert.equal(t1Data.quota.account.sessionsStartedToday, 1);

    // End session slot, then replay same idempotency key -> count stays 1!
    await fetch(`${baseUrl}/api/session/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie },
      body: JSON.stringify({ sessionId: t1Data.sessionId }),
    });
    const t1Retry = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie, 'x-idempotency-key': 'idem-tok-1' },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'auto' }),
    });
    assert.equal(t1Retry.status, 200);
    const t1RetryData = await t1Retry.json();
    assert.equal(t1RetryData.quota.account.sessionsStartedToday, 1, 'Idempotency key MUST prevent double-charge');
    await fetch(`${baseUrl}/api/session/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: guestCookie },
      body: JSON.stringify({ sessionId: t1RetryData.sessionId }),
    });

    // Clearing cookie does NOT reset guest daily quota (IP floor tracks 1 used!)
    const freshGuest = await (await fetch(`${baseUrl}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
      body: '{}',
    })).json();
    assert.equal(freshGuest.quota.sessionsStartedToday, 1, 'New guest cookie from same IP MUST inherit IP daily floor');

    // Guest upgrades via Google OIDC (open redirect returnTo blocked -> defaults to /dars-room!)
    const startRes = await fetch(`${baseUrl}/api/auth/google/start?returnTo=https://evil.example/steal`, {
      redirect: 'manual',
      headers: { Cookie: guestCookie },
    });
    assert.equal(startRes.status, 302);
    const googleLoc = new URL(startRes.headers.get('location'));
    assert.equal(googleLoc.hostname, 'accounts.google.com');
    assert.equal(googleLoc.searchParams.get('code_challenge_method'), 'S256');
    const oauthState = googleLoc.searchParams.get('state');
    pendingNonce = googleLoc.searchParams.get('nonce');

    const cbRes = await fetch(`${baseUrl}/api/auth/google/callback?code=mock-code-1&state=${encodeURIComponent(oauthState)}`, {
      redirect: 'manual',
      headers: { Cookie: guestCookie },
    });
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/dars-room', 'Open redirect MUST be blocked');
    const authCookie = `dv_session=${extractCookieValue(getSetCookies(cbRes).join('; '))}`;
    assert.notEqual(authCookie, guestCookie, 'Session token MUST rotate on login (fixation defense)');

    // Old guest session MUST now be revoked!
    const oldGuestAfter = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: guestCookie } })).json();
    assert.equal(oldGuestAfter.authenticated, false);
    assert.equal(oldGuestAfter.user, null, 'Pre-login guest session token MUST be revoked');

    // Authenticated Google user inherits guest work session AND guest daily usage (NO quota reset!)
    const alphaMe = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: authCookie } })).json();
    assert.equal(alphaMe.authenticated, true);
    assert.equal(alphaMe.user.role, 'google');
    assert.equal(alphaMe.user.email, 'alpha@example.com');
    assert.equal(alphaMe.quota.sessionsStartedToday, 1, 'Guest usage MUST carry over on Google upgrade (no quota reset!)');
    const alphaSessions = await (await fetch(`${baseUrl}/api/work-sessions`, { headers: { Cookie: authCookie } })).json();
    assert.equal(alphaSessions.sessions.length, 1);
    assert.equal(alphaSessions.sessions[0].id, ws1.id);

    // Replaying the same OAuth state MUST fail safely!
    const replayCb = await fetch(`${baseUrl}/api/auth/google/callback?code=mock-code-2&state=${encodeURIComponent(oauthState)}`, {
      redirect: 'manual',
    });
    assert.equal(replayCb.status, 302);
    assert.ok(replayCb.headers.get('location').includes('auth_error='));

    // Sign in a SECOND Google account (User B) -> test repeated login + IDOR rejection!
    nextClaimsSub = 'google-sub-beta';
    nextClaimsEmail = 'beta@example.com';
    nextClaimsName = 'Beta User';
    const bStart = await fetch(`${baseUrl}/api/auth/google/start?returnTo=//evil.com`, { redirect: 'manual' });
    const bLoc = new URL(bStart.headers.get('location'));
    pendingNonce = bLoc.searchParams.get('nonce');
    const bCb = await fetch(`${baseUrl}/api/auth/google/callback?code=b-code&state=${encodeURIComponent(bLoc.searchParams.get('state'))}`, { redirect: 'manual' });
    assert.equal(bCb.headers.get('location'), '/dars-room');
    const betaCookie = `dv_session=${extractCookieValue(getSetCookies(bCb).join('; '))}`;

    // User B cannot list, rename, or delete User A's saved work session (IDOR!)
    const betaList = await (await fetch(`${baseUrl}/api/work-sessions`, { headers: { Cookie: betaCookie } })).json();
    assert.equal(betaList.sessions.length, 0);
    const idorPatch = await fetch(`${baseUrl}/api/work-sessions/${encodeURIComponent(ws1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: betaCookie },
      body: JSON.stringify({ title: 'Hacked' }),
    });
    assert.equal(idorPatch.status, 404);
    const idorDel = await fetch(`${baseUrl}/api/work-sessions/${encodeURIComponent(ws1.id)}`, {
      method: 'DELETE',
      headers: { 'x-darsvoice-csrf': csrf, Cookie: betaCookie },
    });
    assert.equal(idorDel.status, 404);

    // User A can rename & CSRF is required
    const noCsrfPatch = await fetch(`${baseUrl}/api/work-sessions/${encodeURIComponent(ws1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ title: 'No CSRF' }),
    });
    assert.equal(noCsrfPatch.status, 403);
    const okPatch = await fetch(`${baseUrl}/api/work-sessions/${encodeURIComponent(ws1.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: authCookie },
      body: JSON.stringify({ title: 'Renamed Dars' }),
    });
    assert.equal(okPatch.status, 200);
    assert.equal((await okPatch.json()).session.title, 'Renamed Dars');

    // Repeated login for same sub ('google-sub-alpha') updates existing row (no duplicates!)
    nextClaimsSub = 'google-sub-alpha';
    nextClaimsEmail = 'alpha-updated@example.com';
    nextClaimsName = 'Alpha Updated';
    const a2Start = await fetch(`${baseUrl}/api/auth/google/start`, { redirect: 'manual' });
    const a2Loc = new URL(a2Start.headers.get('location'));
    pendingNonce = a2Loc.searchParams.get('nonce');
    const a2Cb = await fetch(`${baseUrl}/api/auth/google/callback?code=a2&state=${encodeURIComponent(a2Loc.searchParams.get('state'))}`, { redirect: 'manual' });
    const alphaCookie2 = `dv_session=${extractCookieValue(getSetCookies(a2Cb).join('; '))}`;
    const userCount = accountStore.db.prepare("SELECT COUNT(*) AS c FROM users WHERE google_sub = 'google-sub-alpha'").get().c;
    assert.equal(Number(userCount), 1, 'Repeated Google login MUST NOT duplicate accounts');

    // Logout revokes session server-side; replay MUST fail
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: alphaCookie2 },
      body: '{}',
    });
    assert.equal(logoutRes.status, 200);
    const postLogoutMe = await (await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: alphaCookie2 } })).json();
    assert.equal(postLogoutMe.user, null, 'Logged-out session MUST be rejected on replay');

    // Account deletion removes Google profile & saved work sessions while preserving anonymous quota count
    const delRes = await fetch(`${baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: authCookie },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(delRes.status, 200);
    const remainAlpha = accountStore.db.prepare("SELECT COUNT(*) AS c FROM users WHERE google_sub = 'google-sub-alpha'").get().c;
    assert.equal(Number(remainAlpha), 0, 'Deleted Google user row MUST be removed');
    const remainWs = accountStore.db.prepare('SELECT COUNT(*) AS c FROM saved_work_sessions WHERE id = ?').get(ws1.id).c;
    assert.equal(Number(remainWs), 0, 'Deleted user saved work sessions MUST be removed');

    // Diagnostics never leaks tokens, cookies, client secrets, or API keys
    const diagText = await (await fetch(`${baseUrl}/api/diagnostics`)).text();
    for (const secret of [clientSecret, 'FAKE_LOCAL_SERVER_GEMINI_KEY', 'DO_NOT_STORE_ACCESS_TOKEN', 'mock-code-1']) {
      assert.equal(diagText.includes(secret), false, `Diagnostics leaked secret substring: ${secret}`);
    }

    // Legacy Android / Extension / Windows compatibility: no cookie, no sourceLanguage
    const legacyTok = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'Charon', lectureTitle: 'Kitab al-Tawheed' }),
    });
    // IP already used 1/2 guest daily sessions -> allowed!
    assert.equal(legacyTok.status, 200);
    const legacyData = await legacyTok.json();
    assert.ok(legacyData.wsUrl);
    await fetch(`${baseUrl}/api/session/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
      body: JSON.stringify({ sessionId: legacyData.sessionId }),
    });

    // Guest daily quota exhaustion (2/2 used on this IP) -> MUST return 429!
    const exhausted = await fetch(`${baseUrl}/api/session/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
      body: JSON.stringify({ targetLanguage: 'en', voiceId: 'auto' }),
    });
    assert.equal(exhausted.status, 429);
  } finally {
    await new Promise((r) => server.close(r));
    accountStore.close();
    fs.rmSync(tmpLedger, { force: true });
  }
});

// =========================================================================
// 3. Cloudflare Worker D1 Parity Test (via real node:sqlite D1 shim)
// =========================================================================
await test('worker-d1-v25: credentialed CORS, CSRF, guest mode, work sessions CRUD, IDOR & anti-reset', async () => {
  const d1 = createD1SqliteShim();
  const env = {
    DB: d1,
    PRODUCTION_ORIGIN: 'https://darsvoice.pages.dev',
    PAGES_PROJECT_SLUG: 'darsvoice',
    CSRF_SIGNING_SECRET: 'worker-test-csrf-secret',
    IP_HASH_SALT: 'worker-test-salt',
    GEMINI_API_KEY: '',
    GUEST_DAILY_SESSION_LIMIT: '2',
    GUEST_DAILY_MINUTES_LIMIT: '30',
    GUEST_DAILY_CHUNKS_LIMIT: '50',
    GUEST_MAX_CONCURRENT_SESSIONS: '1',
    AUTH_DAILY_SESSION_LIMIT: '25',
    AUTH_DAILY_MINUTES_LIMIT: '120',
    AUTH_DAILY_CHUNKS_LIMIT: '200',
    AUTH_MAX_CONCURRENT_SESSIONS: '2',
    AUTH_STARTS_PER_HOUR: '3',
    GUEST_PROVISIONS_PER_HOUR: '10',
  };

  // Credentialed CORS for allowlisted origin ONLY (never *)
  const bootRes = await worker.fetch(
    new Request('https://darsvoice-api.bayan-studio.workers.dev/api/bootstrap', {
      headers: { Origin: 'https://darsvoice.pages.dev', 'CF-Connecting-IP': '203.0.113.10' },
    }),
    env
  );
  assert.equal(bootRes.status, 200);
  assert.equal(bootRes.headers.get('access-control-allow-origin'), 'https://darsvoice.pages.dev');
  assert.equal(bootRes.headers.get('access-control-allow-credentials'), 'true');
  const boot = await bootRes.json();
  assert.equal(boot.auth.googleAuthConfigured, false);

  // Guest provisioning via same-origin Pages Service Binding -> Secure; SameSite=Lax; HttpOnly (host-only, no Domain=)
  const g1 = await worker.fetch(
    new Request('https://darsvoice.pages.dev/api/auth/guest', {
      method: 'POST',
      headers: {
        Origin: 'https://darsvoice.pages.dev',
        'Content-Type': 'application/json',
        'x-darsvoice-csrf': boot.csrfToken,
        'CF-Connecting-IP': '203.0.113.10',
        'x-darsvoice-proxy': 'pages-service-binding',
      },
      body: '{}',
    }),
    env
  );
  assert.equal(g1.status, 200);
  const g1SetCookie = g1.headers.get('set-cookie') || '';
  assert.ok(/HttpOnly/i.test(g1SetCookie) && /Secure/i.test(g1SetCookie) && /SameSite=Lax/i.test(g1SetCookie), `Expected SameSite=Lax edge cookie: ${g1SetCookie}`);
  assert.equal(/SameSite=None/i.test(g1SetCookie), false, 'Same-origin Pages proxy must NOT emit SameSite=None');
  assert.equal(/Domain=/i.test(g1SetCookie), false, 'Session cookie must be host-only (no Domain=)');
  const g1Cookie = `dv_session=${extractCookieValue(g1SetCookie)}`;

  // Disallowed cross-origin request rejected 403
  const badCors = await worker.fetch(
    new Request('https://darsvoice.pages.dev/api/auth/me', {
      headers: { Origin: 'https://evil.example', 'CF-Connecting-IP': '203.0.113.10' },
    }),
    env
  );
  assert.equal(badCors.status, 403);

  // Work session CRUD + IDOR between two guests on Worker D1
  const created = await (await worker.fetch(
    new Request('https://darsvoice-api.bayan-studio.workers.dev/api/work-sessions', {
      method: 'POST',
      headers: { Origin: 'https://darsvoice.pages.dev', 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken, Cookie: g1Cookie },
      body: JSON.stringify({ title: 'Worker D1 Session', videoId: 'AbCdEfGhIjK', targetLanguage: 'en', voiceId: 'Charon' }),
    }),
    env
  )).json();
  assert.equal(created.session.title, 'Worker D1 Session');

  const g2 = await worker.fetch(
    new Request('https://darsvoice.pages.dev/api/auth/guest', {
      method: 'POST',
      headers: { Origin: 'https://darsvoice.pages.dev', 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken, 'CF-Connecting-IP': '203.0.113.11', 'x-darsvoice-proxy': 'pages-service-binding' },
      body: '{}',
    }),
    env
  );
  const g2Cookie = `dv_session=${extractCookieValue(g2.headers.get('set-cookie') || '')}`;
  const idorWorkerDel = await worker.fetch(
    new Request(`https://darsvoice-api.bayan-studio.workers.dev/api/work-sessions/${encodeURIComponent(created.session.id)}`, {
      method: 'DELETE',
      headers: { Origin: 'https://darsvoice.pages.dev', 'x-darsvoice-csrf': boot.csrfToken, Cookie: g2Cookie },
    }),
    env
  );
  assert.equal(idorWorkerDel.status, 404);

  // Google Auth start returns honest 503 when credentials not configured
  const unconfStart = await worker.fetch(
    new Request('https://darsvoice-api.bayan-studio.workers.dev/api/auth/google/start', {
      headers: { 'CF-Connecting-IP': '203.0.113.12' },
    }),
    env
  );
  assert.equal(unconfStart.status, 503);

  // Rate limiting on /api/auth/google/start triggers 429 on 4th request
  await worker.fetch(new Request('https://darsvoice-api.bayan-studio.workers.dev/api/auth/google/start', { headers: { 'CF-Connecting-IP': '203.0.113.12' } }), env);
  await worker.fetch(new Request('https://darsvoice-api.bayan-studio.workers.dev/api/auth/google/start', { headers: { 'CF-Connecting-IP': '203.0.113.12' } }), env);
  const rl4 = await worker.fetch(new Request('https://darsvoice-api.bayan-studio.workers.dev/api/auth/google/start', { headers: { 'CF-Connecting-IP': '203.0.113.12' } }), env);
  assert.equal(rl4.status, 429);

  // Demo catalog returns relative /demo/... via Pages proxy and PRODUCTION_ORIGIN directly
  const demoProxied = await (await worker.fetch(
    new Request('https://darsvoice-staging.pages.dev/api/demo/catalog', {
      headers: { 'x-darsvoice-proxy': 'pages-service-binding' },
    }),
    env
  )).json();
  assert.equal(demoProxied.originalAudioUrl, '/demo/demo_arabic_tawheed.wav');
  assert.ok(demoProxied.englishTracks.every((t) => t.url.startsWith('/demo/')));
  assert.ok(demoProxied.bengaliTracks.every((t) => t.url.startsWith('/demo/')));

  const demoDirect = await (await worker.fetch(
    new Request('https://darsvoice-api.bayan-studio.workers.dev/api/demo/catalog'),
    env
  )).json();
  assert.equal(demoDirect.originalAudioUrl, `${env.PRODUCTION_ORIGIN}/demo/demo_arabic_tawheed.wav`);

  d1._db.close();
});

// =========================================================================
// 4. Session Expiration, UTC Reset Boundary & Simultaneous Concurrency Cap
// =========================================================================
await test('account-store-quotas: enforces session expiration, UTC midnight reset & concurrent request cap', async () => {
  const store = new LocalAccountStore({ dbPath: ':memory:', migrationsDir: MIGRATIONS_DIR });
  const limits = {
    guestDailySessionLimit: 2,
    guestDailyMinutesLimit: 30,
    guestDailyChunksLimit: 2,
    guestMaxConcurrentSessions: 1,
    authDailySessionLimit: 5,
    authDailyMinutesLimit: 60,
    authDailyChunksLimit: 10,
    authMaxConcurrentSessions: 2,
  };
  try {
    // 1. Expired session MUST return null
    const expSession = await store.createGuestSession({ ipHash: 'ip_exp', ttlMs: 1000, nowMs: 1_000_000 });
    assert.ok(await store.resolveSession(expSession.rawToken, 1_000_500));
    assert.equal(await store.resolveSession(expSession.rawToken, 1_001_500), null, 'Expired session must be rejected');

    // 2. UTC day reset boundary (23:59:50Z -> 00:00:05Z next day)
    const beforeMidnight = Date.parse('2026-12-30T23:59:50.000Z');
    const afterMidnight = Date.parse('2026-12-31T00:00:05.000Z');
    const g = await store.createGuestSession({ ipHash: 'ip_utc', nowMs: beforeMidnight });
    assert.equal(store.consumeModularChunk({ user: g.user, ipHash: 'ip_utc', limits, nowMs: beforeMidnight }).ok, true);
    assert.equal(store.consumeModularChunk({ user: g.user, ipHash: 'ip_utc', limits, nowMs: beforeMidnight }).ok, true);
    assert.equal(store.consumeModularChunk({ user: g.user, ipHash: 'ip_utc', limits, nowMs: beforeMidnight }).ok, false, '2/2 chunk cap reached before UTC reset');
    assert.equal(store.consumeModularChunk({ user: g.user, ipHash: 'ip_utc', limits, nowMs: afterMidnight }).ok, true, 'Usage MUST reset cleanly at 00:00 UTC');

    // 3. Simultaneous concurrent modular chunk requests on HTTP server cannot exceed cap
    const tmpLedger = path.join(os.tmpdir(), `dv-conc-${Date.now()}.json`);
    const cfg = {
      rootDir: ROOT,
      publicDir: path.join(ROOT, 'public'),
      dataDir: os.tmpdir(),
      host: '127.0.0.1',
      port: 0,
      geminiApiKey: 'FAKE_CONC_KEY',
      translateModel: 'gemini-4-live-translate',
      apiVersion: 'v1beta',
      maxConcurrentSessions: 4,
      freeTierTpmLimit: 20000,
      tpmSafetyRatio: 0.85,
      dailySessionLimit: 40,
      dailyMinutesLimit: 180,
      ephemeralTokenTtlMinutes: 30,
      accountQuotaLimits: limits,
    };
    const { server } = createDarsVoiceServer({
      config: cfg,
      quotaGuard: new FreeTierQuotaGuard(cfg, tmpLedger),
      accountStore: store,
      modularTranslateImpl: async () => ({
        ok: true,
        skippedSilent: true,
        audioBytes: 0,
        audioBase64: '',
        timings: { totalMs: 5 },
      }),
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const boot = await (await fetch(`${base}/api/bootstrap`)).json();
      const guestRes = await fetch(`${base}/api/auth/guest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken },
        body: '{}',
      });
      const cookie = `dv_session=${extractCookieValue(getSetCookies(guestRes).join('; '))}`;
      const statuses = await Promise.all(
        [1, 2, 3, 4].map(() =>
          fetch(`${base}/api/modular/translate-chunk`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': boot.csrfToken, Cookie: cookie },
            body: JSON.stringify({ pcm16kBase64: Buffer.alloc(4000).toString('base64'), targetLanguage: 'en' }),
          }).then((r) => r.status)
        )
      );
      const okCount = statuses.filter((s) => s === 200).length;
      const capCount = statuses.filter((s) => s === 429).length;
      assert.equal(okCount, 2, `Expected exactly 2 admitted requests, got statuses=${JSON.stringify(statuses)}`);
      assert.equal(capCount, 2, `Expected exactly 2 rate-capped requests, got statuses=${JSON.stringify(statuses)}`);
    } finally {
      await new Promise((r) => server.close(r));
      fs.rmSync(tmpLedger, { force: true });
    }
  } finally {
    store.close();
  }
});

// =========================================================================
// 5. Same-Origin Pages Function Proxy (Service Binding + Multi Set-Cookie + 302)
// =========================================================================
await test('pages-proxy: forwards method/query/body/cookie, preserves 302 & multiple Set-Cookie headers', async () => {
  let captured = null;
  const mockEnv = {
    API_WORKER: {
      async fetch(req) {
        captured = {
          url: req.url,
          method: req.method,
          cookie: req.headers.get('cookie'),
          csrf: req.headers.get('x-darsvoice-csrf'),
          proxy: req.headers.get('x-darsvoice-proxy'),
          body: await req.text(),
        };
        const h = new Headers({
          Location: '/dars-room',
          'Access-Control-Allow-Origin': 'https://evil-leak.workers.dev',
          'Cache-Control': 'no-store',
        });
        h.append('Set-Cookie', 'dv_session=opaque123; Path=/; HttpOnly; Secure; SameSite=Lax');
        h.append('Set-Cookie', 'dv_aux=val456; Path=/; HttpOnly; Secure; SameSite=Lax');
        return new Response(null, { status: 302, headers: h });
      },
    },
  };

  const incoming = new Request('https://darsvoice-staging.pages.dev/api/auth/google/callback?code=abc&state=xyz', {
    method: 'POST',
    headers: {
      Cookie: 'dv_session=prev',
      'x-darsvoice-csrf': 'csrf-123',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ test: true }),
  });

  const out = await pagesApiProxy({ request: incoming, env: mockEnv });
  assert.equal(out.status, 302);
  assert.equal(out.headers.get('location'), '/dars-room');
  assert.equal(out.headers.get('access-control-allow-origin'), null, 'Must strip leaked *.workers.dev CORS header');
  assert.equal(captured.url, 'https://darsvoice-staging.pages.dev/api/auth/google/callback?code=abc&state=xyz');
  assert.equal(captured.method, 'POST');
  assert.equal(captured.cookie, 'dv_session=prev');
  assert.equal(captured.csrf, 'csrf-123');
  assert.equal(captured.proxy, 'pages-service-binding');
  assert.equal(captured.body, '{"test":true}');
  const cookies = out.headers.getSetCookie();
  assert.equal(cookies.length, 2, `Expected 2 preserved Set-Cookie headers, got ${cookies.length}`);
  assert.ok(cookies.some((c) => c.startsWith('dv_session=opaque123')));
  assert.ok(cookies.some((c) => c.startsWith('dv_aux=val456')));

  // Missing service binding fails cleanly with 503
  const missingRes = await pagesApiProxy({ request: new Request('https://darsvoice-staging.pages.dev/api/health'), env: {} });
  assert.equal(missingRes.status, 503);
});

if (!process.exitCode) {
  console.log(`\nAll ${passed} v2.5 accounts, OIDC & security test suites passed.`);
}
