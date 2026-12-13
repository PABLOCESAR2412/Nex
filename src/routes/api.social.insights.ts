import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { getSocialAccountInsights } from "../lib/social-insights";

export const Route = createFileRoute("/api/social/insights")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await getCurrentSession();
        if (!session || session.passwordChangeRequired) {
          return Response.json({ ok: false, error: "No autorizado." }, { status: 401, headers: { "cache-control": "no-store" } });
        }

        const accountId = new URL(request.url).searchParams.get("accountId")?.trim();
        if (!accountId || accountId.length > 64) {
          return Response.json({ ok: false, error: "Falta el identificador de la cuenta." }, { status: 400, headers: { "cache-control": "no-store" } });
        }

        const result = await getSocialAccountInsights(session.userId, accountId);
        return Response.json(result, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
