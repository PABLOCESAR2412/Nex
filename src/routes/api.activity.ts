import { createFileRoute } from "@tanstack/react-router";
import { listActivity } from "../lib/activity";
import { getCurrentSession } from "../lib/auth";
import { getDb } from "../lib/db";

export const Route = createFileRoute("/api/activity")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await getCurrentSession();
        if (!session || session.passwordChangeRequired) {
          return Response.json({ error: "No autorizado." }, { status: 401, headers: { "cache-control": "no-store" } });
        }

        const url = new URL(request.url);
        const rawLimit = Number(url.searchParams.get("limit"));
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.trunc(rawLimit)) : 50;
        const items = await listActivity(getDb(), session, limit);

        return Response.json(
          { ok: true, items },
          { headers: { "cache-control": "no-store" } },
        );
      },
    },
  },
});
