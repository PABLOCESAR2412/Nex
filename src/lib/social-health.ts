import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "./auth";
import { recordActivity } from "./activity";
import { ownedBrandId } from "./brands";
import { BufferApiError, getBufferChannels } from "./buffer";
import { getDb, getRuntimeEnv } from "./db";
import { decryptInstagramToken, encryptInstagramToken, InstagramApiError, instagramRequest } from "./instagram";
import type { SocialAccountSummary } from "./social";
import { getTikTokProfile, TikTokApiError } from "./tiktok";
import { findTikTokAccount, tikTokAccessToken } from "./tiktok-workflow";

const DAY_MS = 24 * 60 * 60_000;
const INSTAGRAM_REFRESH_WINDOW_MS = 15 * DAY_MS;
const INSTAGRAM_DEFAULT_EXPIRES_IN = 60 * 24 * 60 * 60;
const STALE_AFTER_MS = DAY_MS;
const MAX_BATCH_VERIFY = 20;

const accountIdSchema = z.string().min(1).max(64);

export type VerifiedSocialAccount = {
  id: string;
  status: string;
  handle: string;
  avatar_url?: string | null;
  last_checked_at: string | null;
  last_error: string | null;
};

type AccountHealthRow = {
  id: string;
  user_id: string;
  platform: "Instagram" | "TikTok";
  provider: "nex" | "buffer";
  handle: string;
  status: string;
  external_account_id: string | null;
  buffer_organization_id: string | null;
  token_ciphertext: string | null;
  token_iv: string | null;
  token_expires_at: string | null;
  connected_at: string | null;
  updated_at: string;
  last_checked_at: string | null;
  last_error: string | null;
};

type InstagramTokenRow = {
  id: string;
  user_id: string;
  token_ciphertext: string;
  token_iv: string;
};

class TransientHealthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransientHealthError";
  }
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

function isTransientError(error: unknown): boolean {
  if (error instanceof TransientHealthError) return true;
  if (error instanceof InstagramApiError) return error.isTransient;
  if (error instanceof BufferApiError) {
    return error.code === "unavailable" || error.code === "rate_limit" || error.code === "unknown";
  }
  if (error instanceof TikTokApiError) {
    return error.code === "rate_limit_exceeded"
      || error.httpStatus >= 500
      || (error.code === "invalid_response" && error.httpStatus === 0);
  }
  if (error instanceof TypeError) return true;
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "TimeoutError" || error.name === "AbortError";
  }
  if (error instanceof Error) {
    return error.name === "TimeoutError"
      || error.name === "AbortError"
      || /timeout|timed out|network|fetch failed|econn|enotfound|etimedout|se está actualizando/i.test(error.message);
  }
  return false;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message.trim() : fallback;
}

export function shouldRefreshInstagramToken(
  expiresAt: string | null | undefined,
  connectedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  const expiresMs = parseTimestamp(expiresAt);
  const connectedMs = parseTimestamp(connectedAt);
  if (expiresMs === null || connectedMs === null) return false;
  if (expiresMs <= now) return false;
  if (expiresMs - now > INSTAGRAM_REFRESH_WINDOW_MS) return false;
  return now - connectedMs >= DAY_MS;
}

export function describeHealth(
  account: Pick<SocialAccountSummary, "status" | "provider" | "platform" | "token_expires_at" | "last_checked_at" | "last_error">,
  now = Date.now(),
): string {
  if (account.status === "desconectada") {
    return "Cuenta desconectada.";
  }

  const expiresMs = account.provider !== "buffer" && account.platform === "Instagram"
    ? parseTimestamp(account.token_expires_at)
    : null;
  const expired = expiresMs !== null && expiresMs <= now;

  if (account.status === "requiere_atencion") {
    return account.last_error
      ? `Requiere atención: ${account.last_error}`
      : "Requiere atención: revisa la conexión de la cuenta.";
  }

  if (expired) {
    return account.last_error
      ? `Autorización vencida: ${account.last_error}`
      : "Autorización vencida. Vuelve a conectar la cuenta.";
  }

  const parts: string[] = [];
  const lastCheckedMs = parseTimestamp(account.last_checked_at);
  if (lastCheckedMs !== null) {
    const elapsed = Math.max(0, now - lastCheckedMs);
    if (elapsed < 60_000) {
      parts.push("Verificada hace un momento");
    } else if (elapsed < 60 * 60_000) {
      parts.push(`Verificada hace ${Math.floor(elapsed / 60_000)} min`);
    } else if (elapsed < DAY_MS) {
      parts.push(`Verificada hace ${Math.floor(elapsed / (60 * 60_000))} h`);
    } else {
      const days = Math.floor(elapsed / DAY_MS);
      parts.push(`Verificada hace ${days} ${days === 1 ? "día" : "días"}`);
    }
  } else {
    parts.push("Sin verificar aún");
  }

  if (expiresMs !== null && expiresMs - now <= INSTAGRAM_REFRESH_WINDOW_MS) {
    const remaining = expiresMs - now;
    if (remaining < DAY_MS) {
      parts.push("Vence hoy");
    } else {
      const daysLeft = Math.ceil(remaining / DAY_MS);
      parts.push(`Vence en ${daysLeft} ${daysLeft === 1 ? "día" : "días"}`);
    }
  }

  if (account.last_error) {
    parts.push(`Último aviso: ${account.last_error}`);
  }

  return parts.join(" · ");
}

