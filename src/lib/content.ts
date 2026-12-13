// src/lib/content.ts
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getAssets, getDb, getRuntimeEnv, newId } from "./db";
import { authMiddleware } from "./auth";
import { recordActivity } from "./activity";
import { brandTargetError, ownedBrandId } from "./brands";
import { planSchedule, type ScheduleCurrent } from "./content-schedule";

export const CONTENT_STATES = ["borrador", "en_revision", "aprobada", "programada", "publicada"] as const;
export type ContentState = (typeof CONTENT_STATES)[number];

export type ContentDeliverySummary = {
  job_id: string;
  platform: "instagram" | "tiktok";
  provider: "nex" | "buffer";
  status: string;
  error: string | null;
  updated_at: string;
  external_id: string | null;
};

export type ContentItem = {
  id: string;
  brand_id: string | null;
  title: string;
  description: string | null;
  script: string | null;
  type: string;
  state: string;
  channels: string | null;
  asset_key: string | null;
  asset_name: string | null;
  asset_content_type: string | null;
  asset_size: number | null;
  scheduled_at: string | null;
  publish_account_id: string | null;
  schedule_status: string | null;
  schedule_error: string | null;
  created_at: string;
  updated_at: string;
  source_kind?: "manual" | "mcp";
  source_client?: string | null;
  latest_delivery?: ContentDeliverySummary | null;
};

export type ContentVersion = {
  id: string;
  title: string;
  description: string | null;
  script: string | null;
  channels: string | null;
  created_at: string;
};

const baseContentSelect = "id, brand_id, title, description, script, type, state, channels, asset_key, asset_name, asset_content_type, asset_size, scheduled_at, publish_account_id, schedule_status, schedule_error, created_at, updated_at";
const contentSelect = `${baseContentSelect}, source_kind, source_client`;
const MAX_VERSIONS = 30;

type DeliveryRow = ContentDeliverySummary & { content_id: string };

export async function loadLatestDeliveries(db: D1Database, userId: string): Promise<Map<string, ContentDeliverySummary>> {
  const byContent = new Map<string, ContentDeliverySummary>();
  try {
    const { results } = await db.prepare(`
      SELECT job_id, content_id, platform, provider, status, error, updated_at, external_id FROM (
        SELECT id AS job_id, content_id, 'instagram' AS platform, 'nex' AS provider, status, error, updated_at, media_id AS external_id
          FROM instagram_publish_jobs WHERE user_id = ?1
        UNION ALL
        SELECT id AS job_id, content_id, 'tiktok' AS platform, 'nex' AS provider, status, error, created_at AS updated_at, COALESCE(media_id, publish_id) AS external_id
          FROM tiktok_upload_jobs WHERE user_id = ?1
        UNION ALL
        SELECT j.id AS job_id, j.content_id, lower(a.platform) AS platform, 'buffer' AS provider, j.status, COALESCE(j.error, j.detail) AS error, j.created_at AS updated_at, j.provider_post_id AS external_id
          FROM buffer_publish_jobs j JOIN social_accounts a ON a.id = j.account_id AND a.user_id = j.user_id
          WHERE j.user_id = ?1
      )
      ORDER BY updated_at DESC
    `).bind(userId).all<DeliveryRow>();

    for (const row of results ?? []) {
      if (!byContent.has(row.content_id)) {
        const { content_id: _cid, ...summary } = row;
        byContent.set(row.content_id, summary);
      }
    }
  } catch {
    // Delivery tables may be absent in isolated unit tests; keep content listing resilient.
  }
  return byContent;
}

export const listContentFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ brandId: z.string().min(1).max(64).nullable().optional() }).optional())
  .handler(async ({ data, context }): Promise<ContentItem[]> => {
    const db = getDb();
    const brandId = data?.brandId ?? null;
    const queryContent = async (columns: string) => {
      const sql = brandId
        ? `SELECT ${columns} FROM content_items WHERE user_id = ? AND brand_id = ? ORDER BY updated_at DESC`
        : `SELECT ${columns} FROM content_items WHERE user_id = ? ORDER BY updated_at DESC`;
      const statement = db.prepare(sql);
      return (brandId ? statement.bind(context.session.userId, brandId) : statement.bind(context.session.userId)).all<ContentItem>();
    };
    const [{ results }, deliveries] = await Promise.all([
      queryContent(contentSelect).catch(() => queryContent(baseContentSelect)),
      loadLatestDeliveries(db, context.session.userId),
    ]);
    return (results ?? []).map((r: ContentItem) => ({
      ...r,
      source_kind: r.source_kind === "mcp" ? "mcp" : "manual",
      source_client: r.source_client ?? null,
      latest_delivery: deliveries.get(r.id) ?? null,
    }));
  });

