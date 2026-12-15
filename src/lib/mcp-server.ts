import { McpServer, requireScopes, type AuthInfo, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod/v4";
import { recordActivity } from "./activity";
import { brandTargetError, ownedBrandId } from "./brands";
import { getAssets, getDb, getRuntimeEnv, newId } from "./db";
import { callPublishHandler, type PublishPayload } from "./social-publish";
import { randomSecret, sha256Hex } from "./instagram";
import { canReplaceVideoAssetSql } from "./content-asset-guard";
import { LIBRARY_FILTERS, matchesLibraryFilter, type LibraryFilterItem } from "./library-filters";
import type { SocialPlatformKey, SocialProvider } from "./publish-state";
import { planSchedule, type ScheduleCurrent } from "./content-schedule";
import { generateEditorialCopy } from "./ai.server";

const SERVER_INSTRUCTIONS = "Al crear contenido con create_content, redacta siempre copy profesional listo para redes verticales: título breve y con gancho (sin prefijos genéricos), descripción completa lista para caption de Instagram Reels/TikTok (gancho inicial + valor + CTA breve + 3 a 5 hashtags relevantes), guion estructurado ([Hook 0-3s], [Desarrollo], [Cierre / CTA]) si corresponde a un video, y canales claros (por ejemplo 'Instagram · TikTok'). Si el usuario trabaja con varias marcas/perfiles, usa list_brands y pasa brand_id al crear o listar. Si existe API key de Gemini configurada en Nex, puedes usar enrich_content_with_ai para pulir o completar automáticamente una pieza. Nunca publiques ni programes una pieza en una cuenta de otro perfil (ni en una cuenta sin perfil si la pieza pertenece a uno): filtra siempre list_social_accounts por el brand_id de la pieza. Para subir archivos locales MP4/MOV desde terminal sin base64, usa create_video_upload_url y envía el archivo con curl o Invoke-RestMethod (PUT binario). Si el usuario aprueba la pieza, usa approve_video_content. Publicar o enviar un video a una plataforma externa requiere la confirmación explícita del usuario para esa cuenta.";
const VIDEO_PART_SIZE = 8 * 1024 * 1024;
const MAX_VIDEO_SIZE = 1024 * 1024 * 1024;

const socialPlatform = z.enum(["instagram", "tiktok"]);
type SocialPlatform = SocialPlatformKey;
const socialProvider = z.enum(["nex", "buffer"]);
const brandIdSchema = z.string().min(1).max(64);
type ContentListRow = LibraryFilterItem & {
  id: string;
  brand_id: string | null;
  title: string;
  description: string | null;
  script: string | null;
  type: string;
  channels: string | null;
  asset_name: string | null;
  asset_content_type: string | null;
  asset_size: number | null;
  publish_account_id: string | null;
  created_at: string;
  updated_at: string;
};

function configuredBufferOrganization() {
  const { BUFFER_API_KEY, BUFFER_ORGANIZATION_ID } = getRuntimeEnv();
  return BUFFER_API_KEY?.trim() ? BUFFER_ORGANIZATION_ID?.trim() || null : null;
}

type NexMcpContext = {
  era: "legacy" | "modern";
  authInfo?: AuthInfo;
  requestInfo?: Request;
};

type ToolResult = CallToolResult;

type PendingVideoUpload = {
  id: string;
  content_id: string;
  asset_key: string;
  upload_id: string;
  filename: string;
  content_type: string;
  file_size: number;
};

function expectedPartSize(fileSize: number, partNumber: number) {
  const remaining = fileSize - VIDEO_PART_SIZE * (partNumber - 1);
  return Math.max(0, Math.min(VIDEO_PART_SIZE, remaining));
}

async function saveVideoPart(upload: PendingVideoUpload, partNumber: number, data: ArrayBuffer | ReadableStream) {
  const part = await getAssets().resumeMultipartUpload(upload.asset_key, upload.upload_id).uploadPart(partNumber, data);
  return { part_number: part.partNumber, etag: part.etag };
}

type DirectUploadRow = {
  user_id: string;
  content_id: string;
  filename: string;
  content_type: string;
  max_bytes: number;
};

export async function handleMcpDirectUpload(request: Request, token: string): Promise<Response> {
  if (!/^nex_direct_[A-Za-z0-9_-]{43}$/.test(token)) {
    return Response.json({ error: "El enlace de subida no es válido." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  if (!request.body) {
    return Response.json({ error: "Envía el archivo binario en el cuerpo de la petición PUT." }, { status: 400, headers: { "cache-control": "no-store" } });
  }

  const contentLengthHeader = request.headers.get("content-length");
  const declaredLength = contentLengthHeader !== null ? Number(contentLengthHeader) : null;
  if (declaredLength !== null && (!Number.isFinite(declaredLength) || declaredLength <= 0)) {
    return Response.json({ error: "El archivo no puede estar vacío." }, { status: 400, headers: { "cache-control": "no-store" } });
  }

  const db = getDb();
  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const upload = await db.prepare(
    `UPDATE mcp_direct_uploads SET used_at = datetime('now')
     WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
     RETURNING user_id, content_id, filename, content_type, max_bytes`,
  ).bind(tokenHash, nowIso).first<DirectUploadRow>();

  if (!upload) {
    return Response.json({ error: "El enlace de subida venció, ya fue usado o no es válido." }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  if (declaredLength !== null && declaredLength > upload.max_bytes) {
    return Response.json({ error: "El archivo supera el tamaño máximo autorizado." }, { status: 413, headers: { "cache-control": "no-store" } });
  }

  const current = await db.prepare(
    `SELECT asset_key, (${canReplaceVideoAssetSql}) AS can_replace FROM content_items WHERE id = ? AND user_id = ?`,
  ).bind(upload.content_id, upload.user_id).first<{ asset_key: string | null; can_replace: number }>();
  if (!current) {
    return Response.json({ error: "No se encontró la pieza de contenido." }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  if (!current.can_replace) {
    return Response.json({ error: "Espera a que termine el envío a la red social para reemplazar el video." }, { status: 409, headers: { "cache-control": "no-store" } });
  }

  const objectKey = `users/${upload.user_id}/content/${upload.content_id}/${newId()}`;
  const bucket = getAssets();
  let object: R2Object | null = null;
  try {
    object = await bucket.put(objectKey, request.body, { httpMetadata: { contentType: upload.content_type } });
  } catch {
    return Response.json({ error: "Nex no pudo guardar el video en R2." }, { status: 502, headers: { "cache-control": "no-store" } });
  }
  if (!object || object.size <= 0 || object.size > upload.max_bytes) {
    await bucket.delete(objectKey).catch(() => undefined);
    const status = object && object.size > upload.max_bytes ? 413 : 400;
    return Response.json({ error: status === 413 ? "El archivo supera el tamaño máximo autorizado." : "El archivo recibido está vacío." }, { status, headers: { "cache-control": "no-store" } });
  }

  const updated = await db.prepare(
    `UPDATE content_items
     SET asset_key = ?, asset_name = ?, asset_content_type = ?, asset_size = ?, updated_at = datetime('now')
     WHERE id = ? AND user_id = ? AND asset_key IS ? AND (${canReplaceVideoAssetSql})`,
  ).bind(objectKey, upload.filename, upload.content_type, object.size, upload.content_id, upload.user_id, current.asset_key).run();

  if (updated.meta.changes !== 1) {
    await bucket.delete(objectKey).catch(() => undefined);
    return Response.json({ error: "La pieza cambió o se está publicando. Genera un nuevo enlace de subida." }, { status: 409, headers: { "cache-control": "no-store" } });
  }

  if (current.asset_key && current.asset_key !== objectKey) {
    await bucket.delete(current.asset_key).catch(() => undefined);
  }

  const payload = {
    ok: true,
    content_id: upload.content_id,
    filename: upload.filename,
    content_type: upload.content_type,
    size_bytes: object.size,
  };
  await recordActivity(db, {
    code: "MCP_DIRECT_UPLOAD",
    userId: upload.user_id,
    method: "PUT",
    path: "/api/mcp/upload",
    summary: `Subió video directo por MCP (${upload.filename}, ${object.size} bytes)`,
    response: payload,
  });

  return Response.json(payload, { status: 200, headers: { "cache-control": "no-store" } });
}

export async function putMcpVideoPart(request: Request) {
  const token = /^Bearer (nex_upload_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return Response.json({ error: "Usa el upload_token devuelto al iniciar la carga." }, { status: 401 });
  const partNumber = Number(new URL(request.url).searchParams.get("part_number"));
  if (!Number.isInteger(partNumber) || partNumber < 1) {
    return Response.json({ error: "Indica un número de parte válido." }, { status: 400 });
  }
  try {
    const upload = await getDb().prepare(
      "SELECT id, content_id, asset_key, upload_id, filename, content_type, file_size FROM content_uploads WHERE id = ? AND created_at > datetime('now', '-1 hour')",
    ).bind(await sha256Hex(token)).first<PendingVideoUpload>();
    if (!upload) return Response.json({ error: "La autorización de carga venció o no es válida." }, { status: 401 });
    const size = expectedPartSize(upload.file_size, partNumber);
    if (!request.body || !size || Number(request.headers.get("content-length")) !== size) {
      return Response.json({ error: "El cuerpo de la parte debe ser binario y coincidir con el tamaño esperado." }, { status: 400 });
    }
    return Response.json(await saveVideoPart(upload, partNumber, request.body));
  } catch {
    return Response.json({ error: "Nex no pudo guardar esta parte del video. Puedes volver a enviarla." }, { status: 502 });
  }
}

function result(value: unknown): ToolResult {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

function failure(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function structuredResult(value: Record<string, string>): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}

function decodeBase64(value: string): ArrayBuffer | null {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) return null;
  const unpadded = normalized.replace(/=+$/, "");
  if (normalized.includes("=") && normalized.length % 4 !== 0) return null;
  const padded = unpadded + "=".repeat((4 - unpadded.length % 4) % 4);
  try {
    const binary = atob(padded);
    if (btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "") !==
        unpadded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes.buffer;
  } catch {
    return null;
  }
}

function userIdFrom(context: NexMcpContext) {
  const value = context.authInfo?.extra?.userId;
  return typeof value === "string" ? value : "";
}

function detectMcpClientName(context: NexMcpContext, explicitClient?: string | null): string | null {
  const clean = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 80) : "");
  const direct = clean(explicitClient);
  if (direct) return direct;
  const extraName = clean(context.authInfo?.extra?.clientName);
  if (extraName) return extraName;
  const clientId = clean(context.authInfo?.clientId);
  if (clientId) return clientId;
  const userAgent = clean(context.requestInfo?.headers.get("user-agent"));
  if (userAgent) return userAgent.split(/\s+/)[0]?.slice(0, 80) || null;
  return null;
}

async function runSocialAction(
  request: Request | undefined,
  userId: string,
  platform: SocialPlatform,
  provider: SocialProvider,
  payload: Record<string, string>,
) {
  if (!request) return failure("La solicitud HTTP autenticada no está disponible.");
  try {
    const { ok, httpStatus, data } = await callPublishHandler(request.url, userId, { platform, provider }, payload as PublishPayload);
    if (!data || (!ok && !data.status)) {
      return failure(data?.error || `Nex no pudo completar la operación (HTTP ${httpStatus}).`);
    }
    return result({ ...data, platform, provider });
  } catch {
    return failure("Nex no pudo completar la operación con la plataforma.");
  }
}

function strictMcpBrandError(contentBrandId: string | null | undefined, accountBrandId: string | null | undefined): string | null {
  if (contentBrandId === undefined && accountBrandId === undefined) return null;
  const cBrand = contentBrandId ?? null;
  const aBrand = accountBrandId ?? null;
  if (cBrand && !aBrand) {
    return "La pieza pertenece a un perfil y la cuenta destino no tiene perfil asignado. Esa red social no está conectada al perfil del contenido; no se permite cruzar perfiles.";
  }
  if (!cBrand && aBrand) {
    return "La pieza no tiene perfil asignado y la cuenta destino pertenece a un perfil específico. Asigna la pieza al perfil correspondiente o usa una cuenta del mismo perfil.";
  }
  if (cBrand && aBrand && cBrand !== aBrand) {
    return "Esta pieza pertenece a un perfil y la cuenta destino pertenece a otro perfil. Esa red social no está conectada al perfil del contenido; no se permite cruzar perfiles.";
  }
  return null;
}

async function startSocialPublish(
  request: Request | undefined,
  userId: string,
  platform: SocialPlatform,
  contentId: string,
  accountId: string,
  provider?: SocialProvider,
) {
  try {
    const db = getDb();
    const account = await db.prepare(
      "SELECT provider, brand_id FROM social_accounts WHERE id = ? AND user_id = ? AND lower(platform) = ?",
    ).bind(accountId, userId, platform).first<{ provider: SocialProvider; brand_id?: string | null }>();
    if (!account) return failure("No se encontró la cuenta de la plataforma seleccionada en Nex.");
    if (provider && provider !== account.provider) {
      return failure("La cuenta usa un proveedor diferente. Consulta list_social_accounts y elige la cuenta correcta.");
    }
    if (account.brand_id !== undefined) {
      const content = await db.prepare(
        "SELECT brand_id FROM content_items WHERE id = ? AND user_id = ?",
      ).bind(contentId, userId).first<{ brand_id: string | null }>();
      if (!content) return failure("No se encontró la pieza de contenido.");
      const strictError = strictMcpBrandError(content.brand_id, account.brand_id);
      if (strictError) return failure(strictError);
    }
    return runSocialAction(request, userId, platform, account.provider, { action: "start", contentId, accountId });
  } catch {
    return failure("Nex no pudo verificar la cuenta de destino.");
  }
}

async function checkSocialPublish(
  request: Request | undefined,
  userId: string,
  platform: SocialPlatform,
  jobId: string,
  provider?: SocialProvider,
) {
  try {
    if (provider !== "nex") {
      const job = await getDb().prepare(
        "SELECT j.id FROM buffer_publish_jobs j JOIN social_accounts a ON a.id = j.account_id AND a.user_id = j.user_id WHERE j.id = ? AND j.user_id = ? AND lower(a.platform) = ? AND a.provider = 'buffer'",
      ).bind(jobId, userId, platform).first<{ id: string }>();
      if (job) return runSocialAction(request, userId, platform, "buffer", { action: "check", jobId });
      if (provider === "buffer") return failure("No se encontró el envío de Buffer para esta plataforma.");
    }
    return runSocialAction(request, userId, platform, "nex", { action: "check", jobId });
  } catch {
    return failure("Nex no pudo verificar la publicación.");
  }
}

export function createNexMcpServer(context: NexMcpContext) {
  const server = new McpServer({ name: "nex", version: "1.2.0" }, { instructions: SERVER_INSTRUCTIONS });
  const userId = userIdFrom(context);
  const request = context.requestInfo;

  server.registerTool("list_brands", {
    title: "List Nex brands",
    description: "Lista las marcas activas del estudio con su conteo de piezas y cuentas conectadas.",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:read"),
  }, async () => {
    try {
      const { results } = await getDb().prepare(
        `SELECT b.id, b.name, b.description, b.color,
           (SELECT COUNT(*) FROM content_items c WHERE c.user_id = b.user_id AND c.brand_id = b.id) AS content_count,
           (SELECT COUNT(*) FROM social_accounts a WHERE a.user_id = b.user_id AND a.brand_id = b.id AND a.external_account_id IS NOT NULL) AS account_count
         FROM brands b
         WHERE b.user_id = ? AND b.archived_at IS NULL
         ORDER BY lower(b.name), b.created_at`,
      ).bind(userId).all<{
        id: string;
        name: string;
        description: string | null;
        color: string | null;
        content_count: number;
        account_count: number;
      }>();
      return result((results ?? []).map((brand) => ({
        ...brand,
        content_count: Number(brand.content_count ?? 0),
        account_count: Number(brand.account_count ?? 0),
      })));
    } catch {
      return failure("Nex no pudo cargar las marcas.");
    }
  });

  server.registerTool("list_content", {
    title: "List Nex content",
    description: "Lista las piezas del estudio autenticado, con filtro opcional por marca o estado operativo.",
    inputSchema: z.object({
      brand_id: brandIdSchema.optional(),
      filter: z.enum(LIBRARY_FILTERS).optional(),
    }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:read"),
  }, async ({ brand_id, filter }) => {
    try {
      const selectFields = "id, brand_id, title, description, script, type, state, channels, asset_key, asset_name, asset_content_type, asset_size, scheduled_at, publish_account_id, schedule_status, schedule_error, source_kind, source_client, created_at, updated_at";
      const statement = getDb().prepare(
        brand_id
          ? `SELECT ${selectFields} FROM content_items WHERE user_id = ? AND brand_id = ? ORDER BY updated_at DESC`
          : `SELECT ${selectFields} FROM content_items WHERE user_id = ? ORDER BY updated_at DESC`,
      );
      const { results } = await (brand_id ? statement.bind(userId, brand_id) : statement.bind(userId)).all<ContentListRow>();
      const filtered = (results ?? []).filter((item) => !filter || matchesLibraryFilter(item, filter));
      return result(filtered.map(({ asset_key: _assetKey, ...item }) => item));
    } catch {
      return failure("Nex no pudo cargar las piezas de contenido.");
    }
  });

  server.registerTool("get_profile", {
    title: "Get Nex profile",
    description: "Devuelve la identidad estable de la cuenta Nex autorizada en esta conexión.",
    inputSchema: z.object({}).strict(),
    outputSchema: z.object({
      id: z.string().min(1).regex(/\S/),
      name: z.string().optional(),
      email: z.string().email().optional(),
    }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:read"),
    _meta: { "openai/profile": true },
  }, async () => {
    try {
      const profile = await getDb().prepare("SELECT id, name, email FROM users WHERE id = ?")
        .bind(userId).first<{ id: string; name: string | null; email: string }>();
      if (!profile?.id?.trim()) return failure("No se pudo identificar la cuenta Nex autorizada.");
      return structuredResult({
        id: profile.id,
        ...(profile.name?.trim() ? { name: profile.name.trim() } : {}),
        email: profile.email,
      });
    } catch {
      return failure("Nex no pudo cargar el perfil autorizado.");
    }
  });

  server.registerTool("create_content", {
    title: "Create a Nex draft",
    description: "Crea un borrador profesional con título atractivo, descripción lista para publicar (caption + CTA + 3-5 hashtags), guion estructurado y canales previstos. En Instagram la descripción se publica como caption del Reel.",
    inputSchema: z.object({
      title: z.string().trim().min(1).max(160).describe("Titular conciso y con gancho (ideal <= 95 caracteres)."),
      description: z.string().max(4000).optional().describe("Caption completo listo para Reels/TikTok: gancho inicial, 1-2 frases de valor, CTA y 3-5 hashtags."),
      script: z.string().max(20000).optional().describe("Guion o escaleta por bloques ([Hook 0-3s], [Desarrollo], [Cierre / CTA])."),
      type: z.string().max(40).optional(),
      channels: z.string().max(200).optional().describe("Canales objetivo, ej. 'Instagram · TikTok'."),
      brand_id: brandIdSchema.optional().describe("ID del perfil/marca obtenido con list_brands."),
      source_client: z.string().trim().max(80).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ title, description, script, type, channels, brand_id, source_client }) => {
    try {
      const db = getDb();
      const brandId = await ownedBrandId(db, userId, brand_id);
      const contentId = newId();
      const resolvedClient = detectMcpClientName(context, source_client);
      await db.prepare(
        "INSERT INTO content_items (id, user_id, brand_id, title, description, script, type, channels, source_kind, source_client) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(contentId, userId, brandId, title, description?.trim() || null, script ?? null, type?.trim() || "video", channels?.trim() || null, "mcp", resolvedClient).run();
      return result({
        id: contentId,
        brand_id: brandId,
        state: "borrador",
        title,
        description: description?.trim() || null,
        source_kind: "mcp",
        source_client: resolvedClient,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "No se encontró la marca.") {
        return failure(error.message);
      }
      return failure("Nex no pudo crear el borrador.");
    }
  });

  server.registerTool("update_content", {
    title: "Update Nex content text",
    description: "Actualiza uno o más textos de una pieza existente (title, description, script o channels) sin cambiar su archivo ni su programación.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      title: z.string().trim().min(1).max(160).optional(),
      description: z.string().max(4000).nullable().optional(),
      script: z.string().max(20000).nullable().optional(),
      channels: z.string().max(200).nullable().optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, title, description, script, channels }) => {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (title !== undefined) {
      sets.push("title = ?");
      values.push(title);
    }
    if (description !== undefined) {
      sets.push("description = ?");
      values.push(description === null ? null : description.trim() || null);
    }
    if (script !== undefined) {
      sets.push("script = ?");
      values.push(script === null ? null : script || null);
    }
    if (channels !== undefined) {
      sets.push("channels = ?");
      values.push(channels === null ? null : channels.trim() || null);
    }
    if (sets.length === 0) {
      return failure("Indica al menos un campo para actualizar (title, description, script o channels).");
    }

    try {
      const db = getDb();
      const updated = await db.prepare(
        `UPDATE content_items SET ${sets.join(", ")}, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?
         RETURNING id, brand_id, title, description, script, type, state, channels, updated_at`,
      ).bind(...values, content_id, userId).first<Record<string, unknown>>();
      if (!updated) return failure("No se encontró la pieza de contenido.");

      await recordActivity(db, {
        code: "MCP_CONTENT_UPDATE",
        userId,
        method: "PUT",
        path: "/api/mcp/content",
        summary: `Actualizó textos por MCP en «${String(updated.title ?? content_id)}»`,
        response: updated,
      });
      return result(updated);
    } catch {
      return failure("Nex no pudo actualizar los textos de la pieza.");
    }
  });

  server.registerTool("enrich_content_with_ai", {
    title: "Enrich Nex content with Gemini AI",
    description: "Usa la integración de Gemini configurada en Nex (gemini-3.5-flash-lite por defecto) para completar o profesionalizar título, descripción (caption + hashtags), guion y canales de una pieza existente.",
    inputSchema: z.object({
      content_id: z.string().min(1).max(64),
      mode: z.enum(["full", "script", "polish"]).optional(),
      prompt: z.string().max(1500).optional(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, mode, prompt }) => {
    try {
      const db = getDb();
      const row = await db.prepare(
        `SELECT c.id, c.brand_id, c.title, c.description, c.script, c.channels, c.asset_name, c.asset_content_type, c.asset_size,
                b.name AS brand_name, b.description AS brand_description
         FROM content_items c
         LEFT JOIN brands b ON b.id = c.brand_id AND b.user_id = c.user_id
         WHERE c.id = ? AND c.user_id = ?`,
      ).bind(content_id, userId).first<{
        id: string;
        brand_id: string | null;
        title: string;
        description: string | null;
        script: string | null;
        channels: string | null;
        asset_name: string | null;
        asset_content_type: string | null;
        asset_size: number | null;
        brand_name: string | null;
        brand_description: string | null;
      }>();
      if (!row) return failure("No se encontró la pieza de contenido.");

      const generated = await generateEditorialCopy(userId, {
        mode: mode ?? "full",
        prompt: prompt?.trim() || undefined,
        title: row.title,
        description: row.description ?? undefined,
        script: row.script ?? undefined,
        channels: row.channels ?? undefined,
        brandName: row.brand_name ?? undefined,
        brandDescription: row.brand_description ?? undefined,
        mediaMeta: row.asset_name ? {
          fileName: row.asset_name,
          mimeType: row.asset_content_type ?? undefined,
          sizeBytes: row.asset_size ?? undefined,
        } : undefined,
      });

      const updated = await db.prepare(
        `UPDATE content_items
         SET title = ?, description = ?, script = ?, channels = ?, updated_at = datetime('now')
         WHERE id = ? AND user_id = ?
         RETURNING id, brand_id, title, description, script, channels, updated_at`,
      ).bind(generated.title, generated.description || null, generated.script || null, generated.channels || null, content_id, userId)
        .first<Record<string, unknown>>();
      return result({ ...(updated ?? {}), model: generated.model });
    } catch (error) {
      return failure(error instanceof Error ? error.message : "No se pudo completar la pieza con Gemini.");
    }
  });

  server.registerTool("move_content_to_brand", {
    title: "Move Nex content to brand",
    description: "Asigna o mueve una pieza de contenido del usuario autenticado a una marca activa, o la deja sin marca si brand_id es null.",
    inputSchema: z.object({
      content_id: z.string().min(1).max(64),
      brand_id: brandIdSchema.nullable(),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, brand_id }) => {
    try {
      const db = getDb();
      const brandId = await ownedBrandId(db, userId, brand_id);
      const updated = await db.prepare(
        "UPDATE content_items SET brand_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
      ).bind(brandId, content_id, userId).run();
      if (!updated.meta.changes) return failure("No se encontró la pieza de contenido.");
      return result({ ok: true, content_id, brand_id: brandId });
    } catch (error) {
      if (error instanceof Error && error.message === "No se encontró la marca.") {
        return failure(error.message);
      }
      return failure("Nex no pudo mover la pieza de marca.");
    }
  });

  server.registerTool("create_video_upload_url", {
    title: "Create one-time video upload URL",
    description: "Genera una URL PUT de un solo uso (válida 15 minutos) para subir un MP4 o MOV directamente a R2 desde terminal con curl o Invoke-RestMethod, sin usar base64.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      filename: z.string().trim().min(1).max(200),
      content_type: z.enum(["video/mp4", "video/quicktime"]),
      size_bytes: z.number().int().min(1).max(MAX_VIDEO_SIZE),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, filename, content_type, size_bytes }) => {
    const db = getDb();
    const content = await db.prepare(
      `SELECT id, (${canReplaceVideoAssetSql}) AS can_replace FROM content_items WHERE id = ? AND user_id = ?`,
    ).bind(content_id, userId).first<{ id: string; can_replace: number }>();
    if (!content) return failure("No se encontró la pieza de contenido del usuario autorizado.");
    if (!content.can_replace) return failure("Espera a que termine el envío a la red social para reemplazar el video.");

    const safeFilename = filename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
    if (!safeFilename) return failure("El archivo necesita un nombre válido.");

    const token = "nex_direct_" + randomSecret();
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

    try {
      await db.prepare(
        "INSERT INTO mcp_direct_uploads (token_hash, user_id, content_id, filename, content_type, max_bytes, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(tokenHash, userId, content_id, safeFilename, content_type, size_bytes, expiresAt).run();
    } catch {
      return failure("Nex no pudo generar la URL de subida directa.");
    }

    const baseOrigin = request ? new URL(request.url).origin : (getRuntimeEnv().PUBLIC_APP_URL?.trim().replace(/\/+$/, "") || "https://nex.invalid");
    const uploadUrl = `${baseOrigin}/api/mcp/upload/${token}`;
    const escapedName = safeFilename.replace(/"/g, '\\"');
    return result({
      upload_url: uploadUrl,
      method: "PUT",
      headers: { "Content-Type": content_type },
      expires_at: expiresAt,
      curl_command: `curl -X PUT -H "Content-Type: ${content_type}" --data-binary "@${escapedName}" "${uploadUrl}"`,
      powershell_command: `Invoke-RestMethod -Method Put -Uri "${uploadUrl}" -ContentType "${content_type}" -InFile "${escapedName}"`,
    });
  });

  server.registerTool("start_video_upload", {
    title: "Start video upload",
    description: "Inicia la carga por partes de un MP4 o MOV. Si tienes el archivo en el equipo que ejecuta tu terminal, usa node scripts/nex-upload.mjs put RUTA (desde el repo de Nex) con el JSON de este resultado por stdin. También puedes enviar cada parte binaria por HTTP PUT a upload_url con ?part_number=N, Authorization: Bearer <upload_token> y su Content-Length. Termina con complete_video_upload. El token dura una hora y sirve solo para esta carga. Base64 es opcional.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      filename: z.string().trim().min(1).max(200),
      content_type: z.enum(["video/mp4", "video/quicktime"]),
      file_size: z.number().int().min(1).max(MAX_VIDEO_SIZE),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, filename, content_type, file_size }) => {
    const db = getDb();
    const content = await db.prepare("SELECT id FROM content_items WHERE id = ? AND user_id = ?")
      .bind(content_id, userId).first<{ id: string }>();
    if (!content) return failure("No se encontró la pieza de contenido del usuario autorizado.");

    const safeFilename = filename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255);
    if (!safeFilename) return failure("El archivo necesita un nombre válido.");
    const assetKey = `users/${userId}/content/${content_id}/${newId()}`;
    let multipart: Awaited<ReturnType<R2Bucket["createMultipartUpload"]>> | undefined;
    try {
      const uploadToken = request ? "nex_upload_" + randomSecret() : null;
      // A binary upload uses the one-way hash as the upload row ID.
      const rowId = uploadToken ? await sha256Hex(uploadToken) : newId();
      multipart = await getAssets().createMultipartUpload(assetKey, { httpMetadata: { contentType: content_type } });
      await db.prepare("INSERT INTO content_uploads (id, content_id, user_id, asset_key, upload_id, filename, content_type, file_size) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(rowId, content_id, userId, assetKey, multipart.uploadId, safeFilename, content_type, file_size).run();
      return result({
        upload_id: multipart.uploadId,
        part_size: VIDEO_PART_SIZE,
        part_count: Math.ceil(file_size / VIDEO_PART_SIZE),
        ...(request && uploadToken ? { upload_url: new URL("/api/mcp", request.url).href, upload_token: uploadToken } : {}),
      });
    } catch {
      if (multipart) await multipart.abort().catch(() => undefined);
      return failure("Nex no pudo iniciar la carga del video.");
    }
  });

  server.registerTool("upload_video_part", {
    title: "Upload video part",
    description: "Sube una parte base64 estándar de un video iniciado con start_video_upload. Las partes intermedias deben medir 8 MiB; la última puede ser menor.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      upload_id: z.string().min(1),
      part_number: z.number().int().min(1).max(Math.ceil(MAX_VIDEO_SIZE / VIDEO_PART_SIZE)),
      data_base64: z.string().min(1).max(12 * 1024 * 1024),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, upload_id, part_number, data_base64 }) => {
    const pending = await getDb().prepare("SELECT id, content_id, asset_key, upload_id, filename, content_type, file_size FROM content_uploads WHERE upload_id = ? AND content_id = ? AND user_id = ?")
      .bind(upload_id, content_id, userId).first<PendingVideoUpload>();
    if (!pending) return failure("La carga no existe o no pertenece a la cuenta Nex autorizada.");
    const expectedLength = expectedPartSize(pending.file_size, part_number);
    if (!expectedLength) return failure("El número de parte supera el tamaño esperado del video.");
    const body = decodeBase64(data_base64);
    if (!body || body.byteLength !== expectedLength) return failure("La parte no es base64 válido o su tamaño no coincide con el esperado.");
    try {
      return result(await saveVideoPart(pending, part_number, body));
    } catch {
      return failure("Nex no pudo guardar esta parte del video.");
    }
  });

  server.registerTool("complete_video_upload", {
    title: "Complete video upload",
    description: "Completa la carga con todos los part_number y etag devueltos por PUT binario o upload_video_part, en orden. El video queda adjunto a la pieza en Nex.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      upload_id: z.string().min(1),
      parts: z.array(z.object({ part_number: z.number().int().min(1), etag: z.string().min(1).max(256) }).strict()).min(1).max(Math.ceil(MAX_VIDEO_SIZE / VIDEO_PART_SIZE)),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, upload_id, parts }) => {
    const db = getDb();
    const pending = await db.prepare("SELECT id, content_id, asset_key, upload_id, filename, content_type, file_size FROM content_uploads WHERE upload_id = ? AND content_id = ? AND user_id = ?")
      .bind(upload_id, content_id, userId).first<PendingVideoUpload>();
    if (!pending) return failure("La carga no existe o no pertenece a la cuenta Nex autorizada.");
    const expectedCount = Math.ceil(pending.file_size / VIDEO_PART_SIZE);
    if (parts.length !== expectedCount || parts.some((part, index) => part.part_number !== index + 1)) {
      return failure("Incluye todas las partes, en orden y sin duplicados.");
    }

    const current = await db.prepare(`SELECT asset_key, (${canReplaceVideoAssetSql}) AS can_replace FROM content_items WHERE id = ? AND user_id = ?`)
      .bind(content_id, userId).first<{ asset_key: string | null; can_replace: number }>();
    if (!current) return failure("No se encontró la pieza de contenido.");
    if (!current.can_replace) return failure("Espera a que termine el envío a la red social para reemplazar el video.");
    let object: R2Object;
    try {
      object = await getAssets().resumeMultipartUpload(pending.asset_key, pending.upload_id).complete(
        parts.map((part) => ({ partNumber: part.part_number, etag: part.etag })),
      );
    } catch {
      return failure("Nex no pudo completar la carga del video.");
    }
    if (object.size !== pending.file_size) {
      await getAssets().delete(pending.asset_key).catch(() => undefined);
      await db.prepare("DELETE FROM content_uploads WHERE id = ? AND user_id = ?").bind(pending.id, userId).run().catch(() => undefined);
      return failure("El video guardado no coincide con el tamaño declarado.");
    }

    let completed: Awaited<ReturnType<typeof db.batch>>;
    try {
      completed = await db.batch([
        db.prepare(`UPDATE content_items SET asset_key = ?, asset_name = ?, asset_content_type = ?, asset_size = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND asset_key IS ? AND ${canReplaceVideoAssetSql}`)
          .bind(pending.asset_key, pending.filename, pending.content_type, object.size, content_id, userId, current.asset_key),
        db.prepare("DELETE FROM content_uploads WHERE id = ? AND user_id = ?").bind(pending.id, userId),
      ]);
    } catch {
      await getAssets().delete(pending.asset_key).catch(() => undefined);
      await db.prepare("DELETE FROM content_uploads WHERE id = ? AND user_id = ?").bind(pending.id, userId).run().catch(() => undefined);
      return failure("Nex no pudo adjuntar el video a la pieza.");
    }
    if (completed[0]?.meta.changes !== 1) {
      await getAssets().delete(pending.asset_key).catch(() => undefined);
      return failure("La pieza cambió o se está enviando a una red social. Inicia una nueva carga cuando esté lista.");
    }
    if (current.asset_key && current.asset_key !== pending.asset_key) await getAssets().delete(current.asset_key).catch(() => undefined);
    return result({ ok: true, content_id, filename: pending.filename, file_size: object.size });
  });

  server.registerTool("abort_video_upload", {
    title: "Cancel video upload",
    description: "Cancela y elimina una carga de video incompleta de la cuenta autorizada.",
    inputSchema: z.object({ content_id: z.string().min(1), upload_id: z.string().min(1) }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ content_id, upload_id }) => {
    const db = getDb();
    const pending = await db.prepare("SELECT id, content_id, asset_key, upload_id, filename, content_type, file_size FROM content_uploads WHERE upload_id = ? AND content_id = ? AND user_id = ?")
      .bind(upload_id, content_id, userId).first<PendingVideoUpload>();
    if (!pending) return failure("La carga no existe o no pertenece a la cuenta Nex autorizada.");
    await getAssets().resumeMultipartUpload(pending.asset_key, pending.upload_id).abort().catch(() => undefined);
    await db.prepare("DELETE FROM content_uploads WHERE id = ? AND user_id = ?").bind(pending.id, userId).run();
    return result({ ok: true, upload_id });
  });

  server.registerTool("schedule_content", {
    title: "Schedule Nex content",
    description: "Programa una pieza del usuario autenticado para una fecha futura en el calendario de Nex.",
    inputSchema: z.object({ id: z.string().min(1), scheduled_at: z.string().datetime() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:write"),
  }, async ({ id, scheduled_at }) => {
    const date = new Date(scheduled_at);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) return failure("La fecha programada debe estar en el futuro.");
    try {
      const scheduledAt = date.toISOString();
      const updated = await getDb().prepare("UPDATE content_items SET state = 'programada', scheduled_at = ?, publish_account_id = NULL, schedule_status = NULL, schedule_error = NULL, schedule_claimed_at = NULL, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
        .bind(scheduledAt, id, userId).run();
      if (!updated.meta.changes) return failure("No se encontró la pieza de contenido.");
      return result({ ok: true, id, scheduled_at: scheduledAt });
    } catch {
      return failure("Nex no pudo programar la pieza.");
    }
  });

  server.registerTool("schedule_social_publish", {
    title: "Schedule automatic publishing",
    description: "Programa una pieza APROBADA para que Nex la publique sola, a la hora indicada, en la cuenta elegida (Instagram publica el Reel; TikTok recibe el video en su bandeja; Buffer lo recibe). Solo usar tras la confirmación explícita del usuario para esa pieza, cuenta y fecha. Para cancelarla usa schedule_content con otra fecha.",
    inputSchema: z.object({
      id: z.string().min(1),
      scheduled_at: z.string().datetime(),
      account_id: z.string().min(1),
      confirm_publish: z.literal(true),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ id, scheduled_at, account_id }) => {
    try {
      const db = getDb();
      const [current, account] = await Promise.all([
        db.prepare("SELECT brand_id, state, scheduled_at, publish_account_id, schedule_status, schedule_error, asset_key, asset_content_type FROM content_items WHERE id = ? AND user_id = ?")
          .bind(id, userId).first<ScheduleCurrent & { brand_id?: string | null; asset_key: string | null; asset_content_type: string | null }>(),
        db.prepare("SELECT id, brand_id FROM social_accounts WHERE id = ? AND user_id = ? AND status = 'conectada' AND platform IN ('Instagram', 'TikTok') AND (provider = 'nex' OR buffer_organization_id = ?)")
          .bind(account_id, userId, configuredBufferOrganization()).first<{ id: string; brand_id?: string | null }>(),
      ]);
      if (!current) return failure("No se encontró la pieza de contenido.");
      if (!account) return failure("No se encontró una cuenta conectada con ese id. Consulta list_social_accounts.");
      if (!current.asset_key || !["video/mp4", "video/quicktime"].includes(current.asset_content_type ?? "")) return failure("Primero adjunta un video MP4 o MOV a la pieza.");
      const strictError = strictMcpBrandError(current.brand_id, account.brand_id);
      if (strictError) return failure(strictError);
      const brandError = await brandTargetError(db, userId, id, account.id);
      if (brandError) return failure(brandError);
      const plan = planSchedule(current, { state: "programada", scheduledAt: new Date(scheduled_at).toISOString(), publishAccountId: account.id });
      if ("error" in plan) return failure(plan.error);
      const updated = await db.prepare(`UPDATE content_items SET state = 'programada', scheduled_at = ?, publish_account_id = ?, schedule_status = ?, schedule_error = ?, schedule_claimed_at = NULL, updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`)
        .bind(plan.scheduledAt, plan.publishAccountId, plan.scheduleStatus, plan.scheduleError, id, userId).run();
      if (!updated.meta.changes) return failure("No se encontró la pieza de contenido.");
      return result({ ok: true, id, scheduled_at: plan.scheduledAt, account_id: account.id, automatic: true });
    } catch {
      return failure("Nex no pudo programar la publicación automática.");
    }
  });

  server.registerTool("list_instagram_accounts", {
    title: "List connected Instagram accounts",
    description: "Lista las cuentas profesionales de Instagram del estudio, directamente en Nex o mediante Buffer. Usa el id para elegir el destino.",
    inputSchema: z.object({}).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:read"),
  }, async () => {
    try {
      const { results } = await getDb().prepare(
        `SELECT social_accounts.id, social_accounts.handle, social_accounts.status, social_accounts.token_expires_at, social_accounts.provider,
           b.id AS brand_id, b.name AS brand_name
         FROM social_accounts
         LEFT JOIN brands b ON b.id = social_accounts.brand_id AND b.user_id = social_accounts.user_id AND b.archived_at IS NULL
         WHERE social_accounts.user_id = ? AND social_accounts.platform = 'Instagram' AND social_accounts.external_account_id IS NOT NULL
           AND (social_accounts.provider = 'nex' OR social_accounts.buffer_organization_id = ?)
         ORDER BY social_accounts.connected_at DESC`,
      ).bind(userId, configuredBufferOrganization()).all();
      return result(results ?? []);
    } catch {
      return failure("Nex no pudo cargar las cuentas de Instagram.");
    }
  });

  server.registerTool("list_social_accounts", {
    title: "List connected social accounts",
    description: "Lista las cuentas de Instagram y TikTok de este estudio, con su id, plataforma, proveedor (nex o buffer) y marca. Puedes filtrar por plataforma, proveedor o marca.",
    inputSchema: z.object({
      platform: socialPlatform.optional(),
      provider: socialProvider.optional(),
      brand_id: brandIdSchema.optional(),
    }).strict(),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:read"),
  }, async ({ platform, provider, brand_id }) => {
    try {
      const { results } = await getDb().prepare(
        `SELECT social_accounts.id, lower(social_accounts.platform) AS platform, social_accounts.provider, social_accounts.handle,
           social_accounts.status, social_accounts.token_expires_at, b.id AS brand_id, b.name AS brand_name
         FROM social_accounts
         LEFT JOIN brands b ON b.id = social_accounts.brand_id AND b.user_id = social_accounts.user_id AND b.archived_at IS NULL
         WHERE social_accounts.user_id = ? AND social_accounts.platform IN ('Instagram', 'TikTok')
           AND social_accounts.status = 'conectada' AND social_accounts.external_account_id IS NOT NULL
           AND (? IS NULL OR lower(social_accounts.platform) = ?)
           AND (? IS NULL OR social_accounts.provider = ?)
           AND (? IS NULL OR b.id = ?)
           AND (social_accounts.provider = 'nex' OR social_accounts.buffer_organization_id = ?)
         ORDER BY social_accounts.platform, social_accounts.connected_at DESC`,
      ).bind(
        userId,
        platform ?? null,
        platform ?? null,
        provider ?? null,
        provider ?? null,
        brand_id ?? null,
        brand_id ?? null,
        configuredBufferOrganization(),
      ).all();
      return result(results ?? []);
    } catch {
      return failure("Nex no pudo cargar las cuentas sociales.");
    }
  });

  server.registerTool("approve_video_content", {
    title: "Approve a video in Nex",
    description: "Marca como aprobada una pieza con video adjunto cuando el usuario haya revisado y aprobado esa pieza. Solo cambia el estado dentro de Nex. No envía el archivo a redes.",
    inputSchema: z.object({ content_id: z.string().min(1), confirm_approve: z.literal(true) }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ content_id }) => {
    try {
      const db = getDb();
      await db.prepare(
        "UPDATE content_items SET state = 'aprobada', updated_at = datetime('now') WHERE id = ? AND user_id = ? AND state IN ('borrador', 'en_revision') AND asset_key IS NOT NULL AND asset_content_type IN ('video/mp4', 'video/quicktime')",
      ).bind(content_id, userId).run();
      const content = await db.prepare(
        "SELECT id, title, description, state FROM content_items WHERE id = ? AND user_id = ? AND asset_key IS NOT NULL AND asset_content_type IN ('video/mp4', 'video/quicktime')",
      ).bind(content_id, userId).first<{ id: string; title: string; description: string | null; state: string }>();
      if (!content) return failure("Primero adjunta un video MP4 o MOV a la pieza.");
      if (content.state !== "aprobada" && content.state !== "publicada") {
        return failure("La pieza debe estar en borrador o en revisión para aprobarla.");
      }
      return result(content);
    } catch {
      return failure("Nex no pudo aprobar el video.");
    }
  });

  server.registerTool("publish_social_video", {
    title: "Send video to a connected social account",
    description: "Envía una pieza aprobada a la cuenta elegida. Nex detecta si se conecta directamente o por Buffer. Con Nex directo, Instagram publica el Reel y TikTok recibe el video en su bandeja. Solo usar tras confirmación explícita para esa pieza y cuenta. Conserva jobId, plataforma y proveedor para check_social_publish.",
    inputSchema: z.object({
      platform: socialPlatform,
      provider: socialProvider.optional(),
      content_id: z.string().min(1),
      account_id: z.string().min(1),
      confirm_publish: z.literal(true),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ platform, provider, content_id, account_id }) =>
    startSocialPublish(request, userId, platform, content_id, account_id, provider),
  );

  server.registerTool("check_social_publish", {
    title: "Check social video status",
    description: "Consulta un envío por plataforma, job_id y proveedor opcional. Instagram directo completa la publicación confirmada al quedar listo el Reel. Si TikTok directo devuelve awaiting_user, abre TikTok para completar la publicación.",
    inputSchema: z.object({ platform: socialPlatform, job_id: z.string().min(1), provider: socialProvider.optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ platform, provider, job_id }) => checkSocialPublish(request, userId, platform, job_id, provider),
  );

  server.registerTool("publish_instagram_reel", {
    title: "Publish an Instagram Reel",
    description: "Inicia la publicación del Reel aprobado en la cuenta de Instagram elegida, directamente en Nex o mediante Buffer. Solo usar tras confirmación explícita para esa pieza y cuenta.",
    inputSchema: z.object({
      content_id: z.string().min(1),
      account_id: z.string().min(1),
      provider: socialProvider.optional(),
      confirm_publish: z.literal(true),
    }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ provider, content_id, account_id }) =>
    startSocialPublish(request, userId, "instagram", content_id, account_id, provider),
  );

  server.registerTool("check_instagram_publish", {
    title: "Check Instagram publishing status",
    description: "Consulta un Reel ya enviado a Instagram, directamente en Nex o mediante Buffer.",
    inputSchema: z.object({ job_id: z.string().min(1), provider: socialProvider.optional() }).strict(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    scopeChallenge: requireScopes("nex:publish"),
  }, async ({ provider, job_id }) => checkSocialPublish(request, userId, "instagram", job_id, provider));

  return server;
}
