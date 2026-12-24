import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  parseAmount,
  classifyMovement,
  effectiveKind,
  effectiveScope,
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
  const scopeErr = validateScopeValue(body?.scope);
  if (scopeErr) return scopeErr;
  return null;
}

function validateScopeValue(value: unknown): ValidationError | null {
  if (value === undefined || value === null || value === "") return null;
  if (value !== "personal" && value !== "sidejob") {
    return {
      error: "Scope harus personal atau sidejob.",
      code: "scope_invalid",
      field: "scope",
    };
  }
  return null;
}

function validateLinkKinds(
  kind: string,
  pairId: number | null,
  debtId: number | null
): ValidationError | null {
  if (pairId != null && kind !== "pair" && kind !== "passthrough") {
    return {
      error: "Gerakan dengan pasangan harus berjenis pasangan atau titipan.",
      code: "kind_structure_invalid",
      field: "pair_id",
    };
  }
  if (debtId != null && kind !== "debt") {
    return {
      error: "Gerakan dengan utang harus berjenis utang atau piutang.",
      code: "kind_structure_invalid",
      field: "debt_id",
    };
  }
  return null;
}

async function validatePairLink(
  db: D1Database,
  uid: number,
  pairId: number | null,
  kind: string
): Promise<ValidationError | null> {
  if (pairId == null) return null;
  const pair = await db
    .prepare("SELECT pair_type FROM pairs WHERE id=? AND user_id=?")
    .bind(pairId, uid)
    .first<{ pair_type: string }>();
  if (!pair) {
    return { error: "Pasangan tidak ditemukan.", code: "pair_not_found", field: "pair_id" };
  }
  const expected = pair.pair_type === "passthrough" ? "passthrough" : "pair";
  if (kind !== expected) {
    return {
      error: "Jenis gerakan tidak cocok dengan tipe pasangan.",
      code: "kind_structure_invalid",
      field: "kind",
    };
  }
  return null;
}

async function validateDebtLink(
  db: D1Database,
  uid: number,
  debtId: number | null
): Promise<ValidationError | null> {
  if (debtId == null) return null;
  const debt = await db
    .prepare("SELECT id FROM debts WHERE id=? AND user_id=?")
    .bind(debtId, uid)
    .first<{ id: number }>();
  if (!debt) {
    return { error: "Utang atau piutang tidak ditemukan.", code: "debt_not_found", field: "debt_id" };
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
  const pairId = c.req.query("pair_id");
  const debtId = c.req.query("debt_id");
  const scopeFilter = c.req.query("scope");

  let sql = `SELECT m.*, c.name AS category_name, c.type AS category_type, c.default_scope AS category_default_scope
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
  if (pairId) {
    sql += " AND m.pair_id=?";
    args.push(Number(pairId));
  }
  if (debtId) {
    sql += " AND m.debt_id=?";
    args.push(Number(debtId));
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
    const effScope = effectiveScope(m, { default_scope: m.category_default_scope });
    const { category_default_scope: _cds, ...rest } = m as any;
    const shaped: any = {
      ...rest,
      kind: resolvedKind,
      status: m.status ?? "posted",
      label: movementLabel(m.category_name, resolvedKind),
      tags: tagMap.get(m.id) ?? [],
    };
    if (effScope === "sidejob" || m.scope != null) shaped.effective_scope = effScope;
    return shaped;
  });
  if (scopeFilter === "personal" || scopeFilter === "sidejob") {
    out = out.filter((m: any) => (m.effective_scope ?? "personal") === scopeFilter);
  }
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
  const pairId = body.pair_id ?? null;
  const debtId = body.debt_id ?? null;
  const linkErr = validateLinkKinds(kind, pairId, debtId);
  if (linkErr) return c.json(linkErr, 400);
  const pairLinkErr = await validatePairLink(c.env.DB, uid, pairId, kind);
  if (pairLinkErr) return c.json(pairLinkErr, 400);
  const debtLinkErr = await validateDebtLink(c.env.DB, uid, debtId);
  if (debtLinkErr) return c.json(debtLinkErr, 400);

  const res = await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, pair_id, debt_id, scope)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`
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
      kind,
      pairId,
      debtId,
      body.scope || null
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
    const linkErr = validateLinkKinds(kindRes.kind, b.pair_id ?? null, b.debt_id ?? null);
    if (!linkErr && kindRes.kind && b.pair_id != null && b.kind !== "passthrough") {
      const p = await c.env.DB.prepare("SELECT pair_type FROM pairs WHERE id=? AND user_id=?")
        .bind(b.pair_id, uid).first<{ pair_type: string }>();
      if (p && p.pair_type === "passthrough" && kindRes.kind !== "passthrough") {
        return c.json({ error: "Pasangan titipan wajib memakai jenis titipan.", code: "kind_structure_invalid", field: "kind", index: i }, 400);
      }
    }
    if (linkErr) return c.json({ ...linkErr, index: i }, 400);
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
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, pair_id, debt_id, scope)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`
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
          kinds[i],
          b.pair_id ?? null,
          b.debt_id ?? null,
          b.scope || null
        )
        .run();
      if (tagIdsByItem[i].length) {
        await linkMovementTags(c.env.DB, Number(res.meta.last_row_id), tagIdsByItem[i]);
      }
    }
  } else {
    const stmts = items.map((b: any, i: number) =>
      c.env.DB.prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, pair_id, debt_id, scope)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)`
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
        kinds[i],
        b.pair_id ?? null,
        b.debt_id ?? null,
        b.scope || null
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
  const existingRow = await c.env.DB.prepare(
    "SELECT pair_id, debt_id, scope FROM movements WHERE id=? AND user_id=?"
  )
    .bind(id, uid)
    .first<{ pair_id: number | null; debt_id: number | null; scope: string | null }>();
  const existing = existingRow ?? { pair_id: null, debt_id: null, scope: null };
  const pairId = Object.prototype.hasOwnProperty.call(body, "pair_id")
    ? body.pair_id ?? null
    : existing.pair_id;
  const debtId = Object.prototype.hasOwnProperty.call(body, "debt_id")
    ? body.debt_id ?? null
    : existing.debt_id;
  const scope = Object.prototype.hasOwnProperty.call(body, "scope")
    ? body.scope || null
    : existing.scope;
  const linkErr = validateLinkKinds(kind, pairId, debtId);
  if (linkErr) return c.json(linkErr, 400);
  const pairLinkErr = await validatePairLink(c.env.DB, uid, pairId, kind);
  if (pairLinkErr) return c.json(pairLinkErr, 400);
  const debtLinkErr = await validateDebtLink(c.env.DB, uid, debtId);
  if (debtLinkErr) return c.json(debtLinkErr, 400);

  const res = await c.env.DB.prepare(
    `UPDATE movements SET date=?, amount=?, description=?, category_id=?, src_kind=?, src_id=?, dst_kind=?, dst_id=?, kind=?, pair_id=?, debt_id=?, scope=?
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
      pairId,
      debtId,
      scope,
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
