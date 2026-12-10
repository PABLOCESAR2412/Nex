import type { ReactNode } from "react";
import { Icon } from "./studio-shell";
import type { ContentState } from "../lib/content";
import type { SocialAccountSummary } from "../lib/social";

export const stateLabels: Record<ContentState, string> = {
  borrador: "Borrador",
  en_revision: "En revisión",
  aprobada: "Aprobada",
  programada: "Programada",
  publicada: "Publicada",
};

export function formatFileSize(size: number | null) {
  if (!size) return "";
  if (size >= 1024 * 1024 * 1024) return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.ceil(size / 1024))} KB`;
}

export function SocialIcon({ platform }: { platform: string }) {
  if (platform === "Instagram") {
    return (
      <svg
        className="icon social-icon instagram-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (platform === "TikTok") {
    return (
      <svg
        className="icon social-icon tiktok-icon"
        viewBox="0 0 24 24"
        fill="currentColor"
        stroke="none"
        aria-hidden="true"
      >
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.75a8.18 8.18 0 0 0 4.76 1.52V6.84a4.84 4.84 0 0 1-1-.15Z" />
      </svg>
    );
  }
  if (platform === "Buffer") return <Icon className="icon social-icon"><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" /></Icon>;
  if (platform === "YouTube") return <Icon className="icon social-icon youtube-icon"><rect x="2.5" y="5" width="19" height="14" rx="4" /><path d="m10 9 5 3-5 3z" /></Icon>;
  return <Icon className="icon social-icon"><circle cx="12" cy="12" r="9" /><path d="M8 12h8M12 8v8" /></Icon>;
}

export function PageSection({ title, detail, children, className = "" }: { title: string; detail?: string; children: ReactNode; className?: string }) {
  return <section className={`page-section ${className}`}><div className="page-section-heading"><div><h2>{title}</h2>{detail && <p>{detail}</p>}</div></div>{children}</section>;
}

export function accountLabel(account: SocialAccountSummary, accounts: SocialAccountSummary[]) {
  const duplicate = accounts.some((other) => other.id !== account.id && other.provider === account.provider
    && other.platform === account.platform && other.handle === account.handle);
  return duplicate ? `${account.handle} · ${account.id.slice(-6)}` : account.handle;
}

export function providerLabel(account: SocialAccountSummary) {
  return account.provider === "buffer" ? "Buffer" : "Conexión directa";
}