export const refreshInstagramToken = createServerOnlyFn(
  async (account: InstagramTokenRow, now = Date.now()): Promise<{ token: string; expiresAt: string }> => {
    const currentToken = await decryptInstagramToken(account.token_ciphertext, account.token_iv);
    const url = new URL("https://graph.instagram.com/refresh_access_token");
    url.searchParams.set("grant_type", "ig_refresh_token");
    url.searchParams.set("access_token", currentToken);

    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    const payload = await response.json().catch(() => null) as {
      access_token?: string;
      expires_in?: number;
      error?: { message?: string };
    } | null;

    if (!response.ok || payload?.error || !payload?.access_token) {
      const message = payload?.error?.message || "Instagram no pudo renovar el token.";
      if (response.status >= 500 || response.status === 429) {
        throw new TransientHealthError(message);
      }
      throw new Error(message);
    }

    const expiresIn = typeof payload.expires_in === "number" && payload.expires_in > 0
      ? payload.expires_in
      : INSTAGRAM_DEFAULT_EXPIRES_IN;
    const expiresAt = new Date(now + expiresIn * 1000).toISOString();
    const encrypted = await encryptInstagramToken(payload.access_token);

    await getDb()
      .prepare(`UPDATE social_accounts
        SET token_ciphertext = ?, token_iv = ?, token_expires_at = ?, updated_at = datetime('now')
        WHERE id = ? AND user_id = ?`)
      .bind(encrypted.ciphertext, encrypted.iv, expiresAt, account.id, account.user_id)
      .run();

    return { token: payload.access_token, expiresAt };
  },
);

