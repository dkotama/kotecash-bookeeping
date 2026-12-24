import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { currentMonth } from "../types";
import { budgetStatus, parseAmount } from "../formulas";
import { notFound } from "../helpers";

// ---- Categories ----
export const categories = new Hono<{ Bindings: Bindings; Variables: Variables }>();

categories.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT * FROM categories WHERE user_id=? ORDER BY id"
  )
    .bind(uid)
    .all();
  return c.json(res.results);
});

categories.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const scope = body.default_scope ?? "personal";
  if (scope !== "personal" && scope !== "sidejob") {
    return c.json({ error: "Scope harus personal atau sidejob.", code: "scope_invalid", field: "default_scope" }, 400);
  }
  const res = await c.env.DB.prepare(
    "INSERT INTO categories (user_id, name, type, is_debt_service, default_scope) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(uid, body.name, body.type, body.is_debt_service ? 1 : 0, scope)
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

categories.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  if (body.default_scope !== undefined && body.default_scope !== "personal" && body.default_scope !== "sidejob") {
    return c.json({ error: "Scope harus personal atau sidejob.", code: "scope_invalid", field: "default_scope" }, 400);
  }
  const res = await c.env.DB.prepare(
    "UPDATE categories SET name=?, type=?, is_debt_service=?, default_scope=COALESCE(?, default_scope) WHERE id=? AND user_id=?"
  )
    .bind(body.name, body.type, body.is_debt_service ? 1 : 0, body.default_scope ?? null, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

categories.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const count = await c.env.DB.prepare(
    "SELECT COUNT(*) as n FROM movements WHERE user_id=? AND category_id=?"
  )
    .bind(uid, id)
    .first<{ n: number }>();
  await c.env.DB.prepare(
    "UPDATE movements SET category_id=NULL WHERE user_id=? AND category_id=?"
  )
    .bind(uid, id)
    .run();
  const res = await c.env.DB.prepare("DELETE FROM categories WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true, uncategorized: count?.n ?? 0 });
});

// ---- Budgets ----
export const budgets = new Hono<{ Bindings: Bindings; Variables: Variables }>();

budgets.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const month = c.req.query("month") || currentMonth();
  const res = await c.env.DB.prepare(
    `SELECT b.*, c.name as category_name, c.is_debt_service
     FROM budgets b JOIN categories c ON c.id = b.category_id
     WHERE b.user_id=? AND b.month=? AND c.is_debt_service=0
     ORDER BY b.id`
  )
    .bind(uid, month)
    .all();

  const actuals = await c.env.DB.prepare(
    `SELECT category_id, SUM(amount) as spent FROM movements
     WHERE user_id=? AND date BETWEEN ? AND ? AND dst_kind IS NULL AND status='posted'
     GROUP BY category_id`
  )
    .bind(uid, `${month}-01`, `${month}-31`)
    .all<{ category_id: number; spent: number }>();
  const actualMap = new Map<number, number>();
  for (const a of actuals.results) actualMap.set(a.category_id, a.spent);

  const out = res.results.map((b: any) => {
    const actual = actualMap.get(b.category_id) ?? 0;
    return {
      ...b,
      actual,
      remaining: b.budget_amount - actual,
      status: budgetStatus(actual, b.budget_amount),
    };
  });
  return c.json(out);
});

budgets.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const amt = parseAmount(body.budget_amount, "budget_amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const month = body.month || currentMonth();
  const res = await c.env.DB.prepare(
    `INSERT INTO budgets (user_id, category_id, budget_amount, month)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, category_id, month) DO UPDATE SET budget_amount=excluded.budget_amount`
  )
    .bind(uid, body.category_id, amt.value, month)
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

budgets.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const amt = parseAmount(body.budget_amount, "budget_amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "UPDATE budgets SET budget_amount=? WHERE id=? AND user_id=?"
  )
    .bind(amt.value, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

budgets.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM budgets WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

// ---- Earmarks delete ----
export const earmarks = new Hono<{ Bindings: Bindings; Variables: Variables }>();

earmarks.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM earmarks WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});
