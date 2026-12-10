// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const env: Record<string, unknown> = {
    nex_db: null,
    nex_assets: null,
  };
  const queries: string[] = [];
  const binds: unknown[][] = [];
  const prepared: Array<{ sql: string; args: unknown[] }> = [];
  const first = vi.fn();
  const run = vi.fn().mockResolvedValue({ meta: { changes: 1 } });
  const batch = vi.fn();
  const assertLoginAllowed = vi.fn().mockResolvedValue(undefined);
  const setSessionCookie = vi.fn();
  const clearSessionCookie = vi.fn();
  const readSessionToken = vi.fn().mockReturnValue(null);
  let idCounter = 0;

  return {
    env,
    queries,
    binds,
    prepared,
    first,
    run,
    batch,
    assertLoginAllowed,
    setSessionCookie,
    clearSessionCookie,
    readSessionToken,
    nextId: () => `id-${++idCounter}`,
    resetIds: () => {
      idCounter = 0;
    },
  };
});

vi.mock("cloudflare:workers", () => ({
  env: state.env,
}));

vi.mock("./db", () => ({
  getDb: () => ({
    prepare: (sql: string) => {
      state.queries.push(sql);
      return {
        bind: (...args: unknown[]) => {
          state.binds.push(args);
          state.prepared.push({ sql, args });
          return {
            first: state.first,
            run: state.run,
          };
        },
        first: state.first,
        run: state.run,
      };
    },
    batch: (statements: unknown[]) => state.batch(statements),
  }),
  getRuntimeEnv: () => state.env,
  newId: () => state.nextId(),
}));

vi.mock("./login-limit", () => ({
  assertLoginAllowed: (email: string) => state.assertLoginAllowed(email),
}));

vi.mock("./session", () => ({
  setSessionCookie: (token: string) => state.setSessionCookie(token),
  clearSessionCookie: () => state.clearSessionCookie(),
  readSessionToken: () => state.readSessionToken(),
}));

import { isAllowedAccountEmail, normalizeEmail } from "./auth-policy";
import { isEmailConfigured, sendPasswordResetEmail } from "./email";
import {
  generateNumericResetCode,
  generateRecoveryCodes,
  getCurrentSession,
  getRegistrationStatus,
  loginAccount,
  normalizeRecoveryCode,
  regenerateAccountRecoveryCodes,
  registerAccount,
  requestAccountPasswordReset,
  resetAccountPasswordWithCode,
  updateAccountPassword,
  validateStrongPassword,
} from "./auth";
import { hashPassword, verifyPassword } from "./password";
import { sha256Hex } from "./instagram";

describe("auth-policy", () => {
  beforeEach(() => {
    delete state.env.NEX_ALLOWED_EMAILS;
    delete state.env.NEX_ALLOWED_EMAIL;
  });

  it("allows any valid email when NEX_ALLOWED_EMAILS is unset or empty", () => {
    expect(isAllowedAccountEmail("ana@ejemplo.ec")).toBe(true);
    expect(isAllowedAccountEmail("  Pablo@Empresa.COM ")).toBe(true);

    state.env.NEX_ALLOWED_EMAILS = "   ,  ";
    expect(isAllowedAccountEmail("otro@dominio.org")).toBe(true);
  });

  it("rejects empty or malformed emails even when registration is open", () => {
    expect(isAllowedAccountEmail(null)).toBe(false);
    expect(isAllowedAccountEmail(undefined)).toBe(false);
    expect(isAllowedAccountEmail("")).toBe(false);
    expect(isAllowedAccountEmail("   ")).toBe(false);
    expect(isAllowedAccountEmail("no-es-correo")).toBe(false);
    expect(isAllowedAccountEmail("@ejemplo.com")).toBe(false);
  });

  it("restricts emails to NEX_ALLOWED_EMAILS when configured", () => {
    state.env.NEX_ALLOWED_EMAILS = " Admin@Nex.ec , editor@nex.ec ";
    expect(isAllowedAccountEmail("admin@nex.ec")).toBe(true);
    expect(isAllowedAccountEmail("EDITOR@NEX.EC")).toBe(true);
    expect(isAllowedAccountEmail("intruso@nex.ec")).toBe(false);
  });

  it("normalizes email casing and whitespace", () => {
    expect(normalizeEmail("  Hola@Nex.EC \n")).toBe("hola@nex.ec");
  });
});

