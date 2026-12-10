import { getDb, getRuntimeEnv } from "./db";
import { decryptInstagramToken, instagramRequest } from "./instagram";
import { needsAttention, type SocialPlatformKey, type SocialProvider } from "./publish-state";
import { refreshExpiringInstagramTokens, verifyStaleAccounts } from "./social-health";
import { callPublishHandler, type PublishCallResult, type PublishTarget } from "./social-publish";

// Work done on every Cron Trigger tick (see wrangler.jsonc `triggers.crons`):
//   1. publish the pieces that were scheduled with an account and are now due,
//   2. keep checking jobs that are still in flight, even if nobody has Nex open,
//   3. refresh Instagram metrics,
//   4. delete expired sessions and temporary grants.

const BATCH_SIZE = 5;
const CLAIM_LEASE_MS = 4 * 60_000;
const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;
const POLL_ATTEMPTS = 6;
const POLL_INTERVAL_MS = 10_000;
const ORPHAN_LIMIT = 20;
const METRICS_LIMIT = 10;

type Due = { id: string; user_id: string; publish_account_id: string; title: string; scheduled_at: string };
type Account = { id: string; platform: "Instagram" | "TikTok"; provider: SocialProvider };
type Outcome =
  | { kind: "done" }
  | { kind: "awaiting"; detail: string | null }
  | { kind: "failed"; error: string }
  | { kind: "pending"; jobId: string | null };

export type ScheduledSummary = {
  published: number;
  waiting: number;
  failed: number;
  checked: number;
  metrics: number;
  tokens: number;
  verified: number;
};
export type ScheduledOptions = { now?: () => number; sleep?: (ms: number) => Promise<void> };

const iso = (time: number) => new Date(time).toISOString();
const datePrefix = (time: number) => iso(time).slice(0, 10);

function log(level: "info" | "warn" | "error", event: string, data: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ event, ...data }));
}

function appOrigin(): string | null {
  const value = getRuntimeEnv().PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (!value) return null;
  try { return new URL(value).origin; } catch { return null; }
}

const targetOf = (account: { platform: string; provider: SocialProvider }): PublishTarget => ({
  platform: account.platform.toLowerCase() as SocialPlatformKey,
  provider: account.provider,
});

function interpret(call: PublishCallResult, phase: "start" | "check"): Outcome {
  const data = call.data;
  const status = data?.status;
  if (status === "published") return { kind: "done" };
  if (status === "awaiting_user") return { kind: "awaiting", detail: typeof data?.detail === "string" ? data.detail : null };
  if (status === "failed" || status === "needs_review") {
    return { kind: "failed", error: data?.error || "La red social no confirmó la publicación. Revisa la cuenta antes de repetirla." };
  }
  if (status) return { kind: "pending", jobId: data?.jobId ?? null };
  // No status: a refused request. While checking, provider outages are transient and retried on the next tick.
  if (phase === "check") return { kind: "pending", jobId: null };
  return { kind: "failed", error: data?.error || `Nex no pudo iniciar la publicación (HTTP ${call.httpStatus}).` };
}

async function claimDue(now: number): Promise<Due[]> {
  const { results } = await getDb().prepare(`UPDATE content_items SET schedule_status = 'running', schedule_claimed_at = ?
      WHERE id IN (
        SELECT id FROM content_items
        WHERE state = 'programada' AND publish_account_id IS NOT NULL AND scheduled_at <= ?
          AND (schedule_status IS NULL OR schedule_status = 'pending'
               OR (schedule_status = 'running' AND (schedule_claimed_at IS NULL OR schedule_claimed_at <= ?)))
        ORDER BY scheduled_at LIMIT ?)
      RETURNING id, user_id, publish_account_id, title, scheduled_at`)
    .bind(iso(now), iso(now), iso(now - CLAIM_LEASE_MS), BATCH_SIZE)
    .all<Due>();
  return results ?? [];
}

// Only touches the piece while it is still scheduled for the same account, so a change made meanwhile is not overwritten.
async function settle(due: Due, status: "done" | "awaiting_user" | "failed", message: string | null) {
  await getDb().prepare("UPDATE content_items SET schedule_status = ?, schedule_error = ?, schedule_claimed_at = NULL WHERE id = ? AND user_id = ? AND publish_account_id = ?")
    .bind(status, message, due.id, due.user_id, due.publish_account_id).run();
}