export const createContentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(4000).optional(),
    script: z.string().max(20000).optional(),
    type: z.string().trim().min(1).max(40).optional(),
    channels: z.string().trim().max(200).optional(),
    brandId: z.string().min(1).max(64).nullable().optional(),
  }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const brandId = await ownedBrandId(db, context.session.userId, data.brandId);
    const id = newId();
    await db
      .prepare("INSERT INTO content_items (id, user_id, brand_id, title, description, script, type, channels) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, context.session.userId, brandId, data.title, data.description ?? null, data.script ?? null, data.type ?? "video", data.channels ?? null)
      .run();
    await recordActivity(db, {
      code: "CONTENT_CREATE",
      userId: context.session.userId,
      method: "POST",
      path: "/api/content",
      summary: `Creó la pieza «${data.title}»`,
      response: { id, brandId },
    });
    return { id };
  });

type TextFields = { title: string; description: string | null; script: string | null; channels: string | null };

// Statement that saves the current text of a piece as a revision and keeps only the latest ones.
function snapshotStatements(db: D1Database, userId: string, contentId: string, before: TextFields) {
  return [
    db.prepare("INSERT INTO content_versions (id, content_id, user_id, title, description, script, channels) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(newId(), contentId, userId, before.title, before.description, before.script, before.channels),
    db.prepare(`DELETE FROM content_versions WHERE content_id = ? AND user_id = ? AND id NOT IN (
        SELECT id FROM content_versions WHERE content_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`)
      .bind(contentId, userId, contentId, userId, MAX_VERSIONS),
  ];
}

const sameText = (a: TextFields, b: TextFields) =>
  a.title === b.title && a.description === b.description && a.script === b.script && a.channels === b.channels;

export const updateContentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({
    id: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(4000),
    script: z.string().max(20000),
    channels: z.string().trim().max(200),
    state: z.enum(CONTENT_STATES),
    scheduledAt: z.string().datetime().nullable(),
    publishAccountId: z.string().min(1).max(64).nullable().optional(),
    brandId: z.string().min(1).max(64).nullable().optional(),
  }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const current = await db
      .prepare("SELECT brand_id, title, description, script, channels, state, scheduled_at, publish_account_id, schedule_status, schedule_error, asset_key, asset_content_type FROM content_items WHERE id = ? AND user_id = ?")
      .bind(data.id, userId)
      .first<TextFields & ScheduleCurrent & { brand_id: string | null; asset_key: string | null; asset_content_type: string | null }>();
    if (!current) throw new Error("No se encontró la pieza.");

    const nextBrandId = data.brandId !== undefined ? await ownedBrandId(db, userId, data.brandId) : current.brand_id;
    const publishAccountId = data.state === "programada" ? data.publishAccountId ?? null : null;
    const plan = planSchedule(current, { state: data.state, scheduledAt: data.scheduledAt, publishAccountId });
    if ("error" in plan) throw new Error(plan.error);

    if (plan.publishAccountId) {
      if (!current.asset_key || !["video/mp4", "video/quicktime", "video/webm"].includes(current.asset_content_type ?? "")) {
        throw new Error("Adjunta un video antes de programar su publicación automática.");
      }
      const { BUFFER_API_KEY, BUFFER_ORGANIZATION_ID } = getRuntimeEnv();
      const bufferOrgId = BUFFER_API_KEY?.trim() ? BUFFER_ORGANIZATION_ID?.trim() || null : null;
      const account = await db
        .prepare("SELECT id FROM social_accounts WHERE id = ? AND user_id = ? AND status = 'conectada' AND platform IN ('Instagram', 'TikTok') AND (provider = 'nex' OR (? IS NOT NULL AND buffer_organization_id = ?))")
        .bind(plan.publishAccountId, userId, bufferOrgId, bufferOrgId)
        .first();
      if (!account) throw new Error("Elige una cuenta conectada para publicar.");
      const brandError = await brandTargetError(db, userId, data.id, plan.publishAccountId, nextBrandId);
      if (brandError) throw new Error(brandError);
    }

    const next: TextFields = { title: data.title, description: data.description || null, script: data.script || null, channels: data.channels || null };
    const statements = sameText(current, next) ? [] : snapshotStatements(db, userId, data.id, current);
    const results = await db.batch([
      db.prepare(`UPDATE content_items SET brand_id = ?, title = ?, description = ?, script = ?, channels = ?, state = ?, scheduled_at = ?,
          publish_account_id = ?, schedule_status = ?, schedule_error = ?, schedule_claimed_at = NULL, updated_at = datetime('now') WHERE id = ? AND user_id = ?`)
        .bind(nextBrandId, next.title, next.description, next.script, next.channels, plan.state, plan.scheduledAt, plan.publishAccountId, plan.scheduleStatus, plan.scheduleError, data.id, userId),
      ...statements,
    ]);
    if (!results[0].meta.changes) throw new Error("No se encontró la pieza.");
    await recordActivity(db, {
      code: "CONTENT_UPDATE",
      userId,
      method: "POST",
      path: `/api/content/${data.id}`,
      summary: `Actualizó la pieza «${next.title}» (${plan.state})`,
      response: { ok: true, state: plan.state },
    });
    return { ok: true, state: plan.state };
  });

