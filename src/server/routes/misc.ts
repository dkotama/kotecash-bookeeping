import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import {
  ccUtilizationColor,
  accountBalance,
  portfolioValue,
  parseAmount,
  type Movement,
  type Snapshot,
} from "../formulas";
import { notFound, resolveMovementKind } from "../helpers";

function recordBalance(env: any, uid: number, kind: string, entityId: number, amount: number) {
  return env.DB.prepare(
    "INSERT INTO balance_history (user_id, entity_kind, entity_id, amount) VALUES (?, ?, ?, ?)"
  )
    .bind(uid, kind, entityId, amount)
    .run();
}

// ---- Credit Cards ----
export const creditCards = new Hono<{ Bindings: Bindings; Variables: Variables }>();

creditCards.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT * FROM credit_cards WHERE user_id=? ORDER BY id"
  )
    .bind(uid)
    .all<any>();
  const mv = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, status FROM movements WHERE user_id=?"
  )
    .bind(uid)
    .all<Movement>();
  const out = res.results.map((cc: any) => {
    const balance = accountBalance("credit_card", cc.id, cc.balance, mv.results);
    return {
      ...cc,
      balance,
      utilization: cc.limit_amount > 0 ? balance / cc.limit_amount : 0,
      color: ccUtilizationColor(balance, cc.limit_amount),
      available: cc.limit_amount - balance,
    };
  });
  return c.json(out);
});

creditCards.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const limitAmt = parseAmount(body.limit_amount, "limit_amount");
  if (!limitAmt.ok) return c.json({ error: limitAmt.error, code: limitAmt.code, field: limitAmt.field }, 400);

  const res = await c.env.DB.prepare(
    `INSERT INTO credit_cards (user_id, name, limit_amount, balance, statement_day, due_day, min_payment_pct, interest_rate, annual_fee)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)`
  )
    .bind(
      uid,
      body.name,
      limitAmt.value,
      body.statement_day,
      body.due_day,
      body.min_payment_pct ?? 10,
      body.interest_rate ?? 0,
      body.annual_fee ?? 0
    )
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

creditCards.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const limitAmt = parseAmount(body.limit_amount, "limit_amount");
  if (!limitAmt.ok) return c.json({ error: limitAmt.error, code: limitAmt.code, field: limitAmt.field }, 400);

  const res = await c.env.DB.prepare(
    `UPDATE credit_cards SET name=?, limit_amount=?, statement_day=?, due_day=?, min_payment_pct=?, interest_rate=?, annual_fee=?
     WHERE id=? AND user_id=?`
  )
    .bind(
      body.name,
      limitAmt.value,
      body.statement_day,
      body.due_day,
      body.min_payment_pct ?? 10,
      body.interest_rate ?? 0,
      body.annual_fee ?? 0,
      id,
      uid
    )
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

creditCards.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const cc = await c.env.DB.prepare(
    "SELECT balance FROM credit_cards WHERE id=? AND user_id=?"
  )
    .bind(id, uid)
    .first<{ balance: number }>();
  if (!cc) return notFound(c);
  const mv = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, status FROM movements WHERE user_id=?"
  )
    .bind(uid)
    .all<Movement>();
  const balance = accountBalance("credit_card", Number(id), cc.balance, mv.results);
  if (balance !== 0) {
    return c.json({ error: "Kartu kredit dengan sisa tagihan tidak bisa dihapus.", code: "card_has_balance" }, 400);
  }
  const res = await c.env.DB.prepare("DELETE FROM credit_cards WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

// ---- Deposits ----
export const deposits = new Hono<{ Bindings: Bindings; Variables: Variables }>();

deposits.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT * FROM deposits WHERE user_id=? ORDER BY id"
  )
    .bind(uid)
    .all<any>();
  const mv = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, status FROM movements WHERE user_id=?"
  )
    .bind(uid)
    .all<Movement>();
  const out = res.results.map((d: any) => {
    const balance = accountBalance("deposit", d.id, d.amount, mv.results);
    const interestEarned = Math.round(d.amount * (d.rate / 100) * (d.tenor_months / 12));
    return {
      ...d,
      balance,
      interestEarned,
      maturityValue: d.amount + interestEarned,
      status: new Date(d.maturity_date) < new Date() ? "matured" : d.status,
    };
  });
  return c.json(out);
});

deposits.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "INSERT INTO deposits (user_id, bank, amount, rate, tenor_months, start_date, maturity_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      uid,
      body.bank,
      amt.value,
      body.rate ?? 0,
      body.tenor_months,
      body.start_date,
      body.maturity_date,
      "active"
    )
    .run();
  await recordBalance(c.env, uid, "deposit", res.meta.last_row_id as number, amt.value);
  return c.json({ id: res.meta.last_row_id }, 201);
});

deposits.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const res = await c.env.DB.prepare(
    "UPDATE deposits SET amount=?, rate=?, tenor_months=? WHERE id=? AND user_id=?"
  )
    .bind(amt.value, body.rate ?? 0, body.tenor_months, id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  await recordBalance(c.env, uid, "deposit", Number(id), amt.value);
  return c.json({ success: true });
});

