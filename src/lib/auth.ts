// src/lib/auth.ts
import { createMiddleware, createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDb, getRuntimeEnv, newId } from "./db";
import { readSessionToken, setSessionCookie, clearSessionCookie } from "./session";
import { hashPassword, verifyPassword } from "./password";
import { isAllowedAccountEmail, normalizeEmail } from "./auth-policy";
import { assertLoginAllowed } from "./login-limit";
import { sha256Hex } from "./instagram";
import { isEmailConfigured, sendPasswordResetEmail } from "./email";

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_CODE_LIFETIME_MS = 15 * 60 * 1000;
const RECOVERY_CODE_COUNT = 8;
// Excludes 0, 1, I, L, O to avoid visual ambiguity when users transcribe codes.
const RECOVERY_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const PASSWORD_POLICY_ERROR =
  "La contraseña debe tener entre 8 y 128 caracteres, con al menos una letra y un número.";

export function validateStrongPassword(password: string): string | null {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return PASSWORD_POLICY_ERROR;
  }
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) {
    return PASSWORD_POLICY_ERROR;
  }
  return null;
}

export function assertStrongPassword(password: string): void {
  const error = validateStrongPassword(password);
  if (error) throw new Error(error);
}

export function normalizeRecoveryCode(code: string): string {
  return code.trim().toUpperCase().replace(/[\s-]+/g, "");
}

function randomAlphabetChar(): string {
  const limit = Math.floor(256 / RECOVERY_ALPHABET.length) * RECOVERY_ALPHABET.length;
  const buf = new Uint8Array(1);
  let byte: number;
  do {
    crypto.getRandomValues(buf);
    byte = buf[0];
  } while (byte >= limit);
  return RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length];
}

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let raw = "";
    for (let i = 0; i < 8; i++) raw += randomAlphabetChar();
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return Array.from(codes);
}

export function generateNumericResetCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  let value: number;
  do {
    crypto.getRandomValues(buf);
    value = buf[0];
  } while (value >= limit);
  return String(value % 1_000_000).padStart(6, "0");
}

// The cookie holds a random token; only its SHA-256 is stored, so a database leak cannot be replayed as a session.
async function createSession(db: D1Database, userId: string) {
  const token = newId() + newId();
  const hash = await sha256Hex(token);
  const expires = new Date(Date.now() + SESSION_LIFETIME_MS).toISOString();
  return {
    token,
    statement: db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").bind(hash, userId, expires),
  };
}

async function buildRecoveryCodeStatements(db: D1Database, userId: string, codes: string[]) {
  const hashes = await Promise.all(codes.map((code) => sha256Hex(normalizeRecoveryCode(code))));
  return hashes.map((codeHash) =>
    db.prepare("INSERT INTO recovery_codes (id, user_id, code_hash) VALUES (?, ?, ?)").bind(newId(), userId, codeHash),
  );
}

export type Session = { id: string; userId: string; passwordChangeRequired: boolean };

export const getCurrentSession = createServerOnlyFn(async (): Promise<Session | null> => {
  const token = readSessionToken();
  if (!token) return null;
  const row = await getDb()
    .prepare("SELECT s.id, s.user_id, s.expires_at, u.email, u.password_change_required FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?")
    .bind(await sha256Hex(token))
    .first<{ id: string; user_id: string; expires_at: string; email: string; password_change_required: number }>();
  if (!row) {
    clearSessionCookie();
    return null;
  }
  const expiresAtMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    await getDb().prepare("DELETE FROM sessions WHERE id = ?").bind(row.id).run();
    clearSessionCookie();
    return null;
  }
  if (!isAllowedAccountEmail(row.email)) {
    await getDb().prepare("DELETE FROM sessions WHERE id = ?").bind(row.id).run();
    clearSessionCookie();
    return null;
  }
  return { id: row.id, userId: row.user_id, passwordChangeRequired: row.password_change_required === 1 };
});

export const authMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const session = await getCurrentSession();
  if (!session) throw new Error("No autorizado. Inicia sesión para continuar.");
  if (session.passwordChangeRequired) throw new Error("Debes cambiar la contraseña antes de continuar.");
  return next({ context: { session } });
});

