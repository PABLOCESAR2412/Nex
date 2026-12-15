import { type FormEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { logoutFn } from "../lib/auth";
import { listMcpTokensFn, revokeMcpTokenFn, type McpTokenSummary } from "../lib/mcp";
import { listMcpOAuthGrantsFn, revokeMcpOAuthGrantFn, type McpOAuthGrantSummary } from "../lib/mcp-oauth-client";
import { createHermesInstallLink } from "../lib/mcp-oauth-protocol";
import { BrandProvider, useBrands } from "./brand-context";
import { SessionShellSkeleton, SkeletonRows } from "./loading-skeletons";
import { useStudioSession } from "./studio-session";
import { APP_VERSION, RELEASE_NOTES } from "../lib/version";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export function useDialogFocusTrap(dialogRef: RefObject<HTMLElement | null>, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex='-1'])") ?? []);
    focusable()[0]?.focus();
    function keepFocus(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", keepFocus);
    return () => {
      document.removeEventListener("keydown", keepFocus);
      previousFocus?.focus();
    };
  }, [dialogRef]);
}

type ViewKey = "inicio" | "calendario" | "biblioteca" | "cuentas" | "despliegues" | "ajustes" | "cuenta";
type Theme = "dark" | "light";
type McpClientKey = "hermes" | "chatgpt" | "claude" | "claude-code" | "opencode" | "custom";

const mcpClients: Array<{ key: McpClientKey; label: string }> = [
  { key: "hermes", label: "Hermes" },
  { key: "chatgpt", label: "ChatGPT" },
  { key: "claude", label: "Claude" },
  { key: "claude-code", label: "Claude Code" },
  { key: "opencode", label: "OpenCode" },
  { key: "custom", label: "Personalizada" },
];

const mcpClientGuides: Record<McpClientKey, string> = {
  hermes: "Usa “Añadir Nex a Hermes” para importar el servidor y autorízalo en el navegador.",
  chatgpt: "En ChatGPT, añade la URL como servidor MCP personalizado desde Apps o Conectores y completa OAuth.",
  claude: "En Claude, agrega Nex en Conectores personalizados con su URL y autoriza el acceso.",
  "claude-code": "Añade Nex como servidor HTTP remoto en Claude Code y completa la autorización del navegador.",
  opencode: "Añade la URL como servidor remoto en OpenCode y autentica con /mcps o `opencode mcp auth`.",
  custom: "Configúralo en cualquier cliente que admita servidores MCP remotos por Streamable HTTP y OAuth 2.1 con PKCE.",
};

