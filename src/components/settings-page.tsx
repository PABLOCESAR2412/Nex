import { useEffect, useId, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { regenerateRecoveryCodesFn, updatePasswordFn } from "../lib/auth";
import { archiveBrandFn, createBrandFn, updateBrandFn, type Brand } from "../lib/brands";
import { useBrands } from "./brand-context";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { PageSection } from "./studio-ui";
import { listRegisteredUsersFn, type RegisteredUsersResult } from "../lib/user-admin-client";

function formatRegisteredAt(value: string) {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
}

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

function RegisteredUsersSection() {
  const [directory, setDirectory] = useState<RegisteredUsersResult | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listRegisteredUsersFn()
      .then((result) => { if (!cancelled) setDirectory(result); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, []);

  if (error || !directory || directory.status !== "ready") {
    return null;
  }

  return <PageSection title="Usuarios registrados" detail="Directorio de solo lectura; el acceso está restringido a administradores.">
    <div className="users-directory-summary"><strong>{directory.total.toLocaleString("es-EC")}</strong><span>cuentas registradas</span></div>
    {directory.users.length === 0 ? <p className="content-empty">Aún no hay usuarios registrados.</p> : <div className="users-table-wrap">
      <table className="users-table">
        <thead><tr><th>Nombre</th><th>Correo</th><th>Registro</th><th>Sesiones activas</th></tr></thead>
        <tbody>{directory.users.map((user) => <tr key={user.email}>
          <td>{user.name?.trim() || "Sin nombre"}</td><td>{user.email}</td><td>{formatRegisteredAt(user.created_at)}</td><td>{user.active_sessions}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {directory.truncated && <p className="settings-hint">Se muestran hasta 500 cuentas. Hay {directory.total.toLocaleString("es-EC")} en total.</p>}
  </PageSection>;
}

export function DeploymentsPage() {
  return <StudioShell active="despliegues">
    <PageIntro title="Despliegues" subtitle="Próximamente: esta sección está en preparación." />
    <section className="deferred-panel"><span className="aside-orbit"><Icon><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></Icon></span><h2>Lo veremos más adelante</h2><p>Por ahora Nex se enfoca en organizar el contenido y conectar tus redes sociales. Aquí aparecerán datos reales cuando activemos esta parte.</p><Link className="primary-button" to="/cuentas">Ir a cuentas sociales</Link></section>
  </StudioShell>;
}

function StudioProfilesSection() {
  const { brands, loading, refreshBrands } = useBrands();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createBrandFn({ data: { name: trimmedName, description: description.trim() || undefined } });
      setName("");
      setDescription("");
      await refreshBrands();
      setNotice("Perfil de estudio creado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear el perfil.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(brand: Brand) {
    setEditingId(brand.id);
    setEditName(brand.name);
    setEditDescription(brand.description ?? "");
    setError(null);
    setNotice(null);
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const trimmedName = editName.trim();
    if (!trimmedName) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateBrandFn({ data: { id, name: trimmedName, description: editDescription.trim() || null } });
      setEditingId(null);
      await refreshBrands();
      setNotice("Perfil de estudio actualizado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar el perfil.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive(brand: Brand) {
    if (!window.confirm(`¿Archivar el perfil “${brand.name}”? Sus piezas y cuentas se conservarán sin perfil asignado.`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await archiveBrandFn({ data: { id: brand.id } });
      if (editingId === brand.id) setEditingId(null);
      await refreshBrands();
      setNotice("Perfil de estudio archivado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo archivar el perfil.");
    } finally {
      setBusy(false);
    }
  }

  return <PageSection title="Perfiles de estudio" detail="Organiza y aísla tus piezas de contenido, programación y cuentas sociales por marca o proyecto.">
    {error && <p className="content-feedback" role="alert">{error}</p>}
    {notice && <p className="content-feedback">{notice}</p>}
    {loading ? <SkeletonRows count={2} label="Cargando perfiles de estudio" variant="compact" />
      : brands.length === 0 ? <p className="content-empty">Todavía no has creado perfiles de estudio. Usa el formulario para añadir el primero.</p>
        : brands.map((brand) => (
          <div className="preference-row" key={brand.id}>
            {editingId === brand.id ? (
              <form className="content-edit-form" style={{ width: "100%" }} onSubmit={(event) => void handleSaveEdit(event, brand.id)}>
                <div className="content-fields">
                  <label>
                    Nombre
                    <input value={editName} maxLength={80} required disabled={busy} onChange={(event) => setEditName(event.target.value)} />
                  </label>
                  <label>
                    Descripción
                    <input value={editDescription} maxLength={300} disabled={busy} onChange={(event) => setEditDescription(event.target.value)} />
                  </label>
                </div>
                <div className="content-row-actions">
                  <button className="primary-button" type="submit" disabled={busy}>Guardar</button>
                  <button className="quiet-button" type="button" disabled={busy} onClick={() => setEditingId(null)}>Cancelar</button>
                </div>
              </form>
            ) : (
              <>
                <div>
                  <strong>{brand.name}</strong>
                  {brand.description && <p>{brand.description}</p>}
                  <p>{brand.content_count} {brand.content_count === 1 ? "pieza" : "piezas"} · {brand.account_count} {brand.account_count === 1 ? "cuenta" : "cuentas"}</p>
                </div>
                <div className="content-row-actions">
                  <button className="quiet-button" type="button" disabled={busy} onClick={() => startEdit(brand)}>Editar</button>
                  <button className="quiet-button delete-content-button" type="button" disabled={busy} onClick={() => void handleArchive(brand)}>Archivar</button>
                </div>
              </>
            )}
          </div>
        ))}
    <form className="content-edit-form" style={{ marginTop: 18 }} onSubmit={(event) => void handleCreate(event)}>
      <div className="content-fields">
        <label>
          Nuevo perfil
          <input placeholder="Nombre del perfil o marca" value={name} maxLength={80} required disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Descripción (opcional)
          <input placeholder="Descripción breve" value={description} maxLength={300} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </div>
      <div className="content-row-actions">
        <button className="primary-button" type="submit" disabled={busy}>Crear perfil</button>
      </div>
    </form>
  </PageSection>;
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
                Guarda estos 8 códigos en un gestor seguro. No volverán a mostrarse al salir de Ajustes.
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

function AppearanceSection() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    const syncTheme = () => {
      const saved = window.localStorage.getItem("nex-theme");
      setTheme(saved === "light" ? "light" : "dark");
    };
    syncTheme();
    window.addEventListener("nex-theme-change", syncTheme);
    return () => window.removeEventListener("nex-theme-change", syncTheme);
  }, []);

  function applyTheme(nextTheme: "dark" | "light") {
    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    window.localStorage.setItem("nex-theme", nextTheme);
    window.dispatchEvent(new CustomEvent("nex-theme-change"));
  }

  return (
    <PageSection title="Apariencia" detail="Elige el tema visual del estudio. Se sincroniza al instante en todo Nex.">
      <div className="theme-selector-group" role="group" aria-label="Tema de apariencia">
        <button
          type="button"
          className={`theme-option-button${theme === "dark" ? " is-active" : ""}`}
          aria-pressed={theme === "dark"}
          onClick={() => applyTheme("dark")}
        >
          <strong>Oscuro</strong>
          <span>Verde pino profundo</span>
        </button>
        <button
          type="button"
          className={`theme-option-button${theme === "light" ? " is-active" : ""}`}
          aria-pressed={theme === "light"}
          onClick={() => applyTheme("light")}
        >
          <strong>Claro</strong>
          <span>Superficie luminosa</span>
        </button>
      </div>
    </PageSection>
  );
}

export function SettingsPage() {
  return <StudioShell active="ajustes">
    <PageIntro title="Ajustes" subtitle="Perfiles de estudio, seguridad, conexión y apariencia de tu estudio." />
    <StudioProfilesSection />
    <SecuritySection />
    <AppearanceSection />
    <PageSection title="Redes sociales" detail="Administra tus conexiones oficiales de Instagram y TikTok.">
      <Link className="primary-button" to="/cuentas">Gestionar cuentas</Link>
    </PageSection>
    <RegisteredUsersSection />
  </StudioShell>;
}
