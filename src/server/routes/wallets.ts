import { Hono } from "hono";
import { actor, type AppContext, type Bindings, type Variables } from "../types";
import {
  accountBalance,
  parseAmount,
  effectiveKind,
  movementLabel,
  type Movement,
  type MovementKind,
  type Earmark,
} from "../formulas";
import { notFound, resolveMovementKind } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const wallets = await c.env.DB.prepare(
    "SELECT * FROM wallets WHERE user_id = ? ORDER BY id"
  )
    .bind(uid)
    .all<{ id: number; initial_balance: number }>();

  const mvRes = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, category_id, kind, status FROM movements WHERE user_id = ?"
  )
    .bind(uid)
    .all<Movement>();

  const out = [];
  for (const w of wallets.results) {
    const earmarks = await c.env.DB.prepare(
      "SELECT goal_id, source_type, source_id, amount FROM earmarks WHERE user_id = ? AND source_type='wallet' AND source_id=?"
    )
      .bind(uid, w.id)
      .all<Earmark>();

    const balance = accountBalance("wallet", w.id, w.initial_balance, mvRes.results);
    const earmarked = earmarks.results.reduce((s, e) => s + e.amount, 0);

    let income = 0;
    let transfersIn = 0;
    let expenses = 0;
    let transfersOut = 0;
    for (const m of mvRes.results) {
      if (m.status === "pending") continue;
      if (m.dst_kind === "wallet" && m.dst_id === w.id) {
        if (m.src_kind === null) income += m.amount;
        else transfersIn += m.amount;
      }
      if (m.src_kind === "wallet" && m.src_id === w.id) {
        if (m.dst_kind === null) expenses += m.amount;
        else transfersOut += m.amount;
      }
    }

    const activityRes = await c.env.DB.prepare(
      `SELECT m.*, c.name AS category_name, c.type AS category_type
       FROM movements m
       LEFT JOIN categories c ON c.id = m.category_id AND c.user_id = m.user_id
       WHERE m.user_id=? AND ((m.src_kind='wallet' AND m.src_id=?) OR (m.dst_kind='wallet' AND m.dst_id=?))
       ORDER BY m.date DESC, m.id DESC LIMIT 8`
    )
      .bind(uid, w.id, w.id)
      .all<any>();

    const activity = activityRes.results.map((m: any) => {
      const kind: MovementKind = effectiveKind({
        kind: m.kind,
        src_kind: m.src_kind,
        dst_kind: m.dst_kind,
        category_type: m.category_type,
      });
      const direction = m.dst_kind === "wallet" && m.dst_id === w.id ? "in" : "out";
      return {
        ...m,
        kind,
        direction,
        label: movementLabel(m.category_name, kind),
      };
    });

    const auditRes = await c.env.DB.prepare(
      `SELECT id, old_value, new_value, reason, actor, created_at
       FROM wallet_balance_audit
       WHERE user_id=? AND wallet_id=?
       ORDER BY created_at DESC, id DESC`
    )
      .bind(uid, w.id)
      .all<any>();

    out.push({
      ...w,
      balance,
      audit: auditRes.results,
      earmarked,
      free: balance - earmarked,
      reconciliation: { income, transfersIn, expenses, transfersOut },
      activity,
    });
  }
  return c.json(out);
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  if (!body.name) return c.json({ error: "Nama dompet wajib diisi.", code: "name_required", field: "name" }, 400);

  let initialBalance = 0;
  if (body.initial_balance !== undefined && body.initial_balance !== 0) {
    const amt = parseAmount(body.initial_balance, "initial_balance");
    if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);
    initialBalance = amt.value;
  }

  const res = await c.env.DB.prepare(
    "INSERT INTO wallets (user_id, name, type, account_number, initial_balance) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(uid, body.name, body.type ?? "bank", body.account_number ?? null, initialBalance)
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();

  if (body.initial_balance !== undefined) {
    const amt = parseAmount(body.initial_balance, "initial_balance");
    if (!amt.ok) {
      return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason) {
      return c.json(
        {
          error: "Alasan perubahan saldo awal wajib diisi.",
          code: "reason_required",
          field: "reason",
        },
        400
      );
    }
    const wallet = await c.env.DB.prepare(
      "SELECT id, initial_balance FROM wallets WHERE id=? AND user_id=?"
    )
      .bind(id, uid)
      .first<{ id: number; initial_balance: number }>();
    if (!wallet) return notFound(c);

    const oldValue = Number(wallet.initial_balance);
    const newValue = amt.value;
    const updateStmt =
      body.name !== undefined
        ? c.env.DB.prepare(
            "UPDATE wallets SET name=?, account_number=?, initial_balance=? WHERE id=? AND user_id=?"
          ).bind(body.name, body.account_number ?? null, newValue, id, uid)
        : c.env.DB.prepare(
            "UPDATE wallets SET initial_balance=? WHERE id=? AND user_id=?"
          ).bind(newValue, id, uid);
    const auditStmt = c.env.DB.prepare(
      `INSERT INTO wallet_balance_audit (user_id, wallet_id, old_value, new_value, reason, actor)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(uid, wallet.id, oldValue, newValue, reason, actor(c));
    await c.env.DB.batch([updateStmt, auditStmt]);
    return c.json({
      success: true,
      old_value: oldValue,
      new_value: newValue,
      initial_balance: newValue,
    });
  }

  const res = await c.env.DB.prepare(
    "UPDATE wallets SET name=?, account_number=? WHERE id=? AND user_id=?"
  )
    .bind(body.name, body.account_number ?? null, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM movements WHERE user_id=? AND ((src_kind='wallet' AND src_id=?) OR (dst_kind='wallet' AND dst_id=?))"
    ).bind(uid, id, id),
    c.env.DB.prepare(
      "DELETE FROM earmarks WHERE user_id=? AND source_type='wallet' AND source_id=?"
    ).bind(uid, id),
    c.env.DB.prepare("DELETE FROM wallets WHERE id=? AND user_id=?").bind(id, uid),
  ]);
  const walletDel = results[2];
  if (walletDel?.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

async function walletFreeFor(c: AppContext, uid: number, walletId: number): Promise<number> {
  const w = await c.env.DB.prepare(
    "SELECT initial_balance FROM wallets WHERE id=? AND user_id=?"
  )
    .bind(walletId, uid)
    .first<{ initial_balance: number }>();
  if (!w) return 0;
  const mv = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, status FROM movements WHERE user_id=?"
  )
    .bind(uid)
    .all<Movement>();
  const earmarks = await c.env.DB.prepare(
    "SELECT amount FROM earmarks WHERE user_id=? AND source_type='wallet' AND source_id=?"
  )
    .bind(uid, walletId)
    .all<{ amount: number }>();
  const balance = accountBalance("wallet", walletId, w.initial_balance, mv.results);
  const earmarked = earmarks.results.reduce((s, e) => s + e.amount, 0);
  return balance - earmarked;
}

app.post("/:id/income", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const kind = await resolveMovementKind(c.env.DB, uid, null, "wallet", body.category_id ?? null);
  const res = await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, 'wallet', ?, ?, 'posted')`
  )
    .bind(uid, body.date, amt.value, body.description ?? null, body.category_id ?? null, id, kind)
    .run();
  return c.json({ id: res.meta.last_row_id, kind }, 201);
});

