import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "./auth";
import { recordActivity } from "./activity";
import { getDb, newId } from "./db";

export type Brand = {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  archived_at: string | null;
  created_at: string;
  content_count: number;
  account_count: number;
};

const brandIdSchema = z.string().min(1).max(64);
const brandNameSchema = z.string().trim().min(1).max(80);
const brandDescriptionSchema = z.string().trim().max(300);
const brandColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

function isDuplicateBrandError(error: unknown) {
  return error instanceof Error && /unique|constraint/i.test(error.message);
}

export const ownedBrandId = createServerOnlyFn(
  async (db: D1Database, userId: string, brandId?: string | null): Promise<string | null> => {
    if (brandId == null) return null;
    const row = await db
      .prepare("SELECT id FROM brands WHERE id = ? AND user_id = ? AND archived_at IS NULL")
      .bind(brandId, userId)
      .first<{ id: string }>();
    if (!row) throw new Error("No se encontró la marca.");
    return row.id;
  },
);

export const brandTargetError = createServerOnlyFn(
  async (
    db: D1Database,
    userId: string,
    contentId: string,
    accountId: string,
    contentBrandIdOverride?: string | null,
  ): Promise<string | null> => {
    if (contentBrandIdOverride === null) return null;

    const [contentRow, accountRow] = await Promise.all([
      contentBrandIdOverride !== undefined
        ? db
            .prepare("SELECT id AS brand_id, name AS brand_name FROM brands WHERE id = ? AND user_id = ? AND archived_at IS NULL")
            .bind(contentBrandIdOverride, userId)
            .first<{ brand_id: string | null; brand_name: string | null }>()
        : db
            .prepare(`SELECT c.brand_id, b.name AS brand_name
              FROM content_items c
              LEFT JOIN brands b ON b.id = c.brand_id AND b.user_id = c.user_id AND b.archived_at IS NULL
              WHERE c.id = ? AND c.user_id = ?`)
            .bind(contentId, userId)
            .first<{ brand_id: string | null; brand_name: string | null }>(),
      db
        .prepare(`SELECT a.brand_id, b.name AS brand_name
          FROM social_accounts a
          LEFT JOIN brands b ON b.id = a.brand_id AND b.user_id = a.user_id AND b.archived_at IS NULL
          WHERE a.id = ? AND a.user_id = ?`)
        .bind(accountId, userId)
        .first<{ brand_id: string | null; brand_name: string | null }>(),
    ]);

    if (contentRow?.brand_id && accountRow?.brand_id && contentRow.brand_id !== accountRow.brand_id) {
      const contentBrand = contentRow.brand_name ?? contentRow.brand_id;
      const accountBrand = accountRow.brand_name ?? accountRow.brand_id;
      return `Esta pieza es de la marca «${contentBrand}» y la cuenta pertenece a «${accountBrand}». Elige una cuenta de la misma marca.`;
    }
    return null;
  },
);

export const guardPublishRequest = createServerOnlyFn(
  async (request: Request, userId: string): Promise<Response | null> => {
    let payload: unknown;
    try {
      payload = await request.clone().json();
    } catch {
      return null;
    }
    if (!payload || typeof payload !== "object") return null;
    const { action, contentId, accountId } = payload as Record<string, unknown>;
    if (action !== "start" || typeof contentId !== "string" || typeof accountId !== "string" || !contentId || !accountId) {
      return null;
    }
    const error = await brandTargetError(getDb(), userId, contentId, accountId);
    return error ? Response.json({ error }, { status: 409 }) : null;
  },
);

export const listBrandsFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { results } = await getDb()
      .prepare(`SELECT b.id, b.name, b.description, b.color, b.archived_at, b.created_at,
          (SELECT COUNT(*) FROM content_items c WHERE c.user_id = b.user_id AND c.brand_id = b.id) AS content_count,
          (SELECT COUNT(*) FROM social_accounts a WHERE a.user_id = b.user_id AND a.brand_id = b.id AND a.external_account_id IS NOT NULL) AS account_count
        FROM brands b
        WHERE b.user_id = ? AND b.archived_at IS NULL
        ORDER BY lower(b.name), b.created_at`)
      .bind(context.session.userId)
      .all<Brand>();
    return (results ?? []).map((brand) => ({
      ...brand,
      content_count: Number(brand.content_count ?? 0),
      account_count: Number(brand.account_count ?? 0),
    }));
  });

