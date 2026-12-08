import { useId, useState } from "react";
import { changePasswordFn, logoutFn } from "../lib/auth";
import { safeInternalDestination } from "../lib/safe-next";
import { LoginScene } from "./login-scene";
import { useStudioSession } from "./studio-session";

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

function EyeIcon({ visible }: { visible: boolean }) {
  if (visible) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 3l18 18" />
        <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
        <path d="M9.9 5.2A10.3 10.3 0 0 1 12 5c6 0 9.8 7 9.8 7a16.7 16.7 0 0 1-3.3 4.3" />
        <path d="M6.6 6.6A16.5 16.5 0 0 0 2.2 12s3.8 7 9.8 7a10.4 10.4 0 0 0 4.4-.9" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.2 12S6 5 12 5s9.8 7 9.8 7-3.8 7-9.8 7-9.8-7-9.8-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function PasswordChangePage() {
  const baseId = useId();
  const { user, checked } = useStudioSession();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const mustChange = user?.password_change_required === true;
  const checks = getPasswordChecks(password);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!isStrongPassword(password)) {
      setError("La contraseña debe tener entre 8 y 128 caracteres, con al menos una letra y un número.");
      return;
    }
    if (password !== confirmation) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setLoading(true);
    try {
      await changePasswordFn({ data: { newPassword: password } });
      const requestedPath = new URLSearchParams(window.location.search).get("next");
      const destination = safeInternalDestination(requestedPath, window.location.origin);
      window.location.replace(destination === "/password" ? "/" : destination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la contraseña.");
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    await logoutFn();
    window.location.replace("/login");
  }

  if (!checked || !user) {
    return (
      <main className="auth-shell">
        <section className="auth-showcase" aria-hidden="true">
          <LoginScene />
          <div className="auth-showcase-scrim" />
        </section>
        <section className="auth-panel">
          <div className="auth-card auth-glass-card">
            <p role="status" className="auth-subtitle">Verificando sesión…</p>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-shell">
      <section className="auth-showcase" aria-label="Seguridad de cuenta en Nex">
        <LoginScene />
        <div className="auth-showcase-scrim" aria-hidden="true" />
        <div className="auth-showcase-content">
          <header className="auth-showcase-header">
            <div className="brand auth-brand">
              <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
                <path d="M9 30 30 9M11 10l19 20M8 20h24" />
                <circle cx="9" cy="30" r="2.2" />
                <circle cx="30" cy="9" r="2.2" />
                <circle cx="30" cy="30" r="2.2" />
              </svg>
              <span>Nex</span>
            </div>
            <span className="auth-badge">Protección de acceso</span>
          </header>

          <div className="auth-showcase-copy">
            <h1>Resguarda tu estudio creativo</h1>
            <p>
              Antes de operar tus marcas y publicaciones programadas, define una contraseña personal robusta para cerrar el acceso temporal.
            </p>
          </div>

          <footer className="auth-showcase-footer">
            <span>Sesión activa: {user.email}</span>
          </footer>
        </div>
      </section>

      <section className="auth-panel" aria-label="Cambio de contraseña obligatorio">
        <form className="auth-card auth-glass-card auth-form" onSubmit={(event) => void submit(event)}>
          <div className="auth-form-head">
            <span className="auth-step-badge">Seguridad de acceso</span>
            <h2>{mustChange ? "Crea tu contraseña" : "No hay cambios pendientes"}</h2>
            <p className="auth-subtitle">
              {mustChange
                ? "El acceso temporal es solo para esta entrada. Define una contraseña propia para continuar."
                : "Tu cuenta ya tiene una contraseña personal."}
            </p>
          </div>

          {mustChange && (
            <>
              <label htmlFor={`${baseId}-new-password`}>
                <span>Nueva contraseña</span>
                <div className="password-input-wrap">
                  <input
                    id={`${baseId}-new-password`}
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="Mínimo 8 caracteres"
                  />
                  <button
                    type="button"
                    className="password-toggle-button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                    aria-pressed={showPassword}
                  >
                    <EyeIcon visible={showPassword} />
                  </button>
                </div>
              </label>

              <ul className="password-requirements" aria-label="Requisitos de contraseña">
                <li className={checks.length ? "is-met" : undefined}>
                  <span aria-hidden="true">{checks.length ? "✓" : "•"}</span>
                  Mínimo 8 caracteres (máx. 128)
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

              <label htmlFor={`${baseId}-confirm-password`}>
                <span>Confirma la nueva contraseña</span>
                <div className="password-input-wrap">
                  <input
                    id={`${baseId}-confirm-password`}
                    type={showConfirmation ? "text" : "password"}
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    placeholder="Repite tu nueva contraseña"
                  />
                  <button
                    type="button"
                    className="password-toggle-button"
                    onClick={() => setShowConfirmation((prev) => !prev)}
                    aria-label={showConfirmation ? "Ocultar contraseña" : "Mostrar contraseña"}
                    aria-pressed={showConfirmation}
                  >
                    <EyeIcon visible={showConfirmation} />
                  </button>
                </div>
              </label>
            </>
          )}

          {error && <p className="auth-error" role="alert">{error}</p>}

          {mustChange ? (
            <button className="primary-button" type="submit" disabled={loading}>
              {loading ? "Guardando…" : "Guardar y continuar"}
            </button>
          ) : (
            <button className="primary-button" type="button" onClick={() => window.location.replace("/")}>
              Ir a Nex
            </button>
          )}

          <button className="quiet-button" type="button" onClick={() => void signOut()}>
            Cerrar sesión
          </button>
        </form>
      </section>
    </main>
  );
}
