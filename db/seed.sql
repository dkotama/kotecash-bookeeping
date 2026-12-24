-- KoteCash — demo seed data.
-- Populates a realistic household ledger for user_id = 1 (the auto-seeded admin)
-- so every feature has something to show: categories, wallets, deposits, portfolios,
-- credit cards, cicilan, goals + earmarks, budgets, recurring templates, and ~5 months
-- of movements (so the net-worth trend has history).
--
-- Run ONCE on a fresh DB, AFTER migrations and AFTER the first login (which seeds the
-- admin user):
--   npx wrangler d1 migrations apply kotecash-db --remote
--   # log in once at your deployed URL (admin@example.com / admin) to create user_id=1
--   npx wrangler d1 execute kotecash-db --remote --file db/seed.sql
--
-- All amounts are IDR integers. Replace with your own data or clear it anytime:
--   DELETE FROM movements; DELETE FROM recurring_templates; DELETE FROM earmarks;
--   DELETE FROM budgets; DELETE FROM goals; DELETE FROM cicilan; DELETE FROM credit_cards;
--   DELETE FROM portfolios; DELETE FROM deposits; DELETE FROM wallets; DELETE FROM categories;
--   DELETE FROM balance_history;

-- ── Categories ────────────────────────────────────────────────
INSERT INTO categories (id, user_id, name, type, is_debt_service) VALUES
  (1, 1, 'Salary',        'income',  0),
  (2, 1, 'Freelance',     'income',  0),
  (3, 1, 'Groceries',     'expense', 0),
  (4, 1, 'Transport',     'expense', 0),
  (5, 1, 'Dining',        'expense', 0),
  (6, 1, 'Utilities',     'expense', 0),
  (7, 1, 'Entertainment', 'expense', 0),
  (8, 1, 'Rent',          'expense', 0),
  (9, 1, 'Healthcare',    'expense', 0),
  (10, 1, 'Shopping',     'expense', 0),
  (11, 1, 'Debt Service', 'expense', 1);

-- ── Wallets ───────────────────────────────────────────────────
INSERT INTO wallets (id, user_id, name, type, account_number, initial_balance) VALUES
  (1, 1, 'BCA',   'bank',     '1234567890', 5000000),
  (2, 1, 'GoPay', 'e-wallet', NULL,           800000),
  (3, 1, 'Cash',  'cash',     NULL,           500000),
  (4, 1, 'OVO',   'e-wallet', NULL,           300000);

-- ── Deposits ──────────────────────────────────────────────────
INSERT INTO deposits (id, user_id, bank, amount, rate, tenor_months, start_date, maturity_date, status, withdrawal_wallet_id) VALUES
  (1, 1, 'BCA', 50000000, 4.5, 6, '2026-01-15', '2026-07-15', 'active', 1);

-- ── Portfolios ────────────────────────────────────────────────
INSERT INTO portfolios (id, user_id, name, value, updated_at, last_snapshot_at) VALUES
  (1, 1, 'Stock Portfolio', 26000000, '2026-06-01 00:00:00', '2026-06-01 00:00:00'),
  (2, 1, 'Mutual Funds',    10500000, '2026-06-01 00:00:00', '2026-06-01 00:00:00');

-- Portfolio value history (used for the net-worth trend + currentValue).
INSERT INTO balance_history (user_id, entity_kind, entity_id, amount, recorded_at) VALUES
  (1, 'portfolio', 1, 22000000, '2026-02-28 23:59:59'),
  (1, 'portfolio', 1, 23000000, '2026-03-31 23:59:59'),
  (1, 'portfolio', 1, 24000000, '2026-04-30 23:59:59'),
  (1, 'portfolio', 1, 25000000, '2026-05-31 23:59:59'),
  (1, 'portfolio', 1, 26000000, '2026-06-01 00:00:00'),
  (1, 'portfolio', 2,  9000000, '2026-02-28 23:59:59'),
  (1, 'portfolio', 2,  9500000, '2026-03-31 23:59:59'),
  (1, 'portfolio', 2, 10000000, '2026-04-30 23:59:59'),
  (1, 'portfolio', 2, 10000000, '2026-05-31 23:59:59'),
  (1, 'portfolio', 2, 10500000, '2026-06-01 00:00:00');