const navigation: Array<{ key: ViewKey; label: string; href: string; icon: ReactNode }> = [
  { key: "inicio", label: "Inicio", href: "/", icon: <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /> },
  { key: "calendario", label: "Calendario", href: "/calendario", icon: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></> },
  { key: "biblioteca", label: "Biblioteca", href: "/biblioteca", icon: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h8M8 10h6" /></> },
  { key: "cuentas", label: "Cuentas", href: "/cuentas", icon: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M8 20v-2a4 4 0 0 1 8 0v2M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /></> },
];

function formatMcpScopes(scopes: string) {
  const labels: Record<string, string> = {
    "nex:read": "Consultar datos",
    "nex:write": "Crear y programar contenido",
    "nex:publish": "Publicar en Instagram",
    offline_access: "Mantener sesión activa",
  };
  return scopes.split(/\s+/).filter(Boolean).map((scope) => labels[scope] ?? scope).join(", ");
}

function McpConnectionDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  const [tokens, setTokens] = useState<McpTokenSummary[]>([]);
  const [oauthGrants, setOAuthGrants] = useState<McpOAuthGrantSummary[]>([]);
  const [selectedClient, setSelectedClient] = useState<McpClientKey | "">("");
  const [installLink, setInstallLink] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [endpointCopied, setEndpointCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const endpointTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    if (endpointTimerRef.current !== null) window.clearTimeout(endpointTimerRef.current);
  }, []);

  async function refresh() {
    const [legacyTokens, grants] = await Promise.all([listMcpTokensFn(), listMcpOAuthGrantsFn()]);
    setTokens(legacyTokens);
    setOAuthGrants(grants);
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([listMcpTokensFn(), listMcpOAuthGrantsFn()])
      .then(([legacyTokens, grants]) => {
        if (cancelled) return;
        setTokens(legacyTokens);
        setOAuthGrants(grants);
      })
      .catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "No se pudieron cargar las conexiones MCP."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    try {
      const endpoint = new URL("/api/mcp", window.location.origin).toString();
      setMcpUrl(endpoint);
      setInstallLink(createHermesInstallLink(endpoint));
    } catch {
      setError("No se pudo preparar la conexión segura.");
    }
  }, []);

  useDialogFocusTrap(dialogRef, onClose);

  async function revoke(token: McpTokenSummary) {
    if (!window.confirm(`¿Revocar la conexión “${token.label}”? Dejará de tener acceso a Nex.`)) return;
    setBusy(true);
    setError(null);
    try {
      await revokeMcpTokenFn({ data: { id: token.id } });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo revocar la conexión.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeOAuthGrant(grant: McpOAuthGrantSummary) {
    if (!window.confirm(`¿Revocar el acceso de “${grant.client_name}” a Nex?`)) return;
    setBusy(true);
    setError(null);
    try {
      await revokeMcpOAuthGrantFn({ data: { id: grant.id } });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo revocar el acceso OAuth.");
    } finally {
      setBusy(false);
    }
  }

  async function copyInstallLink() {
    try {
      await navigator.clipboard.writeText(installLink);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("No se pudo copiar el enlace de instalación.");
    }
  }

  async function copyMcpUrl() {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setEndpointCopied(true);
      if (endpointTimerRef.current !== null) window.clearTimeout(endpointTimerRef.current);
      endpointTimerRef.current = window.setTimeout(() => setEndpointCopied(false), 2000);
    } catch {
      setError("No se pudo copiar la dirección MCP.");
    }
  }

  const selected = mcpClients.find((client) => client.key === selectedClient);

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={dialogRef} className="mcp-dialog" role="dialog" aria-modal="true" aria-labelledby="mcp-dialog-title">
      <div className="mcp-dialog-heading">
        <div><h2 id="mcp-dialog-title">Conexiones MCP</h2><p>Revisa los agentes autorizados o prepara una conexión nueva.</p></div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar"><Icon><path d="m6 6 12 12M18 6 6 18" /></Icon></button>
      </div>
      {error && <p className="content-feedback" role="alert">{error}</p>}

      <section className="mcp-active-connections" aria-labelledby="mcp-active-title">
        <div className="mcp-section-heading">
          <div><h3 id="mcp-active-title">Conexiones activas</h3><p>Sesiones OAuth con acceso vigente a Nex.</p></div>
          <span className="mcp-active-count" aria-label={loading ? "Cargando conexiones activas" : `${oauthGrants.length} conexiones activas`}>{loading ? "…" : oauthGrants.length}</span>
        </div>
        {loading ? <SkeletonRows count={2} label="Cargando conexiones activas" variant="compact" /> : oauthGrants.length === 0 ?
          <p className="mcp-empty-state">Todavía no hay agentes autorizados. Cuando completes la conexión, aparecerá aquí con sus permisos y podrás revocarla.</p> :
          oauthGrants.map((grant) => <div className="mcp-connection-row" key={grant.id}>
            <span className="mcp-client-mark" aria-hidden="true">{grant.client_name.trim().charAt(0).toUpperCase() || "M"}</span>
            <div className="mcp-connection-info">
              <div className="mcp-connection-title"><strong>{grant.client_name}</strong><span className="mcp-active-status">Activa</span></div>
              <small>Permisos: {formatMcpScopes(grant.scopes)}</small>
              <small>Autorizada {new Date(grant.created_at.replace(" ", "T") + (grant.created_at.endsWith("Z") ? "" : "Z")).toLocaleDateString("es-EC")} · {grant.last_used_at ? `Último uso ${new Date(grant.last_used_at.replace(" ", "T") + (grant.last_used_at.endsWith("Z") ? "" : "Z")).toLocaleString("es-EC")}` : "Aún no utilizada"}</small>
            </div>
            <button className="quiet-button" type="button" disabled={busy} onClick={() => void revokeOAuthGrant(grant)}>Revocar</button>
          </div>)}
      </section>

      {tokens.length > 0 && <section className="mcp-legacy-connections" aria-labelledby="mcp-legacy-connections-title">
        <h3 id="mcp-legacy-connections-title">Claves antiguas</h3>
        <p>Estas claves usan el método anterior a OAuth. Revócalas si ya no las utiliza ningún cliente.</p>
        {tokens.map((token) => <div className="mcp-key-row" key={token.id}>
          <div><strong>{token.label}</strong><small>Creada {new Date(token.created_at.replace(" ", "T") + (token.created_at.endsWith("Z") ? "" : "Z")).toLocaleDateString("es-EC")} · {token.last_used_at ? `Último uso ${new Date(token.last_used_at.replace(" ", "T") + (token.last_used_at.endsWith("Z") ? "" : "Z")).toLocaleString("es-EC")}` : "Sin uso registrado"}</small></div>
          <button className="quiet-button" type="button" disabled={busy} onClick={() => void revoke(token)}>Revocar</button>
        </div>)}
      </section>}

      <section className="mcp-connect-section" aria-labelledby="mcp-connect-title">
        <h3 id="mcp-connect-title">Conectar un agente</h3>
        <p>Elige el agente o cliente MCP para ver cómo conectarlo.</p>
        <label className="mcp-client-label" htmlFor="mcp-client-select">Cliente o harness</label>
        <select id="mcp-client-select" className="mcp-client-select" value={selectedClient} onChange={(event) => setSelectedClient(event.target.value as McpClientKey | "")}>
          <option value="">Selecciona un agente…</option>
          {mcpClients.map((client) => <option key={client.key} value={client.key}>{client.label}</option>)}
        </select>

        {selected && <div className="mcp-client-guide" aria-live="polite">
          <div className="mcp-guide-heading"><h4>{selected.label}</h4><span>Servidor MCP remoto</span></div>
          <p>{mcpClientGuides[selected.key]}</p>
          <dl className="mcp-connection-method">
            <div><dt>Transporte</dt><dd>Streamable HTTP</dd></div>
            <div><dt>Autenticación</dt><dd>OAuth 2.1 · PKCE</dd></div>
          </dl>
          {selected.key === "hermes" && <div className="content-row-actions mcp-hermes-actions">
            <a className={`primary-button${installLink ? "" : " disabled"}`} href={installLink || undefined} aria-disabled={!installLink}>Añadir Nex a Hermes</a>
            <button className="quiet-button" type="button" onClick={() => void copyInstallLink()} disabled={!installLink}>{copied ? "Enlace copiado" : "Copiar enlace de instalación"}</button>
          </div>}
          <div className="mcp-endpoint-copy"><span>URL de Nex</span><code>{mcpUrl || "Preparando dirección segura…"}</code><button className="quiet-button" type="button" onClick={() => void copyMcpUrl()} disabled={!mcpUrl}>{endpointCopied ? "Copiada" : "Copiar URL"}</button></div>
          <p className="mcp-connection-note">Al terminar OAuth, la sesión autorizada aparecerá en Conexiones activas. Nex no muestra ni guarda claves privadas en esta pantalla.</p>
        </div>}
      </section>

      <button className="quiet-button mcp-close" type="button" onClick={onClose}>Cerrar</button>
    </section>
  </div>;
}

function VersionChangelogDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  const currentRelease = RELEASE_NOTES.find((entry) => entry.version === APP_VERSION) ?? RELEASE_NOTES[0];

  useDialogFocusTrap(dialogRef, onClose);

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="mcp-dialog changelog-dialog" role="dialog" aria-modal="true" aria-labelledby="changelog-dialog-title">
        <div className="mcp-dialog-heading">
          <div>
            <h2 id="changelog-dialog-title">Novedades de Nex</h2>
            <p>Versión actual <strong>v{APP_VERSION}</strong>{currentRelease ? ` · ${currentRelease.summary}` : ""}</p>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar"><Icon><path d="m6 6 12 12M18 6 6 18" /></Icon></button>
        </div>

        <div className="changelog-list">
          {RELEASE_NOTES.map((release) => {
            const isCurrent = release.version === APP_VERSION;
            return (
              <details key={release.version} className="changelog-entry">
                <summary className="changelog-entry-summary">
                  <div className="changelog-entry-title">
                    <strong>v{release.version}</strong>
                    {isCurrent && <span className="changelog-entry-badge">Actual</span>}
                    <time dateTime={release.date}>{release.date}</time>
                  </div>
                  <p>{release.summary}</p>
                </summary>
                <ul className="changelog-entry-changes">
                  {release.changes.map((change) => (
                    <li key={change.text} className="changelog-change-item">
                      <span className="changelog-change-tags">
                        <span className={`changelog-tag changelog-tag-${change.type.toLowerCase()}`}>{change.type}</span>
                        <span className={`changelog-complexity changelog-complexity-${change.complexity.toLowerCase()}`}>{change.complexity}</span>
                      </span>
                      <span>{change.text}</span>
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </div>

        <button className="quiet-button mcp-close" type="button" onClick={onClose}>Cerrar</button>
      </section>
    </div>
  );
}

function BrandBreadcrumbSelect() {
  const { brands, activeBrandId, setActiveBrandId } = useBrands();
  if (brands.length === 0) return null;
  return (
    <div className="sidebar-profile-switcher">
      <label className="sidebar-profile-label" htmlFor="sidebar-brand-select">Perfil</label>
      <select
        id="sidebar-brand-select"
        aria-label="Marca activa"
        className="sidebar-profile-select"
        value={activeBrandId ?? "all"}
        onChange={(event) => setActiveBrandId(event.target.value === "all" ? null : event.target.value)}
      >
        <option value="all">Centro de control</option>
        {brands.map((brand) => (
          <option key={brand.id} value={brand.id}>{brand.name}</option>
        ))}
      </select>
    </div>
  );
}

export function applyStudioTheme(mode: Theme, palette: string) {
  const root = document.documentElement;
  root.dataset.themeSwitching = "1";
  root.dataset.theme = mode;
  root.dataset.palette = palette;
  window.localStorage.setItem("nex-theme", mode);
  window.localStorage.setItem("nex-palette", palette);
  // Flush styles in the same frame so buttons and surfaces switch simultaneously with zero transition lag.
  void root.offsetHeight;
  window.dispatchEvent(new CustomEvent("nex-theme-change"));
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => {
      delete root.dataset.themeSwitching;
    });
  } else {
    delete root.dataset.themeSwitching;
  }
}

export function StudioShell({ active, children }: { active: ViewKey; children: ReactNode }) {
  const { user, checked } = useStudioSession();
  const [theme, setTheme] = useState<Theme>("dark");
  const [search, setSearch] = useState("");
  const [showMcp, setShowMcp] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncTheme = () => {
      const saved = window.localStorage.getItem("nex-theme");
      const nextTheme: Theme = saved === "light" ? "light" : "dark";
      const nextPalette = window.localStorage.getItem("nex-palette") || (nextTheme === "light" ? "botanical-light" : "stitch-dark");
      setTheme(nextTheme);
      document.documentElement.dataset.theme = nextTheme;
      document.documentElement.dataset.palette = nextPalette;
    };
    syncTheme();
    window.addEventListener("nex-theme-change", syncTheme);
    return () => window.removeEventListener("nex-theme-change", syncTheme);
  }, []);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search).get("q");
    if (query) setSearch(query);
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!userMenuOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setUserMenuOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [userMenuOpen]);

  async function handleInstallApp() {
    if (!installPrompt) return;
    const promptEvent = installPrompt;
    setInstallPrompt(null);
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
    } catch {
      // Ignora si el navegador canceló o ya consumió el evento de instalación.
    }
  }

  function changeTheme() {
    const nextTheme = theme === "dark" ? "light" : "dark";
    const nextPalette = nextTheme === "light" ? "botanical-light" : "stitch-dark";
    setTheme(nextTheme);
    applyStudioTheme(nextTheme, nextPalette);
  }

  function searchContent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    window.location.assign(query ? `/biblioteca?q=${encodeURIComponent(query)}` : "/biblioteca");
  }

  async function handleLogout() {
    try { await logoutFn(); } catch {}
    window.location.replace("/login");
  }

  if (!checked || !user) return <SessionShellSkeleton />;

  return <BrandProvider><div className="app-shell">
    <aside className="sidebar" aria-label="Navegación principal">
      <Link className="brand" to="/" aria-label="Nex, inicio">
        <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M9 30 30 9M11 10l19 20M8 20h24" /><circle cx="9" cy="30" r="2.2" /><circle cx="30" cy="9" r="2.2" /><circle cx="30" cy="30" r="2.2" /></svg>
        <span>Nex</span>
      </Link>

      <BrandBreadcrumbSelect />

      <nav className="primary-nav">
        <p className="nav-label">Espacio</p>
        {navigation.map((item) => (
          <Link key={item.key} to={item.href} className="nav-link" activeProps={{ className: "nav-link active" }} activeOptions={{ exact: true }} aria-label={item.label} title={item.label}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{item.icon}</svg>
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="sidebar-bottom">
        <div className="user-menu-anchor" ref={userMenuRef}>
          {userMenuOpen && (
            <div className="user-menu-popover" role="menu" aria-label="Opciones de perfil">
              <Link className="user-menu-item" to="/ajustes" role="menuitem" onClick={() => setUserMenuOpen(false)}>
                <Icon><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.8-.6a8 8 0 0 1-1.5.9l-.4 1.9h-2.8l-.4-1.9a8 8 0 0 1-1.5-.9l-1.8.6-1.4-2.4 1.4-1.1a7.4 7.4 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.8.6a8 8 0 0 1 1.5-.9l.4-1.9h2.8l.4 1.9a8 8 0 0 1 1.5.9l1.8-.6 1.4 2.4-1.4 1.1a7.4 7.4 0 0 1 0 1.7Z" transform="translate(-2 -2)" /></Icon>
                <span>Ajustes</span>
              </Link>
              <Link className="user-menu-item" to="/cuenta" role="menuitem" onClick={() => setUserMenuOpen(false)}>
                <Icon><circle cx="12" cy="8" r="4" /><path d="M5 20a7 7 0 0 1 14 0" /></Icon>
                <span>Cuenta</span>
              </Link>
              <button
                type="button"
                className="user-menu-item user-menu-item-danger"
                role="menuitem"
                onClick={() => void handleLogout()}
              >
                <Icon><path d="M10 17l5-5-5-5M15 12H3M21 19V5a2 2 0 0 0-2-2h-5" /></Icon>
                <span>Cerrar sesión</span>
              </button>
            </div>
          )}
          <button
            type="button"
            className="user-profile user-profile-trigger"
            aria-expanded={userMenuOpen}
            aria-haspopup="menu"
            aria-label="Opciones de cuenta y sesión"
            onClick={() => setUserMenuOpen((open) => !open)}
          >
            <span className="avatar">{(user.name?.trim()[0] ?? user.email[0] ?? "N").toUpperCase()}</span>
            <span className="user-profile-copy"><strong>{user.name || user.email.split("@")[0]}</strong><small><i className="session-pulse-dot" />{user.email}</small></span>
            <Icon className="icon user-profile-chevron"><path d="m7 15 5-5 5 5" /></Icon>
          </button>
        </div>
        {installPrompt && (
          <button className="install-app-button" type="button" onClick={() => void handleInstallApp()}>
            <Icon><path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></Icon>
            <span>Instalar Nex</span>
          </button>
        )}
        <button
          type="button"
          className="sidebar-version"
          onClick={() => setShowChangelog(true)}
          aria-label={`Ver detalles de la versión v${APP_VERSION}`}
        >
          <span>Nex</span>
          <span className="sidebar-version-meta">
            <span>Novedades</span>
            <span>v{APP_VERSION}</span>
            <Icon><path d="m9 18 6-6-6-6" /></Icon>
          </span>
        </button>
      </div>
    </aside>

    <main className="main-panel">
      <header className="topbar">
        <div className="breadcrumb"><span className="breadcrumb-current">{navigation.find((item) => item.key === active)?.label ?? (active === "despliegues" ? "Despliegues" : active === "ajustes" ? "Ajustes" : active === "cuenta" ? "Cuenta" : "")}</span></div>
        <div className="topbar-actions">
          <form className="search-box" role="search" onSubmit={searchContent}>
            <Icon><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 5 5" /></Icon>
            <input ref={searchRef} aria-label="Buscar en la biblioteca" placeholder="Buscar piezas, videos…" value={search} onChange={(event) => setSearch(event.target.value)} />
            <kbd>Ctrl K</kbd>
          </form>
          <span className="topbar-env-pill" aria-hidden="true"><i />Nex Studio</span>
          <button className="topbar-action-button" type="button" onClick={() => setShowMcp(true)} aria-label="Administrar conexiones MCP"><Icon><circle cx="8" cy="8" r="3" /><circle cx="16" cy="16" r="3" /><path d="m10 10 4 4M19 5h2v2M3 17v2h2" /></Icon><span>Conectar MCP</span></button>
          <button className="icon-button theme-toggle" type="button" onClick={changeTheme} aria-label={`Cambiar a modo ${theme === "dark" ? "claro" : "oscuro"}`} title={`Modo ${theme === "dark" ? "claro" : "oscuro"}`}>
            {theme === "dark" ? <Icon><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></Icon> : <Icon><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z" /></Icon>}
          </button>
        </div>
      </header>
      <div className="content-wrap" data-view={active}>{children}</div>
    </main>
    {showMcp && <McpConnectionDialog onClose={() => setShowMcp(false)} />}
    {showChangelog && <VersionChangelogDialog onClose={() => setShowChangelog(false)} />}
    <div id="nex-portal-root" />
  </div></BrandProvider>;
}

export function PageIntro({ title, subtitle, note }: { title: string; subtitle: string; note?: string }) {
  return (
    <section className="page-intro" aria-labelledby="page-title">
      <div><h1 id="page-title">{title}</h1><p className="welcome-subtitle">{subtitle}</p></div>
      {note && <span className="sample-note-inline">{note}</span>}
    </section>
  );
}

export function Icon({ children, className = "icon" }: { children: ReactNode; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

export function PrototypeNotice({ children }: { children: string }) {
  return <p className="prototype-notice"><span className="status-dot" />{children}</p>;
}
