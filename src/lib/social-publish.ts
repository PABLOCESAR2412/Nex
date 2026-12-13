import { recordActivity } from "./activity";
import { brandTargetError } from "./brands";
import { handleBufferPublishRequest } from "./buffer-workflow";
import { getDb } from "./db";
import { handleInstagramPublishRequest } from "./instagram-workflow";
import type { SocialPlatformKey, SocialProvider } from "./publish-state";
import { handleTikTokUploadRequest } from "./tiktok-workflow";

export type PublishTarget = { platform: SocialPlatformKey; provider: SocialProvider };
export type PublishPayload = { action: "start"; contentId: string; accountId: string } | { action: "check"; jobId: string };
export type PublishCallResult = { ok: boolean; httpStatus: number; data: ({ status?: string; error?: string; jobId?: string; detail?: string } & Record<string, unknown>) | null };

export async function recordPublishActivity(
  userId: string,
  url: string,
  target: PublishTarget,
  contentId: string,
  result: PublishCallResult,
) {
  let path = `/api/social/${target.platform}/publish`;
  try { path = new URL(url).pathname; } catch {}
  const status = result.data?.status ?? (result.ok ? "ok" : "error");
  await recordActivity(getDb(), {
    code: "SOCIAL_PUBLISH_START",
    userId,
    method: "POST",
    path,
    summary: `Envió pieza ${contentId} a ${target.platform} (${target.provider}) → ${status}`,
    response: {
      ok: result.ok,
      httpStatus: result.httpStatus,
      status: result.data?.status ?? null,
      jobId: result.data?.jobId ?? null,
      error: result.data?.error ?? null,
    },
  });
}

// Every provider workflow takes a JSON request and a user id. This is the single place that picks the right one,
// shared by the web API, the MCP tools and the scheduled task.
export async function callPublishHandler(url: string, userId: string, target: PublishTarget, payload: PublishPayload): Promise<PublishCallResult> {
  if (payload.action === "start") {
    const error = await brandTargetError(getDb(), userId, payload.contentId, payload.accountId);
    if (error) return { ok: false, httpStatus: 409, data: { error } };
  }
  const handler = target.provider === "buffer" ? handleBufferPublishRequest
    : target.platform === "instagram" ? handleInstagramPublishRequest : handleTikTokUploadRequest;
  const response = await handler(new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(target.provider === "buffer" ? { ...payload, platform: target.platform } : payload),
  }), userId);
  if (!response) return { ok: false, httpStatus: 500, data: null };
  const data = await response.json().catch(() => null) as PublishCallResult["data"];
  return { ok: response.ok, httpStatus: response.status, data };
}
