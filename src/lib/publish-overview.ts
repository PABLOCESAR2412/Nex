import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "./auth";
import { getDb } from "./db";

export type PublishJobSummary = {
  id: string;
  platform: "instagram" | "tiktok";
  provider: "nex" | "buffer";
  content_id: string;
  title: string;
  status: string;
  error: string | null;
  at: string;
};

export type PublishedMetrics = {
  content_id: string;
  title: string;
  permalink: string | null;
  like_count: number | null;
  comments_count: number | null;
  metrics_updated_at: string | null;
};

export type PublishOverview = {
  attention: PublishJobSummary[];
  awaiting: PublishJobSummary[];
  metrics: PublishedMetrics[];
};

const jobsUnion = `
  SELECT j.id, 'instagram' AS platform, 'nex' AS provider, j.content_id, j.status, j.error, j.updated_at AS at
    FROM instagram_publish_jobs j WHERE j.user_id = ?1 AND j.status IN (?2) AND j.updated_at >= ?3
  UNION ALL
  SELECT j.id, 'tiktok', 'nex', j.content_id, j.status, j.error, j.created_at
    FROM tiktok_upload_jobs j WHERE j.user_id = ?1 AND j.status IN (?2) AND j.created_at >= ?3
  UNION ALL
  SELECT j.id, lower(a.platform), 'buffer', j.content_id, j.status, COALESCE(j.error, j.detail), j.created_at
    FROM buffer_publish_jobs j JOIN social_accounts a ON a.id = j.account_id AND a.user_id = j.user_id
    WHERE j.user_id = ?1 AND j.status IN (?2) AND j.created_at >= ?3`;

// SQLite cannot bind a list, so every status set is spelled out (they are fixed constants, never user input).
function jobsQuery(statuses: string[]) {
  const list = statuses.map((status) => `'${status}'`).join(", ");
  return `SELECT u.id, u.platform, u.provider, u.content_id, c.title, u.status, u.error, u.at
    FROM (${jobsUnion.replaceAll("(?2)", `(${list})`)}) u JOIN content_items c ON c.id = u.content_id AND c.user_id = ?1
    ORDER BY u.at DESC LIMIT 20`;
}

// What needs a person (failed or unconfirmed sends, TikTok/Buffer drafts) plus the latest Instagram numbers.
export const getPublishOverviewFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<PublishOverview> => {
    const db = getDb();
    const userId = context.session.userId;
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const [attention, awaiting, metrics] = await Promise.all([
      db.prepare(jobsQuery(["failed", "needs_review"])).bind(userId, since).all<PublishJobSummary>(),
      db.prepare(jobsQuery(["awaiting_user"])).bind(userId, since).all<PublishJobSummary>(),
      db.prepare(`SELECT j.content_id, c.title, j.permalink, j.like_count, j.comments_count, j.metrics_updated_at
          FROM instagram_publish_jobs j JOIN content_items c ON c.id = j.content_id AND c.user_id = j.user_id
          WHERE j.user_id = ? AND j.status = 'published' AND j.metrics_updated_at IS NOT NULL
          ORDER BY j.updated_at DESC LIMIT 5`).bind(userId).all<PublishedMetrics>(),
    ]);
    return { attention: attention.results ?? [], awaiting: awaiting.results ?? [], metrics: metrics.results ?? [] };
  });
