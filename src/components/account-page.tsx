import { Link } from "@tanstack/react-router";
import { logoutFn } from "../lib/auth";
import { useStudioSession } from "./studio-session";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { PageSection } from "./studio-ui";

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
        subtitle="Identidad de tu sesión actual y datos básicos de acceso en Nex."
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
