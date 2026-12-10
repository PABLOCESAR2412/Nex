// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  env: {
    INSTAGRAM_APP_ID: "ig-app",
    INSTAGRAM_APP_SECRET: "ig-secret",
    INSTAGRAM_TOKEN_ENCRYPTION_KEY: "test-instagram-key-with-at-least-32-bytes",
    TIKTOK_CLIENT_KEY: "tt-key",
    TIKTOK_CLIENT_SECRET: "tt-secret",
    TIKTOK_TOKEN_ENCRYPTION_KEY: "test-tiktok-key-with-at-least-32-bytes",
    BUFFER_API_KEY: "buf-key",
    BUFFER_ORGANIZATION_ID: "org-1",
    PUBLIC_APP_URL: "https://nex.example",
  } as Record<string, string | undefined>,
  accounts: new Map<string, Record<string, unknown>>(),
  updates: [] as Array<{ sql: string; values: unknown[] }>,
  brands: new Set<string>(["brand-1", "brand-old", "brand-new"]),
  oauthStates: new Map<string, { userId: string; brandId: string | null }>(),
}));

vi.mock("./auth", () => ({
  authMiddleware: {},
  getCurrentSession: async () => ({ userId: "user-1", passwordChangeRequired: false }),
}));

vi.mock("./db", () => ({
  newId: () => "new-generated-id",
  getRuntimeEnv: () => fixtures.env,
  getDb: () => ({
    batch: async (stmts: Array<{ run?: () => Promise<unknown> }>) => Promise.all(stmts.map((s) => s.run?.())),
    prepare: (sql: string) => ({
      bind: (...values: unknown[]) => ({
        run: async () => {
          fixtures.updates.push({ sql, values });
          if (sql.includes("INSERT INTO instagram_oauth_states")) {
            fixtures.oauthStates.set(String(values[0]), { userId: String(values[1]), brandId: (values[3] as string | null) ?? null });
          } else if (sql.includes("INSERT INTO tiktok_oauth_states")) {
            fixtures.oauthStates.set(String(values[0]), { userId: String(values[1]), brandId: (values[3] as string | null) ?? null });
          } else if (sql.startsWith("UPDATE social_accounts")) {
            const id = String(values[values.length - 2]);
            const row = fixtures.accounts.get(id);
            if (row) {
              if (sql.includes("token_ciphertext = ?, token_iv = ?, token_expires_at = ?")) {
                row.token_ciphertext = values[0];
                row.token_iv = values[1];
                row.token_expires_at = values[2];
              } else if (sql.includes("SET status = 'conectada', handle = ?, buffer_organization_id = ?")) {
                row.status = "conectada";
                row.handle = values[0];
                row.buffer_organization_id = values[1];
                row.last_checked_at = values[2];
                row.last_error = null;
              } else if (sql.includes("SET status = 'conectada', handle = ?")) {
                row.status = "conectada";
                row.handle = values[0];
                row.last_checked_at = values[1];
                row.last_error = null;
              } else if (sql.includes("SET status = 'requiere_atencion'")) {
                row.status = "requiere_atencion";
                row.last_checked_at = values[0];
                row.last_error = values[1];
              } else if (sql.includes("SET last_checked_at = ?, last_error = ?")) {
                row.last_checked_at = values[0];
                row.last_error = values[1];
              }
            }
          }
          return { meta: { changes: 1 }, results: [] };
        },
        first: async () => {
          if (sql.includes("FROM brands WHERE id = ?")) {
            return fixtures.brands.has(String(values[0])) ? { id: String(values[0]) } : null;
          }
          if (sql.includes("DELETE FROM tiktok_oauth_states")) {
            const found = fixtures.oauthStates.get(String(values[0]));
            if (!found || found.userId !== values[1]) return null;
            fixtures.oauthStates.delete(String(values[0]));
            return { state_hash: String(values[0]), brand_id: found.brandId };
          }
          if (sql.includes("INSERT INTO social_accounts") && sql.includes("RETURNING id")) {
            fixtures.updates.push({ sql, values });
            const existing = Array.from(fixtures.accounts.values()).find(
              (acc) => acc.user_id === values[1] && acc.platform === "TikTok" && acc.external_account_id === values[3],
            );
            if (existing) {
              existing.brand_id = values[8] ?? existing.brand_id;
            }
            return { id: existing ? String(existing.id) : String(values[0]) };
          }
          if (sql.includes("FROM social_accounts")) {
            const id = String(values[0]);
            const row = fixtures.accounts.get(id);
            if (!row || row.user_id !== values[1]) return null;
            if (sql.includes("status = 'conectada'") && row.status !== "conectada") return null;
            return { ...row };
          }
          return null;
        },
        all: async () => {
          if (sql.includes("token_expires_at > ? AND token_expires_at <= ?")) {
            const nowIso = String(values[0]);
            const horizonIso = String(values[1]);
            const results = Array.from(fixtures.accounts.values()).filter(
              (acc) => acc.platform === "Instagram"
                && acc.provider === "nex"
                && acc.status === "conectada"
                && typeof acc.token_expires_at === "string"
                && acc.token_expires_at > nowIso
                && acc.token_expires_at <= horizonIso,
            );
            return { results };
          }
          if (sql.includes("last_checked_at IS NULL OR last_checked_at <= ?")) {
            const cutoff = String(values[0]);
            const results = Array.from(fixtures.accounts.values()).filter(
              (acc) => acc.status !== "desconectada"
                && acc.external_account_id
                && (!acc.last_checked_at || String(acc.last_checked_at) <= cutoff),
            );
            return { results };
          }
          return { results: [] };
        },
      }),
    }),
  }),
}));

