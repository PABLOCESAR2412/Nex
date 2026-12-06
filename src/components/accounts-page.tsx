import { useEffect, useState } from "react";
import { Icon, PageIntro, StudioShell } from "./studio-shell";
import { SkeletonRows } from "./loading-skeletons";
import { accountLabel, providerLabel, SocialIcon } from "./studio-ui";
import { listSocialAccountsFn, type SocialAccountSummary, type SocialPlatform } from "../lib/social";

function SocialAccountRow({ account, label, actions }: {
  account: SocialAccountSummary;
  label: string;
  actions?: React.ReactNode;
}) {
  const instagram = account.platform === "Instagram";
  const viaBuffer = account.provider === "buffer";
  const expired = !viaBuffer && instagram && !!account.token_expires_at && Date.parse(account.token_expires_at) <= Date.now();
  const connected = account.status === "conectada" && !expired;
  const status = account.status === "requiere_atencion" ? "Requiere atención" : expired ? "Autorización vencida" : connected ? "Conectada" : "Desconectada";
  return <li>
    <div className="account-row">
      <div className={`account-social account-social-${account.platform.toLowerCase()}`}><SocialIcon platform={account.platform} /></div>
      <div className="account-identity">
        <strong title={label}>{label}</strong>
        <span>{account.platform} · {providerLabel(account)}</span>
      </div>
      <div className="account-purpose">{viaBuffer ? "Publicaciones" : instagram ? "Reels" : "Borradores de video"}</div>
      <span className={`account-status${connected ? "" : " account-status-muted"}`}><i />{status}</span>
    </div>
    {actions && <div className="account-disconnect-row">{actions}</div>}
  </li>;
}

export function AccountsPage() {
  const [connections, setConnections] = useState<Awaited<ReturnType<typeof listSocialAccountsFn>> | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [syncingBuffer, setSyncingBuffer] = useState(false);
  const bufferAccounts = connections?.accounts.filter((account) => account.provider === "buffer") ?? [];
  const platforms: SocialPlatform[] = ["Instagram", "TikTok"];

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

  return <StudioShell active="cuentas">
    <PageIntro title="Cuentas" subtitle="Conecta cada perfil donde quieres compartir tus videos." />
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
        {connections.configured.Buffer && <button className="primary-button" type="button" disabled={syncingBuffer || disconnecting !== null} onClick={() => void syncBuffer()}>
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
            return <SocialAccountRow key={account.id} account={account} label={label} actions={account.status !== "desconectada" && <>
              {account.status === "requiere_atencion" && <span>Revisa la conexión en Buffer y sincroniza de nuevo.</span>}
              <button className="quiet-button" type="button" disabled={syncingBuffer || disconnecting !== null} onClick={() => void disconnectAccount(account, label)}>
                {disconnecting === account.id ? "Desvinculando…" : `Desvincular ${label}`}
              </button>
            </>} />;
          })}
        </ul>}
    </section>}
    {connections && platforms.map((platform) => {
      const provider = platform.toLowerCase();
      const instagram = platform === "Instagram";
      const accounts = connections.accounts.filter((account) => account.provider === "nex" && account.platform === platform);
      const endpoint = `/api/social/${provider}/connect`;
      const action = accounts.length ? "Añadir cuenta" : `Conectar ${platform}`;
      return <section key={platform} aria-label={`Cuentas de ${platform}`}>
        <div className="account-overview">
          <span className="overview-icon"><SocialIcon platform={platform} /></span>
          <div>
            <strong>{platform}</strong>
            <p>{instagram ? "Publica Reels en cuentas profesionales." : "Envía videos a la bandeja para completarlos en TikTok."}</p>
            {connections.configured[platform] && accounts.length > 0 && <p>Para añadir otro perfil, cambia de cuenta en {platform} y pulsa Añadir cuenta.</p>}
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
            return <SocialAccountRow key={account.id} account={account} label={label} actions={(connected || connections.configured[platform]) && <>
                {connections.configured[platform] && (!connected || expired) && <a href={endpoint} className="quiet-button" aria-label={`Volver a conectar ${label} en ${platform}`}>Volver a conectar</a>}
                {connected && <button className="quiet-button" type="button" disabled={disconnecting !== null || syncingBuffer} onClick={() => void disconnectAccount(account, label)}>{disconnecting === account.id ? "Desconectando…" : `Desconectar ${label}`}</button>}
              </>} />;
          })}
        </ul>}
      </section>;
    })}
  </StudioShell>;
}
