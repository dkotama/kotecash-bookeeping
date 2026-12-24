---
name: kotecash
description: Interact with the kotecash household finance API via the movements ledger — wallets, deposits, portfolios, credit cards, cicilan, budgets, goals, and recurring payments.
version: 2.3.0
---

# KoteCash — AI Agent Skill (v2.2.0)

A household finance ledger built on a single **movements** ledger: every money movement is one row with an explicit source and destination account. Use this skill to record spending, move money between accounts, manage budgets, track debt, schedule recurring payments, and report financial health.

## ⚠️ Critical Rules

1. **NEVER query the database directly.** You have NO database access. The only way to read or write data is the HTTP REST API below. Do not attempt SQL, D1, wrangler, or any DB connection. If the API does not expose it, it does not exist for you.
2. **Always send the Bearer token** on every request via the `Authorization` header. No token = 401.
3. **Capture IDs from create responses.** Categories, wallets, goals, etc. return an `id`. You need those IDs to reference them in transactions, budgets, and earmarks.

## Production URL

```
https://your-worker.example.com
```

All endpoints are prefixed with this base URL. Use this in every request.

## Authentication

```
Authorization: Bearer kote_<your-token>
```

The token is a long-lived API token (`kote_...` prefix). If you receive `401 {"error":"Unauthorized"}`, the token is invalid or revoked — ask the user to regenerate it.

---

## The movements model (read this first)

Every money movement is one row in the `movements` ledger with a **source** (`src_*`) and **destination** (`dst_*`) account. `amount` is always positive; direction is src→dst.

Account kinds: `wallet`, `deposit`, `portfolio`, `credit_card`, `cicilan`, `receivable`, `payable`. A null src means **outside** (income); a null dst means **outside** (expense).

| Real event | src → dst | P&L |
|------------|-----------|-----|
| Salary | `outside → wallet` | income |
| Groceries | `wallet → outside` | expense |
| Wallet→wallet | `wallet → wallet` | — |
| Buy deposito | `wallet → deposit` | — |
| Withdraw deposito | `deposit → wallet` | — |
| Buy/sell investment | `wallet ↔ portfolio` | — |
| Pay cicilan | `wallet → cicilan` | — (debt reduction) |
| CC charge | `credit_card → outside` | expense |
| Pay CC bill | `wallet → credit_card` | — |