import { encryptInstagramToken, decryptInstagramToken } from "./instagram";
import { encryptTikTokToken } from "./tiktok";
import { beginTikTokAuthorization, completeTikTokAuthorization } from "./tiktok-workflow";
import {
  describeHealth,
  refreshExpiringInstagramTokens,
  refreshInstagramToken,
  shouldRefreshInstagramToken,
  verifySocialAccount,
  verifyStaleAccounts,
} from "./social-health";

const DAY_MS = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-10T12:00:00.000Z");

describe("social health pure helpers", () => {
  it("shouldRefreshInstagramToken only refreshes tokens older than 24h expiring within 15 days", () => {
    const oldConnect = new Date(NOW - 2 * DAY_MS).toISOString();
    const freshConnect = new Date(NOW - 12 * 60 * 60_000).toISOString();

    expect(shouldRefreshInstagramToken(new Date(NOW + 5 * DAY_MS).toISOString(), oldConnect, NOW)).toBe(true);
    expect(shouldRefreshInstagramToken(new Date(NOW + 15 * DAY_MS).toISOString(), oldConnect, NOW)).toBe(true);
    expect(shouldRefreshInstagramToken(new Date(NOW + 16 * DAY_MS).toISOString(), oldConnect, NOW)).toBe(false);
    expect(shouldRefreshInstagramToken(new Date(NOW - 1000).toISOString(), oldConnect, NOW)).toBe(false);
    expect(shouldRefreshInstagramToken(new Date(NOW + 5 * DAY_MS).toISOString(), freshConnect, NOW)).toBe(false);
    expect(shouldRefreshInstagramToken(null, oldConnect, NOW)).toBe(false);
    expect(shouldRefreshInstagramToken("2026-12-15 12:00:00", "2026-12-08 12:00:00", NOW)).toBe(true);
  });

  it("describeHealth formats verified time, upcoming expiry, and attention reasons", () => {
    expect(describeHealth({
      status: "desconectada", provider: "nex", platform: "Instagram",
      token_expires_at: null, last_checked_at: null, last_error: null,
    }, NOW)).toBe("Cuenta desconectada.");

    expect(describeHealth({
      status: "requiere_atencion", provider: "nex", platform: "Instagram",
      token_expires_at: null, last_checked_at: null, last_error: "Token revocado",
    }, NOW)).toBe("Requiere atención: Token revocado");

    expect(describeHealth({
      status: "conectada", provider: "nex", platform: "Instagram",
      token_expires_at: new Date(NOW + 5 * DAY_MS).toISOString(),
      last_checked_at: new Date(NOW - 3 * 60 * 60_000).toISOString(),
      last_error: null,
    }, NOW)).toBe("Verificada hace 3 h · Vence en 5 días");

    expect(describeHealth({
      status: "conectada", provider: "nex", platform: "TikTok",
      token_expires_at: null,
      last_checked_at: null,
      last_error: "Tiempo de espera agotado",
    }, NOW)).toBe("Sin verificar aún · Último aviso: Tiempo de espera agotado");
  });
});

