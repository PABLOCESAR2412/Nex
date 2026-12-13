import { useId, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { logoutFn, regenerateRecoveryCodesFn, updatePasswordFn } from "../lib/auth";
import { useStudioSession } from "./studio-session";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { PageSection } from "./studio-ui";

function getPasswordChecks(password: string) {
  return {
    length: password.length >= 8 && password.length <= 128,
    letter: /\p{L}/u.test(password),
    number: /\d/.test(password),
  };
}

function isStrongPassword(password: string) {
  const checks = getPasswordChecks(password);
  return checks.length && checks.letter && checks.number;
}

function SecuritySection() {
  const baseId = useId();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);

  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);

  const checks = getPasswordChecks(newPassword);

  async function handleUpdatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);

    if (!currentPassword) {
      setPasswordError("Ingresa tu contraseña actual.");
      return;
    }
    if (!isStrongPassword(newPassword)) {
      setPasswordError("La nueva contraseña debe tener entre 8 y 128 caracteres, con al menos una letra y un número.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Las contraseñas nuevas no coinciden.");
      return;
    }

    setPasswordBusy(true);
    try {
      await updatePasswordFn({ data: { currentPassword, newPassword } });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordNotice("Contraseña actualizada correctamente.");
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : "No se pudo actualizar la contraseña.");
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleRegenerateCodes() {
    if (!window.confirm("¿Generar 8 nuevos códigos de recuperación? Los códigos anteriores quedarán invalidados de inmediato.")) {
      return;
    }
    setCodesBusy(true);
    setCodesError(null);
    setCopied(false);
    try {
      const result = await regenerateRecoveryCodesFn();
      setRecoveryCodes(result.recoveryCodes);
    } catch (cause) {
      setCodesError(cause instanceof Error ? cause.message : "No se pudieron generar los códigos de recuperación.");
    } finally {
      setCodesBusy(false);
    }
  }

  async function handleCopyCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCodesError("No se pudieron copiar los códigos al portapapeles.");
    }
  }

  return (
    <PageSection title="Seguridad y recuperación" detail="Actualiza tu contraseña de acceso o regenera tus códigos de respaldo de un solo uso.">
      <div className="security-settings-grid">
        <form className="content-edit-form security-card" onSubmit={(event) => void handleUpdatePassword(event)}>
          <div className="security-card-head">
            <h3>Cambiar contraseña</h3>
            <p>Usa al menos 8 caracteres combinando letras y números.</p>
          </div>

          {passwordError && <p className="content-feedback" role="alert">{passwordError}</p>}
          {passwordNotice && <p className="content-feedback" role="status">{passwordNotice}</p>}

          <label className="security-field" htmlFor={`${baseId}-current-pw`}>
            <span>Contraseña actual</span>
            <div className="password-input-wrap">
              <input
                id={`${baseId}-current-pw`}
                type={showCurrent ? "text" : "password"}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
                disabled={passwordBusy}
              />
              <button
                type="button"
                className="password-toggle-button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={showCurrent ? "Ocultar contraseña actual" : "Mostrar contraseña actual"}
                aria-pressed={showCurrent}
              >
                {showCurrent ? "Ocultar" : "Ver"}
              </button>
            </div>
          </label>

          <label className="security-field" htmlFor={`${baseId}-new-pw`}>
            <span>Nueva contraseña</span>
            <div className="password-input-wrap">
              <input
                id={`${baseId}-new-pw`}
                type={showNew ? "text" : "password"}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                disabled={passwordBusy}
              />
              <button
                type="button"
                className="password-toggle-button"
                onClick={() => setShowNew((prev) => !prev)}
                aria-label={showNew ? "Ocultar nueva contraseña" : "Mostrar nueva contraseña"}
                aria-pressed={showNew}
              >
                {showNew ? "Ocultar" : "Ver"}
              </button>
            </div>
          </label>

          <ul className="password-requirements" aria-label="Requisitos de nueva contraseña">
            <li className={checks.length ? "is-met" : undefined}>
              <span aria-hidden="true">{checks.length ? "✓" : "•"}</span>
              Entre 8 y 128 caracteres
            </li>
            <li className={checks.letter ? "is-met" : undefined}>
              <span aria-hidden="true">{checks.letter ? "✓" : "•"}</span>
              Al menos una letra
            </li>
            <li className={checks.number ? "is-met" : undefined}>
              <span aria-hidden="true">{checks.number ? "✓" : "•"}</span>
              Al menos un número
            </li>
          </ul>

          <label className="security-field" htmlFor={`${baseId}-confirm-pw`}>
            <span>Confirmar nueva contraseña</span>
            <div className="password-input-wrap">
              <input
                id={`${baseId}-confirm-pw`}
                type={showConfirm ? "text" : "password"}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                disabled={passwordBusy}
              />
              <button
                type="button"
                className="password-toggle-button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? "Ocultar confirmación" : "Mostrar confirmación"}
                aria-pressed={showConfirm}
              >
                {showConfirm ? "Ocultar" : "Ver"}
              </button>
            </div>
          </label>

          <div className="content-row-actions">
            <button className="primary-button" type="submit" disabled={passwordBusy}>
              {passwordBusy ? "Actualizando…" : "Actualizar contraseña"}
            </button>
          </div>
        </form>

        <div className="security-card">
          <div className="security-card-head">
            <h3>Códigos de recuperación</h3>
            <p>Te permiten recuperar tu cuenta si pierdes tu contraseña o el acceso al correo. Cada código funciona una sola vez.</p>
          </div>

          {codesError && <p className="content-feedback" role="alert">{codesError}</p>}

          <div className="content-row-actions">
            <button
              className="quiet-button auth-outline-button"
              type="button"
              disabled={codesBusy}
              onClick={() => void handleRegenerateCodes()}
            >
              {codesBusy ? "Generando…" : "Generar nuevos códigos de recuperación"}
            </button>
          </div>

          {recoveryCodes && (
            <div className="security-codes-box" aria-live="polite">
              <p className="settings-hint" style={{ marginTop: 0 }}>
                Guarda estos 8 códigos en un gestor seguro. No volverán a mostrarse al salir de Cuenta.
              </p>
              <ul className="recovery-codes-grid" aria-label="Nuevos códigos de recuperación">
                {recoveryCodes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ul>
              <div className="content-row-actions">
                <button type="button" className="primary-button" onClick={() => void handleCopyCodes()}>
                  {copied ? "Códigos copiados" : "Copiar códigos"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageSection>
  );
}

function AccountContent() {
  const { user } = useStudioSession();

  async function handleLogout() {
    try {
      await logoutFn();
    } catch {}
    window.location.replace("/login");
  }

  if (!user) return null;

  const displayName = user.name?.trim() || user.email.split("@")[0];
  const initial = (displayName[0] ?? "N").toUpperCase();
  const roleLabel = user.email.toLowerCase() === "pablocesar.t.g@gmail.com" ? "Administrador" : "Estudio";

  return (
    <>
      <PageIntro
        title="Cuenta"
        subtitle="Identidad de tu sesión actual, contraseña y códigos de recuperación."
      />
      <PageSection title="Perfil de usuario" detail="Información de la cuenta autenticada en este dispositivo.">
        <div className="account-identity-card">
          <div className="account-identity-header">
            <span className="avatar account-identity-avatar">{initial}</span>
            <div>
              <h3>{displayName}</h3>
              <p>{user.email}</p>
            </div>
            <span className="account-session-pill">
              <i className="session-pulse-dot" aria-hidden="true" />
              Sesión activa
            </span>
          </div>

          <dl className="library-read-fields account-identity-grid">
            <div>
              <dt>Nombre</dt>
              <dd>{user.name?.trim() || "Sin nombre definido"}</dd>
            </div>
            <div>
              <dt>Correo electrónico</dt>
              <dd>{user.email}</dd>
            </div>
            <div>
              <dt>Rol</dt>
              <dd>{roleLabel}</dd>
            </div>
            <div>
              <dt>ID de cuenta</dt>
              <dd><code>{user.id}</code></dd>
            </div>
          </dl>

          <div className="content-row-actions">
            <Link className="quiet-button" to="/ajustes">
              <Icon><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.8-.6a8 8 0 0 1-1.5.9l-.4 1.9h-2.8l-.4-1.9a8 8 0 0 1-1.5-.9l-1.8.6-1.4-2.4 1.4-1.1a7.4 7.4 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.8.6a8 8 0 0 1 1.5-.9l.4-1.9h2.8l.4 1.9a8 8 0 0 1 1.5.9l1.8-.6 1.4 2.4-1.4 1.1a7.4 7.4 0 0 1 0 1.7Z" transform="translate(-2 -2)" /></Icon>
              <span>Ir a Ajustes</span>
            </Link>
            <button type="button" className="quiet-button account-danger-button" onClick={() => void handleLogout()}>
              <Icon><path d="M10 17l5-5-5-5M15 12H3M21 19V5a2 2 0 0 0-2-2h-5" /></Icon>
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      </PageSection>
      <SecuritySection />
    </>
  );
}

export function AccountPage() {
  return (
    <StudioShell active="cuenta">
      <AccountContent />
    </StudioShell>
  );
}
