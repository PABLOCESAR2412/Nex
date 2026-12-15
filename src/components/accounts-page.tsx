import { useEffect, useMemo, useState } from "react";
import { assignSocialAccountBrandFn } from "../lib/brands";
import { listSocialAccountsFn, type SocialAccountSummary, type SocialPlatform } from "../lib/social";
import { verifySocialAccountFn, verifySocialAccountsFn } from "../lib/social-health";
import { useBrands } from "./brand-context";
import { SkeletonRows } from "./loading-skeletons";
import { Icon, StudioShell } from "./studio-shell";
import { accountLabel, providerLabel, SocialIcon } from "./studio-ui";

type SocialInsightsPost = {
  id: string;
  title: string | null;
  type: string | null;
  createdAt: string | null;
  likes: number;
  comments: number;
  views: number | null;
  shares: number | null;
  permalink: string | null;
};

type SocialInsightsResponse =
  | {
      ok: true;
      platform: "Instagram" | "TikTok";
      accountId: string;
      handle: string;
      profile: { followers: number | null; following: number | null; postsCount: number | null; totalLikes: number | null };
      totals: { likes: number; comments: number; views: number };
      posts: SocialInsightsPost[];
    }
  | { ok: false; needsReconnect?: boolean; error?: string };

function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function accountInitials(label: string) {
  const clean = label.replace(/^@+/, "").trim();
  if (!clean) return "NX";
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function formatVerifyCheckedAgo(iso: string | null | undefined) {
  if (!iso) return "Verificada ahora";
  const ms = Date.parse(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  if (Number.isNaN(ms)) return "Verificada ahora";
  const elapsed = Math.max(0, Date.now() - ms);
  if (elapsed < 60_000) return "Verificada hace un momento";
  const mins = Math.floor(elapsed / 60_000);
  if (mins < 60) return `Verificada hace ${mins} min`;
  const hours = Math.floor(elapsed / 3_600_000);
  return `Verificada hace ${hours} h`;
}

function AccountAvatar({ account, label }: { account: SocialAccountSummary; label: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const avatarSrc = !imgFailed ? safeExternalUrl(account.avatar_url) : null;
  const initials = accountInitials(label);
  const platformKey = account.platform.toLowerCase();

  return (
    <div className={`account-avatar account-avatar-${platformKey}`} aria-hidden="true">
      {avatarSrc ? (
        <img src={avatarSrc} alt="" className="account-avatar-img" onError={() => setImgFailed(true)} />
      ) : (
        <span className="account-avatar-initials">{initials}</span>
      )}
      <span className={`account-avatar-badge account-avatar-badge-${platformKey}`}>
        <SocialIcon platform={account.platform} />
      </span>
    </div>
  );
}

function SocialAccountRow({
  account,
  label,
  brandHint,
  busy,
  verifying,
  loadingInsights = false,
  insightsOpen = false,
  insights,
  reconnectHref,
  onVerify,
  onToggleInsights,
  actions,
}: {
  account: SocialAccountSummary;
  label: string;
  brandHint: string | null;
  busy: boolean;
  verifying: boolean;
  loadingInsights?: boolean;
  insightsOpen?: boolean;
  insights?: SocialInsightsResponse;
  reconnectHref?: string;
  onVerify: () => void;
  onToggleInsights?: () => void;
  actions?: React.ReactNode;
}) {
  const instagram = account.platform === "Instagram";
  const expired = instagram && !!account.token_expires_at && Date.parse(account.token_expires_at) <= Date.now();
  const connected = account.status === "conectada" && !expired;
  const needsAttention = account.status === "requiere_atencion" || expired || Boolean(account.last_error);
  const status = account.status === "requiere_atencion"
    ? "Requiere atención"
    : expired
      ? "Autorización vencida"
      : connected
        ? "Conectada"
        : "Desconectada";
  const alertDetail = account.last_error
    || (expired ? `La autorización de ${account.platform} venció. Vuelve a conectar la cuenta para continuar.` : "Esta cuenta requiere atención. Vuelve a conectar para restablecer el acceso.");

  return (
    <li className={`account-card${needsAttention ? " account-card-alert" : ""}`}>
      <div className="account-row">
        <AccountAvatar account={account} label={label} />
        <div className="account-identity">
          <strong title={label}>{label}</strong>
          <span>{account.platform} · {providerLabel(account)}</span>
          {brandHint && <span className="account-status-muted">{brandHint}</span>}
        </div>
        <div className="account-row-meta">
          <span className="account-purpose">{instagram ? "Reels" : "Borradores de video"}</span>
          <span className={`account-status${connected ? "" : " account-status-muted"}`}><i />{status}</span>
        </div>
        <div className="account-row-actions">
          {account.status !== "desconectada" && (
            <button className="quiet-button" type="button" disabled={busy} onClick={onVerify}>
              <Icon><path d="M20 6 9 17l-5-5" /></Icon>
              <span>{verifying ? "Verificando…" : "Verificar"}</span>
            </button>
          )}
          {connected && onToggleInsights && (
            <button
              className="quiet-button"
              type="button"
              disabled={busy}
              aria-expanded={insightsOpen}
              aria-label={`Ver analíticas de ${label}`}
              onClick={onToggleInsights}
            >
              <Icon><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></Icon>
              <span>{loadingInsights ? "Cargando…" : insightsOpen ? "Ocultar analíticas" : "Ver analíticas"}</span>
            </button>
          )}
          {actions}
        </div>
      </div>
      {needsAttention && (
        <div className="account-alert-banner" role="alert">
          <div className="account-alert-copy">
            <strong>Problema de conexión</strong>
            <p>{alertDetail}</p>
          </div>
          {reconnectHref && (
            <a href={reconnectHref} className="quiet-button account-alert-action" aria-label={`Volver a conectar ${label} en ${account.platform}`}>
              <Icon><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></Icon>
              <span>Volver a conectar</span>
            </a>
          )}
        </div>
      )}
      {insightsOpen && (
        <section className="account-insights-panel" aria-label={`Analíticas de ${label}`}>
          {loadingInsights ? (
            <SkeletonRows count={2} label="Cargando analíticas" variant="compact" />
          ) : !insights ? null : !insights.ok ? (
            <div className="account-alert-banner" role="alert">
              <div className="account-alert-copy">
                <strong>{insights.needsReconnect ? "Permisos adicionales requeridos" : "No se pudieron cargar las analíticas"}</strong>
                <p>
                  {insights.needsReconnect
                    ? "Pulsa Volver a conectar para autorizar los nuevos permisos de analíticas y comentarios."
                    : insights.error || "Error al consultar la plataforma."}
                </p>
              </div>
              {insights.needsReconnect && reconnectHref && (
                <a href={reconnectHref} className="quiet-button account-alert-action" aria-label={`Autorizar analíticas para ${label}`}>
                  <Icon><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></Icon>
                  <span>Volver a conectar</span>
                </a>
              )}
            </div>
          ) : (
            <div className="account-insights-content">
              <div className="account-insights-metrics">
                <div className="account-insight-metric">
                  <span>Seguidores</span>
                  <strong>{(insights.profile.followers ?? 0).toLocaleString("es-EC")}</strong>
                </div>
                <div className="account-insight-metric">
                  <span>{insights.platform === "TikTok" ? "Videos" : "Publicaciones"}</span>
                  <strong>{(insights.profile.postsCount ?? insights.posts.length).toLocaleString("es-EC")}</strong>
                </div>
                <div className="account-insight-metric">
                  <span>Likes</span>
                  <strong>{(insights.profile.totalLikes ?? insights.totals.likes).toLocaleString("es-EC")}</strong>
                </div>
                <div className="account-insight-metric">
                  <span>{insights.platform === "TikTok" ? "Vistas" : "Comentarios"}</span>
                  <strong>
                    {(insights.platform === "TikTok" ? insights.totals.views : insights.totals.comments).toLocaleString("es-EC")}
                  </strong>
                </div>
              </div>
              {insights.posts.length > 0 && (
                <ul className="account-insights-posts">
                  {insights.posts.map((post) => {
                    const postUrl = safeExternalUrl(post.permalink);
                    return (
                      <li key={post.id} className="account-insight-post">
                        <div className="account-insight-post-copy">
                          <strong>{post.title?.trim() || "Publicación sin título"}</strong>
                          <small>
                            {post.likes.toLocaleString("es-EC")} likes · {post.comments.toLocaleString("es-EC")} comentarios
                            {post.views !== null ? ` · ${post.views.toLocaleString("es-EC")} vistas` : ""}
                          </small>
                        </div>
                        {postUrl && (
                          <a href={postUrl} target="_blank" rel="noreferrer" className="quiet-button">
                            Abrir
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </li>
  );
}

function AccountsContent() {
  const { brands, activeBrandId, activeBrand, refreshBrands } = useBrands();
  const [connections, setConnections] = useState<Awaited<ReturnType<typeof listSocialAccountsFn>> | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifyAlert, setVerifyAlert] = useState<{ ok: boolean; title: string; detail: string } | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [assigningBrandId, setAssigningBrandId] = useState<string | null>(null);
  const [openInsightsId, setOpenInsightsId] = useState<string | null>(null);
  const [loadingInsightsId, setLoadingInsightsId] = useState<string | null>(null);
  const [insightsByAccount, setInsightsByAccount] = useState<Record<string, SocialInsightsResponse | undefined>>({});

  const brandNameById = useMemo(
    () => new Map(brands.map((brand) => [brand.id, brand.name])),
    [brands],
  );
  const nexAccounts = useMemo(
    () => (connections?.accounts ?? []).filter((account) => account.provider === "nex"),
    [connections],
  );
  const profileAccounts = useMemo(
    () => (activeBrandId ? nexAccounts.filter((account) => account.brand_id === activeBrandId) : nexAccounts),
    [nexAccounts, activeBrandId],
  );
  const unassignedConnectedAccounts = useMemo(
    () => (activeBrandId
      ? nexAccounts.filter((account) => account.brand_id === null && account.status !== "desconectada")
      : []),
    [nexAccounts, activeBrandId],
  );

  const platforms: SocialPlatform[] = ["Instagram", "TikTok"];
  const busy = disconnecting !== null || verifyingAll || verifyingId !== null || assigningBrandId !== null;
  const hasVerifiableAccounts = profileAccounts.some((account) => account.status !== "desconectada");

  useEffect(() => {
    let cancelled = false;
    listSocialAccountsFn()
      .then((result) => { if (!cancelled) setConnections(result); })
      .catch(() => { if (!cancelled) setAccountError("No se pudieron cargar las cuentas. Recarga la página para reintentar."); });

    const url = new URL(window.location.href);
    const platform = url.searchParams.has("instagram") ? "Instagram" : url.searchParams.has("tiktok") ? "TikTok" : null;
    if (platform) {
      const provider = platform.toLowerCase();
      const messages: Record<string, string> = {
        connected: `Cuenta de ${platform} conectada. Si querías añadir otro perfil, cambia de cuenta en ${platform} y vuelve a intentarlo.`,
        reconnected: `Se renovó la conexión con ${platform}. Para añadir otro perfil, cambia de cuenta en ${platform}.`,
        denied: `Se canceló la conexión con ${platform}.`,
        config: `Falta configurar la conexión con ${platform}.`,
        expired: `La conexión con ${platform} venció. Vuelve a intentarlo.`,
        invalid: `No se pudo validar la conexión con ${platform}. Iníciala otra vez desde Cuentas.`,
        token_error: "Instagram no completó la autorización. Comprueba los permisos y vuelve a conectar la cuenta.",
        profile_error: "Instagram no devolvió un perfil profesional. Comprueba la cuenta elegida.",
      };
      const tikTokReasonMessages: Record<string, string> = {
        redirect_uri_mismatch: "La Redirect URI configurada en TikTok no coincide exactamente con https://nex.pctg.workers.dev/api/social/tiktok/callback (revisa que no tenga / al final).",
        invalid_request: "La Redirect URI configurada en TikTok no coincide exactamente con https://nex.pctg.workers.dev/api/social/tiktok/callback (revisa que no tenga / al final).",
        invalid_client: "El Client Key o Client Secret de TikTok no es válido o aún no se aplicaron los cambios del Sandbox.",
        scope_not_authorized: "Faltó autorizar alguno de los permisos (user.info.basic o video.upload) en TikTok.",
        invalid_grant: "El código de autorización de TikTok venció o no coincide con la Redirect URI.",
      };
      const status = url.searchParams.get(provider) ?? "";
      const rawReason = provider === "tiktok" ? url.searchParams.get("reason")?.trim() ?? "" : "";
      const reason = /^[a-z0-9_-]{1,64}$/i.test(rawReason) ? rawReason : "";
      const detail = provider === "tiktok" ? url.searchParams.get("detail")?.trim() ?? "" : "";
      const reasonKey = reason.toLowerCase();
      const message = provider === "tiktok" && status === "error" && reason
        ? (Object.hasOwn(tikTokReasonMessages, reasonKey)
          ? tikTokReasonMessages[reasonKey]
          : detail
            ? `No se pudo conectar TikTok (${reason}): ${detail}`
            : `No se pudo conectar TikTok (${reason}). Comprueba la configuración en TikTok for Developers.`)
        : Object.hasOwn(messages, status)
          ? messages[status]
          : `No se pudo conectar ${platform}. Comprueba la autorización del perfil y vuelve a intentarlo.`;
      setNotice(message);
      url.searchParams.delete(provider);
      url.searchParams.delete("reason");
      url.searchParams.delete("detail");
      window.history.replaceState(window.history.state, "", url);
    }
    return () => { cancelled = true; };
  }, []);

  function brandHintFor(account: SocialAccountSummary): string | null {
    if (activeBrandId) {
      return account.brand_id === null ? "Sin perfil asignado" : null;
    }
    const name = account.brand_id ? brandNameById.get(account.brand_id) : null;
    return name ? `Perfil: ${name}` : "Sin perfil asignado";
  }

  function connectHref(provider: string) {
    const base = `/api/social/${provider}/connect`;
    return activeBrandId ? `${base}?brand=${encodeURIComponent(activeBrandId)}` : base;
  }

  function reconnectHrefFor(provider: string, account: SocialAccountSummary) {
    const base = `/api/social/${provider}/connect`;
    const params = new URLSearchParams();
    const targetBrandId = account.brand_id ?? activeBrandId;
    if (targetBrandId) params.set("brand", targetBrandId);
    params.set("reconnect", "1");
    return `${base}?${params.toString()}`;
  }

  async function disconnectAccount(account: SocialAccountSummary, label: string) {
    const provider = account.platform.toLowerCase();
    const question = `¿Desconectar ${label} de ${account.platform}?`;
    if (!window.confirm(question)) return;
    setDisconnecting(account.id);
    setAccountError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/social/${provider}/disconnect`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId: account.id }),
      });
      const data = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error ?? "No se pudo desconectar la cuenta.");
      setConnections((current) => current && {
        ...current,
        accounts: current.accounts.map((row) => row.id === account.id ? { ...row, status: "desconectada", token_expires_at: null } : row),
      });
      setNotice(`${label} se desconectó de ${account.platform} en Nex.`);
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudo desconectar la cuenta.");
    } finally {
      setDisconnecting(null);
    }
  }

  async function assignBrand(account: SocialAccountSummary, label: string, nextBrandId: string | null) {
    if ((account.brand_id ?? null) === nextBrandId) return;
    setAssigningBrandId(account.id);
    setAccountError(null);
    setNotice(null);
    try {
      const result = await assignSocialAccountBrandFn({ data: { accountId: account.id, brandId: nextBrandId } });
      const refreshedAccounts = await listSocialAccountsFn().catch(() => null);
      if (refreshedAccounts) {
        setConnections(refreshedAccounts);
      } else {
        setConnections((current) => current && {
          ...current,
          accounts: current.accounts.map((row) => row.id === account.id ? { ...row, brand_id: result.brandId } : row),
        });
      }
      await refreshBrands();
      const brandName = result.brandId ? brandNameById.get(result.brandId) : null;
      setNotice(brandName ? `${label} ahora pertenece a «${brandName}».` : `${label} quedó sin perfil asignado.`);
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudo asignar el perfil a la cuenta.");
    } finally {
      setAssigningBrandId(null);
    }
  }

  async function verifyAccount(account: SocialAccountSummary, label: string) {
    setVerifyingId(account.id);
    setAccountError(null);
    setNotice(null);
    setVerifyAlert(null);
    try {
      const updated = await verifySocialAccountFn({ data: { accountId: account.id } });
      setConnections((current) => current && {
        ...current,
        accounts: current.accounts.map((row) => row.id === account.id ? { ...row, ...updated } : row),
      });
      if (updated.status === "conectada" && !updated.last_error) {
        setVerifyAlert({
          ok: true,
          title: "Conexión correcta",
          detail: `${label} (${account.platform}) · ${formatVerifyCheckedAgo(updated.last_checked_at)}`,
        });
      } else {
        setVerifyAlert({
          ok: false,
          title: "Requiere atención",
          detail: updated.last_error ? `${label}: ${updated.last_error}` : `${label} requiere volver a conectar.`,
        });
      }
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudo verificar la cuenta.");
    } finally {
      setVerifyingId(null);
    }
  }

  async function verifyAllAccounts() {
    setVerifyingAll(true);
    setAccountError(null);
    setNotice(null);
    setVerifyAlert(null);
    try {
      const results = await verifySocialAccountsFn({ data: { brandId: activeBrandId ?? null } });
      const byId = new Map(results.map((item) => [item.id, item]));
      setConnections((current) => current && {
        ...current,
        accounts: current.accounts.map((row) => {
          const updated = byId.get(row.id);
          return updated ? { ...row, ...updated } : row;
        }),
      });
      const issues = results.filter((item) => item.status === "requiere_atencion" || item.last_error).length;
      if (results.length === 0) {
        setNotice("No hay cuentas activas para verificar.");
      } else if (issues === 0) {
        setVerifyAlert({
          ok: true,
          title: "Conexión correcta",
          detail: `Se verificaron ${results.length} ${results.length === 1 ? "cuenta" : "cuentas"} ahora mismo.`,
        });
      } else {
        setVerifyAlert({
          ok: false,
          title: "Verificación con avisos",
          detail: `Se revisaron ${results.length} ${results.length === 1 ? "cuenta" : "cuentas"}; ${issues} requieren atención.`,
        });
      }
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudieron verificar las cuentas.");
    } finally {
      setVerifyingAll(false);
    }
  }

  async function toggleInsights(account: SocialAccountSummary) {
    if (openInsightsId === account.id) {
      setOpenInsightsId(null);
      return;
    }
    setOpenInsightsId(account.id);
    setLoadingInsightsId(account.id);
    try {
      const response = await fetch(`/api/social/insights?accountId=${encodeURIComponent(account.id)}`, { cache: "no-store" });
      const data = await response.json().catch(() => null) as SocialInsightsResponse | null;
      setInsightsByAccount((prev) => ({
        ...prev,
        [account.id]: data ?? { ok: false, error: "No se pudieron cargar las analíticas." },
      }));
    } catch {
      setInsightsByAccount((prev) => ({
        ...prev,
        [account.id]: { ok: false, error: "No se pudieron cargar las analíticas." },
      }));
    } finally {
      setLoadingInsightsId((current) => (current === account.id ? null : current));
    }
  }

  return <>
    <section className="page-intro" aria-labelledby="page-title">
      <div>
        <h1 id="page-title">Cuentas</h1>
        <p className="welcome-subtitle">
          {activeBrand
            ? `Cuentas oficiales de Instagram y TikTok aisladas en «${activeBrand.name}».`
            : "Conecta tus cuentas oficiales de Instagram y TikTok y asígnalas a cada perfil."}
        </p>
      </div>
      {connections && (
        <button
          className="quiet-button"
          type="button"
          disabled={busy || !hasVerifiableAccounts}
          onClick={() => void verifyAllAccounts()}
        >
          {verifyingAll ? "Verificando…" : "Verificar todas"}
        </button>
      )}
    </section>
    {verifyAlert && (
      <div className={`account-verify-alert${verifyAlert.ok ? " is-ok" : " is-error"}`} role="status" aria-live="polite">
        <div className="account-verify-alert-icon" aria-hidden="true">
          <Icon>
            {verifyAlert.ok
              ? <path d="M20 6 9 17l-5-5" />
              : <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></>}
          </Icon>
        </div>
        <div className="account-verify-alert-copy">
          <strong>{verifyAlert.title}</strong>
          <span>{verifyAlert.detail}</span>
        </div>
        <button type="button" className="icon-button" aria-label="Cerrar aviso de verificación" onClick={() => setVerifyAlert(null)}>
          <Icon><path d="m6 6 12 12M18 6 6 18" /></Icon>
        </button>
      </div>
    )}
    {notice && <p className="content-feedback" role="status">{notice}</p>}
    {accountError && <p className="content-feedback" role="alert">{accountError}</p>}
    {!connections && !accountError && <SkeletonRows count={2} label="Cargando cuentas conectadas" variant="compact" />}
    {connections && activeBrandId && unassignedConnectedAccounts.length > 0 && (
      <section className="isolation-banner" aria-label="Cuentas sin perfil asignado">
        <div>
          <strong>Cuentas sin perfil asignado</strong>
          <p>Estas cuentas conectadas aún no tienen perfil asignado. Asígnalas a «{activeBrand?.name ?? "este perfil"}» o elige otro perfil para mantenerlas aisladas.</p>
        </div>
        <ul className="account-list">
          {unassignedConnectedAccounts.map((account) => {
            const label = accountLabel(account, unassignedConnectedAccounts);
            return (
              <SocialAccountRow
                key={account.id}
                account={account}
                label={label}
                brandHint="Sin perfil asignado"
                busy={busy}
                verifying={verifyingId === account.id}
                onVerify={() => void verifyAccount(account, label)}
                actions={
                  <button
                    className="primary-button"
                    type="button"
                    disabled={busy}
                    onClick={() => void assignBrand(account, label, activeBrandId)}
                  >
                    Asignar a este perfil
                  </button>
                }
              />
            );
          })}
        </ul>
      </section>
    )}
    {connections && platforms.map((platform) => {
      const provider = platform.toLowerCase();
      const instagram = platform === "Instagram";
      const accounts = profileAccounts.filter((account) => account.platform === platform);
      const endpoint = connectHref(provider);
      const canAddPlatformAccount = activeBrandId === null || accounts.length === 0;
      const action = accounts.length ? "Añadir cuenta" : `Conectar ${platform}`;
      return <section key={platform} aria-label={`Cuentas de ${platform}`}>
        <div className="account-overview">
          <span className="overview-icon"><SocialIcon platform={platform} /></span>
          <div>
            <strong>{platform}</strong>
            <p>{instagram ? "Publica Reels directamente en cuentas profesionales." : "Envía videos a la bandeja para completarlos en TikTok."}</p>
            {!instagram && <p>Modo: bandeja de borradores (terminas la publicación en la app de TikTok).</p>}
            {connections.configured[platform] && canAddPlatformAccount && accounts.length > 0 && (
              <p>
                {instagram
                  ? "Instagram pedirá iniciar sesión de nuevo: entra con el otro perfil profesional."
                  : "Para añadir otro perfil, cierra sesión en tiktok.com o cambia de cuenta en la pantalla de autorización."}
              </p>
            )}
          </div>
          {connections.configured[platform] && canAddPlatformAccount && <a className="primary-button" href={endpoint} aria-label={accounts.length ? `Añadir cuenta de ${platform}` : action}>
            <Icon><path d="M12 5v14M5 12h14" /></Icon><span>{action}</span>
          </a>}
        </div>
        {!connections.configured[platform] && <div className="social-config-note">
          <strong>Configuración pendiente</strong>
          <p>{instagram ? "Configura Instagram Login en Meta Developers para poder añadir perfiles profesionales." : "Configura Login Kit y el permiso de carga de video en TikTok for Developers para poder añadir perfiles."}</p>
        </div>}
        {accounts.length === 0 ? <p className="content-empty">{activeBrand ? `Aún no hay cuentas de ${platform} asignadas a «${activeBrand.name}».` : `Aún no hay cuentas de ${platform} conectadas.`}</p> : <ul className="account-list">
          {accounts.map((account) => {
            const label = accountLabel(account, accounts);
            const connected = account.status === "conectada";
            const expired = instagram && !!account.token_expires_at && Date.parse(account.token_expires_at) <= Date.now();
            const showReconnectInRow = connections.configured[platform] && (!connected || expired)
              && !(account.status === "requiere_atencion" || expired || Boolean(account.last_error));
            const reconnectUrl = reconnectHrefFor(provider, account);
            return <SocialAccountRow
              key={account.id}
              account={account}
              label={label}
              brandHint={brandHintFor(account)}
              busy={busy}
              verifying={verifyingId === account.id}
              loadingInsights={loadingInsightsId === account.id}
              insightsOpen={openInsightsId === account.id}
              insights={insightsByAccount[account.id]}
              reconnectHref={connections.configured[platform] ? reconnectUrl : undefined}
              onVerify={() => void verifyAccount(account, label)}
              onToggleInsights={connected ? () => void toggleInsights(account) : undefined}
              actions={(connected || showReconnectInRow) && <>
                {showReconnectInRow && (
                  <a href={reconnectUrl} className="quiet-button" aria-label={`Volver a conectar ${label} en ${platform}`}>
                    <Icon><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></Icon>
                    <span>Volver a conectar</span>
                  </a>
                )}
                {connected && (
                  <button className="quiet-button account-danger-button" type="button" disabled={busy} onClick={() => void disconnectAccount(account, label)}>
                    <Icon><path d="M18.36 6.64a9 9 0 1 1-12.73 0" /><path d="M12 2v10" /></Icon>
                    <span>{disconnecting === account.id ? "Desconectando…" : `Desconectar ${label}`}</span>
                  </button>
                )}
              </>}
            />;
          })}
        </ul>}
      </section>;
    })}
  </>;
}

export function AccountsPage() {
  return <StudioShell active="cuentas"><AccountsContent /></StudioShell>;
}
