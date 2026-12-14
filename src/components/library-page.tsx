import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useBrands } from "./brand-context";
import { Icon, PageIntro, StudioShell, useDialogFocusTrap } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { accountLabel, DeliveryProgressTracker, formatFileSize, PageSection, providerLabel, stateLabels } from "./studio-ui";
import {
  CONTENT_STATES,
  type ContentItem,
  type ContentState,
  createContentFn,
  deleteContentFn,
  duplicateContentFn,
  listContentFn,
  updateContentFn,
} from "../lib/content";
import {
  countLibraryFilters,
  LIBRARY_FILTER_LABELS,
  LIBRARY_FILTERS,
  type LibraryFilter,
  matchesLibraryFilter,
} from "../lib/library-filters";
import { listSocialAccountsFn, type SocialAccountSummary } from "../lib/social";

type SortMode = "updated" | "scheduled" | "created";

const EMPTY_FILTER_MESSAGES: Record<LibraryFilter, string> = {
  todas: "Todavía no hay piezas. Crea una arriba para guardar su guion, archivo y fecha.",
  sin_fecha: "No hay piezas sin fecha.",
  por_revisar: "No hay piezas por revisar.",
  listas: "No hay piezas listas para publicar.",
  programadas: "No hay piezas programadas.",
  publicadas: "No hay piezas publicadas.",
  con_error: "No hay piezas con error.",
  sin_archivo: "No hay piezas sin archivo.",
};

function parseUtcDate(value: string) {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}

function toDateTimeInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function formatRelativeUpdated(value: string) {
  const date = parseUtcDate(value);
  const diffMs = Date.now() - date.getTime();
  if (Number.isNaN(diffMs) || diffMs < 60_000) return "Actualizada hace un momento";
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `Actualizada hace ${mins} min`;
  const hours = Math.floor(diffMs / 3_600_000);
  if (hours < 24) return hours === 1 ? "Actualizada hace 1 hora" : `Actualizada hace ${hours} horas`;
  const days = Math.floor(diffMs / 86_400_000);
  if (days < 30) return days === 1 ? "Actualizada hace 1 día" : `Actualizada hace ${days} días`;
  const months = Math.max(1, Math.floor(days / 30));
  return months === 1 ? "Actualizada hace 1 mes" : `Actualizada hace ${months} meses`;
}

function parseFilterParam(raw: string | null): LibraryFilter {
  if (raw && (LIBRARY_FILTERS as readonly string[]).includes(raw)) {
    return raw as LibraryFilter;
  }
  return "todas";
}