describe("social health verification and token refresh", () => {
  beforeEach(() => {
    fixtures.accounts.clear();
    fixtures.updates.length = 0;
    fixtures.oauthStates.clear();
    fixtures.env.BUFFER_API_KEY = "buf-key";
    fixtures.env.BUFFER_ORGANIZATION_ID = "org-1";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("skips external API calls for disconnected accounts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    fixtures.accounts.set("acc-disc", {
      id: "acc-disc", user_id: "user-1", platform: "Instagram", provider: "nex",
      handle: "@off", status: "desconectada", external_account_id: "123",
      token_ciphertext: null, token_iv: null, token_expires_at: null,
      connected_at: null, updated_at: "2026-12-01T00:00:00Z", last_checked_at: null, last_error: null,
    });

    const result = await verifySocialAccount("user-1", "acc-disc", NOW);
    expect(result.status).toBe("desconectada");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes expiring Instagram tokens and updates encrypted credentials", async () => {
    const encrypted = await encryptInstagramToken("old-ig-token");
    fixtures.accounts.set("ig-1", {
      id: "ig-1", user_id: "user-1", platform: "Instagram", provider: "nex",
      handle: "@viejo", status: "conectada", external_account_id: "1001",
      token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv,
      token_expires_at: new Date(NOW + 4 * DAY_MS).toISOString(),
      connected_at: new Date(NOW - 10 * DAY_MS).toISOString(),
      updated_at: new Date(NOW - 10 * DAY_MS).toISOString(),
      last_checked_at: null, last_error: "anterior",
    });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: "fresh-ig-token", expires_in: 5184000 }))
      .mockResolvedValueOnce(Response.json({ user_id: "1001", username: "nuevo_handle" }));
    vi.stubGlobal("fetch", fetchMock);

    const verified = await verifySocialAccount("user-1", "ig-1", NOW);
    expect(verified).toEqual({
      id: "ig-1",
      status: "conectada",
      handle: "@nuevo_handle",
      last_checked_at: new Date(NOW).toISOString(),
      last_error: null,
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain("https://graph.instagram.com/refresh_access_token");
    expect(String(fetchMock.mock.calls[1][0])).toContain("https://graph.instagram.com/v27.0/me?fields=user_id,username");

    const saved = fixtures.accounts.get("ig-1")!;
    expect(await decryptInstagramToken(String(saved.token_ciphertext), String(saved.token_iv))).toBe("fresh-ig-token");
  });

  it("marks Instagram requiere_atencion on auth errors, but preserves status on network errors", async () => {
    const encrypted = await encryptInstagramToken("ig-token");
    fixtures.accounts.set("ig-auth", {
      id: "ig-auth", user_id: "user-1", platform: "Instagram", provider: "nex",
      handle: "@ig", status: "conectada", external_account_id: "1002",
      token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv,
      token_expires_at: new Date(NOW + 30 * DAY_MS).toISOString(),
      connected_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      updated_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      last_checked_at: null, last_error: null,
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      Response.json({ error: { message: "Session has expired" } }, { status: 400 }),
    ));
    const authRes = await verifySocialAccount("user-1", "ig-auth", NOW);
    expect(authRes.status).toBe("requiere_atencion");
    expect(authRes.last_error).toBe("Session has expired");

    // Reset to conectada and simulate network failure
    fixtures.accounts.get("ig-auth")!.status = "conectada";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")));
    const netRes = await verifySocialAccount("user-1", "ig-auth", NOW);
    expect(netRes.status).toBe("conectada");
    expect(netRes.last_error).toBe("fetch failed");
    expect(netRes.last_checked_at).toBe(new Date(NOW).toISOString());
  });

  it("verifies TikTok profile and detects open_id mismatch", async () => {
    const encrypted = await encryptTikTokToken(JSON.stringify({
      accessToken: "tt-access",
      refreshToken: "tt-refresh",
      refreshExpiresAt: new Date(NOW + 30 * DAY_MS).toISOString(),
    }));
    fixtures.accounts.set("tt-1", {
      id: "tt-1", user_id: "user-1", platform: "TikTok", provider: "nex",
      handle: "Viejo TikTok", status: "conectada", external_account_id: "open-1",
      token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv,
      token_expires_at: new Date(NOW + 2 * 60 * 60_000).toISOString(),
      connected_at: new Date(NOW - 2 * DAY_MS).toISOString(),
      updated_at: new Date(NOW - 2 * DAY_MS).toISOString(),
      last_checked_at: null, last_error: null,
    });

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ data: { user: { open_id: "open-1", display_name: "Nuevo TikTok" } }, error: { code: "ok" } }))
      .mockResolvedValueOnce(Response.json({ data: { user: { open_id: "other-open", display_name: "Otro" } }, error: { code: "ok" } })));

    const ok = await verifySocialAccount("user-1", "tt-1", NOW);
    expect(ok).toMatchObject({ status: "conectada", handle: "Nuevo TikTok", last_error: null });

    const mismatch = await verifySocialAccount("user-1", "tt-1", NOW);
    expect(mismatch.status).toBe("requiere_atencion");
    expect(mismatch.last_error).toContain("no coincide");
  });

  it("verifies Buffer channels and handles missing configuration or locked channels", async () => {
    fixtures.accounts.set("buf-1", {
      id: "buf-1", user_id: "user-1", platform: "Instagram", provider: "buffer",
      handle: "@old_buf", status: "conectada", external_account_id: "buffer:chan-1",
      buffer_organization_id: "org-1",
      token_ciphertext: null, token_iv: null, token_expires_at: null,
      connected_at: null, updated_at: "2026-12-01T00:00:00Z", last_checked_at: null, last_error: null,
    });

    fixtures.env.BUFFER_API_KEY = "";
    const noConfig = await verifySocialAccount("user-1", "buf-1", NOW);
    expect(noConfig.last_error).toBe("Buffer no está configurado.");
    expect(noConfig.status).toBe("conectada");

    fixtures.env.BUFFER_API_KEY = "buf-key";
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ data: { account: { organizations: [{ id: "org-1" }] } } }))
      .mockResolvedValueOnce(Response.json({
        data: {
          channels: [{
            id: "chan-1", organizationId: "org-1", name: "@new_buf", service: "instagram",
            type: "business", isLocked: false, isDisconnected: false, hasActiveMemberDevice: true, metadata: null,
          }],
        },
      }))
      .mockResolvedValueOnce(Response.json({ data: { account: { organizations: [{ id: "org-1" }] } } }))
      .mockResolvedValueOnce(Response.json({
        data: {
          channels: [{
            id: "chan-1", organizationId: "org-1", name: "@new_buf", service: "instagram",
            type: "business", isLocked: true, isDisconnected: false, hasActiveMemberDevice: true, metadata: null,
          }],
        },
      })));

    const ok = await verifySocialAccount("user-1", "buf-1", NOW);
    expect(ok).toMatchObject({ status: "conectada", handle: "@new_buf", last_error: null });

    const locked = await verifySocialAccount("user-1", "buf-1", NOW);
    expect(locked.status).toBe("requiere_atencion");
  });

  it("refreshes expiring Instagram tokens and verifies stale accounts in batch", async () => {
    const encrypted = await encryptInstagramToken("expiring-token");
    fixtures.accounts.set("ig-stale", {
      id: "ig-stale", user_id: "user-1", platform: "Instagram", provider: "nex",
      handle: "@stale", status: "conectada", external_account_id: "2001",
      token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv,
      token_expires_at: new Date(NOW + 3 * DAY_MS).toISOString(),
      connected_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      updated_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      last_checked_at: null, last_error: null,
    });

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ access_token: "renewed-token", expires_in: 5184000 }))
      .mockResolvedValueOnce(Response.json({ user_id: "2001", username: "stale_ok" })));

    await expect(refreshExpiringInstagramTokens(10, NOW)).resolves.toBe(1);
    await expect(verifyStaleAccounts(5, NOW)).resolves.toBe(1);
    expect(fixtures.accounts.get("ig-stale")?.handle).toBe("@stale_ok");
  });

  it("preserves brand_id across TikTok OAuth state and distinguishes connected vs reconnected", async () => {
    const authUrl = await beginTikTokAuthorization("user-1", "https://nex.example", "brand-1");
    const state = authUrl.searchParams.get("state")!;
    expect(fixtures.oauthStates.size).toBe(1);

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({
        access_token: "tt-a", refresh_token: "tt-r", expires_in: 3600, refresh_expires_in: 86400,
        open_id: "tt-open-new", scope: "user.info.basic,video.upload",
      }))
      .mockResolvedValueOnce(Response.json({
        data: { user: { open_id: "tt-open-new", display_name: "Creador Marca" } },
        error: { code: "ok" },
      }))
      .mockResolvedValueOnce(Response.json({
        access_token: "tt-a2", refresh_token: "tt-r2", expires_in: 3600, refresh_expires_in: 86400,
        open_id: "tt-open-existing", scope: "user.info.basic,video.upload",
      }))
      .mockResolvedValueOnce(Response.json({
        data: { user: { open_id: "tt-open-existing", display_name: "Creador Existente" } },
        error: { code: "ok" },
      })));

    await expect(completeTikTokAuthorization("user-1", "https://nex.example", "code-1", state)).resolves.toBe("connected");
    const insertCall = fixtures.updates.find((u) => u.sql.includes("INSERT INTO social_accounts"));
    expect(insertCall?.values[8]).toBe("brand-1");

    fixtures.accounts.set("existing-tt-id", {
      id: "existing-tt-id", user_id: "user-1", platform: "TikTok", provider: "nex",
      external_account_id: "tt-open-existing",
    });
    const authUrl2 = await beginTikTokAuthorization("user-1", "https://nex.example", "brand-1");
    await expect(
      completeTikTokAuthorization("user-1", "https://nex.example", "code-2", authUrl2.searchParams.get("state")!),
    ).resolves.toBe("reconnected");
  });

  it("refreshInstagramToken throws on HTTP error", async () => {
    const encrypted = await encryptInstagramToken("bad-token");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      Response.json({ error: { message: "Invalid OAuth access token" } }, { status: 400 }),
    ));

    await expect(refreshInstagramToken({
      id: "ig-err",
      user_id: "user-1",
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
    }, NOW)).rejects.toThrow("Invalid OAuth access token");
  });

  it("verifySocialAccount keeps Instagram account connected on transient 5xx/429 error", async () => {
    const encrypted = await encryptInstagramToken("ig-valid-token");
    fixtures.accounts.set("ig-transient", {
      id: "ig-transient",
      user_id: "user-1",
      platform: "Instagram",
      provider: "nex",
      handle: "@creador",
      status: "conectada",
      external_account_id: "17841400000000099",
      buffer_organization_id: null,
      token_ciphertext: encrypted.ciphertext,
      token_iv: encrypted.iv,
      token_expires_at: new Date(NOW + 30 * DAY_MS).toISOString(),
      connected_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      updated_at: new Date(NOW - 5 * DAY_MS).toISOString(),
      last_checked_at: null,
      last_error: null,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
      Response.json({ error: { message: "Instagram temporarily unavailable" } }, { status: 503 }),
    ));

    const verified = await verifySocialAccount("user-1", "ig-transient", NOW);
    expect(verified.status).toBe("conectada");
    expect(verified.last_error).toBe("Instagram temporarily unavailable");
    expect(fixtures.accounts.get("ig-transient")?.status).toBe("conectada");
  });

  it("completeTikTokAuthorization moves an existing TikTok account to the new brand_id on reconnect", async () => {
    fixtures.accounts.set("tt-existing-brand", {
      id: "tt-existing-brand",
      user_id: "user-1",
      platform: "TikTok",
      provider: "nex",
      external_account_id: "tt-open-move",
      brand_id: "brand-old",
    });

    const authUrl = await beginTikTokAuthorization("user-1", "https://nex.example", "brand-new");
    const state = authUrl.searchParams.get("state")!;

    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({
        access_token: "tt-a-move", refresh_token: "tt-r-move", expires_in: 3600, refresh_expires_in: 86400,
        open_id: "tt-open-move", scope: "user.info.basic,video.upload",
      }))
      .mockResolvedValueOnce(Response.json({
        data: { user: { open_id: "tt-open-move", display_name: "Datos Curiosos" } },
        error: { code: "ok" },
      })));

    await expect(completeTikTokAuthorization("user-1", "https://nex.example", "code-move", state)).resolves.toBe("reconnected");
    const upsertCall = fixtures.updates.filter((u) => u.sql.includes("INSERT INTO social_accounts")).at(-1);
    expect(upsertCall?.sql).toContain("brand_id = COALESCE(excluded.brand_id, social_accounts.brand_id)");
    expect(upsertCall?.values[8]).toBe("brand-new");
    expect(fixtures.accounts.get("tt-existing-brand")?.brand_id).toBe("brand-new");
  });
});
