import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  savingsRate,
  dtiRatio,
  accountBalance,
  portfolioValue,
  pnl,
  type CategoryInfo,
  type Movement,
  type Snapshot,
  type Earmark,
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

  // Lazy recurring sweep: materialize due templates before computing the month.
  try {
    await c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, recurring_id)
       SELECT t.user_id, t.next_run, t.amount, t.description, t.category_id, t.src_kind, t.src_id, t.dst_kind, t.dst_id, t.id
       FROM recurring_templates t
       WHERE t.user_id=? AND t.active=1 AND t.next_run <= date('now')
         AND NOT EXISTS (SELECT 1 FROM movements m WHERE m.recurring_id=t.id AND m.date=t.next_run)`
    ).bind(uid).run();
    const due = await c.env.DB.prepare(
      "SELECT id, next_run, frequency, day_of_month, month_of_year, weekday FROM recurring_templates WHERE user_id=? AND active=1 AND next_run <= date('now')"
    ).bind(uid).all<any>();
    const { advanceNextRun } = await import("./recurring");
    for (const t of due.results) {
      const next = advanceNextRun({ frequency: t.frequency, day_of_month: t.day_of_month, month_of_year: t.month_of_year, weekday: t.weekday }, t.next_run);
      await c.env.DB.prepare("UPDATE recurring_templates SET next_run=? WHERE id=?").bind(next, t.id).run();
    }
  } catch (e) { /* sweep is best-effort; never block the dashboard */ }

  const [wallets, cc, deposits, portfolios, cicilan, mvRes, snapRes, earmarks, catsRes] = await Promise.all([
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
      "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status FROM movements WHERE user_id = ?"
    ).bind(uid).all<Movement>(),
    c.env.DB.prepare(
      "SELECT entity_kind, entity_id, amount, recorded_at FROM balance_history WHERE user_id = ? AND entity_kind='portfolio'"
    ).bind(uid).all<Snapshot>(),
    c.env.DB.prepare("SELECT source_type, source_id, goal_id, amount FROM earmarks WHERE user_id = ?")
      .bind(uid).all<Earmark>(),
    c.env.DB.prepare("SELECT id, name, type FROM categories WHERE user_id = ?")
      .bind(uid).all<CategoryInfo>(),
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

  const { income, expense } = pnl(mv, month, catsRes.results);
  const sisa = income - expense;
  const sr = savingsRate(income, expense);
  const dti = dtiRatio(income, totalMonthlyDebt);

  return c.json({
    period: month,
    periodLabel,
    income,
    expense,
    sisa,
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
