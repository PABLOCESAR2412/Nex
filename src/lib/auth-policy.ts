import { env } from "cloudflare:workers";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// The only account allowed to use Nex. It comes from the NEX_ALLOWED_EMAIL variable
// (wrangler.jsonc `vars`), so changing the owner does not need a code change.
// When the variable is missing nobody is allowed in.
export function allowedAccountEmail(): string | null {
  const value = (env as { NEX_ALLOWED_EMAIL?: string }).NEX_ALLOWED_EMAIL;
  const email = typeof value === "string" ? normalizeEmail(value) : "";
  return email || null;
}

export function isAllowedAccountEmail(email: string | null | undefined): boolean {
  const allowed = allowedAccountEmail();
  return !!allowed && typeof email === "string" && normalizeEmail(email) === allowed;
}
