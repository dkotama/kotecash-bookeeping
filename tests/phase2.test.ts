import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { Hono } from "hono";
import {
  accountBalance,
  parseAmount,
  pnl,
  statsByKind,
  validateKindCategory,
  type Movement,
  type CategoryInfo,
} from "../src/server/formulas";
import movementsApp from "../src/server/routes/movements";
import walletsApp from "../src/server/routes/wallets";
import recurringApp from "../src/server/routes/recurring";
import statsApp from "../src/server/routes/stats";
import dashboardApp from "../src/server/routes/dashboard";

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as { DatabaseSync: any };
type DatabaseSync = any;

function createD1(sqlite: DatabaseSync): D1Database {
  function makeStmt(query: string, args: any[] = []) {
    const run = async () => {
      const stmt = sqlite.prepare(query);
      const info = stmt.run(...args);
      return {
        success: true,
        meta: {
          last_row_id: Number(info.lastInsertRowid),
          changes: Number(info.changes),
        },
      };
    };
    const all = async () => {
      const stmt = sqlite.prepare(query);
      const rows = stmt.all(...args);
      return { results: rows };
    };
    const first = async () => {
      const stmt = sqlite.prepare(query);
      const row = stmt.get(...args);
      return row ?? null;
    };
    return {
      _query: query,
      _args: args,
      bind: (...params: any[]) => makeStmt(query, params),
      all,
      first,
      run,
    };
  }
  return {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch(stmts: any[]) {
      const results: any[] = [];
      for (const s of stmts) {
        const stmt = sqlite.prepare(s._query);
        if (/^\s*SELECT/i.test(s._query)) {
          results.push({ success: true, results: stmt.all(...(s._args || [])), meta: {} });
        } else {
          const info = stmt.run(...(s._args || []));
          results.push({
            success: true,
            meta: { last_row_id: Number(info.lastInsertRowid), changes: Number(info.changes) },
          });
        }
      }
      return results;
    },
  } as unknown as D1Database;
}

function setupDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of [
    "0001_init.sql",
    "0002_balance_history.sql",
    "0003_movements.sql",
    "0004_drop_legacy_ledgers.sql",
    "0005_movement_kind.sql",
    "0006_tags.sql",
    "0007_phase2_data_safety.sql",
    "0008_phase4_pairs_debts_scope.sql",
  ]) {
    sqlite.exec(readFileSync(resolve(process.cwd(), "db/migrations", file), "utf8"));
  }
  sqlite.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'admin@example.com', 'x')");
  sqlite.exec(
    "INSERT INTO categories (id, user_id, name, type) VALUES (1, 1, 'Makan', 'expense'), (2, 1, 'Gaji', 'income')"
  );
  sqlite.exec(
    "INSERT INTO wallets (id, user_id, name, type, initial_balance) VALUES (1, 1, 'BCA', 'bank', 1000000), (2, 1, 'Dompet', 'cash', 500000)"
  );
  return { sqlite, db: createD1(sqlite) };
}

function makeApp(db: D1Database) {
  const app = new Hono<{ Variables: { userId: number } }>();
  app.use("*", async (c, next) => {
    c.set("userId", 1);
    await next();
  });
  app.route("/api/movements", movementsApp);
  app.route("/api/wallets", walletsApp);
  app.route("/api/recurring", recurringApp);
  app.route("/api/stats", statsApp);
  app.route("/api", dashboardApp);
  return { app, env: { DB: db } as any };
}

async function jsonReq(app: any, env: any, path: string, method: string, body?: any) {
  const res = await app.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env
  );
  const data = await res.json<any>();
  return { res, data };
}

