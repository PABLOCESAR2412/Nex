import { getRequestHeader } from "@tanstack/react-start/server";
import { getRuntimeEnv } from "./db";

export const LOGIN_RATE_LIMIT_MESSAGE = "Demasiados intentos. Espera un minuto y vuelve a intentarlo.";

// Limits sign-in attempts per IP and per email using the NEX_LOGIN_LIMITER binding.
// Without the binding (local development) nothing is limited.
export async function assertLoginAllowed(email: string): Promise<void> {
  const limiter = getRuntimeEnv().NEX_LOGIN_LIMITER;
  if (!limiter) return;
  const normalizedEmail = email.trim().toLowerCase();
  const ip = getRequestHeader("cf-connecting-ip") ?? "unknown";
  const [byIp, byEmail] = await Promise.all([
    limiter.limit({ key: `nex-login-ip:${ip}` }),
    limiter.limit({ key: `nex-login-email:${normalizedEmail}` }),
  ]);
  if (!byIp.success || !byEmail.success) throw new Error(LOGIN_RATE_LIMIT_MESSAGE);
}
