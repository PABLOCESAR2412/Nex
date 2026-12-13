import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { guardPublishRequest } from "../lib/brands";
import { handleBufferPublishRequest } from "../lib/buffer-workflow";
import { recordPublishActivity } from "../lib/social-publish";

export const Route = createFileRoute("/api/social/buffer/publish")({
  server: { handlers: { POST: async ({ request }) => {
    if (request.headers.get("Origin") !== new URL(request.url).origin) return Response.json({ error: "Origen no permitido." }, { status: 403 });
    const session = await getCurrentSession();
    if (!session || session.passwordChangeRequired) return Response.json({ error: "Inicia sesión para enviar videos a Buffer." }, { status: 401 });
    const payload = await request.clone().json().catch(() => null) as { action?: unknown; contentId?: unknown; platform?: unknown } | null;
    const blocked = await guardPublishRequest(request, session.userId);
    const response = blocked ?? await handleBufferPublishRequest(request, session.userId);
    if (payload?.action === "start" && typeof payload.contentId === "string") {
      const data = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
      const platform = payload.platform === "tiktok" ? "tiktok" : "instagram";
      await recordPublishActivity(session.userId, request.url, { platform, provider: "buffer" }, payload.contentId, {
        ok: response.ok,
        httpStatus: response.status,
        data,
      });
    }
    return response;
  } } },
});
