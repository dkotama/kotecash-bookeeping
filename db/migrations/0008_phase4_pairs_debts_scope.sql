-- Phase 4: reimburse pairs, person debts and receivables, personal vs sidejob scope.
-- Additive only: no DROP, no amount or date change on existing rows.
CREATE TABLE persons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  archived_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (user_id, name)
);

CREATE TABLE pairs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  code TEXT NOT NULL,
  pair_type TEXT NOT NULL DEFAULT 'reimburse',
  title TEXT,
  partner_person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
  expected_in INTEGER NOT NULL DEFAULT 0,
  expected_out INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  certainty TEXT NOT NULL DEFAULT 'sure',
  opened_at TEXT DEFAULT (datetime('now')),
  closed_at TEXT,
  reopened_at TEXT,
  reopen_reason TEXT,
  note TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE (user_id, code),
  CHECK (pair_type IN ('reimburse', 'subscription', 'passthrough')),
  CHECK (status IN ('open', 'closed')),
  CHECK (certainty IN ('sure', 'unsure'))
);

CREATE INDEX idx_pairs_user_status ON pairs (user_id, status);

CREATE TABLE debts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  person_id INTEGER NOT NULL REFERENCES persons(id),
  direction TEXT NOT NULL,
  principal INTEGER NOT NULL,
  opened_at TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  note TEXT,
  write_off_at TEXT,
  write_off_amount INTEGER,
  write_off_category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  write_off_reason TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  CHECK (direction IN ('receivable', 'payable')),
  CHECK (status IN ('open', 'settled', 'written_off')),
  CHECK (principal > 0)
);

CREATE INDEX idx_debts_user ON debts (user_id, direction, status);

ALTER TABLE movements ADD COLUMN pair_id INTEGER REFERENCES pairs(id) ON DELETE SET NULL;
ALTER TABLE movements ADD COLUMN debt_id INTEGER REFERENCES debts(id) ON DELETE SET NULL;
ALTER TABLE movements ADD COLUMN scope TEXT CHECK (scope IS NULL OR scope IN ('personal', 'sidejob'));

ALTER TABLE categories ADD COLUMN default_scope TEXT NOT NULL DEFAULT 'personal';
ALTER TABLE categories ADD COLUMN archived_at TEXT;

CREATE INDEX idx_movements_pair ON movements (user_id, pair_id);
CREATE INDEX idx_movements_debt ON movements (user_id, debt_id);
CREATE INDEX idx_movements_scope ON movements (user_id, scope, date);