-- ── Credit Cards ──────────────────────────────────────────────
INSERT INTO credit_cards (id, user_id, name, limit_amount, balance, statement_day, due_day, min_payment_pct, interest_rate, annual_fee) VALUES
  (1, 1, 'Visa Credit Card', 15000000, 2000000, 5, 25, 10, 36, 0);

-- ── Cicilan (installment debt) ────────────────────────────────
INSERT INTO cicilan (id, user_id, name, total_utang, monthly_payment, tenor_bulan, bunga_persen, start_date, due_date, status, notes) VALUES
  (1, 1, 'Car Loan', 80000000, 4000000, 24, 6, '2026-01-01', '2027-12-01', 'active', 'Demo auto loan');

-- ── Goals + Earmarks ──────────────────────────────────────────
INSERT INTO goals (id, user_id, name, target_amount, icon) VALUES
  (1, 1, 'Emergency Fund',  50000000, 'shield'),
  (2, 1, 'Family Vacation', 20000000, 'plane'),
  (3, 1, 'New Laptop',      18000000, 'laptop');

INSERT INTO earmarks (id, user_id, goal_id, source_type, source_id, amount) VALUES
  (1, 1, 1, 'wallet',    1, 8000000),
  (2, 1, 2, 'wallet',    1, 3000000),
  (3, 1, 3, 'portfolio', 1, 5000000);

-- ── Budgets (current month: 2026-06) ──────────────────────────
INSERT INTO budgets (user_id, category_id, budget_amount, month) VALUES
  (1, 3, 2500000, '2026-06'),   -- Groceries
  (1, 4,  800000, '2026-06'),   -- Transport
  (1, 5, 1500000, '2026-06'),   -- Dining
  (1, 6, 1200000, '2026-06'),   -- Utilities
  (1, 7,  600000, '2026-06'),   -- Entertainment
  (1, 8, 3000000, '2026-06'),   -- Rent
  (1, 9,  800000, '2026-06'),   -- Healthcare
  (1, 10, 1500000, '2026-06');  -- Shopping

-- ── Recurring templates ───────────────────────────────────────
INSERT INTO recurring_templates (id, user_id, frequency, day_of_month, month_of_year, weekday, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, next_run, active, auto_post, kind) VALUES
  (1, 1, 'monthly', 25, NULL, NULL, 15000000, 'Salary',           1, NULL, NULL, 'wallet', 1, '2026-07-25', 1, 1, 'income'),
  (2, 1, 'monthly',  5, NULL, NULL,  3000000, 'Rent',             8, 'wallet', 1, NULL,     NULL, '2026-07-05', 1, 1, 'expense'),
  (3, 1, 'monthly', 10, NULL, NULL,  1200000, 'Utilities',        6, 'wallet', 1, NULL,     NULL, '2026-07-10', 1, 1, 'expense'),
  (4, 1, 'monthly', 15, NULL, NULL,  4000000, 'Car Loan Payment', 11,'wallet', 1, 'cicilan', 1, '2026-07-15', 1, 1, 'cicilan_payment'),
  (5, 1, 'monthly',  5, NULL, NULL,   150000, 'BPJS',             6, 'wallet', 1, NULL,     NULL, '2027-01-05', 1, 0, 'expense');

