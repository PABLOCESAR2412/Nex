import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  deleteAiSettingsFn,
  getAiSettingsFn,
  saveAiSettingsFn,
  testAiConnectionFn,
} from "../lib/ai";
import { GEMINI_MODELS, type AiSettingsSummary, type GeminiModelId } from "../lib/ai-models";
import { archiveBrandFn, createBrandFn, updateBrandFn, type Brand } from "../lib/brands";
import { listSocialAccountsFn } from "../lib/social";
import { listRegisteredUsersFn, type RegisteredUsersResult } from "../lib/user-admin-client";
import { useBrands } from "./brand-context";
import { SkeletonRows } from "./loading-skeletons";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { PageSection, SocialIcon } from "./studio-ui";

type ThemeMode = "dark" | "light";
type PaletteKey = "stitch-dark" | "botanical-light" | "github-dark" | "github-light" | "monokai" | "tokyo-night";

export const THEME_PRESETS: Array<{
  key: PaletteKey;
  label: string;
  description: string;
  mode: ThemeMode;
  swatches: [string, string, string];
}> = [
  { key: "stitch-dark", label: "Stitch Botánico (Oscuro)", description: "Verde pino profundo y salvia", mode: "dark", swatches: ["#081610", "#14221c", "#d0e9bd"] },
  { key: "botanical-light", label: "Claro Botánico", description: "Superficie luminosa y bosque", mode: "light", swatches: ["#f5f7f3", "#ffffff", "#1e462d"] },
  { key: "github-dark", label: "GitHub Dark", description: "Grafito nocturno y azul acento", mode: "dark", swatches: ["#0d1117", "#161b22", "#58a6ff"] },
  { key: "github-light", label: "GitHub Light", description: "Blanco nítido y contraste alto", mode: "light", swatches: ["#f6f8fa", "#ffffff", "#0969da"] },
  { key: "monokai", label: "Monokai", description: "Carbón cálido y lima vibrante", mode: "dark", swatches: ["#1e1f1c", "#272822", "#a6e22e"] },
  { key: "tokyo-night", label: "Tokyo Night", description: "Índigo nocturno y cian neón", mode: "dark", swatches: ["#16161e", "#1a1b26", "#7aa2f7"] },
];

type ActivityItem = {
  id: string;
  code: string;
  user_name: string | null;
  user_email: string;
  user_role: string;
  method: string;
  path: string;
  summary: string;
  response_json: string | null;
  created_at: string;
};

function formatRegisteredAt(value: string) {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-EC", { day: "2-digit", month: "short", year: "numeric" });
}

function formatActivityTime(value: string) {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("es-EC", { dateStyle: "short", timeStyle: "short" });
}