export const verifySocialAccount = createServerOnlyFn(
  async (userId: string, accountId: string, now = Date.now()): Promise<VerifiedSocialAccount> => {
    const db = getDb();
    const account = await db
      .prepare(`SELECT id, user_id, platform, provider, handle, status, external_account_id,
          buffer_organization_id, token_ciphertext, token_iv, token_expires_at,
          connected_at, updated_at, last_checked_at, last_error
        FROM social_accounts
        WHERE id = ? AND user_id = ?`)
      .bind(accountId, userId)
      .first<AccountHealthRow>();
    if (!account) throw new Error("No se encontró la cuenta.");

    if (account.status === "desconectada") {
      return {
        id: account.id,
        status: account.status,
        handle: account.handle,
        last_checked_at: account.last_checked_at,
        last_error: account.last_error,
      };
    }

    const nowIso = new Date(now).toISOString();

    const recordSuccess = async (handle: string, avatarUrl?: string | null): Promise<VerifiedSocialAccount> => {
      const safeAvatar = typeof avatarUrl === "string" && /^https:\/\//i.test(avatarUrl) ? avatarUrl : null;
      await db
        .prepare(`UPDATE social_accounts
          SET status = 'conectada', handle = ?, last_checked_at = ?, last_error = NULL, updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`)
        .bind(handle, nowIso, account.id, userId)
        .run();
      if (safeAvatar) {
        await db
          .prepare("UPDATE social_accounts SET avatar_url = ? WHERE id = ? AND user_id = ?")
          .bind(safeAvatar, account.id, userId)
          .run()
          .catch(() => undefined);
      }
      return {
        id: account.id,
        status: "conectada",
        handle,
        ...(safeAvatar ? { avatar_url: safeAvatar } : {}),
        last_checked_at: nowIso,
        last_error: null,
      };
    };

    const recordError = async (error: unknown, fallback: string): Promise<VerifiedSocialAccount> => {
      const message = errorMessage(error, fallback);
      if (isTransientError(error)) {
        await db
          .prepare(`UPDATE social_accounts
            SET last_checked_at = ?, last_error = ?, updated_at = datetime('now')
            WHERE id = ? AND user_id = ?`)
          .bind(nowIso, message, account.id, userId)
          .run();
        return {
          id: account.id,
          status: account.status,
          handle: account.handle,
          last_checked_at: nowIso,
          last_error: message,
        };
      }

      await db
        .prepare(`UPDATE social_accounts
          SET status = 'requiere_atencion', last_checked_at = ?, last_error = ?, updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`)
        .bind(nowIso, message, account.id, userId)
        .run();
      return {
        id: account.id,
        status: "requiere_atencion",
        handle: account.handle,
        last_checked_at: nowIso,
        last_error: message,
      };
    };

    if (account.provider === "buffer") {
      const env = getRuntimeEnv();
      const apiKey = env.BUFFER_API_KEY?.trim();
      const orgId = env.BUFFER_ORGANIZATION_ID?.trim();
      if (!apiKey || !orgId) {
        const message = "Buffer no está configurado.";
        await db
          .prepare(`UPDATE social_accounts
            SET last_checked_at = ?, last_error = ?, updated_at = datetime('now')
            WHERE id = ? AND user_id = ?`)
          .bind(nowIso, message, account.id, userId)
          .run();
        return {
          id: account.id,
          status: account.status,
          handle: account.handle,
          last_checked_at: nowIso,
          last_error: message,
        };
      }

      try {
        const channels = await getBufferChannels(apiKey, orgId);
        const channelId = account.external_account_id?.replace(/^buffer:/, "") ?? "";
        const channel = channels.find((item) => item.id === channelId);
        if (!channel) {
          return await recordError(new Error("El canal ya no está disponible en Buffer."), "El canal ya no está disponible en Buffer.");
        }
        if (channel.isDisconnected || channel.isLocked) {
          return await recordError(new Error("El canal de Buffer está desconectado o bloqueado."), "El canal de Buffer está desconectado o bloqueado.");
        }
        await db
          .prepare(`UPDATE social_accounts
            SET status = 'conectada', handle = ?, buffer_organization_id = ?, last_checked_at = ?, last_error = NULL, updated_at = datetime('now')
            WHERE id = ? AND user_id = ?`)
          .bind(channel.name, orgId, nowIso, account.id, userId)
          .run();
        return {
          id: account.id,
          status: "conectada",
          handle: channel.name,
          last_checked_at: nowIso,
          last_error: null,
        };
      } catch (error) {
        return recordError(error, "No se pudo verificar el canal en Buffer.");
      }
    }

    if (account.platform === "Instagram") {
      const expiresMs = parseTimestamp(account.token_expires_at);
      if (!account.token_ciphertext || !account.token_iv || (expiresMs !== null && expiresMs <= now)) {
        return recordError(
          new Error("La autorización de Instagram venció. Vuelve a conectar la cuenta."),
          "La autorización de Instagram venció. Vuelve a conectar la cuenta.",
        );
      }

      try {
        let token: string;
        if (shouldRefreshInstagramToken(account.token_expires_at, account.connected_at ?? account.updated_at, now)) {
          try {
            const refreshed = await refreshInstagramToken({
              id: account.id,
              user_id: userId,
              token_ciphertext: account.token_ciphertext,
              token_iv: account.token_iv,
            }, now);
            token = refreshed.token;
          } catch (refreshError) {
            if (!isTransientError(refreshError)) throw refreshError;
            token = await decryptInstagramToken(account.token_ciphertext, account.token_iv);
          }
        } else {
          token = await decryptInstagramToken(account.token_ciphertext, account.token_iv);
        }

        const profile = await instagramRequest<{ user_id?: string | number; username?: string; profile_picture_url?: string }>(
          "me?fields=user_id,username,profile_picture_url",
          token,
        );
        const nextHandle = profile.username ? `@${profile.username}` : account.handle;
        return await recordSuccess(nextHandle, profile.profile_picture_url);
      } catch (error) {
        return recordError(error, "No se pudo verificar la cuenta de Instagram.");
      }
    }

    if (!account.external_account_id) {
      return recordError(new Error("Falta el identificador de la cuenta de TikTok."), "Falta el identificador de la cuenta de TikTok.");
    }

    try {
      const tikTokAccount = (account.status === "conectada" ? await findTikTokAccount(userId, account.id) : null) ?? {
        id: account.id,
        external_account_id: account.external_account_id,
        handle: account.handle,
        token_ciphertext: account.token_ciphertext,
        token_iv: account.token_iv,
        token_expires_at: account.token_expires_at,
      };
      const token = await tikTokAccessToken(userId, tikTokAccount, now);
      const profile = await getTikTokProfile(token);
      if (profile.open_id !== account.external_account_id) {
        return await recordError(new Error("La cuenta devuelta por TikTok no coincide."), "La cuenta devuelta por TikTok no coincide.");
      }
      return await recordSuccess(profile.display_name, profile.avatar_url);
    } catch (error) {
      return recordError(error, "No se pudo verificar la cuenta de TikTok.");
    }
  },
);

