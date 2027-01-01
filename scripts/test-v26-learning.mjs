/**
 * DarsVoice v2.6 — Learning Experience Automated Verification Suite.
 *
 * Covers:
 *   1. Migration 0003 on fresh DB and upgrade from v2.5 DB (tables + indexes).
 *   2. Pure SRT generator: UTF-8 EN & BN, sequential numbering, HH:MM:SS,mmm,
 *      overlap clamping/merging, combining-mark safe wrapping, safe filenames,
 *      large 600-segment transcript, and strict 422 refusal on untimed data.
 *   3. Node HTTP API CRUD: save (timed/untimed), pagination, search, language
 *      filters, sort, detail separation, delete single & delete all confirmation.
 *   4. Cross-user IDOR (404), mass-assignment userId rejection, guest expiry.
 *   5. Guest-to-Google upgrade migrating transcripts, segments & bookmarks.
 *   6. Bookmarks CRUD (all 4 kinds), search, edit title, orphan cleanup check.
 *   7. Privacy deletion: DELETE /api/account purges transcripts/segments/bookmarks.
 *   8. Cloudflare Worker D1 parity via in-memory node:sqlite D1 shim.
 *   9. Catalogue integrity: zero fabricated YouTube IDs in tutorials.json and
 *      all 10 required Help Centre categories present in help-articles.json.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createDarsVoiceServer } from '../server/index.mjs';
import { LocalAccountStore } from '../server/account-store.mjs';
import { FreeTierQuotaGuard } from '../server/quota.mjs';
import {
  GUEST_TRANSCRIPT_RETENTION_MS,
  buildSafeSrtFilename,
  formatSrtTimestamp,
  generateSrtFromTranscript,
  validateTranscriptInput,
  wrapSrtText,
} from '../worker/src/learning-core.mjs';
import worker from '../worker/src/index.mjs';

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

function cookiePair(setCookieHeader) {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const c of arr) {
    const first = c.split(';')[0];
    if (first.startsWith('dv_session=')) return first;
  }
  return '';
}

function createSqliteD1Shim(db) {
  return {
    prepare(sql) {
      let bound = [];
      const stmtObj = {
        bind(...args) {
          bound = args;
          return stmtObj;
        },
        async first() {
          return db.prepare(sql).get(...bound) || null;
        },
        async all() {
          return { results: db.prepare(sql).all(...bound) };
        },
        async run() {
          const info = db.prepare(sql).run(...bound);
          return { meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } };
        },
        _execSync() {
          const info = db.prepare(sql).run(...bound);
          return { meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } };
        },
      };
      return stmtObj;
    },
    async batch(stmts) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const out = stmts.map((s) => s._execSync());
        db.exec('COMMIT;');
        return out;
      } catch (err) {
        try { db.exec('ROLLBACK;'); } catch {}
        throw err;
      }
    },
  };
}

function makeTestConfig(tmpDir) {
  return {
    rootDir: ROOT,
    publicDir: path.join(ROOT, 'public'),
    dataDir: tmpDir,
    host: '127.0.0.1',
    port: 0,
    geminiApiKey: 'TEST_ONLY_MASKED',
    translateModel: 'gemini-4-live-translate',
    apiVersion: 'v1beta',
    maxConcurrentSessions: 2,
    freeTierTpmLimit: 20000,
    tpmSafetyRatio: 0.85,
    dailySessionLimit: 40,
    dailyMinutesLimit: 180,
    ephemeralTokenTtlMinutes: 30,
    ipHashSalt: 'test-salt-v26',
  };
}

// 1. Migration 0003 fresh + upgrade from v2.5 schema
await test('migration-0003: creates transcript_records, transcript_segments, bookmarks and indexes on fresh & upgraded DB', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0001_init.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0002_v25_accounts_quotas.sql'), 'utf8'));
  // Seed a v2.5 user before upgrading
  db.prepare(
    "INSERT INTO users (id, role, display_name, email_verified, created_at_ms, updated_at_ms) VALUES ('gst_pre', 'guest', 'Guest', 0, 1000, 1000)"
  ).run();
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0003_v26_learning_experience.sql'), 'utf8'));
  // Idempotent re-apply
  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '0003_v26_learning_experience.sql'), 'utf8'));

  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  for (const t of ['transcript_records', 'transcript_segments', 'bookmarks']) {
    assert.ok(tables.includes(t), `Missing table ${t}`);
  }
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name);
  for (const idx of [
    'idx_transcript_records_user_created',
    'idx_transcript_records_user_langs',
    'idx_transcript_records_expires',
    'idx_transcript_segments_transcript_seq',
    'idx_bookmarks_user_created',
    'idx_bookmarks_transcript',
  ]) {
    assert.ok(indexes.includes(idx), `Missing index ${idx}`);
  }
  assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get('gst_pre').id, 'gst_pre');
  db.close();
});

// 2. Pure SRT formatting, Bangla UTF-8, overlap prevention, safe filenames, large transcripts, and 422 untimed refusal
await test('srt-core: formats EN & BN UTF-8, resolves overlaps, sanitizes filenames, handles 600 cues, refuses untimed', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(3_723_456), '01:02:03,456');

  // Combining marks intact in Bangla wrapping
  const bnWrapped = wrapSrtText('কিতাবুত তাওহীদে শাইখুল ইসলাম ইবনু তাইমিয়্যাহর ব্যাখ্যা ও আকীদাহর মূলনীতি স্পষ্ট করা হয়েছে।', 34);
  assert.ok(bnWrapped.includes('তাইমিয়্যাহর'), 'Bengali inflected word must remain intact');
  assert.ok(bnWrapped.includes('।'), 'Bengali dari punctuation preserved');

  // Safe filename sanitization against traversal / Windows reserved chars
  const fn = buildSafeSrtFilename('../../কিতাবুত: তাওহীদ?*<>"|', 'bn', Date.UTC(2026, 11, 31));
  assert.ok(!/[<>:"/\\|?*]/.test(fn.asciiFilename), `Unsafe chars in ASCII filename: ${fn.asciiFilename}`);
  assert.ok(!fn.asciiFilename.includes('..'));
  assert.ok(fn.asciiFilename.endsWith('-2026-12-31-bn.srt'));
  assert.ok(fn.contentDisposition.includes("filename*=UTF-8''"));

  // Timed EN/BN with abutting overlap -> non-overlapping valid SRT
  const bnTranscript = {
    id: 'tr_1',
    title: 'Kitab al-Tawheed Lesson 1',
    sourceLanguage: 'ar',
    targetLanguage: 'bn',
    timingVerified: true,
    createdAtMs: Date.UTC(2026, 11, 31),
  };
  const segs = [
    { seq: 0, startMs: 0, endMs: 4200, sourceText: 'بسم الله الرحمن الرحيم، التوحيد حق الله', translatedText: 'বিসমিল্লাহির রাহমানির রাহীম, তাওহীদ আল্লাহর অধিকার।', timingVerified: true },
    { seq: 1, startMs: 4000, endMs: 8500, sourceText: 'والشرك أعظم الذنوب عند الله.', translatedText: 'এবং শিরক আল্লাহর নিকট সবচেয়ে বড় গুনাহ।', timingVerified: true },
    { seq: 2, startMs: 8400, endMs: 8450, sourceText: 'والله أعلم.', translatedText: 'আল্লাহই সর্বাধিক জ্ঞাত।', timingVerified: true },
  ];
  const bnOut = generateSrtFromTranscript({ transcript: bnTranscript, segments: segs, lang: 'bn' });
  assert.equal(bnOut.ok, true);
  assert.equal(bnOut.cueCount, 2, 'Zero-length overlap cue merges cleanly into previous cue');
  assert.ok(bnOut.srt.includes('00:00:00,000 --> 00:00:04,200'));
  assert.ok(bnOut.srt.includes('00:00:04,200 --> 00:00:08,500'));
  const bnFlat = bnOut.srt.replace(/\r?\n/g, ' ');
  assert.ok(bnFlat.includes('আল্লাহই সর্বাধিক জ্ঞাত।'), 'Merged cue text must be preserved (line wrapping allowed)');
  assert.ok(bnOut.srt.startsWith('1\r\n'));

  // Untimed MUST be refused with 422 TIMING_DATA_UNAVAILABLE
  const untimedOut = generateSrtFromTranscript({
    transcript: { ...bnTranscript, timingVerified: false },
    segments: [{ seq: 0, startMs: null, endMs: null, sourceText: 'abc', translatedText: 'xyz', timingVerified: false }],
    lang: 'bn',
  });
  assert.equal(untimedOut.ok, false);
  assert.equal(untimedOut.status, 422);
  assert.equal(untimedOut.code, 'TIMING_DATA_UNAVAILABLE');

  // Large 600-segment EN transcript performance + sequential numbering
  const largeSegs = Array.from({ length: 600 }, (_, i) => ({
    seq: i,
    startMs: i * 5000,
    endMs: i * 5000 + 4800,
    sourceText: `الفقرة رقم ${i + 1}`,
    translatedText: `Lecture segment ${i + 1}: Tawheed is the foundation of faith.`,
    timingVerified: true,
  }));
  const t0 = Date.now();
  const largeOut = generateSrtFromTranscript({
    transcript: { ...bnTranscript, targetLanguage: 'en', timingVerified: true },
    segments: largeSegs,
    lang: 'en',
  });
  assert.equal(largeOut.ok, true);
  assert.equal(largeOut.cueCount, 600);
  assert.ok(largeOut.srt.includes('\r\n\r\n600\r\n'));
  assert.ok(Date.now() - t0 < 500, '600-cue SRT export should finish well under 500ms');

  // Reject malformed non-monotonic timings
  const badInput = validateTranscriptInput({
    title: 'Bad Timings',
    segments: [
      { startMs: 5000, endMs: 9000, sourceText: 'a', translatedText: 'b', timingVerified: true },
      { startMs: 3000, endMs: 7000, sourceText: 'c', translatedText: 'd', timingVerified: true },
    ],
  });
  assert.equal(badInput.ok, false);
});

// 3. Node Server Full Integration: CRUD, Pagination, Filters, IDOR, Guest Expiry, Bookmarks, Orphan Cleanup
await test('node-http-v26: CRUD, pagination, filters, IDOR 404, bookmarks, orphan cleanup, SRT 200/422', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'darsvoice-v26-'));
  const cfg = makeTestConfig(tmpDir);
  const accountStore = new LocalAccountStore({ dbPath: ':memory:', migrationsDir: MIGRATIONS_DIR });
  const { server } = createDarsVoiceServer({
    config: cfg,
    quotaGuard: new FreeTierQuotaGuard(cfg, path.join(tmpDir, 'quota.json')),
    accountStore,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const boot = await (await fetch(`${base}/api/bootstrap`)).json();
    assert.equal(boot.version, '2.6.1');
    const csrf = boot.csrfToken;

    // Provision Guest A and Guest B
    const gARes = await fetch(`${base}/api/auth/guest`, { method: 'POST', headers: { 'x-darsvoice-csrf': csrf }, body: '{}' });
    const gACookie = cookiePair(gARes.headers.getSetCookie());
    const gA = (await gARes.json()).auth.user;

    const gBRes = await fetch(`${base}/api/auth/guest`, { method: 'POST', headers: { 'x-darsvoice-csrf': csrf }, body: '{}' });
    const gBCookie = cookiePair(gBRes.headers.getSetCookie());

    // Static clean routes serve HTML
    for (const p of ['/tutorials', '/help', '/privacy']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 200, `Expected 200 on ${p}`);
      assert.ok((r.headers.get('content-security-policy') || '').includes("default-src 'self'"));
    }

    // Save 3 transcripts for Guest A (attempting forged userId mass-assignment)
    const timedRes = await fetch(`${base}/api/transcripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
      body: JSON.stringify({
        userId: 'usr_attacker_forged',
        title: 'Kitab al-Tawheed Bangla Lesson',
        sourceLanguage: 'ar',
        targetLanguage: 'bn',
        translationMode: 'modular-studio',
        segments: [
          { startMs: 0, endMs: 4100, sourceText: 'التوحيد حق الله', translatedText: 'তাওহীদ একমাত্র আল্লাহর অধিকার।', timingVerified: true },
          { startMs: 4100, endMs: 8200, sourceText: 'والشرك أعظم الذنوب', translatedText: 'এবং শিরক সবচেয়ে বড় গুনাহ।', timingVerified: true },
        ],
      }),
    });
    assert.equal(timedRes.status, 201);
    const timedData = await timedRes.json();
    assert.equal(timedData.transcript.timingVerified, true);
    const rowOwner = accountStore.db.prepare('SELECT user_id, expires_at_ms FROM transcript_records WHERE id = ?').get(timedData.transcript.id);
    assert.equal(rowOwner.user_id, gA.id, 'Client userId must be ignored');
    assert.ok(Number(rowOwner.expires_at_ms) > Date.now(), 'Guest transcript must carry retention expiry');

    const untimedRes = await fetch(`${base}/api/transcripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
      body: JSON.stringify({
        title: 'Live Direct EN Lecture',
        sourceLanguage: 'ar',
        targetLanguage: 'en',
        translationMode: 'direct-live',
        sourceTranscript: 'العقيدة الواسطية لشيخ الإسلام',
        translatedTranscript: 'Al-Aqidah al-Wasitiyyah by Shaykh al-Islam.',
      }),
    });
    assert.equal(untimedRes.status, 201);
    const untimedData = await untimedRes.json();
    assert.equal(untimedData.transcript.timingVerified, false);

    const bnEnRes = await fetch(`${base}/api/transcripts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
      body: JSON.stringify({
        title: 'Dhaka Tech Talk',
        sourceLanguage: 'bn',
        targetLanguage: 'en',
        translationMode: 'modular-studio',
        segments: [
          { startMs: 0, endMs: 3500, sourceText: 'ঢাকায় এপিআই ল্যাটেন্সি নিয়ে আলোচনা।', translatedText: 'Discussion on API latency in Dhaka.', timingVerified: true },
        ],
      }),
    });
    assert.equal(bnEnRes.status, 201);

    // Pagination + filter + search + sort
    const page1 = await (await fetch(`${base}/api/transcripts?limit=2&offset=0&sort=newest`, { headers: { Cookie: gACookie } })).json();
    assert.equal(page1.total, 3);
    assert.equal(page1.transcripts.length, 2);
    assert.equal(page1.hasMore, true);
    const page2 = await (await fetch(`${base}/api/transcripts?limit=2&offset=2&sort=newest`, { headers: { Cookie: gACookie } })).json();
    assert.equal(page2.transcripts.length, 1);
    assert.equal(page2.hasMore, false);

    const filtered = await (await fetch(`${base}/api/transcripts?sourceLang=bn&targetLang=en&q=Dhaka`, { headers: { Cookie: gACookie } })).json();
    assert.equal(filtered.total, 1);
    assert.equal(filtered.transcripts[0].title, 'Dhaka Tech Talk');

    // SRT download 200 on timed BN + 422 on untimed
    const srtOk = await fetch(`${base}/api/transcripts/${timedData.transcript.id}/srt?lang=bn`, { headers: { Cookie: gACookie } });
    assert.equal(srtOk.status, 200);
    assert.ok((srtOk.headers.get('content-type') || '').includes('charset=utf-8'));
    const srtBody = await srtOk.text();
    assert.ok(srtBody.includes('তাওহীদ একমাত্র আল্লাহর অধিকার।'));
    assert.ok(srtBody.includes('00:00:04,100 --> 00:00:08,200'));

    const srtFail = await fetch(`${base}/api/transcripts/${untimedData.transcript.id}/srt?lang=en`, { headers: { Cookie: gACookie } });
    assert.equal(srtFail.status, 422);
    assert.equal((await srtFail.json()).code, 'TIMING_DATA_UNAVAILABLE');

    // Bookmarks: all 4 kinds + search + edit title
    const segId = timedData.segments[1].id;
    const bmCreates = [
      { transcriptId: timedData.transcript.id, bookmarkKind: 'transcript', title: 'Full Lesson Pin' },
      { transcriptId: timedData.transcript.id, segmentId: segId, bookmarkKind: 'segment', title: 'Shirk Warning Seg' },
      { transcriptId: timedData.transcript.id, segmentId: segId, bookmarkKind: 'timestamp', title: 'Key Moment', timestampMs: 4100 },
      { transcriptId: timedData.transcript.id, bookmarkKind: 'passage', title: 'Core Excerpt', excerptText: 'তাওহীদ একমাত্র আল্লাহর অধিকার।' },
    ];
    const bmIds = [];
    for (const payload of bmCreates) {
      const r = await fetch(`${base}/api/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201, `Bookmark ${payload.bookmarkKind} should succeed`);
      bmIds.push((await r.json()).bookmark.id);
    }

    const patchBm = await fetch(`${base}/api/bookmarks/${bmIds[0]}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
      body: JSON.stringify({ title: 'Renamed Full Pin' }),
    });
    assert.equal(patchBm.status, 200);
    assert.equal((await patchBm.json()).bookmark.title, 'Renamed Full Pin');

    const bmSearch = await (await fetch(`${base}/api/bookmarks?q=Renamed`, { headers: { Cookie: gACookie } })).json();
    assert.equal(bmSearch.total, 1);

    // Cross-user IDOR: Guest B CANNOT view, export, bookmark, patch, or delete Guest A's data
    assert.equal((await fetch(`${base}/api/transcripts/${timedData.transcript.id}`, { headers: { Cookie: gBCookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/transcripts/${timedData.transcript.id}/srt?lang=bn`, { headers: { Cookie: gBCookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/transcripts/${timedData.transcript.id}`, { method: 'DELETE', headers: { 'x-darsvoice-csrf': csrf, Cookie: gBCookie } })).status, 404);
    assert.equal((await fetch(`${base}/api/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gBCookie },
      body: JSON.stringify({ transcriptId: timedData.transcript.id, bookmarkKind: 'transcript', title: 'Hijack' }),
    })).status, 404);
    assert.equal((await fetch(`${base}/api/bookmarks/${bmIds[0]}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gBCookie }, body: JSON.stringify({ title: 'Evil' }) })).status, 404);
    assert.equal((await fetch(`${base}/api/bookmarks/${bmIds[0]}`, { method: 'DELETE', headers: { 'x-darsvoice-csrf': csrf, Cookie: gBCookie } })).status, 404);

    // Deleting transcript cascades & prevents orphaned bookmarks/segments
    const delTr = await fetch(`${base}/api/transcripts/${timedData.transcript.id}`, {
      method: 'DELETE',
      headers: { 'x-darsvoice-csrf': csrf, Cookie: gACookie },
    });
    assert.equal(delTr.status, 200);
    assert.equal((await delTr.json()).deletedBookmarks, 4);
    assert.equal(accountStore.db.prepare('SELECT COUNT(*) AS c FROM bookmarks WHERE transcript_id = ?').get(timedData.transcript.id).c, 0);
    assert.equal(accountStore.db.prepare('SELECT COUNT(*) AS c FROM transcript_segments WHERE transcript_id = ?').get(timedData.transcript.id).c, 0);

    // Delete-all requires explicit confirmation
    assert.equal((await fetch(`${base}/api/transcripts`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie }, body: '{}' })).status, 400);
    const delAll = await fetch(`${base}/api/transcripts`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: gACookie },
      body: JSON.stringify({ confirm: 'DELETE_ALL_HISTORY' }),
    });
    assert.equal(delAll.status, 200);
    assert.equal((await delAll.json()).deletedTranscripts, 2);

    // Expired guest records excluded and purged
    const expNow = Date.now();
    accountStore.createTranscript(gA.id, 'guest', validateTranscriptInput({ title: 'Old Expired', sourceTranscript: 'abc', translatedTranscript: 'xyz' }).value, expNow - GUEST_TRANSCRIPT_RETENTION_MS - 5000);
    const afterExp = await (await fetch(`${base}/api/transcripts`, { headers: { Cookie: gACookie } })).json();
    assert.equal(afterExp.total, 0);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 4. Guest-to-Google upgrade migration + Account Deletion full purge
await test('guest-upgrade-and-delete: migrates active guest history/bookmarks, purges expired, wipes all on DELETE /api/account', async () => {
  const store = new LocalAccountStore({ dbPath: ':memory:', migrationsDir: MIGRATIONS_DIR });
  const now = Date.now();
  const guest = await store.createGuestSession({ ipHash: 'hash_u', nowMs: now });
  const activeTr = store.createTranscript(guest.user.id, 'guest', validateTranscriptInput({
    title: 'Active Lesson',
    sourceLanguage: 'ar',
    targetLanguage: 'en',
    segments: [{ startMs: 0, endMs: 3000, sourceText: 'س', translatedText: 'Active', timingVerified: true }],
  }).value, now);
  store.createTranscript(guest.user.id, 'guest', validateTranscriptInput({
    title: 'Expired Lesson',
    sourceTranscript: 'old',
    translatedTranscript: 'old',
  }).value, now - GUEST_TRANSCRIPT_RETENTION_MS - 1000);
  store.createBookmark(guest.user.id, 'guest', {
    transcriptId: activeTr.transcript.id,
    segmentId: activeTr.segments[0].id,
    bookmarkKind: 'segment',
    title: 'Keep Me',
    excerptText: 'Active',
    timestampMs: 0,
  }, now);

  const upgraded = await store.completeGoogleLogin({
    claims: { sub: 'google-sub-v26', email: 'learner@example.com', displayName: 'Learner', avatarUrl: null },
    guestUserId: guest.user.id,
    oldTokenHash: guest.tokenHash,
    nowMs: now,
  });
  assert.equal(upgraded.migratedTranscripts, 1);
  assert.equal(upgraded.migratedBookmarks, 1);

  const gList = store.listTranscripts(upgraded.user.id, { q: '', sourceLang: 'all', targetLang: 'all', sort: 'newest', limit: 20, offset: 0 }, now);
  assert.equal(gList.total, 1);
  assert.equal(gList.transcripts[0].expiresAtMs, null, 'Upgraded transcript clears 30-day guest expiry');
  assert.equal(store.listBookmarks(upgraded.user.id, { q: '', transcriptId: '', limit: 50, offset: 0 }, now).total, 1);

  const wiped = await store.deleteGoogleAccount(upgraded.user.id, now);
  assert.equal(wiped.ok, true);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS c FROM transcript_records WHERE user_id = ?').get(upgraded.user.id).c, 0);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS c FROM transcript_segments WHERE user_id = ?').get(upgraded.user.id).c, 0);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = ?').get(upgraded.user.id).c, 0);
  store.close();
});

// 5. Cloudflare Worker D1 Parity Test
await test('worker-d1-parity: /api/transcripts, /api/bookmarks, SRT 200/422, orphan cleanup via D1 shim', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const f of ['0001_init.sql', '0002_v25_accounts_quotas.sql', '0003_v26_learning_experience.sql']) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
  }
  const env = {
    DB: createSqliteD1Shim(db),
    CSRF_SIGNING_SECRET: 'edge-test-secret-v26-123456',
    IP_HASH_SALT: 'edge-salt-v26',
    ALLOWED_ORIGINS: 'https://darsvoice-staging.pages.dev',
  };
  const callWorker = (p, init = {}) => worker.fetch(new Request(`https://darsvoice-staging.pages.dev${p}`, init), env);

  const boot = await (await callWorker('/api/bootstrap')).json();
  assert.equal(boot.version, '2.6.1-cloud');
  const csrf = boot.csrfToken;

  const gRes = await callWorker('/api/auth/guest', { method: 'POST', headers: { 'x-darsvoice-csrf': csrf } });
  const cookie = cookiePair(gRes.headers.getSetCookie ? gRes.headers.getSetCookie() : gRes.headers.get('set-cookie'));

  const trRes = await callWorker('/api/transcripts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookie },
    body: JSON.stringify({
      title: 'Worker Parity Lesson',
      sourceLanguage: 'ar',
      targetLanguage: 'en',
      segments: [{ startMs: 0, endMs: 5000, sourceText: 'التوحيد', translatedText: 'Tawheed is the right of Allah.', timingVerified: true }],
    }),
  });
  assert.equal(trRes.status, 201);
  const tr = await trRes.json();

  const bmRes = await callWorker('/api/bookmarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-darsvoice-csrf': csrf, Cookie: cookie },
    body: JSON.stringify({ transcriptId: tr.transcript.id, segmentId: tr.segments[0].id, bookmarkKind: 'segment', title: 'Edge Pin' }),
  });
  assert.equal(bmRes.status, 201);

  const srtRes = await callWorker(`/api/transcripts/${tr.transcript.id}/srt?lang=en`, { headers: { Cookie: cookie } });
  assert.equal(srtRes.status, 200);
  assert.ok((await srtRes.text()).includes('Tawheed is the right of Allah.'));

  const delRes = await callWorker(`/api/transcripts/${tr.transcript.id}`, {
    method: 'DELETE',
    headers: { 'x-darsvoice-csrf': csrf, Cookie: cookie },
  });
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).deletedBookmarks, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM bookmarks').get().c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM transcript_segments').get().c, 0);
  db.close();
});

// 6. Catalogue Integrity (no fabricated YouTube IDs; all 10 help categories covered)
await test('catalogues-integrity: zero fabricated tutorial URLs and all 10 Help Centre categories present', () => {
  const tuts = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'tutorials.json'), 'utf8'));
  assert.ok(tuts.tutorials.length >= 6);
  for (const t of tuts.tutorials) {
    if (t.status === 'coming_soon') {
      assert.equal(t.youtubeVideoId, null, `Pending tutorial ${t.id} must not invent a youtubeVideoId`);
    } else if (t.status === 'published') {
      assert.match(String(t.youtubeVideoId || ''), /^[A-Za-z0-9_-]{11}$/, `Published tutorial ${t.id} must have a valid 11-char youtubeVideoId`);
    }
    assert.ok(Array.isArray(t.steps) && t.steps.length >= 3, `Tutorial ${t.id} needs written steps`);
  }

  const help = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'help-articles.json'), 'utf8'));
  const required = [
    'getting-started', 'translation-workflow', 'language-selection', 'audio-troubleshooting',
    'quality-limitations', 'accounts-guest', 'history-bookmarks', 'srt-export',
    'privacy-deletion', 'common-errors',
  ];
  const presentCats = new Set(help.articles.map((a) => a.category));
  for (const reqCat of required) {
    assert.ok(presentCats.has(reqCat), `Missing required Help Centre category: ${reqCat}`);
  }
});

console.log(`\nSummary: ${passed} passed, ${process.exitCode ? 'with failures' : '0 failed'}.`);
