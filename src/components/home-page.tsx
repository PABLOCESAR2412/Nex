import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useBrands } from "./brand-context";
import { Icon, StudioShell } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { listContentFn, type ContentItem, type ContentState } from "../lib/content";
import { countLibraryFilters } from "../lib/library-filters";
import { getPublishOverviewFn, type PublishOverview } from "../lib/publish-overview";
import { listSocialAccountsFn, type SocialAccountSummary } from "../lib/social";
import { APP_VERSION } from "../lib/version";

const stateLabels: Record<ContentState, string> = {
  borrador: "Borrador",
  en_revision: "En revisión",
  aprobada: "Aprobada",
  programada: "Programada",
  publicada: "Publicada",
};

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function getMonday(date: Date) {
  const monday = new Date(date);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

function humanDay(date: Date, today: Date) {
  if (dayKey(date) === dayKey(today)) return "Hoy";
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dayKey(date) === dayKey(tomorrow)) return "Mañana";
  return date.toLocaleDateString("es-EC", { weekday: "short", day: "numeric", month: "short" });
}

function HomeContent() {
  const { brands, loading: brandsLoading, activeBrandId, activeBrand, setActiveBrandId } = useBrands();
  const [items, setItems] = useState<ContentItem[]>([]);
  const [accounts, setAccounts] = useState<SocialAccountSummary[]>([]);
  const [overview, setOverview] = useState<PublishOverview>({ attention: [], awaiting: [], metrics: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listContentFn(activeBrandId ? { data: { brandId: activeBrandId } } : undefined)
      .then((result) => { if (!cancelled) setItems(result); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar tu estudio."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeBrandId]);

  useEffect(() => {
    let cancelled = false;
    listSocialAccountsFn()
      .then((result) => {
        if (!cancelled) {
          setAccounts(result.accounts.filter((account) => account.provider === "nex"));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPublishOverviewFn()
      .then((result) => { if (!cancelled && result) setOverview(result); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const scopedItems = useMemo(
    () => (activeBrandId ? items.filter((item) => item.brand_id === activeBrandId) : items),
    [items, activeBrandId],
  );
  const scopedItemIds = useMemo(() => new Set(scopedItems.map((item) => item.id)), [scopedItems]);
  const visibleOverview = useMemo(() => {
    const cleanAttention = overview.attention.filter((job) => job.provider !== "buffer");
    const cleanAwaiting = overview.awaiting.filter((job) => job.provider !== "buffer");
    if (!activeBrandId) {
      return {
        attention: cleanAttention,
        awaiting: cleanAwaiting,
        metrics: overview.metrics,
      };
    }
    return {
      attention: cleanAttention.filter((job) => scopedItemIds.has(job.content_id)),
      awaiting: cleanAwaiting.filter((job) => scopedItemIds.has(job.content_id)),
      metrics: overview.metrics.filter((metric) => scopedItemIds.has(metric.content_id)),
    };
  }, [activeBrandId, overview, scopedItemIds]);

  const today = new Date();
  const scheduled = scopedItems
    .filter((item) => item.scheduled_at && new Date(item.scheduled_at).getTime() > today.getTime())
    .sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
  const counts = useMemo(() => countLibraryFilters(scopedItems), [scopedItems]);
  const featured = scopedItems.find((item) => item.state === "en_revision") ?? scopedItems[0];
  const weekStart = getMonday(today);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + index);
    return {
      date,
      events: scopedItems.filter((item) => item.scheduled_at && dayKey(new Date(item.scheduled_at)) === dayKey(date)),
    };
  });
  const dateLine = today.toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long" }).toUpperCase();

  return <div className="home-content">
    <div className="home-ambient-glow" aria-hidden="true" />
    {activeBrandId === null ? (
      <section className="welcome-row" aria-labelledby="page-title">
        <div>
          <p className="date-line home-eyebrow"><i aria-hidden="true" />WORKSPACE · PRODUCCIÓN V{APP_VERSION} · {dateLine}</p>
          <h1 id="page-title">Centro de control</h1>
          <p className="welcome-subtitle">Administra tus perfiles aislados desde tu cuenta. Cada perfil tiene su propia biblioteca, calendario y redes.</p>
        </div>
        <Link className="primary-button" to="/ajustes"><Icon><path d="M12 5v14M5 12h14" /></Icon><span>Gestionar perfiles</span></Link>
      </section>
    ) : (
      <section className="welcome-row" aria-labelledby="page-title">
        <div>
          <p className="date-line home-eyebrow"><i aria-hidden="true" />WORKSPACE · PRODUCCIÓN V{APP_VERSION} · {dateLine}</p>
          <h1 id="page-title">{activeBrand?.name ?? "Perfil aislado"}</h1>
          <p className="welcome-subtitle">{activeBrand?.description || "Espacio aislado: biblioteca, calendario y redes de este perfil."}</p>
        </div>
        <div className="content-row-actions">
          <button type="button" className="quiet-button" onClick={() => setActiveBrandId(null)}>Volver al centro de control</button>
          <Link className="primary-button" to="/biblioteca"><Icon><path d="M12 5v14M5 12h14" /></Icon><span>Crear pieza</span></Link>
        </div>
      </section>
    )}

    {error && <p className="content-feedback" role="alert">{error}</p>}

    {activeBrandId === null && (
      <section className="page-section" aria-label="Perfiles aislados">
        <div className="page-section-heading">
          <div>
            <h2>Perfiles aislados</h2>
            <p>Entra a un perfil para trabajar únicamente con su biblioteca, calendario y cuentas conectadas.</p>
          </div>
        </div>
        {brandsLoading ? (
          <SkeletonRows count={2} label="Cargando perfiles" variant="compact" />
        ) : brands.length === 0 ? (
          <div className="home-empty-state">
            Aún no tienes perfiles creados en tu cuenta.{" "}
            <Link to="/ajustes">Crea tu primer perfil en Ajustes</Link> para aislar su biblioteca, calendario y redes sociales.
          </div>
        ) : (
          <div className="control-center-grid">
            {brands.map((brand) => {
              const connected = accounts.filter(
                (account) => account.brand_id === brand.id && account.provider === "nex" && account.status === "conectada",
              );
              const hasInstagram = connected.some((account) => account.platform === "Instagram");
              const hasTikTok = connected.some((account) => account.platform === "TikTok");
              return (
                <article className="profile-card" key={brand.id}>
                  <div>
                    <div className="library-title-line">
                      {brand.color && <span className="brand-chip"><i style={{ background: brand.color }} aria-hidden="true" />Perfil</span>}
                      <h3>{brand.name}</h3>
                    </div>
                    <p className="campaign-description">{brand.description || "Perfil aislado sin descripción."}</p>
                  </div>
                  <div className="profile-card-stats">
                    <span><strong>{brand.content_count}</strong> {brand.content_count === 1 ? "pieza" : "piezas"}</span>
                    <span><strong>{connected.length}</strong> {connected.length === 1 ? "cuenta conectada" : "cuentas conectadas"}</span>
                  </div>
                  <div className="library-compact-meta">
                    {hasInstagram && <span className="brand-chip">IG</span>}
                    {hasTikTok && <span className="brand-chip">TikTok</span>}
                    {!hasInstagram && !hasTikTok && <span className="account-status-muted">Sin redes conectadas</span>}
                  </div>
                  <button type="button" className="primary-button" onClick={() => setActiveBrandId(brand.id)}>
                    Entrar al perfil
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    )}

    {visibleOverview.attention.length > 0 && (
      <section className="page-section" aria-label="Envíos que requieren revisión">
        <div className="page-section-heading"><div><h2>Requiere atención</h2><p>Publicaciones con error o sin confirmación final de la plataforma.</p></div></div>
        <ul className="schedule-list">
          {visibleOverview.attention.map((job) => (
            <li className="schedule-row" key={job.id}>
              <div className="schedule-title"><strong>{job.title}</strong><small>{job.platform} · Directo · {job.error || job.status}</small></div>
              <Link className="quiet-button" to="/biblioteca" search={{ filtro: "con_error" } as never}>Revisar</Link>
            </li>
          ))}
        </ul>
      </section>
    )}
    {visibleOverview.awaiting.length > 0 && (
      <section className="page-section" aria-label="Borradores pendientes en redes">
        <div className="page-section-heading"><div><h2>Pendientes en tu app</h2><p>Videos entregados a la bandeja de TikTok para completar el envío.</p></div></div>
        <ul className="schedule-list">
          {visibleOverview.awaiting.map((job) => (
            <li className="schedule-row" key={job.id}>
              <div className="schedule-title"><strong>{job.title}</strong><small>{job.platform} · {job.error || "Esperando confirmación en la app"}</small></div>
              <span className="schedule-state"><i />En bandeja</span>
            </li>
          ))}
        </ul>
      </section>
    )}

    <section className="overview-strip overview-strip-links" aria-label="Resumen del estudio">
      <Link className="overview-item overview-link" to="/biblioteca" search={{ filtro: "por_revisar" } as never}>
        <span className="overview-icon"><Icon><path d="M7 3h10a2 2 0 0 1 2 2v16H5V5a2 2 0 0 1 2-2Z" /><path d="M8 8h8M8 12h8M8 16h5" /></Icon></span>
        <span className="overview-label">Por revisar</span><strong className="overview-value">{loading ? <span className="skeleton-pulse overview-value-skeleton" aria-hidden="true" /> : String(counts.por_revisar).padStart(2, "0")}</strong>
      </Link>
      <Link className="overview-item overview-link" to="/biblioteca" search={{ filtro: "sin_fecha" } as never}>
        <span className="overview-icon"><Icon><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon></span>
        <span className="overview-label">Sin fecha</span><strong className="overview-value">{loading ? <span className="skeleton-pulse overview-value-skeleton" aria-hidden="true" /> : String(counts.sin_fecha).padStart(2, "0")}</strong>
      </Link>
      <Link className="overview-item overview-link" to="/biblioteca" search={{ filtro: "programadas" } as never}>
        <span className="overview-icon"><Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></Icon></span>
        <span className="overview-label">Programadas</span><strong className="overview-value">{loading ? <span className="skeleton-pulse overview-value-skeleton" aria-hidden="true" /> : String(scheduled.length).padStart(2, "0")}</strong>
      </Link>
      <Link className="overview-item overview-link" to="/biblioteca" search={{ filtro: "con_error" } as never}>
        <span className="overview-icon"><Icon><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></Icon></span>
        <span className="overview-label">Con error</span><strong className="overview-value">{loading ? <span className="skeleton-pulse overview-value-skeleton" aria-hidden="true" /> : String(counts.con_error).padStart(2, "0")}</strong>
      </Link>
      <Link className="overview-item overview-link" to="/biblioteca">
        <span className="overview-icon"><Icon><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></Icon></span>
        <span className="overview-label">Piezas totales</span><strong className="overview-value">{loading ? <span className="skeleton-pulse overview-value-skeleton" aria-hidden="true" /> : String(scopedItems.length).padStart(2, "0")}</strong>
      </Link>
    </section>

    <div className="home-editorial-grid">
      <div className="work-grid home-primary-column">
        <section className="production-section" aria-labelledby="production-title">
        <div className="section-heading">
          <div><h2 id="production-title">Producción en curso</h2><p>{featured ? stateLabels[featured.state as ContentState] ?? featured.state : "Tus piezas aparecerán aquí."}</p></div>
          <Link className="quiet-button" to="/biblioteca">Ver biblioteca <span aria-hidden="true">↗</span></Link>
        </div>
        {loading ? <div className="production-feature-skeleton" role="status" aria-label="Cargando producción" aria-busy="true"><span className="skeleton-pulse production-skeleton-cover" /><div><span className="skeleton-pulse production-skeleton-meta" /><span className="skeleton-pulse production-skeleton-title" /><span className="skeleton-pulse production-skeleton-copy" /><span className="skeleton-pulse production-skeleton-copy short" /><span className="skeleton-pulse production-skeleton-button" /></div></div> : featured ? <article className="production-feature">
          <div className="reel-cover-wrap home-reel-cover">
            {featured.asset_key && featured.asset_content_type?.startsWith("video/") ? <video className="reel-cover" src={`/api/content/${encodeURIComponent(featured.id)}/asset`} controls preload="metadata" /> : featured.asset_key && featured.asset_content_type?.startsWith("image/") ? <img className="reel-cover" src={`/api/content/${encodeURIComponent(featured.id)}/asset`} alt={featured.asset_name ?? featured.title} /> : <div className="home-asset-placeholder"><Icon><path d="M5 4h14v16H5z" /><path d="m9 10 2 2 4-4M8 16h8" /></Icon></div>}
          </div>
          <div className="production-copy">
            <div className="production-meta">{featured.channels || "Canales por definir"}</div>
            <h3>{featured.title}</h3>
            <p className="campaign-description">{featured.description || "Añade una descripción para tener el contexto de esta pieza a mano."}</p>
            {featured.scheduled_at && <p className="content-feedback">Programada para {new Date(featured.scheduled_at).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })}</p>}
            <Link className="review-button" to="/biblioteca">Abrir pieza</Link>
          </div>
        </article> : <div className="home-empty-state">Todavía no hay piezas. Crea la primera desde la biblioteca. <Link to="/biblioteca">Ir a la biblioteca</Link></div>}
      </section>

      <section className="upcoming-section" aria-labelledby="upcoming-title">
        <div className="section-heading">
          <div><h2 id="upcoming-title">Próximas publicaciones</h2><p>Fechas que organizaste en el calendario.</p></div>
          <Link className="icon-button" to="/calendario" aria-label="Abrir calendario"><Icon><path d="m9 18 6-6-6-6" /></Icon></Link>
        </div>
        {loading ? <SkeletonRows count={3} label="Cargando próximas publicaciones" variant="compact" /> : <ul className="upcoming-list">
          {scheduled.length === 0 ? <li className="home-empty-state">No tienes publicaciones programadas. Puedes añadir una fecha en la biblioteca.</li> : scheduled.slice(0, 3).map((item) => {
            const date = new Date(item.scheduled_at!);
            return <li className="upcoming-item" key={item.id}>
              <span className="social-icon"><Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></Icon></span>
              <div className="upcoming-details"><span className="upcoming-time">{humanDay(date, today)} <i>·</i> {date.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</span><strong>{item.title}</strong><small>{item.channels || "Sin canal asignado"}</small></div>
              <span className="schedule-state"><i />Programada</span>
            </li>;
          })}
        </ul>}
        <Link className="text-link" to="/calendario">Ver calendario completo <span aria-hidden="true">↗</span></Link>
      </section>
    </div>

    <div className="home-secondary-column">
    <section className="calendar-section" id="calendario" aria-labelledby="calendar-title">
      <div className="calendar-heading">
        <div><p className="home-eyebrow-small">CRONOGRAMA</p><h2 id="calendar-title">Esta semana</h2><p>Tu ritmo de publicación.</p></div>
        <div className="week-controls"><span>{weekStart.toLocaleDateString("es-EC", { day: "numeric", month: "short" })} — {days[6].date.toLocaleDateString("es-EC", { day: "numeric", month: "short" })}</span><Link className="text-link" to="/calendario">Abrir</Link></div>
      </div>
      <ol className="week-grid" aria-label="Calendario semanal de publicaciones" aria-busy={loading}>
        {days.map(({ date, events }) => <li className={`day-column${dayKey(date) === dayKey(today) ? " is-today" : ""}`} key={dayKey(date)}>
          <div className="day-head"><strong>{date.toLocaleDateString("es-EC", { weekday: "short" })}</strong><span>{date.toLocaleDateString("es-EC", { day: "numeric", month: "short" })}</span></div>
          {dayKey(date) === dayKey(today) && <div className="today-line">Hoy</div>}
          {events.map((item) => <div className="calendar-event" key={item.id}><Icon className="event-platform"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></Icon><span><b>{new Date(item.scheduled_at!).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</b>{item.title}</span></div>)}
          {loading && <span className="skeleton-pulse week-event-skeleton" aria-hidden="true" />}
        </li>)}
      </ol>
    </section>

    <section className="home-infra-card" aria-label="Estado de conexiones">
      <div className="home-infra-head">
        <span>CANALES &amp; SINCRONIZACIÓN</span>
        <span className="home-live-badge"><i aria-hidden="true" />LIVE</span>
      </div>
      <div className="home-infra-row">
        <div>
          <strong>Cuentas conectadas</strong>
          <small>{activeBrand ? `Aislado en ${activeBrand.name}` : "Todos los perfiles"}</small>
        </div>
        <span className="home-infra-pill">
          {accounts.filter((a) => (!activeBrandId || a.brand_id === activeBrandId) && a.status === "conectada").length} activas
        </span>
      </div>
      <div className="home-infra-row">
        <div>
          <strong>Publicación directa</strong>
          <small>Instagram Reels · TikTok Inbox</small>
        </div>
        <Link className="home-infra-link" to="/cuentas">Gestionar</Link>
      </div>
    </section>
    </div>
    </div>

    {visibleOverview.metrics.length > 0 && (
      <section className="page-section" aria-label="Métricas recientes de Instagram">
        <div className="page-section-heading"><div><h2>Rendimiento reciente</h2><p>Métricas reales actualizadas desde Instagram.</p></div></div>
        <ul className="schedule-list">
          {visibleOverview.metrics.map((metric) => {
            const safePermalink = safeExternalUrl(metric.permalink);
            return (
              <li className="schedule-row" key={metric.content_id}>
                <div className="schedule-title">
                  <strong>{metric.title}</strong>
                  <small>{metric.like_count ?? 0} me gusta · {metric.comments_count ?? 0} comentarios</small>
                </div>
                {safePermalink && <a className="quiet-button" href={safePermalink} target="_blank" rel="noreferrer">Ver Reel</a>}
              </li>
            );
          })}
        </ul>
      </section>
    )}

    <footer className="page-footer"><span>Un espacio para dar forma a las ideas.</span><span>Nex · tu centro de contenido</span></footer>
  </div>;
}

export function HomePage() {
  return <StudioShell active="inicio"><HomeContent /></StudioShell>;
}
