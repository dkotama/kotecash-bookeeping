export interface Earmark {
  goal_id: number;
  source_type: string; // 'wallet' | 'deposit' | 'portfolio'
  source_id: number;
  amount: number;
}

export interface AmortizationRecord {
  month: number;
  monthly: number;
  principalPayment: number;
  interestPayment: number;
  remaining: number;
}

export interface ScenarioResult {
  newIncome: number;
  newExpense: number;
  newNet: number;
  newSR: number;
  newDTI: number;
}

export const MOVEMENT_KINDS = [
  "income",
  "expense",
  "transfer",
  "adjustment",
  "interest",
  "pair",
  "passthrough",
  "debt",
  "card_payment",
  "cicilan_payment",
  "investment",
  "uncategorized",
] as const;

export type MovementKind = (typeof MOVEMENT_KINDS)[number];

export const KIND_META: Record<MovementKind, { label: string; icon: string }> = {
  income: { label: "Pemasukan", icon: "arrow-down-left" },
  expense: { label: "Pengeluaran", icon: "shopping-cart" },
  transfer: { label: "Transfer", icon: "arrow-left-right" },
  adjustment: { label: "Penyesuaian saldo", icon: "scale" },
  interest: { label: "Bunga bank", icon: "percent" },
  pair: { label: "Reimburse atau Langganan", icon: "repeat-2" },
  passthrough: { label: "Titipan", icon: "hand-coins" },
  debt: { label: "Utang atau Piutang", icon: "handshake" },
  card_payment: { label: "Bayar kartu kredit", icon: "credit-card" },
  cicilan_payment: { label: "Bayar cicilan", icon: "landmark" },
  investment: { label: "Investasi", icon: "piggy-bank" },
  uncategorized: { label: "? Belum jelas", icon: "circle-help" },
};

export type AmountErrorCode =
  | "amount_required"
  | "amount_not_number"
  | "amount_not_integer"
  | "amount_not_positive";

export type ParseAmountResult =
  | { ok: true; value: number }
  | { ok: false; error: string; code: AmountErrorCode; field: string };

/**
 * Validates that an input is a positive safe integer JSON number (IDR rupiah).
 */
export function parseAmount(value: unknown, field = "amount"): ParseAmountResult {
  if (value === undefined || value === null) {
    return {
      ok: false,
      error: "Jumlah wajib diisi.",
      code: "amount_required",
      field,
    };
  }
  if (typeof value !== "number" || Number.isNaN(value)) {
    return {
      ok: false,
      error: "Jumlah harus angka bulat rupiah, bukan teks. Contoh: 45000",
      code: "amount_not_number",
      field,
    };
  }
  if (!Number.isSafeInteger(value)) {
    return {
      ok: false,
      error: "Jumlah harus angka bulat rupiah tanpa desimal. Contoh: 45000",
      code: "amount_not_integer",
      field,
    };
  }
  if (value <= 0) {
    return {
      ok: false,
      error: "Jumlah harus lebih besar dari 0.",
      code: "amount_not_positive",
      field,
    };
  }
  return { ok: true, value };
}

export interface ClassifyInput {
  src_kind: string | null | undefined;
  dst_kind: string | null | undefined;
  category_type?: string | null;
}

/**
 * Classifies a movement into its Phase 1 kind from structure first, then category type for outside flows.
 */
export function classifyMovement(input: ClassifyInput): MovementKind {
  const src = input.src_kind ?? null;
  const dst = input.dst_kind ?? null;
  const catType = input.category_type ?? null;

  if (src === "wallet" && dst === "wallet") return "transfer";
  if (src === "wallet" && dst === "credit_card") return "card_payment";
  if (src === "wallet" && dst === "cicilan") return "cicilan_payment";
  if (
    (src === "wallet" && (dst === "deposit" || dst === "portfolio")) ||
    ((src === "deposit" || src === "portfolio") && dst === "wallet")
  ) {
    return "investment";
  }

  if (src === null && catType === "income") return "income";
  if (dst === null && (src === "wallet" || src === "credit_card") && catType === "expense") {
    return "expense";
  }

  return "uncategorized";
}

export function effectiveKind(m: {
  kind?: string | null;
  src_kind: string | null;
  dst_kind: string | null;
  category_type?: string | null;
}): MovementKind {
  if (m.kind && m.kind in KIND_META && m.kind !== "uncategorized") {
    return m.kind as MovementKind;
  }
  return classifyMovement({
    src_kind: m.src_kind,
    dst_kind: m.dst_kind,
    category_type: m.category_type,
  });
}

