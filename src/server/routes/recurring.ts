import { Hono } from "hono";
import type { AppContext, Bindings, Variables } from "../types";
import { MOVEMENT_KINDS, parseAmount } from "../formulas";
import { notFound, resolveKindForPayload, resolveMovementKind } from "../helpers";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

export type Freq = "monthly" | "yearly" | "weekly" | "daily";

export interface RecurSpec {
  frequency: Freq;
  day_of_month: number | null;
  month_of_year: number | null;
  weekday: number | null;
}

/** Compute the next run date AFTER `afterDate` ('YYYY-MM-DD'). Pure. */
export function advanceNextRun(spec: RecurSpec, afterDate: string): string {
  const [y, m, d] = afterDate.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  if (spec.frequency === "monthly") {
    const dom = spec.day_of_month ?? 1;
    const next = new Date(Date.UTC(y, m, 1)); // next month
    next.setUTCDate(Math.min(dom, daysInMonth(next.getUTCFullYear(), next.getUTCMonth())));
    return toISO(next);
  }
  if (spec.frequency === "yearly") {
    const mm = (spec.month_of_year ?? 1) - 1;
    const dom = spec.day_of_month ?? 1;
    const next = new Date(Date.UTC(y + 1, mm, 1));
    next.setUTCDate(Math.min(dom, daysInMonth(next.getUTCFullYear(), next.getUTCMonth())));
    return toISO(next);
  }
  if (spec.frequency === "weekly") {
    base.setUTCDate(base.getUTCDate() + 7);
    return toISO(base);
  }
  base.setUTCDate(base.getUTCDate() + 1);
  return toISO(base);
}

function daysInMonth(year: number, month0: number): number {
  return new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
}
function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Period key used for double checks and skips. Pure. */
export function recurringPeriod(frequency: string, date: string): string {
  const d = String(date || "").slice(0, 10);
  if (frequency === "monthly") return d.slice(0, 7);
  if (frequency === "yearly") return d.slice(0, 4);
  return d;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return toISO(dt);
}

function periodBounds(frequency: string, date: string): [string, string] {
  const d = date.slice(0, 10);
  if (frequency === "monthly") {
    const ym = d.slice(0, 7);
    return [`${ym}-01`, `${ym}-31`];
  }
  if (frequency === "yearly") {
    const y = d.slice(0, 4);
    return [`${y}-01-01`, `${y}-12-31`];
  }
  return [shiftDate(d, -5), shiftDate(d, 5)];
}

