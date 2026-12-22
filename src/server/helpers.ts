import type { AppContext } from "./types";
import { classifyMovement, type MovementKind } from "./formulas";

export function notFound(c: AppContext) {
  return c.json({ error: "Data tidak ditemukan.", code: "not_found" }, 404);
}

export async function getCategoryType(
  db: D1Database,
  uid: number,
  categoryId: number | null | undefined
): Promise<string | null> {
  if (categoryId === undefined || categoryId === null) return null;
  const row = await db
    .prepare("SELECT type FROM categories WHERE id=? AND user_id=?")
    .bind(categoryId, uid)
    .first<{ type: string }>();
  return row?.type ?? null;
}

export async function resolveMovementKind(
  db: D1Database,
  uid: number,
  srcKind: string | null | undefined,
  dstKind: string | null | undefined,
  categoryId: number | null | undefined
): Promise<MovementKind> {
  const catType =
    (srcKind ?? null) === null || (dstKind ?? null) === null
      ? await getCategoryType(db, uid, categoryId)
      : null;
  return classifyMovement({ src_kind: srcKind, dst_kind: dstKind, category_type: catType });
}
