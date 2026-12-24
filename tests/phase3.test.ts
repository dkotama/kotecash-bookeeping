import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as { DatabaseSync: any };
type DatabaseSync = any;
import { Hono } from "hono";
import {
  parseBracketPrefixes,
  planTagPrefixMigration,
  statsByTag,
  slugifyTag,
} from "../src/server/formulas";
import movementsApp from "../src/server/routes/movements";
import tagsApp from "../src/server/routes/tags";
import statsApp from "../src/server/routes/stats";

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
    "INSERT INTO wallets (id, user_id, name, type, initial_balance) VALUES (1, 1, 'BCA', 'bank', 1000000)"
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
  app.route("/api/tags", tagsApp);
  app.route("/api/stats", statsApp);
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

describe("Phase 3 unit tests", () => {
  it("slugifyTag normalizes names", () => {
    expect(slugifyTag("Project Contoh 2026")).toBe("project-contoh-2026");
    expect(slugifyTag("  LUPA  ")).toBe("lupa");
  });

  it("parseBracketPrefixes turns LUPA and project prefixes into tags", () => {
    const lupa = parseBracketPrefixes("[LUPA] Beli kopi");
    expect(lupa.tags).toEqual([{ name: "LUPA", needs_review: true }]);
    expect(lupa.pairCodes).toEqual([]);
    expect(lupa.receivableNames).toEqual([]);
    expect(lupa.description).toBe("Beli kopi");

    const project = parseBracketPrefixes("[Project Contoh 2026] Beli kabel");
    expect(project.tags).toEqual([{ name: "Project Contoh 2026", needs_review: false }]);
    expect(project.description).toBe("Beli kabel");
  });

  it("parseBracketPrefixes identifies pair and receivable prefixes without tagging them", () => {
    const pair = parseBracketPrefixes("[P-002] [LUPA] Netflix");
    expect(pair.pairCodes).toEqual(["P-002"]);
    expect(pair.tags).toEqual([{ name: "LUPA", needs_review: true }]);
    expect(pair.description).toBe("Netflix");

    const mei = parseBracketPrefixes("[P-MEI] Langganan");
    expect(mei.pairCodes).toEqual(["P-MEI"]);
    expect(mei.tags).toEqual([]);
    expect(mei.description).toBe("Langganan");

    const piutang = parseBracketPrefixes("[Piutang Budi] pinjam");
    expect(piutang.receivableNames).toEqual(["Budi"]);
    expect(piutang.tags).toEqual([]);
    expect(piutang.description).toBe("pinjam");
  });

  it("planTagPrefixMigration counts mock rows and skips pair/receivable rows", () => {
    const plan = planTagPrefixMigration([
      { id: 1, description: "[LUPA] Tarik tunai", amount: 200000 },
      { id: 2, description: "[LUPA] Parkir motor", amount: 5000 },
      { id: 3, description: "[Project Contoh 2026] Beli kabel", amount: 350000 },
      { id: 4, description: "[P-002] Reimburse tiket", amount: 400000 },
      { id: 5, description: "[P-MEI] Langganan cloud", amount: 99000 },
      { id: 6, description: "[Piutang Budi] Pinjam uang", amount: 300000 },
      { id: 7, description: "Dinner out", amount: 220000 },
    ]);
    expect(plan.scanned).toBe(7);
    expect(plan.eligibleMovements).toBe(3);
    expect(plan.tagLinks).toBe(3);
    expect(plan.uniqueTags).toBe(2);
    expect(plan.lupaMovements).toBe(2);
    expect(plan.skippedPairMovements).toBe(2);
    expect(plan.skippedReceivableMovements).toBe(1);
    expect(plan.unchangedMovements).toBe(1);
    expect(plan.totalAmount).toBe(555000);
    expect(plan.updates.map((u) => u.id)).toEqual([1, 2, 3]);
  });

  it("statsByTag aggregates posted movements per tag and kind", () => {
    const res = statsByTag(
      [
        { id: 1, date: "2026-06-01", amount: 100000, src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, kind: "expense", status: "posted" },
        { id: 2, date: "2026-06-02", amount: 50000, src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, kind: "expense", status: "posted" },
        { id: 3, date: "2026-06-03", amount: 70000, src_kind: null, src_id: null, dst_kind: "wallet", dst_id: 1, kind: "income", status: "posted" },
        { id: 4, date: "2026-06-04", amount: 99999, src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, kind: "expense", status: "pending" },
      ],
      [{ id: 1, name: "Makan", type: "expense" }],
      [
        { movement_id: 1, tag_id: 10 },
        { movement_id: 2, tag_id: 10 },
        { movement_id: 3, tag_id: 10 },
        { movement_id: 4, tag_id: 10 },
      ],
      [{ id: 10, name: "Keluarga", slug: "keluarga", needs_review: 0 }],
      "all"
    );
    expect(res.tags[0]).toMatchObject({ name: "Keluarga", count: 3, total: 220000 });
    expect(res.tags[0].byKind).toEqual([
      { kind: "income", label: "Pemasukan", count: 1, total: 70000 },
      { kind: "expense", label: "Pengeluaran", count: 2, total: 150000 },
    ]);
  });
});

