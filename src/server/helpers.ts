import type { AppContext } from "./types";
import {
  classifyMovement,
  slugifyTag,
  validateKindCategory,
  MOVEMENT_KINDS,
  type MovementKind,
} from "./formulas";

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

export type KindError = { error: string; code: string; field: string };

export async function resolveKindForPayload(
  db: D1Database,
  uid: number,
  body: any
): Promise<{ ok: true; kind: MovementKind } | ({ ok: false } & KindError)> {
  const srcKind = body?.src_kind ?? null;
  const dstKind = body?.dst_kind ?? null;
  const categoryId = body?.category_id ?? null;
  const requested = body?.kind;

  if (requested !== undefined && requested !== null && requested !== "") {
    if (
      typeof requested !== "string" ||
      !(MOVEMENT_KINDS as readonly string[]).includes(requested)
    ) {
      return {
        ok: false,
        error: "Jenis gerakan tidak dikenal.",
        code: "kind_invalid",
        field: "kind",
      };
    }
    const catType = await getCategoryType(db, uid, categoryId);
    const check = validateKindCategory({
      kind: requested,
      src_kind: srcKind,
      dst_kind: dstKind,
      category_id: categoryId,
      category_type: catType,
      description: body?.description,
      pair_id: body?.pair_id ?? null,
      debt_id: body?.debt_id ?? null,
    });
    if (!check.ok) return check;
    return { ok: true, kind: requested as MovementKind };
  }

  if (body?.pair_id && (srcKind === null || dstKind === null)) {
    const pairKind = body?.kind === "passthrough" ? "passthrough" : "pair";
    const catType = await getCategoryType(db, uid, categoryId);
    const check = validateKindCategory({
      kind: pairKind,
      src_kind: srcKind,
      dst_kind: dstKind,
      category_id: categoryId,
      category_type: catType,
      description: body?.description,
      pair_id: body?.pair_id ?? null,
    });
    if (!check.ok) return check;
    return { ok: true, kind: pairKind };
  }
  const kind = await resolveMovementKind(db, uid, srcKind, dstKind, categoryId);
  if (kind === "debt") {
    const check = validateKindCategory({
      kind: "debt",
      src_kind: srcKind,
      dst_kind: dstKind,
      category_id: categoryId,
      debt_id: body?.debt_id ?? null,
    });
    if (!check.ok) return check;
  }
  return { ok: true, kind };
}

export type TagError = { error: string; code: string; field: string };

export interface TagInput {
  present: boolean;
  names: string[];
  ids: number[];
}

export function parseTagInput(body: any): { ok: true; input: TagInput } | ({ ok: false } & TagError) {
  const hasNames = !!body && Object.prototype.hasOwnProperty.call(body, "tags");
  const hasIds = !!body && Object.prototype.hasOwnProperty.call(body, "tag_ids");
  if (!hasNames && !hasIds) {
    return { ok: true, input: { present: false, names: [], ids: [] } };
  }
  const names = hasNames ? body.tags : [];
  const ids = hasIds ? body.tag_ids : [];
  if (
    hasNames &&
    (!Array.isArray(names) || names.some((n: unknown) => typeof n !== "string" || !n.trim()))
  ) {
    return {
      ok: false,
      error: "Field tags harus berupa daftar nama tag.",
      code: "tags_invalid",
      field: "tags",
    };
  }
  if (
    hasIds &&
    (!Array.isArray(ids) || ids.some((n: unknown) => !Number.isSafeInteger(n) || Number(n) <= 0))
  ) {
    return {
      ok: false,
      error: "Field tag_ids harus berupa daftar id tag.",
      code: "tag_ids_invalid",
      field: "tag_ids",
    };
  }
  return { ok: true, input: { present: true, names, ids } };
}

interface TagRow {
  id: number;
  name: string;
  slug: string;
  needs_review: number;
  merged_into_id: number | null;
  archived_at: string | null;
}