export function movementLabel(
  categoryName: string | null | undefined,
  kind: MovementKind | string | null | undefined
): string {
  if (categoryName) return categoryName;
  const k = (kind && kind in KIND_META ? kind : "uncategorized") as MovementKind;
  return KIND_META[k].label;
}

export interface Movement {
  id?: number;
  src_kind: string | null;
  src_id: number | null;
  dst_kind: string | null;
  dst_id: number | null;
  amount: number;
  date: string;
  category_id?: number | null;
  kind?: MovementKind | string;
  status?: string;
}

export interface Snapshot {
  entity_kind: string;
  entity_id: number;
  amount: number;
  recorded_at: string;
}

/**
 * Calculates total earmarked amount for a wallet
 */
export function walletEarmarked(walletId: number, earmarks: Earmark[]): number {
  return earmarks
    .filter(e => e.source_type === 'wallet' && e.source_id === walletId)
    .reduce((sum, e) => sum + e.amount, 0);
}

/**
 * Calculates free spendable balance of a wallet
 */
export function walletFree(balance: number, earmarked: number): number {
  return balance - earmarked;
}

/**
 * Calculates total earmarked progress towards a goal
 */
export function goalProgress(goalId: number, earmarks: Earmark[]): number {
  return earmarks
    .filter(e => e.goal_id === goalId)
    .reduce((sum, e) => sum + e.amount, 0);
}

/**
 * Calculates potential savings rate
 */
export function savingsRate(income: number, expense: number): number {
  if (income <= 0) return 0;
  return (income - expense) / income;
}

/**
 * Calculates debt-to-income ratio
 */
export function dtiRatio(income: number, monthlyDebt: number): number {
  if (income <= 0) return 0;
  return monthlyDebt / income;
}

/**
 * Determines budget status based on actual vs budget spending
 */
export function budgetStatus(actual: number, budget: number): 'OVER' | 'ON TRACK' | 'UNDER' {
  if (budget <= 0) {
    return actual > 0 ? 'OVER' : 'UNDER';
  }
  const ratio = actual / budget;
  if (ratio > 1.00) return 'OVER';
  if (ratio > 0.90) return 'ON TRACK';
  return 'UNDER';
}

/**
 * Returns color string for credit card utilization based on balance and limit
 */
export function ccUtilizationColor(balance: number, limit: number): 'red' | 'amber' | 'green' {
  if (limit <= 0) {
    return balance > 0 ? 'red' : 'green';
  }
  const utilization = balance / limit;
  if (utilization > 0.50) return 'red';
  if (utilization > 0.30) return 'amber';
  return 'green';
}

/**
 * Generates an amortization schedule for installment debt
 */
export function amortizationSchedule(
  sisa: number,
  bunga: number,
  monthly: number,
  monthsLeft: number
): AmortizationRecord[] {
  const schedule: AmortizationRecord[] = [];
  let remaining = sisa;
  const monthlyRate = bunga / 100 / 12;

  for (let month = 1; month <= monthsLeft; month++) {
    let interestPayment = Math.round(remaining * monthlyRate);
    let principalPayment = monthly - interestPayment;

    if (month === monthsLeft) {
      principalPayment = remaining;
      interestPayment = monthly - principalPayment;
    }

    remaining -= principalPayment;
    if (month === monthsLeft) {
      remaining = 0;
    }

    schedule.push({
      month,
      monthly,
      principalPayment,
      interestPayment,
      remaining,
    });
  }

  return schedule;
}

/**
 * Simulates a what-if scenario for changes in income/expenses
 */
export function newScenario(
  income: number,
  expense: number,
  incomeChangePct: number,
  expenseChangePct: number,
  totalMonthlyDebt: number
): ScenarioResult {
  const newIncome = income * (1 + incomeChangePct / 100);
  const newExpense = expense * (1 + expenseChangePct / 100);
  const newNet = newIncome - newExpense;
  const newSR = newIncome > 0 ? newNet / newIncome : 0;
  const newDTI = newIncome > 0 ? totalMonthlyDebt / newIncome : 0;

  return {
    newIncome,
    newExpense,
    newNet,
    newSR,
    newDTI,
  };
}

const LIABILITY_KINDS = new Set(['cicilan', 'credit_card']);

