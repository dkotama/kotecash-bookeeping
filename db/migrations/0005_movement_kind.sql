-- Add movement kind and status columns (additive only, no DROP, no amount change)
ALTER TABLE movements ADD COLUMN kind TEXT NOT NULL DEFAULT 'uncategorized';
ALTER TABLE movements ADD COLUMN status TEXT NOT NULL DEFAULT 'posted';

CREATE INDEX IF NOT EXISTS idx_movements_kind ON movements (user_id, kind, date);

-- Backfill kind for existing movements matching classifyMovement()
UPDATE movements
SET kind = CASE
  WHEN src_kind = 'wallet' AND dst_kind = 'wallet' THEN 'transfer'
  WHEN src_kind = 'wallet' AND dst_kind = 'credit_card' THEN 'card_payment'
  WHEN src_kind = 'wallet' AND dst_kind = 'cicilan' THEN 'cicilan_payment'
  WHEN (src_kind = 'wallet' AND dst_kind IN ('deposit', 'portfolio'))
    OR (src_kind IN ('deposit', 'portfolio') AND dst_kind = 'wallet') THEN 'investment'
  WHEN src_kind IS NULL
    AND EXISTS (SELECT 1 FROM categories c WHERE c.id = movements.category_id AND c.type = 'income') THEN 'income'
  WHEN dst_kind IS NULL AND src_kind IN ('wallet', 'credit_card')
    AND EXISTS (SELECT 1 FROM categories c WHERE c.id = movements.category_id AND c.type = 'expense') THEN 'expense'
  ELSE 'uncategorized'
END;
