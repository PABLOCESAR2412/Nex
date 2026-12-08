import { useEffect, useId, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  loginFn,
  registerFn,
  registrationOpenFn,
  requestPasswordResetFn,
  resetPasswordWithCodeFn,
} from "../lib/auth";
import { safeInternalDestination } from "../lib/safe-next";
import { LoginScene } from "./login-scene";

type AuthMode = "login" | "register" | "recover";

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

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  required = true,
  minLength,
  maxLength = 128,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="password-input-wrap">
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required={required}
        minLength={minLength}
        maxLength={maxLength}
      />
      <button
        type="button"
        className="password-toggle-button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
        aria-pressed={visible}
      >
        <EyeIcon visible={visible} />
      </button>
    </div>
  );
}

function PasswordChecklist({ password }: { password: string }) {
  const checks = getPasswordChecks(password);
  return (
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
  );
}

export function LoginPage() {
  const baseId = useId();
  const [mode, setMode] = useState<AuthMode>("login");
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [emailResetAvailable, setEmailResetAvailable] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");

  const [recoverStep, setRecoverStep] = useState<1 | 2>(1);
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [recoverNotice, setRecoverNotice] = useState<string | null>(null);

  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codesCopied, setCodesCopied] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedMode = params.get("modo");
    const prefilledEmail = params.get("email");
    if (prefilledEmail) {
      setEmail(prefilledEmail);
    }
    if (requestedMode === "recuperar") {
      setMode("recover");
      if (prefilledEmail) {
        setRecoverStep(2);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    registrationOpenFn()
      .then((result) => {
        if (cancelled || !result) return;
        setRegistrationOpen(result.open === true);
        setEmailResetAvailable(result.emailResetAvailable === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function getDestination() {
    const requestedPath = new URLSearchParams(window.location.search).get("next");
    return safeInternalDestination(requestedPath, window.location.origin);
  }

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError(null);
    setRecoverNotice(null);
    if (nextMode === "recover") {
      setRecoverStep(1);
    }
  }

  async function handleLoginSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await loginFn({ data: { email, password } });
      const destination = getDestination();
      if (result.passwordChangeRequired) {
        window.location.replace(`/password?next=${encodeURIComponent(destination)}`);
      } else {
        window.location.replace(destination);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar sesión.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegisterSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!isStrongPassword(password)) {
      setError("La contraseña debe tener entre 8 y 128 caracteres, con al menos una letra y un número.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setLoading(true);
    try {
      const result = await registerFn({ data: { email, password, name } });
      setRecoveryCodes(result.recoveryCodes);
      setCodesCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la cuenta.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestResetSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setRecoverNotice(null);
    setLoading(true);
    try {
      const result = await requestPasswordResetFn({ data: { email } });
      if (result.sent) {
        setRecoverNotice(
          "Si el correo corresponde a una cuenta registrada, enviamos un código de 6 dígitos (vigente 15 minutos).",
        );
      } else {
        setRecoverNotice(
          "El envío automático por correo no está disponible. Ingresa uno de tus códigos de respaldo para continuar.",
        );
      }
      setRecoverStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo solicitar el código.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResetWithCodeSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!isStrongPassword(newPassword)) {
      setError("La nueva contraseña debe tener entre 8 y 128 caracteres, con al menos una letra y un número.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setLoading(true);
    try {
      await resetPasswordWithCodeFn({
        data: { email, code: resetCode, newPassword },
      });
      window.location.replace(getDestination());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo restablecer la contraseña.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyRecoveryCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCodesCopied(true);
      window.setTimeout(() => setCodesCopied(false), 2500);
    } catch {
      setError("No se pudieron copiar los códigos al portapapeles. Guárdalos manualmente.");
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-showcase" aria-label="Presentación de Nex">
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
            <span className="auth-badge">Estudio creativo · Acceso corporativo</span>
          </header>

          <div className="auth-showcase-copy">
            <h1>Tu centro de control creativo</h1>
            <p>
              Coordina campañas, calendarios editoriales y publicación multicanal con aislamiento estricto por marca y trazabilidad completa.
            </p>

            <ul className="auth-pillars">
              <li>
                <div className="auth-pillar-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="8" height="7" rx="1.5" />
                    <rect x="13" y="4" width="8" height="7" rx="1.5" />
                    <rect x="3" y="13" width="18" height="7" rx="1.5" />
                  </svg>
                </div>
                <div className="auth-pillar-copy">
                  <strong>Perfiles aislados por marca</strong>
                  <span>Cada proyecto mantiene su biblioteca, programación y destinos sociales separados.</span>
                </div>
              </li>
              <li>
                <div className="auth-pillar-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="4" y="11" width="16" height="9" rx="2" />
                    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                  </svg>
                </div>
                <div className="auth-pillar-copy">
                  <strong>Sesiones y OAuth 2.1 cifrados</strong>
                  <span>Credenciales protegidas con tokens rotativos, PKCE y códigos de respaldo personales.</span>
                </div>
              </li>
              <li>
                <div className="auth-pillar-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12h14" />
                    <path d="m13 6 6 6-6 6" />
                  </svg>
                </div>
                <div className="auth-pillar-copy">
                  <strong>Publicación directa en Instagram y TikTok</strong>
                  <span>Despliega piezas aprobadas sin intermediarios y monitorea métricas desde un solo lugar.</span>
                </div>
              </li>
            </ul>
          </div>

          <footer className="auth-showcase-footer">
            <Link to="/privacidad">Política de Privacidad</Link>
            <span aria-hidden="true">·</span>
            <Link to="/terminos">Términos del Servicio</Link>
          </footer>
        </div>
      </section>

      <section className="auth-panel" aria-label="Acceso a la cuenta">
        <div className="auth-card auth-glass-card">
          {recoveryCodes ? (
            <div className="auth-recovery-created" aria-live="polite">
              <span className="auth-step-badge">Paso final · Respaldo obligatorio</span>
              <h2>Guarda tus códigos de recuperación</h2>
              <p className="auth-subtitle">
                Generamos 8 códigos de un solo uso para recuperar tu cuenta si olvidas tu contraseña. No volverán a mostrarse después de continuar.
              </p>

              <ul className="recovery-codes-grid" aria-label="Códigos de recuperación">
                {recoveryCodes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ul>

              {error && <p className="auth-error" role="alert">{error}</p>}

              <div className="auth-recovery-actions">
                <button
                  type="button"
                  className="quiet-button auth-outline-button"
                  onClick={() => void handleCopyRecoveryCodes()}
                >
                  {codesCopied ? "Códigos copiados" : "Copiar códigos"}
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => window.location.replace(getDestination())}
                >
                  Ya los guardé, entrar a Nex
                </button>
              </div>
            </div>
          ) : (
            <>
              {mode === "recover" ? (
                <div className="auth-recover-nav">
                  <button
                    type="button"
                    className="quiet-button auth-back-button"
                    onClick={() => switchMode("login")}
                  >
                    ← Volver a iniciar sesión
                  </button>
                </div>
              ) : (
                <div className="auth-tabs" role="tablist" aria-label="Modo de acceso">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "login"}
                    className={`auth-tab ${mode === "login" ? "is-active" : ""}`}
                    onClick={() => switchMode("login")}
                  >
                    Iniciar sesión
                  </button>
                  {registrationOpen && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === "register"}
                      className={`auth-tab ${mode === "register" ? "is-active" : ""}`}
                      onClick={() => switchMode("register")}
                    >
                      Crear cuenta
                    </button>
                  )}
                </div>
              )}

              {mode === "login" && (
                <form className="auth-form" onSubmit={(event) => void handleLoginSubmit(event)}>
                  <div className="auth-form-head">
                    <h2>Bienvenido de vuelta</h2>
                    <p className="auth-subtitle">Ingresa con tu correo corporativo para abrir tu estudio Nex.</p>
                  </div>

                  <label htmlFor={`${baseId}-login-email`}>
                    <span>Correo electrónico</span>
                    <input
                      id={`${baseId}-login-email`}
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      autoComplete="email"
                      placeholder="nombre@estudio.com"
                      required
                    />
                  </label>

                  <label htmlFor={`${baseId}-login-password`}>
                    <span>Contraseña</span>
                    <PasswordInput
                      id={`${baseId}-login-password`}
                      value={password}
                      onChange={setPassword}
                      autoComplete="current-password"
                      placeholder="Tu contraseña"
                    />
                  </label>

                  <div className="auth-inline-row">
                    <button
                      type="button"
                      className="quiet-button auth-link-button"
                      onClick={() => switchMode("recover")}
                    >
                      ¿Olvidaste tu contraseña?
                    </button>
                  </div>

                  {error && <p className="auth-error" role="alert">{error}</p>}

                  <button className="primary-button" type="submit" disabled={loading}>
                    {loading ? "Verificando…" : "Entrar al estudio"}
                  </button>
                </form>
              )}

              {mode === "register" && registrationOpen && (
                <form className="auth-form" onSubmit={(event) => void handleRegisterSubmit(event)}>
                  <div className="auth-form-head">
                    <h2>Crea tu acceso en Nex</h2>
                    <p className="auth-subtitle">Configura tu cuenta personal y obtén tus códigos de respaldo.</p>
                  </div>

                  <label htmlFor={`${baseId}-reg-name`}>
                    <span>Nombre</span>
                    <input
                      id={`${baseId}-reg-name`}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      maxLength={80}
                      placeholder="Tu nombre o estudio"
                    />
                  </label>

                  <label htmlFor={`${baseId}-reg-email`}>
                    <span>Correo electrónico</span>
                    <input
                      id={`${baseId}-reg-email`}
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      autoComplete="email"
                      placeholder="nombre@estudio.com"
                      required
                    />
                  </label>

                  <label htmlFor={`${baseId}-reg-password`}>
                    <span>Contraseña</span>
                    <PasswordInput
                      id={`${baseId}-reg-password`}
                      value={password}
                      onChange={setPassword}
                      autoComplete="new-password"
                      placeholder="Mínimo 8 caracteres"
                      minLength={8}
                    />
                  </label>

                  <PasswordChecklist password={password} />

                  <label htmlFor={`${baseId}-reg-confirm`}>
                    <span>Confirmar contraseña</span>
                    <PasswordInput
                      id={`${baseId}-reg-confirm`}
                      value={confirmPassword}
                      onChange={setConfirmPassword}
                      autoComplete="new-password"
                      placeholder="Repite la contraseña"
                      minLength={8}
                    />
                  </label>

                  {error && <p className="auth-error" role="alert">{error}</p>}

                  <button className="primary-button" type="submit" disabled={loading}>
                    {loading ? "Creando cuenta…" : "Crear cuenta"}
                  </button>
                </form>
              )}

              {mode === "recover" && (
                recoverStep === 1 ? (
                  <form className="auth-form" onSubmit={(event) => void handleRequestResetSubmit(event)}>
                    <div className="auth-form-head">
                      <span className="auth-step-badge">Paso 1 de 2 · Verificación</span>
                      <h2>Recuperar contraseña</h2>
                      <p className="auth-subtitle">
                        {emailResetAvailable
                          ? "Ingresa tu correo para recibir un código de 6 dígitos o usa uno de tus códigos de respaldo."
                          : "El envío por correo no está habilitado aquí. Usa uno de tus códigos de recuperación (XXXX-XXXX)."}
                      </p>
                    </div>

                    <label htmlFor={`${baseId}-rec-email`}>
                      <span>Correo electrónico</span>
                      <input
                        id={`${baseId}-rec-email`}
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        autoComplete="email"
                        placeholder="nombre@estudio.com"
                        required
                      />
                    </label>

                    {error && <p className="auth-error" role="alert">{error}</p>}

                    {emailResetAvailable && (
                      <button className="primary-button" type="submit" disabled={loading}>
                        {loading ? "Enviando código…" : "Enviar código por correo"}
                      </button>
                    )}

                    <button
                      type="button"
                      className={emailResetAvailable ? "quiet-button auth-outline-button" : "primary-button"}
                      onClick={() => {
                        setError(null);
                        setRecoverStep(2);
                      }}
                    >
                      Ya tengo un código de recuperación
                    </button>
                  </form>
                ) : (
                  <form className="auth-form" onSubmit={(event) => void handleResetWithCodeSubmit(event)}>
                    <div className="auth-form-head">
                      <span className="auth-step-badge">Paso 2 de 2 · Nueva contraseña</span>
                      <h2>Restablecer acceso</h2>
                      <p className="auth-subtitle">
                        Ingresa el código de 6 dígitos enviado a tu correo o uno de tus códigos de respaldo de 8 caracteres.
                      </p>
                    </div>

                    {recoverNotice && (
                      <p className="auth-notice" role="status">{recoverNotice}</p>
                    )}

                    <label htmlFor={`${baseId}-rec2-email`}>
                      <span>Correo electrónico</span>
                      <input
                        id={`${baseId}-rec2-email`}
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        autoComplete="email"
                        placeholder="nombre@estudio.com"
                        required
                      />
                    </label>

                    <label htmlFor={`${baseId}-rec2-code`}>
                      <span>Código de recuperación</span>
                      <input
                        id={`${baseId}-rec2-code`}
                        value={resetCode}
                        onChange={(event) => setResetCode(event.target.value)}
                        autoComplete="one-time-code"
                        placeholder="123456 o XXXX-XXXX"
                        required
                      />
                    </label>

                    <label htmlFor={`${baseId}-rec2-password`}>
                      <span>Nueva contraseña</span>
                      <PasswordInput
                        id={`${baseId}-rec2-password`}
                        value={newPassword}
                        onChange={setNewPassword}
                        autoComplete="new-password"
                        placeholder="Mínimo 8 caracteres"
                        minLength={8}
                      />
                    </label>

                    <PasswordChecklist password={newPassword} />

                    <label htmlFor={`${baseId}-rec2-confirm`}>
                      <span>Confirmar nueva contraseña</span>
                      <PasswordInput
                        id={`${baseId}-rec2-confirm`}
                        value={confirmNewPassword}
                        onChange={setConfirmNewPassword}
                        autoComplete="new-password"
                        placeholder="Repite la nueva contraseña"
                        minLength={8}
                      />
                    </label>

                    {error && <p className="auth-error" role="alert">{error}</p>}

                    <button className="primary-button" type="submit" disabled={loading}>
                      {loading ? "Actualizando…" : "Restablecer contraseña"}
                    </button>

                    <button
                      type="button"
                      className="quiet-button"
                      onClick={() => {
                        setError(null);
                        setRecoverStep(1);
                      }}
                    >
                      Volver al paso anterior
                    </button>
                  </form>
                )
              )}
            </>
          )}
        </div>
      </section>
    </main>
  );
}