/**
 * Current balance of any account kind EXCEPT portfolio (use portfolioValue for that).
 * base = wallets.initial_balance / cicilan.total_utang / 0 otherwise.
 * Asset: dst adds, src subtracts. Liability: src adds to owed, dst reduces owed.
 */
export function accountBalance(
  kind: string,
  id: number,
  base: number,
  movements: Movement[]
): number {
  const isLiability = LIABILITY_KINDS.has(kind);
  let bal = base;
  for (const m of movements) {
    if (m.status === "pending") continue;
    if (m.src_kind === kind && m.src_id === id) bal += isLiability ? m.amount : -m.amount;
    if (m.dst_kind === kind && m.dst_id === id) bal += isLiability ? -m.amount : m.amount;
  }
  return bal;
}

/**
 * Portfolio current value = latest balance_history snapshot − Σ outflows since.
 */
export function portfolioValue(
  portfolioId: number,
  snapshots: Snapshot[],
  movements: Movement[]
): number {
  const ours = snapshots
    .filter((s) => s.entity_kind === 'portfolio' && s.entity_id === portfolioId)
    .sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : -1));
  if (!ours.length) return 0;
  const latest = ours[0];
  const cutoff = latest.recorded_at.slice(0, 10);
  const outflows = movements
    .filter((m) => m.status !== "pending" && m.src_kind === 'portfolio' && m.src_id === portfolioId && m.date > cutoff)
    .reduce((s, m) => s + m.amount, 0);
  return latest.amount - outflows;
}

/**
 * Income/expense for a 'YYYY-MM' from a movement set.
 * When categories are provided (or movements carry kind), uses the same kind rule as statsByKind:
 * income = kind 'income' | 'interest', expense = kind 'expense' (uncategorized excluded).
 * Falls back to src_kind/dst_kind only for legacy unit-test inputs without kind or categories.
 */
export function pnl(movements: Movement[], month: string, categories?: CategoryInfo[]) {
  if (categories) {
    const s = statsByKind(movements, categories, month);
    return { income: s.income, expense: s.expense };
  }
  let income = 0;
  let expense = 0;
  for (const m of movements) {
    if (m.status === "pending") continue;
    if (!m.date.startsWith(month)) continue;
    if (m.kind && m.kind in KIND_META) {
      if (m.kind === "income" || m.kind === "interest") income += m.amount;
      else if (m.kind === "expense") expense += m.amount;
    } else {
      if (m.src_kind === null) income += m.amount;
      if (m.dst_kind === null) expense += m.amount;
    }
  }
  return { income, expense };
}

export interface CategoryInfo {
  id: number;
  name: string;
  type: string;
}

export interface KindStatLine {
  kind: MovementKind;
  label: string;
  icon: string;
  count: number;
  total: number;
}

export interface ExpenseByCategoryLine {
  category_id: number | null;
  category_name: string;
  count: number;
  total: number;
}

export interface StatsByKindResult {
  period: string;
  byKind: KindStatLine[];
  income: number;
  expense: number;
  uncategorized: { count: number; total: number };
  expenseByCategory: ExpenseByCategoryLine[];
}

function resolveKind(m: Movement, catMap: Map<number, CategoryInfo>): MovementKind {
  const catType = m.category_id != null ? catMap.get(m.category_id)?.type ?? null : null;
  return effectiveKind({
    kind: m.kind,
    src_kind: m.src_kind,
    dst_kind: m.dst_kind,
    category_type: catType,
  });
}

/**
 * Aggregates posted movements by kind and expense category for a month ('YYYY-MM') or 'all'.
 */