function formatJsonPreview(raw: string | null) {
  if (!raw) return "{}";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function AppSettingsTab() {
  const { brands, loading: brandsLoading, refreshBrands } = useBrands();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [configured, setConfigured] = useState<{ Instagram: boolean; TikTok: boolean } | null>(null);

  useEffect(() => {
    let cancelled = false;
    listSocialAccountsFn()
      .then((result) => {
        if (!cancelled) {
          setConfigured({
            Instagram: Boolean(result.configured.Instagram),
            TikTok: Boolean(result.configured.TikTok),
          });
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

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
      setNotice("Perfil actualizado.");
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
      setNotice("Perfil archivado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo archivar el perfil.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageSection title="Perfiles" detail="Organiza y aísla tus piezas de contenido, calendario y redes sociales por proyecto.">
        {error && <p className="content-feedback" role="alert">{error}</p>}
        {notice && <p className="content-feedback" role="status">{notice}</p>}
        {brandsLoading ? (
          <SkeletonRows count={2} label="Cargando perfiles" variant="compact" />
        ) : brands.length === 0 ? (
          <p className="content-empty">Todavía no has creado perfiles en tu cuenta. Crea el primero abajo.</p>
        ) : (
          <div className="settings-profiles-list">
            {brands.map((brand) => (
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
          </div>
        )}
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
      </PageSection>

      <PageSection title="Conexiones de aplicaciones" detail="Estado oficial de las integraciones soportadas por Nex. Las cuentas individuales se administran en Cuentas.">
        <div className="app-integrations-grid">
          <div className="app-integration-card">
            <div className="app-integration-head">
              <span className="account-social account-social-instagram"><SocialIcon platform="Instagram" /></span>
              <div>
                <strong>Instagram</strong>
                <span>Meta Graph API · Reels</span>
              </div>
              <span className={`account-status${configured?.Instagram ? "" : " account-status-muted"}`}>
                <i />
                {configured === null ? "Comprobando…" : configured.Instagram ? "Configurada" : "Pendiente"}
              </span>
            </div>
            <p>Publicación directa de Reels en cuentas profesionales mediante OAuth oficial y permisos de contenido.</p>
          </div>

          <div className="app-integration-card">
            <div className="app-integration-head">
              <span className="account-social account-social-tiktok"><SocialIcon platform="TikTok" /></span>
              <div>
                <strong>TikTok</strong>
                <span>Login Kit + Content Posting API</span>
              </div>
              <span className={`account-status${configured?.TikTok ? "" : " account-status-muted"}`}>
                <i />
                {configured === null ? "Comprobando…" : configured.TikTok ? "Configurada" : "Pendiente"}
              </span>
            </div>
            <p>Entrega de videos al buzón de borradores de TikTok (scope <code>user.info.basic</code> y <code>video.upload</code>).</p>
          </div>
        </div>
        <div className="content-row-actions" style={{ marginTop: 14 }}>
          <Link className="quiet-button" to="/cuentas">Ir a Cuentas conectadas</Link>
        </div>
      </PageSection>

      <GeminiSettingsSection />
    </>
  );
}

function GeminiSettingsSection() {
  const [settings, setSettings] = useState<AiSettingsSummary | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [selectedModel, setSelectedModel] = useState<GeminiModelId>("gemini-3.5-flash-lite");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getAiSettingsFn()
      .then((res) => {
        if (!cancelled) {
          setSettings(res);
          setSelectedModel(res.model);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  async function handleSaveAi(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const updated = await saveAiSettingsFn({
        data: {
          model: selectedModel,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        },
      });
      setSettings(updated);
      setApiKeyInput("");
      setAiNotice(
        updated.configured
          ? `Conexión con Gemini guardada (${updated.model}).`
          : "Modelo predeterminado actualizado. Añade una API key para activar la generación.",
      );
    } catch (cause) {
      setAiError(cause instanceof Error ? cause.message : "No se pudo guardar la configuración de Gemini.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestAi() {
    setTesting(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const result = await testAiConnectionFn();
      setAiNotice(`Conexión correcta con ${result.model} (${result.latencyMs} ms).`);
    } catch (cause) {
      setAiError(cause instanceof Error ? cause.message : "No se pudo conectar con Gemini.");
    } finally {
      setTesting(false);
    }
  }

  async function handleClearKey() {
    if (!window.confirm("¿Quitar tu API key personal de Gemini guardada en Nex?")) return;
    setBusy(true);
    setAiError(null);
    setAiNotice(null);
    try {
      const updated = await deleteAiSettingsFn();
      setSettings(updated);
      setAiNotice("Se quitó la clave personal de Gemini.");
    } catch (cause) {
      setAiError(cause instanceof Error ? cause.message : "No se pudo eliminar la clave.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageSection title="Inteligencia Artificial (Google Gemini)" detail="Usa el modelo más económico por defecto para redactar títulos, descripciones con hashtags y guiones al crear o editar piezas.">
      <div className="app-integration-card ai-settings-card">
        <div className="app-integration-head">
          <span className="account-social ai-gemini-badge">
            <Icon><path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z" /></Icon>
          </span>
          <div>
            <strong>Google Gemini</strong>
            <span>
              {settings === null
                ? "Cargando estado…"
                : settings.configured
                  ? `${settings.model} · Clave ${settings.source === "env" ? "de entorno" : "cifrada en Nex"} (${settings.keyHint})`
                  : "Pendiente de configurar · Modelo base: gemini-3.5-flash-lite"}
            </span>
          </div>
          <span className={`account-status${settings?.configured ? "" : " account-status-muted"}`}>
            <i />
            {settings?.configured ? "Activa" : "Sin clave"}
          </span>
        </div>

        {aiError && <p className="content-feedback" role="alert">{aiError}</p>}
        {aiNotice && <p className="content-feedback" role="status">{aiNotice}</p>}

        <form className="content-edit-form" onSubmit={(event) => void handleSaveAi(event)}>
          <div className="content-fields">
            <label>
              Modelo predeterminado
              <select
                value={selectedModel}
                disabled={busy}
                onChange={(event) => setSelectedModel(event.target.value as GeminiModelId)}
              >
                {GEMINI_MODELS.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label} — {model.note}
                  </option>
                ))}
              </select>
            </label>
            <label>
              API key de Gemini {settings?.configured ? "(opcional para reemplazar)" : ""}
              <div className="password-input-wrap">
                <input
                  type={showKey ? "text" : "password"}
                  value={apiKeyInput}
                  placeholder={settings?.keyHint ? `Guardada: ${settings.keyHint}` : "AIza..."}
                  autoComplete="off"
                  disabled={busy}
                  onChange={(event) => setApiKeyInput(event.target.value)}
                />
                <button
                  type="button"
                  className="password-toggle-button"
                  onClick={() => setShowKey((prev) => !prev)}
                >
                  {showKey ? "Ocultar" : "Ver"}
                </button>
              </div>
            </label>
          </div>
          <div className="content-row-actions">
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Guardar configuración IA"}
            </button>
            {settings?.configured && (
              <button className="quiet-button" type="button" disabled={busy || testing} onClick={() => void handleTestAi()}>
                {testing ? "Probando…" : "Probar conexión"}
              </button>
            )}
            {settings?.source === "user" && (
              <button className="quiet-button delete-content-button" type="button" disabled={busy} onClick={() => void handleClearKey()}>
                Quitar clave
              </button>
            )}
          </div>
        </form>
      </div>
    </PageSection>
  );
}

function AppearanceSection() {
  const [palette, setPalette] = useState<PaletteKey>("stitch-dark");

  useEffect(() => {
    const syncPalette = () => {
      const savedPalette = window.localStorage.getItem("nex-palette") as PaletteKey | null;
      const savedTheme = window.localStorage.getItem("nex-theme");
      if (savedPalette && THEME_PRESETS.some((p) => p.key === savedPalette)) {
        setPalette(savedPalette);
      } else {
        setPalette(savedTheme === "light" ? "botanical-light" : "stitch-dark");
      }
    };
    syncPalette();
    window.addEventListener("nex-theme-change", syncPalette);
    return () => window.removeEventListener("nex-theme-change", syncPalette);
  }, []);

  function applyPreset(preset: typeof THEME_PRESETS[number]) {
    setPalette(preset.key);
    document.documentElement.dataset.theme = preset.mode;
    document.documentElement.dataset.palette = preset.key;
    window.localStorage.setItem("nex-theme", preset.mode);
    window.localStorage.setItem("nex-palette", preset.key);
    window.dispatchEvent(new CustomEvent("nex-theme-change"));
  }

  return (
    <PageSection title="Apariencia" detail="Elige una paleta visual para todo Nex. Se aplica en vivo y se guarda en este navegador.">
      <div className="theme-presets-grid" role="group" aria-label="Tema de apariencia">
        {THEME_PRESETS.map((preset) => {
          const isActive = palette === preset.key;
          return (
            <button
              key={preset.key}
              type="button"
              className={`theme-option-button${isActive ? " is-active" : ""}`}
              aria-pressed={isActive}
              onClick={() => applyPreset(preset)}
            >
              <div className="theme-preset-top">
                <strong>{preset.label}</strong>
                <span className="theme-preset-swatches" aria-hidden="true">
                  {preset.swatches.map((hex) => (
                    <i key={hex} style={{ background: hex }} />
                  ))}
                </span>
              </div>
              <span>{preset.description}</span>
            </button>
          );
        })}
      </div>

      <div className="appearance-preview-grid">
        <div className="appearance-preview-card">
          <h4>Colores activos del tema</h4>
          <div className="appearance-token-swatches">
            <div className="appearance-token-item"><span className="swatch-box swatch-bg" /><div><strong>Fondo</strong><small>Base del lienzo</small></div></div>
            <div className="appearance-token-item"><span className="swatch-box swatch-surface" /><div><strong>Superficie</strong><small>Tarjetas y paneles</small></div></div>
            <div className="appearance-token-item"><span className="swatch-box swatch-accent" /><div><strong>Acento</strong><small>Acción primaria</small></div></div>
            <div className="appearance-token-item"><span className="swatch-box swatch-text" /><div><strong>Texto</strong><small>Lectura principal</small></div></div>
            <div className="appearance-token-item"><span className="swatch-box swatch-border" /><div><strong>Borde</strong><small>Divisores finos</small></div></div>
          </div>
        </div>

        <div className="appearance-preview-card">
          <h4>Tipografías del sistema</h4>
          <div className="appearance-font-list">
            <div className="appearance-font-item">
              <span className="font-sample-serif">Newsreader</span>
              <small>Titulares editoriales y métricas</small>
            </div>
            <div className="appearance-font-item">
              <span className="font-sample-sans">Plus Jakarta Sans</span>
              <small>Interfaz, formularios y lectura</small>
            </div>
            <div className="appearance-font-item">
              <span className="font-sample-mono">JetBrains Mono</span>
              <small>Etiquetas técnicas, fechas y JSON</small>
            </div>
          </div>
        </div>
      </div>
    </PageSection>
  );
}

function RegisteredUsersSection({ directory }: { directory: RegisteredUsersResult | null }) {
  if (!directory || directory.status !== "ready") {
    return null;
  }

  return (
    <PageSection title="Usuarios registrados" detail="Directorio de solo lectura; el acceso está restringido a administradores.">
      <div className="users-directory-summary">
        <strong>{directory.total.toLocaleString("es-EC")}</strong>
        <span>{directory.total === 1 ? "cuenta registrada" : "cuentas registradas"}</span>
      </div>
      {directory.users.length === 0 ? (
        <p className="content-empty">Aún no hay usuarios registrados.</p>
      ) : (
        <div className="users-table-wrap">
          <table className="users-table users-table-spaced">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Registro</th>
                <th>Sesiones activas</th>
              </tr>
            </thead>
            <tbody>
              {directory.users.map((user) => (
                <tr key={user.email}>
                  <td>{user.name?.trim() || "Sin nombre"}</td>
                  <td>{user.email}</td>
                  <td>{formatRegisteredAt(user.created_at)}</td>
                  <td>{user.active_sessions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {directory.truncated && (
        <p className="settings-hint">Se muestran hasta 500 cuentas. Hay {directory.total.toLocaleString("es-EC")} en total.</p>
      )}
    </PageSection>
  );
}

function ActionsSection() {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadActivity() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/activity", { cache: "no-store" });
      if (!response.ok) throw new Error("No se pudo cargar el historial de actividad.");
      const data = await response.json() as { ok?: boolean; items?: ActivityItem[] };
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cargar el historial de actividad.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadActivity();
  }, []);

  return (
    <PageSection title="Acciones" detail="Registro reciente de operaciones en Nex con código de acción, usuario, método y respuesta.">
      <div className="content-row-actions" style={{ marginBottom: 14 }}>
        <button type="button" className="quiet-button" onClick={() => void loadActivity()} disabled={loading}>
          {loading ? "Actualizando…" : "Actualizar registro"}
        </button>
      </div>
      {error && <p className="content-feedback" role="alert">{error}</p>}
      {loading ? (
        <SkeletonRows count={3} label="Cargando registro de acciones" variant="compact" />
      ) : items.length === 0 ? (
        <p className="content-empty">Aún no hay acciones registradas en el historial.</p>
      ) : (
        <ul className="activity-log-list">
          {items.map((item) => (
            <li key={item.id} className="activity-log-card">
              <div className="activity-log-head">
                <div className="activity-log-badges">
                  <span className="activity-code-badge">{item.code}</span>
                  <span className={`activity-method-badge activity-method-${item.method.toLowerCase()}`}>{item.method}</span>
                  <code className="activity-path">{item.path}</code>
                </div>
                <time className="activity-time" dateTime={item.created_at}>{formatActivityTime(item.created_at)}</time>
              </div>
              <p className="activity-summary">{item.summary}</p>
              <div className="activity-actor">
                <span><strong>{item.user_name?.trim() || "Usuario"}</strong> · {item.user_email}</span>
                <span className="activity-role-badge">{item.user_role}</span>
              </div>
              {item.response_json && (
                <details className="activity-json-details">
                  <summary>Ver respuesta JSON</summary>
                  <pre className="activity-json-pre"><code>{formatJsonPreview(item.response_json)}</code></pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}

export function DeploymentsPage() {
  return (
    <StudioShell active="despliegues">
      <PageIntro title="Despliegues" subtitle="Próximamente: esta sección está en preparación." />
      <section className="deferred-panel">
        <span className="aside-orbit"><Icon><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></Icon></span>
        <h2>Lo veremos más adelante</h2>
        <p>Por ahora Nex se enfoca en organizar el contenido y conectar tus redes sociales. Aquí aparecerán datos reales cuando activemos esta parte.</p>
        <Link className="primary-button" to="/cuentas">Ir a cuentas sociales</Link>
      </section>
    </StudioShell>
  );
}

type SettingsTab = "aplicacion" | "apariencia" | "usuarios" | "acciones";

function SettingsContent() {
  const [activeTab, setActiveTab] = useState<SettingsTab>("aplicacion");
  const [directory, setDirectory] = useState<RegisteredUsersResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    listRegisteredUsersFn()
      .then((result) => { if (!cancelled) setDirectory(result); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const showUsersTab = directory?.status === "ready";
  const tabs: Array<{ key: SettingsTab; label: string }> = [
    { key: "aplicacion", label: "Ajustes de la aplicación" },
    { key: "apariencia", label: "Apariencia" },
    ...(showUsersTab ? [{ key: "usuarios" as const, label: "Usuarios registrados" }] : []),
    { key: "acciones", label: "Acciones" },
  ];

  return (
    <>
      <PageIntro title="Ajustes" subtitle="Configuración de perfiles, integraciones, apariencia y actividad del sistema." />
      <div className="settings-tabs" role="tablist" aria-label="Secciones de ajustes">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={`filter-chip${activeTab === tab.key ? " active" : ""}`}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {activeTab === "aplicacion" && <AppSettingsTab />}
      {activeTab === "apariencia" && <AppearanceSection />}
      {activeTab === "usuarios" && showUsersTab && <RegisteredUsersSection directory={directory} />}
      {activeTab === "acciones" && <ActionsSection />}
    </>
  );
}

export function SettingsPage() {
  return <StudioShell active="ajustes"><SettingsContent /></StudioShell>;
}
