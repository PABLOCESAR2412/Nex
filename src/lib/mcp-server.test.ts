import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNexMcpServer, handleMcpDirectUpload, putMcpVideoPart } from "./mcp-server";
import { handleMcpRequest } from "./mcp-http";
import { sha256Hex } from "./instagram";

const db = vi.hoisted(() => ({
  all: vi.fn().mockResolvedValue({ results: [] }),
  first: vi.fn().mockResolvedValue(null),
  run: vi.fn().mockResolvedValue({ meta: { changes: 1 } }),
  batch: vi.fn().mockResolvedValue([{ meta: { changes: 1 } }, { meta: { changes: 1 } }]),
  bind: vi.fn(),
}));

const assets = vi.hoisted(() => ({
  createMultipartUpload: vi.fn(),
  resumeMultipartUpload: vi.fn(),
  put: vi.fn(),
  delete: vi.fn().mockResolvedValue(undefined),
}));

const providers = vi.hoisted(() => ({
  instagram: vi.fn(),
  tiktok: vi.fn(),
  buffer: vi.fn(),
}));

const env = vi.hoisted(() => ({ BUFFER_API_KEY: "test-key", BUFFER_ORGANIZATION_ID: "test-org" }));
const brands = vi.hoisted(() => ({
  ownedBrandId: vi.fn(async (_db: unknown, _userId: string, brandId?: string | null) => brandId ?? null),
  brandTargetError: vi.fn().mockResolvedValue(null),
}));

vi.mock("./db", () => ({
  getDb: () => ({
    prepare: () => ({ bind: db.bind }),
    batch: db.batch,
  }),
  getAssets: () => assets,
  getRuntimeEnv: () => env,
  newId: () => "test-upload-row-id",
}));

vi.mock("./brands", () => ({
  ownedBrandId: brands.ownedBrandId,
  brandTargetError: brands.brandTargetError,
}));

vi.mock("./instagram-workflow", () => ({
  handleInstagramPublishRequest: providers.instagram,
}));

vi.mock("./tiktok-workflow", () => ({
  handleTikTokUploadRequest: providers.tiktok,
}));

vi.mock("./buffer-workflow", () => ({
  handleBufferPublishRequest: providers.buffer,
}));

const RESOURCE = new URL("https://nex.example/api/mcp");
const SCOPES = ["nex:read", "nex:write", "nex:publish"];

function auth(scopes: string[]): AuthInfo {
  return {
    token: "synthetic-test-token",
    clientId: "nex-test-client",
    scopes,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    resource: RESOURCE,
    resourceMetadataUrl: "https://nex.example/.well-known/oauth-protected-resource/api/mcp",
    extra: { userId: "user-test-id" },
  };
}

function request(body: unknown) {
  return new Request(RESOURCE, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function readMcpResponse(response: Response) {
  const text = await response.text();
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return JSON.parse(text) as unknown;
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) continue;
    try {
      const message = JSON.parse(data) as { result?: unknown; error?: unknown };
      if (message.result !== undefined || message.error !== undefined) return message;
    } catch { /* Ignore event frames that are not JSON-RPC responses. */ }
  }
  throw new Error("MCP response did not include a JSON-RPC result.");
}

async function toolResponse(name: string, args: unknown, id: number, scopes = SCOPES) {
  const handler = createMcpHandler((context) => createNexMcpServer(context), { legacy: "stateless", responseMode: "auto" });
  return handler.fetch(request({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  }), { authInfo: auth(scopes) });
}

async function callTool(name: string, args: unknown, id: number) {
  const response = await toolResponse(name, args, id);
  const body = await readMcpResponse(response) as { result?: { content?: Array<{ text?: string }> } };
  const text = body.result?.content?.[0]?.text;
  if (!text) throw new Error(`MCP tool ${name} returned no text result.`);
  return JSON.parse(text) as Record<string, unknown>;
}

