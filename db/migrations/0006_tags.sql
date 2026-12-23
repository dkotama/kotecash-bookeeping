-- Phase 3: tags and prefix migration audit (additive only, no DROP, no amount change)
CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  needs_review INTEGER NOT NULL DEFAULT 0,
  merged_into_id INTEGER REFERENCES tags(id) ON DELETE SET NULL,
  archived_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (user_id, slug)
);

CREATE INDEX idx_tags_user ON tags (user_id, archived_at);

CREATE TABLE movement_tags (
  movement_id INTEGER NOT NULL REFERENCES movements(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (movement_id, tag_id)
);

CREATE INDEX idx_movement_tags_tag ON movement_tags (tag_id);

CREATE TABLE migration_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  started_at TEXT DEFAULT (datetime('now')),
  finished_at TEXT,
  before_json TEXT,
  after_json TEXT,
  status TEXT NOT NULL DEFAULT 'running'
);

CREATE TABLE migration_backup (
  run_id INTEGER NOT NULL REFERENCES migration_runs(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  row_id INTEGER NOT NULL,
  old_json TEXT NOT NULL,
  PRIMARY KEY (run_id, table_name, row_id)
);
