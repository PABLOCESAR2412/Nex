// Shared vocabulary for the social publishing jobs of every provider (Instagram, TikTok, Buffer).
//
//   creating ─► processing ─► publishing ─► published
//        │           │              │
//        └───────────┴──► failed    └──► needs_review   (the provider gave no confirmation)
//   processing ─► awaiting_user ─► published            (TikTok inbox / Buffer approval)

export const PUBLISH_STATUSES = ["creating", "processing", "publishing", "awaiting_user", "published", "failed", "needs_review"] as const;
export type PublishStatus = (typeof PUBLISH_STATUSES)[number];

export type SocialProvider = "nex" | "buffer";
export type SocialPlatformKey = "instagram" | "tiktok";

// Jobs the provider is still working on: the scheduled task keeps checking them.
export const IN_FLIGHT_STATUSES = ["creating", "processing", "publishing"] as const;
// Jobs that need a person: surfaced in the interface and in the logs.
export const ATTENTION_STATUSES = ["failed", "needs_review"] as const;

export const STALE_JOB_MS = 300_000;

export function isInFlight(status: string) {
  return (IN_FLIGHT_STATUSES as readonly string[]).includes(status);
}

export function needsAttention(status: string) {
  return (ATTENTION_STATUSES as readonly string[]).includes(status);
}

// D1 stores both `YYYY-MM-DD HH:MM:SS` (datetime('now')) and ISO strings.
export function parseDbTimestamp(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  const iso = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  return new Date(iso.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z").getTime();
}

export function isStale(updatedAt: string | null | undefined, now = Date.now(), maxAgeMs = STALE_JOB_MS) {
  const time = parseDbTimestamp(updatedAt);
  return Number.isFinite(time) && now - time > maxAgeMs;
}

// A job stuck in `creating` never reached the provider (safe to retry); one stuck in `publishing` might have.
export function staleOutcome(status: "creating" | "publishing") {
  return status === "creating"
    ? { status: "failed" as const, message: "Instagram no confirmó la preparación del video. Puedes volver a intentarlo." }
    : { status: "needs_review" as const, message: "Instagram no confirmó el resultado. Revisa la cuenta antes de intentar publicar otra vez." };
}
