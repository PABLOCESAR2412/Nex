import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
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

export function SettingsPage() {
  return <StudioShell active="ajustes">
    <PageIntro title="Ajustes" subtitle="Opciones de conexión y apariencia de tu estudio." />
    <PageSection title="Apariencia" detail="El modo oscuro se abre por defecto. Puedes cambiarlo desde el botón de tema en la barra superior.">
      <p className="settings-hint">La preferencia de tema se guarda en este navegador.</p>
    </PageSection>
    <PageSection title="Redes sociales" detail="Administra tus conexiones de Buffer, Instagram y TikTok.">
      <Link className="primary-button" to="/cuentas">Gestionar cuentas</Link>
    </PageSection>
    <RegisteredUsersSection />
  </StudioShell>;
}