export const getRegistrationStatus = createServerOnlyFn(async () => {
  return { open: true, emailResetAvailable: isEmailConfigured() };
});

export const registrationOpenFn = createServerFn({ method: "GET" }).handler(async () => {
  return getRegistrationStatus();
});

export const registerAccount = createServerOnlyFn(async (data: { email: string; password: string; name?: string }) => {
  const email = normalizeEmail(data.email);
  await assertLoginAllowed(email);
  assertStrongPassword(data.password);
  if (!isAllowedAccountEmail(email)) {
    throw new Error("Este correo no está autorizado para registrarse.");
  }

  const db = getDb();
  const existing = await db
    .prepare("SELECT id FROM users WHERE lower(trim(email)) = ?")
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    throw new Error("Ya existe una cuenta con ese correo.");
  }

  const id = newId();
  const passwordHash = await hashPassword(data.password);
  const session = await createSession(db, id);
  const recoveryCodes = generateRecoveryCodes();
  const recoveryStatements = await buildRecoveryCodeStatements(db, id, recoveryCodes);
  const trimmedName = data.name?.trim();
  const displayName = trimmedName && trimmedName.length > 0 ? trimmedName : null;

  try {
    await db.batch([
      db.prepare("INSERT INTO users (id, email, password_hash, name) VALUES (?, ?, ?, ?)")
        .bind(id, email, passwordHash, displayName),
      session.statement,
      ...recoveryStatements,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/unique/i.test(message)) {
      throw new Error("Ya existe una cuenta con ese correo.");
    }
    throw error;
  }

  setSessionCookie(session.token);
  return { ok: true, userId: id, recoveryCodes };
});

export const registerFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      email: z.string().trim().email("Ingresa un correo válido.").transform(normalizeEmail),
      password: z.string(),
      name: z
        .string()
        .trim()
        .max(80, "El nombre no puede superar los 80 caracteres.")
        .optional()
        .transform((value) => (value && value.length > 0 ? value : undefined)),
    }),
  )
  .handler(async ({ data }) => registerAccount(data));

// Login
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword("dummy-password-for-timing");
  return dummyHashPromise;
}

export const loginAccount = createServerOnlyFn(async (data: { email: string; password: string }) => {
  const email = normalizeEmail(data.email);
  await assertLoginAllowed(email);
  if (!isAllowedAccountEmail(email)) {
    await verifyPassword(data.password, await getDummyHash());
    throw new Error("Correo o contraseña incorrectos.");
  }
  const db = getDb();
  const user = await db
    .prepare("SELECT id, password_hash, password_change_required FROM users WHERE lower(trim(email)) = ?")
    .bind(email)
    .first<{ id: string; password_hash: string; password_change_required: number }>();
  const hashToCheck = user?.password_hash ?? (await getDummyHash());
  const passwordMatches = await verifyPassword(data.password, hashToCheck);
  if (!user || !passwordMatches) throw new Error("Correo o contraseña incorrectos.");

  // Prune only expired sessions so concurrent active sessions (e.g. PWA + browser) stay valid.
  const session = await createSession(db, user.id);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?").bind(user.id, new Date().toISOString()),
    session.statement,
  ]);
  setSessionCookie(session.token);
  return { ok: true, userId: user.id, passwordChangeRequired: user.password_change_required === 1 };
});

export const loginFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string().trim().email("Ingresa un correo válido.").transform(normalizeEmail), password: z.string() }))
  .handler(async ({ data }) => loginAccount(data));