deposits.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM deposits WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

deposits.post("/:id/withdraw", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const dep = await c.env.DB.prepare(
    "SELECT withdrawal_wallet_id FROM deposits WHERE id=? AND user_id=?"
  )
    .bind(id, uid)
    .first<{ withdrawal_wallet_id: number | null }>();
  const dstWallet = body.wallet_id ?? dep?.withdrawal_wallet_id;
  if (!dstWallet) {
    return c.json({ error: "Dompet tujuan wajib diisi.", code: "wallet_required", field: "wallet_id" }, 400);
  }
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  let interestValue: number | null = null;
  if (body.interest !== undefined && body.interest !== null && body.interest !== 0) {
    const intAmt = parseAmount(body.interest, "interest");
    if (!intAmt.ok) return c.json({ error: intAmt.error, code: intAmt.code, field: intAmt.field }, 400);
    interestValue = intAmt.value;
  }

  const date = body.date ?? new Date().toISOString().slice(0, 10);
  const withdrawKind = await resolveMovementKind(c.env.DB, uid, "deposit", "wallet", null);
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
       VALUES (?, ?, ?, ?, NULL, 'deposit', ?, 'wallet', ?, ?, 'posted')`
    ).bind(uid, date, amt.value, body.description ?? "Deposit withdrawal", id, dstWallet, withdrawKind),
    ...(interestValue !== null
      ? [
          c.env.DB.prepare(
            `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
             VALUES (?, ?, ?, ?, NULL, NULL, NULL, 'wallet', ?, 'uncategorized', 'posted')`
          ).bind(uid, date, interestValue, "Deposit interest", dstWallet),
        ]
      : []),
  ]);
  return c.json({ success: true }, 201);
});

// ---- Portfolios ----
export const portfolios = new Hono<{ Bindings: Bindings; Variables: Variables }>();

portfolios.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT * FROM portfolios WHERE user_id=? ORDER BY id"
  )
    .bind(uid)
    .all<any>();
  const snaps = await c.env.DB.prepare(
    "SELECT entity_kind, entity_id, amount, recorded_at FROM balance_history WHERE user_id=? AND entity_kind='portfolio'"
  )
    .bind(uid)
    .all<Snapshot>();
  const mv = await c.env.DB.prepare(
    "SELECT src_kind, src_id, dst_kind, dst_id, amount, date, status FROM movements WHERE user_id=?"
  )
    .bind(uid)
    .all<Movement>();
  const out = res.results.map((p: any) => ({
    ...p,
    currentValue: portfolioValue(p.id, snaps.results, mv.results),
  }));
  return c.json(out);
});

portfolios.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const body = await c.req.json();
  let val = 0;
  if (body.value !== undefined && body.value !== 0) {
    const amt = parseAmount(body.value, "value");
    if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);
    val = amt.value;
  }

  const res = await c.env.DB.prepare(
    "INSERT INTO portfolios (user_id, name, value) VALUES (?, ?, ?)"
  )
    .bind(uid, body.name, val)
    .run();
  await recordBalance(c.env, uid, "portfolio", res.meta.last_row_id as number, val);
  return c.json({ id: res.meta.last_row_id }, 201);
});

portfolios.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const body = await c.req.json();
  const amt = parseAmount(body.value, "value");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const results = await c.env.DB.batch([
    c.env.DB.prepare(
      "UPDATE portfolios SET name=?, updated_at=datetime('now'), last_snapshot_at=datetime('now') WHERE id=? AND user_id=?"
    ).bind(body.name, id, uid),
    c.env.DB.prepare(
      "INSERT INTO balance_history (user_id, entity_kind, entity_id, amount) VALUES (?, 'portfolio', ?, ?)"
    ).bind(uid, Number(id), amt.value),
  ]);
  if (results[0]?.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

portfolios.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM portfolios WHERE id=? AND user_id=?")
    .bind(id, uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

portfolios.post("/:id/trade", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = Number(c.req.param("id"));
  const body = await c.req.json();
  const amt = parseAmount(body.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);

  const walletId = body.wallet_id;
  if (!walletId) {
    return c.json({ error: "wallet_id wajib diisi.", code: "wallet_required", field: "wallet_id" }, 400);
  }
  const isBuy = (body.direction ?? "buy") === "buy";
  const [srcKind, srcId, dstKind, dstId] = isBuy
    ? ["wallet", walletId, "portfolio", id]
    : ["portfolio", id, "wallet", walletId];
  const kind = await resolveMovementKind(c.env.DB, uid, srcKind, dstKind, null);
  await c.env.DB.prepare(
    `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'posted')`
  )
    .bind(
      uid,
      body.date ?? new Date().toISOString().slice(0, 10),
      amt.value,
      body.description ?? null,
      srcKind,
      srcId,
      dstKind,
      dstId,
      kind
    )
    .run();
  return c.json({ success: true, kind }, 201);
});
