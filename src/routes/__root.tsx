import { HeadContent, Outlet, Scripts, createRootRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { StudioSessionProvider } from "../components/studio-session";
import "../styles.css";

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
  useEffect(() => {
    document.documentElement.dataset.theme = window.localStorage.getItem("nex-theme") === "light" ? "light" : "dark";
    try {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      }
    } catch {
      // Ignora navegadores o entornos de prueba sin Service Worker disponible.
    }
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
      { rel: "icon", href: "/assets/nex-mark.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/assets/apple-touch-icon.png" },
    ],
  }),
  component: RootDocument,
  notFoundComponent: NotFound,
  errorComponent: RootError,
});
