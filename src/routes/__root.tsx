import { HeadContent, Outlet, Scripts, createRootRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { StudioSessionProvider } from "../components/studio-session";
import { UpdatePromptBanner, UpdateScreen } from "../components/update-screen";
import { APP_VERSION } from "../lib/version";
import "../styles.css";

export { UpdatePromptBanner, UpdateScreen };

const UPDATE_SNOOZE_KEY = "nex-update-snooze-until";
const UPDATE_SNOOZE_MS = 20 * 60_000;

function readSnoozeUntil(): number {
  try {
    const raw = window.localStorage.getItem(UPDATE_SNOOZE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function NotFound() {
  return (
    <main className="not-found">
      <h1>404</h1>
      <p>Esta vista no existe en Nex.</p>
      <Link to="/">Volver al inicio</Link>
    </main>
  );
}

function RootError({ error }: ErrorComponentProps) {
  return (
    <main className="root-error">
      <h1>Algo salió mal</h1>
      <p>{error instanceof Error ? error.message : String(error)}</p>
      <Link to="/">Volver al inicio</Link>
    </main>
  );
}

function RootDocument() {
  const [availableVersion, setAvailableVersion] = useState<string | null | undefined>(undefined);
  const [promptVisible, setPromptVisible] = useState(false);
  const [updatingVersion, setUpdatingVersion] = useState<string | null | undefined>(undefined);
  const reloadScheduledRef = useRef(false);
  const reloadTimerRef = useRef<number | null>(null);
  const snoozeTimerRef = useRef<number | null>(null);
  const checkVersionRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("nex-theme") === "light" ? "light" : "dark";
    const savedPalette = window.localStorage.getItem("nex-palette") || (savedTheme === "light" ? "botanical-light" : "stitch-dark");
    document.documentElement.dataset.theme = savedTheme;
    document.documentElement.dataset.palette = savedPalette;
    let cancelled = false;
    let swCleanup: (() => void) | undefined;

    function notifyUpdateAvailable(nextVersion: string | null) {
      if (cancelled || reloadScheduledRef.current) return;
      setAvailableVersion((prev) => nextVersion ?? prev ?? null);
      if (Date.now() >= readSnoozeUntil()) {
        setPromptVisible(true);
      }
    }

    async function checkVersion() {
      if (cancelled || reloadScheduledRef.current) return;
      try {
        const response = await fetch("/api/version", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json().catch(() => null) as { version?: unknown } | null;
        const serverVersion = typeof payload?.version === "string" ? payload.version.trim() : "";
        if (serverVersion && /^\d+\.\d+\.\d+([.-][0-9a-z.-]+)?$/i.test(serverVersion) && serverVersion !== APP_VERSION) {
          notifyUpdateAvailable(serverVersion);
        }
      } catch {
        // Ignora fallos de red transitorios al comprobar actualizaciones.
      }
    }

    checkVersionRef.current = checkVersion;

    try {
      if ("serviceWorker" in navigator) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        const onControllerChange = () => {
          if (hadController) notifyUpdateAvailable(null);
        };
        navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
        navigator.serviceWorker.register("/sw.js").catch(() => undefined);
        swCleanup = () => {
          navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
        };
      }
    } catch {
      // Ignora navegadores o entornos de prueba sin Service Worker disponible.
    }

    const initialTimer = window.setTimeout(() => {
      void checkVersion();
    }, 1500);
    const intervalId = window.setInterval(() => {
      void checkVersion();
    }, 60_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      checkVersionRef.current = null;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      if (reloadTimerRef.current !== null) window.clearTimeout(reloadTimerRef.current);
      if (snoozeTimerRef.current !== null) window.clearTimeout(snoozeTimerRef.current);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      swCleanup?.();
    };
  }, []);

  function handleApplyUpdate() {
    if (reloadScheduledRef.current) return;
    reloadScheduledRef.current = true;
    try {
      window.localStorage.removeItem(UPDATE_SNOOZE_KEY);
    } catch {}
    if (snoozeTimerRef.current !== null) {
      window.clearTimeout(snoozeTimerRef.current);
      snoozeTimerRef.current = null;
    }
    setPromptVisible(false);
    setUpdatingVersion(availableVersion ?? null);
    reloadTimerRef.current = window.setTimeout(() => {
      window.location.reload();
    }, 1800);
  }

  function handleSnoozeUpdate() {
    setPromptVisible(false);
    try {
      window.localStorage.setItem(UPDATE_SNOOZE_KEY, String(Date.now() + UPDATE_SNOOZE_MS));
    } catch {}
    if (snoozeTimerRef.current !== null) {
      window.clearTimeout(snoozeTimerRef.current);
    }
    snoozeTimerRef.current = window.setTimeout(() => {
      snoozeTimerRef.current = null;
      void checkVersionRef.current?.();
    }, UPDATE_SNOOZE_MS);
  }

  return (
    <html lang="es">
      <head>
        <HeadContent />
      </head>
      <body>
        <StudioSessionProvider>
          <Outlet />
        </StudioSessionProvider>
        {promptVisible && updatingVersion === undefined && (
          <UpdatePromptBanner
            latestVersion={availableVersion ?? null}
            onUpdate={handleApplyUpdate}
            onLater={handleSnoozeUpdate}
          />
        )}
        {updatingVersion !== undefined && <UpdateScreen nextVersion={updatingVersion} />}
        <Scripts />
      </body>
    </html>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#101a14" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Nex" },
      {
        name: "description",
        content: "Nex, el espacio para organizar piezas, videos y publicaciones.",
      },
      { title: "Nex — Tu estudio de contenido" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "icon", href: "/assets/nex-mark.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/assets/apple-touch-icon.png" },
    ],
  }),
  component: RootDocument,
  notFoundComponent: NotFound,
  errorComponent: RootError,
});
