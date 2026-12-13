import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../lib/auth";
import { recordActivity } from "../lib/activity";
import { TikTokApiError } from "../lib/tiktok";
import { completeTikTokAuthorization } from "../lib/tiktok-workflow";

const safeOAuthError = /^[a-z0-9_]{1,64}$/i;
const safeApiCode = /^[a-z][a-z0-9_]*$/;

export const Route = createFileRoute("/api/social/tiktok/callback")({
  server: { handlers: { GET: async ({ request }) => {
    const url = new URL(request.url);
    const done = (status: string, reason?: string, detail?: string) => {
      const target = new URL("/cuentas", url);
      target.searchParams.set("tiktok", status);
      if (reason) target.searchParams.set("reason", reason);
      if (detail) target.searchParams.set("detail", detail);
      return Response.redirect(target, 302);
    };
    const session = await getCurrentSession();
    if (!session || session.passwordChangeRequired) return done("expired");
    if (url.searchParams.has("error")) {
      const oauthError = url.searchParams.get("error") ?? "";
      if (oauthError === "access_denied") return done("denied");
      const errCode = safeOAuthError.test(oauthError) ? oauthError : undefined;
      console.error(JSON.stringify({
        event: "tiktok_callback_error",
        code: errCode ?? "unknown_oauth_error",
        message: errCode ? `TikTok OAuth error: ${errCode}` : "TikTok OAuth error",
      }));
      return done("error", errCode);
    }
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state || code.length > 1024 || state.length > 128) return done("invalid");
    try {
      const result = await completeTikTokAuthorization(session.userId, url.origin, code, state);
      if (result === "connected" || result === "reconnected") {
        const { getDb } = await import("../lib/db");
        await recordActivity(getDb(), {
          code: "TIKTOK_CONNECT",
          userId: session.userId,
          method: "GET",
          path: "/api/social/tiktok/callback",
          summary: `${result === "reconnected" ? "Reconectó" : "Conectó"} cuenta de TikTok`,
          response: { status: result },
        });
      }
      return done(result);
    } catch (error) {
      console.error(JSON.stringify({
        event: "tiktok_callback_error",
        code: error instanceof TikTokApiError ? error.code : undefined,
        httpStatus: error instanceof TikTokApiError ? error.httpStatus : undefined,
        message: error instanceof Error ? error.message.slice(0, 160) : "unknown",
      }));
      const reason = error instanceof TikTokApiError && safeApiCode.test(error.code)
        ? error.code
        : error instanceof Error && /^[a-z0-9_]{1,40}$/i.test(error.name)
          ? error.name
          : "unexpected_error";
      const detail = error instanceof Error
        ? error.message.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ .,:_()/-]/g, " ").trim().slice(0, 140)
        : "";
      return done("error", reason, detail);
    }
  } } },
});