function sortItems(items: ContentItem[], sortBy: SortMode) {
  const list = [...items];
  if (sortBy === "created") {
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  if (sortBy === "scheduled") {
    return list.sort((a, b) => {
      if (!a.scheduled_at && !b.scheduled_at) return b.updated_at.localeCompare(a.updated_at);
      if (!a.scheduled_at) return 1;
      if (!b.scheduled_at) return -1;
      return new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime();
    });
  }
  return list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

type PublicationResult = { jobId?: string; status?: string; error?: string; caption?: string; detail?: string };

function ContentEditor({ item, accounts, onChanged, onDeleted }: {
  item: ContentItem;
  accounts: SocialAccountSummary[];
  onChanged: () => Promise<void>;
  onDeleted: (assetCleanupPending: boolean) => Promise<void>;
}) {
  const { brands } = useBrands();
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [script, setScript] = useState(item.script ?? "");
  const [channels, setChannels] = useState(item.channels ?? "");
  const [brandId, setBrandId] = useState(item.brand_id ?? "");
  const [state, setState] = useState<ContentState>(CONTENT_STATES.includes(item.state as ContentState) ? item.state as ContentState : "borrador");
  const [scheduledAt, setScheduledAt] = useState(toDateTimeInput(item.scheduled_at));
  const [scheduleAccountId, setScheduleAccountId] = useState(item.publish_account_id ?? "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [publishAccountId, setPublishAccountId] = useState("");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [tiktokCaption, setTikTokCaption] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const effectiveBrandId = brandId || null;
  const mcpOrigin = formatMcpOrigin(item);
  const validAccounts = accounts.filter((account) => {
    if (account.provider !== "nex") return false;
    if (!effectiveBrandId || account.brand_id !== effectiveBrandId) return false;
    const formats = ["video/mp4", "video/quicktime"];
    if (account.platform === "TikTok") formats.push("video/webm");
    return formats.includes(item.asset_content_type ?? "");
  });
  const hasProfileAccounts = Boolean(
    effectiveBrandId && accounts.some((account) => account.provider === "nex" && account.brand_id === effectiveBrandId),
  );
  const needsProfileIsolationNotice = !effectiveBrandId || !hasProfileAccounts;
  const selectedAccount = validAccounts.find((account) => account.id === publishAccountId)
    ?? (validAccounts.length === 1 ? validAccounts[0] : undefined);
  const [publicationJobs, setPublicationJobs] = useState<Record<string, string>>({});
  const publishLabel = publishing ? "Procesando…"
    : !selectedAccount ? "Publicar / Enviar ahora"
      : publicationJobs[selectedAccount.id] ? "Consultar estado"
        : selectedAccount.platform === "TikTok" ? "Enviar a TikTok" : "Publicar Reel";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSaving(true);
    try {
      const date = scheduledAt ? new Date(scheduledAt) : null;
      const nextState = date ? "programada" : state === "programada" ? "borrador" : state;
      const nextScheduleAccount = nextState === "programada" && scheduleAccountId && validAccounts.some((a) => a.id === scheduleAccountId)
        ? scheduleAccountId
        : null;
      const result = await updateContentFn({
        data: {
          id: item.id,
          title,
          description,
          script,
          channels,
          state: nextState,
          scheduledAt: date?.toISOString() ?? null,
          publishAccountId: nextScheduleAccount,
          brandId: effectiveBrandId,
        },
      });
      await onChanged();
      setState((result?.state as ContentState | undefined) ?? nextState);
      setEditing(false);
      setMessage("Cambios guardados.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudieron guardar los cambios.");
    } finally {
      setSaving(false);
    }
  }

  async function approvePiece() {
    setMessage(null);
    setSaving(true);
    try {
      const result = await updateContentFn({
        data: {
          id: item.id,
          title: item.title,
          description: item.description ?? "",
          script: item.script ?? "",
          channels: item.channels ?? "",
          state: "aprobada",
          scheduledAt: item.scheduled_at ?? null,
          publishAccountId: item.publish_account_id ?? null,
          brandId: effectiveBrandId,
        },
      });
      await onChanged();
      setState((result?.state as ContentState | undefined) ?? "aprobada");
      setMessage("Pieza aprobada. Ya puedes programarla o publicarla ahora.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo aprobar la pieza.");
    } finally {
      setSaving(false);
    }
  }

  async function schedulePublication() {
    const accountId = selectedAccount?.id ?? scheduleAccountId;
    if (!accountId || !validAccounts.some((account) => account.id === accountId)) {
      setMessage("Selecciona una cuenta de destino válida para programar.");
      return;
    }
    if (!scheduledAt) {
      setMessage("Elige fecha y hora antes de programar la publicación.");
      return;
    }
    const parsedDate = new Date(scheduledAt);
    if (Number.isNaN(parsedDate.getTime())) {
      setMessage("Fecha u hora inválida.");
      return;
    }
    setMessage(null);
    setSaving(true);
    try {
      const result = await updateContentFn({
        data: {
          id: item.id,
          title: item.title,
          description: item.description ?? "",
          script: item.script ?? "",
          channels: item.channels ?? "",
          state: "programada",
          scheduledAt: parsedDate.toISOString(),
          publishAccountId: accountId,
          brandId: effectiveBrandId,
        },
      });
      await onChanged();
      setState((result?.state as ContentState | undefined) ?? "programada");
      setScheduleAccountId(accountId);
      setMessage("Publicación programada correctamente.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo programar la publicación.");
    } finally {
      setSaving(false);
    }
  }

  async function upload(file: File) {
    setMessage(null);
    setUploading(true);
    setProgress(0);
    let uploadId = "";
    try {
      const endpoint = `/api/content/${encodeURIComponent(item.id)}/upload`;
      const start = await fetch(`${endpoint}?action=start`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentType: file.type, size: file.size }),
      });
      const startData = await start.json() as { uploadId?: string; partSize?: number; error?: string };
      if (!start.ok || !startData.uploadId || !startData.partSize) throw new Error(startData.error ?? "No se pudo iniciar la carga.");
      uploadId = startData.uploadId;
      const partSize = startData.partSize;
      const parts: Array<{ partNumber: number; etag: string }> = [];
      const partCount = Math.ceil(file.size / partSize);
      for (let partNumber = 1; partNumber <= partCount; partNumber++) {
        const chunk = file.slice((partNumber - 1) * partSize, Math.min(partNumber * partSize, file.size));
        const response = await fetch(`${endpoint}?action=part&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`, { method: "PUT", body: chunk });
        const data = await response.json() as { partNumber?: number; etag?: string; error?: string };
        if (!response.ok || typeof data.partNumber !== "number" || typeof data.etag !== "string") throw new Error(data.error ?? `No se pudo subir la parte ${partNumber}.`);
        parts.push({ partNumber: data.partNumber, etag: data.etag });
        setProgress(Math.round((partNumber / partCount) * 100));
      }
      const complete = await fetch(`${endpoint}?action=complete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId, parts }),
      });
      const completeData = await complete.json() as { error?: string };
      if (!complete.ok) throw new Error(completeData.error ?? "No se pudo guardar el archivo.");
      uploadId = "";
      await onChanged();
      setMessage("Archivo guardado en la pieza.");
    } catch (e) {
      if (uploadId) await fetch(`/api/content/${encodeURIComponent(item.id)}/upload?action=abort&uploadId=${encodeURIComponent(uploadId)}`, { method: "POST" }).catch(() => undefined);
      setMessage(e instanceof Error ? e.message : "No se pudo subir el archivo.");
    } finally {
      setUploading(false);
    }
  }

  async function publishVideo(skipConfirm = false) {
    const account = selectedAccount ?? validAccounts.find((a) => a.id === item.publish_account_id);
    if (!account) {
      setMessage("Selecciona una cuenta de destino válida para reintentar el envío.");
      return;
    }
    const knownJob = skipConfirm ? undefined : publicationJobs[account.id];
    const tiktokInbox = account.platform === "TikTok";
    if (!knownJob && (title !== item.title || description !== (item.description ?? ""))) {
      setMessage("Guarda el título y la descripción antes de enviar el video.");
      return;
    }
    const destination = `${accountLabel(account, accounts)} en ${account.platform}`;
    const provider = account.platform;
    const confirmation = tiktokInbox
      ? `¿Enviar el video “${item.title}” a la bandeja de ${destination}?`
      : `¿Publicar el video “${item.title}” como Reel para ${destination}?`;
    if (!knownJob && !skipConfirm && !window.confirm(confirmation)) return;
    setMessage(null);
    setTikTokCaption(null);
    setPublishing(true);
    try {
      const endpoint = tiktokInbox ? "/api/social/tiktok/upload" : "/api/social/instagram/publish";
      async function requestPublication(body: object) {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json().catch(() => null) as PublicationResult | null;
        if (!result?.jobId || (!response.ok && !result.status)) throw new Error(result?.error ?? `No se pudo consultar ${provider}.`);
        return result;
      }
      let result = await requestPublication(knownJob
        ? { action: "check", jobId: knownJob }
        : { action: "start", contentId: item.id, accountId: account.id });
      if (!mountedRef.current) return;
      const jobId = result.jobId!;
      setPublicationJobs((jobs) => ({ ...jobs, [account.id]: jobId }));

      const maxChecks = 24;
      for (let attempt = 0; attempt <= maxChecks; attempt++) {
        if (!mountedRef.current) return;
        if (result.status === "published") {
          setState("publicada");
          await onChanged();
          if (mountedRef.current) setMessage(`Video publicado para ${destination}.`);
          return;
        }
        if (result.status === "awaiting_user") {
          setTikTokCaption(result.caption ?? null);
          setMessage(`Video en la bandeja de ${destination}. Abre la notificación, revisa el texto y publica desde TikTok.`);
          return;
        }
        if (result.status === "failed") setPublicationJobs(({ [account.id]: _, ...jobs }) => jobs);
        if (result.status === "failed" || result.status === "needs_review") {
          throw new Error(result.error ?? `${provider} no pudo completar el envío.`);
        }
        if (attempt === maxChecks) break;
        setMessage(`${provider} está procesando el video…`);
        await new Promise((resolve) => setTimeout(resolve, tiktokInbox ? 4000 : 2500));
        if (!mountedRef.current) return;
        result = await requestPublication({ action: "check", jobId });
      }
      if (mountedRef.current) setMessage(`El video sigue procesándose en ${provider}. Puedes consultar su estado.`);
    } catch (error) {
      if (mountedRef.current) setMessage(error instanceof Error ? error.message : "No se pudo enviar el video.");
    } finally {
      if (mountedRef.current) setPublishing(false);
    }
  }

  function cancelEdit() {
    setTitle(item.title);
    setDescription(item.description ?? "");
    setScript(item.script ?? "");
    setChannels(item.channels ?? "");
    setBrandId(item.brand_id ?? "");
    setState(CONTENT_STATES.includes(item.state as ContentState) ? item.state as ContentState : "borrador");
    setScheduledAt(toDateTimeInput(item.scheduled_at));
    setScheduleAccountId(item.publish_account_id ?? "");
    setEditing(false);
    setMessage(null);
  }

  async function duplicate() {
    setDuplicating(true);
    setMessage(null);
    try {
      const result = await duplicateContentFn({ data: { id: item.id } });
      await onChanged();
      setMessage(result.hadAsset && !result.assetCopied
        ? "Pieza duplicada como borrador (no se pudo copiar el archivo)."
        : "Pieza duplicada como borrador.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo duplicar la pieza.");
    } finally {
      setDuplicating(false);
    }
  }

  async function remove() {
    if (!window.confirm(`¿Eliminar “${item.title}” y su archivo?`)) return;
    setMessage(null);
    try {
      const result = await deleteContentFn({ data: { id: item.id } });
      await onDeleted(result.assetCleanupPending);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo eliminar la pieza.");
    }
  }

  const assetUrl = `/api/content/${encodeURIComponent(item.id)}/asset`;
  const hasVideo = Boolean(item.asset_key && item.asset_content_type?.startsWith("video/"));
  const needsApproval = !["aprobada", "programada", "publicada"].includes(item.state);
  const showScheduleAccount = (state === "programada" || !!scheduledAt) && validAccounts.length > 0;
  const assignedBrandName = brands.find((brand) => brand.id === (brandId || item.brand_id))?.name ?? "Sin perfil asignado";
  const scheduledDisplay = item.scheduled_at
    ? new Date(item.scheduled_at).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })
    : "Sin fecha programada";
  const scheduledAccount = item.publish_account_id
    ? validAccounts.find((account) => account.id === item.publish_account_id)
    : undefined;

  return <div className="library-editor-panel">
    {!editing ? (
      <div className="library-read-view">
        <div className="library-read-header-actions">
          <button className="primary-button" type="button" onClick={() => { setEditing(true); setMessage(null); }}>
            <Icon><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></Icon>
            <span>Editar</span>
          </button>
          <label className="quiet-button file-button">
            <Icon><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></Icon>
            <span>{item.asset_key ? "Reemplazar archivo" : "Adjuntar archivo"}</span>
            <input type="file" accept="video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp,application/pdf" disabled={uploading || saving} onChange={(e) => { const file = e.currentTarget.files?.[0]; if (file) void upload(file); e.currentTarget.value = ""; }} />
          </label>
          <button className="quiet-button" type="button" disabled={saving || uploading || duplicating} onClick={() => void duplicate()}>
            <Icon><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Icon>
            <span>{duplicating ? "Duplicando…" : "Duplicar"}</span>
          </button>
          <button className="quiet-button delete-content-button" type="button" disabled={saving || uploading || publishing} onClick={() => void remove()}>
            <Icon><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /></Icon>
            <span>Eliminar pieza</span>
          </button>
        </div>

        {hasVideo && (
          <div className="library-read-media-actions">
            <button type="button" className="quiet-button" onClick={() => setVideoModalOpen(true)}>
              <Icon><polygon points="6 4 20 12 6 20 6 4" /></Icon>
              <span>Reproducir en grande</span>
            </button>
            <a
              href={assetUrl}
              download={item.asset_name || `${item.title}.mp4`}
              className="quiet-button"
            >
              <Icon><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></Icon>
              <span>Descargar video</span>
            </a>
          </div>
        )}

        <dl className="library-read-fields">
          <div><dt>Título</dt><dd>{item.title}</dd></div>
          <div><dt>Estado</dt><dd>{stateLabels[state] ?? item.state}</dd></div>
          <div><dt>Perfil</dt><dd>{assignedBrandName}</dd></div>
          {mcpOrigin && (
            <div><dt>Origen</dt><dd><span className="mcp-origin-chip">{mcpOrigin}</span></dd></div>
          )}
          <div><dt>Canales previstos</dt><dd>{item.channels || "Sin canales asignados"}</dd></div>
          <div><dt>Fecha y hora</dt><dd>{scheduledDisplay}</dd></div>
          {scheduledAccount && (
            <div><dt>Publicación automática</dt><dd>{scheduledAccount.platform} · {accountLabel(scheduledAccount, accounts)}</dd></div>
          )}
        </dl>

        <div className="library-read-block">
          <h4>Descripción</h4>
          <p>{item.description?.trim() || "Sin descripción registrada."}</p>
        </div>

        <div className="library-read-block">
          <h4>Guion y notas de producción</h4>
          {item.script?.trim()
            ? <pre className="library-read-script">{item.script}</pre>
            : <p>Aún no hay guion guardado para esta pieza.</p>}
        </div>

        <section className="library-next-steps-card" aria-label="Publicar y programar">
          <div className="library-next-steps-head">
            <h4>Publicar y programar</h4>
            <p className="library-next-steps-hint">
              {!hasVideo
                ? "Paso siguiente: sube un video MP4 o MOV para habilitar la aprobación y publicación."
                : needsApproval
                  ? "Paso siguiente: aprueba la pieza para habilitar el envío directo o prográmala para una fecha."
                  : item.state === "programada"
                    ? "La pieza está programada. Puedes ajustar la fecha/cuenta o enviarla ahora."
                    : "Pieza lista para publicar ahora o programar en tu calendario."}
            </p>
          </div>
          {!hasVideo ? (
            <div className="library-next-steps-actions">
              <label className="primary-button file-button">
                <Icon><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></Icon>
                <span>{uploading ? `Subiendo (${progress}%)…` : "Subir video (MP4/MOV)"}</span>
                <input type="file" accept="video/mp4,video/webm,video/quicktime" disabled={uploading || saving} onChange={(e) => { const file = e.currentTarget.files?.[0]; if (file) void upload(file); e.currentTarget.value = ""; }} />
              </label>
            </div>
          ) : (
            <div className="library-next-steps-body">
              {needsApproval && (
                <div className="library-next-steps-approve">
                  <button
                    className="primary-button"
                    type="button"
                    disabled={saving || uploading || publishing}
                    onClick={() => void approvePiece()}
                  >
                    <Icon><path d="M20 6 9 17l-5-5" /></Icon>
                    <span>{saving ? "Aprobando…" : "Aprobar pieza"}</span>
                  </button>
                </div>
              )}
              {validAccounts.length > 0 ? (
                <>
                  <div className="library-next-steps-grid">
                    <label>
                      Cuenta de destino
                      <select
                        value={selectedAccount?.id ?? ""}
                        onChange={(e) => {
                          setPublishAccountId(e.target.value);
                          setScheduleAccountId(e.target.value);
                          setTikTokCaption(null);
                          setMessage(null);
                        }}
                        disabled={publishing || saving}
                      >
                        {validAccounts.length > 1 && <option value="">Selecciona una cuenta</option>}
                        {validAccounts.map((account) => (
                          <option key={account.id} value={account.id}>
                            {account.platform} · {accountLabel(account, accounts)} · {providerLabel(account)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Fecha y hora
                      <input
                        type="datetime-local"
                        value={scheduledAt}
                        onChange={(e) => setScheduledAt(e.target.value)}
                        disabled={publishing || saving}
                      />
                    </label>
                  </div>
                  <div className="library-next-steps-actions">
                    <button
                      className="quiet-button"
                      type="button"
                      disabled={!selectedAccount || !scheduledAt || saving || uploading || publishing}
                      onClick={() => void schedulePublication()}
                    >
                      <Icon><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></Icon>
                      <span>Programar publicación</span>
                    </button>
                    <button
                      className="primary-button"
                      type="button"
                      disabled={!selectedAccount || needsApproval || saving || uploading || publishing}
                      onClick={() => void publishVideo()}
                    >
                      <span>{publishLabel}</span>
                    </button>
                  </div>
                </>
              ) : (
                <p className="library-next-steps-empty">
                  {needsProfileIsolationNotice
                    ? "Asigna esta pieza a un perfil con una cuenta de Instagram o TikTok conectada para poder programarla o publicarla."
                    : "No hay cuentas compatibles conectadas en este perfil para este formato de video."}
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    ) : (
      <form className="content-edit-form" onSubmit={save}>
        <div className="content-fields">
          <label>Título<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required /></label>
          <label>Estado<select value={state} onChange={(e) => setState(e.target.value as ContentState)}>{CONTENT_STATES.map((value) => <option key={value} value={value}>{stateLabels[value]}</option>)}</select></label>
          <label>Canales previstos<input value={channels} onChange={(e) => setChannels(e.target.value)} placeholder="Instagram, TikTok…" maxLength={200} /></label>
          <label>Fecha y hora<input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} /></label>
          {(brands.length > 0 || item.brand_id) && (
            <label>Perfil
              <select value={brandId} onChange={(e) => { setBrandId(e.target.value); setScheduleAccountId(""); setPublishAccountId(""); }}>
                <option value="">Sin perfil asignado</option>
                {brands.map((brand) => (
                  <option key={brand.id} value={brand.id}>{brand.name}</option>
                ))}
              </select>
            </label>
          )}
          {showScheduleAccount && (
            <label>Publicación automática
              <select value={scheduleAccountId} onChange={(e) => setScheduleAccountId(e.target.value)}>
                <option value="">Solo recordatorio en calendario</option>
                {validAccounts.map((account) => (
                  <option key={account.id} value={account.id}>{account.platform} · {accountLabel(account, accounts)} · {providerLabel(account)}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label className="content-description">Descripción<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={3} /></label>
        <label className="content-description">Guion<textarea value={script} onChange={(e) => setScript(e.target.value)} maxLength={20000} rows={7} placeholder="Guarda aquí el guion o las notas de producción." /></label>
        <div className="content-row-actions">
          <button className="primary-button" type="submit" disabled={saving || uploading}>{saving ? "Guardando…" : "Guardar cambios"}</button>
          <button className="quiet-button" type="button" disabled={saving || uploading} onClick={cancelEdit}>Cancelar</button>
        </div>
      </form>
    )}
    {needsProfileIsolationNotice && (
      <p className="content-feedback">Asigna un perfil a la pieza y a la cuenta para aislar y publicar.</p>
    )}
    {uploading && (
      <div className="upload-progress-card" role="status" aria-live="polite">
        <div className="upload-progress-head">
          <span>Subiendo archivo a R2…</span>
          <strong>{progress}%</strong>
        </div>
        <progress value={progress} max={100} />
      </div>
    )}
    <DeliveryProgressTracker
      item={item}
      accounts={accounts}
      uploading={uploading}
      publishing={publishing}
      retrying={publishing}
      onRetry={(selectedAccount || validAccounts.some((a) => a.id === item.publish_account_id)) ? () => void publishVideo(true) : undefined}
    />
    {message && <p className="content-feedback" role="status">{message}</p>}
    {tiktokCaption && <label className="content-edit-form content-description">Texto para TikTok<textarea readOnly rows={3} value={tiktokCaption} /></label>}
    {item.asset_key && (editing || !hasVideo) && <div className="content-asset">
      {item.asset_content_type?.startsWith("video/") ? <video src={assetUrl} controls preload="metadata" /> : item.asset_content_type?.startsWith("image/") ? <a href={assetUrl} target="_blank" rel="noreferrer"><img src={assetUrl} alt={item.asset_name ?? item.title} /></a> : <a href={assetUrl}>{item.asset_name ?? "Abrir archivo"}</a>}
      <span>{item.asset_name} · {formatFileSize(item.asset_size)}</span>
    </div>}
    {hasVideo && videoModalOpen && (
      <VideoPlayerModal
        title={item.title}
        assetUrl={assetUrl}
        downloadName={item.asset_name || `${item.title}.mp4`}
        onClose={() => setVideoModalOpen(false)}
      />
    )}
  </div>;
}

function VideoPlayerModal({
  title,
  assetUrl,
  downloadName,
  onClose,
}: {
  title: string;
  assetUrl: string;
  downloadName: string;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [videoError, setVideoError] = useState(false);
  useDialogFocusTrap(modalRef, onClose);

  const modal = (
    <div
      className="library-video-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="library-video-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Reproductor de ${title}`}
      >
        <div className="library-video-modal-head">
          <h3>{title}</h3>
          <div className="library-video-modal-actions">
            <a href={assetUrl} download={downloadName} className="quiet-button">
              <Icon><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" /><path d="M12 15V3" /></Icon>
              <span>Descargar video</span>
            </a>
            <button type="button" className="icon-button" aria-label="Cerrar reproductor" onClick={onClose}>
              <Icon><path d="M18 6 6 18M6 6l12 12" /></Icon>
            </button>
          </div>
        </div>
        {videoError ? (
          <p className="content-feedback" role="alert">
            No se pudo reproducir el video en este navegador. Usa «Descargar video» para abrirlo localmente.
          </p>
        ) : (
          <video
            src={assetUrl}
            controls
            autoPlay
            playsInline
            className="library-video-modal-player"
            onError={() => setVideoError(true)}
          />
        )}
      </div>
    </div>
  );

  const portalTarget = typeof document !== "undefined"
    ? (document.getElementById("nex-portal-root") ?? document.body)
    : null;
  return portalTarget ? createPortal(modal, portalTarget) : modal;
}

