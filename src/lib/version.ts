/**
 * Versión de la aplicación Nex.
 *
 * Regla de versionado:
 * - Base inicial: 0.1.0
 * - Cambio pequeño: +1 en el patch (p. ej. 0.1.0 -> 0.1.1)
 * - Cambio mediano/grande: +10 (una decena) en el patch (p. ej. 0.1.0 -> 0.1.10)
 * - Límite máximo antes de 1.0.0: 0.500.500
 */
export const APP_VERSION = "0.8.6";

export type ReleaseNote = {
  version: string;
  date: string;
  summary: string;
  changes: string[];
};

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: "0.8.6",
    date: "2026-12-11",
    summary: "Biblioteca en tarjetas Stitch, Ficha de recurso en modo lectura, menú de usuario y limpieza de Inicio/Ajustes.",
    changes: [
      "Biblioteca renovada en cuadrícula de tarjetas clicables sin subrayado en hover y cabecera Material reciente consistente en cada filtro.",
      "Ficha de recurso ampliada al doble de ancho con modo lectura por defecto y botón Editar para habilitar cambios.",
      "Menú de usuario clicable en el pie de la barra lateral, selector de Perfil simplificado e iconos SVG en botones de Cuentas.",
      "Eliminadas las secciones redundantes de Perfiles aislados en Inicio y Perfiles de estudio en Ajustes.",
    ],
  },
  {
    version: "0.7.6",
    date: "2026-12-11",
    summary: "Conexión OAuth de Instagram sin force_reauth por defecto para conservar la sesión activa.",
    changes: [
      "Omitido force_reauth en /api/social/instagram/connect salvo cuando se solicita explícitamente ?force_reauth=1.",
      "Actualizados los tests unitarios de Instagram OAuth para validar el comportamiento por defecto y con ?force_reauth=1.",
    ],
  },
  {
    version: "0.7.5",
    date: "2026-12-10",
    summary: "Corrección integral del modo claro en superficie principal, barra lateral, tarjetas y Cuentas.",
    changes: [
      "Sobrescritas todas las variables de superficie y contraste en :root[data-theme=\"light\"] para fondo #f5f7f3, sidebar #ffffff y texto #16241b.",
      "Corregido el pie del sidebar, botones primarios (#1e462d), botones secundarios y tarjetas en Cuentas, Inicio, Biblioteca y Calendario.",
    ],
  },
  {
    version: "0.7.4",
    date: "2026-12-10",
    summary: "Paridad píxel a píxel con Stitch mediante Tailwind v4 @theme y limpieza de CSS legacy.",
    changes: [
      "Definidos tokens @theme de Stitch en src/styles.css y eliminadas reglas legacy de sidebar, botones píldora, tablas y tipografía Georgia.",
      "Sidebar de 228px en #04110b, topbar sticky de 64px con backdrop blur y tarjetas #14221c con números en Newsreader.",
      "Mantenido soporte completo de modo claro (:root[data-theme=\"light\"]) y todas las integraciones de Nex.",
    ],
  },
  {
    version: "0.6.4",
    date: "2026-12-10",
    summary: "Rediseño integral fiel a Stitch en Inicio, Biblioteca, Calendario, Cuentas y barra lateral.",
    changes: [
      "Unificación de tokens raíz (#081610 / #04110b / #101e18 / #14221c / #1f2d26 / #d0e9bd) y tipografías Newsreader, Plus Jakarta Sans y JetBrains Mono.",
      "Inicio con grid editorial 8+4, bloque de canales en vivo y calendario semanal destacado.",
      "Biblioteca con panel inspector lateral Ficha de recurso y Calendario con filtros y Detalle de publicación.",
    ],
  },
  {
    version: "0.5.4",
    date: "2026-12-10",
    summary: "Aviso previo de actualización disponible con opción de aplazar 20 minutos.",
    changes: [
      "Banner flotante de actualización disponible con botones Actualizar y Más tarde (aplazamiento de 20 minutos).",
      "Al confirmar Actualizar se muestra la pantalla 3D y se carga la versión más reciente desplegada.",
    ],
  },
  {
    version: "0.5.3",
    date: "2026-12-10",
    summary: "Diseño fiel a Stitch en Inicio, barra lateral y Cuentas, y reconexión directa de Instagram.",
    changes: [
      "Tipografías Newsreader, Plus Jakarta Sans y JetBrains Mono con superficies #04110b / #101e18 / #14221c / #1f2d26.",
      "Inicio con layout editorial de dos columnas, cifras en Newsreader y celda de Hoy resaltada.",
      "Reconexión de Instagram con reconnect=1 y preservación de perfil sin forzar cierre de sesión.",
    ],
  },
  {
    version: "0.4.3",
    date: "2026-12-10",
    summary: "Alineación visual con Stitch, iconos reales de Instagram y TikTok, y corrección de sesiones al reconectar.",
    changes: [
      "Alineación de paleta verde pino y tipografía (Newsreader / Plus Jakarta Sans) con el sistema de diseño Stitch.",
      "Iconos SVG corregidos para Instagram (sin relleno sólido negro) y TikTok oficial.",
      "Corrección de sesiones multidispositivo/PWA al iniciar sesión y reconectar Instagram sin cerrar sesiones activas.",
    ],
  },
  {
    version: "0.3.3",
    date: "2026-12-10",
    summary: "Selector de perfiles en barra lateral, mejoras de tema claro/oscuro, UX de Cuentas y modal de Biblioteca.",
    changes: [
      "Selector de perfil activo movido debajo del logo Nex en la barra lateral y barra superior más delgada.",
      "Refinamiento visual en modo oscuro y modo claro con selector real de apariencia en Ajustes.",
      "Cuentas con regla de 1 cuenta por plataforma por perfil, botones de acción reales y alertas destacadas de error.",
      "Biblioteca con apertura en ventana modal al hacer clic en cualquier fila de pieza.",
    ],
  },
  {
    version: "0.2.3",
    date: "2026-12-10",
    summary: "Auditoría integral de seguridad y calidad, y pantalla 3D de actualización automática.",
    changes: [
      "Pantalla de carga 3D corporativa cuando entra una nueva versión de Nex en producción.",
      "Endurecimiento de aislamiento por usuario en flujos sociales, OAuth MCP y manejo de errores transitorios.",
      "Corrección de foco accesible en diálogos, limpieza de efectos al cambiar de perfil y validación de enlaces externos.",
    ],
  },
  {
    version: "0.1.3",
    date: "2026-12-08",
    summary: "Asignación correcta de perfil al conectar o reconectar cuentas sociales.",
    changes: [
      "Al conectar o reconectar Instagram o TikTok desde un perfil activo, la cuenta se asigna automáticamente a ese perfil.",
    ],
  },
  {
    version: "0.1.2",
    date: "2026-12-08",
    summary: "Corrección de compatibilidad en Cloudflare Workers para la conexión OAuth de TikTok.",
    changes: [
      "Reemplazado redirect: 'error' por redirect: 'manual' con rechazo explícito de redirecciones en llamadas a TikTok y Buffer.",
    ],
  },
  {
    version: "0.1.1",
    date: "2026-12-08",
    summary: "Historial interactivo de versiones desde la barra lateral.",
    changes: [
      "Al hacer clic en la versión debajo del usuario se abre el resumen y detalle de cada actualización.",
      "Registro estructurado de cambios por versión en Nex.",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-08",
    summary: "Base corporativa con perfiles aislados, login 3D, PWA instalable y conexión oficial.",
    changes: [
      "Login corporativo con escena 3D en Three.js, creación de cuenta multiusuario y recuperación de contraseña.",
      "Centro de control y perfiles de estudio aislados para Biblioteca, Calendario y Cuentas.",
      "Conexión oficial directa con Instagram y TikTok (sin Buffer), verificación de salud y renovación de tokens.",
      "Aplicación instalable como PWA y barra de versión debajo del usuario.",
    ],
  },
];
