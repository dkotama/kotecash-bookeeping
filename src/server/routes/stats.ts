import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { currentMonth } from "../types";
import {
  statsByKind,
  statsByTag,
  cashFlowProof,
  filterMovementsByScope,
  effectiveScope,
  summarizePairResults,
  summarizeWriteOffs,
  type Movement,
  type CategoryInfo,
  type WalletBase,
  type TagInfo,
  type MovementTagLink,
  type PairSummaryInput,
  type WriteOffInput,
} from "../formulas";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function resolvePeriod(c: AppContext): string {
  const periodParam = c.req.query("period");
  const monthParam = c.req.query("month");
  return periodParam === "all" ? "all" : monthParam || currentMonth();
}

function resolveScope(c: AppContext): "personal" | "sidejob" {
  return c.req.query("scope") === "sidejob" ? "sidejob" : "personal";
}

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const period = resolvePeriod(c);
  const scope = resolveScope(c);

  const [walletsRes, catsRes, mvRes, pairsRes, debtsRes] = await Promise.all([
    c.env.DB.prepare("SELECT id, initial_balance FROM wallets WHERE user_id = ?")
      .bind(uid)
      .all<WalletBase>(),
    c.env.DB.prepare("SELECT id, name, type, default_scope FROM categories WHERE user_id = ?")
      .bind(uid)
      .all<CategoryInfo>(),
    c.env.DB.prepare(
      "SELECT id, src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status, pair_id, debt_id, scope FROM movements WHERE user_id = ?"
    )
      .bind(uid)
      .all<Movement>(),
    c.env.DB.prepare(
      `SELECT p.id, p.code, p.title, p.status, p.closed_at, pe.name AS partner_name
       FROM pairs p LEFT JOIN persons pe ON pe.id=p.partner_person_id
       WHERE p.user_id = ? AND p.status='closed'`
    )
      .bind(uid)
      .all<PairSummaryInput>(),
    c.env.DB.prepare(
      `SELECT d.id, p.name AS person_name, d.write_off_at, d.write_off_amount,
              d.write_off_category_id, c.name AS write_off_category_name, d.write_off_reason
       FROM debts d
       JOIN persons p ON p.id=d.person_id
       LEFT JOIN categories c ON c.id=d.write_off_category_id
       WHERE d.user_id = ? AND d.status='written_off'`
    )
      .bind(uid)
      .all<WriteOffInput>(),
  ]);

  const cats = catsRes.results;
  const catMap = new Map<number, CategoryInfo>();
  for (const cat of cats) catMap.set(cat.id, cat);
  const allMovements = mvRes.results.map((m) => ({
    ...m,
    effective_scope: effectiveScope(
      m,
      m.category_id != null ? catMap.get(m.category_id) ?? null : null
    ),
  }));
  const scopedMovements = filterMovementsByScope(allMovements, cats, scope);

  const stats = statsByKind(scopedMovements, cats, period);
  const pairResult = summarizePairResults(pairsRes.results, scopedMovements, period, scope);
  const allWriteOffs = summarizeWriteOffs(debtsRes.results, period);
  const writeOffs = scope === "personal" ? allWriteOffs : { count: 0, total: 0, items: [] };

  if (writeOffs.total > 0) {
    stats.expense += writeOffs.total;
    for (const item of writeOffs.items) {
      stats.expenseByCategory.push({
        category_id: item.category_id,
        category_name: item.category_name,
        count: 1,
        total: item.amount,
      });
    }
    stats.expenseByCategory.sort((a, b) => b.total - a.total);
  }

  const proof = cashFlowProof(
    walletsRes.results,
    allMovements,
    period,
    cats,
    allWriteOffs.total
  );

  return c.json({
    ...stats,
    scope,
    pairResult,
    writeOffs,
    proof,
  });
});

app.get("/tags", async (c: AppContext) => {
  const uid = c.get("userId");
  const period = resolvePeriod(c);

  const [catsRes, mvRes, tagsRes, linksRes] = await Promise.all([
    c.env.DB.prepare("SELECT id, name, type, default_scope FROM categories WHERE user_id = ?")
      .bind(uid)
      .all<CategoryInfo>(),
    c.env.DB.prepare(
      "SELECT id, src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status, scope FROM movements WHERE user_id = ?"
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
