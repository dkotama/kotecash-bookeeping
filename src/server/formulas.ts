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

export interface KindCategoryInput {
  kind: string;
  src_kind: string | null | undefined;
  dst_kind: string | null | undefined;
  category_id?: number | null;
  category_type?: string | null;
  description?: string | null;
  pair_id?: number | null;
  debt_id?: number | null;
}

export type KindCategoryError = { error: string; code: string; field: string };

export function validateKindCategory(
  input: KindCategoryInput
): { ok: true } | ({ ok: false } & KindCategoryError) {
  const kind = input.kind;
  if (!(MOVEMENT_KINDS as readonly string[]).includes(kind)) {
    return {
      ok: false,
      error: "Jenis gerakan tidak dikenal.",
      code: "kind_invalid",
      field: "kind",
    };
  }
  const src = input.src_kind ?? null;
  const dst = input.dst_kind ?? null;
  const catType = input.category_type ?? null;
  const hasCat = input.category_id !== undefined && input.category_id !== null;

  if (kind === "adjustment") {
    if (!String(input.description ?? "").trim()) {
      return {
        ok: false,
        error: "Alasan penyesuaian saldo wajib diisi.",
        code: "reason_required",
        field: "description",
      };
    }
    if (hasCat) {
      return {
        ok: false,
        error: "Penyesuaian saldo tidak memakai kategori.",
        code: "category_not_allowed",
        field: "category_id",
      };
    }
    const outsideIn = src === null && dst === "wallet";
    const outsideOut = src === "wallet" && dst === null;
    if (!outsideIn && !outsideOut) {
      return {
        ok: false,
        error: "Penyesuaian saldo harus dari luar ke dompet atau dari dompet ke luar.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
  }

  if (kind === "interest") {
    if (!(src === null && dst === "wallet")) {
      return {
        ok: false,
        error: "Bunga bank harus dari luar ke dompet.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
    if (hasCat && catType !== "income") {
      return {
        ok: false,
        error: "Kategori bunga bank harus kosong atau bertipe pemasukan.",
        code: "category_type_mismatch",
        field: "category_id",
      };
    }
  }

  if (kind === "income") {
    if (!hasCat) {
      return {
        ok: false,
        error: "Kategori pemasukan wajib diisi.",
        code: "category_required",
        field: "category_id",
      };
    }
    if (catType !== "income") {
      return {
        ok: false,
        error: "Kategori pemasukan harus bertipe pemasukan.",
        code: "category_type_mismatch",
        field: "category_id",
      };
    }
    if (src !== null) {
      return {
        ok: false,
        error: "Pemasukan harus dari luar ke dompet.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
  }

  if (kind === "expense") {
    if (!hasCat) {
      return {
        ok: false,
        error: "Kategori pengeluaran wajib diisi.",
        code: "category_required",
        field: "category_id",
      };
    }
    if (catType !== "expense") {
      return {
        ok: false,
        error: "Kategori pengeluaran harus bertipe pengeluaran.",
        code: "category_type_mismatch",
        field: "category_id",
      };
    }
    if (dst !== null) {
      return {
        ok: false,
        error: "Pengeluaran harus dari dompet ke luar.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
  }

  if (["transfer", "card_payment", "cicilan_payment", "investment"].includes(kind)) {
    if (classifyMovement({ src_kind: src, dst_kind: dst }) !== kind) {
      return {
        ok: false,
        error: "Struktur akun tidak cocok dengan jenis gerakan.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
  }

  if (kind === "pair" || kind === "passthrough") {
    const outsideIn = src === null && dst === "wallet";
    const outsideOut = src === "wallet" && dst === null;
    if (!outsideIn && !outsideOut) {
      return {
        ok: false,
        error: "Gerakan pasangan harus dari luar ke dompet atau dari dompet ke luar.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
    if (!input.pair_id) {
      return {
        ok: false,
        error: "Pasangan wajib dipilih.",
        code: "pair_id_required",
        field: "pair_id",
      };
    }
    if (hasCat && catType !== "neutral") {
      return {
        ok: false,
        error: "Gerakan pasangan tidak memakai kategori.",
        code: "category_not_allowed",
        field: "category_id",
      };
    }
  }

  if (kind === "debt") {
    const isDebt = (k: string | null) => k === "receivable" || k === "payable";
    const validStructure =
      (src === "wallet" && isDebt(dst)) || (isDebt(src) && dst === "wallet");
    if (!validStructure) {
      return {
        ok: false,
        error: "Gerakan utang harus antara dompet dan akun utang atau piutang.",
        code: "kind_structure_invalid",
        field: "kind",
      };
    }
    if (!input.debt_id) {
      return {
        ok: false,
        error: "Utang atau piutang wajib dipilih.",
        code: "debt_id_required",
        field: "debt_id",
      };
    }
    if (hasCat) {
      return {
        ok: false,
        error: "Gerakan utang tidak memakai kategori.",
        code: "category_not_allowed",
        field: "category_id",
      };
    }
  }

  return { ok: true };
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
  if (
    (src === "wallet" && (dst === "receivable" || dst === "payable")) ||
    ((src === "receivable" || src === "payable") && dst === "wallet")
  ) {
    return "debt";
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

export function slugifyTag(name: string): string {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface ParsedBracketPrefixes {
  pairCodes: string[];
  receivableNames: string[];
  tags: { name: string; needs_review: boolean }[];
  description: string;
  originalDescription: string;
}

/**
 * Reads leading bracket prefixes from a description.
 * Pair and receivable prefixes are identified but never turned into tags.
 */
export function parseBracketPrefixes(description: string | null | undefined): ParsedBracketPrefixes {
  const original = String(description ?? "");
  let rest = original.trim();
  const pairCodes: string[] = [];
  const receivableNames: string[] = [];
  const tags: { name: string; needs_review: boolean }[] = [];
  const seenTags = new Set<string>();

  while (rest.startsWith("[")) {
    const close = rest.indexOf("]");
    if (close <= 1) break;
    const content = rest.slice(1, close).trim();
    if (!content) break;
    rest = rest.slice(close + 1).trimStart();

    const pairMatch = content.match(/^P-(?:\d{3}|MEI)$/i);
    if (pairMatch) {
      const code = content.toUpperCase();
      if (!pairCodes.includes(code)) pairCodes.push(code);
      continue;
    }
    const receivableMatch = content.match(/^Piutang\s+(.+)$/i);
    if (receivableMatch) {
      const person = receivableMatch[1].trim();
      if (person && !receivableNames.includes(person)) receivableNames.push(person);
      continue;
    }

    const name = content.replace(/\s+/g, " ").trim();
    const slug = slugifyTag(name);
    if (!slug || seenTags.has(slug)) continue;
    seenTags.add(slug);
    tags.push({ name, needs_review: slug === "lupa" });
  }

  return {
    pairCodes,
    receivableNames,
    tags,
    description: rest.trim(),
    originalDescription: original,
  };
}

export interface TagPrefixMovementInput {
  id: number;
  user_id?: number;
  description?: string | null;
  amount?: number;
}

export interface TagPrefixUpdate {
  id: number;
  user_id?: number;
  originalDescription: string;
  description: string;
  tags: { name: string; needs_review: boolean }[];
}

export interface TagPrefixMigrationPlan {
  scanned: number;
  eligibleMovements: number;
  skippedPairMovements: number;
  skippedReceivableMovements: number;
  unchangedMovements: number;
  tagLinks: number;
  uniqueTags: number;
  lupaMovements: number;
  totalAmount: number;
  updates: TagPrefixUpdate[];
}

/**
 * Plans the Phase 3 bracket-prefix migration. Pair and receivable prefixes are left untouched.
 */
export function planTagPrefixMigration(movements: TagPrefixMovementInput[]): TagPrefixMigrationPlan {
  const plan: TagPrefixMigrationPlan = {
    scanned: movements.length,
    eligibleMovements: 0,
    skippedPairMovements: 0,
    skippedReceivableMovements: 0,
    unchangedMovements: 0,
    tagLinks: 0,
    uniqueTags: 0,
    lupaMovements: 0,
    totalAmount: 0,
    updates: [],
  };
  const uniqueTags = new Set<string>();

  for (const m of movements) {
    if (!m.description || !m.description.trimStart().startsWith("[")) {
      plan.unchangedMovements += 1;
      continue;
    }
    const parsed = parseBracketPrefixes(m.description);
    if (parsed.pairCodes.length > 0 || parsed.receivableNames.length > 0) {
      if (parsed.pairCodes.length > 0) plan.skippedPairMovements += 1;
      if (parsed.receivableNames.length > 0) plan.skippedReceivableMovements += 1;
      continue;
    }
    if (!parsed.tags.length) {
      plan.unchangedMovements += 1;
      continue;
    }
    plan.eligibleMovements += 1;
    plan.tagLinks += parsed.tags.length;
    plan.totalAmount += Number(m.amount || 0);
    if (parsed.tags.some((t) => t.needs_review)) plan.lupaMovements += 1;
    for (const t of parsed.tags) uniqueTags.add(slugifyTag(t.name));
    plan.updates.push({
      id: m.id,
      user_id: m.user_id,
      originalDescription: parsed.originalDescription,
      description: parsed.description,
      tags: parsed.tags,
    });
  }
  plan.uniqueTags = uniqueTags.size;
  return plan;
}

export interface BracketPrefixDryRunMovementInput {
  id: number;
  description?: string | null;
  amount?: number;
  src_kind?: string | null;
  dst_kind?: string | null;
  category_name?: string | null;
}

export interface DryRunPairGroup {
  code: string;
  pair_type: "reimburse" | "subscription";
  certainty: "sure" | "unsure";
  count: number;
  total_amount: number;
  expected_in: number;
  expected_out: number;
  movement_ids: number[];
}

export interface DryRunReceivable {
  person_name: string;
  count: number;
  total_lent: number;
  total_repaid: number;
  movement_ids: number[];
}

export interface BracketPrefixDryRunPlan {
  scanned: number;
  pair_groups: DryRunPairGroup[];
  pair_movement_count: number;
  pair_total_amount: number;
  lupa_movement_count: number;
  lupa_total_amount: number;
  lupa_tag_name: string;
  lupa_needs_review: boolean;
  receivables: DryRunReceivable[];
  receivable_movement_count: number;
  receivable_total_amount: number;
  tag_movement_count: number;
  tag_link_count: number;
  unique_tags: number;
  tag_total_amount: number;
  unchanged_movement_count: number;
  grand_total_amount: number;
}

/**
 * Read-only plan for the bracket-prefix dry run: pairs first (no tag), then receivables,
 * then tags (LUPA goes to the review queue). Prints counts and totals only.
 */
export function planBracketPrefixDryRun(
  movements: BracketPrefixDryRunMovementInput[]
): BracketPrefixDryRunPlan {
  const pairMap = new Map<string, DryRunPairGroup>();
  const recvMap = new Map<string, DryRunReceivable>();
  const uniqueTags = new Set<string>();
  let pairMovementCount = 0;
  let pairTotal = 0;
  let lupaCount = 0;
  let lupaTotal = 0;
  let receivableMovementCount = 0;
  let receivableTotal = 0;
  let tagMovementCount = 0;
  let tagLinkCount = 0;
  let tagTotal = 0;
  let unchanged = 0;
  let grandTotal = 0;

  for (const m of movements) {
    const amount = Number(m.amount || 0);
    grandTotal += amount;
    if (!m.description || !m.description.trimStart().startsWith("[")) {
      unchanged += 1;
      continue;
    }
    const parsed = parseBracketPrefixes(m.description);
    if (parsed.pairCodes.length > 0) {
      const code = parsed.pairCodes[0];
      const pairType: "reimburse" | "subscription" =
        String(m.category_name || "").toLowerCase() === "subscription" ? "subscription" : "reimburse";
      const group = pairMap.get(code) ?? {
        code,
        pair_type: pairType,
        certainty: code.endsWith("-MEI") ? "unsure" : "sure",
        count: 0,
        total_amount: 0,
        expected_in: 0,
        expected_out: 0,
        movement_ids: [],
      };
      group.count += 1;
      group.total_amount += amount;
      if (m.dst_kind === "wallet") group.expected_in += amount;
      if (m.src_kind === "wallet") group.expected_out += amount;
      group.movement_ids.push(m.id);
      pairMap.set(code, group);
      pairMovementCount += 1;
      pairTotal += amount;
      continue;
    }
    if (parsed.receivableNames.length > 0) {
      const person = parsed.receivableNames[0];
      const recv = recvMap.get(person) ?? {
        person_name: person,
        count: 0,
        total_lent: 0,
        total_repaid: 0,
        movement_ids: [],
      };
      recv.count += 1;
      if (m.src_kind === "wallet") recv.total_lent += amount;
      if (m.dst_kind === "wallet") recv.total_repaid += amount;
      recv.movement_ids.push(m.id);
      recvMap.set(person, recv);
      receivableMovementCount += 1;
      receivableTotal += amount;
      continue;
    }
    if (!parsed.tags.length) {
      unchanged += 1;
      continue;
    }
    for (const t of parsed.tags) {
      const slug = slugifyTag(t.name);
      uniqueTags.add(slug);
      if (slug === "lupa") {
        lupaCount += 1;
        lupaTotal += amount;
      } else {
        tagLinkCount += 1;
      }
    }
    tagMovementCount += 1;
    tagTotal += amount;
  }

  return {
    scanned: movements.length,
    pair_groups: Array.from(pairMap.values()).sort((a, b) => a.code.localeCompare(b.code)),
    pair_movement_count: pairMovementCount,
    pair_total_amount: pairTotal,
    lupa_movement_count: lupaCount,
    lupa_total_amount: lupaTotal,
    lupa_tag_name: "LUPA",
    lupa_needs_review: true,
    receivables: Array.from(recvMap.values()).sort((a, b) => a.person_name.localeCompare(b.person_name)),
    receivable_movement_count: receivableMovementCount,
    receivable_total_amount: receivableTotal,
    tag_movement_count: tagMovementCount,
    tag_link_count: tagLinkCount,
    unique_tags: uniqueTags.size,
    tag_total_amount: tagTotal,
    unchanged_movement_count: unchanged,
    grand_total_amount: grandTotal,
  };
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
  pair_id?: number | null;
  debt_id?: number | null;
  scope?: string | null;
  effective_scope?: string;
  description?: string | null;
}

export type MovementScope = "personal" | "sidejob";

/** Effective scope: explicit movement scope, then category default, then personal. */
export function effectiveScope(
  movement: { scope?: string | null },
  category?: { default_scope?: string | null } | null
): MovementScope {
  if (movement.scope === "personal" || movement.scope === "sidejob") return movement.scope;
  if (category?.default_scope === "sidejob") return "sidejob";
  return "personal";
}

export function filterMovementsByScope<T extends { scope?: string | null; category_id?: number | null }>(
  movements: T[],
  categories: CategoryInfo[],
  scope: string
): T[] {
  const catMap = new Map<number, CategoryInfo>();
  for (const c of categories) catMap.set(c.id, c);
  return movements.filter((m) => {
    const cat = m.category_id != null ? catMap.get(m.category_id) ?? null : null;
    return effectiveScope(m, cat) === scope;
  });
}

export interface PairAmountInput {
  amount: number;
  src_kind: string | null;
  dst_kind: string | null;
  status?: string;
}

export interface PairResult {
  actual_in: number;
  actual_out: number;
  actual_amount: number;
  result_type: "cuan" | "boncos" | "impas";
}

/** Pair money in/out and net result from linked posted movements. */
export function pairResult(movements: PairAmountInput[]): PairResult {
  let actual_in = 0;
  let actual_out = 0;
  for (const m of movements) {
    if (m.status === "pending") continue;
    if (m.dst_kind === "wallet") actual_in += m.amount;
    if (m.src_kind === "wallet") actual_out += m.amount;
  }
  const actual_amount = actual_in - actual_out;
  return {
    actual_in,
    actual_out,
    actual_amount,
    result_type: actual_amount > 0 ? "cuan" : actual_amount < 0 ? "boncos" : "impas",
  };
}

export interface DebtBalanceInput {
  amount: number;
  src_kind: string | null;
  src_id: number | null;
  dst_kind: string | null;
  dst_id: number | null;
  status?: string;
}

/** Remaining amount of a person debt or receivable from its linked debt movements. */
export function debtRemaining(debt: { id: number; direction: string }, movements: DebtBalanceInput[]): number {
  const kind = debt.direction === "payable" ? "payable" : "receivable";
  return accountBalance(kind, debt.id, 0, movements as Movement[]);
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

const LIABILITY_KINDS = new Set(['cicilan', 'credit_card', 'payable']);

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
  default_scope?: string | null;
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
  kind: MovementKind | "write_off";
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
  categories: CategoryInfo[] = [],
  writeOffTotal = 0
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

  if (writeOffTotal > 0) {
    const prev = termMap.get("expense") ?? { inflow: 0, outflow: 0, net: 0 };
    prev.outflow += writeOffTotal;
    prev.net -= writeOffTotal;
    termMap.set("expense", prev);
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
  if (writeOffTotal > 0) {
    explainedChange += writeOffTotal;
    terms.push({
      kind: "write_off",
      label: "Hapus buku (tanpa uang keluar)",
      inflow: writeOffTotal,
      outflow: 0,
      net: writeOffTotal,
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

export interface PairSummaryInput {
  id: number;
  code: string;
  title?: string | null;
  status: string;
  closed_at?: string | null;
  partner_name?: string | null;
}

export interface PairSummaryItem {
  id: number;
  code: string;
  title: string | null;
  partner_name: string | null;
  result_type: "cuan" | "boncos" | "impas";
  result_amount: number;
  closed_at: string | null;
}

export interface PairSummary {
  count: number;
  total: number;
  cuan: number;
  boncos: number;
  pairs: PairSummaryItem[];
}

function periodMatches(dateStr: string | null | undefined, period: string): boolean {
  if (!period) return true;
  const d = String(dateStr || "");
  if (period === "all") return true;
  if (period.length === 4) return d.startsWith(period);
  return d.startsWith(period);
}

/** Net result of closed pairs whose close date falls in the period. */
export function summarizePairResults(
  pairs: PairSummaryInput[],
  movements: Movement[],
  period: string,
  scope?: string
): PairSummary {
  const byPair = new Map<number, Movement[]>();
  for (const m of movements) {
    if (m.pair_id == null) continue;
    if (scope && m.effective_scope && m.effective_scope !== scope) continue;
    const list = byPair.get(m.pair_id) ?? [];
    list.push(m);
    byPair.set(m.pair_id, list);
  }
  const items: PairSummaryItem[] = [];
  let total = 0;
  let cuan = 0;
  let boncos = 0;
  for (const p of pairs) {
    if (p.status !== "closed") continue;
    if (!periodMatches(p.closed_at, period)) continue;
    const linked = byPair.get(p.id) ?? [];
    if (scope && linked.length === 0) continue;
    const result = pairResult(linked);
    total += result.actual_amount;
    if (result.actual_amount > 0) cuan += result.actual_amount;
    if (result.actual_amount < 0) boncos += -result.actual_amount;
    items.push({
      id: p.id,
      code: p.code,
      title: p.title ?? null,
      partner_name: p.partner_name ?? null,
      result_type: result.result_type,
      result_amount: result.actual_amount,
      closed_at: p.closed_at ?? null,
    });
  }
  return { count: items.length, total, cuan, boncos, pairs: items };
}

export interface WriteOffInput {
  id: number;
  person_name?: string | null;
  write_off_at?: string | null;
  write_off_amount?: number | null;
  write_off_category_id?: number | null;
  write_off_category_name?: string | null;
  write_off_reason?: string | null;
}

export interface WriteOffItem {
  debt_id: number;
  person_name: string;
  amount: number;
  category_id: number | null;
  category_name: string;
  reason: string;
  date: string;
}

export interface WriteOffSummary {
  count: number;
  total: number;
  items: WriteOffItem[];
}

/** Non-cash expenses from Hapus buku piutang in the period. */
export function summarizeWriteOffs(debts: WriteOffInput[], period: string): WriteOffSummary {
  const items: WriteOffItem[] = [];
  let total = 0;
  for (const d of debts) {
    if (!d.write_off_at || !d.write_off_amount) continue;
    if (!periodMatches(d.write_off_at, period)) continue;
    const amount = Number(d.write_off_amount || 0);
    if (amount <= 0) continue;
    total += amount;
    items.push({
      debt_id: d.id,
      person_name: d.person_name ?? "",
      amount,
      category_id: d.write_off_category_id ?? null,
      category_name: d.write_off_category_name ?? "Lainnya",
      reason: d.write_off_reason ?? "",
      date: String(d.write_off_at).slice(0, 10),
    });
  }
  return { count: items.length, total, items };
}

export interface TagInfo {
  id: number;
  name: string;
  slug: string;
  needs_review: number;
  archived_at?: string | null;
}

export interface MovementTagLink {
  movement_id: number;
  tag_id: number;
}

export interface TagKindStatLine {
  kind: MovementKind;
  label: string;
  count: number;
  total: number;
}

export interface TagStatLine {
  id: number;
  name: string;
  slug: string;
  needs_review: number;
  count: number;
  total: number;
  byKind: TagKindStatLine[];
}

export interface StatsByTagResult {
  period: string;
  tags: TagStatLine[];
}

/**
 * Aggregates posted movements per tag and kind for a month ('YYYY-MM') or 'all'.
 */
export function statsByTag(
  movements: Movement[],
  categories: CategoryInfo[],
  links: MovementTagLink[],
  tags: TagInfo[],
  period: string
): StatsByTagResult {
  const catMap = new Map<number, CategoryInfo>();
  for (const c of categories) catMap.set(c.id, c);
  const linksByMovement = new Map<number, number[]>();
  for (const link of links) {
    const list = linksByMovement.get(link.movement_id) ?? [];
    list.push(link.tag_id);
    linksByMovement.set(link.movement_id, list);
  }
  const entries = new Map<number, { count: number; total: number; byKind: Map<MovementKind, { count: number; total: number }> }>();

  for (const m of movements) {
    if (m.status === "pending") continue;
    if (period !== "all" && !m.date.startsWith(period)) continue;
    const tagIds = linksByMovement.get(m.id ?? -1);
    if (!tagIds || !tagIds.length) continue;
    const kind = resolveKind(m, catMap);
    for (const tagId of tagIds) {
      const entry = entries.get(tagId) ?? { count: 0, total: 0, byKind: new Map() };
      entry.count += 1;
      entry.total += m.amount;
      const k = entry.byKind.get(kind) ?? { count: 0, total: 0 };
      k.count += 1;
      k.total += m.amount;
      entry.byKind.set(kind, k);
      entries.set(tagId, entry);
    }
  }

  const out: TagStatLine[] = tags.map((tag) => {
    const entry = entries.get(tag.id);
    const byKind: TagKindStatLine[] = [];
    if (entry) {
      for (const k of MOVEMENT_KINDS) {
        const v = entry.byKind.get(k);
        if (!v) continue;
        byKind.push({ kind: k, label: KIND_META[k].label, count: v.count, total: v.total });
      }
    }
    return {
      id: tag.id,
      name: tag.name,
      slug: tag.slug,
      needs_review: tag.needs_review,
      count: entry?.count ?? 0,
      total: entry?.total ?? 0,
      byKind,
    };
  });

  out.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return { period, tags: out };
}