function withinFiveDays(a: string, b: string): boolean {
  const ta = Date.parse(`${a.slice(0, 10)}T00:00:00Z`);
  const tb = Date.parse(`${b.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return false;
  return Math.abs(ta - tb) <= 5 * 86400000;
}

export interface RecurringTemplateLike {
  id: number;
  frequency: string;
  amount: number;
  src_kind: string | null;
  src_id: number | null;
  dst_kind: string | null;
  dst_id: number | null;
}

export interface MovementLike {
  id: number;
  date: string;
  amount: number;
  src_kind: string | null;
  src_id: number | null;
  dst_kind: string | null;
  dst_id: number | null;
  recurring_id?: number | null;
  status?: string;
}

/** Finds a manual movement that already covers the same wallet, amount, period and date +/- 5 days. Pure. */
export function findManualMatch(
  template: RecurringTemplateLike,
  movements: MovementLike[],
  nextRun: string
): MovementLike | null {
  const period = recurringPeriod(template.frequency, nextRun);
  for (const m of movements) {
    if (m.recurring_id !== null && m.recurring_id !== undefined && Number(m.recurring_id) === Number(template.id)) {
      continue;
    }
    if (Number(m.amount) !== Number(template.amount)) continue;
    if (recurringPeriod(template.frequency, m.date) !== period) continue;
    if (!withinFiveDays(m.date, nextRun)) continue;

    if (template.src_kind === "wallet") {
      if (m.src_kind !== template.src_kind || Number(m.src_id) !== Number(template.src_id)) continue;
    } else if (template.dst_kind === "wallet") {
      if (m.dst_kind !== template.dst_kind || Number(m.dst_id) !== Number(template.dst_id)) continue;
    } else {
      continue;
    }
    return m;
  }
  return null;
}

export interface SweepWarning {
  type: string;
  template_id?: number;
  movement_id?: number;
  description?: string | null;
  date?: string;
  amount?: number;
  message: string;
}

export interface SweepResult {
  emitted: number;
  posted: number;
  pending: number;
  linked: number;
  skipped: number;
  held: number;
  warnings: SweepWarning[];
}

async function advanceTemplate(db: D1Database, t: any): Promise<void> {
  const spec: RecurSpec = {
    frequency: t.frequency,
    day_of_month: t.day_of_month,
    month_of_year: t.month_of_year,
    weekday: t.weekday,
  };
  await db
    .prepare("UPDATE recurring_templates SET next_run=? WHERE id=?")
    .bind(advanceNextRun(spec, String(t.next_run).slice(0, 10)), t.id)
    .run();
}

/** Materialize due templates with the Phase 2 guards. Shared by /sweep and tests. */
export async function sweepRecurring(
  db: D1Database,
  uid: number,
  today: string
): Promise<SweepResult> {
  const due = await db
    .prepare(
      "SELECT * FROM recurring_templates WHERE user_id=? AND active=1 AND next_run <= ? ORDER BY id"
    )
    .bind(uid, today)
    .all<any>();

  const result: SweepResult = {
    emitted: 0,
    posted: 0,
    pending: 0,
    linked: 0,
    skipped: 0,
    held: 0,
    warnings: [],
  };

  for (const t of due.results) {
    const nextRun = String(t.next_run).slice(0, 10);
    const period = recurringPeriod(t.frequency, nextRun);

    const skip = await db
      .prepare("SELECT 1 AS found FROM recurring_skips WHERE template_id=? AND period=?")
      .bind(t.id, period)
      .first<{ found: number }>();
    if (skip) {
      await advanceTemplate(db, t);
      result.skipped++;
      continue;
    }

    if (t.src_kind === "wallet") {
      const wallet = await db
        .prepare("SELECT id FROM wallets WHERE id=? AND user_id=?")
        .bind(t.src_id, uid)
        .first<{ id: number }>();
      if (!wallet) {
        result.held++;
        result.warnings.push({
          type: "source_wallet_missing",
          template_id: t.id,
          description: t.description,
          message: "Dompet sumber tidak ditemukan. Gerakan ditahan.",
        });
        continue;
      }
    }

    const [start, end] = periodBounds(t.frequency, nextRun);
    const mvRes = await db
      .prepare(
        `SELECT id, date, amount, src_kind, src_id, dst_kind, dst_id, recurring_id, status
         FROM movements
         WHERE user_id=? AND date >= ? AND date <= ?`
      )
      .bind(uid, start, end)
      .all<MovementLike>();
    const movements = mvRes.results;

    const duplicate = movements.some(
      (m) =>
        m.recurring_id !== null &&
        m.recurring_id !== undefined &&
        Number(m.recurring_id) === Number(t.id) &&
        recurringPeriod(t.frequency, m.date) === period
    );
    if (duplicate) {
      await advanceTemplate(db, t);
      result.skipped++;
      continue;
    }

    const manual = findManualMatch(t, movements, nextRun);
    if (manual) {
      await db
        .prepare("UPDATE movements SET recurring_id=? WHERE id=? AND user_id=?")
        .bind(t.id, manual.id, uid)
        .run();
      await advanceTemplate(db, t);
      result.linked++;
      continue;
    }

    const status = Number(t.auto_post) === 1 ? "posted" : "pending";
    const kindRes = await resolveKindForPayload(db, uid, {
      kind: t.kind ?? undefined,
      src_kind: t.src_kind,
      dst_kind: t.dst_kind,
      category_id: t.category_id,
      description: t.description,
    });
    const kind = kindRes.ok
      ? kindRes.kind
      : await resolveMovementKind(db, uid, t.src_kind, t.dst_kind, t.category_id);

    await db
      .prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, recurring_id, kind, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        uid,
        nextRun,
        t.amount,
        t.description,
        t.category_id,
        t.src_kind,
        t.src_id,
        t.dst_kind,
        t.dst_id,
        t.id,
        kind,
        status
      )
      .run();
    await advanceTemplate(db, t);
    result.emitted++;
    if (status === "pending") result.pending++;
    else result.posted++;
  }

  return result;
}

app.get("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare(
    "SELECT * FROM recurring_templates WHERE user_id=? ORDER BY id"
  )
    .bind(uid)
    .all();
  return c.json(res.results);
});

app.get("/warnings", async (c: AppContext) => {
  const uid = c.get("userId");
  const today = todayISO();
  const warnings: SweepWarning[] = [];

  const templates = await c.env.DB.prepare(
    "SELECT id, description, src_kind, src_id FROM recurring_templates WHERE user_id=? AND active=1 ORDER BY id"
  )
    .bind(uid)
    .all<any>();
  for (const t of templates.results) {
    if (t.src_kind === "wallet") {
      const wallet = await c.env.DB.prepare(
        "SELECT id FROM wallets WHERE id=? AND user_id=?"
      )
        .bind(t.src_id, uid)
        .first<{ id: number }>();
      if (!wallet) {
        warnings.push({
          type: "source_wallet_missing",
          template_id: t.id,
          description: t.description,
          message: "Dompet sumber tidak ditemukan. Gerakan ditahan.",
        });
      }
    }
  }

  const pending = await c.env.DB.prepare(
    `SELECT id, date, amount, description, recurring_id
     FROM movements
     WHERE user_id=? AND status='pending'
     ORDER BY date, id`
  )
    .bind(uid)
    .all<any>();
  for (const m of pending.results) {
    if (String(m.date).slice(0, 10) < today) {
      warnings.push({
        type: "phantom_pending",
        movement_id: m.id,
        template_id: m.recurring_id ?? undefined,
        description: m.description,
        date: m.date,
        amount: m.amount,
        message: "Gerakan hantu: potongan belum dikonfirmasi dan tanggal sudah lewat. Hapus atau lewati.",
      });
    }
  }

  return c.json({ warnings });
});

app.post("/", async (c: AppContext) => {
  const uid = c.get("userId");
  const b = await c.req.json();
  const amt = parseAmount(b.amount, "amount");
  if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);
  if (!b.frequency) return c.json({ error: "Frekuensi wajib diisi.", code: "frequency_required", field: "frequency" }, 400);
  if (b.kind !== undefined && b.kind !== null && b.kind !== "") {
    if (typeof b.kind !== "string" || !(MOVEMENT_KINDS as readonly string[]).includes(b.kind)) {
      return c.json({ error: "Jenis gerakan tidak dikenal.", code: "kind_invalid", field: "kind" }, 400);
    }
  }

  const firstRun = b.next_run ?? todayISO();
  const autoPost =
    b.auto_post === undefined || b.auto_post === null
      ? 1
      : b.auto_post === true || Number(b.auto_post) === 1
        ? 1
        : 0;
  const res = await c.env.DB.prepare(
    `INSERT INTO recurring_templates (user_id, frequency, day_of_month, month_of_year, weekday, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, next_run, active, auto_post, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  )
    .bind(
      uid,
      b.frequency,
      b.day_of_month ?? null,
      b.month_of_year ?? null,
      b.weekday ?? null,
      amt.value,
      b.description ?? null,
      b.category_id ?? null,
      b.src_kind ?? null,
      b.src_id ?? null,
      b.dst_kind ?? null,
      b.dst_id ?? null,
      firstRun,
      autoPost,
      b.kind ?? null
    )
    .run();
  return c.json({ id: res.meta.last_row_id }, 201);
});

