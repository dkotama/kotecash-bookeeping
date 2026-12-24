import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  parseAmount,
  classifyMovement,
  effectiveKind,
  movementLabel,
  slugifyTag,
  MOVEMENT_KINDS,
  type MovementKind,
} from "../formulas";
import {
  notFound,
  resolveKindForPayload,
  parseTagInput,
  resolveTagIds,
  linkMovementTags,
  fetchMovementTags,
} from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

type ValidationError = { error: string; code: string; field: string };

function validateMovementPayload(body: any): ValidationError | null {
  const amt = parseAmount(body?.amount, "amount");
  if (!amt.ok) return { error: amt.error, code: amt.code, field: amt.field };
  if (!body?.date) {
    return { error: "Tanggal wajib diisi.", code: "date_required", field: "date" };
  }
  if (!body?.src_kind && !body?.dst_kind) {
    return {
      error: "Minimal salah satu sumber atau tujuan harus diisi.",
      code: "endpoints_required",
      field: "src_kind",
    };
  }
  return null;
}

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const walletId = c.req.query("wallet_id");
  const category = c.req.query("category");
  const month = c.req.query("month");
  const q = c.req.query("q");
  const kind = c.req.query("kind");
  const tag = c.req.query("tag");

  let sql = `SELECT m.*, c.name AS category_name, c.type AS category_type
             FROM movements m
             LEFT JOIN categories c ON c.id = m.category_id AND c.user_id = m.user_id
             WHERE m.user_id = ?`;
  const args: (string | number)[] = [uid];
  if (walletId) {
    sql += " AND ((m.src_kind='wallet' AND m.src_id=?) OR (m.dst_kind='wallet' AND m.dst_id=?))";
    args.push(Number(walletId), Number(walletId));
  }
  if (category && category !== "all") {
    sql += " AND m.category_id=?";
    args.push(Number(category));
  }
  if (month) {
    sql += " AND m.date LIKE ?";
    args.push(`${month}%`);
  }
  sql += " ORDER BY m.date DESC, m.id DESC";

  const [res, tagMap] = await Promise.all([
    c.env.DB.prepare(sql).bind(...args).all<any>(),
    fetchMovementTags(c.env.DB, uid),
  ]);
  const qLower = (q || "").trim().toLowerCase();
  const tagSlug = tag && tag !== "all" ? slugifyTag(tag) : "";
  let out = res.results.map((m: any) => {
    const resolvedKind: MovementKind = effectiveKind({
      kind: m.kind,
      src_kind: m.src_kind,
      dst_kind: m.dst_kind,
      category_type: m.category_type,
    });
    return {
      ...m,
      kind: resolvedKind,
      status: m.status ?? "posted",
      label: movementLabel(m.category_name, resolvedKind),
      tags: tagMap.get(m.id) ?? [],
    };
  });
  if (qLower) {
    out = out.filter((m: any) => {
      if ((m.description || "").toLowerCase().includes(qLower)) return true;
      return (m.tags || []).some((t: any) => (t.name || "").toLowerCase().includes(qLower));
    });
  }
  if (tagSlug) {
    out = out.filter((m: any) =>
      (m.tags || []).some((t: any) => t.slug === tagSlug || slugifyTag(t.name) === tagSlug)
    );
  }
  if (kind && kind !== "all" && (MOVEMENT_KINDS as readonly string[]).includes(kind)) {
    out = out.filter((m: any) => m.kind === kind);
  }
  return c.json(out);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const err = validateMovementPayload(body);
  if (err) return c.json(err, 400);

  const parsedTags = parseTagInput(body);
  if (!parsedTags.ok) {
    const { ok: _ok, ...tagErr } = parsedTags;
    return c.json(tagErr, 400);
  }
  const resolvedTags = await resolveTagIds(
    c.env.DB,
    uid,
    parsedTags.input,
    body.create_missing_tags === true
  );
  if (!resolvedTags.ok) {
    const { ok: _ok, ...tagErr } = resolvedTags;
    return c.json(tagErr, 400);
  }

  const kindRes = await resolveKindForPayload(c.env.DB, uid, body);
  if (!kindRes.ok) {
    return c.json({ error: kindRes.error, code: kindRes.code, field: kindRes.field }, 400);
  }
  const kind = kindRes.kind;

  const res = await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted')`
  )
    .bind(
      uid,
      body.date,
      body.amount,
      body.description ?? null,
      body.category_id ?? null,
      body.src_kind ?? null,
      body.src_id ?? null,
      body.dst_kind ?? null,
      body.dst_id ?? null,
      kind
    )
    .run();
  const movementId = Number(res.meta.last_row_id);
  if (resolvedTags.ids.length) {
    await linkMovementTags(c.env.DB, movementId, resolvedTags.ids);
  }
  return c.json({ id: res.meta.last_row_id, kind, tags: resolvedTags.ids }, 201);
});

