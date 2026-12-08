import { env } from "cloudflare:workers";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(normalizeEmail(email));
}

// Kept for backward compatibility if any caller still references NEX_ALLOWED_EMAIL.
export function allowedAccountEmail(): string | null {
  const value = (env as { NEX_ALLOWED_EMAIL?: string }).NEX_ALLOWED_EMAIL;
  const email = typeof value === "string" ? normalizeEmail(value) : "";
  return email || null;
}

export function allowedAccountEmails(): string[] | null {
  const value = (env as { NEX_ALLOWED_EMAILS?: string }).NEX_ALLOWED_EMAILS;
  if (typeof value !== "string") return null;
  const list = value.split(",").map(normalizeEmail).filter(Boolean);
  return list.length > 0 ? list : null;
}

export function isAllowedAccountEmail(email: string | null | undefined): boolean {
  if (typeof email !== "string") return false;
  const normalized = normalizeEmail(email);
  if (!normalized || !EMAIL_PATTERN.test(normalized)) return false;
  const allowlist = allowedAccountEmails();
  if (!allowlist) return true;
  return allowlist.includes(normalized);
}