function addTemplate(
  sqlite: DatabaseSync,
  overrides: Partial<{
    id: number;
    amount: number;
    description: string;
    src_kind: string | null;
    src_id: number | null;
    next_run: string;
    auto_post: number;
    kind: string;
    category_id: number | null;
  }> = {}
) {
  const t = {
    id: 10,
    amount: 150000,
    description: "BPJS",
    src_kind: "wallet",
    src_id: 1,
    next_run: "2026-07-05",
    auto_post: 1,
    kind: "expense",
    category_id: 1,
    ...overrides,
  };
  sqlite
    .prepare(
      `INSERT INTO recurring_templates
       (id, user_id, frequency, day_of_month, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, next_run, active, auto_post, kind)
       VALUES (?, 1, 'monthly', 5, ?, ?, ?, ?, ?, NULL, NULL, ?, 1, ?, ?)`
    )
    .run(t.id, t.amount, t.description, t.category_id, t.src_kind, t.src_id, t.next_run, t.auto_post, t.kind);
}

describe("Phase 2 unit tests", () => {
  it("parseAmount still rejects strings and decimals (guard used by balance edit)", () => {
    expect(parseAmount(109500)).toEqual({ ok: true, value: 109500 });
    const str = parseAmount("109500");
    expect(!str.ok && str.code).toBe("amount_not_number");
    const dec = parseAmount(109500.5);
    expect(!dec.ok && dec.code).toBe("amount_not_integer");
  });

  it("validateKindCategory validates adjustment and interest rules", () => {
    const noReason = validateKindCategory({
      kind: "adjustment",
      src_kind: null,
      dst_kind: "wallet",
      description: "",
    });
    expect(!noReason.ok && noReason.code).toBe("reason_required");

    const adjWithCat = validateKindCategory({
      kind: "adjustment",
      src_kind: null,
      dst_kind: "wallet",
      category_id: 1,
      description: "Koreksi",
    });
    expect(!adjWithCat.ok && adjWithCat.code).toBe("category_not_allowed");

    const adjOk = validateKindCategory({
      kind: "adjustment",
      src_kind: null,
      dst_kind: "wallet",
      category_id: null,
      description: "Koreksi",
    });
    expect(adjOk.ok).toBe(true);

    const interestExpenseCat = validateKindCategory({
      kind: "interest",
      src_kind: null,
      dst_kind: "wallet",
      category_id: 1,
      category_type: "expense",
    });
    expect(!interestExpenseCat.ok && interestExpenseCat.code).toBe("category_type_mismatch");

    const interestOk = validateKindCategory({
      kind: "interest",
      src_kind: null,
      dst_kind: "wallet",
      category_id: null,
    });
    expect(interestOk.ok).toBe(true);

    const incomeNoCat = validateKindCategory({
      kind: "income",
      src_kind: null,
      dst_kind: "wallet",
      category_id: null,
    });
    expect(!incomeNoCat.ok && incomeNoCat.code).toBe("category_required");
  });

  it("interest is counted as income on its own kind line", () => {
    const cats: CategoryInfo[] = [
      { id: 1, name: "Makan", type: "expense" },
      { id: 2, name: "Gaji", type: "income" },
    ];
    const movements: Movement[] = [
      {
        id: 1,
        date: "2026-12-01",
        amount: 1000000,
        category_id: 2,
        src_kind: null,
        src_id: null,
        dst_kind: "wallet",
        dst_id: 1,
        kind: "income",
        status: "posted",
      },
      {
        id: 2,
        date: "2026-12-20",
        amount: 70000,
        category_id: null,
        src_kind: null,
        src_id: null,
        dst_kind: "wallet",
        dst_id: 1,
        kind: "interest",
        status: "posted",
      },
      {
        id: 3,
        date: "2026-12-05",
        amount: 200000,
        category_id: 1,
        src_kind: "wallet",
        src_id: 1,
        dst_kind: null,
        dst_id: null,
        kind: "expense",
        status: "posted",
      },
    ];
    const stats = statsByKind(movements, cats, "2026-12");
    expect(stats.income).toBe(1070000);
    expect(stats.expense).toBe(200000);
    const interestLine = stats.byKind.find((line) => line.kind === "interest");
    expect(interestLine).toMatchObject({ count: 1, total: 70000, label: "Bunga bank" });
    expect(pnl(movements, "2026-12", cats).income).toBe(1070000);
  });

  it("pending movements are ignored by balance and stats", () => {
    const movements: Movement[] = [
      {
        id: 1,
        date: "2026-12-05",
        amount: 150000,
        category_id: 1,
        src_kind: "wallet",
        src_id: 1,
        dst_kind: null,
        dst_id: null,
        kind: "expense",
        status: "pending",
      },
    ];
    expect(accountBalance("wallet", 1, 1000000, movements)).toBe(1000000);
    const stats = statsByKind(
      movements,
      [{ id: 1, name: "Makan", type: "expense" }],
      "2026-12"
    );
    expect(stats.expense).toBe(0);
  });
});

