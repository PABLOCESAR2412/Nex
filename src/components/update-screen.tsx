export function UpdateScreen({ nextVersion }: { nextVersion?: string | null }) {
  return (
    <div className="update-overlay" role="status" aria-live="polite" aria-label="Actualizando Nex">
      <div className="update-card">
        <div className="update-3d-stage" aria-hidden="true">
          <div className="update-3d-glow" />
          <div className="update-3d-ring update-3d-ring-outer" />
          <div className="update-3d-ring update-3d-ring-mid" />
          <div className="update-3d-ring update-3d-ring-inner" />
          <div className="update-3d-core">
            <svg className="brand-mark update-core-mark" viewBox="0 0 40 40" aria-hidden="true">
              <path d="M9 30 30 9M11 10l19 20M8 20h24" />
              <circle cx="9" cy="30" r="2.2" />
              <circle cx="30" cy="9" r="2.2" />
              <circle cx="30" cy="30" r="2.2" />
            </svg>
          </div>
        </div>

        <div className="update-brand">
          <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
            <path d="M9 30 30 9M11 10l19 20M8 20h24" />
            <circle cx="9" cy="30" r="2.2" />
            <circle cx="30" cy="9" r="2.2" />
            <circle cx="30" cy="30" r="2.2" />
          </svg>
          <span>Nex</span>
        </div>

        <p className="update-title">Actualizando…</p>
        <p className="update-subtitle">
          {nextVersion ? `Aplicando la versión v${nextVersion}` : "Preparando la nueva versión de tu estudio"}
        </p>
      </div>
    </div>
  );
}

export function UpdatePromptBanner({
  latestVersion,
  onUpdate,
  onLater,
}: {
  latestVersion?: string | null;
  onUpdate: () => void;
  onLater: () => void;
}) {
  return (
    <aside className="update-prompt-banner" role="region" aria-label="Actualización disponible">
      <div className="update-prompt-header">
        <span className="update-prompt-badge">
          <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden="true">
            <path d="M9 30 30 9M11 10l19 20M8 20h24" />
            <circle cx="9" cy="30" r="2.2" />
            <circle cx="30" cy="9" r="2.2" />
            <circle cx="30" cy="30" r="2.2" />
          </svg>
          <span>Nex</span>
        </span>
        {latestVersion && <span className="update-prompt-version">v{latestVersion}</span>}
      </div>
      <h2 className="update-prompt-title">Hay una actualización disponible</h2>
      <p className="update-prompt-copy">
        {latestVersion
          ? `La versión v${latestVersion} ya está lista. Se aplicará la más reciente al actualizar.`
          : "Hay una versión más reciente lista para aplicar."}
      </p>
      <div className="update-prompt-actions">
        <button type="button" className="primary-button" onClick={onUpdate}>
          Actualizar
        </button>
        <button type="button" className="quiet-button" onClick={onLater}>
          Más tarde
        </button>
      </div>
    </aside>
  );
}
