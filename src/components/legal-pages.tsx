import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

const EFFECTIVE_DATE = "2026-12-07";
const SERVICE_DOMAIN = "https://nex.pctg.workers.dev";
const CONTACT_EMAIL = "pablocesar.t.g@gmail.com";

function LegalLayout({
  title,
  subtitle,
  active,
  children,
}: {
  title: string;
  subtitle: string;
  active: "privacidad" | "terminos";
  children: ReactNode;
}) {
  return (
    <main className="auth-page">
      <article className="auth-card legal-card">
        <header className="legal-header">
          <div className="legal-brand">
            <Link to="/" className="brand">
              <img src="/assets/nex-mark.svg" alt="" className="brand-mark" width={26} height={26} />
              <span>Nex</span>
            </Link>
            <span className="legal-date">Vigente desde {EFFECTIVE_DATE}</span>
          </div>
          <h1>{title}</h1>
          <p className="auth-subtitle">{subtitle}</p>
        </header>

        <div className="legal-body">{children}</div>

        <nav className="legal-nav" aria-label="Navegación legal">
          <Link
            to="/privacidad"
            className="quiet-button"
            aria-current={active === "privacidad" ? "page" : undefined}
          >
            Política de Privacidad
          </Link>
          <Link
            to="/terminos"
            className="quiet-button"
            aria-current={active === "terminos" ? "page" : undefined}
          >
            Términos del Servicio
          </Link>
          <Link to="/login" className="quiet-button">
            Iniciar sesión
          </Link>
          <Link to="/" className="quiet-button">
            Ir al estudio
          </Link>
        </nav>
      </article>
    </main>
  );
}

export function PrivacyPolicyPage() {
  return (
    <LegalLayout
      title="Política de Privacidad"
      subtitle={`Cómo Nex (${SERVICE_DOMAIN}) protege y trata la información de tu estudio.`}
      active="privacidad"
    >
      <section className="legal-section">
        <h2>1. Información que almacena Nex</h2>
        <p>
          Para ofrecer un estudio privado de producción y programación de contenido en{" "}
          <strong>{SERVICE_DOMAIN}</strong>, Nex guarda únicamente los datos necesarios para operar tu cuenta:
        </p>
        <ul>
          <li>
            <strong>Cuenta de usuario:</strong> nombre, correo electrónico, credenciales protegidas y sesiones activas.
          </li>
          <li>
            <strong>Contenido privado del estudio:</strong> piezas editoriales, guiones, descripciones, metadatos y
            archivos de video o imagen almacenados de forma privada en Cloudflare D1 y Cloudflare R2.
          </li>
          <li>
            <strong>Tokens de conexión OAuth:</strong> credenciales de acceso para Instagram, TikTok y Buffer
            cifradas en reposo mediante <strong>AES-GCM</strong>.
          </li>
          <li>
            <strong>Registros de publicación:</strong> historial de envíos, estados de procesamiento, identificadores
            devueltos por cada plataforma y posibles errores para su diagnóstico.
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2>2. Uso exclusivo de los datos</h2>
        <p>
          Toda la información recopilada se utiliza exclusivamente para gestionar tu biblioteca de contenido, preparar
          piezas y enviar publicaciones que hayas autorizado de forma explícita hacia las cuentas conectadas.
        </p>
        <p>
          En el caso de <strong>TikTok</strong>, Nex utiliza <em>TikTok Login Kit</em> para autenticar la cuenta
          autorizada y la <em>Content Posting API</em> en modo <em>Upload to inbox</em>, enviando el video al buzón de
          borradores de tu cuenta de TikTok para que completes o confirmes la publicación directamente en la aplicación.
        </p>
      </section>

      <section className="legal-section">
        <h2>3. No venta ni cesión a terceros</h2>
        <p>
          Nex no vende, alquila ni comparte tus datos personales, archivos o tokens con terceros ajenos a la prestación
          del servicio. Los datos solo se transmiten a los proveedores externos que tú conectes expresamente (Instagram,
          TikTok o Buffer) y a la infraestructura de alojamiento y almacenamiento en Cloudflare necesaria para ejecutar
          la aplicación.
        </p>
      </section>

      <section className="legal-section">
        <h2>4. Revocación de acceso y eliminación de datos</h2>
        <p>
          Puedes desconectar cualquier cuenta vinculada y revocar sus tokens en todo momento desde la sección{" "}
          <strong>Cuentas</strong> dentro de Nex, así como revocar permisos directamente desde la configuración de
          seguridad de TikTok, Instagram o Buffer.
        </p>
        <p>
          Si deseas solicitar la eliminación completa de tu cuenta, piezas almacenadas o registros asociados, escribe a{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>
      </section>
    </LegalLayout>
  );
}

export function TermsOfServicePage() {
  return (
    <LegalLayout
      title="Términos del Servicio"
      subtitle={`Condiciones de uso del estudio de contenido Nex (${SERVICE_DOMAIN}).`}
      active="terminos"
    >
      <section className="legal-section">
        <h2>1. Objeto y uso autorizado</h2>
        <p>
          <strong>Nex</strong> es un estudio privado de organización, producción y envío de contenido disponible en{" "}
          <strong>{SERVICE_DOMAIN}</strong>. El acceso está destinado únicamente a usuarios autorizados para administrar
          sus propias marcas, piezas, guiones, videos y cuentas sociales vinculadas.
        </p>
      </section>

      <section className="legal-section">
        <h2>2. Responsabilidad sobre el contenido</h2>
        <p>
          Conservas la titularidad y responsabilidad íntegra sobre todos los textos, guiones, imágenes, audios y videos
          que subas, almacenes o envíes a través de Nex hacia plataformas externas como TikTok, Instagram o Buffer. Al
          utilizar el servicio declaras contar con los derechos, licencias y autorizaciones necesarias para su difusión.
        </p>
      </section>

      <section className="legal-section">
        <h2>3. Cumplimiento de plataformas externas</h2>
        <p>
          Al conectar cuentas de <strong>TikTok</strong>, <strong>Instagram</strong> o <strong>Buffer</strong>, te
          comprometes a cumplir con los términos del servicio, políticas de privacidad y normas comunitarias de cada
          plataforma. Nex actúa únicamente como herramienta técnica intermediaria bajo tu autorización expresa y no
          garantiza la aprobación ni permanencia de publicaciones en redes externas.
        </p>
      </section>

      <section className="legal-section">
        <h2>4. Disponibilidad y modificaciones del servicio</h2>
        <p>
          Nex se ofrece según disponibilidad operativa. Aunque se aplican medidas razonables de seguridad y
          continuidad, el funcionamiento de las integraciones depende también de las APIs y límites técnicos de terceros
          (Cloudflare, TikTok, Meta/Instagram y Buffer), por lo que el servicio puede experimentar mantenimientos o
          interrupciones temporales sin responsabilidad por daños indirectos.
        </p>
      </section>

      <section className="legal-section">
        <h2>5. Contacto</h2>
        <p>
          Para dudas sobre estos términos, soporte o solicitudes relacionadas con tu cuenta, puedes escribir a{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>
      </section>
    </LegalLayout>
  );
}
