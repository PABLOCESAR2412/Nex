import { createServerOnlyFn } from "@tanstack/react-start";
import { getDb, newId } from "./db";
import { decryptInstagramToken, instagramConfig, instagramRequest, randomSecret, sha256Hex } from "./instagram";
import { isStale, staleOutcome } from "./publish-state";

type InstagramAccountRow = {
  id: string;
  external_account_id: string;
  token_ciphertext: string;
  token_iv: string;
  token_expires_at: string | null;
};

type ContentRow = {
  id: string;
  title: string;
  description: string | null;
  state: string;
  publish_account_id: string | null;
  asset_key: string | null;
  asset_content_type: string | null;
  asset_size: number | null;
};

type PublishJobRow = {
  id: string;
  user_id: string;
  content_id: string;
  account_id: string;
  status: string;
  container_id: string | null;
  media_id: string | null;
  error: string | null;
  updated_at: string;
  external_account_id: string;
  token_ciphertext: string;
  token_iv: string;
};

type InstagramConfig = ReturnType<typeof instagramConfig>;

const MAX_REEL_BYTES = 1_000_000_000;
const MEDIA_GRANT_MS = 2 * 60 * 60_000;

function fail(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

async function existingJob(userId: string, contentId: string, accountId: string) {
  const job = await getDb().prepare(`SELECT id, status, media_id FROM instagram_publish_jobs
    WHERE user_id = ? AND content_id = ? AND account_id = ?
    AND status IN ('creating', 'processing', 'publishing', 'published', 'needs_review')
    ORDER BY CASE status WHEN 'needs_review' THEN 0 WHEN 'published' THEN 1 ELSE 2 END, created_at DESC LIMIT 1`)
    .bind(userId, contentId, accountId)
    .first<{ id: string; status: string; media_id: string | null }>();
  if (!job) return null;
  if (job.status === "needs_review") return fail("Revisa en Instagram si esta pieza se publicó antes de volver a intentarlo.", 409);
  return Response.json(
    { jobId: job.id, status: job.status, mediaId: job.media_id, reused: true },
    { status: job.status === "published" ? 200 : 202 },
  );
}

// Checks the piece and the account, then reserves the job and the temporary media grant in one batch.
async function reserveJob(userId: string, content: ContentRow, account: InstagramAccountRow) {
  const db = getDb();
  const jobId = newId();
  const grantToken = randomSecret();
  const tokenHash = await sha256Hex(grantToken);
  const grantExpiry = new Date(Date.now() + MEDIA_GRANT_MS).toISOString();
  try {
    const [created] = await db.batch([
      db.prepare(`INSERT INTO instagram_publish_jobs (id, user_id, content_id, account_id, status)
        SELECT ?, c.user_id, c.id, a.id, 'creating'
        FROM content_items c JOIN social_accounts a ON a.user_id = c.user_id
        WHERE c.id = ? AND c.user_id = ? AND c.asset_key = ? AND (c.state IN ('aprobada', 'publicada') OR (c.state = 'programada' AND c.publish_account_id = a.id))
        AND a.id = ? AND a.platform = 'Instagram' AND a.provider = 'nex' AND a.status = 'conectada' AND a.token_ciphertext = ?
        AND NOT EXISTS (
          SELECT 1 FROM instagram_publish_jobs j WHERE j.content_id = c.id AND j.account_id = a.id
          AND j.status IN ('published', 'needs_review')
        )`).bind(jobId, content.id, userId, content.asset_key, account.id, account.token_ciphertext),
      db.prepare(`INSERT INTO instagram_media_grants (token_hash, user_id, content_id, expires_at, job_id, asset_key, asset_content_type)
        SELECT ?, user_id, content_id, ?, id, ?, ? FROM instagram_publish_jobs WHERE id = ? AND user_id = ?`)
        .bind(tokenHash, grantExpiry, content.asset_key, content.asset_content_type, jobId, userId),
    ]);
    if (!created.meta.changes) {
      return { response: await existingJob(userId, content.id, account.id) ?? fail("La pieza o la cuenta cambió. Revisa los datos e inténtalo de nuevo.", 409) };
    }
  } catch {
    return { response: await existingJob(userId, content.id, account.id) ?? fail("No se pudo iniciar la publicación.", 500) };
  }
  return { jobId, grantToken, tokenHash };
}

async function startPublish(userId: string, input: { contentId: string; accountId: string }, config: InstagramConfig) {
  const db = getDb();
  const [content, account] = await Promise.all([
    db.prepare("SELECT id, title, description, state, publish_account_id, asset_key, asset_content_type, asset_size FROM content_items WHERE id = ? AND user_id = ?")
      .bind(input.contentId, userId)
      .first<ContentRow>(),
    db.prepare("SELECT id, external_account_id, token_ciphertext, token_iv, token_expires_at FROM social_accounts WHERE id = ? AND user_id = ? AND platform = 'Instagram' AND provider = 'nex' AND status = 'conectada'")
      .bind(input.accountId, userId)
      .first<InstagramAccountRow>(),
  ]);
  if (!content) return fail("No se encontró la pieza.", 404);
  if (!account?.token_ciphertext || !account.token_iv || !account.external_account_id) return fail("Vuelve a conectar la cuenta de Instagram.", 409);
  const existing = await existingJob(userId, content.id, account.id);
  if (existing) return existing;
  // A scheduled piece was approved when it was scheduled for this exact account.
  const scheduledHere = content.state === "programada" && content.publish_account_id === account.id;
  if (!["aprobada", "publicada"].includes(content.state) && !scheduledHere) return fail("Aprueba la pieza antes de publicarla.");
  if (!content.asset_key || !["video/mp4", "video/quicktime"].includes(content.asset_content_type ?? "")) return fail("Instagram requiere un video MP4 o MOV en la pieza.");
  if (content.asset_size !== null && content.asset_size > MAX_REEL_BYTES) return fail("El video supera el máximo de 1 GB admitido para un Reel.");
  if (account.token_expires_at && new Date(account.token_expires_at).getTime() <= Date.now()) return fail("La autorización de Instagram venció. Vuelve a conectar la cuenta.", 409);

  const reserved = await reserveJob(userId, content, account);
  if ("response" in reserved) return reserved.response;
  const { jobId, grantToken, tokenHash } = reserved;

  try {
    const token = await decryptInstagramToken(account.token_ciphertext, account.token_iv);
    const params = new URLSearchParams({
      media_type: "REELS",
      video_url: config.publicAppUrl + "/api/social/instagram/media/" + encodeURIComponent(grantToken),
      caption: (content.description?.trim() || content.title).slice(0, 2200),
      share_to_feed: "true",
    });
    const container = await instagramRequest<{ id?: string }>(account.external_account_id + "/media", token, { method: "POST", body: params });
    if (!container.id) throw new Error("Instagram no devolvió el identificador del video.");
    const updated = await db.prepare("UPDATE instagram_publish_jobs SET status = 'processing', container_id = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND status = 'creating'")
      .bind(container.id, jobId, userId)
      .run();
    if (!updated.meta.changes) return fail("La publicación se canceló mientras Instagram preparaba el Reel.", 409);
    return Response.json({ jobId, status: "processing" }, { status: 202 });
  } catch (error) {
    await db.prepare("UPDATE instagram_publish_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND status = 'creating'")
      .bind(error instanceof Error ? error.message.slice(0, 500) : "No se pudo crear el video en Instagram.", jobId, userId)
      .run();
    await db.prepare("DELETE FROM instagram_media_grants WHERE token_hash = ? AND user_id = ?").bind(tokenHash, userId).run();
    return fail(error instanceof Error ? error.message : "No se pudo crear el video en Instagram.", 502);
  }
}

// A job that never moved on is closed so it cannot block a retry (or hide a possible duplicate).
async function closeStaleJob(job: PublishJobRow) {
  const outcome = staleOutcome(job.status as "creating" | "publishing");
  const db = getDb();
  const [changed] = await db.batch([
    db.prepare(`UPDATE instagram_publish_jobs SET status = ?, error = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ? AND status = ?`).bind(outcome.status, outcome.message, job.id, job.user_id, job.status),
    db.prepare(`DELETE FROM instagram_media_grants WHERE job_id = ? AND user_id = ? AND EXISTS (
      SELECT 1 FROM instagram_publish_jobs WHERE id = ? AND user_id = ? AND status = ?
    )`).bind(job.id, job.user_id, job.id, job.user_id, outcome.status),
  ]);
  return changed.meta.changes ? Response.json({ jobId: job.id, status: outcome.status, error: outcome.message }) : null;
}

async function finishPublish(userId: string, job: PublishJobRow, token: string) {
  const db = getDb();
  const lock = await db.prepare("UPDATE instagram_publish_jobs SET status = 'publishing', updated_at = datetime('now') WHERE id = ? AND user_id = ? AND status = 'processing'")
    .bind(job.id, userId)
    .run();
  if (!lock.meta.changes) return Response.json({ jobId: job.id, status: "publishing" }, { status: 202 });
  try {
    const published = await instagramRequest<{ id?: string }>(
      job.external_account_id + "/media_publish",
      token,
      { method: "POST", body: new URLSearchParams({ creation_id: job.container_id! }) },
    );
    if (!published.id) throw new Error("Instagram no devolvió el identificador publicado.");
    await db.batch([
      db.prepare("UPDATE instagram_publish_jobs SET status = 'published', media_id = ?, error = NULL, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
        .bind(published.id, job.id, userId),
      db.prepare("UPDATE content_items SET state = 'publicada', scheduled_at = NULL, updated_at = datetime('now') WHERE id = ? AND user_id = ?")
        .bind(job.content_id, userId),
      db.prepare("DELETE FROM instagram_media_grants WHERE job_id = ? AND user_id = ?").bind(job.id, userId),
    ]);
    return Response.json({ jobId: job.id, status: "published", mediaId: published.id });
  } catch {
    const message = staleOutcome("publishing").message;
    await db.prepare("UPDATE instagram_publish_jobs SET status = 'needs_review', error = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND status = 'publishing'")
      .bind(message, job.id, userId)
      .run();
    await db.prepare("DELETE FROM instagram_media_grants WHERE job_id = ? AND user_id = ?").bind(job.id, userId).run();
    return Response.json({ jobId: job.id, status: "needs_review", error: message }, { status: 502 });
  }
}

async function checkPublish(userId: string, jobId: string) {
  const db = getDb();
  const job = await db.prepare("SELECT j.id, j.user_id, j.content_id, j.account_id, j.status, j.container_id, j.media_id, j.error, j.updated_at, a.external_account_id, a.token_ciphertext, a.token_iv FROM instagram_publish_jobs j JOIN social_accounts a ON a.id = j.account_id WHERE j.id = ? AND j.user_id = ? AND a.user_id = ?")
    .bind(jobId, userId, userId)
    .first<PublishJobRow>();
  if (!job) return fail("No se encontró la publicación.", 404);
  if (["published", "failed", "needs_review"].includes(job.status)) {
    return Response.json({ jobId: job.id, status: job.status, mediaId: job.media_id, error: job.error });
  }
  if (job.status === "creating" || job.status === "publishing") {
    if (isStale(job.updated_at)) {
      const closed = await closeStaleJob(job);
      if (closed) return closed;
    }
    return Response.json({ jobId: job.id, status: job.status }, { status: 202 });
  }
  if (!job.container_id) return Response.json({ jobId: job.id, status: job.status }, { status: 202 });

  let token: string;
  try { token = await decryptInstagramToken(job.token_ciphertext, job.token_iv); }
  catch { return fail("No se pudo descifrar el token de Instagram. Vuelve a conectar la cuenta.", 409); }

  let container: { status_code?: string; status?: string };
  try {
    container = await instagramRequest<{ status_code?: string; status?: string }>(job.container_id + "?fields=status_code,status", token);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "No se pudo consultar Instagram.", 502);
  }
  const containerStatus = container.status_code?.toUpperCase();
  if (containerStatus === "ERROR" || containerStatus === "EXPIRED") {
    const message = container.status || "Instagram no pudo procesar el video.";
    await db.prepare("UPDATE instagram_publish_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ? AND status = 'processing'")
      .bind(message.slice(0, 500), job.id, userId)
      .run();
    await db.prepare("DELETE FROM instagram_media_grants WHERE job_id = ? AND user_id = ?").bind(job.id, userId).run();
    return Response.json({ jobId: job.id, status: "failed", error: message });
  }
  if (containerStatus !== "FINISHED") {
    return Response.json({ jobId: job.id, status: "processing", detail: container.status ?? "Instagram está procesando el video." }, { status: 202 });
  }
  return finishPublish(userId, job, token);
}

async function requestBody(request: Request) {
  try { return await request.json() as Record<string, unknown>; } catch { return null; }
}

export const handleInstagramPublishRequest = createServerOnlyFn(async (request: Request, userId: string) => {
  let config: InstagramConfig;
  try { config = instagramConfig(new URL(request.url).origin); } catch (error) { return fail(error instanceof Error ? error.message : "Instagram no está configurado.", 503); }
  const input = await requestBody(request);
  if (input?.action === "start") {
    if (typeof input.contentId !== "string" || typeof input.accountId !== "string") return fail("Elige una pieza y una cuenta.");
    return startPublish(userId, { contentId: input.contentId, accountId: input.accountId }, config);
  }
  if (input?.action === "check" && typeof input.jobId === "string") return checkPublish(userId, input.jobId);
  return fail("Acción de publicación desconocida.");
});
