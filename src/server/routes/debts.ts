import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { parseAmount, debtRemaining, type Movement } from "../formulas";
import { notFound } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function err(c: AppContext, status: number, error: string, code: string, field?: string) {
  return c.json(field ? { error, code, field } : { error, code }, status);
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

async function loadDebt(db: D1Database, uid: number, id: number) {
  const debt = await db
    .prepare(
      `SELECT d.*, p.name AS person_name,
         c.name AS write_off_category_name
       FROM debts d
       JOIN persons p ON p.id = d.person_id AND p.user_id = d.user_id
       LEFT JOIN categories c ON c.id = d.write_off_category_id AND c.user_id = d.user_id
       WHERE d.id=? AND d.user_id=?`
    )
    .bind(id, uid)
    .first<any>();
  if (!debt) return null;
  const movs = await db
    .prepare(
      `SELECT m.*,
         (SELECT name FROM wallets w WHERE w.id=m.src_id AND m.src_kind='wallet') AS src_wallet_name,
         (SELECT name FROM wallets w WHERE w.id=m.dst_id AND m.dst_kind='wallet') AS dst_wallet_name
       FROM movements m
       WHERE m.user_id=? AND (m.debt_id=? OR ((m.src_kind IN ('receivable','payable') AND m.src_id=?) OR (m.dst_kind IN ('receivable','payable') AND m.dst_id=?)))
       ORDER BY m.date ASC, m.id ASC`
    )
    .bind(uid, id, id, id)
    .all<Movement>();
  const remaining = debtRemaining(debt, movs.results as any);
  return {
    ...debt,
    remaining,
    paid_amount: debt.principal - remaining,
    movements: movs.results,
  };
}

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const direction = c.req.query("direction");
  const status = c.req.query("status");
  let sql = `SELECT d.*, p.name AS person_name, c.name AS write_off_category_name
             FROM debts d
             JOIN persons p ON p.id=d.person_id AND p.user_id=d.user_id
             LEFT JOIN categories c ON c.id=d.write_off_category_id AND c.user_id=d.user_id
             WHERE d.user_id=?`;
  const args: (string | number)[] = [uid];
  if (direction === "receivable" || direction === "payable") {
    sql += " AND d.direction=?";
    args.push(direction);
  }
  if (status === "open" || status === "settled" || status === "written_off") {
    sql += " AND d.status=?";
    args.push(status);
  }
  sql += " ORDER BY d.status ASC, d.opened_at DESC, d.id DESC";
  const [debtsRes, movsRes] = await Promise.all([
    c.env.DB.prepare(sql).bind(...args).all<any>(),
    c.env.DB.prepare(
      "SELECT * FROM movements WHERE user_id=? AND (debt_id IS NOT NULL OR src_kind IN ('receivable','payable') OR dst_kind IN ('receivable','payable'))"
    )
      .bind(uid)
      .all<Movement>(),
  ]);
  const list = debtsRes.results.map((d: any) => {
    const remaining = debtRemaining(d, movsRes.results as any);
    return { ...d, remaining, paid_amount: d.principal - remaining };
  });
  return c.json(list);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const direction = body?.direction;
  if (direction !== "receivable" && direction !== "payable") {
    return err(c, 400, "Arah utang harus receivable atau payable.", "direction_invalid", "direction");
  }
  const principal = parseAmount(body?.principal, "principal");
  if (!principal.ok) {
    return c.json({ error: principal.error, code: principal.code, field: principal.field }, 400);
  }
  const openedAt = body?.opened_at || today();
  const walletId = Number(body?.wallet_id);
  if (!Number.isSafeInteger(walletId) || walletId <= 0) {
    return err(c, 400, "Dompet wajib dipilih.", "wallet_id_required", "wallet_id");
  }
  const wallet = await c.env.DB.prepare(
    "SELECT id FROM wallets WHERE id=? AND user_id=?"
  )
    .bind(walletId, uid)
    .first<{ id: number }>();
  if (!wallet) {
    return err(c, 404, "Dompet tidak ditemukan.", "wallet_not_found", "wallet_id");
  }

  let personId: number | null = body?.person_id ? Number(body.person_id) : null;
  let personName = "";
  if (personId) {
    const person = await c.env.DB.prepare(
      "SELECT id, name FROM persons WHERE id=? AND user_id=?"
    )
      .bind(personId, uid)
      .first<{ id: number; name: string }>();
    if (!person) return err(c, 404, "Orang tidak ditemukan.", "person_not_found", "person_id");
    personName = person.name;
  } else if (body?.person_name) {
    const person = await findOrCreatePerson(c.env.DB, uid, String(body.person_name));
    if (!person) return err(c, 400, "Nama orang wajib diisi.", "name_required", "person_name");
    personId = person.id;
    personName = person.name;
  } else {
    return err(c, 400, "Orang wajib dipilih.", "person_required", "person_id");
  }

  const debtRes = await c.env.DB.prepare(
    `INSERT INTO debts (user_id, person_id, direction, principal, opened_at, due_date, status, note)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
  )
    .bind(uid, personId, direction, principal.value, openedAt, body?.due_date ?? null, body?.note ?? null)
    .run();
  const debtId = Number(debtRes.meta.last_row_id);

  const desc = body?.note || (direction === "receivable" ? `Piutang ${personName}` : `Utang ${personName}`);
  if (direction === "receivable") {
    await c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, debt_id)
       VALUES (?, ?, ?, ?, NULL, 'wallet', ?, 'receivable', ?, 'debt', 'posted', ?)`
    )
      .bind(uid, openedAt, principal.value, desc, walletId, debtId, debtId)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, debt_id)
       VALUES (?, ?, ?, ?, NULL, 'payable', ?, 'wallet', ?, 'debt', 'posted', ?)`
    )
      .bind(uid, openedAt, principal.value, desc, debtId, walletId, debtId)
      .run();
  }

  return c.json(await loadDebt(c.env.DB, uid, debtId), 201);
});

app.get("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const debt = await loadDebt(c.env.DB, uid, id);
  if (!debt) return notFound(c);
  return c.json(debt);
});

app.post("/:id/pay", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const body = await c.req.json();
  const amount = parseAmount(body?.amount, "amount");
  if (!amount.ok) {
    return c.json({ error: amount.error, code: amount.code, field: amount.field }, 400);
  }
  const debt = await c.env.DB.prepare(
    "SELECT d.*, p.name AS person_name FROM debts d JOIN persons p ON p.id=d.person_id WHERE d.id=? AND d.user_id=?"
  )
    .bind(id, uid)
    .first<any>();
  if (!debt) return notFound(c);
  if (debt.status !== "open") {
    return err(c, 400, "Utang atau piutang ini tidak terbuka.", "debt_not_open", "status");
  }
  const walletId = Number(body?.wallet_id);
  if (!Number.isSafeInteger(walletId) || walletId <= 0) {
    return err(c, 400, "Dompet wajib dipilih.", "wallet_id_required", "wallet_id");
  }
  const wallet = await c.env.DB.prepare("SELECT id FROM wallets WHERE id=? AND user_id=?")
    .bind(walletId, uid)
    .first<{ id: number }>();
  if (!wallet) return err(c, 404, "Dompet tidak ditemukan.", "wallet_not_found", "wallet_id");

  const current = await loadDebt(c.env.DB, uid, id);
  const remaining = Number(current?.remaining ?? 0);
  if (amount.value > remaining) {
    return c.json(
      {
        error: "Jumlah bayar lebih besar dari sisa.",
        code: "amount_exceeds_remaining",
        field: "amount",
      },
      400
    );
  }
  const date = body?.date || today();
  const desc = body?.note || (debt.direction === "receivable" ? `Bayar piutang ${debt.person_name}` : `Bayar utang ${debt.person_name}`);
  if (debt.direction === "receivable") {
    await c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, debt_id)
       VALUES (?, ?, ?, ?, NULL, 'receivable', ?, 'wallet', ?, 'debt', 'posted', ?)`
    )
      .bind(uid, date, amount.value, desc, id, walletId, id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, debt_id)
       VALUES (?, ?, ?, ?, NULL, 'wallet', ?, 'payable', ?, 'debt', 'posted', ?)`
    )
      .bind(uid, date, amount.value, desc, walletId, id, id)
      .run();
  }
  const after = await loadDebt(c.env.DB, uid, id);
  const newRemaining = Number(after?.remaining ?? 0);
  let status = "open";
  if (newRemaining <= 0) {
    status = "settled";
    await c.env.DB.prepare("UPDATE debts SET status='settled' WHERE id=? AND user_id=?")
      .bind(id, uid)
      .run();
  }
  return c.json({ success: true, remaining: newRemaining, status, debt: after });
});

app.post("/:id/write-off", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return notFound(c);
  const body = await c.req.json();
  const debt = await loadDebt(c.env.DB, uid, id);
  if (!debt) return notFound(c);
  if (debt.direction !== "receivable") {
    return err(c, 400, "Hapus buku hanya untuk piutang.", "write_off_not_allowed", "direction");
  }
  if (debt.status !== "open") {
    return err(c, 400, "Piutang ini tidak terbuka.", "debt_not_open", "status");
  }
  const reason = String(body?.reason ?? "").trim();
  if (!reason) {
    return err(c, 400, "Alasan hapus buku wajib diisi.", "reason_required", "reason");
  }
  const categoryId = Number(body?.category_id);
  if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
    return err(c, 400, "Kategori pengeluaran wajib dipilih.", "category_required", "category_id");
  }
  const category = await c.env.DB.prepare(
    "SELECT id, type FROM categories WHERE id=? AND user_id=?"
  )
    .bind(categoryId, uid)
    .first<{ id: number; type: string }>();
  if (!category) {
    return err(c, 404, "Kategori tidak ditemukan.", "category_not_found", "category_id");
  }
  if (category.type !== "expense") {
    return err(c, 400, "Kategori hapus buku harus bertipe pengeluaran.", "category_type_mismatch", "category_id");
  }
  const remaining = Number(debt.remaining ?? 0);
  if (remaining <= 0) {
    return err(c, 400, "Sisa piutang sudah nol.", "debt_not_open", "status");
  }
  await c.env.DB.prepare(
    `UPDATE debts
     SET status='written_off', write_off_at=datetime('now'), write_off_amount=?,
         write_off_category_id=?, write_off_reason=?
     WHERE id=? AND user_id=?`
  )
    .bind(remaining, categoryId, reason, id, uid)
    .run();
  return c.json({ success: true, debt: await loadDebt(c.env.DB, uid, id) });
});

export default app;
