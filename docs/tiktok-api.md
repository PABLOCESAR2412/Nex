# Integración oficial de TikTok e Instagram

Esta guía resume la configuración, límites y requisitos de revisión de la API oficial de TikTok (y un resumen equivalente para Instagram) utilizados por Nex.

## TikTok: modo actual (Upload to inbox)

Nex usa las APIs oficiales **Login Kit** y **Content Posting API** en modalidad **"Upload to inbox"** (`/v2/post/publish/inbox/video/init/`):

- **Permisos (scopes) solicitados:** `user.info.basic` y `video.upload`.
- **Flujo:** Nex entrega el video mediante `PULL_FROM_URL` a la bandeja de entrada (notificaciones / borradores de entrada) de la cuenta conectada. Este modo **no requiere auditoría previa de Direct Post**, porque el creador revisa, añade música/título y publica manualmente dentro de la app de TikTok.
- **Estado en Nex:** el envío pasa a `awaiting_user` hasta que el creador completa la publicación en TikTok.

## Requisitos en TikTok for Developers

Para conectar cuentas de TikTok directamente en Nex necesitas una aplicación registrada en [TikTok for Developers](https://developers.tiktok.com/):

1. **Productos habilitados:** **Login Kit** y **Content Posting API**.
2. **Redirect URI (Login Kit):**
   - `https://<dominio>/api/social/tiktok/callback`
   - Debe coincidir exactamente con el origen HTTPS configurado en `PUBLIC_APP_URL`.
3. **Verificación de dominio o prefijo de URL (`PULL_FROM_URL`):**
   - Verifica la propiedad de `https://<dominio>/api/social/tiktok/media/` (o del dominio completo) en la configuración de Content Posting API. Si falta esta verificación, TikTok rechaza la subida con `url_ownership_unverified`.
4. **URLs legales:** configura las URLs públicas de **Política de privacidad** y **Términos del servicio**.
5. **Revisión de la app (App Review) vs. Sandbox:**
   - En **Sandbox**, solo pueden autorizar cuentas de prueba añadidas manualmente en el portal de desarrolladores.
   - Para autorizar cualquier cuenta en producción debes enviar la app a revisión en TikTok for Developers.
6. **Secretos requeridos en Cloudflare (`wrangler secret put` o `.dev.vars` en local):**
   - `TIKTOK_CLIENT_KEY`
   - `TIKTOK_CLIENT_SECRET`
   - `TIKTOK_TOKEN_ENCRYPTION_KEY` (mínimo 32 bytes; se usa para cifrar tokens con AES-GCM)

## Límites y renovación de tokens

- **Límite de envíos en bandeja:** máximo **5 envíos pendientes en bandeja por cuenta cada 24 horas**. Si se supera sin que el usuario procese o descarte cargas previas, TikTok devuelve `spam_risk_too_many_pending_share`.
- **Vigencia de tokens:**
  - `access_token`: dura aproximadamente **24 horas**.
  - `refresh_token`: dura aproximadamente **365 días**.
- **Renovación automática:** Nex cifra ambos tokens en D1 y renueva automáticamente el `access_token` antes de que expire (con bloqueo optimista en `social_accounts` para evitar rotaciones concurrentes).

## Varias cuentas y asignación por marca

- Nex envía `disable_auto_auth=1` en la URL de autorización para que cada perfil se autorice de forma explícita.
- Cada cuenta se identifica por su `open_id` (`external_account_id`) y puede asignarse a una **marca** desde **Cuentas** para evitar publicaciones cruzadas entre marcas.
- Para conectar una segunda cuenta de TikTok en el mismo navegador, cierra sesión previamente en `tiktok.com` o cambia de cuenta en la pantalla de autorización de TikTok antes de aprobar los permisos.

## Direct Post (futuro)

Si en el futuro se habilita publicación directa sin pasar por la bandeja (`video.publish` / `/v2/post/publish/video/init/`), se deberá completar la **auditoría de Content Posting API** de TikTok:

- **Comportamiento sin auditar:** las apps sin auditoría aprobada quedan restringidas a privacidad `SELF_ONLY` (solo visible para el dueño), cuentas privadas y un máximo de 5 usuarios en 24 horas.
- **Requisitos UX obligatorios para pasar la auditoría:**
  - Consultar `/v2/post/creator_info/query/` antes de renderizar el formulario de publicación.
  - Mostrar el **nickname del creador** en la interfaz.
  - Mostrar un **selector de privacidad sin valor por defecto**, construido dinámicamente a partir de `privacy_level_options`.
  - Incluir toggles para **comentarios, dúo y stitch**, respetando las opciones deshabilitadas por el creador en su cuenta.
  - Incluir **divulgación de contenido comercial** (marca propia / contenido promocional o de terceros).
  - Mostrar el **consentimiento explícito** aplicable (*Music Usage Confirmation* / *Branded Content Policy*).
  - **No añadir marcas de agua** al archivo de video enviado.
  - Respetar el límite diario de publicaciones por creador (aproximadamente ~15 publicaciones/día).

> [!IMPORTANT]
> **Verificar contra la documentación oficial vigente antes de solicitar la auditoría.** Los límites, scopes, campos de respuesta y requisitos de interfaz pueden cambiar según las políticas actuales de TikTok for Developers.

---

## Instagram (resumen operativo)

- **API utilizada:** Instagram API con **Instagram Login** (`graph.instagram.com`, versión configurable mediante `INSTAGRAM_GRAPH_VERSION`, por ejemplo `v27.0`).
- **Tipo de cuenta:** requiere una cuenta profesional de Instagram (**Business** o **Creator**).
- **Revisión y secretos:** requiere aprobar la app en Meta Developers para usar `instagram_business_content_publish` en producción, configurar la redirect URI `https://<dominio>/api/social/instagram/callback` y definir `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` e `INSTAGRAM_TOKEN_ENCRYPTION_KEY` (mínimo 32 bytes).
- **Tokens:** utiliza tokens de larga duración de **60 días**, renovados automáticamente por Nex antes de su vencimiento.
- **Límites de publicación:** sujeto a la cuota diaria de la Content Publishing API de Instagram por cuenta profesional cada 24 horas (y requisitos de Reel: MP4 o MOV de hasta 1 GB entregado desde URL temporal firmada en R2).
