// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: {
    AI_ENCRYPTION_KEY: "test-ai-encryption-secret-with-32-bytes",
  } as Record<string, string | undefined>,
  row: null as {
    model: string;
    api_key_ciphertext: string | null;
    api_key_iv: string | null;
    key_hint: string | null;
  } | null,
  activities: [] as Array<{ code: string; summary: string }>,
}));

vi.mock("./auth", () => ({
  authMiddleware: {},
}));

vi.mock("./activity", () => ({
  recordActivity: vi.fn(async (_db: unknown, entry: { code: string; summary: string }) => {
    state.activities.push(entry);
  }),
}));

vi.mock("./db", () => ({
  getRuntimeEnv: () => state.env,
  getDb: () => ({
    prepare: () => ({
      bind: () => ({
        first: async () => state.row,
        run: async () => ({ meta: { changes: 1 } }),
      }),
    }),
  }),
}));

import { decryptAiApiKey, encryptAiApiKey, generateEditorialCopy, maskApiKey, resolveGeminiConfig } from "./ai.server";
import { DEFAULT_GEMINI_MODEL } from "./ai-models";

beforeEach(() => {
  state.env = { AI_ENCRYPTION_KEY: "test-ai-encryption-secret-with-32-bytes" };
  state.row = null;
  state.activities = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Gemini AI integration", () => {
  it("masks API keys safely and encrypts/decrypts round-trip with distinct IVs", async () => {
    expect(maskApiKey("AIzaSyTestKey1234567890")).toBe("AIza••••••7890");
    expect(maskApiKey("short")).toBe("••••••••");

    const [a, b] = await Promise.all([encryptAiApiKey("AIzaSyTestKey1234567890"), encryptAiApiKey("AIzaSyTestKey1234567890")]);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toContain("AIzaSyTestKey");
    await expect(decryptAiApiKey(a.ciphertext, a.iv)).resolves.toBe("AIzaSyTestKey1234567890");
  });

  it("defaults to gemini-3.5-flash-lite and resolves env fallback when user key is absent", async () => {
    state.env.GEMINI_API_KEY = "AIzaEnvFallbackKey9999";
    const cfg = await resolveGeminiConfig("u-1");
    expect(cfg.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(cfg.source).toBe("env");
    expect(cfg.apiKey).toBe("AIzaEnvFallbackKey9999");
  });

  it("prefers encrypted user key over env key and calls Gemini generateContent cleanly", async () => {
    const encrypted = await encryptAiApiKey("AIzaUserSecretKey4321");
    state.row = {
      model: "gemini-3.5-flash-lite",
      api_key_ciphertext: encrypted.ciphertext,
      api_key_iv: encrypted.iv,
      key_hint: "AIza••••••4321",
    };
    state.env.GEMINI_API_KEY = "AIzaEnvFallbackKey9999";

    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                title: "Por qué Venus gira al revés",
                description: "Un día en Venus dura más que su año. ¿Lo sabías? #astronomia #ciencia",
                script: "[Hook 0-3s] ¿Sabías esto de Venus?\n[Desarrollo] Tardará 243 días...",
                channels: "Instagram · TikTok",
              }),
            }],
          },
        }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const out = await generateEditorialCopy("u-1", {
      mode: "full",
      prompt: "Dato curioso sobre Venus",
      brandName: "Datos curiosos",
    });

    expect(out.model).toBe("gemini-3.5-flash-lite");
    expect(out.title).toBe("Por qué Venus gira al revés");
    expect(out.channels).toBe("Instagram · TikTok");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-goog-api-key": "AIzaUserSecretKey4321" }),
      }),
    );
    expect(state.activities).toHaveLength(1);
    expect(state.activities[0]?.code).toBe("AI_CONTENT_GENERATE");
  });
});
