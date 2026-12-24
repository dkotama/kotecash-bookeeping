import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT id, name, archived_at, created_at FROM persons WHERE user_id=? ORDER BY name"
  )
    .bind(uid)
    .all();
  return c.json(res.results);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const name = String(body?.name ?? "").trim().replace(/\s+/g, " ");
  if (!name) {
    return c.json({ error: "Nama orang wajib diisi.", code: "name_required", field: "name" }, 400);
  }
  const existing = await c.env.DB.prepare(
    "SELECT id FROM persons WHERE user_id=? AND name=?"
  )
    .bind(uid, name)
    .first<{ id: number }>();
  if (existing) {
    return c.json({ error: "Nama orang sudah ada.", code: "person_exists", field: "name" }, 409);
  }
  const res = await c.env.DB.prepare("INSERT INTO persons (user_id, name) VALUES (?, ?)")
    .bind(uid, name)
    .run();
  return c.json({ id: res.meta.last_row_id, name }, 201);
});

export default app;
