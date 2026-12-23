import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { currentMonth } from "../types";
import {
  statsByKind,
  statsByTag,
  cashFlowProof,
  type Movement,
  type CategoryInfo,
  type WalletBase,
  type TagInfo,
  type MovementTagLink,
} from "../formulas";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function resolvePeriod(c: AppContext): string {
  const periodParam = c.req.query("period");
  const monthParam = c.req.query("month");
  return periodParam === "all" ? "all" : monthParam || currentMonth();
}

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const period = resolvePeriod(c);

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

app.get("/tags", async (c: AppContext) => {
  const uid = c.get("userId");
  const period = resolvePeriod(c);

  const [catsRes, mvRes, tagsRes, linksRes] = await Promise.all([
    c.env.DB.prepare("SELECT id, name, type FROM categories WHERE user_id = ?")
      .bind(uid)
      .all<CategoryInfo>(),
    c.env.DB.prepare(
      "SELECT id, src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status FROM movements WHERE user_id = ?"
    )
      .bind(uid)
      .all<Movement>(),
    c.env.DB.prepare(
      "SELECT id, name, slug, needs_review, archived_at FROM tags WHERE user_id = ? AND archived_at IS NULL AND merged_into_id IS NULL"
    )
      .bind(uid)
      .all<TagInfo>(),
    c.env.DB.prepare(
      `SELECT mt.movement_id, mt.tag_id
       FROM movement_tags mt
       JOIN movements m ON m.id = mt.movement_id
       WHERE m.user_id = ?`
    )
      .bind(uid)
      .all<MovementTagLink>(),
  ]);

  const stats = statsByTag(mvRes.results, catsRes.results, linksRes.results, tagsRes.results, period);
  return c.json(stats);
});

export default app;
