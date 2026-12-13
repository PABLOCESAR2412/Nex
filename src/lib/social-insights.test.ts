// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  accounts: new Map<string, Record<string, unknown>>(),
  recordActivity: vi.fn().mockResolvedValue(undefined),
  env: {
    INSTAGRAM_APP_ID: "ig-app",
    INSTAGRAM_APP_SECRET: "ig-secret",
    INSTAGRAM_TOKEN_ENCRYPTION_KEY: "test-instagram-key-with-at-least-32-bytes",
    TIKTOK_CLIENT_KEY: "tt-key",
    TIKTOK_CLIENT_SECRET: "tt-secret",
    TIKTOK_TOKEN_ENCRYPTION_KEY: "test-tiktok-key-with-at-least-32-bytes",
  },
}));

vi.mock("./db", () => ({
  getRuntimeEnv: () => state.env,
  getDb: () => ({
    prepare: () => ({
      bind: (id: string, userId: string) => ({
        first: async () => {
          const row = state.accounts.get(id);
          return row && row.user_id === userId ? { ...row } : null;
        },
      }),
    }),
  }),
}));

vi.mock("./activity", () => ({
  recordActivity: state.recordActivity,
}));

import { encryptInstagramToken } from "./instagram";
import { getSocialAccountInsights } from "./social-insights";
import { encryptTikTokToken } from "./tiktok";

describe("social insights", () => {
  beforeEach(() => {
    state.accounts.clear();
    vi.clearAllMocks();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads Instagram profile and recent media metrics", async () => {
    const encrypted = await encryptInstagramToken("ig-token");
    state.accounts.set("ig-1", {
      id: "ig-1",
      user_id: "user-1",
      platform: "Instagram",
      provider: "nex",
      handle: "@poeta",
      status: "conectada",
      external_account_id: "17841400000000001",
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
      token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({
        user_id: "17841400000000001",
        username: "poeta",
        followers_count: 1200,
        follows_count: 140,
        media_count: 25,
      }))
      .mockResolvedValueOnce(Response.json({
        data: [
          { id: "m-1", caption: "Primer reel", media_type: "REELS", timestamp: "2026-12-12T10:00:00Z", like_count: 42, comments_count: 5, permalink: "https://instagram.com/p/1" },
        ],
      })));

    const res = await getSocialAccountInsights("user-1", "ig-1");
    expect(res).toMatchObject({
      ok: true,
      platform: "Instagram",
      handle: "@poeta",
      profile: { followers: 1200, following: 140, postsCount: 25, totalLikes: 42 },
      totals: { likes: 42, comments: 5, views: null },
    });
    expect(state.recordActivity).toHaveBeenCalledTimes(1);
  });

  it("returns needsReconnect when Instagram rejects missing insights permission", async () => {
    const encrypted = await encryptInstagramToken("ig-token");
    state.accounts.set("ig-2", {
      id: "ig-2",
      user_id: "user-1",
      platform: "Instagram",
      provider: "nex",
      handle: "@poeta",
      status: "conectada",
      external_account_id: "17841400000000001",
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
      token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "Permissions error" } }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ data: [] })));

    const res = await getSocialAccountInsights("user-1", "ig-2");
    expect(res).toMatchObject({ ok: false, needsReconnect: true });
  });

  it("loads TikTok profile stats and video list metrics", async () => {
    const encrypted = await encryptTikTokToken(JSON.stringify({
      accessToken: "tt-access",
      refreshToken: "tt-refresh",
      refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }));
    state.accounts.set("tt-1", {
      id: "tt-1",
      user_id: "user-1",
      platform: "TikTok",
      provider: "nex",
      handle: "Datos Curiosos",
      status: "conectada",
      external_account_id: "open-1",
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
      token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({
        data: { user: { open_id: "open-1", display_name: "Datos Curiosos", follower_count: 500, following_count: 10, likes_count: 2300, video_count: 12 } },
        error: { code: "ok" },
      }))
      .mockResolvedValueOnce(Response.json({
        data: { videos: [{ id: "v-1", title: "Video 1", create_time: 1765500000, like_count: 80, comment_count: 4, share_count: 2, view_count: 950 }] },
        error: { code: "ok" },
      })));

    const res = await getSocialAccountInsights("user-1", "tt-1");
    expect(res).toMatchObject({
      ok: true,
      platform: "TikTok",
      handle: "Datos Curiosos",
      profile: { followers: 500, following: 10, postsCount: 12, totalLikes: 2300 },
      totals: { likes: 80, comments: 4, views: 950 },
    });
  });

  it("enforces tenant isolation when account belongs to another user", async () => {
    state.accounts.set("ig-other", {
      id: "ig-other",
      user_id: "other-user",
      platform: "Instagram",
      provider: "nex",
      handle: "@ajeno",
      status: "conectada",
    });

    const res = await getSocialAccountInsights("user-1", "ig-other");
    expect(res).toEqual({ ok: false, error: "No se encontró la cuenta seleccionada." });
  });
});