describe("password policy and code generation", () => {
  it("enforces length 8..128 and at least one letter and one number", () => {
    expect(validateStrongPassword("abc1234")).not.toBeNull();
    expect(validateStrongPassword("abcdefgh")).not.toBeNull();
    expect(validateStrongPassword("12345678")).not.toBeNull();
    expect(validateStrongPassword(`${"a".repeat(128)}1`)).not.toBeNull();

    expect(validateStrongPassword("Clave2026")).toBeNull();
    expect(validateStrongPassword("ñandú999")).toBeNull();
  });

  it("generates 8 unique unambiguous XXXX-XXXX recovery codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) {
      expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
      expect(code).not.toMatch(/[01ILO]/);
    }
  });

  it("normalizes recovery codes regardless of spaces, hyphens, or case", () => {
    expect(normalizeRecoveryCode(" abcd-efgh ")).toBe("ABCDEFGH");
    expect(normalizeRecoveryCode("abcd efgh")).toBe("ABCDEFGH");
    expect(normalizeRecoveryCode("ABCDEFGH")).toBe("ABCDEFGH");
  });

  it("generates 6-digit numeric reset codes", () => {
    for (let i = 0; i < 10; i++) {
      expect(generateNumericResetCode()).toMatch(/^\d{6}$/);
    }
  });
});

