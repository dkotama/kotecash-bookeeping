import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { slugifyTag } from "../formulas";
import { notFound } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const review = c.req.query("review");
  let sql = `SELECT t.id, t.name, t.slug, t.needs_review, t.created_at,
                    COUNT(mt.movement_id) AS movement_count
             FROM tags t
             LEFT JOIN movement_tags mt ON mt.tag_id = t.id
             WHERE t.user_id = ? AND t.archived_at IS NULL AND t.merged_into_id IS NULL`;
  if (review === "1") sql += " AND t.needs_review = 1";
  sql += " GROUP BY t.id ORDER BY t.needs_review DESC, t.name COLLATE NOCASE";
  const res = await c.env.DB.prepare(sql).bind(uid).all();
  return c.json(res.results);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const slug = slugifyTag(name);
  if (!slug) {
    return c.json(
      { error: "Nama tag wajib diisi.", code: "tag_name_required", field: "name" },
      400
    );
  }
  const existing = await c.env.DB.prepare(
    "SELECT id FROM tags WHERE user_id=? AND slug=?"
  )
    .bind(uid, slug)
    .first<{ id: number }>();
  if (existing) {
    return c.json(
      { error: "Nama tag sudah dipakai.", code: "tag_exists", field: "name" },
      400
    );
  }
  const needsReview = body?.needs_review === true || slug === "lupa" ? 1 : 0;
  const res = await c.env.DB.prepare(
    "INSERT INTO tags (user_id, name, slug, needs_review) VALUES (?, ?, ?, ?)"
  )
    .bind(uid, name, slug, needsReview)
    .run();
  return c.json(
    { id: res.meta.last_row_id, name, slug, needs_review: needsReview },
    201
  );
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const slug = slugifyTag(name);
  if (!slug) {
    return c.json(
      { error: "Nama tag wajib diisi.", code: "tag_name_required", field: "name" },
      400
    );
  }
  const current = await c.env.DB.prepare(
    "SELECT id FROM tags WHERE id=? AND user_id=? AND archived_at IS NULL AND merged_into_id IS NULL"
  )
    .bind(id, uid)
    .first<{ id: number }>();
  if (!current) return notFound(c);
  const duplicate = await c.env.DB.prepare(
    "SELECT id FROM tags WHERE user_id=? AND slug=? AND id<>?"
  )
    .bind(uid, slug, id)
    .first<{ id: number }>();
  if (duplicate) {
    return c.json(
      { error: "Nama tag sudah dipakai.", code: "tag_exists", field: "name" },
      400
    );
  }
  const needsReview = slug === "lupa" ? 1 : 0;
  const res = await c.env.DB.prepare(
    "UPDATE tags SET name=?, slug=?, needs_review=? WHERE id=? AND user_id=?"
  )
    .bind(name, slug, needsReview, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true, id: Number(id), name, slug, needs_review: needsReview });
});

app.post("/:id/merge", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const intoId = Number(body?.into_id);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(intoId) || intoId <= 0) {
    return c.json(
      { error: "into_id wajib diisi.", code: "into_id_required", field: "into_id" },
      400
    );
  }
  if (id === intoId) {
    return c.json(
      { error: "Tag tidak bisa digabung ke dirinya sendiri.", code: "tag_merge_self", field: "into_id" },
      400
    );
  }
  const source = await c.env.DB.prepare(
    "SELECT id FROM tags WHERE id=? AND user_id=? AND archived_at IS NULL AND merged_into_id IS NULL"
  )
    .bind(id, uid)
    .first<{ id: number }>();
  if (!source) return notFound(c);
  const target = await c.env.DB.prepare(
    "SELECT id FROM tags WHERE id=? AND user_id=? AND archived_at IS NULL AND merged_into_id IS NULL"
  )
    .bind(intoId, uid)
    .first<{ id: number }>();
  if (!target) {
    return c.json(
      { error: "Tag tujuan tidak ditemukan.", code: "tag_not_found", field: "into_id" },
      400
    );
  }
  const before = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM movement_tags WHERE tag_id=?"
  )
    .bind(id)
    .first<{ n: number }>();
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO movement_tags (movement_id, tag_id)
       SELECT movement_id, ? FROM movement_tags WHERE tag_id = ?`
    ).bind(intoId, id),
    c.env.DB.prepare("DELETE FROM movement_tags WHERE tag_id=?").bind(id),
    c.env.DB.prepare(
      "UPDATE tags SET merged_into_id=?, archived_at=datetime('now') WHERE id=? AND user_id=?"
    ).bind(intoId, id, uid),
  ]);
  return c.json({ success: true, merged: true, into_id: intoId, links: before?.n ?? 0 });
});

app.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(
    "UPDATE tags SET archived_at=datetime('now') WHERE id=? AND user_id=? AND archived_at IS NULL AND merged_into_id IS NULL"
  )
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

export default app;
