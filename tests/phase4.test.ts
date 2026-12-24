import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as { DatabaseSync: any };
type DatabaseSync = any;
import { Hono } from "hono";
import {
  pairResult,
  debtRemaining,
  effectiveScope,
  planBracketPrefixDryRun,
} from "../src/server/formulas";
import movementsApp from "../src/server/routes/movements";
import pairsApp from "../src/server/routes/pairs";
import personsApp from "../src/server/routes/persons";
import debtsApp from "../src/server/routes/debts";
import statsApp from "../src/server/routes/stats";
import dashboardApp from "../src/server/routes/dashboard";
import walletsApp from "../src/server/routes/wallets";
import { categories } from "../src/server/routes/manage";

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

function seedDb() {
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
  sqlite.exec(`
    INSERT INTO categories (id, user_id, name, type, default_scope) VALUES
      (1, 1, 'Makan', 'expense', 'personal'),
      (2, 1, 'Gaji', 'income', 'personal'),
      (3, 1, 'Freelance', 'income', 'sidejob'),
      (4, 1, 'Langganan', 'expense', 'sidejob'),
      (5, 1, 'Hapus Buku', 'expense', 'personal'),
      (6, 1, 'Reimburse', 'expense', 'personal'),
      (7, 1, 'Subscription', 'expense', 'personal')
  `);
  sqlite.exec(`
    INSERT INTO wallets (id, user_id, name, type, initial_balance) VALUES
      (1, 1, 'BCA', 'bank', 1000000),
      (2, 1, 'GoPay', 'e-wallet', 500000)
  `);
  sqlite.exec(`
    INSERT INTO movements (id, user_id, date, amount, description, category_id, src_kind, src_id, dst_kind, dst_id, kind, status, scope) VALUES
      (1, 1, '2026-12-01', 2000000, 'Gaji Desember', 2, NULL, NULL, 'wallet', 1, 'income', 'posted', NULL),
      (2, 1, '2026-12-02', 200000, 'Makan keluarga', 1, 'wallet', 1, NULL, NULL, 'expense', 'posted', NULL),
      (3, 1, '2026-12-03', 150000, '[P-001] Reimburse Budi', 6, 'wallet', 1, NULL, NULL, 'pair', 'posted', NULL),
      (4, 1, '2026-12-04', 120000, '[P-002] Netflix', 7, 'wallet', 1, NULL, NULL, 'pair', 'posted', NULL),
      (5, 1, '2026-12-05', 150000, '[P-002] Bayar Netflix Sari', 7, NULL, NULL, 'wallet', 1, 'pair', 'posted', NULL),
      (6, 1, '2026-12-06', 50000, 'Titipan Sari', NULL, 'wallet', 2, NULL, NULL, 'pair', 'posted', NULL),
      (7, 1, '2026-12-07', 500000, 'Proyek freelance', 3, NULL, NULL, 'wallet', 1, 'income', 'posted', NULL),
      (8, 1, '2026-12-08', 100000, 'Langganan desain', 4, 'wallet', 1, NULL, NULL, 'expense', 'posted', NULL),
      (9, 1, '2026-12-09', 75000, 'Langganan pribadi', 4, 'wallet', 1, NULL, NULL, 'expense', 'posted', 'personal'),
      (10, 1, '2026-12-10', 300000, 'Bonus freelance pribadi', 3, NULL, NULL, 'wallet', 1, 'income', 'posted', 'personal')
  `);
  return { sqlite, db: createD1(sqlite) };
}

function makeApp(db: D1Database) {
  const app = new Hono<{ Variables: { userId: number } }>();
  app.use("*", async (c, next) => {
    c.set("userId", 1);
    await next();
  });
  app.route("/api/movements", movementsApp);
  app.route("/api/pairs", pairsApp);
  app.route("/api/persons", personsApp);
  app.route("/api/debts", debtsApp);
  app.route("/api/stats", statsApp);
  app.route("/api", dashboardApp);
  app.route("/api/wallets", walletsApp);
  app.route("/api/categories", categories);
  return { app, env: { DB: db } as any };
}

async function jsonReq(app: any, env: any, path: string, method: string, body?: any) {
  const res = await app.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    env
  );
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { res, data };
}