function formatMcpOrigin(item: Pick<ContentItem, "source_kind" | "source_client">): string | null {
  if (item.source_kind !== "mcp") return null;
  const client = item.source_client?.trim();
  return client ? `MCP · ${client}` : "MCP";
}

function ContentEditorDialog({
  item,
  accounts,
  onClose,
  onChanged,
  onDeleted,
}: {
  item: ContentItem;
  accounts: SocialAccountSummary[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDeleted: (assetCleanupPending: boolean) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialogFocusTrap(dialogRef, onClose);

  return (
    <aside
      ref={dialogRef}
      className="library-inspector-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="library-dialog-title"
    >
      <div className="library-inspector-head">
        <div>
          <span className="library-inspector-eyebrow">FICHA DE RECURSO</span>
          <h2 id="library-dialog-title">{item.title}</h2>
          <p>{stateLabels[item.state as ContentState] ?? item.state} · {formatRelativeUpdated(item.updated_at)}</p>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Cerrar">
          <Icon><path d="m6 6 12 12M18 6 6 18" /></Icon>
        </button>
      </div>
      <div className="library-inspector-meta-grid">
        <div><span>ESTADO</span><strong>{stateLabels[item.state as ContentState] ?? item.state}</strong></div>
        <div><span>ARCHIVO</span><strong>{item.asset_size ? formatFileSize(item.asset_size) : "Sin adjunto"}</strong></div>
        <div><span>CANAL</span><strong>{item.channels || "Sin definir"}</strong></div>
      </div>
      <ContentEditor item={item} accounts={accounts} onChanged={onChanged} onDeleted={onDeleted} />
    </aside>
  );
}

function LibraryContent() {
  const { brands, activeBrandId, activeBrand } = useBrands();
  const navigate = useNavigate();
  const searchStr = useRouterState({ select: (state) => state.location.searchStr });
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [channels, setChannels] = useState("");
  const [createBrandId, setCreateBrandId] = useState("");
  const [creating, setCreating] = useState(false);
  const [socialAccounts, setSocialAccounts] = useState<SocialAccountSummary[]>([]);
  const [sortBy, setSortBy] = useState<SortMode>("updated");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const params = useMemo(() => new URLSearchParams(searchStr), [searchStr]);
  const searchQuery = params.get("q")?.trim() ?? "";
  const activeFilter = parseFilterParam(params.get("filtro"));

  const refresh = useCallback(async () => {
    const result = await listContentFn(activeBrandId ? { data: { brandId: activeBrandId } } : undefined);
    setItems(result);
    setError(null);
  }, [activeBrandId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setExpandedId(null);
    listContentFn(activeBrandId ? { data: { brandId: activeBrandId } } : undefined)
      .then((result) => { if (!cancelled) setItems(result); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar la biblioteca."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeBrandId]);

  useEffect(() => {
    let cancelled = false;
    listSocialAccountsFn()
      .then((result) => {
        if (!cancelled) {
          setSocialAccounts(
            result.accounts.filter((account) => account.provider === "nex" && account.status === "conectada"),
          );
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  function selectFilter(filter: LibraryFilter) {
    const nextSearch: Record<string, string> = {};
    if (searchQuery) nextSearch.q = searchQuery;
    if (filter !== "todas") nextSearch.filtro = filter;
    void navigate({ to: "/biblioteca", search: nextSearch as never, replace: true });
  }

  const requiresBrandSelection = !activeBrandId && brands.length > 0;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    if (requiresBrandSelection && !createBrandId) return;
    setError(null);
    setCreating(true);
    try {
      await createContentFn({
        data: {
          title: title.trim(),
          channels: channels.trim() || undefined,
          type: "video",
          brandId: activeBrandId ?? (requiresBrandSelection ? createBrandId : undefined),
        },
      });
      setTitle("");
      setChannels("");
      setCreateBrandId("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear la pieza.");
    } finally {
      setCreating(false);
    }
  }

  const brandScopedItems = useMemo(
    () => (activeBrandId ? items.filter((item) => item.brand_id === activeBrandId) : items),
    [items, activeBrandId],
  );
  const searchFilteredItems = useMemo(
    () => searchQuery
      ? brandScopedItems.filter((item) => `${item.title} ${item.description ?? ""} ${item.script ?? ""} ${item.channels ?? ""} ${item.asset_name ?? ""}`.toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase()))
      : brandScopedItems,
    [brandScopedItems, searchQuery],
  );
  const filterCounts = useMemo(() => countLibraryFilters(searchFilteredItems), [searchFilteredItems]);
  const visibleItems = useMemo(
    () => sortItems(searchFilteredItems.filter((item) => matchesLibraryFilter(item, activeFilter)), sortBy),
    [searchFilteredItems, activeFilter, sortBy],
  );

  const emptyMessage = searchQuery && searchFilteredItems.length === 0
    ? "No encontramos piezas que coincidan con esa búsqueda."
    : EMPTY_FILTER_MESSAGES[activeFilter];

  const sortDetail = sortBy === "scheduled"
    ? "Ordenado por fecha de publicación."
    : sortBy === "created"
      ? "Ordenado por creación."
      : "Ordenado por última actividad.";

  const scopedAccountsCount = activeBrandId
    ? socialAccounts.filter((account) => account.brand_id === activeBrandId).length
    : socialAccounts.length;

  return <>
    <PageIntro
      title="Biblioteca"
      subtitle={activeBrand ? `Piezas y guiones aislados de «${activeBrand.name}».` : "Videos, guiones y referencias de tu estudio."}
      note={activeBrand ? activeBrand.name : "Centro de control"}
    />
    {!loading && scopedAccountsCount === 0 && (
      <p className="content-feedback">Conecta Instagram o TikTok desde <Link to="/cuentas">Cuentas</Link> para enviar tus videos.</p>
    )}
    {error && <p className="prototype-notice" role="alert">{error}</p>}
    <form className={`library-toolbar${requiresBrandSelection ? " library-toolbar-with-brand" : ""}`} onSubmit={handleCreate}>
      <div className="library-search"><Icon><path d="M12 5v14M5 12h14" /></Icon><input aria-label="Título de la nueva pieza" placeholder="Título de la nueva pieza" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required /></div>
      <div className="library-search"><input aria-label="Canales previstos" placeholder="Canales previstos · Instagram, TikTok…" value={channels} onChange={(e) => setChannels(e.target.value)} maxLength={200} /></div>
      {requiresBrandSelection && (
        <select aria-label="Perfil de la nueva pieza" className="library-brand-select" value={createBrandId} onChange={(e) => setCreateBrandId(e.target.value)} required>
          <option value="">Elige un perfil…</option>
          {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
        </select>
      )}
      <button className="primary-button" type="submit" disabled={creating || !title.trim() || (requiresBrandSelection && !createBrandId)}><Icon><path d="M12 5v14M5 12h14" /></Icon><span>{creating ? "Creando…" : "Añadir pieza"}</span></button>
    </form>
    <div className="library-controls">
      <div className="filter-group" role="group" aria-label="Filtrar piezas">
        {LIBRARY_FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            className={`filter-chip${activeFilter === filter ? " active" : ""}`}
            aria-pressed={activeFilter === filter}
            onClick={() => selectFilter(filter)}
          >
            {LIBRARY_FILTER_LABELS[filter]}
            <span>{filterCounts[filter]}</span>
          </button>
        ))}
      </div>
      <label className="library-sort">
        <span>Ordenar por</span>
        <select aria-label="Ordenar por" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortMode)}>
          <option value="updated">Última actividad</option>
          <option value="scheduled">Fecha de publicación</option>
          <option value="created">Creación</option>
        </select>
      </label>
    </div>
    <div className="library-workspace">
    <PageSection
      className="library-main-column"
      title={searchQuery ? "Resultados de búsqueda" : "Material reciente"}
      detail={searchQuery
        ? `${LIBRARY_FILTER_LABELS[activeFilter]} · ${visibleItems.length} ${visibleItems.length === 1 ? "coincidencia" : "coincidencias"} para “${searchQuery}” · ${sortDetail}`
        : `${LIBRARY_FILTER_LABELS[activeFilter]} · ${visibleItems.length} ${visibleItems.length === 1 ? "pieza" : "piezas"} · ${sortDetail}`}
    >
      {loading ? <SkeletonRows count={3} label="Cargando biblioteca" /> : (
        <ul className="library-card-grid">
          {visibleItems.length === 0 && <li className="content-empty">{emptyMessage}</li>}
          {visibleItems.map((item) => {
            const isExpanded = expandedId === item.id;
            const brand = !activeBrandId && item.brand_id ? brands.find((b) => b.id === item.brand_id) : undefined;
            const targetAccount = item.publish_account_id
              ? socialAccounts.find((a) => a.id === item.publish_account_id && (!item.brand_id || a.brand_id === item.brand_id))
              : undefined;
            const scheduledLabel = item.scheduled_at
              ? new Date(item.scheduled_at).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })
              : "Sin fecha";
            const isVideo = Boolean(item.asset_key && item.asset_content_type?.startsWith("video/"));
            const isImage = Boolean(item.asset_key && item.asset_content_type?.startsWith("image/"));
            const formatLabel = isVideo ? "VIDEO" : isImage ? "IMAGEN" : item.asset_key ? "ARCHIVO" : "GUION";
            const mcpOrigin = formatMcpOrigin(item);
            const cardAssetUrl = `/api/content/${encodeURIComponent(item.id)}/asset`;
            return (
              <li className="library-card-item" key={item.id}>
                <button
                  type="button"
                  className={`library-card${isExpanded ? " is-expanded" : ""}`}
                  aria-haspopup="dialog"
                  aria-label={`Abrir ${item.title}`}
                  onClick={() => setExpandedId(item.id)}
                >
                  <div className="library-card-cover">
                    {isImage ? (
                      <img src={cardAssetUrl} alt={item.asset_name ?? item.title} loading="lazy" />
                    ) : isVideo ? (
                      <>
                        <video src={`${cardAssetUrl}#t=0.1`} muted preload="metadata" playsInline className="library-card-video" />
                        <span className="library-card-play-badge" aria-hidden="true">
                          <Icon><polygon points="6 4 20 12 6 20 6 4" /></Icon>
                        </span>
                      </>
                    ) : (
                      <div className="library-card-placeholder" aria-hidden="true">
                        <Icon><path d="M14 3v4a1 1 0 0 0 1 1h4" /><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" /></Icon>
                      </div>
                    )}
                    <span className="library-card-format">{formatLabel}</span>
                    {item.asset_size ? <span className="library-card-size">{formatFileSize(item.asset_size)}</span> : null}
                  </div>
                  <div className="library-card-body">
                    <div className="library-card-badges">
                      <span className="library-state"><i className="state-mark" aria-hidden="true" />{stateLabels[item.state as ContentState] ?? item.state}</span>
                      {brand && (
                        <span className="brand-chip">
                          {brand.color && <i style={{ background: brand.color }} aria-hidden="true" />}
                          {brand.name}
                        </span>
                      )}
                      {mcpOrigin && <span className="mcp-origin-chip">{mcpOrigin}</span>}
                      {!item.asset_key && <span className="library-warning">Sin archivo</span>}
                    </div>
                    <h3>{item.title}</h3>
                    <p className="library-card-excerpt">{item.description?.trim() || item.script?.trim() || "Sin descripción ni guion todavía."}</p>
                    <div className="library-card-footer">
                      <span>{scheduledLabel}</span>
                      {targetAccount && <span>{targetAccount.handle}</span>}
                      <span>{formatRelativeUpdated(item.updated_at)}</span>
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </PageSection>
    {expandedId && (() => {
      const selectedItem = visibleItems.find((item) => item.id === expandedId) ?? brandScopedItems.find((item) => item.id === expandedId);
      if (!selectedItem) return null;
      return (
        <ContentEditorDialog
          key={selectedItem.id}
          item={selectedItem}
          accounts={socialAccounts}
          onClose={() => setExpandedId(null)}
          onChanged={refresh}
          onDeleted={async (cleanupPending) => {
            setExpandedId(null);
            await refresh();
            if (cleanupPending) setError("La pieza se eliminó; no se pudo borrar su archivo de R2.");
          }}
        />
      );
    })()}
    </div>
    <div className="library-footnote"><span>{visibleItems.length} piezas{searchQuery || activeFilter !== "todas" ? " mostradas" : ""}</span><span>Tu biblioteca · archivos privados.</span></div>
  </>;
}

export function LibraryPage() {
  return <StudioShell active="biblioteca"><LibraryContent /></StudioShell>;
}