**Balances derive from movements** (never stored directly): wallets = `initial_balance` + in − out; deposits = `amount` + in − out; cicilan = `total_utang` − payments; credit cards = `balance` + charges − payments. **Portfolio value** is the latest `balance_history` snapshot minus outflows since (market value isn't a cash movement — update it with `PUT /api/portfolios/:id`).

**P&L** (for budgets/savings): `income` = movements with null src in the month; `expense` = movements with null dst in the month. Debt payments have a real destination so they're automatically excluded from expense.

---

## Setup Order (when seeding fresh data)

You must create dependencies before things that reference them:

1. **Categories** → capture each `id`
2. **Wallets** → capture each `id`
3. **Movements** (reference `category_id` + src/dst accounts) — or use the wallet income/expense shortcuts
4. **Budgets** (reference `category_id` + `month`)
5. **Cicilan, Credit Cards, Deposits, Portfolios** (independent)
6. **Goals** → then **Earmarks** (reference `goal_id` + source)
7. **Recurring templates** (reference src/dst accounts + category)

---

## Endpoints

### Categories — `POST /api/categories`
Create before transactions/budgets.
```json
{ "name": "Makan", "type": "expense", "is_debt_service": false }
```
- `type`: `income` | `expense`
- `is_debt_service`: `true` for fixed debt payments (BRI, CC) → excluded from regular budgets
- `default_scope`: `personal` (default) | `sidejob`. A movement inherits this unless it sets its own `scope`.
- **GET /api/categories** → list. Capture `id`. Includes `default_scope` and `archived_at`. Old categories Reimburse, Subscription, Piutang are archived (not deleted) by the migration script path, not by the schema migration.

### Movements (the ledger) — `POST /api/movements`
The universal write primitive. One row per money movement.
```json
{
  "date": "2026-06-21",
  "amount": 45000,
  "category_id": 3,
  "description": "GoFood lunch",
  "src_kind": "wallet",
  "src_id": 6,
  "dst_kind": null,
  "dst_id": null,
  "tags": ["LUPA"]
}
```
- `amount` must be a **JSON number** that is a positive safe integer (rupiah, no decimals, no strings).
  - Wrong: `{ "amount": "50000" }` -> `400 amount_not_number`
  - Right: `{ "amount": 50000 }`
- `src_kind`/`dst_kind` ∈ `wallet` | `deposit` | `portfolio` | `credit_card` | `cicilan` | `null` (null = outside world). `src_id`/`dst_id` are null when the kind is null. **At least one end must be a real account.**
- **Kinds (`kind`)**: the server assigns `kind` automatically from `src_kind`/`dst_kind` and `category_id`:
  - `transfer` (`wallet` → `wallet`)
  - `card_payment` (`wallet` → `credit_card`)
  - `cicilan_payment` (`wallet` → `cicilan`)
  - `investment` (`wallet` ↔ `deposit` or `portfolio`)
  - `income` (`outside` → `wallet` with income category)
  - `expense` (`wallet` or `credit_card` → `outside` with expense category)
  - `uncategorized` (outside flow without matching category)
  - `adjustment`: send `"kind": "adjustment"` for an opening balance fix. Structure must be `outside → wallet` or `wallet → outside`, `category_id` must be null, and `description` is required as the reason. Old balance fixes stay as `adjustment` movements.
  - `interest`: send `"kind": "interest"` for bank interest. Structure must be `outside → wallet`; `category_id` must be null or an income category. Interest counts as income and appears on its own "Bunga bank" line.
  - `pair`: reimburse or subscription money. Shape `outside → wallet` or `wallet → outside`; requires `pair_id`; `category_id` must be null. Pair gross money is never income or expense; only the closed pair net shows as "Hasil pasangan".
  - `passthrough`: titipan. Same shape as `pair`, requires a pair with `pair_type = "passthrough"`, `category_id` null.
  - `debt`: person debt or receivable. Shape `wallet → receivable/payable` or `receivable/payable → wallet`; requires `debt_id`; `category_id` null. Lending, borrowing, and repayments are never income or expense.
  - `pair_id`, `debt_id`, `scope` are optional on movements. `scope` is `personal` | `sidejob`; omit or null to inherit the category `default_scope` (which defaults to `personal`). `GET` returns `effective_scope` when it is `sidejob` or explicitly set.
- **Category rule**: `category_id` is required only for `income` and `expense`. Structural transfers (`transfer`, `card_payment`, `cicilan_payment`, `investment`), `adjustment`, `interest`, `pair`, `passthrough`, and `debt` do not need a category (interest may use an income category; pair/passthrough/debt must not send one). If you send `kind`, the server validates the matching structure and category rules.
- **Tags**: one category per movement, many tags per movement. Send `tags: ["LUPA", "Project Contoh 2026"]` or `tag_ids: [1, 2]` on `POST`/`PUT` and on each item of `POST /api/movements/batch`. Tags do not change kind or totals. `GET` responses include `tags: [{ id, name, slug, needs_review }]`.
- **Unknown tag names**: rejected with `400 tag_not_found` and `field: "tags"`, unless the request sends `"create_missing_tags": true`. Agents must send that flag explicitly when creating a new tag.
- `GET /api/movements` filters: `?wallet_id=&category=&kind=&month=YYYY-MM&tag=NAMA&q=&pair_id=&debt_id=&scope=personal|sidejob`. `q` searches description and tag names. `tag` matches the tag name or slug. `wallet_id` matches either end. `scope` filters by effective scope. Returns `kind`, `status`, `label`, `tags`, and `effective_scope` when non-default. `POST`/`PUT` accept `pair_id`, `debt_id`, and `scope`.
- `POST /api/movements/batch` → `{ "items": [ {…same shape…}, … ] }`. Validates all rows first; on any error returns `400` with `index` (0-based), `code`, and `field`, and saves zero rows.
- `PUT /api/movements/:id` (full replace), `DELETE /api/movements/:id`. All `PUT` and `DELETE` endpoints return `404 not_found` if no row matched.

> **Backwards compat:** `GET /api/transactions` still works as a **read-only** view (maps movements → old `{type, category_id, …}` shape) so existing consumers keep running. Writes go to `/api/movements`.

### Tags — `/api/tags`
- `GET /api/tags` → active tags with `movement_count`; `?review=1` returns tags that need review (for example `LUPA`).
- `POST /api/tags` → `{ "name": "Project Contoh 2026" }`. Duplicate name/slug returns `400 tag_exists`.
- `PUT /api/tags/:id` → `{ "name": "Nama Baru" }` (rename). `404 not_found` if missing.
- `POST /api/tags/:id/merge` → `{ "into_id": 2 }`. Moves all links to the target tag without duplicates, then archives the source tag.
- `DELETE /api/tags/:id` → archive the tag. Existing movement links stay.
- `GET /api/stats/tags?month=YYYY-MM` or `?period=all` → per-tag `count`, `total`, and `byKind` lines (posted movements only).

### Pairs — `/api/pairs`
Pairs hold reimburse, subscription, and passthrough money across wallets and months. Pair money is never household income or expense; gross movements are excluded and only the closed net result appears as "Hasil pasangan".
- `GET /api/pairs?status=open|closed` → list with partner, expected and actual amounts, result.
- `POST /api/pairs` → `{ "code": "P-001", "pair_type": "reimburse|subscription|passthrough", "title": "...", "partner_name": "Budi" (or partner_person_id), "expected_in": 150000, "expected_out": 120000, "certainty": "sure|unsure", "note": "..." }`. Duplicate code returns `409 pair_code_exists`.
- `GET /api/pairs/:id` → pair detail with `movements`, `actual_in`, `actual_out`, `actual_amount`, `result_type` (`cuan|boncos|impas` when closed, null while open), `result_amount`.
- `PUT /api/pairs/:id` → update `title`, `partner_name` / `partner_person_id`, `expected_in`, `expected_out`, `certainty`, `note`. Unsupported fields return `400 field_not_supported`.
- `POST /api/pairs/:id/movements` → `{ "movement_ids": [4, 5] }` links posted movements to the open pair. Linking does not change amount, date, or wallet. Already paired movements return `400 movement_already_paired`.
- `DELETE /api/pairs/:id/movements/:movementId` → unlink a movement back to the unpaired inbox (amount, date, wallet unchanged).
- `POST /api/pairs/:id/close` → close an open pair. The result is computed from linked movements.
- `POST /api/pairs/:id/reopen` → `{ "reason": "..." }` (required, `400 reason_required`).
- `GET /api/pairs/inbox` → movements that look like pair money but have no pair (`pair_id` null with kind pair/passthrough, legacy Reimburse/Subscription category, or description starting with `[P-`). Returns `items`, `count`, `total_amount`, and `inferred_pair_type`.
- Note: `PUT /api/movements/:id` keeps existing `pair_id` / `debt_id` / `scope` when those fields are not sent.

### Persons and debts — `/api/persons`, `/api/debts`
Person debt and receivables are separate from cicilan and credit cards. Lending, borrowing, and repayments are never income or expense. Remaining is computed from linked `kind = "debt"` movements.
- `GET /api/persons` → list; `POST /api/persons` → `{ "name": "Budi" }` (duplicate returns `409 person_exists`).
- `GET /api/debts?direction=receivable|payable&status=open|settled|written_off` → list with `person_name`, `principal`, `remaining`, `paid_amount`, `due_date`, `status`.
- `POST /api/debts` → `{ "person_name": "Budi" (or person_id), "direction": "receivable|payable", "principal": 500000, "opened_at": "2026-12-11", "due_date": "2027-01-11", "wallet_id": 1, "note": "..." }`. Requires `wallet_id`; creates the opening movement (`wallet → receivable` for receivable, `payable → wallet` for payable) with `kind = "debt"`.
- `GET /api/debts/:id` → debt detail with `remaining`, `paid_amount`, `movements` (opening and payments), and write-off fields.
- `POST /api/debts/:id/pay` → `{ "amount": 200000, "wallet_id": 1, "date": "2026-12-12", "note": "..." }`. Receivable payment is `receivable → wallet` (not income); payable payment is `wallet → payable` (not expense). Overpayment returns `400 amount_exceeds_remaining`. Status becomes `settled` when remaining reaches 0.
- `POST /api/debts/:id/write-off` → `{ "category_id": 5, "reason": "Tidak akan dibayar" }`. Only open receivables. Stores a non-cash expense on the debt (no wallet movement): adds one expense with its category and reason to Stats, and the cash-flow proof adds a line "Hapus buku (tanpa uang keluar)". Payable returns `400 write_off_not_allowed`; non-open returns `400 debt_not_open`.
- Hapus buku does not change any wallet balance.

### Wallets
- `POST /api/wallets` → `{ name, type ("bank"|"e-wallet"|"cash"), account_number, initial_balance }`
- `GET /api/wallets` → each wallet includes **derived** `balance`, `earmarked`, `free`, `activity` (recent movements touching it)
- `POST /api/wallets/:id/income` → `{ amount, category_id, date, description }` (creates `outside → wallet` movement)
- `POST /api/wallets/:id/expense` → same shape (creates `wallet → outside` movement). May return a **warning** if spend exceeds free balance:
  ```json
  { "id": 12, "warning": { "type": "earmark_overspend", "amount": 500000, "free": 200000, "into": 300000, "impactedGoals": ["Umroh"] } }
  ```
  The movement is still recorded. Relay the warning to the user.
- `POST /api/wallets/transfer` → generalized: `{ src_kind?, src_id?, dst_kind?, dst_id?, amount, date, notes }`. Defaults to `wallet`→`wallet`; accepts any account kinds (e.g. `dst_kind:"deposit"` to move cash into a deposito). Also accepts legacy `{ from_wallet_id, to_wallet_id }`.
- `PUT /api/wallets/:id` → update `name` and `account_number`. To edit the opening balance, send `{ "initial_balance": 109500, "reason": "Koreksi saldo awal" }` (reason is required). The server updates the wallet and writes one `wallet_balance_audit` row in the same batch. Response includes `old_value` and `new_value`. Missing `reason` returns `400 reason_required`.
- `GET /api/wallets` includes `initial_balance` and `audit[]` (`old_value`, `new_value`, `reason`, `actor`, `created_at`).
- `DELETE /api/wallets/:id` (cascades its movements)

### Cicilan (installments)
- `POST /api/cicilan` → `{ name, total_utang, monthly_payment, tenor_bulan, bunga_persen, start_date, due_date }`
- `GET /api/cicilan` → includes derived `sisa` (remaining = `total_utang` − payments), `monthsLeft`, `pctPaid`
- `GET /api/cicilan/:id/schedule` → amortization table
- `POST /api/cicilan/:id/pay` → `{ amount, wallet_id (or src_id), date, description, category_id }` (creates `wallet → cicilan` movement; reduces `sisa`; not counted as expense)
- `DELETE` only allowed when `sisa == 0`.

### Credit Cards
- `POST /api/credit-cards` → `{ name, limit_amount, statement_day, due_day, interest_rate, annual_fee }` (no opening balance — charges accumulate via movements)
- `GET /api/credit-cards` → includes derived `balance` (owed), `utilization`, `color`, `available`
- A CC charge = `POST /api/movements` with `src_kind:"credit_card", src_id:<ccId>, dst_kind:null` (+ category). Paying the bill = `POST /api/wallets/transfer` with `dst_kind:"credit_card"`.
- `DELETE` only when derived `balance == 0`

### Budgets
- `POST /api/budgets` → `{ category_id, budget_amount, month ("YYYY-MM") }`
- `GET /api/budgets?month=2026-06` → each row includes computed `actual`, `remaining`, `status` (`UNDER`/`ON TRACK`/`OVER`)
- Debt-service categories are auto-excluded

### Goals & Earmarks
- `POST /api/goals` → `{ name, target_amount, icon }`
- `POST /api/goals/:id/allocate` → `{ source_type ("wallet"|"deposit"|"portfolio"), source_id, amount }` (virtual allocation; does not move real money)
- `DELETE /api/earmarks/:id` → remove an allocation
- `GET /api/goals` → each includes `progress`, `pct`, `reached`, `earmarks[]`

### Assets — Deposits & Portfolios
- **Deposits**: `POST /api/deposits` → `{ bank, amount, rate, tenor_months, start_date, maturity_date, withdrawal_wallet_id }`. `amount` is the principal (also the balance base). `withdrawal_wallet_id` is where it flows on maturity/withdrawal (bound to your default wallet by default).
  - `GET /api/deposits` → includes derived `balance` (= `amount` − withdrawals), `interestEarned`, `maturityValue`, `status`
  - `POST /api/deposits/:id/withdraw` → `{ amount, wallet_id?, interest?, date, description }` (creates `deposit → wallet` movement; optional `interest` creates an `outside → wallet` income movement)
- **Portfolios**: `POST /api/portfolios` → `{ name, value }` (the seed snapshot). Value changes are tracked by **snapshots**, not a single column.
  - `GET /api/portfolios` → each includes derived `currentValue` = latest snapshot − outflows since
  - `PUT /api/portfolios/:id` → **value update** `{ name, value }`: appends a `balance_history` snapshot (paper gain/loss; sets `last_snapshot_at`). Do this weekly/monthly to track growth.
  - `POST /api/portfolios/:id/trade` → `{ amount, wallet_id, direction ("buy"|"sell"), date, description }` (cash movement: buy = `wallet → portfolio`, sell = `portfolio → wallet`)
- Both have `DELETE`.

### Recurring payments — `POST /api/recurring`
Templates that auto-generate movements on a schedule. `GET /api/dashboard` never writes data. The UI calls `POST /api/recurring/sweep` when the app opens; you can call it directly too.
```json
{
  "frequency": "monthly",
  "day_of_month": 5,
  "amount": 150000,
  "description": "BPJS",
  "category_id": 5,
  "src_kind": "wallet", "src_id": 6,
  "dst_kind": null, "dst_id": null,
  "auto_post": 0,
  "next_run": "2026-07-05"
}
```
- `frequency`: `monthly` | `yearly` | `weekly` | `daily`. Monthly uses `day_of_month`; yearly adds `month_of_year`; weekly uses `weekday`.
- `src_*`/`dst_*`/`category_id` define the movement each occurrence creates (same rules as `/api/movements`).
- `auto_post`: defaults to `1`, which creates a `posted` movement (same behavior as before Phase 2). Send `0` explicitly to create a `pending` movement that does not change balances or stats until confirmed. Use `0` for bank deductions such as BPJS.
- `kind`: optional movement kind override for the generated movement.
- **Recurring guards** (in `POST /api/recurring/sweep`): source wallet must exist or the template is held with a warning; a template never creates two movements for the same period; a similar manual entry (same wallet, amount, period, date ±5 days) is linked instead of creating a new movement; skipped periods advance `next_run` without creating a movement.
- `GET /api/recurring` → list templates; `DELETE /api/recurring/:id` → stop one.
- `POST /api/recurring/sweep` → materialize due templates. Returns `{ emitted, posted, pending, linked, skipped, held, warnings }`.
- `POST /api/recurring/:id/skip` → `{ "period": "2026-07" }` skip one period (monthly period is `YYYY-MM`, yearly `YYYY`, weekly/daily `YYYY-MM-DD`).
- `GET /api/recurring/warnings` → `{ warnings: [...] }` with `source_wallet_missing` and `phantom_pending` (pending recurring movement whose date already passed; delete or skip it).
- `POST /api/movements/:id/confirm` → change a `pending` movement to `posted` (404 if no pending row matched).

### Read-only aggregates (use these to answer questions, NOT manual math)
- `GET /api/dashboard?month=2026-06&scope=personal|sidejob` → income, expense, sisa, `scope` (default `personal`), `pairResult` (`count`, `total`, `cuan`, `boncos`, `pairs`; closed pairs net, shown as its own line "Hasil pasangan" under Sisa), `writeOffs`, totalLiquid, totalFree, totalEarmarked, totalCC, totalDeposits, totalPortfolios, totalAssets, totalCicilanSisa, netWorth, savingsRate, savingsTier, dti, dtiTier. Dashboard and stats default to Personal; use `scope=sidejob` for the Sidejob tab.
- `GET /api/stats?month=2026-06&scope=personal|sidejob` or `GET /api/stats?period=all&scope=...` → `byKind` (one line per kind with count and total), `income`, `expense`, `uncategorized` (`count`, `total`), `expenseByCategory` (expense kind only; includes Hapus buku write-offs with their category), `scope`, `pairResult`, `writeOffs` (`count`, `total`, `items` with category and reason), and `proof` (wallet cash-flow proof: `startBalance`, `terms`, `endBalance`, `difference`, `balanced`). Only `posted` movements count. Pair/passthrough gross, debt movements, and write-offs are not income or expense; only the closed pair net is `pairResult`. The proof stays global across scopes and includes term `write_off` labelled "Hapus buku (tanpa uang keluar)" so difference stays 0.
- `GET /api/net-worth` → **6-month historical time-series**, reconstructed as-of each month-end:
  ```json
  { "snapshots": [ { "month": "2026-01", "assets": 73850000, "liabilities": 54500000, "netWorth": 19350000 }, ... ], "delta": 5000000 }
  ```
  Both `assets` and `liabilities` move over time. Wallets/deposits/credit cards/cicilan are reconstructed from dated movements; portfolios from balance_history snapshots. `delta` = last month's net − previous month's net. Use this for growth, not `/api/dashboard` (current-month snapshot only).

### Historical balances
- **All account kinds except portfolios** derive balance from movements, so the net-worth trend reflects the month each movement is dated in.
- **Portfolios** keep an append-only `balance_history` of value snapshots. Every `PUT /api/portfolios/:id` appends a timestamped point; past points are never overwritten. No endpoint reads raw history — it surfaces via `GET /api/net-worth` and the per-portfolio `currentValue`.

### API Tokens
- `POST /api/tokens` → `{ label }` → returns full `token` **once**
- `GET /api/tokens` → list (prefix only)
- `DELETE /api/tokens/:id` → revoke

---

## Currency, Format & Error Codes
- All amounts are **IDR integers** (rupiah, no decimals) sent as a **JSON number**. e.g. `45000` = Rp45.000.
  - Wrong: `"amount": "50000"` -> rejected with `400`
  - Right: `"amount": 50000`
- Dates: `YYYY-MM-DD`. Months: `YYYY-MM`.
- Standard error body: `{ "error": "...", "code": "...", "field": "..." }`
  - `400 amount_required`: amount is missing or null
  - `400 amount_not_number`: amount is not a JSON number (for example a string `"50000"`)
  - `400 amount_not_integer`: amount has decimals or is not a safe integer (for example `1.5`)
  - `400 amount_not_positive`: amount is `<= 0`
  - `400 field_not_supported`: field not supported on this route
  - `400 reason_required`: opening balance edit or adjustment movement is missing its reason (`PUT /api/wallets/:id` uses field `reason`; `adjustment` uses field `description`)
  - `400 period_required`: recurring skip is missing `period`
  - `400 kind_invalid`: unknown `kind` value
  - `400 kind_structure_invalid`: account structure does not match the requested kind
  - `400 kind_not_supported`: kind is reserved for a later phase
  - `400 pair_id_required` / `400 pair_not_found` / `400 pair_closed`: pair movement missing pair, pair missing, or pair already closed
  - `400 pair_code_required` / `400 pair_code_exists` / `400 pair_type_invalid` / `400 certainty_invalid`: pair create/update validation
  - `400 movement_ids_required` / `400 movement_ids_invalid` / `400 movement_already_paired`: pair link validation
  - `400 debt_id_required` / `400 debt_not_found`: debt movement missing debt or debt missing
  - `400 direction_invalid` / `400 person_required` / `400 person_not_found` / `400 person_exists` / `400 name_required`: debt/person validation
  - `400 wallet_id_required` / `400 wallet_not_found`: debt or payment wallet missing
  - `400 debt_not_open` / `400 amount_exceeds_remaining` / `400 write_off_not_allowed`: debt payment or write-off validation
  - `400 scope_invalid`: scope is not `personal` or `sidejob`
  - `400 category_not_found`: category id does not exist on this route
  - `400 category_required`: `income` or `expense` movement is missing `category_id`
  - `400 category_type_mismatch`: category type does not match the requested kind
  - `400 category_not_allowed`: `adjustment` movement sent a category
  - `400 tag_not_found`: tag name or `tag_ids` does not exist and `create_missing_tags` is not true
  - `400 tag_name_required`: tag name is empty
  - `400 tag_exists`: tag name or slug is already used
  - `400 tags_invalid` / `tag_ids_invalid`: tags field is not a list of names / positive integer ids
  - `400 tag_merge_self`: `into_id` is the same as the source tag
  - `404 not_found`: `PUT` or `DELETE` matched no row

## Health Tiers (for interpretation)
- **Savings Rate:** ≥30% Outstanding · ≥20% Excellent · ≥10% Good · <10% Needs Improvement
- **DTI:** <30% Healthy · <50% High · ≥50% Critical

### Prefix dry run (local only)
`scripts/migrate-tag-prefixes.ts` is a read-only dry run. It refuses `--remote` and `--apply`. It prints counts and totals only: pair groups (`[P-001]` to `[P-007]`, `[P-MEI]` map to `pair_id` first with no tag and `P-MEI` certainty unsure), LUPA review queue (`needs_review = 1`), `[Piutang Nama]` person and receivable mapping (no tag), and other tag candidates. Never run it on production data; use seeded mock or mirror fixture data.

## Quick Start (curl)
```bash
TOKEN="kote_..."

# Create a category, capture id
curl -s -X POST https://your-worker.example.com/api/categories \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Makan","type":"expense"}'

# Log an expense from wallet 6 (use the category id from above)
curl -s -X POST https://your-worker.example.com/api/movements \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"date":"2026-06-21","amount":45000,"category_id":1,"src_kind":"wallet","src_id":6,"dst_kind":null,"dst_id":null,"description":"GoFood"}'

# Move cash from a wallet into a deposito (any src/dst kinds)
curl -s -X POST https://your-worker.example.com/api/wallets/transfer \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"src_kind":"wallet","src_id":6,"dst_kind":"deposit","dst_id":1,"amount":5000000,"date":"2026-06-21","notes":"Buy deposito"}'

# Schedule a monthly recurring bill
curl -s -X POST https://your-worker.example.com/api/recurring \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"frequency":"monthly","day_of_month":5,"amount":150000,"description":"BPJS","category_id":5,"src_kind":"wallet","src_id":6,"dst_kind":null,"dst_id":null,"next_run":"2026-07-05"}'

# Ask for this month's health
curl -s https://your-worker.example.com/api/dashboard \
  -H "Authorization: Bearer $TOKEN"

# 6-month net-worth growth trend (assets/liabilities/net per month)
curl -s https://your-worker.example.com/api/net-worth \
  -H "Authorization: Bearer $TOKEN"
```
