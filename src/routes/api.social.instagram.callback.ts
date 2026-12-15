import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { recordActivity } from "../lib/activity";
import { getDb, getRuntimeEnv, newId } from "../lib/db";
import { encryptInstagramToken, instagramConfig, sha256Hex } from "../lib/instagram";

type TokenResponse = { access_token?: string; user_id?: string | number; expires_in?: number };
type ProfileResponse = { user_id?: string | number; id?: string | number; username?: string; profile_picture_url?: string };
type InstagramEnvelope<T> = T & { data?: T[] };

function resultRedirect(status: string, requestOrigin: string) {
  const base = getRuntimeEnv().PUBLIC_APP_URL?.trim().replace(/\/+$/, "") || requestOrigin;
  if (!base) return new Response("Instagram callback configuration is missing.", { status: 503 });
  return Response.redirect(base + "/cuentas?instagram=" + encodeURIComponent(status), 302);
}

export const Route = createFileRoute("/api/social/instagram/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const requestOrigin = url.origin;
        if (url.searchParams.has("error")) return resultRedirect("denied", requestOrigin);

        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!code || !state) return resultRedirect("invalid", requestOrigin);

        try {
          const session = await getCurrentSession();
          if (!session || session.passwordChangeRequired) {
            console.error(JSON.stringify({ event: "instagram_callback_no_session" }));
            return resultRedirect("expired", requestOrigin);
          }
          const db = getDb();
          const stateRow = await db
            .prepare("DELETE FROM instagram_oauth_states WHERE state_hash = ? AND user_id = ? AND expires_at > ? RETURNING user_id, brand_id")
            .bind(await sha256Hex(state), session.userId, new Date().toISOString())
            .first<{ user_id: string; brand_id?: string | null }>();
          if (!stateRow) return resultRedirect("expired", requestOrigin);

          const config = instagramConfig(requestOrigin);
          const form = new FormData();
          form.set("client_id", config.appId);
          form.set("client_secret", config.appSecret);
          form.set("grant_type", "authorization_code");
          form.set("redirect_uri", config.redirectUri);
          form.set("code", code);

          const shortResponse = await fetch("https://api.instagram.com/oauth/access_token", {
            method: "POST",
            body: form,
            redirect: "manual",
            signal: AbortSignal.timeout(8_000),
          });
          if (shortResponse.type === "opaqueredirect" || (shortResponse.status >= 300 && shortResponse.status < 400)) {
            return resultRedirect("token_error", requestOrigin);
          }
          const payload = await shortResponse.json().catch(() => null) as InstagramEnvelope<TokenResponse> | null;
          const shortToken = payload?.data?.[0] ?? payload;
          if (!shortResponse.ok || !shortToken?.access_token) return resultRedirect("token_error", requestOrigin);

          const exchangeUrl = new URL("https://graph.instagram.com/access_token");
          exchangeUrl.searchParams.set("grant_type", "ig_exchange_token");
          exchangeUrl.searchParams.set("client_secret", config.appSecret);
          exchangeUrl.searchParams.set("access_token", shortToken.access_token);
          const longResponse = await fetch(exchangeUrl, { redirect: "manual", signal: AbortSignal.timeout(8_000) });
          if (longResponse.type === "opaqueredirect" || (longResponse.status >= 300 && longResponse.status < 400)) {
            return resultRedirect("token_error", requestOrigin);
          }
          const longToken = await longResponse.json().catch(() => null) as TokenResponse | null;
          if (!longResponse.ok || !longToken?.access_token) return resultRedirect("token_error", requestOrigin);

          const profileUrl = new URL("https://graph.instagram.com/" + config.graphVersion + "/me");
          profileUrl.searchParams.set("fields", "user_id,username,profile_picture_url");
          const profileResponse = await fetch(profileUrl, {
            headers: { authorization: "Bearer " + longToken.access_token },
            redirect: "manual",
            signal: AbortSignal.timeout(8_000),
          });
          if (profileResponse.type === "opaqueredirect" || (profileResponse.status >= 300 && profileResponse.status < 400)) {
            return resultRedirect("profile_error", requestOrigin);
          }
          const profilePayload = await profileResponse.json().catch(() => null) as InstagramEnvelope<ProfileResponse> | null;
          const profile = profilePayload?.data?.[0] ?? profilePayload;
          const externalId = [profile?.user_id, profile?.id, longToken.user_id, shortToken.user_id].find((id) =>
            typeof id === "string" ? /^\d+$/.test(id) : typeof id === "number" && Number.isSafeInteger(id) && id > 0
          );
          if (!profileResponse.ok || !externalId || !profile?.username) return resultRedirect("profile_error", requestOrigin);

          let brandId: string | null = null;
          if (stateRow.brand_id) {
            try {
              const { ownedBrandId } = await import("../lib/brands");
              brandId = await ownedBrandId(db, stateRow.user_id, stateRow.brand_id);
            } catch { brandId = null; }
          }
          const encrypted = await encryptInstagramToken(longToken.access_token);
          const accountId = newId();
          const now = Date.now();
          const nowIso = new Date(now).toISOString();
          const expiresIn = typeof longToken.expires_in === "number" && longToken.expires_in > 0 ? longToken.expires_in : 60 * 24 * 60 * 60;
          const expiresAt = new Date(now + expiresIn * 1000).toISOString();
          const saveResult = await db.prepare(
            "INSERT INTO social_accounts (id, user_id, platform, handle, status, external_account_id, token_ciphertext, token_iv, token_expires_at, brand_id, last_checked_at, last_error, connected_at, updated_at) VALUES (?, ?, 'Instagram', ?, 'conectada', ?, ?, ?, ?, ?, ?, NULL, datetime('now'), datetime('now')) ON CONFLICT(user_id, platform, external_account_id) WHERE external_account_id IS NOT NULL DO UPDATE SET handle = excluded.handle, status = 'conectada', token_ciphertext = excluded.token_ciphertext, token_iv = excluded.token_iv, token_expires_at = excluded.token_expires_at, brand_id = COALESCE(excluded.brand_id, social_accounts.brand_id), last_error = NULL, last_checked_at = excluded.last_checked_at, connected_at = datetime('now'), updated_at = datetime('now') RETURNING id")
            .bind(accountId, stateRow.user_id, "@" + profile.username, String(externalId), encrypted.ciphertext, encrypted.iv, expiresAt, brandId, nowIso)
            .run<{ id: string }>();
          const returnedId = saveResult?.results?.[0]?.id;
          const safeAvatar = typeof profile.profile_picture_url === "string" && /^https:\/\//i.test(profile.profile_picture_url)
            ? profile.profile_picture_url
            : null;
          if (returnedId && safeAvatar) {
            await db.prepare("UPDATE social_accounts SET avatar_url = ? WHERE id = ? AND user_id = ?")
              .bind(safeAvatar, returnedId, stateRow.user_id)
              .run()
              .catch(() => undefined);
          }
          const status = returnedId && returnedId !== accountId ? "reconnected" : "connected";
          await recordActivity(db, {
            code: "INSTAGRAM_CONNECT",
            userId: stateRow.user_id,
            method: "GET",
            path: "/api/social/instagram/callback",
            summary: `${status === "reconnected" ? "Reconectó" : "Conectó"} Instagram @${profile.username}`,
            response: { status, handle: `@${profile.username}`, brandId },
          });
          return resultRedirect(status, requestOrigin);
        } catch (error) {
          console.error(JSON.stringify({
            event: "instagram_callback_error",
            message: error instanceof Error ? error.message.slice(0, 160) : "unknown",
          }));
          return resultRedirect("error", requestOrigin);
        }
      },
    },
  },
});