export function statsByKind(
  movements: Movement[],
  categories: CategoryInfo[],
  period: string
): StatsByKindResult {
  const catMap = new Map<number, CategoryInfo>();
  for (const c of categories) catMap.set(c.id, c);

  const kindMap = new Map<MovementKind, { count: number; total: number }>();
  const expCatMap = new Map<number | null, { category_name: string; count: number; total: number }>();

  let income = 0;
  let expense = 0;
  let uncatCount = 0;
  let uncatTotal = 0;

  for (const m of movements) {
    if (m.status === "pending") continue;
    if (period !== "all" && !m.date.startsWith(period)) continue;

    const kind = resolveKind(m, catMap);
    const prev = kindMap.get(kind) ?? { count: 0, total: 0 };
    prev.count += 1;
    prev.total += m.amount;
    kindMap.set(kind, prev);

    if (kind === "income" || kind === "interest") {
      income += m.amount;
    } else if (kind === "expense") {
      expense += m.amount;
      const cid = m.category_id ?? null;
      const cname = cid !== null ? catMap.get(cid)?.name ?? "Lainnya" : "Lainnya";
      const prevCat = expCatMap.get(cid) ?? { category_name: cname, count: 0, total: 0 };
      prevCat.count += 1;
      prevCat.total += m.amount;
      expCatMap.set(cid, prevCat);
    } else if (kind === "uncategorized") {
      uncatCount += 1;
      uncatTotal += m.amount;
    }
  }

  const byKind: KindStatLine[] = [];
  for (const k of MOVEMENT_KINDS) {
    const entry = kindMap.get(k);
    if (!entry) continue;
    byKind.push({
      kind: k,
      label: KIND_META[k].label,
      icon: KIND_META[k].icon,
      count: entry.count,
      total: entry.total,
    });
  }

  const expenseByCategory: ExpenseByCategoryLine[] = Array.from(expCatMap.entries())
    .map(([category_id, v]) => ({ category_id, ...v }))
    .sort((a, b) => b.total - a.total);

  return {
    period,
    byKind,
    income,
    expense,
    uncategorized: { count: uncatCount, total: uncatTotal },
    expenseByCategory,
  };
}

export interface WalletBase {
  id: number;
  initial_balance: number;
}

export interface CashFlowTerm {
  kind: MovementKind;
  label: string;
  inflow: number;
  outflow: number;
  net: number;
}

export interface CashFlowProofResult {
  startBalance: number;
  endBalance: number;
  actualChange: number;
  explainedChange: number;
  difference: number;
  balanced: boolean;
  terms: CashFlowTerm[];
}

/**
 * Computes the wallet cash-flow proof for a month ('YYYY-MM') or 'all'.
 * Sum of all wallet-touching terms by kind must equal endBalance - startBalance (difference = 0).
 */
export function cashFlowProof(
  wallets: WalletBase[],
  movements: Movement[],
  period: string,
  categories: CategoryInfo[] = []
): CashFlowProofResult {
  const catMap = new Map<number, CategoryInfo>();
  for (const c of categories) catMap.set(c.id, c);

  const walletIds = new Set(wallets.map((w) => w.id));
  const posted = movements.filter((m) => m.status !== "pending");

  const startMovements =
    period === "all" ? [] : posted.filter((m) => m.date < `${period}-01`);
  const endMovements =
    period === "all" ? posted : posted.filter((m) => m.date <= `${period}-31`);
  const periodMovements =
    period === "all" ? posted : posted.filter((m) => m.date.startsWith(period));

  const startBalance = wallets.reduce(
    (s, w) => s + accountBalance("wallet", w.id, w.initial_balance, startMovements),
    0
  );
  const endBalance = wallets.reduce(
    (s, w) => s + accountBalance("wallet", w.id, w.initial_balance, endMovements),
    0
  );

  const termMap = new Map<MovementKind, { inflow: number; outflow: number; net: number }>();

  for (const m of periodMovements) {
    const inW = m.dst_kind === "wallet" && m.dst_id !== null && walletIds.has(m.dst_id) ? m.amount : 0;
    const outW = m.src_kind === "wallet" && m.src_id !== null && walletIds.has(m.src_id) ? m.amount : 0;
    if (inW === 0 && outW === 0) continue;

    const kind = resolveKind(m, catMap);
    const prev = termMap.get(kind) ?? { inflow: 0, outflow: 0, net: 0 };
    prev.inflow += inW;
    prev.outflow += outW;
    prev.net += inW - outW;
    termMap.set(kind, prev);
  }

  const terms: CashFlowTerm[] = [];
  let explainedChange = 0;
  for (const k of MOVEMENT_KINDS) {
    const entry = termMap.get(k);
    if (!entry) continue;
    explainedChange += entry.net;
    terms.push({
      kind: k,
      label: KIND_META[k].label,
      inflow: entry.inflow,
      outflow: entry.outflow,
      net: entry.net,
    });
  }

  const actualChange = endBalance - startBalance;
  const difference = actualChange - explainedChange;

  return {
    startBalance,
    endBalance,
    actualChange,
    explainedChange,
    difference,
    balanced: difference === 0,
    terms,
  };
}
