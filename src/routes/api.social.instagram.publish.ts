import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { guardPublishRequest } from "../lib/brands";
import { handleInstagramPublishRequest } from "../lib/instagram-workflow";
import { getMcpUserId } from "../lib/mcp";
import { recordPublishActivity } from "../lib/social-publish";

export const Route = createFileRoute("/api/social/instagram/publish")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const session = await getCurrentSession();
        if (session?.passwordChangeRequired) return Response.json({ error: "Cambia la contraseña antes de publicar." }, { status: 403 });
        const userId = session?.userId ?? await getMcpUserId(request);
        if (!userId) return Response.json({ error: "Conecta una sesión o una clave MCP válida para publicar." }, { status: 401 });
        const payload = await request.clone().json().catch(() => null) as { action?: unknown; contentId?: unknown } | null;
        const blocked = await guardPublishRequest(request, userId);
        const response = blocked ?? (await handleInstagramPublishRequest(request, userId)) ?? Response.json({ error: "No se pudo iniciar la publicación." }, { status: 500 });
        if (payload?.action === "start" && typeof payload.contentId === "string") {
          const data = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
          await recordPublishActivity(userId, request.url, { platform: "instagram", provider: "nex" }, payload.contentId, {
            ok: response.ok,
            httpStatus: response.status,
            data,
          });
        }
        return response;
      },
    },
  },
});