describe("Phase 2 API tests", () => {
  it("opening balance edit writes audit, rejects missing reason, and returns 404 for missing wallet", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);

    const missingReason = await jsonReq(app, env, "/api/wallets/1", "PUT", {
      initial_balance: 1250000,
    });
    expect(missingReason.res.status).toBe(400);
    expect(missingReason.data).toMatchObject({ code: "reason_required", field: "reason" });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM wallet_balance_audit").get()).toEqual({ n: 0 });

    const ok = await jsonReq(app, env, "/api/wallets/1", "PUT", {
      initial_balance: 1250000,
      reason: "Koreksi saldo awal dari mutasi bank",
    });
    expect(ok.res.status).toBe(200);
    expect(ok.data.old_value).toBe(1000000);
    expect(ok.data.new_value).toBe(1250000);
    expect(sqlite.prepare("SELECT initial_balance FROM wallets WHERE id=1").get()).toEqual({
      initial_balance: 1250000,
    });
    const audit = sqlite
      .prepare("SELECT old_value, new_value, reason, actor FROM wallet_balance_audit WHERE wallet_id=1")
      .all();
    expect(audit).toEqual([
      {
        old_value: 1000000,
        new_value: 1250000,
        reason: "Koreksi saldo awal dari mutasi bank",
        actor: "web",
      },
    ]);

    const list = await jsonReq(app, env, "/api/wallets", "GET");
    expect(list.data[0].initial_balance).toBe(1250000);
    expect(list.data[0].audit).toHaveLength(1);
    expect(list.data[0].audit[0].new_value).toBe(1250000);

    const missingWallet = await jsonReq(app, env, "/api/wallets/999", "PUT", {
      initial_balance: 500000,
      reason: "Koreksi",
    });
    expect(missingWallet.res.status).toBe(404);
    expect(missingWallet.data.code).toBe("not_found");
  });

  it("recurring double per period is blocked", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 10 });
    sqlite
      .prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, recurring_id, kind, status)
         VALUES (1, '2026-07-10', 150000, 'BPJS', 1, 'wallet', 1, NULL, NULL, 10, 'expense', 'posted')`
      )
      .run();

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.res.status).toBe(200);
    expect(sweep.data.emitted).toBe(0);
    expect(sweep.data.skipped).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements WHERE recurring_id=10").get()).toEqual({
      n: 1,
    });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=10").get()).toEqual({
      next_run: "2026-08-05",
    });
  });

  it("manual entry covering the period is linked instead of duplicated", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 11, amount: 200000, description: "Internet" });
    sqlite
      .prepare(
        `INSERT INTO movements (user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status)
         VALUES (1, '2026-07-03', 200000, 'Internet manual', 1, 'wallet', 1, NULL, NULL, 'expense', 'posted')`
      )
      .run();

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.res.status).toBe(200);
    expect(sweep.data.emitted).toBe(0);
    expect(sweep.data.linked).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT recurring_id FROM movements").get()).toEqual({ recurring_id: 11 });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=11").get()).toEqual({
      next_run: "2026-08-05",
    });
  });

  it("skip month advances next_run without creating a movement", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 12, amount: 300000, description: "Listrik" });

    const badSkip = await jsonReq(app, env, "/api/recurring/12/skip", "POST", {});
    expect(badSkip.res.status).toBe(400);
    expect(badSkip.data.code).toBe("period_required");

    const skip = await jsonReq(app, env, "/api/recurring/12/skip", "POST", { period: "2026-07" });
    expect(skip.res.status).toBe(200);
    expect(sqlite.prepare("SELECT template_id, period FROM recurring_skips").get()).toEqual({
      template_id: 12,
      period: "2026-07",
    });

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.data.emitted).toBe(0);
    expect(sweep.data.skipped).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=12").get()).toEqual({
      next_run: "2026-08-05",
    });
  });

  it("pending bank deduction is not counted until confirmed", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 13, auto_post: 0 });

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.data.emitted).toBe(1);
    expect(sweep.data.pending).toBe(1);
    const row = sqlite.prepare("SELECT id, status FROM movements WHERE recurring_id=13").get();
    expect(row.status).toBe("pending");

    const beforeStats = await jsonReq(app, env, "/api/stats?month=2026-07", "GET");
    expect(beforeStats.data.expense).toBe(0);
    const walletsBefore = await jsonReq(app, env, "/api/wallets", "GET");
    expect(walletsBefore.data[0].balance).toBe(1000000);

    const warnings = await jsonReq(app, env, "/api/recurring/warnings", "GET");
    expect(warnings.data.warnings.some((w: any) => w.type === "phantom_pending")).toBe(true);

    const confirm = await jsonReq(app, env, `/api/movements/${row.id}/confirm`, "POST");
    expect(confirm.res.status).toBe(200);
    expect(sqlite.prepare("SELECT status FROM movements WHERE id=?").get(row.id)).toEqual({
      status: "posted",
    });

    const afterStats = await jsonReq(app, env, "/api/stats?month=2026-07", "GET");
    expect(afterStats.data.expense).toBe(150000);
    const walletsAfter = await jsonReq(app, env, "/api/wallets", "GET");
    expect(walletsAfter.data[0].balance).toBe(850000);

    const again = await jsonReq(app, env, `/api/movements/${row.id}/confirm`, "POST");
    expect(again.res.status).toBe(404);
  });

  it("GET dashboard writes nothing; sweep is its own call", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 14, amount: 100000, description: "Air" });

    const dash = await jsonReq(app, env, "/api/dashboard?month=2026-07", "GET");
    expect(dash.res.status).toBe(200);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=14").get()).toEqual({
      next_run: "2026-07-05",
    });

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.data.emitted).toBe(1);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=14").get()).toEqual({
      next_run: "2026-08-05",
    });
  });

  it("template created without auto_post defaults to posted and counts in balance", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);

    const created = await jsonReq(app, env, "/api/recurring", "POST", {
      frequency: "monthly",
      day_of_month: 5,
      amount: 150000,
      description: "BPJS",
      category_id: 1,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      next_run: "2026-07-05",
    });
    expect(created.res.status).toBe(201);
    expect(
      sqlite.prepare("SELECT auto_post FROM recurring_templates WHERE id=?").get(created.data.id)
    ).toEqual({ auto_post: 1 });

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.data.emitted).toBe(1);
    expect(sweep.data.posted).toBe(1);
    expect(
      sqlite.prepare("SELECT status FROM movements WHERE recurring_id=?").get(created.data.id)
    ).toEqual({ status: "posted" });

    const stats = await jsonReq(app, env, "/api/stats?month=2026-07", "GET");
    expect(stats.data.expense).toBe(150000);
    const wallets = await jsonReq(app, env, "/api/wallets", "GET");
    expect(wallets.data[0].balance).toBe(850000);
  });

  it("migration 0007 keeps templates that existed before it posted", () => {
    const sqlite = new DatabaseSync(":memory:");
    for (const file of [
      "0001_init.sql",
      "0002_balance_history.sql",
      "0003_movements.sql",
      "0004_drop_legacy_ledgers.sql",
      "0005_movement_kind.sql",
      "0006_tags.sql",
    ]) {
      sqlite.exec(readFileSync(resolve(process.cwd(), "db/migrations", file), "utf8"));
    }
    sqlite.exec("INSERT INTO users (id, email, password_hash) VALUES (1, 'admin@example.com', 'x')");
    sqlite.exec(
      "INSERT INTO recurring_templates (id, user_id, frequency, day_of_month, amount, description, src_kind, src_id, next_run, active) VALUES (1, 1, 'monthly', 5, 150000, 'BPJS', 'wallet', 1, '2026-07-05', 1)"
    );
    sqlite.exec(
      readFileSync(resolve(process.cwd(), "db/migrations", "0007_phase2_data_safety.sql"), "utf8")
    );
    expect(sqlite.prepare("SELECT auto_post FROM recurring_templates WHERE id=1").get()).toEqual({
      auto_post: 1,
    });
  });

  it("missing source wallet holds the template with a warning", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    addTemplate(sqlite, { id: 15, src_kind: "wallet", src_id: 999 });

    const sweep = await jsonReq(app, env, "/api/recurring/sweep", "POST");
    expect(sweep.data.emitted).toBe(0);
    expect(sweep.data.held).toBe(1);
    expect(sweep.data.warnings[0].type).toBe("source_wallet_missing");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT next_run FROM recurring_templates WHERE id=15").get()).toEqual({
      next_run: "2026-07-05",
    });

    const warnings = await jsonReq(app, env, "/api/recurring/warnings", "GET");
    expect(warnings.data.warnings.some((w: any) => w.type === "source_wallet_missing")).toBe(true);
  });

  it("accepts adjustment and interest with plan validation", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);

    const adjNoReason = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 250000,
      date: "2026-12-10",
      kind: "adjustment",
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      description: "",
    });
    expect(adjNoReason.res.status).toBe(400);
    expect(adjNoReason.data).toMatchObject({ code: "reason_required", field: "description" });

    const adjWithCat = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 250000,
      date: "2026-12-10",
      kind: "adjustment",
      category_id: 1,
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      description: "Koreksi",
    });
    expect(adjWithCat.res.status).toBe(400);
    expect(adjWithCat.data.code).toBe("category_not_allowed");

    const adjBadStructure = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 250000,
      date: "2026-12-10",
      kind: "adjustment",
      src_kind: "wallet",
      src_id: 1,
      dst_kind: "wallet",
      dst_id: 2,
      description: "Koreksi",
    });
    expect(adjBadStructure.res.status).toBe(400);
    expect(adjBadStructure.data.code).toBe("kind_structure_invalid");

    const adjOk = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 250000,
      date: "2026-12-10",
      kind: "adjustment",
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 2,
      description: "Penyesuaian saldo awal",
    });
    expect(adjOk.res.status).toBe(201);
    expect(adjOk.data.kind).toBe("adjustment");

    const interestBadCat = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 70000,
      date: "2026-12-20",
      kind: "interest",
      category_id: 1,
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      description: "Bunga",
    });
    expect(interestBadCat.res.status).toBe(400);
    expect(interestBadCat.data.code).toBe("category_type_mismatch");

    const interestBadStructure = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 70000,
      date: "2026-12-20",
      kind: "interest",
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      description: "Bunga",
    });
    expect(interestBadStructure.res.status).toBe(400);
    expect(interestBadStructure.data.code).toBe("kind_structure_invalid");

    const interestOk = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 70000,
      date: "2026-12-20",
      kind: "interest",
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      description: "Bunga bank Desember",
    });
    expect(interestOk.res.status).toBe(201);
    expect(interestOk.data.kind).toBe("interest");

    const invalidKind = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 70000,
      date: "2026-12-20",
      kind: "bogus",
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      description: "Bunga",
    });
    expect(invalidKind.res.status).toBe(400);
    expect(invalidKind.data.code).toBe("kind_invalid");

    const rows = sqlite
      .prepare("SELECT kind, status FROM movements ORDER BY id")
      .all();
    expect(rows).toEqual([
      { kind: "adjustment", status: "posted" },
      { kind: "interest", status: "posted" },
    ]);

    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.income).toBe(70000);
    const interestLine = stats.data.byKind.find((line: any) => line.kind === "interest");
    expect(interestLine).toMatchObject({ count: 1, total: 70000 });
    const adjLine = stats.data.byKind.find((line: any) => line.kind === "adjustment");
    expect(adjLine).toMatchObject({ count: 1, total: 250000 });
  });
});
