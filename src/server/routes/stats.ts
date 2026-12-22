import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { currentMonth } from "../types";
import {
  statsByKind,
  cashFlowProof,
  type Movement,
  type CategoryInfo,
  type WalletBase,
} from "../formulas";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const periodParam = c.req.query("period");
  const monthParam = c.req.query("month");
  const period = periodParam === "all" ? "all" : monthParam || currentMonth();

  const [walletsRes, catsRes, mvRes] = await Promise.all([
    c.env.DB.prepare("SELECT id, initial_balance FROM wallets WHERE user_id = ?")
      .bind(uid)
      .all<WalletBase>(),
    c.env.DB.prepare("SELECT id, name, type FROM categories WHERE user_id = ?")
      .bind(uid)
      .all<CategoryInfo>(),
    c.env.DB.prepare(
      "SELECT id, src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status FROM movements WHERE user_id = ?"
    )
      .bind(uid)
      .all<Movement>(),
  ]);

  const stats = statsByKind(mvRes.results, catsRes.results, period);
  const proof = cashFlowProof(walletsRes.results, mvRes.results, period, catsRes.results);

  return c.json({
    ...stats,
    proof,
  });
});

export default app;
