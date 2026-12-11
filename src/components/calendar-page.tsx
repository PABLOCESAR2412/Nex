import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useBrands } from "./brand-context";
import { Icon, PageIntro, PrototypeNotice, StudioShell } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { PageSection, stateLabels } from "./studio-ui";
import { listContentFn, type ContentItem, type ContentState } from "../lib/content";
import { listSocialAccountsFn, type SocialAccountSummary } from "../lib/social";

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function mondayOf(date: Date) {
  const monday = new Date(date);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

function CalendarContent() {
  const { activeBrandId, activeBrand } = useBrands();
  const [items, setItems] = useState<ContentItem[]>([]);
  const [accounts, setAccounts] = useState<SocialAccountSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [monthOffset, setMonthOffset] = useState(0);
  const [stateFilter, setStateFilter] = useState<"todas" | "programada" | "en_revision">("todas");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listContentFn(activeBrandId ? { data: { brandId: activeBrandId } } : undefined)
      .then((result) => { if (!cancelled) setItems(result); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar el calendario."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeBrandId]);

  useEffect(() => {
    let cancelled = false;
    listSocialAccountsFn()
      .then((result) => {
        if (!cancelled) {
          setAccounts(result.accounts.filter((account) => account.provider !== "buffer"));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  const scopedItems = useMemo(
    () => (activeBrandId ? items.filter((item) => item.brand_id === activeBrandId) : items),
    [items, activeBrandId],
  );
  const filteredItems = useMemo(() => {
    if (stateFilter === "todas") return scopedItems;
    return scopedItems.filter((item) => item.state === stateFilter);
  }, [scopedItems, stateFilter]);
  const scopedAccounts = useMemo(
    () => (activeBrandId ? accounts.filter((account) => account.brand_id === activeBrandId) : accounts),
    [accounts, activeBrandId],
  );

  const today = new Date();
  const monthStart = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
  const gridStart = mondayOf(monthStart);
  const daysInMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
  const dayOffset = (monthStart.getDay() + 6) % 7;
  const cellCount = Math.max(35, Math.ceil((dayOffset + daysInMonth) / 7) * 7);
  const days = Array.from({ length: cellCount }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(date.getDate() + index);
    const key = dateKey(date);
    const events = filteredItems
      .filter((item) => item.scheduled_at && dateKey(new Date(item.scheduled_at)) === key)
      .sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
    return { date, key, events };
  });
  const monthLabel = monthStart.toLocaleDateString("es-EC", { month: "long", year: "numeric" });
  const scheduled = filteredItems
    .filter((item) => item.scheduled_at)
    .sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""));
  const readyUnscheduled = scopedItems.filter((item) => item.state === "aprobada" && !item.scheduled_at);
  const selectedItem = selectedItemId ? scopedItems.find((item) => item.id === selectedItemId) ?? null : null;

  return <>
    <PageIntro
      title="Calendario"
      subtitle={activeBrand ? `Programación aislada de «${activeBrand.name}».` : "Cada pieza en su momento, cada canal en su ritmo."}
      note={activeBrand ? activeBrand.name : "Centro de control"}
    />
    <PrototypeNotice>Las fechas y publicaciones programadas se cargan desde tu biblioteca. Si eliges una cuenta al programar, Nex publica automáticamente a esa hora.</PrototypeNotice>
    {error && <p className="content-feedback" role="alert">{error}</p>}
    <section className="schedule-toolbar" aria-label="Controles del calendario">
      <div className="view-switch" aria-label="Vista mensual seleccionada"><span className="selected">Mes</span></div>
      <div className="week-controls">
        <button className="icon-button" type="button" onClick={() => setMonthOffset((value) => value - 1)} aria-label="Mes anterior"><Icon><path d="m15 18-6-6 6-6" /></Icon></button>
        <strong>{monthLabel}</strong>
        <button className="icon-button" type="button" onClick={() => setMonthOffset((value) => value + 1)} aria-label="Mes siguiente"><Icon><path d="m9 18 6-6-6-6" /></Icon></button>
      </div>
      <button className="quiet-button" type="button" onClick={() => setMonthOffset(0)}>Hoy</button>
    </section>
    <div className="calendar-filter-strip" role="group" aria-label="Filtros del calendario">
      <span className="calendar-filter-label">Estado:</span>
      <button type="button" className={`filter-chip${stateFilter === "todas" ? " active" : ""}`} aria-pressed={stateFilter === "todas"} onClick={() => setStateFilter("todas")}>Todas</button>
      <button type="button" className={`filter-chip${stateFilter === "programada" ? " active" : ""}`} aria-pressed={stateFilter === "programada"} onClick={() => setStateFilter("programada")}>Programadas</button>
      <button type="button" className={`filter-chip${stateFilter === "en_revision" ? " active" : ""}`} aria-pressed={stateFilter === "en_revision"} onClick={() => setStateFilter("en_revision")}>En revisión</button>
    </div>
    <div className="calendar-workspace">
    <div className="calendar-main-column">
    <div className="calendar-scroller month-calendar-scroller">
      <div className="month-weekdays" aria-hidden="true">{["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((day) => <span key={day}>{day}</span>)}</div>
      <ol className="month-grid" aria-label={`Calendario mensual de ${monthLabel}`}>
        {days.map(({ date, key, events }) => <li className={`month-day${date.getMonth() !== monthStart.getMonth() ? " outside-month" : ""}${key === dateKey(today) ? " is-today" : ""}`} key={key}>
          <span className="month-day-number">{date.getDate()}{key === dateKey(today) && <small>Hoy</small>}</span>
          <div className="month-day-events">{events.slice(0, 3).map((item) => {
            const channel = item.channels?.split(/[·,]/)[0]?.trim() ?? "";
            const time = new Date(item.scheduled_at!).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" });
            return <button type="button" className={`calendar-event month-event ${channel ? `event-${channel.toLowerCase()}` : ""}${selectedItemId === item.id ? " is-selected" : ""}`} key={item.id} title={`${time} · ${item.title}`} onClick={() => setSelectedItemId(item.id)}>
              <span><b>{time}</b>{item.title}</span>
            </button>;
          })}{events.length > 3 && <span className="month-more">+{events.length - 3} más</span>}</div>
        </li>)}
      </ol>
    </div>
    <PageSection title="Publicaciones programadas" detail="Organiza las fechas aquí o programa el envío automático desde la biblioteca.">
      {loading ? <SkeletonRows count={3} label="Cargando publicaciones programadas" variant="compact" /> : scheduled.length === 0 ? <p className="content-empty">Todavía no hay piezas programadas. Añade una fecha desde la biblioteca.</p> : <ul className="schedule-list">
        {scheduled.map((item) => {
          const date = new Date(item.scheduled_at!);
          const targetAccount = item.publish_account_id ? scopedAccounts.find((account) => account.id === item.publish_account_id) : undefined;
          const accountText = targetAccount ? `${targetAccount.platform} · ${targetAccount.handle}` : "Publicación automática activa";
          const scheduleNote = item.schedule_error
            ? `${targetAccount ? `${targetAccount.handle} · ` : ""}Error: ${item.schedule_error}`
            : item.publish_account_id ? accountText : (item.channels || "Sin canal asignado");
          return <li className="schedule-row" key={item.id} onClick={() => setSelectedItemId(item.id)} style={{ cursor: "pointer" }}>
            <div className="schedule-date"><strong>{date.toLocaleDateString("es-EC", { weekday: "short", day: "numeric", month: "short" })}</strong><span>{date.toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit" })}</span></div>
            <div className="schedule-title"><strong>{item.title}</strong><small>{scheduleNote}</small></div>
            <span className="schedule-state"><i />{stateLabels[item.state as ContentState] ?? item.state}</span>
          </li>;
        })}
      </ul>}
    </PageSection>
    <PageSection title="Listas sin fecha" detail="Piezas aprobadas que aún no tienen fecha asignada en el calendario.">
      {loading ? <SkeletonRows count={2} label="Cargando piezas listas sin fecha" variant="compact" /> : readyUnscheduled.length === 0 ? <p className="content-empty">No hay piezas aprobadas sin fecha.</p> : <ul className="schedule-list">
        {readyUnscheduled.map((item) => (
          <li className="schedule-row" key={item.id}>
            <div className="schedule-date"><strong>Sin fecha</strong><span>{item.channels || "Sin canal asignado"}</span></div>
            <div className="schedule-title"><strong>{item.title}</strong><small>{item.asset_name ?? "Sin archivo adjunto"}</small></div>
            <span className="schedule-state"><i />{stateLabels[item.state as ContentState] ?? item.state}</span>
          </li>
        ))}
      </ul>}
      <Link className="text-link" to="/biblioteca" search={{ filtro: "listas" } as never}>Ver listas para publicar en biblioteca <span aria-hidden="true">↗</span></Link>
    </PageSection>
    </div>
    {selectedItem && (
      <aside className="calendar-detail-drawer" aria-label="Detalle de publicación">
        <div className="library-inspector-head">
          <div>
            <span className="library-inspector-eyebrow">DETALLE DE PUBLICACIÓN</span>
            <h2>{selectedItem.title}</h2>
            <p>{selectedItem.scheduled_at ? new Date(selectedItem.scheduled_at).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" }) : "Sin fecha"}</p>
          </div>
          <button className="icon-button" type="button" onClick={() => setSelectedItemId(null)} aria-label="Cerrar detalle">
            <Icon><path d="m6 6 12 12M18 6 6 18" /></Icon>
          </button>
        </div>
        <div className="library-inspector-meta-grid">
          <div><span>ESTADO</span><strong>{stateLabels[selectedItem.state as ContentState] ?? selectedItem.state}</strong></div>
          <div><span>CANALES</span><strong>{selectedItem.channels || "Sin definir"}</strong></div>
          <div><span>ARCHIVO</span><strong>{selectedItem.asset_name || "Sin adjunto"}</strong></div>
        </div>
        {selectedItem.description && <p className="calendar-detail-copy">{selectedItem.description}</p>}
        {selectedItem.schedule_error && <p className="content-feedback" role="alert">{selectedItem.schedule_error}</p>}
        <Link className="primary-button" to="/biblioteca" search={{ q: selectedItem.title } as never}>Editar en Biblioteca</Link>
      </aside>
    )}
    </div>
  </>;
}

export function CalendarPage() {
  return <StudioShell active="calendario"><CalendarContent /></StudioShell>;
}
