import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  savingsRate,
  dtiRatio,
  accountBalance,
  portfolioValue,
  pnl,
  effectiveScope,
  filterMovementsByScope,
  summarizePairResults,
  summarizeWriteOffs,
  type CategoryInfo,
  type Movement,
  type Snapshot,
  type Earmark,
  type PairSummaryInput,
  type WriteOffInput,
} from "../formulas";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

async function savingsTier(sr: number): Promise<[string, string, string]> {
  if (sr >= 0.3) return ["Outstanding", "green", "award"];
  if (sr >= 0.2) return ["Excellent", "blue", "star"];
  if (sr >= 0.1) return ["Good", "amber", "thumbs-up"];
  return ["Needs Improvement", "red", "alert-triangle"];
}

async function dtiTier(dti: number): Promise<[string, string]> {
  if (dti < 0.3) return ["Healthy", "green"];
  if (dti < 0.5) return ["High", "amber"];
  return ["Critical", "red"];
}

app.get("/dashboard", async (c: AppContext) => {
  const uid = c.get("userId");
  const qMonth = c.req.query("month");
  const period = c.req.query("period") || "this_month";
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  let month: string;
  let periodLabel: string;
  if (qMonth) {
    month = qMonth;
    periodLabel = qMonth;
  } else {
    switch (period) {
      case "last_month": {
        const lm = m === 1 ? 12 : m - 1;
        const ly = m === 1 ? y - 1 : y;
        month = `${ly}-${String(lm).padStart(2, "0")}`;
        periodLabel = "Last Month";
        break;
      }
      case "this_year":
        month = `${y}`;
        periodLabel = `${y}`;
        break;
      case "last_year":
        month = `${y - 1}`;
        periodLabel = `${y - 1}`;
        break;
      case "all_time":
        month = "";
        periodLabel = "All Time";
        break;
      default:
        month = `${y}-${String(m).padStart(2, "0")}`;
        periodLabel = "This Month";
    }
  }

  const scope = c.req.query("scope") === "sidejob" ? "sidejob" : "personal";
  const [wallets, cc, deposits, portfolios, cicilan, mvRes, snapRes, earmarks, catsRes, pairsRes, debtsRes] = await Promise.all([
    c.env.DB.prepare("SELECT id, initial_balance FROM wallets WHERE user_id = ?").bind(uid)
      .all<{ id: number; initial_balance: number }>(),
    c.env.DB.prepare("SELECT id, balance FROM credit_cards WHERE user_id = ?").bind(uid)
      .all<{ id: number; balance: number }>(),
    c.env.DB.prepare("SELECT id, amount FROM deposits WHERE user_id = ? AND status = 'active'").bind(uid)
      .all<{ id: number; amount: number }>(),
    c.env.DB.prepare("SELECT id FROM portfolios WHERE user_id = ?").bind(uid).all<{ id: number }>(),
    c.env.DB.prepare("SELECT id, total_utang, monthly_payment FROM cicilan WHERE user_id = ? AND status = 'active'")
      .bind(uid).all<{ id: number; total_utang: number; monthly_payment: number }>(),
    c.env.DB.prepare(
      "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status, pair_id, debt_id, scope FROM movements WHERE user_id = ?"
    ).bind(uid).all<Movement>(),
    c.env.DB.prepare(
      "SELECT entity_kind, entity_id, amount, recorded_at FROM balance_history WHERE user_id = ? AND entity_kind='portfolio'"
    ).bind(uid).all<Snapshot>(),
    c.env.DB.prepare("SELECT source_type, source_id, goal_id, amount FROM earmarks WHERE user_id = ?")
      .bind(uid).all<Earmark>(),
    c.env.DB.prepare("SELECT id, name, type, default_scope FROM categories WHERE user_id = ?")
      .bind(uid).all<CategoryInfo>(),
    c.env.DB.prepare(
      `SELECT p.id, p.code, p.title, p.status, p.closed_at, pe.name AS partner_name
       FROM pairs p LEFT JOIN persons pe ON pe.id=p.partner_person_id
       WHERE p.user_id = ? AND p.status='closed'`
    ).bind(uid).all<PairSummaryInput>(),
    c.env.DB.prepare(
      `SELECT d.id, p.name AS person_name, d.write_off_at, d.write_off_amount,
              d.write_off_category_id, c.name AS write_off_category_name, d.write_off_reason
       FROM debts d
       JOIN persons p ON p.id=d.person_id
       LEFT JOIN categories c ON c.id=d.write_off_category_id
       WHERE d.user_id = ? AND d.status='written_off'`
    ).bind(uid).all<WriteOffInput>(),
  ]);

  const mv = mvRes.results;

  const totalLiquid = wallets.results.reduce(
    (s, w) => s + accountBalance('wallet', w.id, w.initial_balance, mv), 0);

  const totalCC = cc.results.reduce(
    (s, c2) => s + accountBalance('credit_card', c2.id, c2.balance, mv), 0);

  const totalCicilanSisa = cicilan.results.reduce(
    (s, ci) => s + accountBalance('cicilan', ci.id, ci.total_utang, mv), 0);
  const totalMonthlyDebt = cicilan.results.reduce((s, x) => s + x.monthly_payment, 0);

  const totalDeposits = deposits.results.reduce(
    (s, d) => s + accountBalance('deposit', d.id, d.amount, mv), 0);
  const totalPortfolios = portfolios.results.reduce(
    (s, p) => s + portfolioValue(p.id, snapRes.results, mv), 0);
  const totalAssets = totalDeposits + totalPortfolios;
  const netWorth = totalLiquid + totalAssets - totalCC - totalCicilanSisa;

  const totalEarmarked = earmarks.results.reduce((s, e) => s + e.amount, 0);
  const walletEarmarked = earmarks.results
    .filter((e) => e.source_type === "wallet")
    .reduce((s, e) => s + e.amount, 0);
  const totalFree = totalLiquid - walletEarmarked;

  const cats = catsRes.results;
  const catMap = new Map<number, CategoryInfo>();
  for (const cat of cats) catMap.set(cat.id, cat);
  const allMovements = mv.map((m) => ({
    ...m,
    effective_scope: effectiveScope(m, m.category_id != null ? catMap.get(m.category_id) ?? null : null),
  }));
  const scopedMv = filterMovementsByScope(allMovements, cats, scope);

  const { income, expense: cashExpense } = pnl(scopedMv, month, cats);
  const allWriteOffs = summarizeWriteOffs(debtsRes.results, month);
  const writeOffs = scope === "personal" ? allWriteOffs : { count: 0, total: 0, items: [] };
  const expense = cashExpense + writeOffs.total;
  const interest = scopedMv
    .filter((m) => m.status !== "pending" && m.kind === "interest" && (month === "" || m.date.startsWith(month)))
    .reduce((s, m) => s + m.amount, 0);
  const pairResult = summarizePairResults(pairsRes.results, scopedMv, month, scope);
  const sisa = income - expense;
  const sr = savingsRate(income, expense);
  const dti = dtiRatio(income, totalMonthlyDebt);

  return c.json({
    period: month,
    periodLabel,
    income,
    interest,
    expense,
    sisa,
    scope,
    pairResult,
    writeOffs,
    totalLiquid,
    totalFree,
    totalEarmarked,
    totalCC,
    totalDeposits,
    totalPortfolios,
    totalAssets,
    totalCicilanSisa,
    netWorth,
    savingsRate: sr,
    savingsTier: await savingsTier(sr),
    dti,
    dtiTier: await dtiTier(dti),
  });
});

export default app;
