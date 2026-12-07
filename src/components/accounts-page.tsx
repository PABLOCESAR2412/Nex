import { useEffect, useMemo, useState } from "react";
import { assignSocialAccountBrandFn } from "../lib/brands";
import { listSocialAccountsFn, type SocialAccountSummary, type SocialPlatform } from "../lib/social";
import { describeHealth, verifySocialAccountFn, verifySocialAccountsFn } from "../lib/social-health";
import { useBrands } from "./brand-context";
import { SkeletonRows } from "./loading-skeletons";
import { Icon, StudioShell } from "./studio-shell";
import { accountLabel, providerLabel, SocialIcon } from "./studio-ui";

function SocialAccountRow({
  account,
  label,
  brandHint,
  brands,
  busy,
  verifying,
  onBrandChange,
  onVerify,
  actions,
}: {
  account: SocialAccountSummary;
  label: string;
  brandHint: string | null;
  brands: Array<{ id: string; name: string }>;
  busy: boolean;
  verifying: boolean;
  onBrandChange: (brandId: string | null) => void;
  onVerify: () => void;
  actions?: React.ReactNode;
}) {
  const instagram = account.platform === "Instagram";
  const viaBuffer = account.provider === "buffer";
  const expired = !viaBuffer && instagram && !!account.token_expires_at && Date.parse(account.token_expires_at) <= Date.now();
  const connected = account.status === "conectada" && !expired;
  const status = account.status === "requiere_atencion"
    ? "Requiere atención"
    : expired
      ? "Autorización vencida"
      : connected
        ? "Conectada"
        : "Desconectada";
  const healthText = describeHealth(account);

  return (
    <li>
      <div className="account-row">
        <div className={`account-social account-social-${account.platform.toLowerCase()}`}>
          <SocialIcon platform={account.platform} />
        </div>
        <div className="account-identity">
          <strong title={label}>{label}</strong>
          <span>{account.platform} · {providerLabel(account)}</span>
          {brandHint && <span className="account-status-muted">{brandHint}</span>}
        </div>
        <div className="account-purpose">{viaBuffer ? "Publicaciones" : instagram ? "Reels" : "Borradores de video"}</div>
        <span className={`account-status${connected ? "" : " account-status-muted"}`}><i />{status}</span>
      </div>
      <div className="account-disconnect-row">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" }}>
          <span>{healthText}</span>
          {viaBuffer && account.status === "requiere_atencion" && (
            <span>Revisa la conexión en Buffer y sincroniza de nuevo.</span>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
          <select
            aria-label={`Marca de ${label}`}
            className="mcp-client-select"
            style={{ width: "auto", minHeight: 30, padding: "0 8px", fontSize: 10 }}
            value={account.brand_id ?? ""}
            disabled={busy}
            onChange={(event) => onBrandChange(event.target.value || null)}
          >
            <option value="">Sin marca</option>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>{brand.name}</option>
            ))}
          </select>
          {account.status !== "desconectada" && (
            <button className="quiet-button" type="button" disabled={busy} onClick={onVerify}>
              {verifying ? "Verificando…" : "Verificar"}
            </button>
          )}
          {actions}
        </div>
      </div>
    </li>
  );
}