app.delete("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const res = await c.env.DB.prepare("DELETE FROM recurring_templates WHERE id=? AND user_id=?")
    .bind(c.req.param("id"), uid)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.put("/:id", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  const b = await c.req.json();

  if (b.amount !== undefined) {
    const amt = parseAmount(b.amount, "amount");
    if (!amt.ok) return c.json({ error: amt.error, code: amt.code, field: amt.field }, 400);
  }

  const sets: string[] = [];
  const args: any[] = [];
  for (const k of [
    "description",
    "amount",
    "frequency",
    "day_of_month",
    "month_of_year",
    "weekday",
    "category_id",
    "src_kind",
    "src_id",
    "dst_kind",
    "dst_id",
    "next_run",
  ]) {
    if (b[k] !== undefined) {
      sets.push(k + "=?");
      args.push(b[k]);
    }
  }
  if (b.active !== undefined) {
    sets.push("active=?");
    args.push(b.active ? 1 : 0);
  }
  if (b.auto_post !== undefined) {
    sets.push("auto_post=?");
    args.push(b.auto_post === true || Number(b.auto_post) === 1 ? 1 : 0);
  }
  if (b.kind !== undefined) {
    if (b.kind !== null && b.kind !== "") {
      if (typeof b.kind !== "string" || !(MOVEMENT_KINDS as readonly string[]).includes(b.kind)) {
        return c.json({ error: "Jenis gerakan tidak dikenal.", code: "kind_invalid", field: "kind" }, 400);
      }
    }
    sets.push("kind=?");
    args.push(b.kind ?? null);
  }
  if (!sets.length) return c.json({ error: "Tidak ada data yang diubah.", code: "nothing_to_update" }, 400);
  args.push(id, uid);
  const res = await c.env.DB.prepare(
    `UPDATE recurring_templates SET ${sets.join(", ")} WHERE id=? AND user_id=?`
  )
    .bind(...args)
    .run();
  if (res.meta?.changes === 0) return notFound(c);
  return c.json({ success: true });
});

app.post("/:id/skip", async (c: AppContext) => {
  const uid = c.get("userId");
  const id = c.req.param("id");
  let b: any = {};
  try {
    b = await c.req.json();
  } catch (e) {
    b = {};
  }
  const period = typeof b?.period === "string" ? b.period.trim() : "";
  if (!period) {
    return c.json(
      { error: "Periode wajib diisi.", code: "period_required", field: "period" },
      400
    );
  }
  const t = await c.env.DB.prepare(
    "SELECT id FROM recurring_templates WHERE id=? AND user_id=?"
  )
    .bind(id, uid)
    .first<{ id: number }>();
  if (!t) return notFound(c);
  await c.env.DB.prepare(
    "INSERT OR IGNORE INTO recurring_skips (template_id, period) VALUES (?, ?)"
  )
    .bind(t.id, period)
    .run();
  return c.json({ success: true, template_id: t.id, period });
});

app.post("/sweep", async (c: AppContext) => {
  const uid = c.get("userId");
  const result = await sweepRecurring(c.env.DB, uid, todayISO());
  return c.json(result);
});

export default app;
