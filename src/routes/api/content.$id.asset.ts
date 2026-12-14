import { createFileRoute } from "@tanstack/react-router";
import { getCurrentSession } from "../../lib/auth";
import { getAssets, getDb } from "../../lib/db";

type AssetRecord = {
  asset_key: string | null;
  asset_name: string | null;
  asset_content_type: string | null;
};

function buildAssetHeaders(asset: AssetRecord, object: R2Object) {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", asset.asset_content_type ?? "application/octet-stream");
  headers.set("etag", object.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", "private, max-age=300");
  headers.set("x-content-type-options", "nosniff");

  const filename = (asset.asset_name ?? "archivo").replace(/[\r\n\\"]/g, "_");
  const disposition = asset.asset_content_type === "application/pdf" ? "attachment" : "inline";
  headers.set(
    "content-disposition",
    `${disposition}; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(asset.asset_name ?? "archivo")}`,
  );
  return headers;
}

function parseByteRange(rangeHeader: string, totalSize: number): { offset: number; length: number } | "invalid" {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || totalSize <= 0) return "invalid";
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return "invalid";

  let start: number;
  let end: number;
  if (!startStr) {
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(startStr);
    end = endStr ? Math.min(Number(endStr), totalSize - 1) : totalSize - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= totalSize || end < start) {
      return "invalid";
    }
  }
  return { offset: start, length: end - start + 1 };
}

async function loadOwnedAsset(id: string, userId: string): Promise<AssetRecord | null> {
  const asset = await getDb()
    .prepare("SELECT asset_key, asset_name, asset_content_type FROM content_items WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<AssetRecord>();
  return asset?.asset_key ? asset : null;
}

export const Route = createFileRoute("/api/content/$id/asset")({
  server: {
    handlers: {
      HEAD: async ({ params }) => {
        const session = await getCurrentSession();
        if (!session) return new Response("Unauthorized", { status: 401 });
        const asset = await loadOwnedAsset(params.id, session.userId);
        if (!asset?.asset_key) return new Response("Not found", { status: 404 });

        const object = await getAssets().head(asset.asset_key);
        if (!object) return new Response("Not found", { status: 404 });

        const headers = buildAssetHeaders(asset, object);
        headers.set("content-length", String(object.size));
        return new Response(null, { status: 200, headers });
      },
      GET: async ({ request, params }) => {
        const session = await getCurrentSession();
        if (!session) return new Response("Unauthorized", { status: 401 });
        const asset = await loadOwnedAsset(params.id, session.userId);
        if (!asset?.asset_key) return new Response("Not found", { status: 404 });

        const bucket = getAssets();
        const rangeHeader = request.headers.get("range");
        if (rangeHeader) {
          const head = await bucket.head(asset.asset_key);
          if (!head) return new Response("Not found", { status: 404 });

          const parsed = parseByteRange(rangeHeader, head.size);
          if (parsed === "invalid") {
            return new Response(null, {
              status: 416,
              headers: {
                "content-range": `bytes */${head.size}`,
                "accept-ranges": "bytes",
                "cache-control": "private, max-age=300",
              },
            });
          }

          const object = await bucket.get(asset.asset_key, { range: parsed });
          if (!object) return new Response("Not found", { status: 404 });

          const headers = buildAssetHeaders(asset, object);
          headers.set("content-range", `bytes ${parsed.offset}-${parsed.offset + parsed.length - 1}/${head.size}`);
          headers.set("content-length", String(parsed.length));
          return new Response(object.body, { status: 206, headers });
        }

        const object = await bucket.get(asset.asset_key);
        if (!object) return new Response("Not found", { status: 404 });

        const headers = buildAssetHeaders(asset, object);
        headers.set("content-length", String(object.size));
        return new Response(object.body, { status: 200, headers });
      },
    },
  },
});
