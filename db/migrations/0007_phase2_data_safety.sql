-- Phase 2: opening balance audit, recurring guard (additive only, no DROP, no amount change)
CREATE TABLE wallet_balance_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  old_value INTEGER NOT NULL,
  new_value INTEGER NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'web',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_wallet_balance_audit_wallet
  ON wallet_balance_audit (user_id, wallet_id, created_at DESC, id DESC);

CREATE TABLE recurring_skips (
  template_id INTEGER NOT NULL REFERENCES recurring_templates(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (template_id, period)
);

ALTER TABLE recurring_templates ADD COLUMN auto_post INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recurring_templates ADD COLUMN kind TEXT;

-- Existing templates keep posting as before migration 0007.
UPDATE recurring_templates SET auto_post = 1;
