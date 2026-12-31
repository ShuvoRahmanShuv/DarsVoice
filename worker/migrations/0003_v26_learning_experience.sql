-- DarsVoice v2.6 — Learning Experience: Transcript History, Segments & Bookmarks
-- Additive migration extending 0001_init.sql and 0002_v25_accounts_quotas.sql.
-- Zero raw audio is stored; ownership is strictly bound to v2.5 users(id).

CREATE TABLE IF NOT EXISTS transcript_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_session_id TEXT,
  title TEXT NOT NULL,
  video_id TEXT,
  source_url TEXT,
  source_language TEXT NOT NULL DEFAULT 'ar',
  target_language TEXT NOT NULL DEFAULT 'en',
  translation_mode TEXT NOT NULL DEFAULT 'modular-studio',
  source_transcript TEXT NOT NULL,
  translated_transcript TEXT NOT NULL,
  segment_count INTEGER NOT NULL DEFAULT 0,
  timing_verified INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER
);

CREATE INDEX IF NOT EXISTS idx_transcript_records_user_created
  ON transcript_records(user_id, created_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_transcript_records_user_langs
  ON transcript_records(user_id, source_language, target_language);

CREATE INDEX IF NOT EXISTS idx_transcript_records_expires
  ON transcript_records(expires_at_ms);

CREATE TABLE IF NOT EXISTS transcript_segments (
  id TEXT PRIMARY KEY,
  transcript_id TEXT NOT NULL REFERENCES transcript_records(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  start_ms INTEGER,
  end_ms INTEGER,
  source_text TEXT NOT NULL,
  translated_text TEXT NOT NULL,
  timing_verified INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_transcript_segments_transcript_seq
  ON transcript_segments(transcript_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_transcript_segments_user
  ON transcript_segments(user_id);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transcript_id TEXT NOT NULL REFERENCES transcript_records(id) ON DELETE CASCADE,
  segment_id TEXT REFERENCES transcript_segments(id) ON DELETE SET NULL,
  work_session_id TEXT,
  bookmark_kind TEXT NOT NULL CHECK (bookmark_kind IN ('transcript','segment','timestamp','passage')),
  title TEXT NOT NULL,
  excerpt_text TEXT,
  timestamp_ms INTEGER,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_user_created
  ON bookmarks(user_id, created_at_ms DESC);

CREATE INDEX IF NOT EXISTS idx_bookmarks_transcript
  ON bookmarks(transcript_id);