export const changePasswordFn = createServerFn({ method: "POST" })
  .validator(z.object({ newPassword: z.string() }))
  .handler(async ({ data }) => {
    const session = await getCurrentSession();
    if (!session) throw new Error("Tu sesión expiró. Inicia sesión nuevamente.");
    assertStrongPassword(data.newPassword);

    const db = getDb();
    const user = await db
      .prepare("SELECT password_hash, password_change_required FROM users WHERE id = ?")
      .bind(session.userId)
      .first<{ password_hash: string; password_change_required: number }>();
    if (!user) throw new Error("No se encontró la cuenta.");
    if (user.password_change_required !== 1) throw new Error("No hay un cambio de contraseña pendiente.");
    if (await verifyPassword(data.newPassword, user.password_hash)) {
      throw new Error("Elige una contraseña distinta a la temporal.");
    }

    const newHash = await hashPassword(data.newPassword);
    const created = await createSession(db, session.userId);
    const results = await db.batch([
      db.prepare("UPDATE users SET password_hash = ?, password_change_required = 0 WHERE id = ?")
        .bind(newHash, session.userId),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(session.userId),
      db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").bind(session.userId),
      db.prepare("UPDATE mcp_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(session.userId),
      db.prepare("UPDATE mcp_oauth_grants SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(session.userId),
      created.statement,
    ]);
    if (results[0]?.meta.changes !== 1) throw new Error("No se pudo actualizar la contraseña.");
    setSessionCookie(created.token);
    return { ok: true };
  });

export const updateAccountPassword = createServerOnlyFn(async (userId: string, data: { currentPassword: string; newPassword: string }) => {
  assertStrongPassword(data.newPassword);
  const db = getDb();
  const user = await db
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .bind(userId)
    .first<{ password_hash: string }>();
  if (!user || !(await verifyPassword(data.currentPassword, user.password_hash))) {
    throw new Error("La contraseña actual es incorrecta.");
  }

  const newHash = await hashPassword(data.newPassword);
  const created = await createSession(db, userId);
  const results = await db.batch([
    db.prepare("UPDATE users SET password_hash = ?, password_change_required = 0 WHERE id = ?").bind(newHash, userId),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").bind(userId),
    created.statement,
  ]);
  if (results[0]?.meta.changes !== 1) throw new Error("No se pudo actualizar la contraseña.");
  setSessionCookie(created.token);
  return { ok: true };
});

export const updatePasswordFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ currentPassword: z.string().min(1, "Ingresa tu contraseña actual."), newPassword: z.string() }))
  .handler(async ({ data, context }) => updateAccountPassword(context.session.userId, data));

export const regenerateAccountRecoveryCodes = createServerOnlyFn(async (userId: string) => {
  const db = getDb();
  const recoveryCodes = generateRecoveryCodes();
  const statements = await buildRecoveryCodeStatements(db, userId, recoveryCodes);
  await db.batch([
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").bind(userId),
    ...statements,
  ]);
  return { recoveryCodes };
});

export const regenerateRecoveryCodesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => regenerateAccountRecoveryCodes(context.session.userId));

export const requestAccountPasswordReset = createServerOnlyFn(async (data: { email: string }) => {
  const email = normalizeEmail(data.email);
  await assertLoginAllowed(email);
  const emailAvailable = isEmailConfigured();
  if (!emailAvailable) {
    return { ok: true, sent: false };
  }
  if (!isAllowedAccountEmail(email)) {
    return { ok: true, sent: emailAvailable };
  }

  const db = getDb();
  const user = await db
    .prepare("SELECT id, email FROM users WHERE lower(trim(email)) = ?")
    .bind(email)
    .first<{ id: string; email: string }>();
  if (!user) {
    return { ok: true, sent: emailAvailable };
  }

  const code = generateNumericResetCode();
  const tokenHash = await sha256Hex(code);
  const expiresAt = new Date(Date.now() + RESET_CODE_LIFETIME_MS).toISOString();

  await db.batch([
    db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL")
      .bind(user.id),
    db.prepare("INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)")
      .bind(newId(), user.id, tokenHash, expiresAt),
  ]);

  const publicUrl = getRuntimeEnv().PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  const resetUrl = publicUrl
    ? `${publicUrl}/login?modo=recuperar&email=${encodeURIComponent(user.email)}`
    : undefined;

  const delivery = await sendPasswordResetEmail({
    to: user.email,
    code,
    resetUrl,
  });

  return { ok: true, sent: delivery.sent };
});

export const requestPasswordResetFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string().trim().email("Ingresa un correo válido.").transform(normalizeEmail) }))
  .handler(async ({ data }) => requestAccountPasswordReset(data));

