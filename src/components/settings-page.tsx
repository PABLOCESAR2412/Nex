import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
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

  return <PageSection title="Usuarios registrados" detail="Directorio de solo lectura; el acceso está restringido a administradores.">
    {error ? <p className="content-feedback" role="alert">No se pudo cargar el directorio de usuarios.</p>
      : !directory ? <SkeletonRows count={3} label="Cargando usuarios registrados" variant="compact" />
        : directory.status === "not_configured" ? <p className="settings-hint">Vista protegida y aún sin administrador configurado. Define <code>NEX_ADMIN_EMAILS</code> en las variables del Worker con el correo de inicio de sesión autorizado; admite varios correos separados por comas.</p>
          : directory.status === "forbidden" ? <p className="content-empty">Esta cuenta no tiene permiso para consultar el directorio.</p>
            : <>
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
            </>}
  </PageSection>;
}

export function DeploymentsPage() {
  return <StudioShell active="despliegues">
    <PageIntro title="Despliegues" subtitle="Próximamente: esta sección está en preparación." />
    <section className="deferred-panel"><span className="aside-orbit"><Icon><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></Icon></span><h2>Lo veremos más adelante</h2><p>Por ahora Nex se enfoca en organizar el contenido y conectar tus redes sociales. Aquí aparecerán datos reales cuando activemos esta parte.</p><Link className="primary-button" to="/cuentas">Ir a cuentas sociales</Link></section>
  </StudioShell>;
}

function BrandsSection() {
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
      setNotice("Marca creada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear la marca.");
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
      setNotice("Marca actualizada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar la marca.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive(brand: Brand) {
    if (!window.confirm(`¿Archivar la marca “${brand.name}”? Sus piezas y cuentas se conservarán sin marca.`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await archiveBrandFn({ data: { id: brand.id } });
      if (editingId === brand.id) setEditingId(null);
      await refreshBrands();
      setNotice("Marca archivada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo archivar la marca.");
    } finally {
      setBusy(false);
    }
  }

  return <PageSection title="Marcas" detail="Organiza tus piezas de contenido y cuentas sociales por marca o proyecto.">
    {error && <p className="content-feedback" role="alert">{error}</p>}
    {notice && <p className="content-feedback">{notice}</p>}
    {loading ? <SkeletonRows count={2} label="Cargando marcas" variant="compact" />
      : brands.length === 0 ? <p className="content-empty">Todavía no has creado marcas. Usa el formulario para añadir la primera.</p>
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
          Nueva marca
          <input placeholder="Nombre de la marca" value={name} maxLength={80} required disabled={busy} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Descripción (opcional)
          <input placeholder="Descripción breve" value={description} maxLength={300} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </div>
      <div className="content-row-actions">
        <button className="primary-button" type="submit" disabled={busy}>Crear marca</button>
      </div>
    </form>
  </PageSection>;
}

export function SettingsPage() {
  return <StudioShell active="ajustes">
    <PageIntro title="Ajustes" subtitle="Opciones de conexión y apariencia de tu estudio." />
    <BrandsSection />
    <PageSection title="Apariencia" detail="El modo oscuro se abre por defecto. Puedes cambiarlo desde el botón de tema en la barra superior.">
      <p className="settings-hint">La preferencia de tema se guarda en este navegador.</p>
    </PageSection>
    <PageSection title="Redes sociales" detail="Administra tus conexiones de Buffer, Instagram y TikTok.">
      <Link className="primary-button" to="/cuentas">Gestionar cuentas</Link>
    </PageSection>
    <RegisteredUsersSection />
  </StudioShell>;
}