async function publishDue(due: Due, origin: string | null, options: Required<ScheduledOptions>): Promise<"published" | "waiting" | "failed" | "pending"> {
  const db = getDb();
  const account = await db.prepare("SELECT id, platform, provider FROM social_accounts WHERE id = ? AND user_id = ? AND status = 'conectada'")
    .bind(due.publish_account_id, due.user_id).first<Account>();
  const fail = async (error: string) => {
    log("error", "scheduled_publish_failed", { contentId: due.id, title: due.title, error });
    await settle(due, "failed", error);
    return "failed" as const;
  };
  if (!account) return fail("La cuenta de destino ya no está conectada. Vuelve a conectarla y programa la pieza otra vez.");
  if (!origin) return fail("Configura PUBLIC_APP_URL para publicar automáticamente.");

  const target = targetOf(account);
  const url = `${origin}/api/social/${target.platform}/publish`;
  let call = await callPublishHandler(url, due.user_id, target, { action: "start", contentId: due.id, accountId: account.id });
  let outcome = interpret(call, "start");
  for (let attempt = 0; attempt < POLL_ATTEMPTS && outcome.kind === "pending"; attempt++) {
    const jobId = outcome.jobId ?? (call.data?.jobId ?? null);
    if (!jobId) break;
    await options.sleep(POLL_INTERVAL_MS);
    call = await callPublishHandler(url, due.user_id, target, { action: "check", jobId });
    const next = interpret(call, "check");
    outcome = next.kind === "pending" ? { kind: "pending", jobId } : next;
  }

  if (outcome.kind === "done") { await settle(due, "done", null); log("info", "scheduled_publish_done", { contentId: due.id, platform: target.platform }); return "published"; }
  if (outcome.kind === "awaiting") { await settle(due, "awaiting_user", outcome.detail); return "waiting"; }
  if (outcome.kind === "failed") return fail(outcome.error);
  if (options.now() - Date.parse(due.scheduled_at) > GIVE_UP_AFTER_MS) return fail("La red social no terminó de procesar el video en 24 horas. Revisa la cuenta antes de volver a intentarlo.");
  return "pending";
}

type OrphanJob = { id: string; user_id: string; platform: SocialPlatformKey; provider: SocialProvider; status: string };

async function listInFlightJobs(now: number): Promise<OrphanJob[]> {
  const db = getDb();
  const since = datePrefix(now - 7 * 24 * 60 * 60_000);
  const [instagram, tiktok, buffer] = await Promise.all([
    db.prepare("SELECT id, user_id, status FROM instagram_publish_jobs WHERE status IN ('creating', 'processing', 'publishing') AND updated_at >= ? LIMIT ?")
      .bind(datePrefix(now - 24 * 60 * 60_000), ORPHAN_LIMIT).all<{ id: string; user_id: string; status: string }>(),
    db.prepare("SELECT id, user_id, status FROM tiktok_upload_jobs WHERE status IN ('creating', 'processing', 'awaiting_user') AND created_at >= ? LIMIT ?")
      .bind(since, ORPHAN_LIMIT).all<{ id: string; user_id: string; status: string }>(),
    db.prepare(`SELECT j.id, j.user_id, j.status, lower(a.platform) AS platform FROM buffer_publish_jobs j JOIN social_accounts a ON a.id = j.account_id AND a.user_id = j.user_id
        WHERE j.status IN ('creating', 'processing', 'awaiting_user') AND j.created_at >= ? LIMIT ?`)
      .bind(since, ORPHAN_LIMIT).all<{ id: string; user_id: string; status: string; platform: SocialPlatformKey }>(),
  ]);
  return [
    ...(instagram.results ?? []).map((job) => ({ ...job, platform: "instagram" as const, provider: "nex" as const })),
    ...(tiktok.results ?? []).map((job) => ({ ...job, platform: "tiktok" as const, provider: "nex" as const })),
    ...(buffer.results ?? []).map((job) => ({ ...job, provider: "buffer" as const })),
  ];
}