export const resetAccountPasswordWithCode = createServerOnlyFn(async (data: { email: string; code: string; newPassword: string }) => {
  const email = normalizeEmail(data.email);
  await assertLoginAllowed(email);
  assertStrongPassword(data.newPassword);
  if (!isAllowedAccountEmail(email)) {
    throw new Error("Código inválido o expirado.");
  }

  const db = getDb();
  const user = await db
    .prepare("SELECT id FROM users WHERE lower(trim(email)) = ?")
    .bind(email)
    .first<{ id: string }>();
  if (!user) {
    throw new Error("Código inválido o expirado.");
  }

  const compactRecovery = normalizeRecoveryCode(data.code);
  let matchedRecovery: { id: string } | null = null;
  if (compactRecovery.length > 0) {
    const compactHash = await sha256Hex(compactRecovery);
    if (compactRecovery.length === 8) {
      const hyphenHash = await sha256Hex(`${compactRecovery.slice(0, 4)}-${compactRecovery.slice(4)}`);
      matchedRecovery = await db
        .prepare("SELECT id FROM recovery_codes WHERE user_id = ? AND used_at IS NULL AND code_hash IN (?, ?)")
        .bind(user.id, compactHash, hyphenHash)
        .first<{ id: string }>();
    } else {
      matchedRecovery = await db
        .prepare("SELECT id FROM recovery_codes WHERE user_id = ? AND used_at IS NULL AND code_hash = ?")
        .bind(user.id, compactHash)
        .first<{ id: string }>();
    }
  }

  let matchedReset: { id: string } | null = null;
  const nowIso = new Date().toISOString();
  if (!matchedRecovery) {
    const cleanCode = data.code.trim().replace(/\s+/g, "");
    if (cleanCode.length > 0) {
      const tokenHash = await sha256Hex(cleanCode);
      matchedReset = await db
        .prepare("SELECT id FROM password_reset_tokens WHERE user_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > ?")
        .bind(user.id, tokenHash, nowIso)
        .first<{ id: string }>();
    }
  }

  if (!matchedRecovery && !matchedReset) {
    throw new Error("Código inválido o expirado.");
  }

  const newHash = await hashPassword(data.newPassword);
  const created = await createSession(db, user.id);
  const markUsedStmt = matchedRecovery
    ? db.prepare("UPDATE recovery_codes SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL").bind(matchedRecovery.id)
    : db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL AND expires_at > ?").bind(matchedReset!.id, nowIso);

  const results = await db.batch([
    markUsedStmt,
    db.prepare("UPDATE users SET password_hash = ?, password_change_required = 0 WHERE id = ?").bind(newHash, user.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    db.prepare("UPDATE password_reset_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").bind(user.id),
    db.prepare("UPDATE mcp_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(user.id),
    db.prepare("UPDATE mcp_oauth_grants SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(user.id),
    created.statement,
  ]);

  if (results[0]?.meta.changes !== 1) {
    throw new Error("Código inválido o expirado.");
  }

  setSessionCookie(created.token);
  return { ok: true, userId: user.id };
});

export const resetPasswordWithCodeFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      email: z.string().trim().email("Ingresa un correo válido.").transform(normalizeEmail),
      code: z.string().trim().min(1, "Ingresa el código de recuperación."),
      newPassword: z.string(),
    }),
  )
  .handler(async ({ data }) => resetAccountPasswordWithCode(data));

// Logout
export const logoutFn = createServerFn({ method: "POST" })
  .handler(async () => {
    const session = await getCurrentSession();
    const db = getDb();
    if (session) await db.prepare("DELETE FROM sessions WHERE id = ?").bind(session.id).run();
    clearSessionCookie();
    return { ok: true };
  });

// Current user
export const meFn = createServerFn({ method: "GET" }).handler(async () => {
  const session = await getCurrentSession();
  if (!session) return null;
  const row = await getDb()
    .prepare("SELECT id, email, name, password_change_required FROM users WHERE id = ?")
    .bind(session.userId)
    .first<{ id: string; email: string; name: string | null; password_change_required: number }>();
  if (!row) return null;
  return { ...row, password_change_required: row.password_change_required === 1 };
});
