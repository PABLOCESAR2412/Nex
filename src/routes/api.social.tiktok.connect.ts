import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { getCurrentSession } from "../lib/auth";
import { ownedBrandId } from "../lib/brands";
import { getDb } from "../lib/db";
import { isTikTokConfigured } from "../lib/tiktok";
import { beginTikTokAuthorization } from "../lib/tiktok-workflow";

const brandIdSchema = z.string().min(1).max(64);

export const Route = createFileRoute("/api/social/tiktok/connect")({
  server: { handlers: { GET: async ({ request }) => {
    const session = await getCurrentSession();
    if (!session || session.passwordChangeRequired) return Response.redirect(new URL(session ? "/password" : "/login?next=/cuentas", request.url), 302);
    const requestUrl = new URL(request.url);
    const origin = requestUrl.origin;
    if (!isTikTokConfigured()) return Response.redirect(new URL("/cuentas?tiktok=config", origin), 302);
    try {
      const parsedBrand = brandIdSchema.safeParse(requestUrl.searchParams.get("brand"));
      let brandId: string | null = null;
      if (parsedBrand.success) {
        try { brandId = await ownedBrandId(getDb(), session.userId, parsedBrand.data); }
        catch { brandId = null; }
      }
      return Response.redirect(await beginTikTokAuthorization(session.userId, origin, brandId), 302);
    } catch {
      return Response.redirect(new URL("/cuentas?tiktok=error", origin), 302);
    }
  } } },
});
