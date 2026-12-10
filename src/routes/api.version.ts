import { createFileRoute } from "@tanstack/react-router";
import { APP_VERSION } from "../lib/version";

export const Route = createFileRoute("/api/version")({
  server: {
    handlers: {
      GET: async () =>
        Response.json(
          { version: APP_VERSION },
          { headers: { "cache-control": "no-store" } },
        ),
    },
  },
});