function walletBalances(sqlite: DatabaseSync) {
  const wallets = sqlite.prepare("SELECT id, initial_balance FROM wallets ORDER BY id").all();
  const movements = sqlite.prepare("SELECT * FROM movements").all();
  const out: Record<number, number> = {};
  for (const w of wallets) {
    let bal = w.initial_balance;
    for (const m of movements) {
      if (m.status === "pending") continue;
      if (m.src_kind === "wallet" && m.src_id === w.id) bal -= m.amount;
      if (m.dst_kind === "wallet" && m.dst_id === w.id) bal += m.amount;
    }
    out[w.id] = bal;
  }
  return out;
}

function linkPair002(app: any, env: any) {
  return jsonReq(app, env, "/api/pairs", "POST", {
    code: "P-002",
    pair_type: "reimburse",
    title: "Netflix keluarga",
    partner_name: "Sari",
    expected_out: 120000,
    expected_in: 150000,
    certainty: "sure",
  }).then(async ({ data }) => {
    const link = await jsonReq(app, env, `/api/pairs/${data.id}/movements`, "POST", {
      movement_ids: [4, 5],
    });
    const close = await jsonReq(app, env, `/api/pairs/${data.id}/close`, "POST", {});
    return { id: data.id, link, close };
  });
}

describe("Phase 4 unit tests", () => {
  it("pairResult computes cuan, boncos and impas", () => {
    expect(
      pairResult([
        { amount: 150000, src_kind: null, dst_kind: "wallet" },
        { amount: 120000, src_kind: "wallet", dst_kind: null },
      ])
    ).toMatchObject({ actual_in: 150000, actual_out: 120000, actual_amount: 30000, result_type: "cuan" });
    expect(
      pairResult([
        { amount: 100000, src_kind: null, dst_kind: "wallet" },
        { amount: 120000, src_kind: "wallet", dst_kind: null },
      ])
    ).toMatchObject({ actual_amount: -20000, result_type: "boncos" });
    expect(
      pairResult([
        { amount: 50000, src_kind: null, dst_kind: "wallet" },
        { amount: 50000, src_kind: "wallet", dst_kind: null },
      ]).result_type
    ).toBe("impas");
  });

  it("debtRemaining follows partial payments for receivable and payable", () => {
    const receivable = { id: 7, direction: "receivable" };
    const movements = [
      { amount: 500000, src_kind: "wallet", src_id: 1, dst_kind: "receivable", dst_id: 7 },
      { amount: 200000, src_kind: "receivable", src_id: 7, dst_kind: "wallet", dst_id: 1 },
    ];
    expect(debtRemaining(receivable, movements)).toBe(300000);
    const payable = { id: 8, direction: "payable" };
    expect(
      debtRemaining(payable, [
        { amount: 300000, src_kind: "payable", src_id: 8, dst_kind: "wallet", dst_id: 1 },
        { amount: 100000, src_kind: "wallet", src_id: 1, dst_kind: "payable", dst_id: 8 },
      ])
    ).toBe(200000);
  });

  it("effectiveScope uses movement override then category default then personal", () => {
    expect(effectiveScope({ scope: "sidejob" }, { default_scope: "personal" })).toBe("sidejob");
    expect(effectiveScope({ scope: "personal" }, { default_scope: "sidejob" })).toBe("personal");
    expect(effectiveScope({ scope: null }, { default_scope: "sidejob" })).toBe("sidejob");
    expect(effectiveScope({ scope: null }, null)).toBe("personal");
  });

  it("dry run plan maps pair prefixes first, LUPA, receivables and tags with exact counts", () => {
    const plan = planBracketPrefixDryRun([
      { id: 1, description: "[P-001] Reimburse Budi", amount: 100000, src_kind: "wallet", dst_kind: null, category_name: "Reimburse" },
      { id: 2, description: "[P-001] Bayar Budi", amount: 120000, src_kind: null, dst_kind: "wallet", category_name: "Reimburse" },
      { id: 3, description: "[P-MEI] Langganan", amount: 50000, src_kind: "wallet", dst_kind: null, category_name: "Subscription" },
      { id: 4, description: "[LUPA] Kopi", amount: 25000, src_kind: "wallet", dst_kind: null, category_name: null },
      { id: 5, description: "[Project Contoh 2026] Desain", amount: 300000, src_kind: null, dst_kind: "wallet", category_name: null },
      { id: 6, description: "[Piutang Sari] pinjam", amount: 400000, src_kind: "wallet", dst_kind: null, category_name: null },
      { id: 7, description: "[Piutang Sari] bayar", amount: 150000, src_kind: null, dst_kind: "wallet", category_name: null },
      { id: 8, description: "Makan biasa", amount: 75000, src_kind: "wallet", dst_kind: null, category_name: null },
    ]);
    expect(plan.scanned).toBe(8);
    expect(plan.pair_groups).toHaveLength(2);
    expect(plan.pair_groups[0]).toMatchObject({
      code: "P-001",
      pair_type: "reimburse",
      certainty: "sure",
      count: 2,
      total_amount: 220000,
      expected_in: 120000,
      expected_out: 100000,
    });
    expect(plan.pair_groups[1]).toMatchObject({
      code: "P-MEI",
      pair_type: "subscription",
      certainty: "unsure",
      count: 1,
      total_amount: 50000,
    });
    expect(plan.pair_movement_count).toBe(3);
    expect(plan.pair_total_amount).toBe(270000);
    expect(plan.lupa_movement_count).toBe(1);
    expect(plan.lupa_total_amount).toBe(25000);
    expect(plan.lupa_tag_name).toBe("LUPA");
    expect(plan.lupa_needs_review).toBe(true);
    expect(plan.receivables).toEqual([
      { person_name: "Sari", count: 2, total_lent: 400000, total_repaid: 150000, movement_ids: [6, 7] },
    ]);
    expect(plan.receivable_movement_count).toBe(2);
    expect(plan.receivable_total_amount).toBe(550000);
    expect(plan.tag_movement_count).toBe(2);
    expect(plan.tag_link_count).toBe(1);
    expect(plan.unique_tags).toBe(2);
    expect(plan.tag_total_amount).toBe(325000);
    expect(plan.unchanged_movement_count).toBe(1);
    expect(plan.grand_total_amount).toBe(1220000);
  });

  it("migration 0008 is additive and does not archive legacy categories", () => {
    const { sqlite } = seedDb();
    const legacy = sqlite
      .prepare("SELECT name, archived_at FROM categories WHERE name IN ('Reimburse','Subscription') ORDER BY name")
      .all();
    expect(legacy).toEqual([
      { name: "Reimburse", archived_at: null },
      { name: "Subscription", archived_at: null },
    ]);
  });
});

