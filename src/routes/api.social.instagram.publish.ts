import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { guardPublishRequest } from "../lib/brands";
import { handleInstagramPublishRequest } from "../lib/instagram-workflow";
import { getMcpUserId } from "../lib/mcp";

export const Route = createFileRoute("/api/social/instagram/publish")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const session = await getCurrentSession();
        if (session?.passwordChangeRequired) return Response.json({ error: "Cambia la contraseña antes de publicar." }, { status: 403 });
        const userId = session?.userId ?? await getMcpUserId(request);
        if (!userId) return Response.json({ error: "Conecta una sesión o una clave MCP válida para publicar." }, { status: 401 });
        const blocked = await guardPublishRequest(request, userId);
        if (blocked) return blocked;
        return handleInstagramPublishRequest(request, userId);
      },
    },
  },
});
