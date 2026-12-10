import { HeadContent, Outlet, Scripts, createRootRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { StudioSessionProvider } from "../components/studio-session";
import { UpdateScreen } from "../components/update-screen";
import { APP_VERSION } from "../lib/version";
import "../styles.css";

export { UpdateScreen };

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
  const [updatingVersion, setUpdatingVersion] = useState<string | null | undefined>(undefined);
  const reloadScheduledRef = useRef(false);

  useEffect(() => {
    document.documentElement.dataset.theme = window.localStorage.getItem("nex-theme") === "light" ? "light" : "dark";
    let cancelled = false;
    let reloadTimer: number | null = null;
    let swCleanup: (() => void) | undefined;

    function triggerUpdate(nextVersion: string | null) {
      if (cancelled || reloadScheduledRef.current) return;
      reloadScheduledRef.current = true;
      setUpdatingVersion(nextVersion);
      reloadTimer = window.setTimeout(() => {
        window.location.reload();
      }, 1800);
    }

    async function checkVersion() {
      if (cancelled || reloadScheduledRef.current) return;
      try {
        const response = await fetch("/api/version", { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json().catch(() => null) as { version?: unknown } | null;
        const serverVersion = typeof payload?.version === "string" ? payload.version.trim() : "";
        if (serverVersion && /^\d+\.\d+\.\d+([.-][0-9a-z.-]+)?$/i.test(serverVersion) && serverVersion !== APP_VERSION) {
          triggerUpdate(serverVersion);
        }
      } catch {
        // Ignora fallos de red transitorios al comprobar actualizaciones.
      }
    }

    try {
      if ("serviceWorker" in navigator) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        const onControllerChange = () => {
          if (hadController) triggerUpdate(null);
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
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
      if (reloadTimer !== null) window.clearTimeout(reloadTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      swCleanup?.();
    };
  }, []);
  return (
    <html lang="es">
      <head>
        <HeadContent />
      </head>
      <body>
        <StudioSessionProvider>
          <Outlet />
        </StudioSessionProvider>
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