export async function resolveTagIds(
  db: D1Database,
  uid: number,
  input: TagInput,
  createMissing: boolean
): Promise<{ ok: true; ids: number[] } | ({ ok: false } & TagError)> {
  if (!input.present) return { ok: true, ids: [] };

  const res = await db
    .prepare(
      "SELECT id, name, slug, needs_review, merged_into_id, archived_at FROM tags WHERE user_id=?"
    )
    .bind(uid)
    .all<TagRow>();
  const bySlug = new Map<string, TagRow>();
  const byId = new Map<number, TagRow>();
  for (const row of res.results) {
    bySlug.set(row.slug, row);
    byId.set(row.id, row);
  }

  const ids = new Set<number>();

  for (const rawId of input.ids) {
    const row = byId.get(rawId);
    if (!row) {
      return {
        ok: false,
        error: `Tag id ${rawId} tidak ditemukan.`,
        code: "tag_not_found",
        field: "tag_ids",
      };
    }
    if (row.merged_into_id) {
      ids.add(row.merged_into_id);
      continue;
    }
    if (row.archived_at) {
      return {
        ok: false,
        error: `Tag id ${rawId} sudah diarsipkan.`,
        code: "tag_not_found",
        field: "tag_ids",
      };
    }
    ids.add(row.id);
  }

  for (const rawName of input.names) {
    const name = rawName.trim().replace(/\s+/g, " ");
    const slug = slugifyTag(name);
    if (!slug) {
      return {
        ok: false,
        error: "Nama tag tidak boleh kosong.",
        code: "tag_name_required",
        field: "tags",
      };
    }
    const existing = bySlug.get(slug);
    if (existing) {
      if (existing.merged_into_id) {
        ids.add(existing.merged_into_id);
        continue;
      }
      if (existing.archived_at) {
        return {
          ok: false,
          error: `Tag "${name}" sudah diarsipkan.`,
          code: "tag_not_found",
          field: "tags",
        };
      }
      ids.add(existing.id);
      continue;
    }
    if (!createMissing) {
      return {
        ok: false,
        error: `Tag "${name}" belum ada. Kirim create_missing_tags: true untuk membuat tag baru.`,
        code: "tag_not_found",
        field: "tags",
      };
    }
    const needsReview = slug === "lupa" ? 1 : 0;
    const inserted = await db
      .prepare("INSERT INTO tags (user_id, name, slug, needs_review) VALUES (?, ?, ?, ?)")
      .bind(uid, name, slug, needsReview)
      .run();
    const id = Number(inserted.meta?.last_row_id ?? 0);
    if (id > 0) {
      ids.add(id);
      const row: TagRow = {
        id,
        name,
        slug,
        needs_review: needsReview,
        merged_into_id: null,
        archived_at: null,
      };
      bySlug.set(slug, row);
      byId.set(id, row);
    }
  }

  return { ok: true, ids: Array.from(ids) };
}

export async function linkMovementTags(
  db: D1Database,
  movementId: number,
  tagIds: number[],
  replace = false
): Promise<void> {
  if (replace) {
    await db.prepare("DELETE FROM movement_tags WHERE movement_id=?").bind(movementId).run();
  }
  for (const tagId of tagIds) {
    await db
      .prepare("INSERT OR IGNORE INTO movement_tags (movement_id, tag_id) VALUES (?, ?)")
      .bind(movementId, tagId)
      .run();
  }
}

export interface MovementTag {
  id: number;
  name: string;
  slug: string;
  needs_review: number;
  archived_at?: string | null;
}

export async function fetchMovementTags(
  db: D1Database,
  uid: number
): Promise<Map<number, MovementTag[]>> {
  const res = await db
    .prepare(
      `SELECT mt.movement_id, t.id, t.name, t.slug, t.needs_review, t.archived_at
       FROM movement_tags mt
       JOIN tags t ON t.id = mt.tag_id
       JOIN movements m ON m.id = mt.movement_id
       WHERE m.user_id = ?
       ORDER BY t.name COLLATE NOCASE`
    )
    .bind(uid)
    .all<any>();
  const map = new Map<number, MovementTag[]>();
  for (const row of res.results) {
    const list = map.get(row.movement_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      slug: row.slug,
      needs_review: row.needs_review,
      archived_at: row.archived_at ?? null,
    });
    map.set(row.movement_id, list);
  }
  return map;
}