export const listContentVersionsFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { results } = await getDb()
      .prepare("SELECT id, title, description, script, channels, created_at FROM content_versions WHERE content_id = ? AND user_id = ? ORDER BY created_at DESC, rowid DESC")
      .bind(data.id, context.session.userId)
      .all<ContentVersion>();
    return results ?? [];
  });

export const restoreContentVersionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), versionId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const [current, version] = await Promise.all([
      db.prepare("SELECT title, description, script, channels FROM content_items WHERE id = ? AND user_id = ?").bind(data.id, userId).first<TextFields>(),
      db.prepare("SELECT title, description, script, channels FROM content_versions WHERE id = ? AND content_id = ? AND user_id = ?").bind(data.versionId, data.id, userId).first<TextFields>(),
    ]);
    if (!current || !version) throw new Error("No se encontró esa versión.");
    const statements = sameText(current, version) ? [] : snapshotStatements(db, userId, data.id, current);
    await db.batch([
      db.prepare("UPDATE content_items SET title = ?, description = ?, script = ?, channels = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
        .bind(version.title, version.description, version.script, version.channels, data.id, userId),
      ...statements,
    ]);
    return { ok: true };
  });

// Copies a piece (text and file) as a new draft, e.g. to adapt the same video for another network.
export const duplicateContentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid(), channels: z.string().trim().max(200).optional() }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const source = await db.prepare(`SELECT ${baseContentSelect} FROM content_items WHERE id = ? AND user_id = ?`).bind(data.id, userId).first<ContentItem>();
    if (!source) throw new Error("No se encontró la pieza.");

    const id = newId();
    let assetKey: string | null = null;
    if (source.asset_key) {
      try {
        const object = await getAssets().get(source.asset_key);
        if (object) {
          const key = `users/${userId}/content/${id}/${newId()}`;
          await getAssets().put(key, object.body, { httpMetadata: object.httpMetadata });
          assetKey = key;
        }
      } catch {
        assetKey = null;
      }
    }
    const title = `${source.title} (copia)`.slice(0, 160);
    await db.prepare(`INSERT INTO content_items (id, user_id, brand_id, title, description, script, type, channels, asset_key, asset_name, asset_content_type, asset_size)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, userId, source.brand_id, title, source.description, source.script, source.type, data.channels || source.channels, assetKey,
        assetKey ? source.asset_name : null, assetKey ? source.asset_content_type : null, assetKey ? source.asset_size : null)
      .run();
    await recordActivity(db, {
      code: "CONTENT_DUPLICATE",
      userId,
      method: "POST",
      path: `/api/content/${data.id}/duplicate`,
      summary: `Duplicó la pieza «${title}»`,
      response: { id, assetCopied: !!assetKey },
    });
    return { id, assetCopied: !!assetKey, hadAsset: !!source.asset_key };
  });

export const deleteContentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const db = getDb();
    const item = await db.prepare("SELECT asset_key FROM content_items WHERE id = ? AND user_id = ?").bind(data.id, context.session.userId).first<{ asset_key: string | null }>();
    const { results: uploads } = await db.prepare("SELECT asset_key, upload_id FROM content_uploads WHERE content_id = ? AND user_id = ?").bind(data.id, context.session.userId).all<{ asset_key: string; upload_id: string }>();
    for (const upload of uploads ?? []) {
      try { await getAssets().resumeMultipartUpload(upload.asset_key, upload.upload_id).abort(); } catch {}
    }
    await db.prepare("DELETE FROM content_items WHERE id = ? AND user_id = ?").bind(data.id, context.session.userId).run();
    let assetCleanupPending = false;
    if (item?.asset_key) {
      try { await getAssets().delete(item.asset_key); } catch { assetCleanupPending = true; }
    }
    await recordActivity(db, {
      code: "CONTENT_DELETE",
      userId: context.session.userId,
      method: "DELETE",
      path: `/api/content/${data.id}`,
      summary: "Eliminó una pieza de contenido",
      response: { ok: true, assetCleanupPending },
    });
    return { ok: true, assetCleanupPending };
  });
