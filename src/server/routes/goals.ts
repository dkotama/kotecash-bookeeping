import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { goalProgress, parseAmount, type Earmark } from "../formulas";
import { notFound } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const goals = await c.env.DB.prepare(
    "SELECT * FROM goals WHERE user_id = ? ORDER BY id"
  )
    .bind(uid)
    .all<{ id: number; target_amount: number }>();
  const earmarks = await c.env.DB.prepare(
    "SELECT * FROM earmarks WHERE user_id = ?"
  )
    .bind(uid)
    .all<Earmark & { id: number }>();

  const out = goals.results.map((g) => {
    const progress = goalProgress(g.id, earmarks.results);
    const pct = g.target_amount > 0 ? progress / g.target_amount : 0;
    return {
      ...g,
      progress,
      pct,
      reached: progress >= g.target_amount,
      earmarks: earmarks.results.filter((e) => e.goal_id === g.id),
    };
  });
  return c.json(out);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  if (!body.name) return c.json({ error: "Nama target wajib diisi.", code: "name_required", field: "name" }, 400);
  const amt = parseAmount(body.target_amount, "target_amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "INSERT INTO goals (user_id, name, target_amount, icon) VALUES (?, ?, ?, ?)"
  )
    .bind(uid, body.name, amt.value, body.icon ?? "target")
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const amt = parseAmount(body.target_amount, "target_amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "UPDATE goals SET name=?, target_amount=?, icon=? WHERE id=? AND user_id=?"
  )
    .bind(body.name, amt.value, body.icon ?? "target", id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const results = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM earmarks WHERE goal_id=? AND user_id=?").bind(id, uid),
    c.env.DB.prepare("DELETE FROM goals WHERE id=? AND user_id=?").bind(id, uid),
  ]);
  if (results[1]?.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.post("/:id/allocate", async (c: AppContext) => {
  const uid = c.get("userId");
  const goalId = c.req.param("id");
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "INSERT INTO earmarks (user_id, goal_id, source_type, source_id, amount) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(uid, goalId, body.source_type ?? "wallet", body.source_id, amt.value)
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

export default app;
