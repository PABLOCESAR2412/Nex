// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  recordActivity: vi.fn().mockResolvedValue(undefined),
  brandTargetError: vi.fn().mockResolvedValue(null),
  instagram: vi.fn(),
  tiktok: vi.fn(),
  buffer: vi.fn(),
  deliveryRows: [] as Array<Record<string, unknown>>,
}));

vi.mock("./db", () => ({
  newId: () => "id-1",
  getRuntimeEnv: () => ({}),
  getDb: () => ({
    prepare: () => ({
      bind: () => ({
        all: async () => ({ results: mocks.deliveryRows }),
      }),
    }),
  }),
}));

vi.mock("./auth", () => ({
  authMiddleware: {},
}));

vi.mock("./activity", () => ({
  recordActivity: mocks.recordActivity,
}));

vi.mock("./brands", () => ({
  brandTargetError: mocks.brandTargetError,
  ownedBrandId: vi.fn(async (_db: unknown, _u: string, b?: string | null) => b ?? null),
}));

vi.mock("./instagram-workflow", () => ({
  handleInstagramPublishRequest: mocks.instagram,
}));

vi.mock("./tiktok-workflow", () => ({
  handleTikTokUploadRequest: mocks.tiktok,
}));

vi.mock("./buffer-workflow", () => ({
  handleBufferPublishRequest: mocks.buffer,
}));

import { loadLatestDeliveries } from "./content";
import { getDb } from "./db";
import { callPublishHandler, recordPublishActivity } from "./social-publish";

describe("social-publish and delivery summaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandTargetError.mockResolvedValue(null);
    mocks.deliveryRows = [];
  });

  it("loadLatestDeliveries picks the newest delivery job per content_id", async () => {
    mocks.deliveryRows = [
      {
        job_id: "job-new",
        content_id: "c-1",
        platform: "instagram",
        provider: "nex",
        status: "failed",
        error: "Token expirado",
        updated_at: "2026-12-12 20:00:00",
        external_id: null,
      },
      {
        job_id: "job-old",
        content_id: "c-1",
        platform: "instagram",
        provider: "nex",
        status: "creating",
        error: null,
        updated_at: "2026-12-12 19:00:00",
        external_id: null,
      },
      {
        job_id: "job-tt",
        content_id: "c-2",
        platform: "tiktok",
        provider: "nex",
        status: "awaiting_user",
        error: null,
        updated_at: "2026-12-12 18:00:00",
        external_id: "pub-123",
      },
    ];

    const map = await loadLatestDeliveries(getDb(), "user-1");
    expect(map.get("c-1")).toEqual({
      job_id: "job-new",
      platform: "instagram",
      provider: "nex",
      status: "failed",
      error: "Token expirado",
      updated_at: "2026-12-12 20:00:00",
      external_id: null,
    });
    expect(map.get("c-2")?.external_id).toBe("pub-123");
  });

  it("callPublishHandler dispatches start and recordPublishActivity logs publish attempts", async () => {
    mocks.instagram.mockResolvedValueOnce(
      Response.json({ jobId: "job-ig-1", status: "processing" }, { status: 202 }),
    );
    const started = await callPublishHandler(
      "https://nex.example/api/social/instagram/publish",
      "user-1",
      { platform: "instagram", provider: "nex" },
      { action: "start", contentId: "c-1", accountId: "acc-1" },
    );

    expect(started.ok).toBe(true);
    expect(started.data?.jobId).toBe("job-ig-1");

    await recordPublishActivity(
      "user-1",
      "https://nex.example/api/social/instagram/publish",
      { platform: "instagram", provider: "nex" },
      "c-1",
      started,
    );
    expect(mocks.recordActivity).toHaveBeenCalledTimes(1);
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        code: "SOCIAL_PUBLISH_START",
        userId: "user-1",
        method: "POST",
        path: "/api/social/instagram/publish",
      }),
    );
  });
});