describe("Nex MCP server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.bind.mockReturnValue({ all: db.all, first: db.first, run: db.run });
    db.first.mockReset().mockResolvedValue(null);
    db.all.mockReset().mockResolvedValue({ results: [] });
    db.run.mockReset().mockResolvedValue({ meta: { changes: 1 } });
    brands.ownedBrandId.mockReset().mockImplementation(async (_db: unknown, _userId: string, brandId?: string | null) => brandId ?? null);
    brands.brandTargetError.mockReset().mockResolvedValue(null);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("serves MCP tools through the official stateless HTTP handler", async () => {
    const handler = createMcpHandler((context) => createNexMcpServer(context), { legacy: "stateless", responseMode: "auto" });
    const response = await handler.fetch(request({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "Nex MCP test", version: "1.0.0" },
      },
    }), { authInfo: auth(SCOPES) });

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("2025-11-25");
  });

  it("refuses a write tool when OAuth grants only nex:read", async () => {
    const handler = createMcpHandler((context) => createNexMcpServer(context), { legacy: "stateless", responseMode: "auto" });
    const response = await handler.fetch(request({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "create_content", arguments: { title: "No autorizado" } },
    }), { authInfo: auth(["nex:read"]) });

    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain("insufficient_scope");
    expect(db.run).not.toHaveBeenCalled();
  });

  it("returns the stable identity for the authenticated Nex profile", async () => {
    db.first.mockResolvedValue({ id: "opaque-user-id", name: "Pablo", email: "pablo@example.com" });
    const profile = await callTool("get_profile", {}, 3);

    expect(profile).toEqual({ id: "opaque-user-id", name: "Pablo", email: "pablo@example.com" });
  });

  it("shows chunked video upload tools and does not offer arbitrary URL downloads", async () => {
    const handler = createMcpHandler((context) => createNexMcpServer(context), { legacy: "stateless", responseMode: "auto" });
    const response = await handler.fetch(request({ jsonrpc: "2.0", id: 4, method: "tools/list" }), { authInfo: auth(SCOPES) });
    const body = await readMcpResponse(response) as { result: { tools: Array<{ name: string }> } };
    const names = body.result.tools.map((tool) => tool.name);

    expect(names).toContain("update_content");
    expect(names).toContain("create_video_upload_url");
    expect(names).toContain("start_video_upload");
    expect(names).toContain("upload_video_part");
    expect(names).toContain("complete_video_upload");
    expect(names).toContain("list_social_accounts");
    expect(names).toContain("approve_video_content");
    expect(names).toContain("publish_social_video");
    expect(names).toContain("check_social_publish");
    expect(names).toContain("schedule_social_publish");
    expect(names).toContain("list_brands");
    expect(names).toContain("move_content_to_brand");
    expect(names).toContain("enrich_content_with_ai");
    expect(names).toHaveLength(21);
    expect(names).not.toContain("upload_content_from_url");
  });

  it("uploads a video through an owner-bound R2 multipart session", async () => {
    const pending = {
      id: "upload-row-id",
      content_id: "content-test-id",
      asset_key: "users/user-test-id/content/content-test-id/video-object",
      upload_id: "multipart-test",
      filename: "reel.mp4",
      content_type: "video/mp4",
      file_size: 1,
    };
    db.first
      .mockResolvedValueOnce({ id: "content-test-id" })
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ asset_key: null, can_replace: 1 });
    assets.createMultipartUpload.mockResolvedValue({ uploadId: "multipart-test", abort: vi.fn() });
    assets.resumeMultipartUpload.mockReturnValue({
      uploadPart: vi.fn().mockResolvedValue({ partNumber: 1, etag: "etag-1" }),
      complete: vi.fn().mockResolvedValue({ size: 1 }),
      abort: vi.fn().mockResolvedValue(undefined),
    });

    const started = await callTool("start_video_upload", {
      content_id: "content-test-id",
      filename: "reel.mp4",
      content_type: "video/mp4",
      file_size: 1,
    }, 5);
    expect(started).toMatchObject({ upload_id: "multipart-test", part_size: 8 * 1024 * 1024, part_count: 1 });

    const part = await callTool("upload_video_part", {
      content_id: "content-test-id",
      upload_id: "multipart-test",
      part_number: 1,
      data_base64: "eA==",
    }, 6);
    expect(part).toEqual({ part_number: 1, etag: "etag-1" });

    const completed = await callTool("complete_video_upload", {
      content_id: "content-test-id",
      upload_id: "multipart-test",
      parts: [{ part_number: 1, etag: "etag-1" }],
    }, 7);
    expect(completed).toMatchObject({ ok: true, content_id: "content-test-id", filename: "reel.mp4", file_size: 1 });
    expect(assets.resumeMultipartUpload).toHaveBeenCalledTimes(2);
    expect(db.batch).toHaveBeenCalledTimes(1);
  });

  it("creates a captioned draft, attaches binary video, and sends it to the selected accounts", async () => {
    const contentId = "test-upload-row-id";
    const draft = { id: contentId, title: "Un pulpo curioso", description: "Tres datos. #Pulpo" };
    const pending = {
      id: "hashed-upload-token",
      content_id: contentId,
      asset_key: "users/user-test-id/content/test-upload-row-id/video-object",
      upload_id: "multipart-test",
      filename: "pulpo.mp4",
      content_type: "video/mp4",
      file_size: 1,
    };
    db.first
      .mockResolvedValueOnce({ id: contentId })
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ asset_key: null, can_replace: 1 })
      .mockResolvedValueOnce({ ...draft, state: "aprobada" });
    assets.createMultipartUpload.mockResolvedValue({ uploadId: pending.upload_id, abort: vi.fn() });
    const uploadPart = vi.fn().mockResolvedValue({ partNumber: 1, etag: "etag-1" });
    assets.resumeMultipartUpload.mockReturnValue({
      uploadPart,
      complete: vi.fn().mockResolvedValue({ size: 1 }),
    });
    db.all.mockResolvedValueOnce({
      results: [
        { id: "ig-first", platform: "instagram", handle: "@ig1" },
        { id: "ig-second", platform: "instagram", handle: "@ig2" },
        { id: "tt-first", platform: "tiktok", handle: "@tiktok1" },
      ],
    });
    providers.instagram.mockImplementation(async (request: Request) => {
      const { action } = await request.clone().json() as { action: string };
      return Response.json({ jobId: "ig-job", status: action === "start" ? "processing" : "published" });
    });
    providers.tiktok.mockImplementation(async (request: Request) => {
      const { action } = await request.clone().json() as { action: string };
      return Response.json({ jobId: "tt-job", status: action === "start" ? "processing" : "awaiting_user", caption: draft.description });
    });

    const created = await callTool("create_content", { title: draft.title, description: draft.description }, 8);
    expect(created).toMatchObject({ ...draft, brand_id: null, state: "borrador", source_kind: "mcp", source_client: "nex-test-client" });
    expect(db.bind).toHaveBeenCalledWith(contentId, "user-test-id", null, draft.title, draft.description, null, "video", null, "mcp", "nex-test-client");
    const started = await callTool("start_video_upload", {
      content_id: contentId,
      filename: pending.filename,
      content_type: pending.content_type,
      file_size: pending.file_size,
    }, 9);
    expect(started).toMatchObject({ upload_id: pending.upload_id, upload_url: RESOURCE.href, upload_token: expect.stringMatching(/^nex_upload_/u) });
    expect(db.bind).toHaveBeenCalledWith(await sha256Hex(String(started.upload_token)), contentId, "user-test-id", expect.any(String), pending.upload_id, pending.filename, pending.content_type, pending.file_size);

    const uploadUrl = new URL(String(started.upload_url));
    uploadUrl.searchParams.set("part_number", "1");
    const binaryPart = await handleMcpRequest(new Request(uploadUrl, {
      method: "PUT",
      headers: { authorization: `Bearer ${started.upload_token}`, "content-length": "1" },
      body: new Uint8Array([7]),
    }));
    expect(binaryPart.status).toBe(200);
    expect(binaryPart.headers.get("cache-control")).toBe("no-store");
    expect(await binaryPart.json()).toEqual({ part_number: 1, etag: "etag-1" });
    expect(uploadPart).toHaveBeenCalledWith(1, expect.any(ReadableStream));

    expect(await callTool("complete_video_upload", {
      content_id: contentId,
      upload_id: pending.upload_id,
      parts: [{ part_number: 1, etag: "etag-1" }],
    }, 10)).toMatchObject({ ok: true, content_id: contentId });
    expect(await callTool("approve_video_content", { content_id: contentId, confirm_approve: true }, 11))
      .toEqual({ ...draft, state: "aprobada" });
    expect(await callTool("list_social_accounts", {}, 12)).toEqual([
      { id: "ig-first", platform: "instagram", handle: "@ig1" },
      { id: "ig-second", platform: "instagram", handle: "@ig2" },
      { id: "tt-first", platform: "tiktok", handle: "@tiktok1" },
    ]);

    for (const [platform, accountId, jobId, status, handler] of [
      ["instagram", "ig-second", "ig-job", "published", providers.instagram],
      ["tiktok", "tt-first", "tt-job", "awaiting_user", providers.tiktok],
    ] as const) {
      db.first.mockResolvedValueOnce({ provider: "nex" });
      expect(await callTool("publish_social_video", {
        platform,
        content_id: contentId,
        account_id: accountId,
        confirm_publish: true,
      }, 13)).toMatchObject({ platform, provider: "nex", jobId, status: "processing" });
      const [request, user] = handler.mock.calls[0] ?? [];
      expect(user).toBe("user-test-id");
      expect(await request.clone().json()).toEqual({ action: "start", contentId, accountId });
      expect(await callTool("check_social_publish", { platform, job_id: jobId }, 14)).toMatchObject({ platform, jobId, status });
    }
  });

  it("requires publish scope and explicit confirmation before invoking any social provider", async () => {
    const input = { platform: "tiktok", content_id: "video", account_id: "account", confirm_publish: true };
    const forbidden = await toolResponse("publish_social_video", input, 15, ["nex:write"]);
    expect(forbidden.status).toBe(403);
    const unconfirmed = await toolResponse("publish_social_video", { ...input, confirm_publish: false }, 16);
    expect(await readMcpResponse(unconfirmed)).toMatchObject({ result: { isError: true } });
    expect(providers.instagram).not.toHaveBeenCalled();
    expect(providers.tiktok).not.toHaveBeenCalled();
  });

  it("requires a valid binary upload token tied to an active upload", async () => {
    const createRequest = (token: string) => new Request("https://nex.example/api/mcp?part_number=1", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-length": "1" },
      body: new Uint8Array([7]),
    });
    expect((await putMcpVideoPart(createRequest("nex_access_unauthorized"))).status).toBe(401);
    expect(db.first).not.toHaveBeenCalled();
    expect((await putMcpVideoPart(createRequest(`nex_upload_${"a".repeat(43)}`))).status).toBe(401);
    expect(assets.resumeMultipartUpload).not.toHaveBeenCalled();
  });

  it("returns the reason a provider could not start and preserves reviewable final states", async () => {
    db.first.mockResolvedValueOnce({ provider: "nex" });
    providers.instagram
      .mockResolvedValueOnce(Response.json({ error: "La autorización de Instagram venció." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ jobId: "ig-job", status: "needs_review", error: "Revisa Instagram." }, { status: 502 }));
    const response = await toolResponse("publish_social_video", {
      platform: "instagram",
      content_id: "video",
      account_id: "account",
      confirm_publish: true,
    }, 17);
    expect(await readMcpResponse(response)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: "La autorización de Instagram venció." }] },
    });
    expect(await callTool("check_social_publish", { platform: "instagram", job_id: "ig-job" }, 18))
      .toMatchObject({ status: "needs_review", error: "Revisa Instagram." });
  });

  it("selects the owned Buffer account and preserves legacy Instagram call shapes", async () => {
    const destination = { id: "ig-buffer", platform: "instagram", provider: "buffer", handle: "@ig-buffer" };
    db.all.mockResolvedValueOnce({ results: [destination] }).mockResolvedValueOnce({ results: [destination] });
    expect(await callTool("list_social_accounts", { platform: "instagram", provider: "buffer" }, 19)).toEqual([destination]);
    expect(db.bind).toHaveBeenLastCalledWith("user-test-id", "instagram", "instagram", "buffer", "buffer", null, null, "test-org");
    expect(await callTool("list_instagram_accounts", {}, 20)).toEqual([destination]);
    expect(db.bind).toHaveBeenLastCalledWith("user-test-id", "test-org");

    db.first.mockResolvedValueOnce({ provider: "buffer" }).mockResolvedValueOnce({ id: "buffer-job" });
    providers.buffer.mockImplementation(async (request: Request, owner: string) => {
      expect(owner).toBe("user-test-id");
      const payload = await request.json() as { platform: string; action: string; jobId?: string };
      expect(payload.platform).toBe("instagram");
      if (payload.action === "start") expect(payload).toMatchObject({ contentId: "video", accountId: destination.id });
      if (payload.action === "check") expect(payload.jobId).toBe("buffer-job");
      return Response.json({ jobId: "buffer-job", status: payload.action === "start" ? "queued" : "published" });
    });
    expect(await callTool("publish_instagram_reel", {
      content_id: "video", account_id: destination.id, confirm_publish: true,
    }, 21)).toMatchObject({ provider: "buffer", platform: "instagram", jobId: "buffer-job", status: "queued" });
    expect(db.bind).toHaveBeenLastCalledWith(destination.id, "user-test-id", "instagram");
    expect(await callTool("check_instagram_publish", { job_id: "buffer-job" }, 22))
      .toMatchObject({ provider: "buffer", platform: "instagram", jobId: "buffer-job", status: "published" });
    expect(db.bind).toHaveBeenLastCalledWith("buffer-job", "user-test-id", "instagram");
    expect(providers.instagram).not.toHaveBeenCalled();
  });

  it("rejects a provider mismatch and Buffer jobs outside the selected account platform", async () => {
    db.first.mockResolvedValueOnce({ provider: "nex" });
    const mismatched = await toolResponse("publish_social_video", {
      platform: "tiktok", provider: "buffer", content_id: "video", account_id: "account", confirm_publish: true,
    }, 23);
    const wrongJob = await toolResponse("check_social_publish", {
      platform: "tiktok", provider: "buffer", job_id: "instagram-job",
    }, 24);
    expect(await readMcpResponse(mismatched)).toMatchObject({ result: { isError: true } });
    expect(await readMcpResponse(wrongJob)).toMatchObject({ result: { isError: true } });
    expect(providers.buffer).not.toHaveBeenCalled();
    expect(providers.tiktok).not.toHaveBeenCalled();
  });

  it("lists active brands with counts", async () => {
    db.all.mockResolvedValueOnce({
      results: [
        { id: "brand-1", name: "Café Sur", description: "Recetas", color: "#14532d", content_count: 4, account_count: 2 },
      ],
    });
    const list = await callTool("list_brands", {}, 25);

    expect(db.bind).toHaveBeenCalledWith("user-test-id");
    expect(list).toEqual([
      { id: "brand-1", name: "Café Sur", description: "Recetas", color: "#14532d", content_count: 4, account_count: 2 },
    ]);
  });

  it("filters list_content by brand_id and library filter", async () => {
    db.all.mockResolvedValueOnce({
      results: [
        {
          id: "c-ready",
          brand_id: "brand-1",
          title: "Lista",
          state: "aprobada",
          scheduled_at: null,
          schedule_error: null,
          schedule_status: null,
          asset_key: "users/u/c-ready/v1",
        },
        {
          id: "c-draft",
          brand_id: "brand-1",
          title: "Borrador",
          state: "borrador",
          scheduled_at: null,
          schedule_error: null,
          schedule_status: null,
          asset_key: null,
        },
      ],
    });

    const filtered = await callTool("list_content", { brand_id: "brand-1", filter: "listas" }, 26);
    expect(db.bind).toHaveBeenCalledWith("user-test-id", "brand-1");
    expect(filtered).toEqual([
      {
        id: "c-ready",
        brand_id: "brand-1",
        title: "Lista",
        state: "aprobada",
        scheduled_at: null,
        schedule_error: null,
        schedule_status: null,
      },
    ]);
  });

  it("validates brand ownership when creating or moving content", async () => {
    brands.ownedBrandId.mockResolvedValueOnce("brand-1");
    const created = await callTool("create_content", { title: "Pieza de marca", brand_id: "brand-1" }, 27);
    expect(brands.ownedBrandId).toHaveBeenCalledWith(expect.anything(), "user-test-id", "brand-1");
    expect(created).toMatchObject({ brand_id: "brand-1", state: "borrador", title: "Pieza de marca" });

    brands.ownedBrandId.mockResolvedValueOnce(null);
    const moved = await callTool("move_content_to_brand", { content_id: "c-1", brand_id: null }, 28);
    expect(moved).toEqual({ ok: true, content_id: "c-1", brand_id: null });
    expect(db.bind).toHaveBeenLastCalledWith(null, "c-1", "user-test-id");

    brands.ownedBrandId.mockRejectedValueOnce(new Error("No se encontró la marca."));
    const missingBrand = await toolResponse("move_content_to_brand", { content_id: "c-1", brand_id: "nope" }, 29);
    expect(await readMcpResponse(missingBrand)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: "No se encontró la marca." }] },
    });
  });

  it("filters social accounts by brand_id and blocks cross-brand publish or schedule", async () => {
    db.all.mockResolvedValueOnce({
      results: [{ id: "tt-brand", platform: "tiktok", provider: "nex", handle: "@sur", brand_id: "brand-1", brand_name: "Café Sur" }],
    });
    expect(await callTool("list_social_accounts", { brand_id: "brand-1" }, 30)).toEqual([
      { id: "tt-brand", platform: "tiktok", provider: "nex", handle: "@sur", brand_id: "brand-1", brand_name: "Café Sur" },
    ]);
    expect(db.bind).toHaveBeenLastCalledWith("user-test-id", null, null, null, null, "brand-1", "brand-1", "test-org");

    const mismatchMessage = "Esta pieza es de la marca «Norte» y la cuenta pertenece a «Café Sur». Elige una cuenta de la misma marca.";
    db.first.mockResolvedValueOnce({ provider: "nex" });
    brands.brandTargetError.mockResolvedValueOnce(mismatchMessage);
    const blockedPublish = await toolResponse("publish_social_video", {
      platform: "tiktok",
      content_id: "c-norte",
      account_id: "tt-brand",
      confirm_publish: true,
    }, 31);
    expect(await readMcpResponse(blockedPublish)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: mismatchMessage }] },
    });
    expect(providers.tiktok).not.toHaveBeenCalled();

    db.first
      .mockResolvedValueOnce({
        state: "aprobada",
        scheduled_at: null,
        publish_account_id: null,
        schedule_status: null,
        schedule_error: null,
        asset_key: "users/u/c-norte/v1",
        asset_content_type: "video/mp4",
      })
      .mockResolvedValueOnce({ id: "tt-brand" });
    brands.brandTargetError.mockResolvedValueOnce(mismatchMessage);
    const blockedSchedule = await toolResponse("schedule_social_publish", {
      id: "c-norte",
      scheduled_at: new Date(Date.now() + 3600_000).toISOString(),
      account_id: "tt-brand",
      confirm_publish: true,
    }, 32);
    expect(await readMcpResponse(blockedSchedule)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: mismatchMessage }] },
    });
    expect(db.run).not.toHaveBeenCalled();
    const hermesCreated = await callTool("create_content", { title: "Pieza Hermes", source_client: "Hermes Agent" }, 31);
    expect(hermesCreated).toMatchObject({ title: "Pieza Hermes", source_kind: "mcp", source_client: "Hermes Agent" });
    expect(db.bind).toHaveBeenCalledWith("test-upload-row-id", "user-test-id", null, "Pieza Hermes", null, null, "video", null, "mcp", "Hermes Agent");
  });

  it("enforces strict profile isolation when content or account has mismatched or unassigned brand_id", async () => {
    // 1. Content in brand-a, TikTok account in brand-b -> rejected before provider call
    db.first
      .mockResolvedValueOnce({ provider: "nex", brand_id: "brand-b" })
      .mockResolvedValueOnce({ brand_id: "brand-a" });
    const crossBrandPublish = await toolResponse("publish_social_video", {
      platform: "tiktok",
      content_id: "c-brand-a",
      account_id: "tt-brand-b",
      confirm_publish: true,
    }, 33);
    expect(await readMcpResponse(crossBrandPublish)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: expect.stringContaining("no se permite cruzar perfiles") }] },
    });
    expect(providers.tiktok).not.toHaveBeenCalled();

    // 2. Content in brand-a, account has no brand assigned (brand_id: null) -> rejected
    db.first
      .mockResolvedValueOnce({ provider: "nex", brand_id: null })
      .mockResolvedValueOnce({ brand_id: "brand-a" });
    const unassignedAccountPublish = await toolResponse("publish_social_video", {
      platform: "instagram",
      content_id: "c-brand-a",
      account_id: "ig-unassigned",
      confirm_publish: true,
    }, 34);
    expect(await readMcpResponse(unassignedAccountPublish)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: expect.stringContaining("no tiene perfil asignado") }] },
    });
    expect(providers.instagram).not.toHaveBeenCalled();

    // 3. Schedule rejected when content is in brand-a and account is in brand-b
    db.first
      .mockResolvedValueOnce({
        brand_id: "brand-a",
        state: "aprobada",
        scheduled_at: null,
        publish_account_id: null,
        schedule_status: null,
        schedule_error: null,
        asset_key: "users/u/c-brand-a/v1",
        asset_content_type: "video/mp4",
      })
      .mockResolvedValueOnce({ id: "tt-brand-b", brand_id: "brand-b" });
    const crossBrandSchedule = await toolResponse("schedule_social_publish", {
      id: "c-brand-a",
      scheduled_at: new Date(Date.now() + 3600_000).toISOString(),
      account_id: "tt-brand-b",
      confirm_publish: true,
    }, 35);
    expect(await readMcpResponse(crossBrandSchedule)).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: expect.stringContaining("no se permite cruzar perfiles") }] },
    });
    expect(db.run).not.toHaveBeenCalled();
  });

  it("creates a one-time direct video upload URL and accepts binary PUT without base64", async () => {
    db.first.mockResolvedValueOnce({ id: "c-direct", can_replace: 1 });
    const created = await callTool("create_video_upload_url", {
      content_id: "c-direct",
      filename: "dato-curioso.mp4",
      content_type: "video/mp4",
      size_bytes: 1024,
    }, 36);

    expect(created).toMatchObject({
      upload_url: expect.stringMatching(/^https:\/\/nex\.example\/api\/mcp\/upload\/nex_direct_[A-Za-z0-9_-]{43}$/),
      method: "PUT",
      headers: { "Content-Type": "video/mp4" },
      curl_command: expect.stringContaining("curl -X PUT"),
      powershell_command: expect.stringContaining("Invoke-RestMethod -Method Put"),
    });

    const uploadUrl = new URL(String(created.upload_url));
    const token = uploadUrl.pathname.split("/").pop()!;

    // Successful one-time PUT upload
    db.first
      .mockResolvedValueOnce({
        user_id: "user-test-id",
        content_id: "c-direct",
        filename: "dato-curioso.mp4",
        content_type: "video/mp4",
        max_bytes: 1024,
      })
      .mockResolvedValueOnce({ asset_key: null, can_replace: 1 })
      .mockResolvedValueOnce({ name: "Pablo", email: "pablo@example.com" });
    assets.put.mockResolvedValueOnce({ size: 512 });

    const putRes = await handleMcpDirectUpload(
      new Request(uploadUrl, {
        method: "PUT",
        headers: { "content-type": "video/mp4", "content-length": "512" },
        body: new Uint8Array(512),
      }),
      token,
    );
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual({
      ok: true,
      content_id: "c-direct",
      filename: "dato-curioso.mp4",
      content_type: "video/mp4",
      size_bytes: 512,
    });
    expect(assets.put).toHaveBeenCalledTimes(1);

    // Reused / expired token returns 401
    db.first.mockResolvedValueOnce(null);
    const reusedRes = await handleMcpDirectUpload(
      new Request(uploadUrl, {
        method: "PUT",
        headers: { "content-type": "video/mp4", "content-length": "512" },
        body: new Uint8Array(512),
      }),
      token,
    );
    expect(reusedRes.status).toBe(401);
  });

  it("updates existing content text fields via update_content", async () => {
    const empty = await toolResponse("update_content", { content_id: "c-1" }, 37);
    expect(await readMcpResponse(empty)).toMatchObject({
      result: { isError: true },
    });

    const updatedRow = {
      id: "c-1",
      brand_id: "brand-1",
      title: "Título nuevo",
      description: "Descripción nueva",
      script: "Guion editado",
      type: "video",
      state: "borrador",
      channels: "Instagram, TikTok",
      updated_at: "2026-12-13 15:35:00",
    };
    db.first
      .mockResolvedValueOnce(updatedRow)
      .mockResolvedValueOnce({ name: "Pablo", email: "pablo@example.com" });

    const res = await callTool("update_content", {
      content_id: "c-1",
      title: "Título nuevo",
      description: "Descripción nueva",
      script: "Guion editado",
      channels: "Instagram, TikTok",
    }, 38);
    expect(res).toEqual(updatedRow);
    expect(db.bind).toHaveBeenCalledWith("Título nuevo", "Descripción nueva", "Guion editado", "Instagram, TikTok", "c-1", "user-test-id");
  });
});
