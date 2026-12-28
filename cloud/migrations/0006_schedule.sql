-- Cached CheeseFork / Technion SAP course schedules and user preferences

CREATE TABLE IF NOT EXISTS course_schedules (
  course_num TEXT NOT NULL,
  peryr TEXT NOT NULL,
  perid TEXT NOT NULL CHECK (perid IN ('200', '201', '202')),
  course_name TEXT NOT NULL,
  points REAL NOT NULL DEFAULT 0,
  faculty TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  schedule_json TEXT NOT NULL,
  raw_meta_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (course_num, peryr, perid)
);

CREATE INDEX IF NOT EXISTS idx_course_schedules_term ON course_schedules(peryr, perid);

-- Course -> semester tags observed from Moodle iCal CATEGORIES (e.g. 01040013.2026.200)
CREATE TABLE IF NOT EXISTS course_terms (
  course_num TEXT NOT NULL,
  peryr TEXT NOT NULL,
  perid TEXT NOT NULL CHECK (perid IN ('200', '201', '202')),
  source TEXT NOT NULL DEFAULT 'moodle',
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (course_num, peryr, perid)
);

CREATE INDEX IF NOT EXISTS idx_course_terms_term ON course_terms(peryr, perid);

-- User customizations for the automatic schedule (group overrides, hidden/manual courses)
CREATE TABLE IF NOT EXISTS schedule_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  selected_groups_json TEXT NOT NULL DEFAULT '{}',
  hidden_courses_json TEXT NOT NULL DEFAULT '[]',
  manual_courses_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO schedule_prefs (id) VALUES (1);

-- Sync metadata for CheeseFork schedule catalog & Technion academic calendar
CREATE TABLE IF NOT EXISTS schedule_sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_run_at INTEGER,
  last_ok INTEGER,
  last_source TEXT,
  last_error TEXT,
  last_count INTEGER,
  course_sig TEXT,
  peryr TEXT,
  perid TEXT,
  semester_start TEXT,
  semester_end TEXT,
  days_off_json TEXT NOT NULL DEFAULT '[]'
);

INSERT OR IGNORE INTO schedule_sync_meta (id) VALUES (1);
