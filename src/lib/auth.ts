// src/lib/auth.ts
import { createMiddleware, createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { z } from "zod";
import { getDb, newId } from "./db";
import { readSessionToken, setSessionCookie, clearSessionCookie } from "./session";
import { hashPassword, verifyPassword } from "./password";
import { allowedAccountEmail, isAllowedAccountEmail, normalizeEmail } from "./auth-policy";
import { assertLoginAllowed } from "./login-limit";
import { sha256Hex } from "./instagram";

const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

// The cookie holds a random token; only its SHA-256 is stored, so a database leak cannot be replayed as a session.
async function createSession(db: D1Database, userId: string) {
  const token = newId() + newId();
  const hash = await sha256Hex(token);
  const expires = new Date(Date.now() + SESSION_LIFETIME_MS).toISOString();
  return { token, statement: db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").bind(hash, userId, expires) };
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
  if (new Date(row.expires_at).getTime() <= Date.now()) {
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

// Registration is only open until the first account exists, so nobody can claim the owner's email later.
export const registrationOpenFn = createServerFn({ method: "GET" }).handler(async () => {
  const row = await getDb().prepare("SELECT COUNT(*) AS total FROM users").first<{ total: number }>();
  return { open: Number(row?.total ?? 0) === 0 };
});

export const registerFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string().trim().email().transform(normalizeEmail), password: z.string().min(8).max(128), name: z.string().optional() }))
  .handler(async ({ data }) => {
    await assertLoginAllowed(data.email);
    if (!isAllowedAccountEmail(data.email)) throw new Error("Por ahora solo se permite el correo autorizado.");
    const db = getDb();
    const existing = await db.prepare("SELECT COUNT(*) AS total FROM users").first<{ total: number }>();
    if (Number(existing?.total ?? 0) > 0) throw new Error("El registro está cerrado. Inicia sesión con la cuenta existente.");
    const id = newId();
    const passwordHash = await hashPassword(data.password);
    const session = await createSession(db, id);
    const [created] = await db.batch([
      db.prepare("INSERT INTO users (id, email, password_hash, name) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)")
        .bind(id, data.email, passwordHash, data.name ?? null),
      session.statement,
    ]);
    if (!created.meta.changes) throw new Error("El registro está cerrado. Inicia sesión con la cuenta existente.");
    setSessionCookie(session.token);
    return { ok: true, userId: id };
  });

// Login
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword("dummy-password-for-timing");
  return dummyHashPromise;
}

export const loginFn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string().trim().email().transform(normalizeEmail), password: z.string() }))
  .handler(async ({ data }) => {
    await assertLoginAllowed(data.email);
    if (!isAllowedAccountEmail(data.email)) throw new Error("Correo o contraseña incorrectos.");
    const db = getDb();
    const user = await db
      .prepare("SELECT id, password_hash, password_change_required FROM users WHERE lower(trim(email)) = ?")
      .bind(data.email)
      .first<{ id: string; password_hash: string; password_change_required: number }>();
    const hashToCheck = user?.password_hash ?? (await getDummyHash());
    const passwordMatches = await verifyPassword(data.password, hashToCheck);
    const ok = !!user && passwordMatches;
    if (!ok) throw new Error("Correo o contraseña incorrectos.");
    // rotate session
    const session = await createSession(db, user!.id);
    await db.batch([db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user!.id), session.statement]);
    setSessionCookie(session.token);
    return { ok: true, userId: user!.id, passwordChangeRequired: user!.password_change_required === 1 };
  });

export const changePasswordFn = createServerFn({ method: "POST" })
  .validator(z.object({ newPassword: z.string().min(8).max(128) }))
  .handler(async ({ data }) => {
    const session = await getCurrentSession();
    if (!session) throw new Error("Tu sesión expiró. Inicia sesión nuevamente.");
    const db = getDb();
    const ownerEmail = allowedAccountEmail();
    if (!ownerEmail) throw new Error("No se encontró la cuenta autorizada.");
    const user = await db.prepare(
      "SELECT password_hash, password_change_required FROM users WHERE id = ? AND lower(trim(email)) = ?",
    ).bind(session.userId, ownerEmail).first<{ password_hash: string; password_change_required: number }>();
    if (!user) throw new Error("No se encontró la cuenta autorizada.");
    if (user.password_change_required !== 1) throw new Error("No hay un cambio de contraseña pendiente.");
    if (await verifyPassword(data.newPassword, user.password_hash)) {
      throw new Error("Elige una contraseña distinta a la temporal.");
    }

    const newHash = await hashPassword(data.newPassword);
    const created = await createSession(db, session.userId);
    const results = await db.batch([
      db.prepare("UPDATE users SET password_hash = ?, password_change_required = 0 WHERE id = ? AND lower(trim(email)) = ?")
        .bind(newHash, session.userId, ownerEmail),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(session.userId),
      db.prepare("UPDATE mcp_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(session.userId),
      db.prepare("UPDATE mcp_oauth_grants SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL").bind(session.userId),
      created.statement,
    ]);
    if (results[0]?.meta.changes !== 1) throw new Error("No se pudo actualizar la contraseña.");
    setSessionCookie(created.token);
    return { ok: true };
  });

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
