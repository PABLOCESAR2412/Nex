import { createFileRoute } from "@tanstack/react-router";
import { handleMcpDirectUpload } from "../lib/mcp-server";

export const Route = createFileRoute("/api/mcp/upload/$token")({
  server: {
    handlers: {
      PUT: ({ request, params }) => handleMcpDirectUpload(request, params.token),
    },
  },
});
