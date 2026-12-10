import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { getCurrentSession } from "../lib/auth";
import { getDb } from "../lib/db";
import { instagramConfig, randomSecret, sha256Hex } from "../lib/instagram";

const brandIdSchema = z.string().min(1).max(64);

export const Route = createFileRoute("/api/social/instagram/connect")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const session = await getCurrentSession();
        if (!session) return Response.redirect(new URL("/login?next=/cuentas", request.url), 302);
        if (session.passwordChangeRequired) return Response.redirect(new URL("/password", request.url), 302);

        try {
          const requestUrl = new URL(request.url);
          const config = instagramConfig(requestUrl.origin);
          const state = randomSecret();
          const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
          const db = getDb();
          const parsedBrand = brandIdSchema.safeParse(requestUrl.searchParams.get("brand"));
          let brandId: string | null = null;
          if (parsedBrand.success) {
            try {
              const { ownedBrandId } = await import("../lib/brands");
              brandId = await ownedBrandId(db, session.userId, parsedBrand.data);
            } catch { brandId = null; }
          }
          await db.prepare("DELETE FROM instagram_oauth_states WHERE expires_at <= ?").bind(new Date().toISOString()).run();
          await db.prepare("INSERT INTO instagram_oauth_states (state_hash, user_id, expires_at, brand_id) VALUES (?, ?, ?, ?)")
            .bind(await sha256Hex(state), session.userId, expiresAt, brandId)
            .run();

          const reconnect = requestUrl.searchParams.get("reconnect") === "1" || requestUrl.searchParams.get("reauth") === "0";
          const authorization = new URL("https://www.instagram.com/oauth/authorize");
          authorization.searchParams.set("client_id", config.appId);
          authorization.searchParams.set("redirect_uri", config.redirectUri);
          authorization.searchParams.set("response_type", "code");
          if (!reconnect) authorization.searchParams.set("force_reauth", "true");
          authorization.searchParams.set("scope", "instagram_business_basic,instagram_business_content_publish");
          authorization.searchParams.set("state", state);
          return Response.redirect(authorization.toString(), 302);
        } catch (error) {
          const status = error instanceof Error && /requiere configurar|debe tener al menos|debe ser solo el origen|debe usar HTTPS/.test(error.message) ? "config" : "error";
          return Response.redirect(new URL("/cuentas?instagram=" + status, request.url), 302);
        }
      },
    },
  },
});