app.post("/batch", async (c: AppContext) => {
  const uid = c.get("userId");
  const batchBody = await c.req.json();
  const { items } = batchBody;
  if (!Array.isArray(items) || !items.length) {
    return c.json({ error: "items[] wajib diisi.", code: "items_required", field: "items" }, 400);
  }

  const tagInputs = [];
  for (let i = 0; i < items.length; i++) {
    const err = validateMovementPayload(items[i]);
    if (err) {
      return c.json({ ...err, index: i }, 400);
    }
    const parsedTags = parseTagInput(items[i]);
    if (!parsedTags.ok) {
      const { ok: _ok, ...tagErr } = parsedTags;
      return c.json({ ...tagErr, index: i }, 400);
    }
    tagInputs.push(parsedTags.input);
  }

  const kinds: MovementKind[] = [];
  const tagIdsByItem: number[][] = [];
  for (let i = 0; i < items.length; i++) {
    const b = items[i];
    const kindRes = await resolveKindForPayload(c.env.DB, uid, b);
    if (!kindRes.ok) {
      return c.json(
        { error: kindRes.error, code: kindRes.code, field: kindRes.field, index: i },
        400
      );
    }
    kinds.push(kindRes.kind);
    const createMissing = batchBody.create_missing_tags === true || b.create_missing_tags === true;
    const resolvedTags = await resolveTagIds(c.env.DB, uid, tagInputs[i], createMissing);
    if (!resolvedTags.ok) {
      const { ok: _ok, ...tagErr } = resolvedTags;
      return c.json({ ...tagErr, index: i }, 400);
    }
    tagIdsByItem.push(resolvedTags.ids);
  }

  if (tagIdsByItem.some((ids) => ids.length > 0)) {
    for (let i = 0; i < items.length; i++) {
      const b = items[i];
      const res = await c.env.DB.prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted')`
      )
        .bind(
          uid,
          b.date,
          b.amount,
          b.description ?? null,
          b.category_id ?? null,
          b.src_kind ?? null,
          b.src_id ?? null,
          b.dst_kind ?? null,
          b.dst_id ?? null,
          kinds[i]
        )
        .run();
      if (tagIdsByItem[i].length) {
        await linkMovementTags(c.env.DB, Number(res.meta.last_row_id), tagIdsByItem[i]);
      }
    }
  } else {
    const stmts = items.map((b: any, i: number) =>
      c.env.DB.prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted')`
      ).bind(
        uid,
        b.date,
        b.amount,
        b.description ?? null,
        b.category_id ?? null,
        b.src_kind ?? null,
        b.src_id ?? null,
        b.dst_kind ?? null,
        b.dst_id ?? null,
        kinds[i]
      )
    );
    await c.env.DB.batch(stmts);
  }
  return c.json({ created: items.length }, 201);
});

app.post("/:id/confirm", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(
    "UPDATE movements SET status='posted' WHERE id=? AND user_id=? AND status='pending'"
  )
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true, status: "posted" });
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const err = validateMovementPayload(body);
  if (err) return c.json(err, 400);

  const parsedTags = parseTagInput(body);
  if (!parsedTags.ok) {
    const { ok: _ok, ...tagErr } = parsedTags;
    return c.json(tagErr, 400);
  }
  const resolvedTags = await resolveTagIds(
    c.env.DB,
    uid,
    parsedTags.input,
    body.create_missing_tags === true
  );
  if (!resolvedTags.ok) {
    const { ok: _ok, ...tagErr } = resolvedTags;
    return c.json(tagErr, 400);
  }

  const kindRes = await resolveKindForPayload(c.env.DB, uid, body);
  if (!kindRes.ok) {
    return c.json({ error: kindRes.error, code: kindRes.code, field: kindRes.field }, 400);
  }
  const kind = kindRes.kind;

  const res = await c.env.DB.prepare(
    `UPDATE movements SET date=?, amount=?, description=?, category_id=?, src_kind=?, src_id=?, dst_kind=?, dst_id=?, kind=?
     WHERE id=? AND user_id=?`
  )
    .bind(
      body.date,
      body.amount,
      body.description ?? null,
      body.category_id ?? null,
      body.src_kind ?? null,
      body.src_id ?? null,
      body.dst_kind ?? null,
      body.dst_id ?? null,
      kind,
      id,
      uid
    )
    .run();

  if (res.meta?.changes === 0) return notFound(c);
  if (parsedTags.input.present) {
    await linkMovementTags(c.env.DB, Number(id), resolvedTags.ids, true);
  }
  return c.json({ success: true, kind });
});

app.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM movements WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

export default app;
