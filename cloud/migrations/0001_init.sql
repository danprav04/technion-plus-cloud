-- Initial schema for Technion++ Cloud Sync

CREATE TABLE IF NOT EXISTS assignments (
  uid TEXT PRIMARY KEY,
  sys TEXT NOT NULL CHECK (sys IN ('moodle', 'cs', 'webwork', 'ua')),
  event_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  course TEXT,
  course_num TEXT,
  due_at INTEGER,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  url TEXT,
  first_seen INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assignments_sys ON assignments(sys);
CREATE INDEX IF NOT EXISTS idx_assignments_due ON assignments(due_at);
CREATE INDEX IF NOT EXISTS idx_assignments_done_due ON assignments(done, due_at);

CREATE TABLE IF NOT EXISTS courses (
  num TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS grades (
  id TEXT PRIMARY KEY,
  num TEXT NOT NULL,
  name TEXT NOT NULL,
  points REAL NOT NULL,
  is_binary INTEGER NOT NULL DEFAULT 0 CHECK (is_binary IN (0, 1)),
  grade TEXT NOT NULL,
  year INTEGER NOT NULL,
  semester TEXT NOT NULL,
  perm_ignored INTEGER NOT NULL DEFAULT 0 CHECK (perm_ignored IN (0, 1)),
  selected INTEGER NOT NULL DEFAULT 0 CHECK (selected IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_grades_year_sem ON grades(year DESC, semester);

CREATE TABLE IF NOT EXISTS pending_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('done', 'pin')),
  action TEXT NOT NULL CHECK (action IN ('done', 'undone', 'pin', 'unpin')),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_actions_uid_kind ON pending_actions(uid, kind);

CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  synced_at INTEGER NOT NULL,
  client_json TEXT NOT NULL,
  sources_json TEXT NOT NULL,
  counts_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_log_synced_at ON sync_log(synced_at DESC, id DESC);