// Jobs keep moving even when nobody keeps the library open; problems are logged for the Workers observability alerts.
async function advanceInFlightJobs(origin: string | null, now: number): Promise<number> {
  if (!origin) return 0;
  let checked = 0;
  for (const job of await listInFlightJobs(now)) {
    try {
      const call = await callPublishHandler(`${origin}/api/social/${job.platform}/publish`, job.user_id, job, { action: "check", jobId: job.id });
      checked++;
      const status = call.data?.status;
      if (status && status !== job.status && needsAttention(status)) {
        log("error", "publish_needs_attention", { jobId: job.id, platform: job.platform, provider: job.provider, status, error: call.data?.error });
      }
    } catch (error) {
      log("warn", "publish_check_failed", { jobId: job.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return checked;
}

async function refreshInstagramMetrics(): Promise<number> {
  const db = getDb();
  const { results } = await db.prepare(`SELECT j.id, j.media_id, a.token_ciphertext, a.token_iv
      FROM instagram_publish_jobs j JOIN social_accounts a ON a.id = j.account_id AND a.user_id = j.user_id
      WHERE j.status = 'published' AND j.media_id IS NOT NULL AND a.status = 'conectada' AND a.token_ciphertext IS NOT NULL AND a.token_iv IS NOT NULL
        AND j.updated_at > datetime('now', '-30 days')
        AND (j.metrics_updated_at IS NULL OR j.metrics_updated_at < datetime('now', '-6 hours'))
      LIMIT ?`).bind(METRICS_LIMIT).all<{ id: string; media_id: string; token_ciphertext: string; token_iv: string }>();
  let refreshed = 0;
  for (const job of results ?? []) {
    try {
      const token = await decryptInstagramToken(job.token_ciphertext, job.token_iv);
      const media = await instagramRequest<{ like_count?: number; comments_count?: number; permalink?: string }>(
        `${job.media_id}?fields=like_count,comments_count,permalink`, token);
      await db.prepare("UPDATE instagram_publish_jobs SET like_count = ?, comments_count = ?, permalink = COALESCE(?, permalink), metrics_updated_at = datetime('now') WHERE id = ?")
        .bind(media.like_count ?? null, media.comments_count ?? null, media.permalink ?? null, job.id).run();
      refreshed++;
    } catch (error) {
      // Try again in six hours instead of asking Instagram on every tick.
      await db.prepare("UPDATE instagram_publish_jobs SET metrics_updated_at = datetime('now') WHERE id = ?").bind(job.id).run();
      log("warn", "instagram_metrics_failed", { jobId: job.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return refreshed;
}

async function cleanupExpired(now: number) {
  const db = getDb();
  const at = iso(now);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM instagram_oauth_states WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM tiktok_oauth_states WHERE expires_at <= ?").bind(at),
    db.prepare("DELETE FROM instagram_media_grants WHERE expires_at <= ?").bind(at),
  ]);
}

export async function runScheduledTasks(input: ScheduledOptions = {}): Promise<ScheduledSummary> {
  const options: Required<ScheduledOptions> = {
    now: input.now ?? Date.now,
    sleep: input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
  };
  const summary: ScheduledSummary = { published: 0, waiting: 0, failed: 0, checked: 0, metrics: 0, tokens: 0, verified: 0 };
  const origin = appOrigin();
  const guard = async (stage: string, work: () => Promise<void>) => {
    try { await work(); } catch (error) { log("error", "scheduled_stage_failed", { stage, error: error instanceof Error ? error.message : String(error) }); }
  };

  await guard("publish_due", async () => {
    const due = await claimDue(options.now());
    for (const item of due) {
      try {
        const result = await publishDue(item, origin, options);
        if (result === "published") summary.published++;
        else if (result === "waiting") summary.waiting++;
        else if (result === "failed") summary.failed++;
      } catch (error) {
        log("error", "scheduled_publish_crashed", { contentId: item.id, error: error instanceof Error ? error.message : String(error) });
      }
    }
  });
  await guard("advance_jobs", async () => { summary.checked = await advanceInFlightJobs(origin, options.now()); });
  await guard("metrics", async () => { summary.metrics = await refreshInstagramMetrics(); });
  await guard("refresh_tokens", async () => { summary.tokens = await refreshExpiringInstagramTokens(10, options.now()); });
  await guard("verify_accounts", async () => { summary.verified = await verifyStaleAccounts(5, options.now()); });
  await guard("cleanup", () => cleanupExpired(options.now()));
  log("info", "scheduled_tick", summary);
  return summary;
}