export const createBrandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    name: brandNameSchema,
    description: brandDescriptionSchema.nullable().optional(),
    color: brandColorSchema.nullable().optional(),
  }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const duplicate = await db
      .prepare("SELECT id FROM brands WHERE user_id = ? AND lower(name) = lower(?) AND archived_at IS NULL")
      .bind(userId, data.name)
      .first<{ id: string }>();
    if (duplicate) throw new Error("Ya existe una marca con ese nombre.");

    const id = newId();
    try {
      await db
        .prepare("INSERT INTO brands (id, user_id, name, description, color) VALUES (?, ?, ?, ?, ?)")
        .bind(id, userId, data.name, data.description || null, data.color || null)
        .run();
    } catch (error) {
      if (isDuplicateBrandError(error)) throw new Error("Ya existe una marca con ese nombre.");
      throw error;
    }
    await recordActivity(db, {
      code: "BRAND_CREATE",
      userId,
      method: "POST",
      path: "/api/brands",
      summary: `Creó el perfil «${data.name}»`,
      response: { id },
    });
    return { id };
  });

export const updateBrandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: brandIdSchema,
    name: brandNameSchema,
    description: brandDescriptionSchema.nullable().optional(),
    color: brandColorSchema.nullable().optional(),
  }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const current = await db
      .prepare("SELECT id, description, color FROM brands WHERE id = ? AND user_id = ? AND archived_at IS NULL")
      .bind(data.id, userId)
      .first<{ id: string; description: string | null; color: string | null }>();
    if (!current) throw new Error("No se encontró la marca.");

    const duplicate = await db
      .prepare("SELECT id FROM brands WHERE user_id = ? AND lower(name) = lower(?) AND archived_at IS NULL AND id <> ?")
      .bind(userId, data.name, data.id)
      .first<{ id: string }>();
    if (duplicate) throw new Error("Ya existe una marca con ese nombre.");

    const nextDescription = data.description === undefined ? current.description : (data.description || null);
    const nextColor = data.color === undefined ? current.color : (data.color || null);

    try {
      const result = await db
        .prepare("UPDATE brands SET name = ?, description = ?, color = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND archived_at IS NULL")
        .bind(data.name, nextDescription, nextColor, data.id, userId)
        .run();
      if (!result.meta.changes) throw new Error("No se encontró la marca.");
    } catch (error) {
      if (isDuplicateBrandError(error)) throw new Error("Ya existe una marca con ese nombre.");
      throw error;
    }
    await recordActivity(db, {
      code: "BRAND_UPDATE",
      userId,
      method: "POST",
      path: `/api/brands/${data.id}`,
      summary: `Actualizó el perfil «${data.name}»`,
      response: { ok: true },
    });
    return { ok: true };
  });

export const archiveBrandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: brandIdSchema }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const existing = await db
      .prepare("SELECT id FROM brands WHERE id = ? AND user_id = ? AND archived_at IS NULL")
      .bind(data.id, userId)
      .first<{ id: string }>();
    if (!existing) throw new Error("No se encontró la marca.");

    await db.batch([
      db.prepare("UPDATE brands SET archived_at = datetime('now'), updated_at = datetime('now') WHERE id = ? AND user_id = ? AND archived_at IS NULL")
        .bind(data.id, userId),
      db.prepare("UPDATE content_items SET brand_id = NULL WHERE user_id = ? AND brand_id = ?")
        .bind(userId, data.id),
      db.prepare("UPDATE social_accounts SET brand_id = NULL WHERE user_id = ? AND brand_id = ?")
        .bind(userId, data.id),
    ]);
    await recordActivity(db, {
      code: "BRAND_ARCHIVE",
      userId,
      method: "DELETE",
      path: `/api/brands/${data.id}`,
      summary: "Archivó un perfil de estudio",
      response: { ok: true },
    });
    return { ok: true };
  });

export const assignSocialAccountBrandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    accountId: brandIdSchema,
    brandId: brandIdSchema.nullable(),
  }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const account = await db
      .prepare("SELECT id FROM social_accounts WHERE id = ? AND user_id = ?")
      .bind(data.accountId, userId)
      .first<{ id: string }>();
    if (!account) throw new Error("No se encontró la cuenta.");

    const brandId = await ownedBrandId(db, userId, data.brandId);
    await db
      .prepare("UPDATE social_accounts SET brand_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
      .bind(brandId, data.accountId, userId)
      .run();
    await recordActivity(db, {
      code: "ACCOUNT_BRAND_ASSIGN",
      userId,
      method: "POST",
      path: `/api/social/accounts/${data.accountId}/brand`,
      summary: brandId ? "Asignó una cuenta social a un perfil" : "Quitó el perfil asignado a una cuenta social",
      response: { ok: true, brandId },
    });
    return { ok: true, brandId };
  });
