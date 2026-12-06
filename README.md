# Nex

Nex es un espacio de trabajo para preparar, revisar, programar y publicar contenido. La biblioteca guarda piezas, guiones, versiones, estados y fechas en D1. Los videos, imágenes y PDF se almacenan en R2. Puedes conectar varias cuentas de Instagram y TikTok directamente o mediante Buffer, programar publicaciones automáticas y consultar el estado y métricas de cada envío.

Para la visión del producto, flujo completo, principios de diseño y alcance de la fase actual, consulta [PRODUCT.md](PRODUCT.md) y [DESIGN.md](DESIGN.md).

## Tecnologías

- **Aplicación:** TanStack Start, React y TypeScript.
- **Desarrollo y compilación:** Vite y Bun (`bun@1.4.0`).
- **Estilos:** Tailwind CSS 4; los tokens y reglas visuales viven en `src/styles.css`.
- **Alojamiento:** Cloudflare Workers (`src/server.ts`), D1, R2, Rate Limiting y Cron Triggers (`*/5 * * * *`).

## Desarrollo local

```sh
bun install
cp .dev.vars.example .dev.vars
bunx wrangler d1 migrations apply nex-db --local
bun run dev
```

Comprobaciones y vista previa:

```sh
bun run typecheck
bun run test
bun run build
bun run preview
```

Despliegue manual desde una sesión autenticada con Wrangler:

```sh
bunx wrangler login
bun run deploy:local
```

## Variables y secretos

Usa [`.dev.vars.example`](.dev.vars.example) como plantilla para desarrollo local y configura los secretos en Cloudflare con `wrangler secret put`:

- **Acceso y administración:** `NEX_ALLOWED_EMAIL` (definido en `wrangler.jsonc` o como variable del Worker), `NEX_ADMIN_EMAILS`, `PUBLIC_APP_URL`.
- **Buffer (vía recomendada):** `BUFFER_API_KEY`, `BUFFER_ORGANIZATION_ID`.
- **Instagram (Meta Developers):** `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_TOKEN_ENCRYPTION_KEY` (mínimo 32 bytes), `INSTAGRAM_GRAPH_VERSION` (ej. `v27.0`).
- **TikTok (Login Kit + Content Posting API):** `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, `TIKTOK_TOKEN_ENCRYPTION_KEY` (mínimo 32 bytes).

Si cambias las claves de cifrado después de conectar cuentas, deberás volver a conectar cada cuenta.

## Tareas programadas (Cron Trigger)

`src/server.ts` expone el handler `scheduled` configurado cada 5 minutos en `wrangler.jsonc`:

1. Publica automáticamente las piezas aprobadas cuya fecha programada (`scheduled_at`) y cuenta de destino (`publish_account_id`) ya vencieron.
2. Avanza los envíos en curso (`creating`, `processing`, `publishing`) aunque el usuario cierre el navegador, y registra eventos estructurados si alguno pasa a `failed` o `needs_review`.
3. Actualiza métricas recientes de Instagram (`like_count`, `comments_count`, `permalink`).
4. Limpia sesiones, estados OAuth y permisos temporales de media expirados.

## Conectar asistentes por MCP

El endpoint remoto es `https://<dominio-publico-de-nex>/api/mcp`. Implementa MCP sobre Streamable HTTP, OAuth 2.1 con PKCE, registro dinámico de clientes, permisos (`nex:read`, `nex:write`, `nex:publish`) y renovación/revocación de tokens.

En la cabecera de Nex, abre **Conectar MCP**, selecciona tu cliente o **Personalizada** y autoriza el acceso.

### Flujo de subida y publicación por MCP

1. `create_content` crea la pieza con `title` y `description`.
2. `start_video_upload` inicia una carga multipart a R2 (MP4/MOV hasta 1 GiB) y devuelve `upload_url` y `upload_token` (válido 1 hora).
3. Desde el equipo local con el archivo, puedes usar `node scripts/nex-upload.mjs info <video>` y `node scripts/nex-upload.mjs put <video>` (con el JSON de `start_video_upload` por stdin) para subir las partes binarias por `PUT`, y cerrar con `complete_video_upload`.
4. `list_social_accounts` lista las cuentas conectadas (directas o por Buffer).
5. Tras la confirmación del usuario, usa `approve_video_content` y luego `publish_social_video` (o `schedule_social_publish` para programar publicación automática).
6. `check_social_publish` consulta el estado del envío.

## Workers Builds

En **Workers & Pages → nex → Settings → Builds**:

- **Build command:** `bun run build`
- **Deploy command:** `bun run deploy`
- **Root directory:** `/`

`bun run deploy` aplica las migraciones D1 remotas antes de publicar el Worker.
