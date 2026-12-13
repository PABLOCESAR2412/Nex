import { recordActivity } from "./activity";
import { getDb } from "./db";
import { decryptInstagramToken, InstagramApiError, instagramRequest } from "./instagram";
import { TikTokApiError } from "./tiktok";
import { tikTokAccessToken } from "./tiktok-workflow";

export type SocialInsightPost = {
  id: string;
  title: string | null;
  mediaType: string | null;
  createdAt: string | null;
  permalink: string | null;
  likes: number;
  comments: number;
  shares: number | null;
  views: number | null;
};

export type SocialInsightsResult =
  | {
      ok: true;
      platform: "Instagram" | "TikTok";
      accountId: string;
      handle: string;
      profile: {
        followers: number | null;
        following: number | null;
        postsCount: number | null;
        totalLikes: number | null;
      };
      totals: {
        likes: number;
        comments: number;
        views: number | null;
      };
      posts: SocialInsightPost[];
    }
  | {
      ok: false;
      needsReconnect?: boolean;
      error: string;
    };

type AccountRow = {
  id: string;
  user_id: string;
  platform: "Instagram" | "TikTok";
  provider: "nex" | "buffer";
  handle: string;
  status: string;
  external_account_id: string | null;
  token_ciphertext: string | null;
  token_iv: string | null;
  token_expires_at: string | null;
};

