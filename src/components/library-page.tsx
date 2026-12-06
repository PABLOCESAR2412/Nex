import { useEffect, useState } from "react";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { accountLabel, formatFileSize, PageSection, providerLabel, stateLabels } from "./studio-ui";
import {
  CONTENT_STATES,
  type ContentItem,
  type ContentState,
  type ContentVersion,
  createContentFn,
  deleteContentFn,
  duplicateContentFn,
  listContentFn,
  listContentVersionsFn,
  restoreContentVersionFn,
  updateContentFn,
} from "../lib/content";
import { listSocialAccountsFn, type SocialAccountSummary } from "../lib/social";

function toDateTimeInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type PublicationResult = { jobId?: string; status?: string; error?: string; caption?: string; detail?: string };

function ContentEditor({ item, accounts, onChanged, onDeleted }: {
  item: ContentItem;
  accounts: SocialAccountSummary[];
  onChanged: () => Promise<void>;
  onDeleted: (assetCleanupPending: boolean) => Promise<void>;
}) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [script, setScript] = useState(item.script ?? "");
  const [channels, setChannels] = useState(item.channels ?? "");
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
  const [versions, setVersions] = useState<ContentVersion[] | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);

  const validAccounts = accounts.filter((account) => {
    const formats = ["video/mp4", "video/quicktime"];
    if (account.platform === "TikTok" && account.provider === "nex") formats.push("video/webm");
    return formats.includes(item.asset_content_type ?? "");
  });
  const selectedAccount = validAccounts.find((account) => account.id === publishAccountId)
    ?? (validAccounts.length === 1 ? validAccounts[0] : undefined);
  const [publicationJobs, setPublicationJobs] = useState<Record<string, string>>({});
  const publishLabel = publishing ? "Procesando…"
    : !selectedAccount ? "Enviar video"
      : publicationJobs[selectedAccount.id] ? "Consultar estado"
        : selectedAccount.provider === "buffer" ? "Enviar a Buffer"
          : selectedAccount.platform === "TikTok" ? "Enviar a TikTok" : "Publicar Reel";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSaving(true);
    try {
      const date = scheduledAt ? new Date(scheduledAt) : null;
      const nextState = date ? "programada" : state === "programada" ? "borrador" : state;
      const result = await updateContentFn({
        data: {
          id: item.id,
          title,
          description,
          script,
          channels,
          state: nextState,
          scheduledAt: date?.toISOString() ?? null,
          publishAccountId: nextState === "programada" && scheduleAccountId ? scheduleAccountId : null,
        },
      });
      await onChanged();
      setState((result?.state as ContentState | undefined) ?? nextState);
      setVersions(null);
      setMessage("Cambios guardados.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudieron guardar los cambios.");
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

  async function publishVideo() {
    const account = selectedAccount;
    if (!account) return;
    const knownJob = publicationJobs[account.id];
    const viaBuffer = account.provider === "buffer";
    const tiktokInbox = account.platform === "TikTok" && !viaBuffer;
    if (!knownJob && (title !== item.title || description !== (item.description ?? ""))) {
      setMessage("Guarda el título y la descripción antes de enviar el video.");
      return;
    }
    const destination = `${accountLabel(account, accounts)} en ${account.platform}`;
    const provider = viaBuffer ? "Buffer" : account.platform;
    const confirmation = viaBuffer
      ? `¿Enviar a Buffer el video “${item.title}” para publicarlo en ${destination}?`
      : tiktokInbox ? `¿Enviar el video “${item.title}” a la bandeja de ${destination}?`
        : `¿Publicar el video “${item.title}” como Reel para ${destination}?`;
    if (!knownJob && !window.confirm(confirmation)) return;
    setMessage(null);
    setTikTokCaption(null);
    setPublishing(true);
    try {
      const endpoint = viaBuffer ? "/api/social/buffer/publish" : tiktokInbox ? "/api/social/tiktok/upload" : "/api/social/instagram/publish";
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
      const jobId = result.jobId!;
      setPublicationJobs((jobs) => ({ ...jobs, [account.id]: jobId }));

      const maxChecks = viaBuffer ? 5 : 24;
      for (let attempt = 0; attempt <= maxChecks; attempt++) {
        if (result.status === "published") {
          setState("publicada");
          await onChanged();
          setMessage(`Video publicado para ${destination}.`);
          return;
        }
        if (result.status === "awaiting_user") {
          if (tiktokInbox) {
            setTikTokCaption(result.caption ?? null);
            setMessage(`Video en la bandeja de ${destination}. Abre la notificación, revisa el texto y publica desde TikTok.`);
          } else {
            setMessage(result.detail ?? `Abre Buffer para revisar y completar la publicación de ${destination}.`);
          }
          return;
        }
        if (result.status === "failed") setPublicationJobs(({ [account.id]: _, ...jobs }) => jobs);
        if (result.status === "failed" || result.status === "needs_review") {
          throw new Error(result.error ?? `${provider} no pudo completar el envío.`);
        }
        if (attempt === maxChecks) break;
        setMessage(`${provider} está procesando el video…`);
        await new Promise((resolve) => setTimeout(resolve, tiktokInbox || viaBuffer ? 4000 : 2500));
        result = await requestPublication({ action: "check", jobId });
      }
      setMessage(`El video sigue procesándose en ${provider}. Puedes consultar su estado.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo enviar el video.");
    } finally {
      setPublishing(false);
    }
  }

  async function toggleVersions() {
    if (versions !== null) {
      setVersions(null);
      return;
    }
    setLoadingVersions(true);
    setMessage(null);
    try {
      setVersions(await listContentVersionsFn({ data: { id: item.id } }));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo cargar el historial de versiones.");
    } finally {
      setLoadingVersions(false);
    }
  }

  async function restoreVersion(version: ContentVersion) {
    if (!window.confirm("¿Restaurar el título, descripción, guion y canales de esta versión?")) return;
    setSaving(true);
    setMessage(null);
    try {
      await restoreContentVersionFn({ data: { id: item.id, versionId: version.id } });
      setTitle(version.title);
      setDescription(version.description ?? "");
      setScript(version.script ?? "");
      setChannels(version.channels ?? "");
      setVersions(null);
      await onChanged();
      setMessage("Versión restaurada.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "No se pudo restaurar la versión.");
    } finally {
      setSaving(false);
    }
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
  const showScheduleAccount = (state === "programada" || !!scheduledAt) && validAccounts.length > 0;
  return <li className="library-row content-row">
    <div className="asset-monogram" aria-hidden="true"><span>{item.asset_content_type?.startsWith("image/") ? "I" : item.asset_content_type?.startsWith("video/") ? "V" : "N"}</span></div>
    <div className="library-main">
      <form className="content-edit-form" onSubmit={save}>
        <div className="content-fields">
          <label>Título<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required /></label>
          <label>Estado<select value={state} onChange={(e) => setState(e.target.value as ContentState)}>{CONTENT_STATES.map((value) => <option key={value} value={value}>{stateLabels[value]}</option>)}</select></label>
          <label>Canales previstos<input value={channels} onChange={(e) => setChannels(e.target.value)} placeholder="Instagram, TikTok…" maxLength={200} /></label>
          <label>Fecha y hora<input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} /></label>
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
        <label className="content-description">Descripción<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={2} /></label>
        <label className="content-description">Guion<textarea value={script} onChange={(e) => setScript(e.target.value)} maxLength={20000} rows={5} placeholder="Guarda aquí el guion o las notas de producción." /></label>
        <div className="content-row-actions">
          <button className="primary-button" type="submit" disabled={saving || uploading}>{saving ? "Guardando…" : "Guardar cambios"}</button>
          <label className="quiet-button file-button">{item.asset_key ? "Reemplazar archivo" : "Adjuntar archivo"}<input type="file" accept="video/mp4,video/webm,video/quicktime,image/jpeg,image/png,image/webp,application/pdf" disabled={uploading || saving} onChange={(e) => { const file = e.currentTarget.files?.[0]; if (file) void upload(file); e.currentTarget.value = ""; }} /></label>
          {["aprobada", "publicada"].includes(item.state) && validAccounts.length > 0 && <div className="publish-social-control">
            <label>Cuenta de destino<select value={selectedAccount?.id ?? ""} onChange={(e) => { setPublishAccountId(e.target.value); setTikTokCaption(null); setMessage(null); }} disabled={publishing}>
              {validAccounts.length > 1 && <option value="">Selecciona una cuenta</option>}
              {validAccounts.map((account) => <option key={account.id} value={account.id}>{account.platform} · {accountLabel(account, accounts)} · {providerLabel(account)}</option>)}
            </select></label>
            <button className="quiet-button" type="button" disabled={!selectedAccount || saving || uploading || publishing} onClick={() => void publishVideo()}>{publishLabel}</button>
          </div>}
          <button className="quiet-button" type="button" disabled={saving || uploading || duplicating} onClick={() => void duplicate()}>{duplicating ? "Duplicando…" : "Duplicar"}</button>
          <button className="quiet-button" type="button" disabled={loadingVersions} onClick={() => void toggleVersions()}>{loadingVersions ? "Cargando…" : versions !== null ? "Ocultar versiones" : "Versiones"}</button>
          <button className="quiet-button delete-content-button" type="button" disabled={saving || uploading || publishing} onClick={() => void remove()}>Eliminar pieza</button>
        </div>
      </form>
      {item.schedule_error && <p className="content-feedback" role="alert">Programación: {item.schedule_error}</p>}
      {uploading && <div className="upload-progress" role="status"><progress value={progress} max={100} />Subiendo archivo… {progress}%</div>}
      {message && <p className="content-feedback" role="status">{message}</p>}
      {versions !== null && (
        <div className="content-versions" aria-label="Historial de versiones">
          {versions.length === 0 ? <p className="settings-hint">Aún no hay versiones anteriores guardadas.</p> : (
            <ul className="schedule-list">
              {versions.map((v) => (
                <li className="schedule-row" key={v.id}>
                  <div className="schedule-title"><strong>{v.title}</strong><small>{new Date(v.created_at.includes("T") ? v.created_at : v.created_at.replace(" ", "T") + "Z").toLocaleString("es-EC")}</small></div>
                  <button className="quiet-button" type="button" disabled={saving} onClick={() => void restoreVersion(v)}>Restaurar</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tiktokCaption && <label className="content-edit-form content-description">Texto para TikTok<textarea readOnly rows={3} value={tiktokCaption} /></label>}
      {item.asset_key && <div className="content-asset">
        {item.asset_content_type?.startsWith("video/") ? <video src={assetUrl} controls preload="metadata" /> : item.asset_content_type?.startsWith("image/") ? <a href={assetUrl} target="_blank" rel="noreferrer"><img src={assetUrl} alt={item.asset_name ?? item.title} /></a> : <a href={assetUrl}>{item.asset_name ?? "Abrir archivo"}</a>}
        <span>{item.asset_name} · {formatFileSize(item.asset_size)}</span>
      </div>}
    </div>
  </li>;
}

export function LibraryPage() {
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [channels, setChannels] = useState("");
  const [creating, setCreating] = useState(false);
  const [socialAccounts, setSocialAccounts] = useState<SocialAccountSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  async function refresh() {
    const result = await listContentFn();
    setItems(result);
    setError(null);
  }

  useEffect(() => {
    let cancelled = false;
    listContentFn()
      .then((result) => { if (!cancelled) setItems(result); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar la biblioteca."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    listSocialAccountsFn()
      .then((result) => {
        if (!cancelled) setSocialAccounts(result.accounts.filter((account) => account.status === "conectada"
          && (account.provider !== "buffer" || result.configured.Buffer)));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setSearchQuery(new URLSearchParams(window.location.search).get("q")?.trim() ?? "");
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    setCreating(true);
    try {
      await createContentFn({ data: { title: title.trim(), channels: channels.trim() || undefined, type: "video" } });
      setTitle("");
      setChannels("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear la pieza.");
    } finally {
      setCreating(false);
    }
  }

  const visibleItems = searchQuery
    ? items.filter((item) => `${item.title} ${item.description ?? ""} ${item.script ?? ""} ${item.channels ?? ""} ${item.asset_name ?? ""}`.toLocaleLowerCase().includes(searchQuery.toLocaleLowerCase()))
    : items;

  return <StudioShell active="biblioteca">
    <PageIntro title="Biblioteca" subtitle="Videos, guiones y referencias de tu estudio." />
    {!loading && socialAccounts.length === 0 && <p className="content-feedback">Conecta Instagram o TikTok desde <a href="/cuentas">Cuentas</a> para enviar tus videos.</p>}
    {error && <p className="prototype-notice" role="alert">{error}</p>}
    <form className="library-toolbar" onSubmit={handleCreate}>
      <div className="library-search"><Icon><path d="M12 5v14M5 12h14" /></Icon><input aria-label="Título de la nueva pieza" placeholder="Título de la nueva pieza" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required /></div>
      <div className="library-search"><input aria-label="Canales previstos" placeholder="Canales previstos · Instagram, TikTok…" value={channels} onChange={(e) => setChannels(e.target.value)} maxLength={200} /></div>
      <button className="primary-button" type="submit" disabled={creating || !title.trim()}><Icon><path d="M12 5v14M5 12h14" /></Icon><span>{creating ? "Creando…" : "Añadir pieza"}</span></button>
    </form>
    <PageSection title={searchQuery ? "Resultados de búsqueda" : "Material reciente"} detail={searchQuery ? `Coincidencias para “${searchQuery}”.` : "Ordenado por última actividad."}>
      {loading ? <SkeletonRows count={3} label="Cargando biblioteca" /> : (
        <ul className="library-list">
          {items.length === 0 && <li className="content-empty">Todavía no hay piezas. Crea una arriba para guardar su guion, archivo y fecha.</li>}
          {items.length > 0 && visibleItems.length === 0 && <li className="content-empty">No encontramos piezas que coincidan con esa búsqueda.</li>}
          {visibleItems.map((item) => <ContentEditor key={item.id} item={item} accounts={socialAccounts} onChanged={refresh} onDeleted={async (cleanupPending) => { await refresh(); if (cleanupPending) setError("La pieza se eliminó; no se pudo borrar su archivo de R2."); }} />)}
        </ul>
      )}
    </PageSection>
    <div className="library-footnote"><span>{searchQuery ? visibleItems.length : items.length} piezas{searchQuery ? " encontradas" : ""}</span><span>Tu biblioteca · archivos privados.</span></div>
  </StudioShell>;
}