function AccountsContent() {
  const { brands, activeBrandId, refreshBrands } = useBrands();
  const [connections, setConnections] = useState<Awaited<ReturnType<typeof listSocialAccountsFn>> | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [syncingBuffer, setSyncingBuffer] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [assigningBrandId, setAssigningBrandId] = useState<string | null>(null);

  const brandNameById = useMemo(
    () => new Map(brands.map((brand) => [brand.id, brand.name])),
    [brands],
  );
  const visibleAccounts = useMemo(() => {
    const all = connections?.accounts ?? [];
    if (!activeBrandId) return all;
    return all.filter((account) => account.brand_id === activeBrandId || account.brand_id === null);
  }, [connections, activeBrandId]);

  const bufferAccounts = visibleAccounts.filter((account) => account.provider === "buffer");
  const platforms: SocialPlatform[] = ["Instagram", "TikTok"];
  const busy = syncingBuffer || disconnecting !== null || verifyingAll || verifyingId !== null || assigningBrandId !== null;
  const hasVerifiableAccounts = visibleAccounts.some((account) => account.status !== "desconectada");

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
      const status = url.searchParams.get(provider) ?? "";
      const message = Object.hasOwn(messages, status) ? messages[status] : `No se pudo conectar ${platform}. Comprueba la autorización del perfil y vuelve a intentarlo.`;
      setNotice(message);
      url.searchParams.delete(provider);
      window.history.replaceState(window.history.state, "", url);
    }
    return () => { cancelled = true; };
  }, []);

  function brandHintFor(account: SocialAccountSummary): string | null {
    if (activeBrandId) {
      return account.brand_id === null ? "Asigna una marca a esta cuenta" : null;
    }
    if (brands.length === 0) return null;
    const name = account.brand_id ? brandNameById.get(account.brand_id) : null;
    return name ? `Marca: ${name}` : "Sin marca";
  }

  function connectHref(provider: string) {
    const base = `/api/social/${provider}/connect`;
    return activeBrandId ? `${base}?brand=${encodeURIComponent(activeBrandId)}` : base;
  }

  async function disconnectAccount(account: SocialAccountSummary, label: string) {
    const viaBuffer = account.provider === "buffer";
    const provider = viaBuffer ? "buffer" : account.platform.toLowerCase();
    const question = viaBuffer ? `¿Desvincular de Nex el canal ${label} de Buffer?` : `¿Desconectar ${label} de ${account.platform}?`;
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
      setNotice(viaBuffer ? `${label} se desvinculó de Nex.` : `${label} se desconectó de ${account.platform} en Nex.`);
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudo desconectar la cuenta.");
    } finally {
      setDisconnecting(null);
    }
  }

  async function syncBuffer() {
    setSyncingBuffer(true);
    setAccountError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/social/buffer/sync", { method: "POST" });
      const data = await response.json().catch(() => null) as { synced?: number; error?: string } | null;
      if (!response.ok || typeof data?.synced !== "number") throw new Error(data?.error ?? "No se pudieron sincronizar los canales de Buffer.");
      try {
        setConnections(await listSocialAccountsFn());
      } catch {
        throw new Error("Se sincronizó Buffer, pero la lista no se pudo cargar. Recarga la página para verla.");
      }
      setNotice(data.synced === 1 ? "Se sincronizó un canal de Buffer." : `Se sincronizaron ${data.synced} canales de Buffer.`);
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudieron sincronizar los canales de Buffer.");
    } finally {
      setSyncingBuffer(false);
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
      setNotice(brandName ? `${label} ahora pertenece a «${brandName}».` : `${label} quedó sin marca.`);
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudo asignar la marca a la cuenta.");
    } finally {
      setAssigningBrandId(null);
    }
  }

  async function verifyAccount(account: SocialAccountSummary, label: string) {
    setVerifyingId(account.id);
    setAccountError(null);
    setNotice(null);
    try {
      const updated = await verifySocialAccountFn({ data: { accountId: account.id } });
      setConnections((current) => current && {
        ...current,
        accounts: current.accounts.map((row) => row.id === account.id ? { ...row, ...updated } : row),
      });
      setNotice(
        updated.status === "conectada" && !updated.last_error
          ? `${label} verificada correctamente.`
          : updated.last_error
            ? `${label}: ${updated.last_error}`
            : `${label} requiere atención.`,
      );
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
      setNotice(
        results.length === 0
          ? "No hay cuentas activas para verificar."
          : issues === 0
            ? `Se verificaron ${results.length} ${results.length === 1 ? "cuenta" : "cuentas"} correctamente.`
            : `Se verificaron ${results.length} ${results.length === 1 ? "cuenta" : "cuentas"}; ${issues} con avisos.`,
      );
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "No se pudieron verificar las cuentas.");
    } finally {
      setVerifyingAll(false);
    }
  }

  return <>
    <section className="page-intro" aria-labelledby="page-title">
      <div>
        <h1 id="page-title">Cuentas</h1>
        <p className="welcome-subtitle">Conecta cada perfil donde quieres compartir tus videos.</p>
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
    {notice && <p className="content-feedback" role="status">{notice}</p>}
    {accountError && <p className="content-feedback" role="alert">{accountError}</p>}
    {!connections && !accountError && <SkeletonRows count={2} label="Cargando cuentas conectadas" variant="compact" />}
    {connections && <section aria-label="Cuentas de Buffer">
      <div className="account-overview">
        <span className="overview-icon"><SocialIcon platform="Buffer" /></span>
        <div>
          <strong>Buffer (vía recomendada)</strong>
          <p>Centraliza Instagram y TikTok sin esperar auditorías individuales de cada plataforma.</p>
        </div>
        {connections.configured.Buffer && <button className="primary-button" type="button" disabled={busy} onClick={() => void syncBuffer()}>
          {syncingBuffer ? "Sincronizando…" : "Sincronizar canales"}
        </button>}
      </div>
      {!connections.configured.Buffer && <div className="social-config-note">
        <strong>Configuración pendiente</strong>
        <p>Configura el acceso de Nex a Buffer para sincronizar tus canales.</p>
      </div>}
      {bufferAccounts.length === 0
        ? connections.configured.Buffer && <p className="content-empty">Añade tus perfiles en Buffer y pulsa Sincronizar canales para importarlos a Nex.</p>
        : <ul className="account-list">
          {bufferAccounts.map((account) => {
            const label = accountLabel(account, bufferAccounts);
            return <SocialAccountRow
              key={account.id}
              account={account}
              label={label}
              brandHint={brandHintFor(account)}
              brands={brands}
              busy={busy}
              verifying={verifyingId === account.id}
              onBrandChange={(brandId) => void assignBrand(account, label, brandId)}
              onVerify={() => void verifyAccount(account, label)}
              actions={account.status !== "desconectada" && (
                <button className="quiet-button" type="button" disabled={busy} onClick={() => void disconnectAccount(account, label)}>
                  {disconnecting === account.id ? "Desvinculando…" : `Desvincular ${label}`}
                </button>
              )}
            />;
          })}
        </ul>}
    </section>}
    {connections && platforms.map((platform) => {
      const provider = platform.toLowerCase();
      const instagram = platform === "Instagram";
      const accounts = visibleAccounts.filter((account) => account.provider === "nex" && account.platform === platform);
      const endpoint = connectHref(provider);
      const action = accounts.length ? "Añadir cuenta" : `Conectar ${platform}`;
      return <section key={platform} aria-label={`Cuentas de ${platform}`}>
        <div className="account-overview">
          <span className="overview-icon"><SocialIcon platform={platform} /></span>
          <div>
            <strong>{platform}</strong>
            <p>{instagram ? "Publica Reels en cuentas profesionales." : "Envía videos a la bandeja para completarlos en TikTok."}</p>
            {!instagram && <p>Modo: bandeja de borradores (terminas la publicación en la app de TikTok).</p>}
            {connections.configured[platform] && accounts.length > 0 && (
              <p>
                {instagram
                  ? "Instagram pedirá iniciar sesión de nuevo: entra con el otro perfil profesional."
                  : "Para añadir otro perfil, cierra sesión en tiktok.com o cambia de cuenta en la pantalla de autorización."}
              </p>
            )}
          </div>
          {connections.configured[platform] && <a className="primary-button" href={endpoint} aria-label={accounts.length ? `Añadir cuenta de ${platform}` : action}>
            <Icon><path d="M12 5v14M5 12h14" /></Icon><span>{action}</span>
          </a>}
        </div>
        {!connections.configured[platform] && <div className="social-config-note">
          <strong>Configuración pendiente</strong>
          <p>{instagram ? "Configura Instagram Login en Meta Developers para poder añadir perfiles profesionales." : "Configura Login Kit y el permiso de carga de video en TikTok for Developers para poder añadir perfiles."}</p>
        </div>}
        {accounts.length === 0 ? <p className="content-empty">Aún no hay cuentas de {platform} conectadas.</p> : <ul className="account-list">
          {accounts.map((account) => {
            const label = accountLabel(account, accounts);
            const connected = account.status === "conectada";
            const expired = instagram && !!account.token_expires_at && Date.parse(account.token_expires_at) <= Date.now();
            return <SocialAccountRow
              key={account.id}
              account={account}
              label={label}
              brandHint={brandHintFor(account)}
              brands={brands}
              busy={busy}
              verifying={verifyingId === account.id}
              onBrandChange={(brandId) => void assignBrand(account, label, brandId)}
              onVerify={() => void verifyAccount(account, label)}
              actions={(connected || connections.configured[platform]) && <>
                {connections.configured[platform] && (!connected || expired) && (
                  <a href={endpoint} className="quiet-button" aria-label={`Volver a conectar ${label} en ${platform}`}>Volver a conectar</a>
                )}
                {connected && (
                  <button className="quiet-button" type="button" disabled={busy} onClick={() => void disconnectAccount(account, label)}>
                    {disconnecting === account.id ? "Desconectando…" : `Desconectar ${label}`}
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
