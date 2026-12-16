-- Web Push subscriptions, notification preferences, and deduplication log

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  notify_new INTEGER NOT NULL DEFAULT 1 CHECK (notify_new IN (0, 1)),
  notify_24h INTEGER NOT NULL DEFAULT 1 CHECK (notify_24h IN (0, 1)),
  notify_3h INTEGER NOT NULL DEFAULT 1 CHECK (notify_3h IN (0, 1)),
  notify_1h INTEGER NOT NULL DEFAULT 0 CHECK (notify_1h IN (0, 1)),
  updated_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO notification_prefs (id, notify_new, notify_24h, notify_3h, notify_1h, updated_at)
VALUES (1, 1, 1, 1, 0, 0);

CREATE TABLE IF NOT EXISTS sent_notifications (
  uid TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new', '24h', '3h', '1h')),
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (uid, kind)
);

CREATE INDEX IF NOT EXISTS idx_sent_notifications_sent_at ON sent_notifications(sent_at);
