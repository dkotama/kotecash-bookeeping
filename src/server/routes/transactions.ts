import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  effectiveKind,
  movementLabel,
  MOVEMENT_KINDS,
  type MovementKind,
} from "../formulas";
import { fetchMovementTags } from "../helpers";

// READ-ONLY compatibility shim. Maps movements -> legacy transaction shape while exposing kind and label.
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const search = c.req.query("search");
  const category = c.req.query("category");
  const type = c.req.query("type");
  const kindFilter = c.req.query("kind");

  let sql = `SELECT m.*, c.name AS category_name, c.type AS category_type
             FROM movements m
             LEFT JOIN categories c ON c.id = m.category_id AND c.user_id = m.user_id
             WHERE m.user_id = ?`;
  const args: (string | number)[] = [uid];
  if (search) {
    sql += " AND m.description LIKE ?";
    args.push(`%${search}%`);
  }
  if (category && category !== "all") {
    sql += " AND m.category_id=?";
    args.push(Number(category));
  }
  sql += " ORDER BY m.date DESC, m.id DESC";

  const [res, tagMap] = await Promise.all([
    c.env.DB.prepare(sql).bind(...args).all<any>(),
    fetchMovementTags(c.env.DB, uid),
  ]);
  let out = res.results.map((m: any) => {
    const kind: MovementKind = effectiveKind({
      kind: m.kind,
      src_kind: m.src_kind,
      dst_kind: m.dst_kind,
      category_type: m.category_type,
    });
    const legacyType =
      kind === "income" || kind === "interest"
        ? "income"
        : kind === "expense"
          ? "expense"
          : kind;
    return {
      id: m.id,
      date: m.date,
      category_id: m.category_id,
      description: m.description,
      amount: m.amount,
      payment_method: null,
      type: legacyType,
      kind,
      status: m.status ?? "posted",
      label: movementLabel(m.category_name, kind),
      src_kind: m.src_kind,
      src_id: m.src_id,
      dst_kind: m.dst_kind,
      dst_id: m.dst_id,
      cicilan_id: m.dst_kind === "cicilan" ? m.dst_id : null,
      tags: tagMap.get(m.id) ?? [],
    };
  });
  if (type === "income") out = out.filter((m: any) => m.kind === "income");
  if (type === "expense") out = out.filter((m: any) => m.kind === "expense");
  if (kindFilter && kindFilter !== "all" && (MOVEMENT_KINDS as readonly string[]).includes(kindFilter)) {
    out = out.filter((m: any) => m.kind === kindFilter);
  }
  return c.json(out);
});

export default app;