export const refreshExpiringInstagramTokens = createServerOnlyFn(
  async (limit = 10, now = Date.now()): Promise<number> => {
    const db = getDb();
    const nowIso = new Date(now).toISOString();
    const horizonIso = new Date(now + INSTAGRAM_REFRESH_WINDOW_MS).toISOString();
    const { results } = await db
      .prepare(`SELECT id, user_id, token_ciphertext, token_iv, token_expires_at, connected_at, updated_at
        FROM social_accounts
        WHERE platform = 'Instagram' AND provider = 'nex' AND status = 'conectada'
          AND token_ciphertext IS NOT NULL AND token_iv IS NOT NULL AND token_expires_at IS NOT NULL
          AND token_expires_at > ? AND token_expires_at <= ?
        ORDER BY token_expires_at ASC
        LIMIT ?`)
      .bind(nowIso, horizonIso, limit)
      .all<InstagramTokenRow & { token_expires_at: string; connected_at: string | null; updated_at: string }>();

    let refreshed = 0;
    for (const row of results ?? []) {
      if (!shouldRefreshInstagramToken(row.token_expires_at, row.connected_at ?? row.updated_at, now)) {
        continue;
      }
      try {
        await refreshInstagramToken(row, now);
        refreshed++;
      } catch (error) {
        if (!isTransientError(error)) {
          await db
            .prepare(`UPDATE social_accounts
              SET status = 'requiere_atencion', last_checked_at = ?, last_error = ?, updated_at = datetime('now')
              WHERE id = ? AND user_id = ?`)
            .bind(nowIso, errorMessage(error, "No se pudo renovar el token de Instagram."), row.id, row.user_id)
            .run();
        }
      }
    }
    return refreshed;
  },
);

export const verifyStaleAccounts = createServerOnlyFn(
  async (limit = 5, now = Date.now()): Promise<number> => {
    const db = getDb();
    const staleCutoff = new Date(now - STALE_AFTER_MS).toISOString();
    const { results } = await db
      .prepare(`SELECT id, user_id
        FROM social_accounts
        WHERE status <> 'desconectada' AND external_account_id IS NOT NULL
          AND (last_checked_at IS NULL OR last_checked_at <= ?)
        ORDER BY CASE WHEN last_checked_at IS NULL THEN 0 ELSE 1 END, last_checked_at ASC
        LIMIT ?`)
      .bind(staleCutoff, limit)
      .all<{ id: string; user_id: string }>();

    let verified = 0;
    for (const row of results ?? []) {
      try {
        await verifySocialAccount(row.user_id, row.id, now);
        verified++;
      } catch (error) {
        console.warn(JSON.stringify({
          event: "verify_stale_account_failed",
          accountId: row.id,
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    }
    return verified;
  },
);

export const verifySocialAccountFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ accountId: accountIdSchema }))
  .handler(async ({ data, context }) => {
    const result = await verifySocialAccount(context.session.userId, data.accountId);
    await recordActivity(getDb(), {
      code: "SOCIAL_VERIFY",
      userId: context.session.userId,
      method: "POST",
      path: `/api/social/accounts/${data.accountId}/verify`,
      summary: `Verificó la cuenta ${result.handle} (${result.status})`,
      response: result,
    });
    return result;
  });

export const verifySocialAccountsFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ brandId: accountIdSchema.nullable().optional() }).optional())
  .handler(async ({ data, context }) => {
    const db = getDb();
    const userId = context.session.userId;
    const brandId = data?.brandId ? await ownedBrandId(db, userId, data.brandId) : null;
    const { results } = await db
      .prepare(`SELECT id
        FROM social_accounts
        WHERE user_id = ? AND external_account_id IS NOT NULL AND status <> 'desconectada'
          AND (? IS NULL OR brand_id = ?)
        ORDER BY platform, connected_at DESC, id
        LIMIT ?`)
      .bind(userId, brandId, brandId, MAX_BATCH_VERIFY)
      .all<{ id: string }>();

    const verified: VerifiedSocialAccount[] = [];
    for (const row of results ?? []) {
      verified.push(await verifySocialAccount(userId, row.id));
    }
    return verified;
  });
