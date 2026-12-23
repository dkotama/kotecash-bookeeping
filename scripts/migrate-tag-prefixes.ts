import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  planTagPrefixMigration,
  slugifyTag,
  type TagPrefixMigrationPlan,
} from "../src/server/formulas.ts";

const args = process.argv.slice(2);
if (args.includes("--remote")) {
  console.error("Skrip ini hanya untuk database lokal. Jangan pakai --remote.");
  process.exit(1);
}
const apply = args.includes("--apply");
const wrangler = resolve(process.cwd(), "node_modules/.bin/wrangler");

function wranglerArgs(extra: string[]): string[] {
  return ["d1", "execute", "kotecash-db", "--local", ...extra];
}

function parseJsonOutput(output: string): any {
  const start = output.search(/[\[{]/);
  if (start < 0) throw new Error("Output wrangler bukan JSON.");
  return JSON.parse(output.slice(start));
}

function queryRows(sql: string): any[] {
  const out = execFileSync(wrangler, wranglerArgs(["--json", "--command", sql]), {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const parsed = parseJsonOutput(out);
  if (Array.isArray(parsed)) {
    const rows: any[] = [];
    for (const block of parsed) {
      if (Array.isArray(block?.results)) rows.push(...block.results);
    }
    return rows;
  }
  return Array.isArray(parsed?.results) ? parsed.results : [];
}

function sqlString(value: unknown): string {
  return "'" + String(value ?? "").replace(/'/g, "''") + "'";
}

function publicCounts(plan: TagPrefixMigrationPlan) {
  return {
    scanned: plan.scanned,
    eligible_movements: plan.eligibleMovements,
    skipped_pair_movements: plan.skippedPairMovements,
    skipped_receivable_movements: plan.skippedReceivableMovements,
    unchanged_movements: plan.unchangedMovements,
    tag_links: plan.tagLinks,
    unique_tags: plan.uniqueTags,
    lupa_movements: plan.lupaMovements,
    total_amount: plan.totalAmount,
  };
}

const rows = queryRows(
  "SELECT id, user_id, description, amount FROM movements WHERE description IS NOT NULL ORDER BY id"
);
const plan = planTagPrefixMigration(rows);
const counts = publicCounts(plan);

if (!apply) {
  console.log(JSON.stringify({ mode: "dry_run", ...counts }, null, 2));
  process.exit(0);
}

if (plan.updates.length === 0) {
  console.log(JSON.stringify({ mode: "apply", ...counts, applied: 0 }, null, 2));
  process.exit(0);
}

const beforeJson = JSON.stringify(counts);
const afterJson = JSON.stringify({ ...counts, applied: plan.updates.length });
const runRows = queryRows(
  `INSERT INTO migration_runs (name, before_json, status) VALUES ('tag_prefix_migration', ${sqlString(beforeJson)}, 'running') RETURNING id`
);
const runId = Number(runRows[0]?.id);
if (!Number.isSafeInteger(runId) || runId <= 0) {
  throw new Error("Gagal membuat migration_runs.");
}
const lines: string[] = [];

for (const update of plan.updates) {
  const uid = update.user_id ?? 1;
  for (const tag of update.tags) {
    const slug = slugifyTag(tag.name);
    const needsReview = tag.needs_review ? 1 : 0;
    lines.push(
      `INSERT OR IGNORE INTO tags (user_id, name, slug, needs_review) VALUES (${Number(uid)}, ${sqlString(tag.name)}, ${sqlString(slug)}, ${needsReview});`
    );
    lines.push(
      `INSERT OR IGNORE INTO movement_tags (movement_id, tag_id) SELECT m.id, t.id FROM movements m JOIN tags t ON t.user_id = m.user_id AND t.slug = ${sqlString(slug)} WHERE m.id = ${Number(update.id)} AND m.user_id = ${Number(uid)};`
    );
  }
  const oldJson = JSON.stringify({ description: update.originalDescription });
  lines.push(
    `INSERT OR REPLACE INTO migration_backup (run_id, table_name, row_id, old_json) VALUES (${runId}, 'movements', ${Number(update.id)}, ${sqlString(oldJson)});`
  );
  lines.push(
    `UPDATE movements SET description = ${sqlString(update.description)} WHERE id = ${Number(update.id)} AND user_id = ${Number(uid)};`
  );
}
lines.push(
  `UPDATE migration_runs SET finished_at = datetime('now'), after_json = ${sqlString(afterJson)}, status = 'applied' WHERE id = ${runId};`
);

const dir = mkdtempSync(join(tmpdir(), "kotecash-tag-prefix-"));
const file = join(dir, "apply.sql");
try {
  writeFileSync(file, lines.join("\n"));
  execFileSync(wrangler, wranglerArgs(["--file", file]), {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ mode: "apply", ...counts, applied: plan.updates.length }, null, 2));