function safePermalink(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function isInstagramReconnectError(error: unknown): boolean {
  if (error instanceof InstagramApiError) {
    if (error.httpStatus === 400 || error.httpStatus === 401 || error.httpStatus === 403) return true;
  }
  const message = error instanceof Error ? error.message : "";
  return /permission|scope|oauth|token|expired|session|autoriz/i.test(message);
}

function isTikTokReconnectError(error: unknown): boolean {
  if (error instanceof TikTokApiError) {
    return (
      error.code === "scope_not_authorized" ||
      error.code === "access_token_invalid" ||
      error.code === "invalid_grant" ||
      error.httpStatus === 401 ||
      error.httpStatus === 403
    );
  }
  const message = error instanceof Error ? error.message : "";
  return /vuelve a conectar|venció|permiso|scope|autoriz/i.test(message);
}

async function fetchTikTokJson<T>(url: string, accessToken: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(body ? { "content-type": "application/json; charset=UTF-8" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    throw new TikTokApiError("invalid_response", response.status || 302);
  }
  const payload = await response.json().catch(() => null) as { data?: T; error?: { code?: string } } | null;
  const code = payload?.error?.code;
  if (!response.ok || code !== "ok" || !payload?.data) {
    throw new TikTokApiError(typeof code === "string" && code !== "ok" ? code : "invalid_response", response.status);
  }
  return payload.data;
}

export async function getSocialAccountInsights(userId: string, accountId: string): Promise<SocialInsightsResult> {
  const db = getDb();
  const account = await db
    .prepare(
      `SELECT id, user_id, platform, provider, handle, status, external_account_id,
              token_ciphertext, token_iv, token_expires_at
       FROM social_accounts
       WHERE id = ? AND user_id = ?`,
    )
    .bind(accountId, userId)
    .first<AccountRow>();

  if (!account) {
    return { ok: false, error: "No se encontró la cuenta seleccionada." };
  }
  if (account.provider !== "nex") {
    return { ok: false, error: "Las analíticas directas están disponibles para cuentas conectadas directamente en Nex." };
  }
  if (account.status === "desconectada") {
    return { ok: false, needsReconnect: true, error: "La cuenta está desconectada. Vuelve a conectarla para ver analíticas." };
  }

  let result: SocialInsightsResult;

  if (account.platform === "Instagram") {
    if (!account.token_ciphertext || !account.token_iv) {
      return { ok: false, needsReconnect: true, error: "Falta la autorización de Instagram. Vuelve a conectar la cuenta." };
    }
    try {
      const token = await decryptInstagramToken(account.token_ciphertext, account.token_iv);
      const [profile, media] = await Promise.all([
        instagramRequest<{
          user_id?: string | number;
          username?: string;
          followers_count?: number;
          follows_count?: number;
          media_count?: number;
        }>("me?fields=user_id,username,followers_count,follows_count,media_count", token),
        instagramRequest<{
          data?: Array<{
            id: string;
            caption?: string;
            media_type?: string;
            timestamp?: string;
            like_count?: number;
            comments_count?: number;
            permalink?: string;
          }>;
        }>("me/media?fields=id,caption,media_type,timestamp,like_count,comments_count,permalink&limit=6", token),
      ]);

      const posts: SocialInsightPost[] = (media.data ?? []).map((item) => ({
        id: item.id,
        title: item.caption?.trim().slice(0, 120) || null,
        mediaType: item.media_type ?? null,
        createdAt: item.timestamp ?? null,
        permalink: safePermalink(item.permalink),
        likes: Number(item.like_count ?? 0),
        comments: Number(item.comments_count ?? 0),
        shares: null,
        views: null,
      }));
      const likes = posts.reduce((sum, item) => sum + item.likes, 0);
      const comments = posts.reduce((sum, item) => sum + item.comments, 0);

      result = {
        ok: true,
        platform: "Instagram",
        accountId: account.id,
        handle: profile.username ? `@${profile.username}` : account.handle,
        profile: {
          followers: typeof profile.followers_count === "number" ? profile.followers_count : null,
          following: typeof profile.follows_count === "number" ? profile.follows_count : null,
          postsCount: typeof profile.media_count === "number" ? profile.media_count : null,
          totalLikes: likes,
        },
        totals: { likes, comments, views: null },
        posts,
      };
    } catch (error) {
      const needsReconnect = isInstagramReconnectError(error);
      result = {
        ok: false,
        ...(needsReconnect ? { needsReconnect: true } : {}),
        error: needsReconnect
          ? "Faltan permisos o la autorización de Instagram venció. Pulsa «Volver a conectar» para autorizar analíticas y comentarios."
          : error instanceof Error && error.message
            ? error.message
            : "No se pudieron cargar las analíticas de Instagram.",
      };
    }
  } else {
    if (!account.external_account_id) {
      return { ok: false, needsReconnect: true, error: "Falta el identificador de la cuenta de TikTok." };
    }
    try {
      const token = await tikTokAccessToken(userId, {
        id: account.id,
        external_account_id: account.external_account_id,
        handle: account.handle,
        token_ciphertext: account.token_ciphertext,
        token_iv: account.token_iv,
        token_expires_at: account.token_expires_at,
      });

      const [userPayload, videoPayload] = await Promise.all([
        fetchTikTokJson<{
          user?: {
            open_id?: string;
            display_name?: string;
            follower_count?: number;
            following_count?: number;
            likes_count?: number;
            video_count?: number;
          };
        }>(
          "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,follower_count,following_count,likes_count,video_count",
          token,
        ),
        fetchTikTokJson<{
          videos?: Array<{
            id: string;
            title?: string;
            create_time?: number;
            like_count?: number;
            comment_count?: number;
            share_count?: number;
            view_count?: number;
          }>;
        }>(
          "https://open.tiktokapis.com/v2/video/list/?fields=id,title,create_time,like_count,comment_count,share_count,view_count",
          token,
          { max_count: 6 },
        ),
      ]);

      const posts: SocialInsightPost[] = (videoPayload.videos ?? []).map((video) => ({
        id: String(video.id),
        title: video.title?.trim().slice(0, 120) || null,
        mediaType: "VIDEO",
        createdAt: typeof video.create_time === "number" ? new Date(video.create_time * 1000).toISOString() : null,
        permalink: null,
        likes: Number(video.like_count ?? 0),
        comments: Number(video.comment_count ?? 0),
        shares: typeof video.share_count === "number" ? video.share_count : null,
        views: typeof video.view_count === "number" ? video.view_count : null,
      }));
      const likes = posts.reduce((sum, item) => sum + item.likes, 0);
      const comments = posts.reduce((sum, item) => sum + item.comments, 0);
      const views = posts.reduce((sum, item) => sum + (item.views ?? 0), 0);
      const user = userPayload.user;

      result = {
        ok: true,
        platform: "TikTok",
        accountId: account.id,
        handle: user?.display_name || account.handle,
        profile: {
          followers: typeof user?.follower_count === "number" ? user.follower_count : null,
          following: typeof user?.following_count === "number" ? user.following_count : null,
          postsCount: typeof user?.video_count === "number" ? user.video_count : null,
          totalLikes: typeof user?.likes_count === "number" ? user.likes_count : likes,
        },
        totals: { likes, comments, views },
        posts,
      };
    } catch (error) {
      const needsReconnect = isTikTokReconnectError(error);
      result = {
        ok: false,
        ...(needsReconnect ? { needsReconnect: true } : {}),
        error: needsReconnect
          ? "Faltan permisos o la autorización de TikTok venció. Pulsa «Volver a conectar» para autorizar analíticas y videos."
          : error instanceof Error && error.message
            ? error.message
            : "No se pudieron cargar las analíticas de TikTok.",
      };
    }
  }

  await recordActivity(db, {
    code: "SOCIAL_INSIGHTS_READ",
    userId,
    method: "GET",
    path: "/api/social/insights",
    summary: result.ok
      ? `Consultó analíticas de ${result.platform} (${result.handle})`
      : `Error al consultar analíticas de ${account.platform} (${account.handle})`,
    response: result.ok
      ? { ok: true, platform: result.platform, posts: result.posts.length }
      : { ok: false, needsReconnect: Boolean(result.needsReconnect), error: result.error },
  });

  return result;
}
