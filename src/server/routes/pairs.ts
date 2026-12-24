import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { parseAmount, pairResult, type Movement } from "../formulas";
import { notFound } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const PAIR_TYPES = ["reimburse", "subscription", "passthrough"] as const;
const CERTAINTIES = ["sure", "unsure"] as const;

function err(status: number, c: AppContext, error: string, code: string, field?: string) {
  return c.json(field ? { error, code, field } : { error, code }, status);
}

function parseExpected(value: unknown, field: string) {
  if (value === undefined || value === null || value === "") {
    return { ok: true as const, value: 0 };
  }
  if (value === 0) return { ok: true as const, value: 0 };
  const parsed = parseAmount(value, field);
  if (!parsed.ok) return parsed;
  return { ok: true as const, value: parsed.value };
}

async function findOrCreatePerson(db: D1Database, uid: number, rawName: string) {
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const existing = await db
    .prepare("SELECT id, name FROM persons WHERE user_id=? AND name=?")
    .bind(uid, name)
    .first<{ id: number; name: string }>();
  if (existing) return existing;
  const inserted = await db
    .prepare("INSERT INTO persons (user_id, name) VALUES (?, ?)")
    .bind(uid, name)
    .run();
  return { id: Number(inserted.meta.last_row_id), name };
}

function pairShape(pair: any, movements: Movement[], partnerName: string | null) {
  const result = pairResult(movements);
  const closed = pair.status === "closed";
  return {
    ...pair,
    partner_name: partnerName,
    movement_count: movements.length,
    actual_in: result.actual_in,
    actual_out: result.actual_out,
    actual_amount: result.actual_amount,
    result_type: closed ? result.result_type : null,
    result_amount: closed ? result.actual_amount : null,
    movements,
  };
}

async function loadPair(db: D1Database, uid: number, id: number) {
  const pair = await db
    .prepare(
      `SELECT p.*, pe.name AS partner_name
       FROM pairs p LEFT JOIN persons pe ON pe.id = p.partner_person_id
       WHERE p.id=? AND p.user_id=?`
    )
    .bind(id, uid)
    .first<any>();
  if (!pair) return null;
  const movs = await db
    .prepare(
      "SELECT * FROM movements WHERE user_id=? AND pair_id=? ORDER BY date ASC, id ASC"
    )
    .bind(uid, id)
    .all<Movement>();
  return pairShape(pair, movs.results, pair.partner_name ?? null);
}

