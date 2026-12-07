// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queries: [] as string[],
  bindings: [] as unknown[][],
  first: vi.fn(),
}));

vi.mock("./db", () => ({
  newId: () => "brand-new-id",
  getDb: () => ({
    prepare: (sql: string) => {
      mocks.queries.push(sql);
      return {
        bind: (...values: unknown[]) => {
          mocks.bindings.push(values);
          return { first: mocks.first };
        },
        first: mocks.first,
      };
    },
  }),
}));

import { getDb } from "./db";
import { brandTargetError, guardPublishRequest, ownedBrandId } from "./brands";

describe("brands server helpers", () => {
  beforeEach(() => {
    mocks.queries.length = 0;
    mocks.bindings.length = 0;
    mocks.first.mockReset();
  });

  it("ownedBrandId returns null for null or undefined without querying", async () => {
    const db = getDb();
    await expect(ownedBrandId(db, "user-1", null)).resolves.toBeNull();
    await expect(ownedBrandId(db, "user-1", undefined)).resolves.toBeNull();
    expect(mocks.queries).toHaveLength(0);
  });

  it("ownedBrandId verifies ownership and non-archived status", async () => {
    const db = getDb();
    mocks.first.mockResolvedValueOnce({ id: "brand-1" });
    await expect(ownedBrandId(db, "user-1", "brand-1")).resolves.toBe("brand-1");
    expect(mocks.queries[0]).toContain("archived_at IS NULL");
    expect(mocks.bindings[0]).toEqual(["brand-1", "user-1"]);

    mocks.first.mockResolvedValueOnce(null);
    await expect(ownedBrandId(db, "user-1", "missing")).rejects.toThrow("No se encontró la marca.");
  });

  it("brandTargetError rejects mismatched non-null brands with a clear Spanish message", async () => {
    const db = getDb();
    mocks.first
      .mockResolvedValueOnce({ brand_id: "brand-a", brand_name: "Estudio Norte" })
      .mockResolvedValueOnce({ brand_id: "brand-b", brand_name: "Café Sur" });

    await expect(brandTargetError(db, "user-1", "content-1", "account-1")).resolves.toBe(
      "Esta pieza es de la marca «Estudio Norte» y la cuenta pertenece a «Café Sur». Elige una cuenta de la misma marca.",
    );
  });

  it("brandTargetError allows matching brands or when either side has no brand", async () => {
    const db = getDb();
    mocks.first
      .mockResolvedValueOnce({ brand_id: "brand-a", brand_name: "Estudio Norte" })
      .mockResolvedValueOnce({ brand_id: "brand-a", brand_name: "Estudio Norte" });
    await expect(brandTargetError(db, "user-1", "content-1", "account-1")).resolves.toBeNull();

    mocks.first
      .mockResolvedValueOnce({ brand_id: "brand-a", brand_name: "Estudio Norte" })
      .mockResolvedValueOnce({ brand_id: null, brand_name: null });
    await expect(brandTargetError(db, "user-1", "content-1", "account-1")).resolves.toBeNull();
  });

  it("guardPublishRequest returns 409 JSON when action is start and brands mismatch, and null otherwise", async () => {
    mocks.first
      .mockResolvedValueOnce({ brand_id: "brand-a", brand_name: "Marca A" })
      .mockResolvedValueOnce({ brand_id: "brand-b", brand_name: "Marca B" });

    const blocked = await guardPublishRequest(
      new Request("https://nex.example/api/social/instagram/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "start", contentId: "c1", accountId: "a1" }),
      }),
      "user-1",
    );
    expect(blocked?.status).toBe(409);
    await expect(blocked?.json()).resolves.toEqual({
      error: "Esta pieza es de la marca «Marca A» y la cuenta pertenece a «Marca B». Elige una cuenta de la misma marca.",
    });

    const checkReq = await guardPublishRequest(
      new Request("https://nex.example/api/social/instagram/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "check", jobId: "j1" }),
      }),
      "user-1",
    );
    expect(checkReq).toBeNull();
  });
});