app.post("/:id/expense", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const free = await walletFreeFor(c, uid, id);
  let warning: object | null = null;
  if (amt.value > free) {
    const goals = await c.env.DB.prepare(
      `SELECT DISTINCT g.name FROM earmarks e JOIN goals g ON g.id = e.goal_id
       WHERE e.user_id=? AND e.source_type='wallet' AND e.source_id=?`
    )
      .bind(uid, id)
      .all<{ name: string }>();
    warning = {
      type: "earmark_overspend",
      amount: amt.value,
      free,
      into: amt.value - free,
      impactedGoals: goals.results.map((g) => g.name),
    };
  }
  const kind = await resolveMovementKind(c.env.DB, uid, "wallet", null, body.category_id ?? null);
  const res = await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
     VALUES (?, ?, ?, ?, ?, 'wallet', ?, NULL, NULL, ?, 'posted')`
  )
    .bind(uid, body.date, amt.value, body.description ?? null, body.category_id ?? null, id, kind)
    .run();
  return c.json({ id: res.meta.last_row_id, kind, warning }, 201);
});

app.post("/transfer", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const srcKind = body.src_kind ?? "wallet";
  const dstKind = body.dst_kind ?? "wallet";
  const srcId = body.src_id ?? body.from_wallet_id;
  const dstId = body.dst_id ?? body.to_wallet_id;
  if (srcKind === dstKind && srcId === dstId) {
    return c.json({ error: "Tidak bisa transfer ke akun yang sama.", code: "same_account", field: "dst_id" }, 400);
  }
  const date = body.date ?? new Date().toISOString().slice(0, 10);
  const kind = await resolveMovementKind(c.env.DB, uid, srcKind, dstKind, null);
  await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'posted')`
  )
    .bind(uid, date, amt.value, body.notes ?? null, srcKind, srcId, dstKind, dstId, kind)
    .run();
  return c.json({ success: true, kind }, 201);
});

export default app;
