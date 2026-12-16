-- Remote command queue for on-demand extension actions (e.g. pulling grades)

CREATE TABLE IF NOT EXISTS remote_commands (
  command TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'error')),
  completed_at INTEGER,
  result_json TEXT
);
