/**
 * DarsVoice v2.6 — Real Staging Infrastructure, Learning Experience, Orphan Cleanup & Deletion Verifier.
 *
 * Targets ONLY isolated staging:
 *   - Pages + Service Binding: https://darsvoice-staging.pages.dev
 *   - D1 Database: darsvoice-staging-db (worker/wrangler.staging.toml)
 *
 * NEVER touches production darsvoice.pages.dev, darsvoice-api, or darsvoice-db!
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { sha256Hex } from '../worker/src/auth-crypto.mjs';

const STAGING_ORIGIN = 'https://darsvoice-staging.pages.dev';
const WRANGLER_BIN = 'C:/Users/HP/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/bin/wrangler.js';
const STAGING_CONFIG = 'worker/wrangler.staging.toml';
const STAGING_DB = 'darsvoice-staging-db';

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
    if (m) return `${name}=${m[1]}`;
  }
  return '';
}

async function main() {
  const cleanupUsers = new Set();
  const cleanupTrIds = new Set();
  const cleanupBmIds = new Set();
  const cleanupTokenHashes = new Set();
  const runTag = `v26-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  try {
    let csrf = '';
    await check('staging-v26-bootstrap: returns v2.6.2-cloud via same-origin proxy with no workers.dev leak', async () => {
      const res = await fetch(`${STAGING_ORIGIN}/api/bootstrap`, { headers: { Origin: STAGING_ORIGIN } });
      assert.equal(res.status, 200);
      assert.equal((res.headers.get('access-control-allow-origin') || '').includes('workers.dev'), false);
      const data = await res.json();
      assert.equal(data.version, '2.6.2-cloud');
      assert.equal(data.auth?.googleAuthConfigured, true);
      assert.equal(data.learningLimits.guestTranscripts, 25);
      assert.equal(data.learningLimits.guestRetentionDays, 30);
      csrf = data.csrfToken;
    });

    await check('staging-v26-pages: /tutorials, /help, /privacy, catalogues load 200 cleanly', async () => {
      for (const p of ['/tutorials', '/help', '/privacy', '/data/tutorials.json', '/data/help-articles.json']) {
        const r = await fetch(`${STAGING_ORIGIN}${p}`);
        assert.equal(r.status, 200, `Expected 200 for ${p}`);
      }
      const tuts = await (await fetch(`${STAGING_ORIGIN}/data/tutorials.json`)).json();
      assert.ok(tuts.tutorials.every((t) => t.status !== 'coming_soon' || t.youtubeVideoId === null));
      const help = await (await fetch(`${STAGING_ORIGIN}/data/help-articles.json`)).json();
      assert.equal(help.categories.length, 10);
    });

    let cookieA = '';
    let uidA = '';
    let cookieB = '';
    let uidB = '';
    await check('staging-v26-guests: provision isolated Guest A and Guest B', async () => {
      const rA = await fetch(`${STAGING_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'x-darsvoice-csrf': csrf, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(rA.status, 200);
      cookieA = extractCookie(rA);
      uidA = (await rA.json()).auth.user.id;
      cleanupUsers.add(uidA);

      const rB = await fetch(`${STAGING_ORIGIN}/api/auth/guest`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'x-darsvoice-csrf': csrf, 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(rB.status, 200);
      cookieB = extractCookie(rB);
      uidB = (await rB.json()).auth.user.id;
      cleanupUsers.add(uidB);
    });

    let trTimedId = '';
    let trUntimedId = '';
    let seg1Id = '';
    let bmId = '';

    await check('staging-v26-transcripts: save timed BN & untimed EN transcripts, paginate, filter & search on real D1', async () => {
      const tRes = await fetch(`${STAGING_ORIGIN}/api/transcripts`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          title: `Staging Tawheed ${runTag}`,
          sourceLanguage: 'ar',
          targetLanguage: 'bn',
          translationMode: 'modular-studio',
          segments: [
            { startMs: 0, endMs: 4200, sourceText: 'التوحيد حق الله وحده', translatedText: 'তাওহীদ একমাত্র আল্লাহর অধিকার।', timingVerified: true },
            { startMs: 4200, endMs: 8800, sourceText: 'والشرك أعظم الذنوب', translatedText: 'এবং শিরক সবচেয়ে বড় গুনাহ।', timingVerified: true },
          ],
        }),
      });
      assert.equal(tRes.status, 201);
      const tData = await tRes.json();
      trTimedId = tData.transcript.id;
      seg1Id = tData.segments[1].id;
      cleanupTrIds.add(trTimedId);
      assert.equal(tData.transcript.timingVerified, true);

      const uRes = await fetch(`${STAGING_ORIGIN}/api/transcripts`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          title: `Staging Untimed ${runTag}`,
          sourceLanguage: 'ar',
          targetLanguage: 'en',
          translationMode: 'direct-live',
          sourceTranscript: 'العقيدة الواسطية',
          translatedTranscript: 'Al-Aqidah al-Wasitiyyah.',
        }),
      });
      assert.equal(uRes.status, 201);
      trUntimedId = (await uRes.json()).transcript.id;
      cleanupTrIds.add(trUntimedId);

      const listRes = await fetch(`${STAGING_ORIGIN}/api/transcripts?limit=1&offset=0&sort=newest`, {
        headers: { Origin: STAGING_ORIGIN, Cookie: cookieA },
      });
      const list = await listRes.json();
      assert.equal(list.total, 2);
      assert.equal(list.transcripts.length, 1);
      assert.equal(list.hasMore, true);

      const filt = await (await fetch(`${STAGING_ORIGIN}/api/transcripts?targetLang=bn&q=${encodeURIComponent(runTag)}`, {
        headers: { Origin: STAGING_ORIGIN, Cookie: cookieA },
      })).json();
      assert.equal(filt.total, 1);
      assert.equal(filt.transcripts[0].id, trTimedId);
    });

    await check('staging-v26-srt: timed BN returns 200 UTF-8 SRT; untimed returns 422 TIMING_DATA_UNAVAILABLE', async () => {
      const okRes = await fetch(`${STAGING_ORIGIN}/api/transcripts/${trTimedId}/srt?lang=bn`, {
        headers: { Origin: STAGING_ORIGIN, Cookie: cookieA },
      });
      assert.equal(okRes.status, 200);
      assert.ok((okRes.headers.get('content-type') || '').includes('application/x-subrip'));
      const srtText = await okRes.text();
      assert.ok(srtText.includes('00:00:00,000 --> 00:00:04,200'));
      assert.ok(srtText.replace(/\r?\n/g, ' ').includes('তাওহীদ একমাত্র আল্লাহর অধিকার।'));
      console.log('--- Sample Staging BN SRT ---\n' + srtText.trim() + '\n-----------------------------');

      const badRes = await fetch(`${STAGING_ORIGIN}/api/transcripts/${trUntimedId}/srt?lang=en`, {
        headers: { Origin: STAGING_ORIGIN, Cookie: cookieA },
      });
      assert.equal(badRes.status, 422);
      assert.equal((await badRes.json()).code, 'TIMING_DATA_UNAVAILABLE');
    });

    await check('staging-v26-bookmarks-idor: CRUD, edit title, cross-user IDOR 404, orphan cleanup in remote D1', async () => {
      const bmRes = await fetch(`${STAGING_ORIGIN}/api/bookmarks`, {
        method: 'POST',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({
          transcriptId: trTimedId,
          segmentId: seg1Id,
          bookmarkKind: 'segment',
          title: `Pin ${runTag}`,
          timestampMs: 4200,
        }),
      });
      assert.equal(bmRes.status, 201);
      bmId = (await bmRes.json()).bookmark.id;
      cleanupBmIds.add(bmId);

      const editRes = await fetch(`${STAGING_ORIGIN}/api/bookmarks/${bmId}`, {
        method: 'PATCH',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieA },
        body: JSON.stringify({ title: `Edited Pin ${runTag}` }),
      });
      assert.equal(editRes.status, 200);
      assert.equal((await editRes.json()).bookmark.title, `Edited Pin ${runTag}`);

      // Cross-user IDOR checks by Guest B
      assert.equal((await fetch(`${STAGING_ORIGIN}/api/transcripts/${trTimedId}`, { headers: { Cookie: cookieB } })).status, 404);
      assert.equal((await fetch(`${STAGING_ORIGIN}/api/transcripts/${trTimedId}/srt?lang=bn`, { headers: { Cookie: cookieB } })).status, 404);
      assert.equal((await fetch(`${STAGING_ORIGIN}/api/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookieB },
        body: JSON.stringify({ transcriptId: trTimedId, bookmarkKind: 'transcript', title: 'Hijack' }),
      })).status, 404);
      assert.equal((await fetch(`${STAGING_ORIGIN}/api/bookmarks/${bmId}`, {
        method: 'DELETE',
        headers: { 'x-darsvoice-csrf': csrf, Cookie: cookieB },
      })).status, 404);

      // Delete timed transcript -> verify zero orphan bookmarks/segments in remote D1
      const delRes = await fetch(`${STAGING_ORIGIN}/api/transcripts/${trTimedId}`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'x-darsvoice-csrf': csrf, Cookie: cookieA },
      });
      assert.equal(delRes.status, 200);
      assert.equal((await delRes.json()).deletedBookmarks, 1);

      const leftBm = d1Exec(`SELECT COUNT(*) AS c FROM bookmarks WHERE transcript_id = '${trTimedId}';`);
      const leftSeg = d1Exec(`SELECT COUNT(*) AS c FROM transcript_segments WHERE transcript_id = '${trTimedId}';`);
      assert.equal(Number(leftBm[0].c), 0, 'Zero orphan bookmarks allowed in D1');
      assert.equal(Number(leftSeg[0].c), 0, 'Zero orphan segments allowed in D1');
      cleanupTrIds.delete(trTimedId);
      cleanupBmIds.delete(bmId);
    });

    await check('staging-v26-account-delete: DELETE /api/account wipes Google user transcripts, segments & bookmarks in D1', async () => {
      const gUid = `usr_del_${runTag}`;
      const gRawTok = crypto.randomBytes(32).toString('base64url');
      const gTokHash = await sha256Hex(gRawTok);
      const now = Date.now();
      const gTrId = `tr_del_${runTag}`;
      const gSegId = `sg_del_${runTag}`;
      const gBmId = `bm_del_${runTag}`;
      cleanupUsers.add(gUid);
      cleanupTokenHashes.add(gTokHash);

      d1Exec(
        `INSERT INTO users (id, google_sub, email, email_verified, display_name, role, created_at_ms, updated_at_ms) VALUES ('${gUid}', 'sub_${runTag}', '${runTag}@example.invalid', 1, 'Temp V26', 'google', ${now}, ${now});` +
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, created_at_ms, last_seen_at_ms) VALUES ('${gTokHash}', '${gUid}', 'google', ${now + 3600000}, ${now}, ${now});` +
        `INSERT INTO transcript_records (id, user_id, title, source_language, target_language, translation_mode, source_transcript, translated_transcript, segment_count, timing_verified, duration_ms, created_at_ms, updated_at_ms, expires_at_ms) VALUES ('${gTrId}', '${gUid}', 'To Purge', 'ar', 'en', 'modular-studio', 'س', 'Purge', 1, 1, 3000, ${now}, ${now}, NULL);` +
        `INSERT INTO transcript_segments (id, transcript_id, user_id, seq, start_ms, end_ms, source_text, translated_text, timing_verified) VALUES ('${gSegId}', '${gTrId}', '${gUid}', 0, 0, 3000, 'س', 'Purge', 1);` +
        `INSERT INTO bookmarks (id, user_id, transcript_id, segment_id, bookmark_kind, title, created_at_ms, updated_at_ms) VALUES ('${gBmId}', '${gUid}', '${gTrId}', '${gSegId}', 'segment', 'Purge BM', ${now}, ${now});`
      );

      const delRes = await fetch(`${STAGING_ORIGIN}/api/account`, {
        method: 'DELETE',
        headers: { Origin: STAGING_ORIGIN, 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: `dv_session=${gRawTok}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      assert.equal(delRes.status, 200);

      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM transcript_records WHERE user_id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM transcript_segments WHERE user_id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = '${gUid}';`)[0].c), 0);
      assert.equal(Number(d1Exec(`SELECT COUNT(*) AS c FROM users WHERE id = '${gUid}';`)[0].c), 0);
      cleanupUsers.delete(gUid);
      cleanupTokenHashes.delete(gTokHash);
    });

    await check('staging-v26-legacy-compat: legacy Android/Extension requests without sourceLanguage still work', async () => {
      const r = await fetch(`${STAGING_ORIGIN}/api/kb/inspect`, {
        method: 'POST',
        headers: { Origin: 'chrome-extension://abcdefghijklmnop', 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf },
        body: JSON.stringify({ arabic: 'التوحيد والشرك', targetLanguage: 'en' }),
      });
      assert.equal(r.status, 200);
      const data = await r.json();
      assert.ok(Array.isArray(data.references));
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

  console.log(`\nALL ${passed} STAGING v2.6 CHECKS PASSED.`);
}

main().catch((err) => {
  console.error('STAGING v2.6 CHECK FAILED:', err);
  process.exit(1);
});
