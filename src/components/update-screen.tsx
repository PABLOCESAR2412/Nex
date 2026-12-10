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
