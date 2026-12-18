-- Cached Technion exam dates (Moed A/B and midterms) from public SAP OData / catalog snapshots

CREATE TABLE IF NOT EXISTS exams (
  uid TEXT PRIMARY KEY,
  course_num TEXT NOT NULL,
  course_name TEXT,
  peryr TEXT NOT NULL,
  perid TEXT NOT NULL CHECK (perid IN ('200', '201', '202')),
  kind TEXT NOT NULL CHECK (kind IN ('FI', 'FB', 'MI', 'M2', 'M3')),
  label TEXT NOT NULL,
  exam_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  exam_at INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  url TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exams_date ON exams(exam_date, exam_at);
CREATE INDEX IF NOT EXISTS idx_exams_course ON exams(course_num);

CREATE TABLE IF NOT EXISTS exam_sync_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_run_at INTEGER,
  last_ok INTEGER,
  last_source TEXT,
  last_error TEXT,
  last_count INTEGER,
  course_sig TEXT,
  peryr TEXT,
  perid TEXT
);

INSERT OR IGNORE INTO exam_sync_meta (id) VALUES (1);