app.get("/inbox", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    `SELECT m.*, c.name AS category_name,
       (SELECT name FROM wallets w WHERE w.id=m.src_id AND m.src_kind='wallet') AS src_wallet_name,
       (SELECT name FROM wallets w WHERE w.id=m.dst_id AND m.dst_kind='wallet') AS dst_wallet_name
     FROM movements m
     LEFT JOIN categories c ON c.id=m.category_id AND c.user_id=m.user_id
     WHERE m.user_id=? AND m.status!='pending' AND m.pair_id IS NULL
       AND (m.kind IN ('pair','passthrough')
         OR c.name IN ('Reimburse','Subscription')
         OR m.description LIKE '[P-%')
     ORDER BY m.date DESC, m.id DESC`
  )
    .bind(uid)
    .all<any>();
  const items = res.results.map((m) => {
    let inferred: string = "reimburse";
    if (m.kind === "passthrough") inferred = "passthrough";
    else if (String(m.category_name || "").toLowerCase() === "subscription") inferred = "subscription";
    return { ...m, inferred_pair_type: inferred };
  });
  return c.json({ items, count: items.length, total_amount: items.reduce((s, m) => s + m.amount, 0) });
});

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const status = c.req.query("status");
  let sql = `SELECT p.*, pe.name AS partner_name
             FROM pairs p LEFT JOIN persons pe ON pe.id = p.partner_person_id
             WHERE p.user_id=?`;
  const args: (string | number)[] = [uid];
  if (status === "open" || status === "closed") {
    sql += " AND p.status=?";
    args.push(status);
  }
  sql += " ORDER BY p.status ASC, p.code ASC";
  const [pairsRes, movsRes] = await Promise.all([
    c.env.DB.prepare(sql).bind(...args).all<any>(),
    c.env.DB.prepare("SELECT * FROM movements WHERE user_id=? AND pair_id IS NOT NULL ORDER BY date ASC, id ASC")
      .bind(uid)
      .all<Movement>(),
  ]);
  const byPair = new Map<number, Movement[]>();
  for (const m of movsRes.results) {
    const list = byPair.get(m.pair_id as number) ?? [];
    list.push(m);
    byPair.set(m.pair_id as number, list);
  }
  const list = pairsRes.results.map((p: any) =>
    pairShape(p, byPair.get(p.id) ?? [], p.partner_name ?? null)
  );
  return c.json(list);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const code = String(body?.code ?? "").trim().toUpperCase();
  if (!code) return err(400, c, "Kode pasangan wajib diisi.", "pair_code_required", "code");
  const pairType = body?.pair_type ?? "reimburse";
  if (!(PAIR_TYPES as readonly string[]).includes(pairType)) {
    return err(400, c, "Tipe pasangan tidak dikenal.", "pair_type_invalid", "pair_type");
  }
  const certainty = body?.certainty ?? "sure";
  if (!(CERTAINTIES as readonly string[]).includes(certainty)) {
    return err(400, c, "Kepastian tidak dikenal.", "certainty_invalid", "certainty");
  }
  const expIn = parseExpected(body?.expected_in, "expected_in");
  if (!expIn.ok) return c.json({ error: expIn.error, code: expIn.code, field: expIn.field }, 400);
  const expOut = parseExpected(body?.expected_out, "expected_out");
  if (!expOut.ok) return c.json({ error: expOut.error, code: expOut.code, field: expOut.field }, 400);

  const existing = await c.env.DB.prepare(
    "SELECT id FROM pairs WHERE user_id=? AND code=?"
  )
    .bind(uid, code)
    .first<{ id: number }>();
  if (existing) {
    return c.json({ error: "Kode pasangan sudah dipakai.", code: "pair_code_exists", field: "code" }, 409);
  }

  let partnerId: number | null = body?.partner_person_id ?? null;
  if (!partnerId && body?.partner_name) {
    const person = await findOrCreatePerson(c.env.DB, uid, String(body.partner_name));
    if (!person) {
      return err(400, c, "Nama partner wajib diisi.", "partner_name_required", "partner_name");
    }
    partnerId = person.id;
  }

  const res = await c.env.DB.prepare(
    `INSERT INTO pairs (user_id, code, pair_type, title, partner_person_id, expected_in, expected_out, status, certainty, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
  )
    .bind(
      uid,
      code,
      pairType,
      body?.title ?? null,
      partnerId,
      expIn.value,
      expOut.value,
      certainty,
      body?.note ?? null
    )
    .run();
  const id = Number(res.meta.last_row_id);
  return c.json(await loadPair(c.env.DB, uid, id), 201);
});

app.get("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const pair = await loadPair(c.env.DB, uid, id);
  if (!pair) return notFound(c);
  return c.json(pair);
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const body = await c.req.json();
  const allowed = new Set([
    "title",
    "partner_person_id",
    "partner_name",
    "expected_in",
    "expected_out",
    "certainty",
    "note",
  ]);
  for (const key of Object.keys(body ?? {})) {
    if (!allowed.has(key)) {
      return c.json(
        { error: `Field ${key} tidak didukung.`, code: "field_not_supported", field: key },
        400
      );
    }
  }
  const existing = await c.env.DB.prepare(
    "SELECT * FROM pairs WHERE id=? AND user_id=?"
  )
    .bind(id, uid)
    .first<any>();
  if (!existing) return notFound(c);

  const certainty = body.certainty ?? existing.certainty;
  if (!(CERTAINTIES as readonly string[]).includes(certainty)) {
    return err(400, c, "Kepastian tidak dikenal.", "certainty_invalid", "certainty");
  }
  const expIn = parseExpected(
    body.expected_in !== undefined ? body.expected_in : existing.expected_in,
    "expected_in"
  );
  if (!expIn.ok) return c.json({ error: expIn.error, code: expIn.code, field: expIn.field }, 400);
  const expOut = parseExpected(
    body.expected_out !== undefined ? body.expected_out : existing.expected_out,
    "expected_out"
  );
  if (!expOut.ok) return c.json({ error: expOut.error, code: expOut.code, field: expOut.field }, 400);

  let partnerId = existing.partner_person_id;
  if (body.partner_person_id !== undefined) {
    partnerId = body.partner_person_id ?? null;
  } else if (body.partner_name) {
    const person = await findOrCreatePerson(c.env.DB, uid, String(body.partner_name));
    if (!person) {
      return err(400, c, "Nama partner wajib diisi.", "partner_name_required", "partner_name");
    }
    partnerId = person.id;
  }

  const res = await c.env.DB.prepare(
    `UPDATE pairs SET title=?, partner_person_id=?, expected_in=?, expected_out=?, certainty=?, note=?
     WHERE id=? AND user_id=?`
  )
    .bind(
      body.title !== undefined ? body.title : existing.title,
      partnerId,
      expIn.value,
      expOut.value,
      certainty,
      body.note !== undefined ? body.note : existing.note,
      id,
      uid
    )
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json(await loadPair(c.env.DB, uid, id));
});

app.post("/:id/movements", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const body = await c.req.json();
  const ids = body?.movement_ids;
  if (!Array.isArray(ids) || !ids.length) {
    return err(400, c, "Pilih minimal satu gerakan.", "movement_ids_required", "movement_ids");
  }
  if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) {
    return err(400, c, "Daftar id gerakan tidak valid.", "movement_ids_invalid", "movement_ids");
  }
  const pair = await c.env.DB.prepare("SELECT * FROM pairs WHERE id=? AND user_id=?")
    .bind(id, uid)
    .first<any>();
  if (!pair) return notFound(c);
  if (pair.status !== "open") {
    return err(400, c, "Pasangan sudah ditutup.", "pair_closed", "status");
  }
  const kind = pair.pair_type === "passthrough" ? "passthrough" : "pair";

  for (const movementId of ids as number[]) {
    const m = await c.env.DB.prepare(
      "SELECT id, pair_id FROM movements WHERE id=? AND user_id=?"
    )
      .bind(movementId, uid)
      .first<{ id: number; pair_id: number | null }>();
    if (!m) return notFound(c);
    if (m.pair_id != null && m.pair_id !== id) {
      return c.json(
        {
          error: "Gerakan sudah terpasang ke pasangan lain.",
          code: "movement_already_paired",
          field: "movement_ids",
        },
        400
      );
    }
  }

  let changed = 0;
  for (const movementId of ids as number[]) {
    const res = await c.env.DB.prepare(
      `UPDATE movements
       SET pair_id=?, kind=?, category_id=CASE
           WHEN category_id IS NOT NULL AND category_id IN (
             SELECT id FROM categories WHERE user_id=? AND name IN ('Reimburse','Subscription')
           ) THEN NULL ELSE category_id END
       WHERE id=? AND user_id=?`
    )
      .bind(id, kind, uid, movementId, uid)
      .run();
    changed += Number(res.meta?.changes ?? 0);
  }
  if (changed === 0) return notFound(c);
  return c.json({ success: true, updated: changed, pair: await loadPair(c.env.DB, uid, id) });
});

app.delete("/:id/movements/:movementId", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const movementId = Number(c.req.param("movementId"));
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(movementId) || movementId <= 0) {
    return notFound(c);
  }
  const res = await c.env.DB.prepare(
    "UPDATE movements SET pair_id=NULL WHERE id=? AND user_id=? AND pair_id=?"
  )
    .bind(movementId, uid, id)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.post("/:id/close", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const res = await c.env.DB.prepare(
    "UPDATE pairs SET status='closed', closed_at=datetime('now') WHERE id=? AND user_id=? AND status='open'"
  )
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true, pair: await loadPair(c.env.DB, uid, id) });
});

app.post("/:id/reopen", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const body = await c.req.json();
  const reason = String(body?.reason ?? "").trim();
  if (!reason) {
    return err(400, c, "Alasan buka lagi wajib diisi.", "reason_required", "reason");
  }
  const res = await c.env.DB.prepare(
    `UPDATE pairs SET status='open', closed_at=NULL, reopened_at=datetime('now'), reopen_reason=?
     WHERE id=? AND user_id=? AND status='closed'`
  )
    .bind(reason, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true, pair: await loadPair(c.env.DB, uid, id) });
});

export default app;