-- ── Movements: prior months (net-worth trend history) ─────────
-- February 2026
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  (1, '2026-02-25', 15000000, 'Salary February', 1, NULL, NULL, 'wallet', 1, 'income'),
  (1, '2026-02-05', 3000000,  'Rent February',   8, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-02-15', 4000000,  'Car Loan Feb',    11,'wallet', 1, 'cicilan', 1, 'cicilan_payment'),
  (1, '2026-02-10', 1200000,  'Utilities Feb',   6, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-02-12',  850000,  'Groceries Feb',   3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-02-18',  420000,  'Dining Feb',      5, 'wallet', 1, NULL, NULL, 'expense');

-- March 2026
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  (1, '2026-03-25', 15000000, 'Salary March',    1, NULL, NULL, 'wallet', 1, 'income'),
  (1, '2026-03-05', 3000000,  'Rent March',      8, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-03-15', 4000000,  'Car Loan Mar',    11,'wallet', 1, 'cicilan', 1, 'cicilan_payment'),
  (1, '2026-03-10', 1200000,  'Utilities Mar',   6, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-03-12', 1100000,  'Groceries Mar',   3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-03-20',  650000,  'Transport Mar',   4, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-03-28', 1500000,  'Mutual fund sale',2, 'portfolio', 2, 'wallet', 1, 'investment');

-- April 2026
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  (1, '2026-04-25', 15000000, 'Salary April',    1, NULL, NULL, 'wallet', 1, 'income'),
  (1, '2026-04-05', 3000000,  'Rent April',      8, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-04-15', 4000000,  'Car Loan Apr',    11,'wallet', 1, 'cicilan', 1, 'cicilan_payment'),
  (1, '2026-04-10', 1200000,  'Utilities Apr',   6, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-04-14', 1250000,  'Groceries Apr',   3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-04-22',  780000,  'Shopping Apr',    10,'wallet', 1, NULL, NULL, 'expense');

-- May 2026
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  (1, '2026-05-25', 15000000, 'Salary May',      1, NULL, NULL, 'wallet', 1, 'income'),
  (1, '2026-05-05', 3000000,  'Rent May',        8, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-05-15', 4000000,  'Car Loan May',    11,'wallet', 1, 'cicilan', 1, 'cicilan_payment'),
  (1, '2026-05-10', 1200000,  'Utilities May',   6, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-05-12', 1320000,  'Groceries May',   3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-05-18',  540000,  'Dining May',      5, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-05-20',  900000,  'Healthcare May',  9, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-05-08', 2000000,  'Buy stocks',      2, 'wallet', 1, 'portfolio', 1, 'investment');

-- ── Movements: current month (June 2026) — full detail ────────
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  -- income
  (1, '2026-06-20', 15000000, 'Salary June',         1, NULL, NULL, 'wallet', 1, 'income'),
  (1, '2026-06-08',  2500000, 'Freelance project',   2, NULL, NULL, 'wallet', 1, 'income'),
  -- fixed
  (1, '2026-06-05', 3000000,  'Rent June',           8, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-10', 1200000,  'Electricity & water', 6, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-15', 4000000,  'Car Loan June',       11,'wallet', 1, 'cicilan', 1, 'cicilan_payment'),
  -- variable expenses
  (1, '2026-06-02',  450000,  'Weekly groceries',    3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-09',  520000,  'Weekly groceries',    3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-16',  610000,  'Weekly groceries',    3, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-04',  150000,  'Fuel',                4, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-11',   85000,  'Ride share',          4, 'wallet', 2, NULL, NULL, 'expense'),
  (1, '2026-06-07',  220000,  'Dinner out',          5, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-14',  180000,  'Coffee & lunch',      5, 'wallet', 3, NULL, NULL, 'expense'),
  (1, '2026-06-13',  320000,  'Shopping',            10,'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-17',  600000,  'Pharmacy',            9, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-21',  149000,  'Streaming',           7, 'credit_card', 1, NULL, NULL, 'expense'),  -- CC charge
  (1, '2026-06-18', 1000000,  'CC payment',          7, 'wallet', 1, 'credit_card', 1, 'card_payment'),  -- pay down CC
  -- transfers & investments
  (1, '2026-06-06',  500000,  'Top-up GoPay',        NULL, 'wallet', 1, 'wallet', 2, 'transfer'),
  (1, '2026-06-19', 2000000,  'Buy stocks',          2, 'wallet', 1, 'portfolio', 1, 'investment');

-- ── Tags (Phase 3 mock data) ──────────────────────────────────
INSERT INTO tags (id, user_id, name, slug, needs_review) VALUES
  (1, 1, 'Keluarga',          'keluarga',           0),
  (2, 1, 'Project Contoh 2026', 'project-contoh-2026',  0),
  (3, 1, 'LUPA',              'lupa',               1),
  (4, 1, 'Pajak',             'pajak',              0);

-- Prefixed descriptions for the Phase 3 dry run and LUPA queue
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind) VALUES
  (1, '2026-06-22',  200000, '[LUPA] Tarik tunai',           NULL, 'wallet', 3, NULL, NULL, 'uncategorized'),
  (1, '2026-06-23',    5000, '[LUPA] Parkir motor',          NULL, 'wallet', 3, NULL, NULL, 'uncategorized'),
  (1, '2026-06-24',  350000, '[Project Contoh 2026] Beli kabel', 10, 'wallet', 1, NULL, NULL, 'expense'),
  (1, '2026-06-25',  400000, '[P-002] Reimburse tiket',     NULL, 'wallet', 1, NULL, NULL, 'uncategorized'),
  (1, '2026-06-26',   99000, '[P-MEI] Langganan cloud',       7, 'credit_card', 1, NULL, NULL, 'expense'),
  (1, '2026-06-27',  300000, '[Piutang Budi] Pinjam uang',   NULL, 'wallet', 1, NULL, NULL, 'uncategorized');

INSERT INTO movement_tags (movement_id, tag_id)
  SELECT id, 1 FROM movements WHERE user_id=1 AND description='Dinner out';
INSERT INTO movement_tags (movement_id, tag_id)
  SELECT id, 2 FROM movements WHERE user_id=1 AND description='Freelance project';
INSERT INTO movement_tags (movement_id, tag_id)
  SELECT id, 3 FROM movements WHERE user_id=1 AND description='[LUPA] Tarik tunai';
INSERT INTO movement_tags (movement_id, tag_id)
  SELECT id, 1 FROM movements WHERE user_id=1 AND description IN ('Rent June', 'Pharmacy', 'Weekly groceries');
INSERT INTO movement_tags (movement_id, tag_id)
  SELECT id, 4 FROM movements WHERE user_id=1 AND description='Shopping';

-- ── Phase 2 mock data ─────────────────────────────────────────
-- Pending bank deduction (phantom warning until confirmed)
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, recurring_id, kind, status) VALUES
  (1, '2026-12-05', 150000, 'Potongan BPJS', 6, 'wallet', 1, NULL, NULL, 5, 'expense', 'pending');

-- Balance adjustment and bank interest
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status) VALUES
  (1, '2026-12-10', 250000, 'Penyesuaian saldo awal', NULL, NULL, NULL, 'wallet', 2, 'adjustment', 'posted'),
  (1, '2026-12-20',  70000, 'Bunga bank Desember',   NULL, NULL, NULL, 'wallet', 1, 'interest',   'posted');

-- Opening balance audit history
INSERT INTO wallet_balance_audit (user_id, wallet_id, old_value, new_value, reason, actor) VALUES
  (1, 1, 4500000, 5000000, 'Koreksi saldo awal dari mutasi bank', 'web');

-- ── Phase 4 mock data (pairs, debts, scope) ──────────────────
-- Mock names only: Budi, Sari, Toko Contoh.
INSERT INTO categories (id, user_id, name, type, is_debt_service, default_scope) VALUES
  (12, 1, 'Langganan Proyek', 'expense', 0, 'sidejob'),
  (13, 1, 'Hapus Buku',       'expense', 0, 'personal');
UPDATE categories SET default_scope = 'sidejob' WHERE id = 2;

INSERT INTO persons (id, user_id, name) VALUES
  (1, 1, 'Budi'),
  (2, 1, 'Sari'),
  (3, 1, 'Toko Contoh');

INSERT INTO pairs (id, user_id, code, pair_type, title, partner_person_id, expected_in, expected_out, status, certainty, closed_at, note) VALUES
  (1, 1, 'P-001', 'reimburse',    'Tiket acara keluarga', 1, 150000, 120000, 'closed', 'sure',   '2026-06-20 10:00:00', 'Mock cuan'),
  (2, 1, 'P-003', 'reimburse',    'Hadiah Sari',          2, 100000, 120000, 'closed', 'sure',   '2026-06-21 10:00:00', 'Mock boncos'),
  (3, 1, 'P-004', 'subscription', 'Langganan Toko Contoh', 3, 25000,  50000,  'open',   'unsure', NULL,                  'Mock langganan');

INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, pair_id) VALUES
  (1, '2026-06-03', 120000, 'Bayar tiket Budi',   NULL, 'wallet', 1, NULL, NULL, 'pair', 'posted', 1),
  (1, '2026-06-05', 150000, 'Diganti Budi',       NULL, NULL, NULL, 'wallet', 1, 'pair', 'posted', 1),
  (1, '2026-06-06', 120000, 'Beli hadiah Sari',   NULL, 'wallet', 1, NULL, NULL, 'pair', 'posted', 2),
  (1, '2026-06-07', 100000, 'Diganti Sari',       NULL, NULL, NULL, 'wallet', 1, 'pair', 'posted', 2),
  (1, '2026-06-08',  50000, 'Langganan toko',     NULL, 'wallet', 1, NULL, NULL, 'pair', 'posted', 3);

-- Unpaired inbox mock movements (no pair_id yet)
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status) VALUES
  (1, '2026-06-09', 75000, '[P-MEI] Langganan cloud',       NULL, 'wallet', 2, NULL, NULL, 'pair',        'posted'),
  (1, '2026-06-10', 40000, '[P-005] Reimburse Toko Contoh', NULL, 'wallet', 3, NULL, NULL, 'pair',        'posted'),
  (1, '2026-06-11', 60000, 'Titipan Sari',                  NULL, 'wallet', 1, NULL, NULL, 'passthrough', 'posted');

-- Sidejob scope mock: category default sidejob and explicit personal override
INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, scope) VALUES
  (1, '2026-06-12', 800000, 'Proyek samping Juni',   2,  NULL, NULL, 'wallet', 1, 'income',  'posted', NULL),
  (1, '2026-06-13', 150000, 'Langganan desain',      12, 'wallet', 1, NULL, NULL, 'expense', 'posted', NULL),
  (1, '2026-06-14',  50000, 'Langganan pribadi',     12, 'wallet', 1, NULL, NULL, 'expense', 'posted', 'personal'),
  (1, '2026-06-15', 200000, 'Bonus proyek pribadi',  2,  NULL, NULL, 'wallet', 1, 'income',  'posted', 'personal');

INSERT INTO debts (id, user_id, person_id, direction, principal, opened_at, due_date, status, note) VALUES
  (1, 1, 1, 'receivable', 500000, '2026-06-12', '2026-07-12', 'open', 'Mock piutang sebagian'),
  (2, 1, 2, 'receivable', 300000, '2026-05-01', '2026-06-01', 'written_off', 'Mock hapus buku'),
  (3, 1, 3, 'payable',    150000, '2026-06-14', NULL,         'open', 'Mock utang toko');
UPDATE debts SET write_off_at = '2026-06-20 11:00:00', write_off_amount = 100000,
  write_off_category_id = 13, write_off_reason = 'Tidak akan dibayar' WHERE id = 2;

INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, debt_id) VALUES
  (1, '2026-06-12', 500000, 'Piutang Budi',        NULL, 'wallet',     1, 'receivable', 1, 'debt', 'posted', 1),
  (1, '2026-06-15', 200000, 'Bayar piutang Budi',  NULL, 'receivable', 1, 'wallet',     1, 'debt', 'posted', 1),
  (1, '2026-05-01', 300000, 'Piutang Sari',        NULL, 'wallet',     1, 'receivable', 2, 'debt', 'posted', 2),
  (1, '2026-05-20', 200000, 'Bayar piutang Sari',  NULL, 'receivable', 2, 'wallet',     1, 'debt', 'posted', 2),
  (1, '2026-06-14', 150000, 'Utang Toko Contoh',   NULL, 'payable',    3, 'wallet',     1, 'debt', 'posted', 3);