describe("Phase 3 API tests", () => {
  it("creates a tag, links it on create and update, and returns tags on read", async () => {
    const { db } = setupDb();
    const { app, env } = makeApp(db);

    const createdTag = await jsonReq(app, env, "/api/tags", "POST", { name: "Project Contoh 2026" });
    expect(createdTag.res.status).toBe(201);
    expect(createdTag.data.slug).toBe("project-contoh-2026");

    const created = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 45000,
      date: "2026-06-21",
      category_id: 1,
      description: "Makan siang",
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      tags: ["Project Contoh 2026"],
    });
    expect(created.res.status).toBe(201);
    expect(created.data.tags).toHaveLength(1);

    const list = await jsonReq(app, env, "/api/movements", "GET");
    expect(list.data[0].tags[0]).toMatchObject({ name: "Project Contoh 2026", slug: "project-contoh-2026" });

    const updated = await jsonReq(app, env, `/api/movements/${created.data.id}`, "PUT", {
      amount: 45000,
      date: "2026-06-21",
      category_id: 1,
      description: "Makan siang",
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      tags: ["LUPA"],
      create_missing_tags: true,
    });
    expect(updated.res.status).toBe(200);
    const after = await jsonReq(app, env, "/api/movements", "GET");
    expect(after.data[0].tags.map((t: any) => t.name)).toEqual(["LUPA"]);
    expect(after.data[0].tags[0].needs_review).toBe(1);
  });

  it("rejects unknown tag names unless create_missing_tags is true", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);

    const rejected = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 45000,
      date: "2026-06-21",
      category_id: 1,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      tags: ["Salah Ketik"],
    });
    expect(rejected.res.status).toBe(400);
    expect(rejected.data).toMatchObject({ code: "tag_not_found", field: "tags" });
    expect(rejected.data.error).toBeTruthy();
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM tags").get()).toEqual({ n: 0 });

    const allowed = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 45000,
      date: "2026-06-21",
      category_id: 1,
      src_kind: "wallet",
      src_id: 1,
      dst_kind: null,
      dst_id: null,
      tags: ["Salah Ketik"],
      create_missing_tags: true,
    });
    expect(allowed.res.status).toBe(201);
    expect(sqlite.prepare("SELECT name, slug FROM tags").get()).toEqual({
      name: "Salah Ketik",
      slug: "salah-ketik",
    });
  });

  it("batch rejects unknown tag with index and saves no rows; create_missing_tags works", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    await jsonReq(app, env, "/api/tags", "POST", { name: "LUPA" });

    const bad = await jsonReq(app, env, "/api/movements/batch", "POST", {
      items: [
        { amount: 1000, date: "2026-06-01", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, tags: ["LUPA"] },
        { amount: 2000, date: "2026-06-02", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, tags: ["Belum Ada"] },
      ],
    });
    expect(bad.res.status).toBe(400);
    expect(bad.data).toMatchObject({ code: "tag_not_found", field: "tags", index: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 0 });

    const ok = await jsonReq(app, env, "/api/movements/batch", "POST", {
      create_missing_tags: true,
      items: [
        { amount: 1000, date: "2026-06-01", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, tags: ["LUPA"] },
        { amount: 2000, date: "2026-06-02", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null, tags: ["Belum Ada"] },
      ],
    });
    expect(ok.res.status).toBe(201);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movements").get()).toEqual({ n: 2 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM movement_tags").get()).toEqual({ n: 2 });
  });

  it("renames a tag and rejects duplicate names", async () => {
    const { db } = setupDb();
    const { app, env } = makeApp(db);
    await jsonReq(app, env, "/api/tags", "POST", { name: "Keluarga" });
    const other = await jsonReq(app, env, "/api/tags", "POST", { name: "Pajak" });

    const renamed = await jsonReq(app, env, `/api/tags/${other.data.id}`, "PUT", { name: "Pajak Rumah" });
    expect(renamed.res.status).toBe(200);
    expect(renamed.data.slug).toBe("pajak-rumah");
    const list = await jsonReq(app, env, "/api/tags", "GET");
    expect(list.data.map((t: any) => t.name)).toContain("Pajak Rumah");

    const dup = await jsonReq(app, env, `/api/tags/${other.data.id}`, "PUT", { name: "Keluarga" });
    expect(dup.res.status).toBe(400);
    expect(dup.data.code).toBe("tag_exists");
  });

  it("merges tags with overlap without duplicate movement links", async () => {
    const { sqlite, db } = setupDb();
    const { app, env } = makeApp(db);
    const a = await jsonReq(app, env, "/api/tags", "POST", { name: "Tag A" });
    const b = await jsonReq(app, env, "/api/tags", "POST", { name: "Tag B" });

    const m1 = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 10000, date: "2026-06-01", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["Tag A", "Tag B"],
    });
    const m2 = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 20000, date: "2026-06-02", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["Tag B"],
    });
    const m3 = await jsonReq(app, env, "/api/movements", "POST", {
      amount: 30000, date: "2026-06-03", src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["Tag A"],
    });

    const merged = await jsonReq(app, env, `/api/tags/${a.data.id}/merge`, "POST", { into_id: b.data.id });
    expect(merged.res.status).toBe(200);

    const links = sqlite.prepare("SELECT movement_id, tag_id FROM movement_tags ORDER BY movement_id").all();
    expect(links).toEqual([
      { movement_id: m1.data.id, tag_id: b.data.id },
      { movement_id: m2.data.id, tag_id: b.data.id },
      { movement_id: m3.data.id, tag_id: b.data.id },
    ]);
    const tags = await jsonReq(app, env, "/api/tags", "GET");
    expect(tags.data.map((t: any) => t.name)).toEqual(["Tag B"]);
    expect(tags.data[0].movement_count).toBe(3);

    const list = await jsonReq(app, env, "/api/movements", "GET");
    const m1Row = list.data.find((m: any) => m.id === m1.data.id);
    expect(m1Row.tags.map((t: any) => t.name)).toEqual(["Tag B"]);
  });

  it("filters movements by tag and searches description and tag names", async () => {
    const { db } = setupDb();
    const { app, env } = makeApp(db);
    await jsonReq(app, env, "/api/tags", "POST", { name: "Project Contoh 2026" });
    await jsonReq(app, env, "/api/tags", "POST", { name: "LUPA" });
    await jsonReq(app, env, "/api/movements", "POST", {
      amount: 10000, date: "2026-06-01", description: "Beli kabel",
      src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["Project Contoh 2026"],
    });
    await jsonReq(app, env, "/api/movements", "POST", {
      amount: 20000, date: "2026-06-02", description: "Tarik tunai",
      src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["LUPA"],
    });

    const byTag = await jsonReq(app, env, "/api/movements?tag=LUPA", "GET");
    expect(byTag.data).toHaveLength(1);
    expect(byTag.data[0].description).toBe("Tarik tunai");

    const byTagSlug = await jsonReq(app, env, "/api/movements?tag=project-contoh-2026", "GET");
    expect(byTagSlug.data).toHaveLength(1);
    expect(byTagSlug.data[0].description).toBe("Beli kabel");

    const byQTag = await jsonReq(app, env, "/api/movements?q=contoh", "GET");
    expect(byQTag.data).toHaveLength(1);
    expect(byQTag.data[0].description).toBe("Beli kabel");

    const byQDesc = await jsonReq(app, env, "/api/movements?q=tarik", "GET");
    expect(byQDesc.data).toHaveLength(1);
    expect(byQDesc.data[0].description).toBe("Tarik tunai");
  });

  it("returns stats per tag and kind", async () => {
    const { db } = setupDb();
    const { app, env } = makeApp(db);
    await jsonReq(app, env, "/api/tags", "POST", { name: "Keluarga" });
    await jsonReq(app, env, "/api/movements", "POST", {
      amount: 100000, date: "2026-06-01", category_id: 1,
      src_kind: "wallet", src_id: 1, dst_kind: null, dst_id: null,
      tags: ["Keluarga"],
    });
    await jsonReq(app, env, "/api/movements", "POST", {
      amount: 500000, date: "2026-06-02", category_id: 2,
      src_kind: null, src_id: null, dst_kind: "wallet", dst_id: 1,
      tags: ["Keluarga"],
    });

    const res = await jsonReq(app, env, "/api/stats/tags?period=all", "GET");
    expect(res.res.status).toBe(200);
    expect(res.data.tags[0]).toMatchObject({ name: "Keluarga", count: 2, total: 600000 });
    expect(res.data.tags[0].byKind).toEqual([
      { kind: "income", label: "Pemasukan", count: 1, total: 500000 },
      { kind: "expense", label: "Pengeluaran", count: 1, total: 100000 },
    ]);
  });
});