describe("Phase 4 API tests", () => {
  it("unpaired inbox lists pair-like movements and link/unlink keeps amount, date, wallet and balances", async () => {
    const { sqlite, db } = seedDb();
    const { app, env } = makeApp(db);

    const inbox = await jsonReq(app, env, "/api/pairs/inbox", "GET");
    expect(inbox.res.status).toBe(200);
    expect(inbox.data.items.map((m: any) => m.id).sort((a: number, b: number) => a - b)).toEqual([3, 4, 5, 6]);

    const before = walletBalances(sqlite);
    const pairRes = await jsonReq(app, env, "/api/pairs", "POST", {
      code: "P-002",
      pair_type: "reimburse",
      partner_name: "Sari",
      expected_in: 150000,
      expected_out: 120000,
    });
    expect(pairRes.res.status).toBe(201);
    expect(pairRes.data.partner_name).toBe("Sari");

    const rowBefore = sqlite.prepare("SELECT amount, date, src_kind, src_id, dst_kind, dst_id FROM movements WHERE id=4").get();
    const link = await jsonReq(app, env, `/api/pairs/${pairRes.data.id}/movements`, "POST", { movement_ids: [4, 5] });
    expect(link.res.status).toBe(200);
    expect(link.data.updated).toBe(2);
    expect(walletBalances(sqlite)).toEqual(before);
    expect(
      sqlite.prepare("SELECT amount, date, src_kind, src_id, dst_kind, dst_id FROM movements WHERE id=4").get()
    ).toEqual(rowBefore);

    const inboxAfterLink = await jsonReq(app, env, "/api/pairs/inbox", "GET");
    expect(inboxAfterLink.data.items.map((m: any) => m.id).sort((a: number, b: number) => a - b)).toEqual([3, 6]);

    const unlink = await jsonReq(app, env, `/api/pairs/${pairRes.data.id}/movements/4`, "DELETE");
    expect(unlink.res.status).toBe(200);
    expect(walletBalances(sqlite)).toEqual(before);
    expect(
      sqlite.prepare("SELECT amount, date, src_kind, src_id, dst_kind, dst_id FROM movements WHERE id=4").get()
    ).toEqual(rowBefore);
    const inboxAfterUnlink = await jsonReq(app, env, "/api/pairs/inbox", "GET");
    expect(inboxAfterUnlink.data.items.map((m: any) => m.id)).toContain(4);
  });

  it("pair gross money is not income or expense, Hasil pasangan shows the net, and proof is Rp0", async () => {
    const { sqlite, db } = seedDb();
    const { app, env } = makeApp(db);
    const { id } = await linkPair002(app, env);

    const detail = await jsonReq(app, env, `/api/pairs/${id}`, "GET");
    expect(detail.data.result_type).toBe("cuan");
    expect(detail.data.result_amount).toBe(30000);
    expect(detail.data.actual_in).toBe(150000);
    expect(detail.data.actual_out).toBe(120000);

    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.income).toBe(2300000);
    expect(stats.data.expense).toBe(275000);
    expect(stats.data.pairResult.total).toBe(30000);
    expect(stats.data.pairResult.cuan).toBe(30000);
    expect(stats.data.pairResult.boncos).toBe(0);
    expect(stats.data.pairResult.pairs[0].code).toBe("P-002");
    expect(stats.data.proof.balanced).toBe(true);
    expect(stats.data.proof.difference).toBe(0);
    expect(walletBalances(sqlite)[1]).toBe(3305000);
  });

  it("boncos pair closes with negative result", async () => {
    const { db } = seedDb();
    const { app, env } = makeApp(db);
    const pair = await jsonReq(app, env, "/api/pairs", "POST", {
      code: "P-003",
      pair_type: "reimburse",
      partner_name: "Budi",
      expected_out: 120000,
      expected_in: 100000,
    });
    const mOut = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-04",
      amount: 120000,
      src_kind: "wallet",
      src_id: 1,
      kind: "pair",
      pair_id: pair.data.id,
      description: "Bayar dulu",
    });
    const mIn = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-05",
      amount: 100000,
      src_kind: null,
      dst_kind: "wallet",
      dst_id: 1,
      kind: "pair",
      pair_id: pair.data.id,
      description: "Diganti",
    });
    expect(mOut.res.status).toBe(201);
    expect(mIn.res.status).toBe(201);
    const closed = await jsonReq(app, env, `/api/pairs/${pair.data.id}/close`, "POST", {});
    expect(closed.data.pair.result_type).toBe("boncos");
    expect(closed.data.pair.result_amount).toBe(-20000);
    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.pairResult.boncos).toBe(20000);
    expect(stats.data.proof.difference).toBe(0);
  });

  it("debt remaining is correct after two partial payments; lending and repayment are not income or expense", async () => {
    const { db } = seedDb();
    const { app, env } = makeApp(db);
    const statsBefore = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");

    const debtRes = await jsonReq(app, env, "/api/debts", "POST", {
      person_name: "Budi",
      direction: "receivable",
      principal: 500000,
      opened_at: "2026-12-11",
      due_date: "2027-01-11",
      wallet_id: 1,
    });
    expect(debtRes.res.status).toBe(201);
    const debtId = debtRes.data.id;
    expect(debtRes.data.remaining).toBe(500000);

    const pay1 = await jsonReq(app, env, `/api/debts/${debtId}/pay`, "POST", {
      amount: 200000,
      wallet_id: 1,
      date: "2026-12-12",
    });
    expect(pay1.res.status).toBe(200);
    expect(pay1.data.remaining).toBe(300000);
    const pay2 = await jsonReq(app, env, `/api/debts/${debtId}/pay`, "POST", {
      amount: 100000,
      wallet_id: 1,
      date: "2026-12-13",
    });
    expect(pay2.data.remaining).toBe(200000);

    const detail = await jsonReq(app, env, `/api/debts/${debtId}`, "GET");
    expect(detail.data.remaining).toBe(200000);
    expect(detail.data.paid_amount).toBe(300000);
    expect(detail.data.movements).toHaveLength(3);

    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.income).toBe(statsBefore.data.income);
    expect(stats.data.expense).toBe(statsBefore.data.expense);
    expect(stats.data.proof.difference).toBe(0);

    const over = await jsonReq(app, env, `/api/debts/${debtId}/pay`, "POST", {
      amount: 250000,
      wallet_id: 1,
      date: "2026-12-14",
    });
    expect(over.res.status).toBe(400);
    expect(over.data.code).toBe("amount_exceeds_remaining");
  });

  it("payable direction: borrowing and paying are not income or expense and remaining is right", async () => {
    const { db } = seedDb();
    const { app, env } = makeApp(db);
    const debtRes = await jsonReq(app, env, "/api/debts", "POST", {
      person_id: undefined,
      person_name: "Sari",
      direction: "payable",
      principal: 300000,
      opened_at: "2026-12-14",
      wallet_id: 1,
    });
    expect(debtRes.res.status).toBe(201);
    const id = debtRes.data.id;
    const pay = await jsonReq(app, env, `/api/debts/${id}/pay`, "POST", {
      amount: 100000,
      wallet_id: 1,
      date: "2026-12-15",
    });
    expect(pay.data.remaining).toBe(200000);
    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.income).toBe(2300000);
    expect(stats.data.expense).toBe(275000);
    expect(stats.data.proof.difference).toBe(0);
    const list = await jsonReq(app, env, "/api/debts?direction=payable", "GET");
    expect(list.data).toHaveLength(1);
    expect(list.data[0].remaining).toBe(200000);
  });

  it("Hapus buku adds one expense with category and reason, adds proof line, and keeps proof at Rp0", async () => {
    const { sqlite, db } = seedDb();
    const { app, env } = makeApp(db);
    const debt = await jsonReq(app, env, "/api/debts", "POST", {
      person_name: "Budi",
      direction: "receivable",
      principal: 500000,
      opened_at: "2026-12-11",
      wallet_id: 1,
    });
    const debtId = debt.data.id;
    await jsonReq(app, env, `/api/debts/${debtId}/pay`, "POST", {
      amount: 200000,
      wallet_id: 1,
      date: "2026-12-12",
    });
    await jsonReq(app, env, `/api/debts/${debtId}/pay`, "POST", {
      amount: 100000,
      wallet_id: 1,
      date: "2026-12-13",
    });

    const beforeWriteOff = walletBalances(sqlite);
    const noReason = await jsonReq(app, env, `/api/debts/${debtId}/write-off`, "POST", {
      category_id: 5,
      reason: "",
    });
    expect(noReason.res.status).toBe(400);
    expect(noReason.data.code).toBe("reason_required");

    const writeOff = await jsonReq(app, env, `/api/debts/${debtId}/write-off`, "POST", {
      category_id: 5,
      reason: "Tidak akan dibayar",
    });
    expect(writeOff.res.status).toBe(200);
    expect(writeOff.data.debt.status).toBe("written_off");
    expect(writeOff.data.debt.write_off_amount).toBe(200000);
    expect(walletBalances(sqlite)).toEqual(beforeWriteOff);

    const stats = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(stats.data.expense).toBe(475000);
    expect(stats.data.writeOffs.count).toBe(1);
    expect(stats.data.writeOffs.total).toBe(200000);
    expect(stats.data.writeOffs.items[0]).toMatchObject({
      category_name: "Hapus Buku",
      reason: "Tidak akan dibayar",
      amount: 200000,
    });
    expect(
      stats.data.expenseByCategory.find((l: any) => l.category_name === "Hapus Buku")
    ).toMatchObject({ total: 200000, count: 1 });
    expect(stats.data.proof.balanced).toBe(true);
    expect(stats.data.proof.difference).toBe(0);
    const writeOffTerm = stats.data.proof.terms.find((t: any) => t.kind === "write_off");
    expect(writeOffTerm).toMatchObject({
      label: "Hapus buku (tanpa uang keluar)",
      net: 200000,
    });

    const allStats = await jsonReq(app, env, "/api/stats?period=all", "GET");
    expect(allStats.data.proof.difference).toBe(0);

    const payableDebt = await jsonReq(app, env, "/api/debts", "POST", {
      person_name: "Sari",
      direction: "payable",
      principal: 100000,
      opened_at: "2026-12-14",
      wallet_id: 1,
    });
    const rejected = await jsonReq(app, env, `/api/debts/${payableDebt.data.id}/write-off`, "POST", {
      category_id: 5,
      reason: "Coba",
    });
    expect(rejected.res.status).toBe(400);
    expect(rejected.data.code).toBe("write_off_not_allowed");
  });

  it("dashboard and stats default to Personal, Sidejob tab shows only sidejob movements, category default with override", async () => {
    const { db } = seedDb();
    const { app, env } = makeApp(db);

    const dashPersonal = await jsonReq(app, env, "/api/dashboard?month=2026-12", "GET");
    expect(dashPersonal.data.scope).toBe("personal");
    expect(dashPersonal.data.income).toBe(2300000);
    expect(dashPersonal.data.expense).toBe(275000);

    const dashSidejob = await jsonReq(app, env, "/api/dashboard?month=2026-12&scope=sidejob", "GET");
    expect(dashSidejob.data.scope).toBe("sidejob");
    expect(dashSidejob.data.income).toBe(500000);
    expect(dashSidejob.data.expense).toBe(100000);

    const statsDefault = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(statsDefault.data.scope).toBe("personal");
    expect(statsDefault.data.income).toBe(2300000);
    expect(statsDefault.data.expense).toBe(275000);

    const statsSidejob = await jsonReq(app, env, "/api/stats?month=2026-12&scope=sidejob", "GET");
    expect(statsSidejob.data.income).toBe(500000);
    expect(statsSidejob.data.expense).toBe(100000);
    expect(statsSidejob.data.expenseByCategory.map((c: any) => c.category_name)).toEqual(["Langganan"]);
    expect(statsSidejob.data.proof.difference).toBe(0);

    const catCreate = await jsonReq(app, env, "/api/categories", "POST", {
      name: "Proyek Samping",
      type: "expense",
      default_scope: "sidejob",
    });
    expect(catCreate.res.status).toBe(201);
    const cats = await jsonReq(app, env, "/api/categories", "GET");
    const createdCat = cats.data.find((c: any) => c.name === "Proyek Samping");
    expect(createdCat.default_scope).toBe("sidejob");

    const autoScope = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-16",
      amount: 40000,
      description: "Alat proyek",
      category_id: createdCat.id,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      kind: "expense",
    });
    expect(autoScope.res.status).toBe(201);
    const manualOverride = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-17",
      amount: 60000,
      description: "Alat pribadi",
      category_id: createdCat.id,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      kind: "expense",
      scope: "personal",
    });
    expect(manualOverride.res.status).toBe(201);

    const sideAfter = await jsonReq(app, env, "/api/stats?month=2026-12&scope=sidejob", "GET");
    expect(sideAfter.data.expense).toBe(140000);
    const personalAfter = await jsonReq(app, env, "/api/stats?month=2026-12", "GET");
    expect(personalAfter.data.expense).toBe(335000);

    const listed = await jsonReq(app, env, "/api/movements?scope=sidejob", "GET");
    const ids = listed.data.map((m: any) => m.id);
    expect(ids).toContain(autoScope.data.id);
    expect(ids).not.toContain(manualOverride.data.id);
    expect(listed.data.every((m: any) => m.effective_scope === "sidejob")).toBe(true);

    const badScope = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-18",
      amount: 10000,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      category_id: 1,
      kind: "expense",
      scope: "lain",
    });
    expect(badScope.res.status).toBe(400);
    expect(badScope.data.code).toBe("scope_invalid");
  });

  it("pair and debt validation errors use {error, code, field}", async () => {
    const { db } = seedDb();
    const { app, env } = makeApp(db);
    const dup = await jsonReq(app, env, "/api/pairs", "POST", { code: "P-002", partner_name: "Sari" });
    expect(dup.res.status).toBe(201);
    const dup2 = await jsonReq(app, env, "/api/pairs", "POST", { code: "P-002", partner_name: "Sari" });
    expect(dup2.res.status).toBe(409);
    expect(dup2.data).toMatchObject({ code: "pair_code_exists", field: "code" });
    expect(typeof dup2.data.error).toBe("string");

    const pairNoId = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-04",
      amount: 10000,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      kind: "pair",
    });
    expect(pairNoId.res.status).toBe(400);
    expect(pairNoId.data).toMatchObject({ code: "pair_id_required", field: "pair_id" });

    const debtNoId = await jsonReq(app, env, "/api/movements", "POST", {
      date: "2026-12-04",
      amount: 10000,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: "receivable",
      dst_id: 9,
      kind: "debt",
    });
    expect(debtNoId.res.status).toBe(400);
    expect(debtNoId.data).toMatchObject({ code: "debt_id_required", field: "debt_id" });

    const badCategory = await jsonReq(app, env, `/api/debts/999/write-off`, "POST", {
      category_id: 2,
      reason: "x",
    });
    expect(badCategory.res.status).toBe(404);
    expect(badCategory.data.code).toBe("not_found");
  });
});
