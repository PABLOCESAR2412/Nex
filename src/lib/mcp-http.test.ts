import { beforeEach, describe, expect, it, vi } from "vitest";
import { addOpenAiToolSecuritySchemes, handleMcpOptionsRequest, handleMcpRequest } from "./mcp-http";

const mocks = vi.hoisted(() => ({ resolveMcpAccessToken: vi.fn() }));

vi.mock("./mcp-oauth", () => ({
  resolveMcpAccessToken: mocks.resolveMcpAccessToken,
}));

function request(headers: Record<string, string> = {}, body: unknown = { jsonrpc: "2.0", id: 1, method: "ping" }) {
  return new Request("https://nex.example/api/mcp", {
    method: "POST",
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function readRpcResponse(response: Response) {
  const text = await response.text();
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return JSON.parse(text) as unknown;
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data) continue;
    try {
      const message = JSON.parse(data) as { result?: unknown; error?: unknown };
      if (message.result !== undefined || message.error !== undefined) return message;
    } catch { /* Ignore non-result events. */ }
  }
  throw new Error("MCP response did not include a JSON-RPC result.");
}

describe("MCP HTTP authorization gate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("advertises protected-resource metadata when authorization is missing", async () => {
    const response = await handleMcpRequest(request());

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://nex.example/.well-known/oauth-protected-resource/api/mcp"',
    );
  });

  it("returns an invalid-token challenge for an unrecognized bearer token", async () => {
    const token = `nex_access_${"a".repeat(43)}`;
    mocks.resolveMcpAccessToken.mockResolvedValue(null);

    const response = await handleMcpRequest(request({ authorization: `Bearer ${token}` }));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("invalid_token");
    expect(mocks.resolveMcpAccessToken).toHaveBeenCalledWith(token, "https://nex.example");
  });

  it("rejects a cross-origin request before token lookup", async () => {
    const response = await handleMcpRequest(request({ origin: "https://attacker.example" }));

    expect(response.status).toBe(403);
    expect(mocks.resolveMcpAccessToken).not.toHaveBeenCalled();
  });

  it("allows ChatGPT preflight requests and rejects other browser origins", () => {
    const chatgpt = handleMcpOptionsRequest(new Request("https://nex.example/api/mcp", {
      method: "OPTIONS",
      headers: { origin: "https://chatgpt.com" },
    }));
    expect(chatgpt.status).toBe(204);
    expect(chatgpt.headers.get("access-control-allow-origin")).toBe("https://chatgpt.com");

    const attacker = handleMcpOptionsRequest(new Request("https://nex.example/api/mcp", {
      method: "OPTIONS",
      headers: { origin: "https://attacker.example" },
    }));
    expect(attacker.status).toBe(403);
  });

  it("declares OAuth scopes per tool for ChatGPT", async () => {
    const response = await addOpenAiToolSecuritySchemes(Response.json({
      jsonrpc: "2.0",
      id: 1,
      result: { tools: [{ name: "get_profile" }, { name: "publish_instagram_reel" }, { name: "external_tool" }] },
    }));
    const body = await response.json() as { result: { tools: Array<{ name: string; securitySchemes?: unknown }> } };

    expect(body.result.tools[0]?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:read"] }]);
    expect(body.result.tools[1]?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:publish"] }]);
    expect(body.result.tools[2]?.securitySchemes).toBeUndefined();
  });

  it.each(["2025-11-25", "2026-07-28"])("serves all 20 tools over MCP %s without pagination", async (version) => {
    const token = `nex_access_${"a".repeat(43)}`;
    mocks.resolveMcpAccessToken.mockResolvedValue({
      token,
      clientId: "chatgpt-client",
      scopes: ["nex:read"],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      resource: new URL("https://nex.example/api/mcp"),
      resourceMetadataUrl: "https://nex.example/.well-known/oauth-protected-resource/api/mcp",
      extra: { userId: "user-test-id" },
    });

    const modern = version === "2026-07-28";
    const response = await handleMcpRequest(request({
      authorization: `Bearer ${token}`,
      origin: "https://chatgpt.com",
      "mcp-protocol-version": version,
      ...(modern ? { "mcp-method": "tools/list" } : {}),
    }, {
      jsonrpc: "2.0", id: 6, method: "tools/list",
      ...(modern ? { params: { _meta: {
        "io.modelcontextprotocol/protocolVersion": version,
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "1.0.0" },
      } } } : {}),
    }));

    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://chatgpt.com");
    const body = await readRpcResponse(response) as { result: { nextCursor?: string; tools: Array<{ name: string; securitySchemes?: unknown; _meta?: Record<string, unknown> }> } };
    const tools = new Map(body.result.tools.map((tool) => [tool.name, tool]));
    expect(body.result.nextCursor).toBeUndefined();
    expect(tools.size).toBe(21);
    expect(tools.get("update_content")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:write"] }]);
    expect(tools.get("enrich_content_with_ai")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:write"] }]);
    expect(tools.get("create_video_upload_url")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:write"] }]);
    expect(tools.get("get_profile")).toMatchObject({
      securitySchemes: [{ type: "oauth2", scopes: ["nex:read"] }],
      _meta: { "openai/profile": true },
    });
    expect(tools.get("list_brands")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:read"] }]);
    expect(tools.get("move_content_to_brand")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:write"] }]);
    expect(tools.get("publish_instagram_reel")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:publish"] }]);
    expect(tools.get("list_social_accounts")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:read"] }]);
    expect(tools.get("approve_video_content")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:publish"] }]);
    expect(tools.get("publish_social_video")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:publish"] }]);
    expect(tools.get("check_social_publish")?.securitySchemes).toEqual([{ type: "oauth2", scopes: ["nex:publish"] }]);
  });

  it("adds tool security schemes to MCP server-sent events", async () => {
    const response = new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [{ name: "create_content" }] } })}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
    const decorated = await addOpenAiToolSecuritySchemes(response);
    const body = await decorated.text();

    expect(body).toContain('"securitySchemes":[{"type":"oauth2","scopes":["nex:write"]}]');
    expect(body).toContain("event: message");
  });
});
