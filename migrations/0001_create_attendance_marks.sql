CREATE TABLE IF NOT EXISTS attendance_marks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mark_date TEXT NOT NULL,
  marked INTEGER NOT NULL CHECK (marked IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, mark_date)
);
