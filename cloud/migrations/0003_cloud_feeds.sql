-- Encrypted autonomous cloud feed vault (e.g., Moodle iCal read-only feed)

CREATE TABLE IF NOT EXISTS cloud_feeds (
  source TEXT PRIMARY KEY,
  encrypted_payload TEXT NOT NULL,
  iv TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  last_ok INTEGER,
  last_error TEXT,
  last_count INTEGER,
  updated_at INTEGER NOT NULL
);
