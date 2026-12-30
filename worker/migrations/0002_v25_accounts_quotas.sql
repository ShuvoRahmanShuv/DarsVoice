-- DarsVoice v2.5 — Accounts, Sessions, Saved Work Sessions & Per-User Quotas
-- Extends 0001_init.sql without altering existing daily_quota_ledger / ip_rate_limits.
-- Zero raw audio, zero OAuth client secrets, zero plaintext session tokens stored.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  display_name TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'guest' CHECK (role IN ('guest', 'google')),
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('guest', 'google')),
  expires_at_ms INTEGER NOT NULL,
  revoked_at_ms INTEGER,
  created_at_ms INTEGER NOT NULL,
  last_seen_at_ms INTEGER NOT NULL,
  ip_hash TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at_ms);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  guest_user_id TEXT,
  return_to TEXT NOT NULL DEFAULT '/dars-room',
  redirect_uri TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  used_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at_ms);

CREATE TABLE IF NOT EXISTS saved_work_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  video_id TEXT,
  source_url TEXT,
  source_language TEXT NOT NULL DEFAULT 'ar',
  target_language TEXT NOT NULL DEFAULT 'en',
  translation_mode TEXT NOT NULL DEFAULT 'direct-live',
  voice_id TEXT NOT NULL DEFAULT 'auto',
  active_book_id TEXT,
  speed REAL NOT NULL DEFAULT 1.0,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_work_sessions_user_updated ON saved_work_sessions(user_id, updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS user_daily_usage (
  user_id TEXT NOT NULL,
  date_utc TEXT NOT NULL,
  sessions_started INTEGER NOT NULL DEFAULT 0,
  total_audio_seconds REAL NOT NULL DEFAULT 0,
  modular_chunks INTEGER NOT NULL DEFAULT 0,
  tts_previews INTEGER NOT NULL DEFAULT 0,
  active_sessions INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (user_id, date_utc)
);

CREATE TABLE IF NOT EXISTS ip_daily_usage (
  ip_hash TEXT NOT NULL,
  date_utc TEXT NOT NULL,
  guest_sessions_started INTEGER NOT NULL DEFAULT 0,
  guest_audio_seconds REAL NOT NULL DEFAULT 0,
  guest_modular_chunks INTEGER NOT NULL DEFAULT 0,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, date_utc)
);

CREATE TABLE IF NOT EXISTS quota_idempotency (
  idempotency_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quota_idem_created ON quota_idempotency(created_at_ms);

CREATE TABLE IF NOT EXISTS account_links (
  guest_user_id TEXT PRIMARY KEY,
  google_user_id TEXT NOT NULL,
  linked_at_ms INTEGER NOT NULL
);
