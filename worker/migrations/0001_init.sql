-- DarsVoice Free-Tier Quota & Abuse Protection Schema
-- Stores ONLY salted SHA-256 IP hashes and numeric counters.
-- ZERO lecture audio, transcripts, API keys, or PII are ever stored.

CREATE TABLE IF NOT EXISTS daily_quota_ledger (
  date_utc TEXT PRIMARY KEY,
  sessions_started INTEGER NOT NULL DEFAULT 0,
  total_audio_seconds REAL NOT NULL DEFAULT 0,
  modular_chunks INTEGER NOT NULL DEFAULT 0,
  tts_previews INTEGER NOT NULL DEFAULT 0,
  cooldown_until_ms INTEGER NOT NULL DEFAULT 0,
  last_rate_limit_msg TEXT
);

CREATE TABLE IF NOT EXISTS ip_rate_limits (
  ip_hash TEXT NOT NULL,
  bucket TEXT NOT NULL,
  window_start_ms INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, bucket, window_start_ms)
);

CREATE INDEX IF NOT EXISTS idx_ip_rate_window ON ip_rate_limits (window_start_ms);
