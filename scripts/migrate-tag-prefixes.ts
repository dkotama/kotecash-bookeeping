import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import {
  planBracketPrefixDryRun,
  type BracketPrefixDryRunMovementInput,
  type BracketPrefixDryRunPlan,
} from "../src/server/formulas.ts";

const args = process.argv.slice(2);
if (args.includes("--remote")) {
  console.error("Skrip ini hanya untuk database lokal. Jangan pakai --remote.");
  process.exit(1);
}
if (args.includes("--apply")) {
  console.error("Skrip ini hanya dry run. Apply tidak diizinkan.");
  process.exit(1);
}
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

function publicPlan(plan: BracketPrefixDryRunPlan) {
  return {
    scanned: plan.scanned,
    pair_groups: plan.pair_groups.map((g) => ({
      code: g.code,
      pair_type: g.pair_type,
      certainty: g.certainty,
      count: g.count,
      total_amount: g.total_amount,
      expected_in: g.expected_in,
      expected_out: g.expected_out,
    })),
    pair_movement_count: plan.pair_movement_count,
    pair_total_amount: plan.pair_total_amount,
    lupa_movement_count: plan.lupa_movement_count,
    lupa_total_amount: plan.lupa_total_amount,
    lupa_tag_name: plan.lupa_tag_name,
    lupa_needs_review: plan.lupa_needs_review,
    receivables: plan.receivables.map((r) => ({
      person_name: r.person_name,
      count: r.count,
      total_lent: r.total_lent,
      total_repaid: r.total_repaid,
    })),
    receivable_movement_count: plan.receivable_movement_count,
    receivable_total_amount: plan.receivable_total_amount,
    tag_movement_count: plan.tag_movement_count,
    tag_link_count: plan.tag_link_count,
    unique_tags: plan.unique_tags,
    tag_total_amount: plan.tag_total_amount,
    unchanged_movement_count: plan.unchanged_movement_count,
    grand_total_amount: plan.grand_total_amount,
  };
}

const rows = queryRows(
  `SELECT m.id, m.user_id, m.description, m.amount, m.src_kind, m.dst_kind, c.name AS category_name
   FROM movements m
   LEFT JOIN categories c ON c.id = m.category_id AND c.user_id = m.user_id
   WHERE m.description IS NOT NULL
   ORDER BY m.id`
) as BracketPrefixDryRunMovementInput[];

const plan = planBracketPrefixDryRun(rows);
console.log(JSON.stringify({ mode: "dry_run", ...publicPlan(plan) }, null, 2));