describe("email helper", () => {
  beforeEach(() => {
    delete state.env.RESEND_API_KEY;
    delete state.env.RESEND_FROM_EMAIL;
    vi.unstubAllGlobals();
  });

  it("reports unconfigured and skips sending without RESEND_API_KEY", async () => {
    expect(isEmailConfigured()).toBe(false);
    await expect(
      sendPasswordResetEmail({ to: "ana@ejemplo.ec", code: "123456", resetUrl: "https://nex.ec/login" }),
    ).resolves.toEqual({ sent: false });
  });

  it("posts reset email to Resend API when configured", async () => {
    state.env.RESEND_API_KEY = "re_test_key";
    state.env.RESEND_FROM_EMAIL = "Nex Estudio <hola@nex.ec>";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "email-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendPasswordResetEmail({ to: "ana@ejemplo.ec", code: "654321", resetUrl: "https://nex.ec/login?modo=recuperar" }),
    ).resolves.toEqual({ sent: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_test_key");
    const payload = JSON.parse(String(init.body));
    expect(payload.from).toBe("Nex Estudio <hola@nex.ec>");
    expect(payload.to).toEqual(["ana@ejemplo.ec"]);
    expect(payload.subject).toBe("Recupera tu contraseña de Nex");
    expect(payload.text).toContain("654321");
    expect(payload.html).toContain("654321");
    expect(payload.html).toContain("https://nex.ec/login?modo=recuperar");
  });

  it("returns sent: false without throwing on Resend HTTP errors or network failures", async () => {
    state.env.RESEND_API_KEY = "re_test_key";
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("rate limited", { status: 429 })));
      await expect(sendPasswordResetEmail({ to: "ana@ejemplo.ec", code: "123456" })).resolves.toEqual({ sent: false });

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
      await expect(sendPasswordResetEmail({ to: "ana@ejemplo.ec", code: "123456" })).resolves.toEqual({ sent: false });
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("multi-user registration, update, and recovery flows", () => {
  beforeEach(() => {
    delete state.env.NEX_ALLOWED_EMAILS;
    delete state.env.RESEND_API_KEY;
    delete state.env.RESEND_FROM_EMAIL;
    delete state.env.PUBLIC_APP_URL;
    state.queries.length = 0;
    state.binds.length = 0;
    state.prepared.length = 0;
    state.first.mockReset();
    state.run.mockReset().mockResolvedValue({ meta: { changes: 1 } });
    state.batch.mockReset().mockResolvedValue([{ meta: { changes: 1 } }]);
    state.assertLoginAllowed.mockReset().mockResolvedValue(undefined);
    state.setSessionCookie.mockReset();
    state.resetIds();
    vi.unstubAllGlobals();
  });

  it("reports registration open and email reset availability", async () => {
    await expect(getRegistrationStatus()).resolves.toEqual({ open: true, emailResetAvailable: false });
    state.env.RESEND_API_KEY = "re_123";
    await expect(getRegistrationStatus()).resolves.toEqual({ open: true, emailResetAvailable: true });
  });

  it("registers a new user with 8 hashed recovery codes and sets session cookie", async () => {
    state.first.mockResolvedValueOnce(null);

    const result = await registerAccount({
      email: "  Ana@Estudio.EC ",
      password: "MiClave2026",
      name: "  Ana  ",
    });

    expect(result.ok).toBe(true);
    expect(result.recoveryCodes).toHaveLength(8);
    expect(state.assertLoginAllowed).toHaveBeenCalledWith("ana@estudio.ec");
    expect(state.setSessionCookie).toHaveBeenCalledTimes(1);

    const batchStatements = state.batch.mock.calls[0][0] as unknown[];
    // 1 user insert + 1 session insert + 8 recovery_codes inserts = 10 statements
    expect(batchStatements).toHaveLength(10);

    // Ensure plaintext recovery codes are NOT stored in binds; only their SHA-256 hashes are bound.
    const recoveryBinds = state.prepared
      .filter((entry) => entry.sql.includes("INSERT INTO recovery_codes"))
      .map((entry) => entry.args);
    expect(recoveryBinds).toHaveLength(8);
    for (let i = 0; i < 8; i++) {
      const expectedHash = await sha256Hex(normalizeRecoveryCode(result.recoveryCodes[i]));
      expect(recoveryBinds[i][2]).toBe(expectedHash);
      expect(recoveryBinds[i][2]).not.toBe(result.recoveryCodes[i]);
    }
  });

  it("rejects duplicate registration with clear Spanish message", async () => {
    state.first.mockResolvedValueOnce({ id: "existing-user" });
    await expect(registerAccount({ email: "ana@estudio.ec", password: "MiClave2026" })).rejects.toThrow(
      "Ya existe una cuenta con ese correo.",
    );
    expect(state.batch).not.toHaveBeenCalled();
  });

  it("does not leak missing user on password reset request", async () => {
    state.env.RESEND_API_KEY = "re_123";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    state.first.mockResolvedValueOnce(null);

    await expect(requestAccountPasswordReset({ email: "nadie@estudio.ec" })).resolves.toEqual({
      ok: true,
      sent: true,
    });
    expect(state.batch).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a 15-min reset token and sends email for existing user", async () => {
    state.env.RESEND_API_KEY = "re_123";
    state.env.PUBLIC_APP_URL = "https://nex.ec";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "msg-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    state.first.mockResolvedValueOnce({ id: "user-1", email: "ana@estudio.ec" });

    const result = await requestAccountPasswordReset({ email: "ana@estudio.ec" });
    expect(result).toEqual({ ok: true, sent: true });
    expect(state.batch).toHaveBeenCalledTimes(1);
    expect(state.queries.some((q) => q.includes("UPDATE password_reset_tokens SET used_at = datetime('now')"))).toBe(true);
    expect(state.queries.some((q) => q.includes("INSERT INTO password_reset_tokens"))).toBe(true);

    const payload = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    const codeMatch = /\b(\d{6})\b/.exec(payload.text);
    expect(codeMatch).not.toBeNull();
    const insertedTokenHash = state.binds[2][2];
    expect(insertedTokenHash).toBe(await sha256Hex(codeMatch![1]));
  });

  it("resets password with a normalized recovery code and revokes sessions/tokens in batch", async () => {
    state.first
      .mockResolvedValueOnce({ id: "user-1" })
      .mockResolvedValueOnce({ id: "rec-1" });

    const res = await resetAccountPasswordWithCode({
      email: "ana@estudio.ec",
      code: " abcd efgh ",
      newPassword: "NuevaClave2026",
    });

    expect(res).toEqual({ ok: true, userId: "user-1" });
    expect(state.assertLoginAllowed).toHaveBeenCalledWith("ana@estudio.ec");
    expect(state.setSessionCookie).toHaveBeenCalledTimes(1);

    const compactHash = await sha256Hex("ABCDEFGH");
    const hyphenHash = await sha256Hex("ABCD-EFGH");
    expect(state.binds[1]).toEqual(["user-1", compactHash, hyphenHash]);

    expect(state.queries.some((q) => q.includes("UPDATE recovery_codes SET used_at = datetime('now')"))).toBe(true);
    expect(state.queries.some((q) => q.includes("UPDATE users SET password_hash = ?, password_change_required = 0"))).toBe(true);
    expect(state.queries.some((q) => q.includes("DELETE FROM sessions WHERE user_id = ?"))).toBe(true);
    expect(state.queries.some((q) => q.includes("UPDATE mcp_tokens SET revoked_at"))).toBe(true);
    expect(state.queries.some((q) => q.includes("UPDATE mcp_oauth_grants SET revoked_at"))).toBe(true);
  });

  it("falls back to password_reset_tokens when code is not a recovery code", async () => {
    state.first
      .mockResolvedValueOnce({ id: "user-1" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "tok-1" });

    const res = await resetAccountPasswordWithCode({
      email: "ana@estudio.ec",
      code: "123456",
      newPassword: "NuevaClave2026",
    });

    expect(res).toEqual({ ok: true, userId: "user-1" });
    expect(state.queries.some((q) => q.includes("FROM password_reset_tokens"))).toBe(true);
    expect(state.queries.some((q) => q.includes("UPDATE password_reset_tokens SET used_at = datetime('now')"))).toBe(true);
    expect(state.setSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid or expired reset codes", async () => {
    state.first
      .mockResolvedValueOnce({ id: "user-1" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);

    await expect(
      resetAccountPasswordWithCode({
        email: "ana@estudio.ec",
        code: "000000",
        newPassword: "NuevaClave2026",
      }),
    ).rejects.toThrow("Código inválido o expirado.");
    expect(state.batch).not.toHaveBeenCalled();
  });

  it("validates current password in updateAccountPassword and rotates session", async () => {
    const currentHash = await hashPassword("Actual2026");
    state.first.mockResolvedValueOnce({ password_hash: currentHash });

    await expect(
      updateAccountPassword("user-1", { currentPassword: "Incorrecta1", newPassword: "NuevaClave2026" }),
    ).rejects.toThrow("La contraseña actual es incorrecta.");

    state.first.mockResolvedValueOnce({ password_hash: currentHash });
    const res = await updateAccountPassword("user-1", {
      currentPassword: "Actual2026",
      newPassword: "NuevaClave2026",
    });
    expect(res).toEqual({ ok: true });
    expect(state.setSessionCookie).toHaveBeenCalledTimes(1);
    const updateEntry = state.prepared.find((entry) => entry.sql.includes("UPDATE users SET password_hash"));
    expect(updateEntry).toBeDefined();
    const updatedHash = updateEntry!.args[0] as string;
    expect(await verifyPassword("NuevaClave2026", updatedHash)).toBe(true);
  });

  it("regenerates 8 recovery codes replacing previous ones", async () => {
    const res = await regenerateAccountRecoveryCodes("user-1");
    expect(res.recoveryCodes).toHaveLength(8);
    expect(state.queries.some((q) => q.includes("DELETE FROM recovery_codes WHERE user_id = ?"))).toBe(true);
    expect(state.prepared.filter((entry) => entry.sql.includes("INSERT INTO recovery_codes"))).toHaveLength(8);
    expect(state.batch).toHaveBeenCalledTimes(1);
    expect((state.batch.mock.calls[0][0] as unknown[])).toHaveLength(9);
  });

  it("rejects malformed stored password hashes without throwing", async () => {
    await expect(verifyPassword("Clave2026", "not-valid-base64!!!:abc")).resolves.toBe(false);
    await expect(verifyPassword("Clave2026", "onlyonepart")).resolves.toBe(false);
  });

  it("invalidates sessions with unparseable expires_at and clears cookie", async () => {
    state.readSessionToken.mockReturnValueOnce("raw-session-token");
    state.first.mockResolvedValueOnce({
      id: "sess-hash",
      user_id: "user-1",
      expires_at: "not-a-date",
      email: "ana@estudio.ec",
      password_change_required: 0,
    });

    await expect(getCurrentSession()).resolves.toBeNull();
    expect(state.queries.some((q) => q.includes("DELETE FROM sessions WHERE id = ?"))).toBe(true);
    expect(state.clearSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("invalidates unused password reset tokens when updating password", async () => {
    const currentHash = await hashPassword("Actual2026");
    state.first.mockResolvedValueOnce({ password_hash: currentHash });

    await updateAccountPassword("user-1", {
      currentPassword: "Actual2026",
      newPassword: "NuevaClave2026",
    });

    expect(state.queries.some((q) => q.includes("UPDATE password_reset_tokens SET used_at = datetime('now')"))).toBe(true);
  });

  it("prunes only expired sessions on loginAccount so concurrent active sessions stay valid", async () => {
    const passwordHash = await hashPassword("MiClave2026");
    state.first.mockResolvedValueOnce({
      id: "user-1",
      password_hash: passwordHash,
      password_change_required: 0,
    });

    const result = await loginAccount({ email: "  Ana@Estudio.EC ", password: "MiClave2026" });

    expect(result).toEqual({ ok: true, userId: "user-1", passwordChangeRequired: false });
    expect(state.setSessionCookie).toHaveBeenCalledTimes(1);
    const deleteStmt = state.prepared.find((entry) => entry.sql.includes("DELETE FROM sessions"));
    expect(deleteStmt).toBeDefined();
    expect(deleteStmt!.sql).toContain("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?");
    expect(deleteStmt!.args[0]).toBe("user-1");
    expect(Number.isFinite(Date.parse(String(deleteStmt!.args[1])))).toBe(true);
  });
});
