/**
 * DarsVoice v2.6 — Live Production Verification Suite (Non-Destructive + Full Cleanup).
 *
 * Targets ONLY production https://darsvoice.pages.dev and cleans up every synthetic
 * row created under its unique runTag in darsvoice-db. Never modifies real user data
 * and sends zero audio to Gemini (zero free-tier quota spent).
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sha256Hex } from '../worker/src/auth-crypto.mjs';

const PROD_ORIGIN = 'https://darsvoice.pages.dev';
const PROD_WORKER_ORIGIN = 'https://darsvoice-api.bayan-studio.workers.dev';
const WRANGLER_BIN = 'C:/Users/HP/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/bin/wrangler.js';
const PROD_CONFIG = 'worker/wrangler.toml';
const PROD_DB = 'darsvoice-db';

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS  ${name}`);
}

function d1Exec(sql) {
  const r = spawnSync(
    'node',
    [WRANGLER_BIN, 'd1', 'execute', PROD_DB, '--remote', '--config', PROD_CONFIG, '--json', '--command', sql],
    { encoding: 'utf8', env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } }
  );
  if (r.status !== 0) {
    throw new Error(`D1 exec failed (${r.status}): ${r.stderr || r.stdout}`);
  }
  const parsed = JSON.parse(r.stdout);
  return parsed?.[0]?.results || [];
}

function extractCookieObj(res, name = 'dv_session') {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const raw = list.length ? list : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  for (const h of raw) {
    const m = h.match(new RegExp(`(?:^|,)\\s*${name}=([^;]*)`));
    if (m) return { header: h, pair: `${name}=${m[1]}`, value: m[1] };
  }
  return { header: '', pair: '', value: '' };
}

async function main() {
  const cleanupUsers = new Set();
  const cleanupTrIds = new Set();
  const cleanupBmIds = new Set();
  const cleanupTokenHashes = new Set();
  const runTag = `pv26-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  try {
    let csrf = '';
    await check('prod-core-routes: /, /dars-room, /tutorials, /help, /privacy, catalogues, /api/health, /api/bootstrap (2.6.1-cloud)', async () => {
      for (const p of ['/', '/dars-room', '/tutorials', '/help', '/privacy', '/data/tutorials.json', '/data/help-articles.json', '/data/hero-scholars.json', '/api/health']) {
        const r = await fetch(`${PROD_ORIGIN}${p}`);
        assert.equal(r.status, 200, `Expected 200 on ${p}, got ${r.status}`);
      }
      const bRes = await fetch(`${PROD_ORIGIN}/api/bootstrap`, { headers: { Origin: PROD_ORIGIN } });
      assert.equal(bRes.status, 200);
      assert.equal((bRes.headers.get('access-control-allow-origin') || '').includes('workers.dev'), false);
      const b = await bRes.json();
      assert.equal(b.version, '2.6.1-cloud');
      assert.equal(b.maleOnly, true);
      assert.equal(b.auth.googleAuthConfigured, true);
      assert.equal(b.learningLimits.guestTranscripts, 25);
      assert.equal(b.learningLimits.guestRetentionDays, 30);
      csrf = b.csrfToken;
    });

    await check('prod-oauth-enabled: /start redirects 302 to Google OAuth S256 & /callback rejects invalid state without cookie', async () => {
      const sRes = await fetch(`${PROD_ORIGIN}/api/auth/google/start`, { redirect: 'manual' });
      assert.equal(sRes.status, 302);
      const loc = new URL(sRes.headers.get('location') || '');
      assert.equal(loc.origin + loc.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
      assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
      const probeHash = await sha256Hex(loc.searchParams.get('state') || '');
      d1Exec(`DELETE FROM oauth_states WHERE state_hash = '${probeHash}';`);

      const cRes = await fetch(`${PROD_ORIGIN}/api/auth/google/callback?code=fake&state=fake`, { redirect: 'manual' });
      assert.equal(cRes.status, 302);
      assert.equal(extractCookieObj(cRes).value, '');
    });

    let cookieA = '';
    let uidA = '';
    let tokHashA = '';
    let cookieB = '';
    let uidB = '';

    await check('prod-guest-cookies: host-only HttpOnly Secure SameSite=Lax, /api/auth/me persist & logout revoke', async () => {
      const rA = await fetch(`${PROD_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: '{}',
      });
      assert.equal(rA.status, 200);
      const ck = extractCookieObj(rA);
      assert.ok(ck.value.length >= 24);
      assert.match(ck.header, /HttpOnly/i);
      assert.match(ck.header, /Secure/i);
      assert.match(ck.header, /SameSite=Lax/i);
      assert.match(ck.header, /Path=\//i);
      assert.equal(/Domain=/i.test(ck.header), false, 'Cookie must be host-only (no Domain=)');
      cookieA = ck.pair;
      tokHashA = await sha256Hex(ck.value);
      cleanupTokenHashes.add(tokHashA);
      uidA = (await rA.json()).auth.user.id;
      cleanupUsers.add(uidA);

      const meA = await (await fetch(`${PROD_ORIGIN}/api/auth/me`, { headers: { Cookie: cookieA } })).json();
      assert.equal(meA.user.id, uidA);

      const rB = await fetch(`${PROD_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: '{}',
      });
      assert.equal(rB.status, 200);
      const ckB = extractCookieObj(rB);
      cookieB = ckB.pair;
      cleanupTokenHashes.add(await sha256Hex(ckB.value));
      uidB = (await rB.json()).auth.user.id;
      cleanupUsers.add(uidB);
    });

    await check('prod-security-csrf-cors: blocks missing CSRF (403), foreign Origin (403) & guest account delete (401)', async () => {
      assert.equal((await fetch(`${PROD_ORIGIN}/api/transcripts`, { method: 'POST', headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', Cookie: cookieA }, body: '{}' })).status, 403);
      assert.equal((await fetch(`${PROD_ORIGIN}/api/bootstrap`, { headers: { Origin: 'https://evil.example.com' } })).status, 403);
      assert.equal((await fetch(`${PROD_ORIGIN}/api/account`, { method: 'DELETE', headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA }, body: JSON.stringify({ confirm: 'DELETE' }) })).status, 401);
    });

    let trBnId = '';
    let trEnId = '';
    let trUntimedId = '';
    let seg1Id = '';
    let bmId = '';

    await check('prod-learning-crud-srt: timed BN/EN SRT 200, untimed 422, pagination, filters, bookmarks, IDOR 404 & zero orphans', async () => {
      const rBn = await fetch(`${PROD_ORIGIN}/api/transcripts`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          title: `Prod BN ${runTag}`,
          sourceLanguage: 'ar',
          targetLanguage: 'bn',
          translationMode: 'modular-studio',
          segments: [
            { startMs: 0, endMs: 4200, sourceText: 'التوحيد حق الله', translatedText: 'তাওহীদ একমাত্র আল্লাহর অধিকার।', timingVerified: true },
            { startMs: 4200, endMs: 8500, sourceText: 'والشرك أعظم الذنوب', translatedText: 'এবং শিরক সবচেয়ে বড় গুনাহ।', timingVerified: true },
          ],
        }),
      });
      assert.equal(rBn.status, 201);
      const dBn = await rBn.json();
      trBnId = dBn.transcript.id;
      seg1Id = dBn.segments[1].id;
      cleanupTrIds.add(trBnId);

      const rEn = await fetch(`${PROD_ORIGIN}/api/transcripts`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          title: `Prod EN ${runTag}`,
          sourceLanguage: 'ar',
          targetLanguage: 'en',
          translationMode: 'modular-studio',
          segments: [
            { startMs: 0, endMs: 3800, sourceText: 'العقيدة الصحيحة', translatedText: 'Sound Islamic creed (Aqidah).', timingVerified: true },
          ],
        }),
      });
      assert.equal(rEn.status, 201);
      trEnId = (await rEn.json()).transcript.id;
      cleanupTrIds.add(trEnId);

      const rUnt = await fetch(`${PROD_ORIGIN}/api/transcripts`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          title: `Prod Untimed ${runTag}`,
          sourceLanguage: 'ar',
          targetLanguage: 'en',
          translationMode: 'direct-live',
          sourceTranscript: 'أصول السنة',
          translatedTranscript: 'Foundations of the Sunnah.',
        }),
      });
      assert.equal(rUnt.status, 201);
      trUntimedId = (await rUnt.json()).transcript.id;
      cleanupTrIds.add(trUntimedId);

      // Pagination + filter + search
      const list = await (await fetch(`${PROD_ORIGIN}/api/transcripts?limit=2&offset=0&sort=newest`, { headers: { Cookie: cookieA } })).json();
      assert.equal(list.total, 3);
      assert.equal(list.transcripts.length, 2);
      assert.equal(list.hasMore, true);

      const filt = await (await fetch(`${PROD_ORIGIN}/api/transcripts?targetLang=bn&q=${encodeURIComponent(runTag)}`, { headers: { Cookie: cookieA } })).json();
      assert.equal(filt.total, 1);
      assert.equal(filt.transcripts[0].id, trBnId);

      // Detail separation
      const det = await (await fetch(`${PROD_ORIGIN}/api/transcripts/${trBnId}`, { headers: { Cookie: cookieA } })).json();
      assert.ok(det.transcript.sourceTranscript.includes('التوحيد'));
      assert.ok(det.transcript.translatedTranscript.includes('তাওহীদ'));

      // Timed BN & EN SRT
      const srtBn = await fetch(`${PROD_ORIGIN}/api/transcripts/${trBnId}/srt?lang=bn`, { headers: { Cookie: cookieA } });
      assert.equal(srtBn.status, 200);
      assert.ok((srtBn.headers.get('content-type') || '').includes('application/x-subrip'));
      assert.ok((await srtBn.text()).replace(/\r?\n/g, ' ').includes('তাওহীদ একমাত্র আল্লাহর অধিকার।'));

      const srtEn = await fetch(`${PROD_ORIGIN}/api/transcripts/${trEnId}/srt?lang=en`, { headers: { Cookie: cookieA } });
      assert.equal(srtEn.status, 200);
      assert.ok((await srtEn.text()).includes('Sound Islamic creed (Aqidah).'));

      // Untimed SRT refusal
      const srtBad = await fetch(`${PROD_ORIGIN}/api/transcripts/${trUntimedId}/srt?lang=en`, { headers: { Cookie: cookieA } });
      assert.equal(srtBad.status, 422);
      assert.equal((await srtBad.json()).code, 'TIMING_DATA_UNAVAILABLE');

      // Bookmark CRUD + IDOR 404
      const bmRes = await fetch(`${PROD_ORIGIN}/api/bookmarks`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({ transcriptId: trBnId, segmentId: seg1Id, bookmarkKind: 'segment', title: `Pin ${runTag}`, timestampMs: 4200 }),
      });
      assert.equal(bmRes.status, 201);
      bmId = (await bmRes.json()).bookmark.id;
      cleanupBmIds.add(bmId);

      assert.equal((await fetch(`${PROD_ORIGIN}/api/bookmarks/${bmId}`, { method: 'PATCH', headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA }, body: JSON.stringify({ title: `Renamed ${runTag}` }) })).status, 200);
      assert.equal((await fetch(`${PROD_ORIGIN}/api/transcripts/${trBnId}`, { headers: { Cookie: cookieB } })).status, 404);
      assert.equal((await fetch(`${PROD_ORIGIN}/api/bookmarks/${bmId}`, { method: 'DELETE', headers: { Origin: PROD_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: cookieB } })).status, 404);

      // Delete parent transcript -> verify zero orphans in production D1
      const delTr = await fetch(`${PROD_ORIGIN}/api/transcripts/${trBnId}`, {
        method: 'DELETE',
        headers: { Origin: PROD_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: cookieA },
      });
      assert.equal(delTr.status, 200);
      assert.equal((await delTr.json()).deletedBookmarks, 1);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM bookmarks WHERE transcript_id = '${trBnId}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM transcript_segments WHERE transcript_id = '${trBnId}';`)[0].c), 0);
      cleanupTrIds.delete(trBnId);
      cleanupBmIds.delete(bmId);
    });

    await check('prod-logout-revoke: logout revokes Guest A session hash in darsvoice-db', async () => {
      const lo = await fetch(`${PROD_ORIGIN}/api/auth/logout`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: '{}',
      });
      assert.equal(lo.status, 200);
      const rev = d1Exec(`SELECT revoked_at_ms FROM auth_sessions WHERE token_hash = '${tokHashA}';`);
      assert.ok(rev[0]?.revoked_at_ms !== null && rev[0]?.revoked_at_ms !== undefined);
      const after = await (await fetch(`${PROD_ORIGIN}/api/auth/me`, { headers: { Cookie: cookieA } })).json();
      assert.equal(after.user, null);
    });

    await check('prod-account-delete: DELETE /api/account purges synthetic Google user & all owned rows in darsvoice-db', async () => {
      const gUid = `usr_del_${runTag}`;
      const gRaw = crypto.randomBytes(32).toString('base64url');
      const gHash = await sha256Hex(gRaw);
      const now = Date.now();
      const gTr = `tr_del_${runTag}`;
      const gSg = `sg_del_${runTag}`;
      const gBm = `bm_del_${runTag}`;
      cleanupUsers.add(gUid);
      cleanupTokenHashes.add(gHash);
      d1Exec(
        `INSERT INTO users (id, google_sub, email, email_verified, display_name, role, created_at_ms, updated_at_ms) VALUES ('${gUid}', 'sub_${runTag}', '${runTag}@example.invalid', 1, 'Prod Del Check', 'google', ${now}, ${now});` +
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, created_at_ms, last_seen_at_ms) VALUES ('${gHash}', '${gUid}', 'google', ${now + 3600000}, ${now}, ${now});` +
        `INSERT INTO transcript_records (id, user_id, title, source_language, target_language, translation_mode, source_transcript, translated_transcript, segment_count, timing_verified, duration_ms, created_at_ms, updated_at_ms, expires_at_ms) VALUES ('${gTr}', '${gUid}', 'Purge', 'ar', 'en', 'modular-studio', 'س', 'Purge', 1, 1, 2000, ${now}, ${now}, NULL);` +
        `INSERT INTO transcript_segments (id, transcript_id, user_id, seq, start_ms, end_ms, source_text, translated_text, timing_verified) VALUES ('${gSg}', '${gTr}', '${gUid}', 0, 0, 2000, 'س', 'Purge', 1);` +
        `INSERT INTO bookmarks (id, user_id, transcript_id, segment_id, bookmark_kind, title, created_at_ms, updated_at_ms) VALUES ('${gBm}', '${gUid}', '${gTr}', '${gSg}', 'segment', 'Purge BM', ${now}, ${now});`
      );
      const del = await fetch(`${PROD_ORIGIN}/api/account`, {
        method: 'DELETE',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: `dv_session=${gRaw}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(del.status, 200);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM users WHERE id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM transcript_records WHERE user_id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM transcript_segments WHERE user_id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = '${gUid}';`)[0].c), 0);
      cleanupUsers.delete(gUid);
      cleanupTokenHashes.delete(gHash);
    });

    await check('prod-legacy-clients: direct Worker API, Android APK stream, male TTS voices, KB EN/BN, extension CORS', async () => {
      const directBoot = await (await fetch(`${PROD_WORKER_ORIGIN}/api/bootstrap`)).json();
      assert.equal(directBoot.version, '2.6.1-cloud');

      const apk = await fetch(`${PROD_WORKER_ORIGIN}/download/android`, { method: 'HEAD' });
      assert.equal(apk.status, 200);
      assert.match(apk.headers.get('content-type') || '', /android\.package-archive/i);

      const voices = await (await fetch(`${PROD_ORIGIN}/api/tts/voices`)).json();
      assert.equal(voices.maleOnly, true);

      const extKb = await fetch(`${PROD_WORKER_ORIGIN}/api/kb/inspect`, {
        method: 'POST',
        headers: { Origin: 'chrome-extension://abcdefghijklmnop', 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({ arabic: 'التوحيد والشرك', targetLanguage: 'en' }),
      });
      assert.equal(extKb.status, 200);

      const bnKb = await fetch(`${PROD_ORIGIN}/api/kb/inspect`, {
        method: 'POST',
        headers: { Origin: PROD_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({ sourceText: 'তাওহীদ ও আকীদাহ', sourceLanguage: 'bn', targetLanguage: 'en' }),
      });
      assert.equal(bnKb.status, 200);
    });
  } finally {
    const stmts = [];
    for (const id of cleanupBmIds) stmts.push(`DELETE FROM bookmarks WHERE id = '${id}';`);
    for (const id of cleanupTrIds) {
      stmts.push(`DELETE FROM bookmarks WHERE transcript_id = '${id}';`);
      stmts.push(`DELETE FROM transcript_segments WHERE transcript_id = '${id}';`);
      stmts.push(`DELETE FROM transcript_records WHERE id = '${id}';`);
    }
    for (const th of cleanupTokenHashes) stmts.push(`DELETE FROM auth_sessions WHERE token_hash = '${th}';`);
    for (const uid of cleanupUsers) {
      stmts.push(`DELETE FROM bookmarks WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM transcript_segments WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM transcript_records WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM saved_work_sessions WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM auth_sessions WHERE user_id = '${uid}';`);
      stmts.push(`DELETE FROM users WHERE id = '${uid}';`);
    }
    if (stmts.length) {
      try { d1Exec(stmts.join(' ')); } catch (e) { console.warn('Cleanup note:', e.message); }
    }
  }

  console.log(`\nALL ${passed} LIVE PRODUCTION v2.6 CHECKS PASSED.`);
}

main().catch((err) => {
  console.error('PRODUCTION v2.6 CHECK FAILED:', err);
  process.exit(1);
});
