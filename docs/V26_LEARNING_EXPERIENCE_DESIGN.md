# DarsVoice v2.6 — Learning Experience Engineering Design

**Base Commits:** v2.4 `c3c062c` · v2.5 `54e4edf` · v2.5 staging hardening `16753ae`  
**Scope:** Tutorial Videos (`/tutorials`), Transcript History (`/api/transcripts*`), Bookmarks (`/api/bookmarks*`), Honest SRT Export (`/api/transcripts/:id/srt`), Help Centre (`/help`), and Privacy/Retention updates.  
**Production Safety:** Migration `0003_v26_learning_experience.sql` and all v2.6 deployments target isolated staging (`darsvoice-staging.pages.dev`, `darsvoice-api-staging`, `darsvoice-staging-db`) only. Production (`v2.3.0-cloud`) remains untouched.

## 1. Reuse of v2.5 Identity & Ownership

- No second authentication or session system is introduced.
- Every v2.6 endpoint reuses the existing server-issued `HttpOnly` `dv_session` cookie (`resolveSession` in `server/account-store.mjs` and `worker/src/index.mjs`) and CSRF header (`x-darsvoice-csrf`) on state-changing routes.
- Client-supplied `userId` / `user_id` fields are strictly ignored. Ownership is enforced on every query and mutation (`WHERE user_id = ?`). Cross-user resource reads, edits, exports, and deletes return `404`.
- Legacy Android, Windows Tauri, and Chrome extension clients remain backward compatible because none of the existing translation endpoints require new learning-experience parameters.

## 2. Database Schema (`worker/migrations/0003_v26_learning_experience.sql`)

Additive tables applied identically to local `node:sqlite` (`server/account-store.mjs`) and remote staging Cloudflare D1 (`darsvoice-staging-db`):

- `transcript_records` — stores lecture metadata, separated `source_transcript` and `translated_transcript`, `segment_count`, `timing_verified` (`0`/`1`), `duration_ms`, timestamps, and nullable `expires_at_ms` (set to `+30 days` for guests, `NULL` for Google accounts). Zero raw audio is stored.
  - Indexes: `(user_id, created_at_ms DESC)`, `(user_id, source_language, target_language)`, `(expires_at_ms)`.
- `transcript_segments` — ordered segment rows (`seq`, nullable `start_ms`/`end_ms`, `source_text`, `translated_text`, `timing_verified`).
  - Indexes: `(transcript_id, seq ASC)`, `(user_id)`.
- `bookmarks` — supports `'transcript'`, `'segment'`, `'timestamp'`, and `'passage'` kinds linked to `transcript_id` (and optionally `segment_id`), with editable `title`, `excerpt_text`, and `timestamp_ms`.
  - Indexes: `(user_id, created_at_ms DESC)`, `(transcript_id)`.

## 3. Limits, Retention & Atomic Lifecycle Rules

| Tier | Transcript Cap | Bookmark Cap | Transcript Retention |
| --- | ---: | ---: | --- |
| Guest (`role = 'guest'`) | `25` | `100` | `30 days` (expired rows purged/excluded) |
| Google (`role = 'google'`) | `200` | `500` | Retained until deleted by the user |

- **Guest-to-Google upgrade:** Inside the atomic upgrade flow (`completeGoogleLogin` locally and OAuth callback in Worker), expired guest transcripts are pruned first, then remaining guest `transcript_records` (`expires_at_ms = NULL`), `transcript_segments`, and `bookmarks` transfer to the Google user ID.
- **Zero-orphan deletion:** Because SQLite/D1 foreign-key cascades are never assumed enabled across every deployment context, deleting a single transcript (`DELETE /api/transcripts/:id`), deleting all history (`DELETE /api/transcripts` requiring `{ confirm: "DELETE_ALL_HISTORY" }`), or deleting a Google account (`DELETE /api/account`) explicitly deletes child `bookmarks`, then `transcript_segments`, then `transcript_records` atomically.
- **Raw audio exclusion:** Request bodies cap at `512 KiB` (`MAX_TRANSCRIPT_BODY_BYTES`) and contain validated text and optional millisecond timing bounds only.

## 4. Honest SRT Timing Integrity Policy

- Subtitle timestamps are **never invented** from character length, word count, or uniform splitting.
- In Mode B (`ModularStudioTranslateClient`), real `[startMs, endMs]` bounds are measured from the cumulative 16 kHz Int16 PCM input sample clock (`bufStartSample / 16000` -> `totalInputSamples / 16000`) and tagged `timingVerified: true`.
- In Mode A (`GeminiLiveTranslateClient`), streaming incremental text arrives without aligned audio word/segment timestamps, so Mode A segments store `timingVerified: false, startMs: null, endMs: null`.
- `transcript_records.timing_verified` is `1` **only** when at least one segment exists and every segment carries verified monotonic integer bounds (`0 <= startMs < endMs <= 12h`).
- `GET /api/transcripts/:id/srt?lang=en|bn|source` returns UTF-8 `application/x-subrip` with sequential `1..N` cues, `HH:MM:SS,mmm --> HH:MM:SS,mmm`, non-overlapping timestamps (overlap clamped to `prevEndMs` or merged when zero-length), balanced EN/BN word-boundary wrapping (preserving `\p{M}` combining marks), and safe RFC 5987 filenames. Untimed transcripts explicitly return `422 TIMING_DATA_UNAVAILABLE`, and Dars Room disables the SRT buttons with an explanation.

## 5. Tutorial Videos & Help Centre Honesty Policy

- `public/data/tutorials.json` is an extensible category/level catalogue supporting embedded YouTube tutorials (`youtubeVideoId` + `status: "published"`). Because no official DarsVoice tutorial videos have been published yet, every shipped entry uses `youtubeVideoId: null` and `status: "coming_soon"` alongside accurate written step-by-step walkthroughs and direct Studio deep-links (`/dars-room?tab=...`). Zero invented YouTube URLs or fake IDs are included.
- `public/data/help-articles.json` covers all 10 required help topics accurately matched to the real codebase without external documentation SaaS dependencies.
