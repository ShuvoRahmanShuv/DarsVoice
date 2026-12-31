/**
 * DarsVoice v2.5 — Local Account, Session, Saved Work Sessions & Per-User Quota Store.
 *
 * Uses Node 24's built-in `node:sqlite` (`DatabaseSync`) — zero external dependencies!
 * Applies the exact Cloudflare D1 SQL migrations (`worker/migrations/0001_init.sql` and
 * `0002_v25_accounts_quotas.sql`) for strict local <-> edge schema parity.
 *
 * Security invariants:
 *   - Plaintext session tokens & OAuth states are NEVER persisted (SHA-256 hex hashes only).
 *   - All SQL queries use strict parameterized bindings (zero string interpolation).
 *   - Guest-to-Google upgrade merges saved work sessions & sums daily usage atomically so
 *     signing in can NEVER reset quota.
 *   - Clearing guest cookies cannot reset guest daily quota because `ip_daily_usage` tracks
 *     guest usage per salted IP hash.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  formatPublicUser,
  formatWorkSession,
  randomBase64Url,
  sha256Base64Url,
  sha256Hex,
} from '../worker/src/auth-crypto.mjs';
import {
  GUEST_TRANSCRIPT_RETENTION_MS,
  bookmarkLimitForRole,
  escapeLikePattern,
  formatBookmark,
  formatTranscriptDetailRecord,
  formatTranscriptSegment,
  formatTranscriptSummary,
  transcriptLimitForRole,
} from '../worker/src/learning-core.mjs';

export const DEFAULT_GUEST_SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
export const DEFAULT_GOOGLE_SESSION_TTL_MS = 14 * 24 * 3600 * 1000;
export const DEFAULT_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const MAX_SAVED_WORK_SESSIONS = 50;

export function todayUtcStr(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class LocalAccountStore {
  constructor({ dbPath, migrationsDir }) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this._applyMigrations(migrationsDir);
  }

  _applyMigrations(migrationsDir) {
    for (const fname of [
      '0001_init.sql',
      '0002_v25_accounts_quotas.sql',
      '0003_v26_learning_experience.sql',
    ]) {
      const fullPath = path.join(migrationsDir, fname);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Missing required migration file: ${fullPath}`);
      }
      this.db.exec(fs.readFileSync(fullPath, 'utf8'));
    }
  }

  _inTx(fn) {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try { this.db.exec('ROLLBACK;'); } catch {}
      throw err;
    }
  }

  async resolveSession(rawToken, nowMs = Date.now()) {
    if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 16 || rawToken.length > 256) {
      return null;
    }
    const tokenHash = await sha256Hex(rawToken);
    const row = this.db.prepare(
      `SELECT s.token_hash, s.user_id, s.kind, s.expires_at_ms, s.revoked_at_ms,
              u.id, u.google_sub, u.email, u.email_verified, u.display_name, u.avatar_url, u.role, u.created_at_ms, u.updated_at_ms
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    ).get(tokenHash);
    if (!row) return null;
    if (row.revoked_at_ms !== null || Number(row.expires_at_ms) <= nowMs) {
      return null;
    }
    this.db.prepare('UPDATE auth_sessions SET last_seen_at_ms = ? WHERE token_hash = ?').run(nowMs, tokenHash);
    return {
      tokenHash,
      sessionKind: row.kind,
      expiresAtMs: Number(row.expires_at_ms),
      user: formatPublicUser(row),
      rawUser: row,
    };
  }

  async createGuestSession({ ipHash = null, ttlMs = DEFAULT_GUEST_SESSION_TTL_MS, nowMs = Date.now() } = {}) {
    const userId = `gst_${randomBase64Url(18)}`;
    const rawToken = randomBase64Url(32);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAtMs = nowMs + ttlMs;

    this._inTx(() => {
      this.db.prepare(
        `INSERT INTO users (id, google_sub, email, email_verified, display_name, avatar_url, role, created_at_ms, updated_at_ms)
         VALUES (?, NULL, NULL, 0, 'Guest', NULL, 'guest', ?, ?)`
      ).run(userId, nowMs, nowMs);
      this.db.prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, revoked_at_ms, created_at_ms, last_seen_at_ms, ip_hash)
         VALUES (?, ?, 'guest', ?, NULL, ?, ?, ?)`
      ).run(tokenHash, userId, expiresAtMs, nowMs, nowMs, ipHash);
    });

    const userRow = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return {
      rawToken,
      tokenHash,
      expiresAtMs,
      user: formatPublicUser(userRow),
    };
  }

  async createOAuthState({
    guestUserId = null,
    returnTo = '/dars-room',
    redirectUri,
    ttlMs = DEFAULT_OAUTH_STATE_TTL_MS,
    nowMs = Date.now(),
  }) {
    const state = randomBase64Url(24);
    const stateHash = await sha256Hex(state);
    const nonce = randomBase64Url(24);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const expiresAtMs = nowMs + ttlMs;

    this.db.prepare('DELETE FROM oauth_states WHERE expires_at_ms <= ?').run(nowMs);
    this.db.prepare(
      `INSERT INTO oauth_states (state_hash, nonce, code_verifier, guest_user_id, return_to, redirect_uri, expires_at_ms, used_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(stateHash, nonce, codeVerifier, guestUserId, returnTo, redirectUri, expiresAtMs);

    return { state, nonce, codeVerifier, codeChallenge, expiresAtMs };
  }

  async consumeOAuthState(rawState, nowMs = Date.now()) {
    if (!rawState || typeof rawState !== 'string' || rawState.length < 16) return null;
    const stateHash = await sha256Hex(rawState);
    return this._inTx(() => {
      const row = this.db.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').get(stateHash);
      if (!row || row.used_at_ms !== null || Number(row.expires_at_ms) <= nowMs) {
        return null;
      }
      const changed = this.db.prepare(
        'UPDATE oauth_states SET used_at_ms = ? WHERE state_hash = ? AND used_at_ms IS NULL'
      ).run(nowMs, stateHash).changes;
      if (changed !== 1) return null;
      return {
        nonce: row.nonce,
        codeVerifier: row.code_verifier,
        guestUserId: row.guest_user_id || null,
        returnTo: row.return_to || '/dars-room',
        redirectUri: row.redirect_uri,
      };
    });
  }

  async completeGoogleLogin({
    claims,
    guestUserId = null,
    oldTokenHash = null,
    ipHash = null,
    sessionTtlMs = DEFAULT_GOOGLE_SESSION_TTL_MS,
    nowMs = Date.now(),
  }) {
    const newRawToken = randomBase64Url(32);
    const newTokenHash = await sha256Hex(newRawToken);
    const expiresAtMs = nowMs + sessionTtlMs;
    const dateUtc = todayUtcStr(nowMs);

    const outcome = this._inTx(() => {
      let existing = this.db.prepare('SELECT * FROM users WHERE google_sub = ?').get(claims.sub);
      let userId;
      let isNewUser = false;
      if (existing) {
        userId = existing.id;
        this.db.prepare(
          `UPDATE users
              SET email = ?, email_verified = 1, display_name = ?, avatar_url = ?, updated_at_ms = ?
            WHERE id = ?`
        ).run(claims.email, claims.displayName, claims.avatarUrl, nowMs, userId);
      } else {
        userId = `usr_${randomBase64Url(18)}`;
        isNewUser = true;
        this.db.prepare(
          `INSERT INTO users (id, google_sub, email, email_verified, display_name, avatar_url, role, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, 1, ?, ?, 'google', ?, ?)`
        ).run(userId, claims.sub, claims.email, claims.displayName, claims.avatarUrl, nowMs, nowMs);
      }

      // Session fixation defense: always revoke any pre-login token hash
      if (oldTokenHash) {
        this.db.prepare('UPDATE auth_sessions SET revoked_at_ms = ? WHERE token_hash = ? AND revoked_at_ms IS NULL').run(nowMs, oldTokenHash);
      }

      // Safe guest-to-Google upgrade (atomic, idempotent, zero quota reset!)
      let migratedSessions = 0;
      let migratedTranscripts = 0;
      let migratedBookmarks = 0;
      let linkedGuest = false;
      if (guestUserId && guestUserId !== userId) {
        const guestRow = this.db.prepare("SELECT id, role FROM users WHERE id = ? AND role = 'guest'").get(guestUserId);
        const alreadyLinked = this.db.prepare('SELECT google_user_id FROM account_links WHERE guest_user_id = ?').get(guestUserId);
        if (guestRow && !alreadyLinked) {
          this.db.prepare(
            'INSERT INTO account_links (guest_user_id, google_user_id, linked_at_ms) VALUES (?, ?, ?)'
          ).run(guestUserId, userId, nowMs);
          linkedGuest = true;

          // Migrate non-duplicate saved work sessions
          const existingKeys = new Set(
            this.db.prepare('SELECT video_id, title, translation_mode FROM saved_work_sessions WHERE user_id = ?')
              .all(userId)
              .map((r) => `${r.video_id || ''}|${r.title}|${r.translation_mode}`)
          );
          const guestWorks = this.db.prepare('SELECT * FROM saved_work_sessions WHERE user_id = ? ORDER BY updated_at_ms DESC').all(guestUserId);
          for (const gw of guestWorks) {
            const key = `${gw.video_id || ''}|${gw.title}|${gw.translation_mode}`;
            if (existingKeys.has(key)) {
              this.db.prepare('DELETE FROM saved_work_sessions WHERE id = ? AND user_id = ?').run(gw.id, guestUserId);
            } else {
              this.db.prepare('UPDATE saved_work_sessions SET user_id = ?, updated_at_ms = ? WHERE id = ? AND user_id = ?')
                .run(userId, nowMs, gw.id, guestUserId);
              existingKeys.add(key);
              migratedSessions += 1;
            }
          }

          // Prune expired guest transcripts before migrating active history & bookmarks
          this.db.prepare(
            `DELETE FROM bookmarks
              WHERE user_id = ?
                AND transcript_id IN (
                  SELECT id FROM transcript_records
                   WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
                )`
          ).run(guestUserId, guestUserId, nowMs);
          this.db.prepare(
            `DELETE FROM transcript_segments
              WHERE user_id = ?
                AND transcript_id IN (
                  SELECT id FROM transcript_records
                   WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
                )`
          ).run(guestUserId, guestUserId, nowMs);
          this.db.prepare(
            'DELETE FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?'
          ).run(guestUserId, nowMs);

          // Transfer remaining guest transcripts, segments & bookmarks (clearing guest expiry)
          migratedTranscripts = this.db.prepare(
            'UPDATE transcript_records SET user_id = ?, expires_at_ms = NULL, updated_at_ms = ? WHERE user_id = ?'
          ).run(userId, nowMs, guestUserId).changes;
          this.db.prepare('UPDATE transcript_segments SET user_id = ? WHERE user_id = ?').run(userId, guestUserId);
          migratedBookmarks = this.db.prepare(
            'UPDATE bookmarks SET user_id = ?, updated_at_ms = ? WHERE user_id = ?'
          ).run(userId, nowMs, guestUserId).changes;

          // Merge today's daily usage so upgrading never resets quota
          const gUsage = this.db.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').get(guestUserId, dateUtc);
          if (gUsage) {
            this.db.prepare(
              `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
               VALUES (?, ?, ?, ?, ?, ?, 0, ?)
               ON CONFLICT(user_id, date_utc) DO UPDATE SET
                 sessions_started = sessions_started + excluded.sessions_started,
                 total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds,
                 modular_chunks = modular_chunks + excluded.modular_chunks,
                 tts_previews = tts_previews + excluded.tts_previews,
                 updated_at_ms = excluded.updated_at_ms`
            ).run(
              userId,
              dateUtc,
              Number(gUsage.sessions_started || 0),
              Number(gUsage.total_audio_seconds || 0),
              Number(gUsage.modular_chunks || 0),
              Number(gUsage.tts_previews || 0),
              nowMs
            );
            this.db.prepare('DELETE FROM user_daily_usage WHERE user_id = ?').run(guestUserId);
          }

          // Revoke all old guest sessions
          this.db.prepare('UPDATE auth_sessions SET revoked_at_ms = ? WHERE user_id = ? AND revoked_at_ms IS NULL').run(nowMs, guestUserId);
        }
      }

      // Mint fresh authenticated session
      this.db.prepare(
        `INSERT INTO auth_sessions (token_hash, user_id, kind, expires_at_ms, revoked_at_ms, created_at_ms, last_seen_at_ms, ip_hash)
         VALUES (?, ?, 'google', ?, NULL, ?, ?, ?)`
      ).run(newTokenHash, userId, expiresAtMs, nowMs, nowMs, ipHash);

      const userRow = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      return {
        user: formatPublicUser(userRow),
        isNewUser,
        linkedGuest,
        migratedSessions,
        migratedTranscripts,
        migratedBookmarks,
      };
    });

    return {
      rawToken: newRawToken,
      tokenHash: newTokenHash,
      expiresAtMs,
      ...outcome,
    };
  }

  async revokeSession(rawToken, nowMs = Date.now()) {
    if (!rawToken || typeof rawToken !== 'string') return false;
    const tokenHash = await sha256Hex(rawToken);
    const info = this.db.prepare(
      'UPDATE auth_sessions SET revoked_at_ms = ? WHERE token_hash = ? AND revoked_at_ms IS NULL'
    ).run(nowMs, tokenHash);
    return info.changes > 0;
  }

  async deleteGoogleAccount(userId, nowMs = Date.now()) {
    const anonKey = `deleted:${(await sha256Hex(userId)).slice(0, 24)}`;
    const dateUtc = todayUtcStr(nowMs);
    return this._inTx(() => {
      const user = this.db.prepare("SELECT id, role FROM users WHERE id = ? AND role = 'google'").get(userId);
      if (!user) return { ok: false, reason: 'NOT_FOUND' };

      // Preserve today's anonymous anti-abuse usage counter before deleting user data
      const usage = this.db.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').get(userId, dateUtc);
      if (usage) {
        this.db.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)
           ON CONFLICT(user_id, date_utc) DO UPDATE SET
             sessions_started = sessions_started + excluded.sessions_started,
             total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds,
             modular_chunks = modular_chunks + excluded.modular_chunks,
             tts_previews = tts_previews + excluded.tts_previews,
             updated_at_ms = excluded.updated_at_ms`
        ).run(
          anonKey,
          dateUtc,
          Number(usage.sessions_started || 0),
          Number(usage.total_audio_seconds || 0),
          Number(usage.modular_chunks || 0),
          Number(usage.tts_previews || 0),
          nowMs
        );
      }

      this.db.prepare('DELETE FROM bookmarks WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM transcript_segments WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM transcript_records WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM user_daily_usage WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM quota_idempotency WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM account_links WHERE google_user_id = ?').run(userId);
      this.db.prepare('DELETE FROM saved_work_sessions WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      return { ok: true, anonymizedQuotaKey: anonKey };
    });
  }

  // ===== Saved Work Sessions CRUD (strict user_id ownership!) =====

  listWorkSessions(userId) {
    return this.db.prepare(
      'SELECT * FROM saved_work_sessions WHERE user_id = ? ORDER BY updated_at_ms DESC LIMIT ?'
    ).all(userId, MAX_SAVED_WORK_SESSIONS).map(formatWorkSession);
  }

  createWorkSession(userId, input, { maxSessions = MAX_SAVED_WORK_SESSIONS, nowMs = Date.now() } = {}) {
    return this._inTx(() => {
      const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM saved_work_sessions WHERE user_id = ?').get(userId);
      if (Number(countRow?.cnt || 0) >= maxSessions) {
        return { ok: false, code: 'WORK_SESSION_LIMIT', error: `Saved session limit (${maxSessions}) reached. Delete an older session first.` };
      }
      const id = `ws_${randomBase64Url(12)}`;
      this.db.prepare(
        `INSERT INTO saved_work_sessions (id, user_id, title, video_id, source_url, source_language, target_language, translation_mode, voice_id, active_book_id, speed, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        userId,
        input.title,
        input.videoId,
        input.sourceUrl,
        input.sourceLanguage,
        input.targetLanguage,
        input.translationMode,
        input.voiceId,
        input.activeBookId,
        input.speed,
        nowMs,
        nowMs
      );
      const row = this.db.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').get(id, userId);
      return { ok: true, session: formatWorkSession(row) };
    });
  }

  updateWorkSession(userId, sessionId, patch, nowMs = Date.now()) {
    return this._inTx(() => {
      const existing = this.db.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId);
      if (!existing) return null;
      const merged = {
        title: patch.title !== undefined ? patch.title : existing.title,
        video_id: patch.videoId !== undefined ? patch.videoId : existing.video_id,
        source_url: patch.sourceUrl !== undefined ? patch.sourceUrl : existing.source_url,
        source_language: patch.sourceLanguage !== undefined ? patch.sourceLanguage : existing.source_language,
        target_language: patch.targetLanguage !== undefined ? patch.targetLanguage : existing.target_language,
        translation_mode: patch.translationMode !== undefined ? patch.translationMode : existing.translation_mode,
        voice_id: patch.voiceId !== undefined ? patch.voiceId : existing.voice_id,
        active_book_id: patch.activeBookId !== undefined ? patch.activeBookId : existing.active_book_id,
        speed: patch.speed !== undefined ? patch.speed : existing.speed,
      };
      this.db.prepare(
        `UPDATE saved_work_sessions
            SET title = ?, video_id = ?, source_url = ?, source_language = ?, target_language = ?,
                translation_mode = ?, voice_id = ?, active_book_id = ?, speed = ?, updated_at_ms = ?
          WHERE id = ? AND user_id = ?`
      ).run(
        merged.title, merged.video_id, merged.source_url, merged.source_language, merged.target_language,
        merged.translation_mode, merged.voice_id, merged.active_book_id, merged.speed, nowMs,
        sessionId, userId
      );
      const updated = this.db.prepare('SELECT * FROM saved_work_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId);
      return formatWorkSession(updated);
    });
  }

  deleteWorkSession(userId, sessionId) {
    const info = this.db.prepare('DELETE FROM saved_work_sessions WHERE id = ? AND user_id = ?').run(sessionId, userId);
    return info.changes > 0;
  }

  // ===== v2.6 Transcript History & Bookmarks (strict user_id ownership & zero orphans!) =====

  purgeExpiredGuestTranscripts(userId, nowMs = Date.now()) {
    return this._inTx(() => {
      const delBm = this.db.prepare(
        `DELETE FROM bookmarks
          WHERE user_id = ?
            AND transcript_id IN (
              SELECT id FROM transcript_records
               WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
            )`
      ).run(userId, userId, nowMs).changes;
      this.db.prepare(
        `DELETE FROM transcript_segments
          WHERE user_id = ?
            AND transcript_id IN (
              SELECT id FROM transcript_records
               WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
            )`
      ).run(userId, userId, nowMs);
      const delTr = this.db.prepare(
        'DELETE FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?'
      ).run(userId, nowMs).changes;
      return { deletedTranscripts: delTr, deletedBookmarks: delBm };
    });
  }

  listTranscripts(userId, query, nowMs = Date.now()) {
    this.purgeExpiredGuestTranscripts(userId, nowMs);
    const clauses = ['user_id = ?', '(expires_at_ms IS NULL OR expires_at_ms > ?)'];
    const params = [userId, nowMs];

    if (query.sourceLang && query.sourceLang !== 'all') {
      clauses.push('source_language = ?');
      params.push(query.sourceLang);
    }
    if (query.targetLang && query.targetLang !== 'all') {
      clauses.push('target_language = ?');
      params.push(query.targetLang);
    }
    if (query.q) {
      const pat = `%${escapeLikePattern(query.q)}%`;
      clauses.push("(title LIKE ? ESCAPE '\\' OR source_transcript LIKE ? ESCAPE '\\' OR translated_transcript LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }

    const whereSql = clauses.join(' AND ');
    const orderSql = query.sort === 'oldest' ? 'ASC' : 'DESC';
    const totalRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM transcript_records WHERE ${whereSql}`).get(...params);
    const total = Number(totalRow?.cnt || 0);
    const rows = this.db.prepare(
      `SELECT id, user_id, work_session_id, title, video_id, source_url, source_language, target_language,
              translation_mode, source_transcript, translated_transcript, segment_count, timing_verified,
              duration_ms, created_at_ms, updated_at_ms, expires_at_ms
         FROM transcript_records
        WHERE ${whereSql}
        ORDER BY created_at_ms ${orderSql}, id ${orderSql}
        LIMIT ? OFFSET ?`
    ).all(...params, query.limit, query.offset);

    return {
      transcripts: rows.map(formatTranscriptSummary),
      total,
      limit: query.limit,
      offset: query.offset,
      hasMore: query.offset + rows.length < total,
    };
  }

  createTranscript(userId, role, input, nowMs = Date.now()) {
    const maxRecords = transcriptLimitForRole(role);
    const expiresAtMs = role === 'google' ? null : nowMs + GUEST_TRANSCRIPT_RETENTION_MS;
    return this._inTx(() => {
      this.db.prepare(
        `DELETE FROM bookmarks
          WHERE user_id = ?
            AND transcript_id IN (
              SELECT id FROM transcript_records
               WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
            )`
      ).run(userId, userId, nowMs);
      this.db.prepare(
        `DELETE FROM transcript_segments
          WHERE user_id = ?
            AND transcript_id IN (
              SELECT id FROM transcript_records
               WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?
            )`
      ).run(userId, userId, nowMs);
      this.db.prepare(
        'DELETE FROM transcript_records WHERE user_id = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?'
      ).run(userId, nowMs);

      const cntRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM transcript_records WHERE user_id = ?').get(userId);
      if (Number(cntRow?.cnt || 0) >= maxRecords) {
        return {
          ok: false,
          code: 'TRANSCRIPT_LIMIT',
          error: `Saved transcript limit (${maxRecords}) reached for your ${role === 'google' ? 'Google' : 'Guest'} tier. Delete older history first.`,
        };
      }

      const id = `tr_${randomBase64Url(12)}`;
      this.db.prepare(
        `INSERT INTO transcript_records (
           id, user_id, work_session_id, title, video_id, source_url, source_language, target_language,
           translation_mode, source_transcript, translated_transcript, segment_count, timing_verified,
           duration_ms, created_at_ms, updated_at_ms, expires_at_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        userId,
        input.workSessionId,
        input.title,
        input.videoId,
        input.sourceUrl,
        input.sourceLanguage,
        input.targetLanguage,
        input.translationMode,
        input.sourceTranscript,
        input.translatedTranscript,
        input.segmentCount,
        input.timingVerified ? 1 : 0,
        input.durationMs,
        nowMs,
        nowMs,
        expiresAtMs
      );

      const segStmt = this.db.prepare(
        `INSERT INTO transcript_segments (id, transcript_id, user_id, seq, start_ms, end_ms, source_text, translated_text, timing_verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const seg of input.segments) {
        const segId = `sg_${randomBase64Url(12)}`;
        segStmt.run(
          segId,
          id,
          userId,
          seg.seq,
          seg.startMs,
          seg.endMs,
          seg.sourceText,
          seg.translatedText,
          seg.timingVerified ? 1 : 0
        );
      }

      const row = this.db.prepare('SELECT * FROM transcript_records WHERE id = ? AND user_id = ?').get(id, userId);
      const segRows = this.db.prepare('SELECT * FROM transcript_segments WHERE transcript_id = ? AND user_id = ? ORDER BY seq ASC').all(id, userId);
      return {
        ok: true,
        transcript: formatTranscriptDetailRecord(row),
        segments: segRows.map(formatTranscriptSegment),
      };
    });
  }

  getTranscriptDetail(userId, transcriptId, nowMs = Date.now()) {
    const row = this.db.prepare(
      'SELECT * FROM transcript_records WHERE id = ? AND user_id = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)'
    ).get(transcriptId, userId, nowMs);
    if (!row) return null;
    const segRows = this.db.prepare(
      'SELECT * FROM transcript_segments WHERE transcript_id = ? AND user_id = ? ORDER BY seq ASC'
    ).all(transcriptId, userId);
    const bmRows = this.db.prepare(
      `SELECT b.*, t.title AS transcript_title
         FROM bookmarks b
         JOIN transcript_records t ON t.id = b.transcript_id
        WHERE b.transcript_id = ? AND b.user_id = ?
        ORDER BY b.created_at_ms DESC`
    ).all(transcriptId, userId);
    return {
      transcript: formatTranscriptDetailRecord(row),
      segments: segRows.map(formatTranscriptSegment),
      bookmarks: bmRows.map(formatBookmark),
    };
  }

  deleteTranscript(userId, transcriptId) {
    return this._inTx(() => {
      const existing = this.db.prepare('SELECT id FROM transcript_records WHERE id = ? AND user_id = ?').get(transcriptId, userId);
      if (!existing) return { ok: false, deletedBookmarks: 0 };
      const deletedBookmarks = this.db.prepare('DELETE FROM bookmarks WHERE transcript_id = ? AND user_id = ?').run(transcriptId, userId).changes;
      this.db.prepare('DELETE FROM transcript_segments WHERE transcript_id = ? AND user_id = ?').run(transcriptId, userId);
      this.db.prepare('DELETE FROM transcript_records WHERE id = ? AND user_id = ?').run(transcriptId, userId);
      return { ok: true, deletedBookmarks };
    });
  }

  deleteAllTranscripts(userId) {
    return this._inTx(() => {
      const deletedBookmarks = this.db.prepare('DELETE FROM bookmarks WHERE user_id = ?').run(userId).changes;
      this.db.prepare('DELETE FROM transcript_segments WHERE user_id = ?').run(userId);
      const deletedTranscripts = this.db.prepare('DELETE FROM transcript_records WHERE user_id = ?').run(userId).changes;
      return { deletedTranscripts, deletedBookmarks };
    });
  }

  listBookmarks(userId, query, nowMs = Date.now()) {
    this.purgeExpiredGuestTranscripts(userId, nowMs);
    const clauses = ['b.user_id = ?', '(t.expires_at_ms IS NULL OR t.expires_at_ms > ?)'];
    const params = [userId, nowMs];
    if (query.transcriptId) {
      clauses.push('b.transcript_id = ?');
      params.push(query.transcriptId);
    }
    if (query.q) {
      const pat = `%${escapeLikePattern(query.q)}%`;
      clauses.push("(b.title LIKE ? ESCAPE '\\' OR COALESCE(b.excerpt_text,'') LIKE ? ESCAPE '\\' OR t.title LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    const whereSql = clauses.join(' AND ');
    const totalRow = this.db.prepare(
      `SELECT COUNT(*) AS cnt
         FROM bookmarks b
         JOIN transcript_records t ON t.id = b.transcript_id
        WHERE ${whereSql}`
    ).get(...params);
    const total = Number(totalRow?.cnt || 0);
    const rows = this.db.prepare(
      `SELECT b.*, t.title AS transcript_title
         FROM bookmarks b
         JOIN transcript_records t ON t.id = b.transcript_id
        WHERE ${whereSql}
        ORDER BY b.created_at_ms DESC, b.id DESC
        LIMIT ? OFFSET ?`
    ).all(...params, query.limit, query.offset);

    return {
      bookmarks: rows.map(formatBookmark),
      total,
      limit: query.limit,
      offset: query.offset,
      hasMore: query.offset + rows.length < total,
    };
  }

  createBookmark(userId, role, input, nowMs = Date.now()) {
    const maxBookmarks = bookmarkLimitForRole(role);
    return this._inTx(() => {
      const parent = this.db.prepare(
        'SELECT id, title, work_session_id FROM transcript_records WHERE id = ? AND user_id = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)'
      ).get(input.transcriptId, userId, nowMs);
      if (!parent) {
        return { ok: false, code: 'TRANSCRIPT_NOT_FOUND', error: 'Referenced transcript not found.' };
      }

      let resolvedTimestampMs = input.timestampMs;
      let resolvedExcerpt = input.excerptText;
      if (input.segmentId) {
        const seg = this.db.prepare(
          'SELECT id, start_ms, source_text, translated_text, timing_verified FROM transcript_segments WHERE id = ? AND transcript_id = ? AND user_id = ?'
        ).get(input.segmentId, input.transcriptId, userId);
        if (!seg) {
          return { ok: false, code: 'INVALID_SEGMENT', error: 'Referenced transcript segment not found.' };
        }
        if (resolvedTimestampMs === null && Number(seg.timing_verified) === 1 && seg.start_ms !== null) {
          resolvedTimestampMs = Number(seg.start_ms);
        }
        if (!resolvedExcerpt) {
          resolvedExcerpt = String(seg.translated_text || seg.source_text || '').slice(0, 800) || null;
        }
      }

      const cntRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM bookmarks WHERE user_id = ?').get(userId);
      if (Number(cntRow?.cnt || 0) >= maxBookmarks) {
        return {
          ok: false,
          code: 'BOOKMARK_LIMIT',
          error: `Bookmark limit (${maxBookmarks}) reached for your ${role === 'google' ? 'Google' : 'Guest'} tier.`,
        };
      }

      const id = `bm_${randomBase64Url(12)}`;
      this.db.prepare(
        `INSERT INTO bookmarks (id, user_id, transcript_id, segment_id, work_session_id, bookmark_kind, title, excerpt_text, timestamp_ms, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        userId,
        input.transcriptId,
        input.segmentId,
        input.workSessionId || parent.work_session_id || null,
        input.bookmarkKind,
        input.title,
        resolvedExcerpt,
        resolvedTimestampMs,
        nowMs,
        nowMs
      );
      const row = this.db.prepare(
        `SELECT b.*, t.title AS transcript_title
           FROM bookmarks b
           JOIN transcript_records t ON t.id = b.transcript_id
          WHERE b.id = ? AND b.user_id = ?`
      ).get(id, userId);
      return { ok: true, bookmark: formatBookmark(row) };
    });
  }

  updateBookmark(userId, bookmarkId, patch, nowMs = Date.now()) {
    return this._inTx(() => {
      const existing = this.db.prepare('SELECT * FROM bookmarks WHERE id = ? AND user_id = ?').get(bookmarkId, userId);
      if (!existing) return null;
      const title = patch.title !== undefined ? patch.title : existing.title;
      const excerptText = patch.excerptText !== undefined ? patch.excerptText : existing.excerpt_text;
      const timestampMs = patch.timestampMs !== undefined ? patch.timestampMs : existing.timestamp_ms;
      this.db.prepare(
        'UPDATE bookmarks SET title = ?, excerpt_text = ?, timestamp_ms = ?, updated_at_ms = ? WHERE id = ? AND user_id = ?'
      ).run(title, excerptText, timestampMs, nowMs, bookmarkId, userId);
      const row = this.db.prepare(
        `SELECT b.*, t.title AS transcript_title
           FROM bookmarks b
           JOIN transcript_records t ON t.id = b.transcript_id
          WHERE b.id = ? AND b.user_id = ?`
      ).get(bookmarkId, userId);
      return formatBookmark(row);
    });
  }

  deleteBookmark(userId, bookmarkId) {
    const info = this.db.prepare('DELETE FROM bookmarks WHERE id = ? AND user_id = ?').run(bookmarkId, userId);
    return info.changes > 0;
  }

  // ===== Rate Limiting & Per-User Account-Aware Quotas =====

  checkIpRateLimit(ipHash, bucket, maxPerHour, nowMs = Date.now()) {
    const hourStart = Math.floor(nowMs / 3600_000) * 3600_000;
    this.db.prepare(
      `INSERT INTO ip_rate_limits (ip_hash, bucket, window_start_ms, count)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(ip_hash, bucket, window_start_ms) DO UPDATE SET count = count + 1`
    ).run(ipHash, bucket, hourStart);
    const row = this.db.prepare(
      'SELECT count FROM ip_rate_limits WHERE ip_hash = ? AND bucket = ? AND window_start_ms = ?'
    ).get(ipHash, bucket, hourStart);
    return { ok: Number(row?.count || 0) <= maxPerHour, count: Number(row?.count || 0) };
  }

  _tierLimits(role, limits) {
    if (role === 'google') {
      return {
        tier: 'google',
        dailySessionLimit: limits.authDailySessionLimit,
        dailyMinutesLimit: limits.authDailyMinutesLimit,
        dailyChunksLimit: limits.authDailyChunksLimit,
        maxConcurrentSessions: limits.authMaxConcurrentSessions,
      };
    }
    return {
      tier: 'guest',
      dailySessionLimit: limits.guestDailySessionLimit,
      dailyMinutesLimit: limits.guestDailyMinutesLimit,
      dailyChunksLimit: limits.guestDailyChunksLimit,
      maxConcurrentSessions: limits.guestMaxConcurrentSessions,
    };
  }

  _readEffectiveUsage(userId, role, ipHash, dateUtc) {
    const uRow = userId
      ? this.db.prepare('SELECT * FROM user_daily_usage WHERE user_id = ? AND date_utc = ?').get(userId, dateUtc)
      : null;
    const ipRow = role !== 'google' && ipHash
      ? this.db.prepare('SELECT * FROM ip_daily_usage WHERE ip_hash = ? AND date_utc = ?').get(ipHash, dateUtc)
      : null;
    const sessionsStarted = Math.max(Number(uRow?.sessions_started || 0), Number(ipRow?.guest_sessions_started || 0));
    const audioSeconds = Math.max(Number(uRow?.total_audio_seconds || 0), Number(ipRow?.guest_audio_seconds || 0));
    const modularChunks = Math.max(Number(uRow?.modular_chunks || 0), Number(ipRow?.guest_modular_chunks || 0));
    return {
      sessionsStarted,
      audioSeconds,
      modularChunks,
      ttsPreviews: Number(uRow?.tts_previews || 0),
      activeSessions: Number(uRow?.active_sessions || 0),
    };
  }

  getAccountQuotaStatus({ user, ipHash, limits, nowMs = Date.now() }) {
    const role = user?.role === 'google' ? 'google' : 'guest';
    const userId = user?.id || null;
    const dateUtc = todayUtcStr(nowMs);
    const tierLimits = this._tierLimits(role, limits);
    const used = this._readEffectiveUsage(userId, role, ipHash, dateUtc);
    const nextResetMs = Date.parse(`${dateUtc}T00:00:00.000Z`) + 24 * 3600_000;
    return {
      accountTier: tierLimits.tier,
      todayDateUtc: dateUtc,
      nextResetUtc: new Date(nextResetMs).toISOString(),
      sessionsStartedToday: used.sessionsStarted,
      dailySessionLimit: tierLimits.dailySessionLimit,
      dailyMinutesUsed: Number((used.audioSeconds / 60).toFixed(2)),
      dailyMinutesLimit: tierLimits.dailyMinutesLimit,
      modularChunksToday: used.modularChunks,
      dailyChunksLimit: tierLimits.dailyChunksLimit,
      ttsPreviewsToday: used.ttsPreviews,
      activeSessions: used.activeSessions,
      maxConcurrentSessions: tierLimits.maxConcurrentSessions,
    };
  }

  _recordIdempotency(idempotencyKey, userId, kind, nowMs) {
    if (!idempotencyKey) return true;
    const clean = String(idempotencyKey).trim().slice(0, 128);
    if (!clean) return true;
    // Prune stale keys (>24h)
    this.db.prepare('DELETE FROM quota_idempotency WHERE created_at_ms < ?').run(nowMs - 24 * 3600_000);
    const res = this.db.prepare(
      'INSERT OR IGNORE INTO quota_idempotency (idempotency_key, user_id, kind, created_at_ms) VALUES (?, ?, ?, ?)'
    ).run(`${kind}:${userId}:${clean}`, userId, kind, nowMs);
    return res.changes === 1;
  }

  consumeSessionStart({ user, ipHash, limits, idempotencyKey = '', nowMs = Date.now() }) {
    const role = user?.role === 'google' ? 'google' : 'guest';
    const userId = user?.id || (ipHash ? `anon:${ipHash.slice(0, 24)}` : 'anon');
    const dateUtc = todayUtcStr(nowMs);
    const tierLimits = this._tierLimits(role, limits);

    return this._inTx(() => {
      if (idempotencyKey) {
        const fresh = this._recordIdempotency(idempotencyKey, userId, 'session_start', nowMs);
        if (!fresh) {
          return { ok: true, idempotentReplay: true, status: this.getAccountQuotaStatus({ user: { id: userId, role }, ipHash, limits, nowMs }) };
        }
      }
      const used = this._readEffectiveUsage(userId, role, ipHash, dateUtc);
      if (used.activeSessions >= tierLimits.maxConcurrentSessions) {
        return {
          ok: false,
          code: 'ACCOUNT_MAX_CONCURRENT',
          error: `Concurrent session limit reached for ${tierLimits.tier} tier (${tierLimits.maxConcurrentSessions}).`,
        };
      }
      if (used.sessionsStarted >= tierLimits.dailySessionLimit) {
        return {
          ok: false,
          code: role === 'guest' ? 'GUEST_DAILY_SESSION_LIMIT' : 'ACCOUNT_DAILY_SESSION_LIMIT',
          error: role === 'guest'
            ? `Guest daily session limit (${tierLimits.dailySessionLimit}) reached. Sign in with Google for higher free daily limits.`
            : `Daily session limit (${tierLimits.dailySessionLimit}) reached. Resets at 00:00 UTC.`,
        };
      }
      if (used.audioSeconds >= tierLimits.dailyMinutesLimit * 60) {
        return {
          ok: false,
          code: role === 'guest' ? 'GUEST_DAILY_MINUTES_LIMIT' : 'ACCOUNT_DAILY_MINUTES_LIMIT',
          error: `Daily listening limit (${tierLimits.dailyMinutesLimit} min) reached for ${tierLimits.tier} tier.`,
        };
      }
      this.db.prepare(
        `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
         VALUES (?, ?, 1, 0, 0, 0, 1, ?)
         ON CONFLICT(user_id, date_utc) DO UPDATE SET
           sessions_started = sessions_started + 1,
           active_sessions = active_sessions + 1,
           updated_at_ms = excluded.updated_at_ms`
      ).run(userId, dateUtc, nowMs);

      if (role !== 'google' && ipHash) {
        this.db.prepare(
          `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
           VALUES (?, ?, 1, 0, 0, ?)
           ON CONFLICT(ip_hash, date_utc) DO UPDATE SET
             guest_sessions_started = guest_sessions_started + 1,
             updated_at_ms = excluded.updated_at_ms`
        ).run(ipHash, dateUtc, nowMs);
      }
      return { ok: true, idempotentReplay: false, status: this.getAccountQuotaStatus({ user: { id: userId, role }, ipHash, limits, nowMs }) };
    });
  }

  releaseActiveSession({ user, ipHash, nowMs = Date.now() }) {
    const userId = user?.id || (ipHash ? `anon:${ipHash.slice(0, 24)}` : 'anon');
    const dateUtc = todayUtcStr(nowMs);
    this.db.prepare(
      `UPDATE user_daily_usage
          SET active_sessions = CASE WHEN active_sessions > 0 THEN active_sessions - 1 ELSE 0 END,
              updated_at_ms = ?
        WHERE user_id = ? AND date_utc = ?`
    ).run(nowMs, userId, dateUtc);
  }

  recordAudioUsage({ user, ipHash, deltaSeconds, limits, idempotencyKey = '', nowMs = Date.now() }) {
    const delta = Math.max(0, Math.min(30, Number(deltaSeconds) || 0));
    const role = user?.role === 'google' ? 'google' : 'guest';
    const userId = user?.id || (ipHash ? `anon:${ipHash.slice(0, 24)}` : 'anon');
    const dateUtc = todayUtcStr(nowMs);
    if (delta > 0) {
      this._inTx(() => {
        if (idempotencyKey && !this._recordIdempotency(idempotencyKey, userId, 'heartbeat', nowMs)) {
          return;
        }
        this.db.prepare(
          `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
           VALUES (?, ?, 0, ?, 0, 0, 0, ?)
           ON CONFLICT(user_id, date_utc) DO UPDATE SET
             total_audio_seconds = total_audio_seconds + excluded.total_audio_seconds,
             updated_at_ms = excluded.updated_at_ms`
        ).run(userId, dateUtc, delta, nowMs);
        if (role !== 'google' && ipHash) {
          this.db.prepare(
            `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
             VALUES (?, ?, 0, ?, 0, ?)
             ON CONFLICT(ip_hash, date_utc) DO UPDATE SET
               guest_audio_seconds = guest_audio_seconds + excluded.guest_audio_seconds,
               updated_at_ms = excluded.updated_at_ms`
          ).run(ipHash, dateUtc, delta, nowMs);
        }
      });
    }
    return this.getAccountQuotaStatus({ user: { id: userId, role }, ipHash, limits, nowMs });
  }

  consumeModularChunk({ user, ipHash, limits, idempotencyKey = '', nowMs = Date.now() }) {
    const role = user?.role === 'google' ? 'google' : 'guest';
    const userId = user?.id || (ipHash ? `anon:${ipHash.slice(0, 24)}` : 'anon');
    const dateUtc = todayUtcStr(nowMs);
    const tierLimits = this._tierLimits(role, limits);

    return this._inTx(() => {
      if (idempotencyKey) {
        const fresh = this._recordIdempotency(idempotencyKey, userId, 'chunk', nowMs);
        if (!fresh) {
          return { ok: true, idempotentReplay: true, status: this.getAccountQuotaStatus({ user: { id: userId, role }, ipHash, limits, nowMs }) };
        }
      }
      const used = this._readEffectiveUsage(userId, role, ipHash, dateUtc);
      if (used.modularChunks >= tierLimits.dailyChunksLimit) {
        return {
          ok: false,
          code: role === 'guest' ? 'GUEST_DAILY_CHUNKS_LIMIT' : 'ACCOUNT_DAILY_CHUNKS_LIMIT',
          error: `Daily modular chunk limit (${tierLimits.dailyChunksLimit}) reached for ${tierLimits.tier} tier.`,
        };
      }
      this.db.prepare(
        `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
         VALUES (?, ?, 0, 0, 1, 0, 0, ?)
         ON CONFLICT(user_id, date_utc) DO UPDATE SET
           modular_chunks = modular_chunks + 1,
           updated_at_ms = excluded.updated_at_ms`
      ).run(userId, dateUtc, nowMs);
      if (role !== 'google' && ipHash) {
        this.db.prepare(
          `INSERT INTO ip_daily_usage (ip_hash, date_utc, guest_sessions_started, guest_audio_seconds, guest_modular_chunks, updated_at_ms)
           VALUES (?, ?, 0, 0, 1, ?)
           ON CONFLICT(ip_hash, date_utc) DO UPDATE SET
             guest_modular_chunks = guest_modular_chunks + 1,
             updated_at_ms = excluded.updated_at_ms`
        ).run(ipHash, dateUtc, nowMs);
      }
      return { ok: true, idempotentReplay: false, status: this.getAccountQuotaStatus({ user: { id: userId, role }, ipHash, limits, nowMs }) };
    });
  }

  consumeTtsPreview({ user, ipHash, nowMs = Date.now() }) {
    const userId = user?.id || (ipHash ? `anon:${ipHash.slice(0, 24)}` : 'anon');
    const dateUtc = todayUtcStr(nowMs);
    this.db.prepare(
      `INSERT INTO user_daily_usage (user_id, date_utc, sessions_started, total_audio_seconds, modular_chunks, tts_previews, active_sessions, updated_at_ms)
       VALUES (?, ?, 0, 0, 0, 1, 0, ?)
       ON CONFLICT(user_id, date_utc) DO UPDATE SET
         tts_previews = tts_previews + 1,
         updated_at_ms = excluded.updated_at_ms`
    ).run(userId, dateUtc, nowMs);
  }

  close() {
    try { this.db.close(); } catch {}
  }
}
