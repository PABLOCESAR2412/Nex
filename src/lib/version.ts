/**
 * Versión de la aplicación Nex.
 *
 * Regla de versionado:
 * - Base inicial: 0.1.0
 * - Cambio pequeño: +1 en el patch (p. ej. 0.1.0 -> 0.1.1)
 * - Cambio mediano/grande: +10 (una decena) en el patch (p. ej. 0.1.0 -> 0.1.10)
 * - Límite máximo antes de 1.0.0: 0.500.500
 */
export const APP_VERSION = "0.18.10";

export type ReleaseChangeType = "Feature" | "Bug" | "Fix" | "UI";
export type ReleaseComplexity = "Baja" | "Media" | "Alta";

export type ReleaseChange = {
  type: ReleaseChangeType;
  complexity: ReleaseComplexity;
  text: string;
};

export type ReleaseNote = {
  version: string;
  date: string;
  summary: string;
  changes: ReleaseChange[];
};

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    version: "0.18.10",
    date: "2026-12-14",
    summary: "Cambio de tema instantáneo sin desfase visual en botones y tarjetas.",
    changes: [
      { type: "Fix", complexity: "Baja", text: "Sincronización instantánea de transiciones al alternar tema oscuro/claro o paletas para evitar retraso en botones como Perfil de usuario." },
    ],
  },
  {
    version: "0.18.9",
    date: "2026-12-14",
    summary: "Modal Nueva pieza con asistente Gemini, Cuentas en una línea con avatar, y limpieza visual de Calendario, Usuarios y Perfil.",
    changes: [
      { type: "Feature", complexity: "Alta", text: "Conexión cifrada con Google Gemini (gemini-3.5-flash-lite por defecto) en Ajustes, modal Añadir pieza en Biblioteca, Ficha de recurso y MCP (enrich_content_with_ai)." },
      { type: "UI", complexity: "Media", text: "Reorganizada la vista Cuentas en una sola línea con avatar de cuenta, icono de plataforma ampliado y alerta estilizada Conexión correcta al verificar." },
      { type: "Fix", complexity: "Media", text: "Corregidos espacios y divisores en encabezado de Calendario, contador de Usuarios registrados, Perfil de usuario y tarjetas de Esta semana." },
    ],
  },
  {
    version: "0.17.9",
    date: "2026-12-13",
    summary: "Contenedor #nex-portal-root dedicado para modales de video sin colisión de DOM.",
    changes: [
      { type: "Fix", complexity: "Baja", text: "Montaje de VideoPlayerModal en #nex-portal-root dentro de .app-shell para evitar conflictos de portal con document.body." },
    ],
  },
  {
    version: "0.17.8",
    date: "2026-12-13",
    summary: "Reproductor modal en portal sobre toda la app, Range/HEAD en R2 y ficha limpia sin video embebido.",
    changes: [
      { type: "UI", complexity: "Baja", text: "Eliminado el video embebido en Ficha de recurso manteniendo los botones Reproducir en grande y Descargar video." },
      { type: "Fix", complexity: "Baja", text: "Renderizado de VideoPlayerModal vía createPortal(document.body) cubriendo la topbar y con contraste claro #d6e6dc en modo claro." },
      { type: "Fix", complexity: "Media", text: "Soporte Range/HEAD y cache-control fluido en /api/content/:id/asset para reproducción MP4 en Chrome." },
    ],
  },
  {
    version: "0.17.7",
    date: "2026-12-13",
    summary: "Previsualización real de video, reproductor modal y descarga directa en Biblioteca.",
    changes: [
      { type: "UI", complexity: "Media", text: "Previsualización de video en tarjetas de Biblioteca y reproductor embebido en la Ficha de recurso." },
      { type: "Feature", complexity: "Media", text: "Botones Reproducir en grande (modal z-index 220) y Descargar video con descarga directa desde R2." },
      { type: "Fix", complexity: "Baja", text: "Alineación horizontal y altura uniforme en los botones de Publicar y programar." },
    ],
  },
  {
    version: "0.16.7",
    date: "2026-12-13",
    summary: "Nueva herramienta MCP update_content para editar textos de piezas existentes.",
    changes: [
      { type: "Feature", complexity: "Baja", text: "Añadida herramienta MCP update_content (scope nex:write) para actualizar title, description, script y channels en piezas del usuario." },
      { type: "Feature", complexity: "Baja", text: "Registradas las ediciones de texto por MCP en activity_logs (MCP_CONTENT_UPDATE)." },
    ],
  },
  {
    version: "0.16.6",
    date: "2026-12-13",
    summary: "Panel directo Publicar y programar en la Ficha de recurso de Biblioteca.",
    changes: [
      { type: "UI", complexity: "Media", text: "Añadido panel Publicar y programar en modo lectura de la Ficha de recurso con subida de video, aprobación directa, selector de cuenta, fecha/hora y envío inmediato." },
    ],
  },
  {
    version: "0.15.6",
    date: "2026-12-13",
    summary: "Subida directa de videos MP4/MOV por MCP sin base64 mediante URL PUT de un solo uso.",
    changes: [
      { type: "Feature", complexity: "Media", text: "Nueva herramienta MCP create_video_upload_url que genera un enlace temporal de 15 minutos con comandos curl y PowerShell listos para terminal." },
      { type: "Feature", complexity: "Media", text: "Nuevo endpoint PUT /api/mcp/upload/:token con consumo atómico de un solo uso, subida directa en streaming a R2 y registro en activity_logs." },
    ],
  },
  {
    version: "0.14.6",
    date: "2026-12-13",
    summary: "Transición uniforme de opacidad entre vistas y aislamiento estricto por perfil en MCP.",
    changes: [
      { type: "UI", complexity: "Baja", text: "Unificada la transición de cambio de vista (fade-out/fade-in en su sitio sin escala ni desplazamiento) en todas las pantallas de StudioShell." },
      { type: "Fix", complexity: "Alta", text: "Aislamiento estricto por perfil (brand_id) en publicación y programación desde MCP." },
    ],
  },
  {
    version: "0.13.6",
    date: "2026-12-13",
    summary: "Etiquetas de origen MCP en Biblioteca y transiciones limpias sin rebotes.",
    changes: [
      { type: "Feature", complexity: "Alta", text: "Etiquetado automático de contenido creado vía MCP (source_kind y source_client) visible en tarjetas y ficha de Biblioteca." },
      { type: "UI", complexity: "Media", text: "Eliminadas animaciones direccionales y desplazamientos en filtros y vistas de Biblioteca." },
    ],
  },
  {
    version: "0.12.6",
    date: "2026-12-13",
    summary: "Panel de analíticas e interacciones de Instagram y TikTok en Cuentas.",
    changes: [
      { type: "Feature", complexity: "Alta", text: "Integrado GET /api/social/insights con métricas y publicaciones recientes de Instagram y TikTok." },
      { type: "UI", complexity: "Media", text: "Botón Ver analíticas, panel de métricas/posts y aviso de reconexión en /cuentas." },
    ],
  },
  {
    version: "0.11.6",
    date: "2026-12-12",
    summary: "Progreso paso a paso de entrega, reintento directo en errores y progreso de subida a R2.",
    changes: [
      { type: "Feature", complexity: "Media", text: "Añadido tracker de 4 pasos (Archivo en R2, Aprobación y cuenta, Programación, Entrega en red) en Ficha de recurso y Detalle de publicación." },
      { type: "Feature", complexity: "Media", text: "Añadido botón directo Reintentar envío cuando una pieza falla o requiere revisión." },
      { type: "UI", complexity: "Baja", text: "Mejorada la tarjeta de progreso al subir archivos a R2 con porcentaje tabular." },
    ],
  },
  {
    version: "0.10.6",
    date: "2026-12-12",
    summary: "Ajustes reestructurado con 6 paletas en vivo, registro de Acciones, seguridad en Cuenta y mejoras de Calendario.",
    changes: [
      { type: "Feature", complexity: "Alta", text: "Reestructurado /ajustes en 4 pestañas: Ajustes de la aplicación (Perfiles + Conexiones de aplicaciones), Apariencia (6 paletas en vivo), Usuarios registrados y Acciones." },
      { type: "Feature", complexity: "Media", text: "Movidos Cambiar contraseña y Códigos de recuperación a /cuenta." },
      { type: "UI", complexity: "Media", text: "Centrado del botón de tema, selector de perfil tipo etiqueta en Cuentas en la misma línea y filtros de Calendario alineados junto al mes." },
      { type: "Fix", complexity: "Baja", text: "Corregido espaciado de la tabla de Usuarios registrados y eliminada la nota redundante de Calendario." },
    ],
  },
  {
    version: "0.9.6",
    date: "2026-12-11",
    summary: "Separación de Cuenta y Ajustes con pestañas, mejoras de Biblioteca, modales sobre topbar y changelog estructurado.",
    changes: [
      { type: "Feature", complexity: "Media", text: "Nueva vista /cuenta separada para datos de sesión e identidad y /ajustes organizado en 5 pestañas navegables." },
      { type: "UI", complexity: "Media", text: "Alineación de Ficha de recurso al 100% de ancho, badge GUION legible en modo claro y altura uniforme (36px) en la barra superior." },
      { type: "Fix", complexity: "Baja", text: "Elevado z-index de modales por encima de la barra superior, menú de usuario con Ajustes/Cuenta/Cerrar sesión y versiones contraídas por defecto." },
      { type: "UI", complexity: "Baja", text: "Scrollbars discretos adaptados al tema y eliminación de scroll vacío en Inicio." },
    ],
  },
  {
    version: "0.8.6",
    date: "2026-12-11",
    summary: "Biblioteca en tarjetas Stitch, Ficha de recurso en modo lectura, menú de usuario y limpieza de Inicio/Ajustes.",
    changes: [
      { type: "UI", complexity: "Alta", text: "Biblioteca renovada en cuadrícula de tarjetas clicables sin subrayado en hover y cabecera Material reciente consistente en cada filtro." },
      { type: "Feature", complexity: "Media", text: "Ficha de recurso ampliada al doble de ancho con modo lectura por defecto y botón Editar para habilitar cambios." },
      { type: "UI", complexity: "Media", text: "Menú de usuario clicable en el pie de la barra lateral, selector de Perfil simplificado e iconos SVG en botones de Cuentas." },
      { type: "Fix", complexity: "Baja", text: "Eliminadas las secciones redundantes de Perfiles aislados en Inicio y Perfiles de estudio en Ajustes." },
    ],
  },
  {
    version: "0.7.6",
    date: "2026-12-11",
    summary: "Conexión OAuth de Instagram sin force_reauth por defecto para conservar la sesión activa.",
    changes: [
      { type: "Fix", complexity: "Media", text: "Omitido force_reauth en /api/social/instagram/connect salvo cuando se solicita explícitamente ?force_reauth=1." },
      { type: "Fix", complexity: "Baja", text: "Actualizados los tests unitarios de Instagram OAuth para validar el comportamiento por defecto y con ?force_reauth=1." },
    ],
  },
  {
    version: "0.7.5",
    date: "2026-12-10",
    summary: "Corrección integral del modo claro en superficie principal, barra lateral, tarjetas y Cuentas.",
    changes: [
      { type: "Bug", complexity: "Media", text: "Sobrescritas todas las variables de superficie y contraste en :root[data-theme=\"light\"] para fondo #f5f7f3, sidebar #ffffff y texto #16241b." },
      { type: "UI", complexity: "Baja", text: "Corregido el pie del sidebar, botones primarios (#1e462d), botones secundarios y tarjetas en Cuentas, Inicio, Biblioteca y Calendario." },
    ],
  },
  {
    version: "0.7.4",
    date: "2026-12-10",
    summary: "Paridad píxel a píxel con Stitch mediante Tailwind v4 @theme y limpieza de CSS legacy.",
    changes: [
      { type: "UI", complexity: "Alta", text: "Definidos tokens @theme de Stitch en src/styles.css y eliminadas reglas legacy de sidebar, botones píldora y tipografía Georgia." },
      { type: "UI", complexity: "Media", text: "Sidebar de 228px en #04110b, topbar sticky de 64px con backdrop blur y tarjetas #14221c con números en Newsreader." },
    ],
  },
  {
    version: "0.6.4",
    date: "2026-12-10",
    summary: "Rediseño integral fiel a Stitch en Inicio, Biblioteca, Calendario, Cuentas y barra lateral.",
    changes: [
      { type: "UI", complexity: "Alta", text: "Unificación de tokens raíz y tipografías Newsreader, Plus Jakarta Sans y JetBrains Mono." },
      { type: "Feature", complexity: "Media", text: "Biblioteca con panel inspector lateral Ficha de recurso y Calendario con filtros y Detalle de publicación." },
    ],
  },
  {
    version: "0.5.4",
    date: "2026-12-10",
    summary: "Aviso previo de actualización disponible con opción de aplazar 20 minutos.",
    changes: [
      { type: "Feature", complexity: "Media", text: "Banner flotante de actualización disponible con botones Actualizar y Más tarde (aplazamiento de 20 minutos)." },
      { type: "UI", complexity: "Baja", text: "Al confirmar Actualizar se muestra la pantalla 3D y se carga la versión más reciente desplegada." },
    ],
  },
  {
    version: "0.5.3",
    date: "2026-12-10",
    summary: "Diseño fiel a Stitch en Inicio, barra lateral y Cuentas, y reconexión directa de Instagram.",
    changes: [
      { type: "UI", complexity: "Media", text: "Inicio con layout editorial de dos columnas, cifras en Newsreader y celda de Hoy resaltada." },
      { type: "Fix", complexity: "Media", text: "Reconexión de Instagram con reconnect=1 y preservación de perfil sin forzar cierre de sesión." },
    ],
  },
  {
    version: "0.4.3",
    date: "2026-12-10",
    summary: "Alineación visual con Stitch, iconos reales de Instagram y TikTok, y corrección de sesiones al reconectar.",
    changes: [
      { type: "Fix", complexity: "Media", text: "Iconos SVG corregidos para Instagram (sin relleno sólido negro) y TikTok oficial." },
      { type: "Bug", complexity: "Alta", text: "Corrección de sesiones multidispositivo/PWA al iniciar sesión y reconectar Instagram sin cerrar sesiones activas." },
    ],
  },
  {
    version: "0.3.3",
    date: "2026-12-10",
    summary: "Selector de perfiles en barra lateral, mejoras de tema claro/oscuro, UX de Cuentas y modal de Biblioteca.",
    changes: [
      { type: "UI", complexity: "Media", text: "Selector de perfil activo movido debajo del logo Nex en la barra lateral y barra superior más delgada." },
      { type: "Feature", complexity: "Media", text: "Cuentas con regla de 1 cuenta por plataforma por perfil, botones de acción reales y alertas destacadas de error." },
    ],
  },
  {
    version: "0.2.3",
    date: "2026-12-10",
    summary: "Auditoría integral de seguridad y calidad, y pantalla 3D de actualización automática.",
    changes: [
      { type: "Feature", complexity: "Media", text: "Pantalla de carga 3D corporativa cuando entra una nueva versión de Nex en producción." },
      { type: "Fix", complexity: "Alta", text: "Endurecimiento de aislamiento por usuario en flujos sociales, OAuth MCP y manejo de errores transitorios." },
    ],
  },
  {
    version: "0.1.3",
    date: "2026-12-08",
    summary: "Asignación correcta de perfil al conectar o reconectar cuentas sociales.",
    changes: [
      { type: "Fix", complexity: "Baja", text: "Al conectar o reconectar Instagram o TikTok desde un perfil activo, la cuenta se asigna automáticamente a ese perfil." },
    ],
  },
  {
    version: "0.1.2",
    date: "2026-12-08",
    summary: "Corrección de compatibilidad en Cloudflare Workers para la conexión OAuth de TikTok.",
    changes: [
      { type: "Fix", complexity: "Baja", text: "Reemplazado redirect: 'error' por redirect: 'manual' con rechazo explícito de redirecciones en llamadas a TikTok y Buffer." },
    ],
  },
  {
    version: "0.1.1",
    date: "2026-12-08",
    summary: "Historial interactivo de versiones desde la barra lateral.",
    changes: [
      { type: "Feature", complexity: "Baja", text: "Al hacer clic en la versión debajo del usuario se abre el resumen y detalle de cada actualización." },
    ],
  },
  {
    version: "0.1.0",
    date: "2026-12-08",
    summary: "Base corporativa con perfiles aislados, login 3D, PWA instalable y conexión oficial.",
    changes: [
      { type: "Feature", complexity: "Alta", text: "Login corporativo con escena 3D en Three.js, creación de cuenta multiusuario y recuperación de contraseña." },
      { type: "Feature", complexity: "Alta", text: "Centro de control y perfiles de estudio aislados para Biblioteca, Calendario y Cuentas." },
      { type: "Feature", complexity: "Media", text: "Conexión oficial directa con Instagram y TikTok, verificación de salud y renovación de tokens." },
    ],
  },
];
