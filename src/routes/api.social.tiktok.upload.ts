import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { guardPublishRequest } from "../lib/brands";
import { recordPublishActivity } from "../lib/social-publish";
import { handleTikTokUploadRequest } from "../lib/tiktok-workflow";

export const Route = createFileRoute("/api/social/tiktok/upload")({
  server: { handlers: { POST: async ({ request }) => {
    const session = await getCurrentSession();
    if (!session || session.passwordChangeRequired) return Response.json({ error: "Inicia sesión para enviar videos a TikTok." }, { status: 401 });
    const payload = await request.clone().json().catch(() => null) as { action?: unknown; contentId?: unknown } | null;
    const blocked = await guardPublishRequest(request, session.userId);
    const response = blocked ?? await handleTikTokUploadRequest(request, session.userId);
    if (payload?.action === "start" && typeof payload.contentId === "string") {
      const data = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
      await recordPublishActivity(session.userId, request.url, { platform: "tiktok", provider: "nex" }, payload.contentId, {
        ok: response.ok,
        httpStatus: response.status,
        data,
      });
    }
    return response;
  } } },
});
