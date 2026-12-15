/// <reference types="vitest/globals" />
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { beforeEach, vi } from "vitest";
import { routeTree } from "./routeTree.gen";
import { SessionShellSkeleton } from "./components/loading-skeletons";
import { resetBrandCache } from "./components/brand-context";
import { UpdatePromptBanner, UpdateScreen } from "./components/update-screen";
import { SocialIcon } from "./components/studio-ui";
import {
  meFn,
  registrationOpenFn,
  requestPasswordResetFn,
  resetPasswordWithCodeFn,
} from "./lib/auth";
import { listBrandsFn } from "./lib/brands";
import { createContentFn, listContentFn } from "./lib/content";
import { getPublishOverviewFn } from "./lib/publish-overview";
import { listSocialAccountsFn } from "./lib/social";
import { verifySocialAccountFn } from "./lib/social-health";
import { generateContentWithAiFn, getAiSettingsFn } from "./lib/ai";
import { listRegisteredUsersFn } from "./lib/user-admin-client";

vi.mock("./lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/auth")>();
  return {
    ...actual,
    meFn: vi.fn().mockResolvedValue({ id: "test-user", name: "Pablo", email: "pablo@example.test", password_change_required: false }),
    registrationOpenFn: vi.fn().mockResolvedValue({ open: true, emailResetAvailable: false }),
    requestPasswordResetFn: vi.fn().mockResolvedValue({ ok: true, sent: false }),
    resetPasswordWithCodeFn: vi.fn().mockResolvedValue({ ok: true, userId: "test-user" }),
  };
});

vi.mock("./lib/user-admin-client", () => ({
  listRegisteredUsersFn: vi.fn().mockResolvedValue({ status: "not_configured" }),
}));

vi.mock("./lib/brands", () => ({
  listBrandsFn: vi.fn().mockResolvedValue([]),
  createBrandFn: vi.fn().mockResolvedValue({ id: "brand-new" }),
  updateBrandFn: vi.fn().mockResolvedValue({ ok: true }),
  archiveBrandFn: vi.fn().mockResolvedValue({ ok: true }),
  assignSocialAccountBrandFn: vi.fn().mockResolvedValue({ ok: true, brandId: null }),
}));

vi.mock("./lib/social", () => ({ listSocialAccountsFn: vi.fn() }));
vi.mock("./lib/social-health", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/social-health")>(),
  verifySocialAccountFn: vi.fn(),
  verifySocialAccountsFn: vi.fn().mockResolvedValue([]),
}));
vi.mock("./lib/ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/ai")>(),
  getAiSettingsFn: vi.fn().mockResolvedValue({
    configured: false,
    source: "none",
    model: "gemini-3.5-flash-lite",
    keyHint: null,
    canStoreKey: true,
  }),
  saveAiSettingsFn: vi.fn(),
  deleteAiSettingsFn: vi.fn(),
  testAiConnectionFn: vi.fn(),
  generateContentWithAiFn: vi.fn(),
}));
vi.mock("./lib/publish-overview", () => ({ getPublishOverviewFn: vi.fn() }));
vi.mock("./lib/content", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/content")>(),
  listContentFn: vi.fn(),
  createContentFn: vi.fn().mockResolvedValue({ id: "created-content-1" }),
}));

function renderRoute(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree, history });
  return render(<RouterProvider router={router} />);
}

describe("Nex views smoke", () => {
  beforeEach(() => {
    resetBrandCache();
    window.localStorage.removeItem("nex-brand");
    vi.mocked(meFn).mockReset().mockResolvedValue({ id: "test-user", name: "Pablo", email: "pablo@example.test", password_change_required: false });
    vi.mocked(registrationOpenFn).mockReset().mockResolvedValue({ open: true, emailResetAvailable: false });
    vi.mocked(requestPasswordResetFn).mockReset().mockResolvedValue({ ok: true, sent: false });
    vi.mocked(resetPasswordWithCodeFn).mockReset().mockResolvedValue({ ok: true, userId: "test-user" });
    vi.mocked(listBrandsFn).mockReset().mockResolvedValue([]);
    vi.mocked(listRegisteredUsersFn).mockReset().mockResolvedValue({ status: "not_configured" });
    vi.mocked(listSocialAccountsFn).mockReset().mockResolvedValue({ configured: { Instagram: false, TikTok: false, Buffer: false }, accounts: [] });
    vi.mocked(getPublishOverviewFn).mockReset().mockResolvedValue({ attention: [], awaiting: [], metrics: [] });
    vi.mocked(listContentFn).mockReset().mockResolvedValue([]);
    vi.mocked(createContentFn).mockReset().mockResolvedValue({ id: "created-content-1" });
    vi.mocked(getAiSettingsFn).mockReset().mockResolvedValue({
      configured: false,
      source: "none",
      model: "gemini-3.5-flash-lite",
      keyHint: null,
      canStoreKey: true,
    });
    vi.mocked(generateContentWithAiFn).mockReset();
    vi.mocked(verifySocialAccountFn).mockReset();
  });
  it("checks the session only once while navigating between studio views", async () => {
    renderRoute("/");
    await screen.findByRole("heading", { name: /centro de control/i });
    expect(meFn).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("link", { name: "Biblioteca" }));
    await screen.findByRole("heading", { name: "Biblioteca" });
    expect(meFn).toHaveBeenCalledTimes(1);
  });
  it("shows a labeled shell skeleton while the session is loading", () => {
    render(<SessionShellSkeleton />);
    expect(screen.getByRole("status", { name: "Cargando tu estudio" })).toBeInTheDocument();
  });
  it("renders home and hides unimplemented deployments from primary nav", async () => {
    renderRoute("/");
    await waitFor(() => expect(screen.getByRole("heading", { name: /centro de control/i })).toBeInTheDocument());
    const nav = screen.getByRole("navigation");
    expect(within(nav).queryByRole("link", { name: "Despliegues" })).not.toBeInTheDocument();
  });
  it("shows login and registration tabs on /login and opens password recovery via link without failing when WebGL is unavailable", async () => {
    vi.mocked(meFn).mockResolvedValue(null);
    renderRoute("/login");
    expect(await screen.findByRole("tab", { name: "Iniciar sesión" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "Crear cuenta" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Recuperar" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "¿Olvidaste tu contraseña?" }));
    expect(await screen.findByRole("heading", { name: /Recuperar contraseña/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Volver a iniciar sesión/i })).toBeInTheDocument();
  });
  it("shows profile cards in control center mode and enters an isolated profile on click", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: "Canal principal", color: "#a9c094", archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 3, account_count: 1 },
      { id: "brand-2", name: "Café Sur", description: null, color: null, archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 1, account_count: 0 },
    ]);
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: false },
      accounts: [{
        id: "ig-norte", brand_id: "brand-1", platform: "Instagram", provider: "nex", handle: "@norte_ig",
        status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
      }],
    });
    const base = {
      description: null, script: null, type: "video", state: "borrador", channels: "Instagram",
      asset_key: null, asset_name: null, asset_content_type: null, asset_size: null,
      scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    };
    const allItems = [
      { ...base, id: "c-norte", brand_id: "brand-1", title: "Pieza de Norte" },
      { ...base, id: "c-sur", brand_id: "brand-2", title: "Pieza de Sur" },
    ];
    vi.mocked(listContentFn).mockImplementation(async (arg?: { data?: { brandId?: string | null } }) => {
      const brandId = arg?.data?.brandId;
      return brandId ? allItems.filter((item) => item.brand_id === brandId) : allItems;
    });

    renderRoute("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Centro de control" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Perfiles aislados" })).not.toBeInTheDocument();

    const brandSelect = await screen.findByRole("combobox", { name: "Marca activa" });
    fireEvent.change(brandSelect, { target: { value: "brand-1" } });

    expect(await screen.findByRole("heading", { level: 1, name: "Estudio Norte" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Volver al centro de control" })).toBeInTheDocument();
    await waitFor(() => expect(listContentFn).toHaveBeenCalledWith({ data: { brandId: "brand-1" } }));
    expect(screen.getByText("Pieza de Norte")).toBeInTheDocument();
    expect(screen.queryByText("Pieza de Sur")).not.toBeInTheDocument();
  });
  it("shows publish attention alerts and Instagram metrics on home", async () => {
    vi.mocked(getPublishOverviewFn).mockResolvedValue({
      attention: [{ id: "job-1", platform: "instagram", provider: "nex", content_id: "c1", title: "Reel fallido", status: "needs_review", error: "Sin confirmación", at: "2026-12-06T10:00:00Z" }],
      awaiting: [],
      metrics: [{ content_id: "c2", title: "Reel publicado", permalink: "https://instagram.com/p/123", like_count: 42, comments_count: 7, metrics_updated_at: "2026-12-06T10:00:00Z" }],
    });
    renderRoute("/");
    expect(await screen.findByText("Reel fallido")).toBeInTheDocument();
    expect(screen.getByText("Reel publicado")).toBeInTheDocument();
    expect(screen.getByText("42 me gusta · 7 comentarios")).toBeInTheDocument();
  });
  it("renders calendar without legacy prototype notice and shows inline state filters", async () => {
    renderRoute("/calendario");
    await waitFor(() => expect(screen.getByRole("heading", { name: /calendario/i })).toBeInTheDocument());
    expect(screen.queryByText(/Las fechas y publicaciones programadas se cargan desde tu biblioteca/i)).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Filtros del calendario" })).toBeInTheDocument();
  });
  it("renders library", async () => {
    renderRoute("/biblioteca");
    await waitFor(() => expect(screen.getByRole("heading", { name: /biblioteca/i })).toBeInTheDocument());
  });
  it("renders accounts", async () => {
    renderRoute("/cuentas");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Cuentas" })).toBeInTheDocument());
  });
  it.each([
    ["redirect_uri_mismatch", "La Redirect URI configurada en TikTok no coincide exactamente con https://nex.pctg.workers.dev/api/social/tiktok/callback (revisa que no tenga / al final)."],
    ["invalid_request", "La Redirect URI configurada en TikTok no coincide exactamente con https://nex.pctg.workers.dev/api/social/tiktok/callback (revisa que no tenga / al final)."],
    ["invalid_client", "El Client Key o Client Secret de TikTok no es válido o aún no se aplicaron los cambios del Sandbox."],
    ["scope_not_authorized", "Faltó autorizar alguno de los permisos (user.info.basic o video.upload) en TikTok."],
    ["invalid_grant", "El código de autorización de TikTok venció o no coincide con la Redirect URI."],
    ["other_code", "No se pudo conectar TikTok (other_code). Comprueba la configuración en TikTok for Developers."],
  ])("shows mapped TikTok error reason (%s) on /cuentas and cleans query params", async (reason, expected) => {
    window.history.replaceState(window.history.state, "", `/cuentas?tiktok=error&reason=${reason}`);
    try {
      renderRoute("/cuentas");
      expect(await screen.findByText(expected)).toBeInTheDocument();
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(window.history.state, "", "/");
    }
  });
  it("shows TikTok error detail for unmapped reasons on /cuentas and cleans query params", async () => {
    window.history.replaceState(window.history.state, "", "/cuentas?tiktok=error&reason=Error&detail=db%20D1_ERROR");
    try {
      renderRoute("/cuentas");
      expect(await screen.findByText("No se pudo conectar TikTok (Error): db D1_ERROR")).toBeInTheDocument();
      expect(window.location.search).toBe("");
    } finally {
      window.history.replaceState(window.history.state, "", "/");
    }
  });
  it("keeps both providers and each account independently connectable", async () => {
    const summary = { brand_id: null, provider: "nex" as const, status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null };
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: true, Buffer: false },
      accounts: [
        { ...summary, platform: "Instagram", id: "ig-1", handle: "@ig-primera", token_expires_at: "2020-01-01T00:00:00Z" },
        { ...summary, platform: "Instagram", id: "ig-2", handle: "@ig-segunda" },
        { ...summary, platform: "TikTok", id: "tt-1", handle: "TikTok primera" },
        { ...summary, platform: "TikTok", id: "tt-2", handle: "TikTok segunda" },
      ],
    });
    renderRoute("/cuentas");
    const instagram = within(await screen.findByRole("region", { name: "Cuentas de Instagram" }));
    const tiktok = within(screen.getByRole("region", { name: "Cuentas de TikTok" }));
    expect(instagram.getByRole("link", { name: "Añadir cuenta de Instagram" })).toHaveAttribute("href", "/api/social/instagram/connect");
    expect(tiktok.getByRole("link", { name: "Añadir cuenta de TikTok" })).toHaveAttribute("href", "/api/social/tiktok/connect");
    expect(instagram.getByText("@ig-primera")).toBeInTheDocument();
    expect(instagram.getByText("@ig-segunda")).toBeInTheDocument();
    expect(instagram.getByText("Autorización vencida")).toBeInTheDocument();
    expect(tiktok.getByText("TikTok primera")).toBeInTheDocument();
    expect(tiktok.getByText("TikTok segunda")).toBeInTheDocument();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    try {
      fireEvent.click(tiktok.getByRole("button", { name: "Desconectar TikTok segunda" }));
      expect(await tiktok.findByText("Desconectada")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledWith("/api/social/tiktok/disconnect", expect.objectContaining({ body: JSON.stringify({ accountId: "tt-2" }) }));
      expect(tiktok.getByRole("button", { name: "Desconectar TikTok primera" })).toBeEnabled();
      expect(instagram.getByRole("button", { name: "Desconectar @ig-segunda" })).toBeEnabled();
    } finally {
      confirm.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("hides Buffer completely on /cuentas and isolates accounts by active profile", async () => {
    window.localStorage.setItem("nex-brand", "brand-1");
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 1, account_count: 1 },
      { id: "brand-2", name: "Café Sur", description: null, color: null, archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 1, account_count: 1 },
    ]);
    const summary = { status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null };
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: true, Buffer: true },
      accounts: [
        { ...summary, id: "ig-norte", brand_id: "brand-1", platform: "Instagram", provider: "nex", handle: "@norte_ig" },
        { ...summary, id: "ig-sur", brand_id: "brand-2", platform: "Instagram", provider: "nex", handle: "@sur_ig" },
        { ...summary, id: "tt-sin-perfil", brand_id: null, platform: "TikTok", provider: "nex", handle: "TikTok sin perfil" },
        { ...summary, id: "ig-buffer", brand_id: "brand-1", platform: "Instagram", provider: "buffer", handle: "@buffer_legacy" },
      ],
    });
    renderRoute("/cuentas");
    const instagram = within(await screen.findByRole("region", { name: "Cuentas de Instagram" }));
    expect(screen.queryByRole("region", { name: "Cuentas de Buffer" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Buffer/i)).not.toBeInTheDocument();
    expect(instagram.getByText("@norte_ig")).toBeInTheDocument();
    expect(instagram.queryByText("@sur_ig")).not.toBeInTheDocument();
    expect(instagram.queryByText("@buffer_legacy")).not.toBeInTheDocument();

    const isolation = within(screen.getByRole("region", { name: "Cuentas sin perfil asignado" }));
    expect(isolation.getByText("TikTok sin perfil")).toBeInTheDocument();
    expect(isolation.getByRole("button", { name: "Asignar a este perfil" })).toBeInTheDocument();
  });
  it("requires confirmation, isolates accounts by profile, and publishes directly to Instagram in the library", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 1, account_count: 1 },
      { id: "brand-2", name: "Café Sur", description: null, color: null, archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 0, account_count: 1 },
    ]);
    const account = { status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null };
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: true },
      accounts: [
        { ...account, id: "ig-norte", brand_id: "brand-1", platform: "Instagram", handle: "@estudio_norte", provider: "nex" },
        { ...account, id: "ig-sur", brand_id: "brand-2", platform: "Instagram", handle: "@cafe_sur", provider: "nex" },
        { ...account, id: "ig-sin-perfil", brand_id: null, platform: "Instagram", handle: "@sin_perfil", provider: "nex" },
        { ...account, id: "ig-buffer", brand_id: "brand-1", platform: "Instagram", handle: "@buffer_ignorado", provider: "buffer" },
      ],
    });
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "video-id", brand_id: "brand-1", title: "Video aprobado", description: "Texto guardado", script: null, type: "video",
      state: "aprobada", channels: null, asset_key: "private-key", asset_name: "video.mp4",
      asset_content_type: "video/mp4", asset_size: 100, scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-11-26T10:00:00Z", updated_at: "2026-11-26T10:00:00Z",
    }]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ jobId: "ig-job", status: "published" }));
    vi.stubGlobal("fetch", fetch);
    try {
      renderRoute("/biblioteca");
      fireEvent.click(await screen.findByRole("button", { name: "Abrir Video aprobado" }));
      const destination = await screen.findByRole("combobox", { name: "Cuenta de destino" });
      expect(within(destination).getByRole("option", { name: "Instagram · @estudio_norte · Conexión directa" })).toBeInTheDocument();
      expect(within(destination).queryByRole("option", { name: /@cafe_sur/ })).not.toBeInTheDocument();
      expect(within(destination).queryByRole("option", { name: /@sin_perfil/ })).not.toBeInTheDocument();
      expect(within(destination).queryByRole("option", { name: /@buffer_ignorado/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Buffer/i })).not.toBeInTheDocument();

      const send = screen.getByRole("button", { name: "Publicar Reel" });
      fireEvent.click(send);
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.click(send);
      expect(await screen.findByText("Video publicado para @estudio_norte en Instagram.")).toBeInTheDocument();
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Video aprobado"));
      expect(fetch).toHaveBeenNthCalledWith(1, "/api/social/instagram/publish", expect.objectContaining({
        body: JSON.stringify({ action: "start", contentId: "video-id", accountId: "ig-norte" }),
      }));
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Duplicar" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Editar" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Editar" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Perfil" }), { target: { value: "" } });
      expect(screen.getByText("Asigna un perfil a la pieza y a la cuenta para aislar y publicar.")).toBeInTheDocument();
    } finally {
      confirm.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("renders deployments", async () => {
    renderRoute("/despliegues");
    await waitFor(() => expect(screen.getByRole("heading", { name: /despliegues/i })).toBeInTheDocument());
  });
  it("renders settings", async () => {
    renderRoute("/ajustes");
    await waitFor(() => expect(screen.getByRole("heading", { name: /ajustes/i })).toBeInTheDocument());
  });
  it("hides the registered-users section in settings when not configured or forbidden", async () => {
    renderRoute("/ajustes");
    await waitFor(() => expect(screen.getByRole("heading", { name: /ajustes/i })).toBeInTheDocument());
    await waitFor(() => expect(listRegisteredUsersFn).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Usuarios registrados" })).not.toBeInTheDocument();
  });
  it("shows registered-user details for an authorized administrator", async () => {
    vi.mocked(listRegisteredUsersFn).mockResolvedValue({
      status: "ready",
      total: 1,
      truncated: false,
      users: [{ name: "Ana", email: "ana@example.test", created_at: "2026-11-14 10:00:00", active_sessions: 1 }],
    });
    renderRoute("/ajustes");
    const usersTab = await screen.findByRole("tab", { name: "Usuarios registrados" });
    fireEvent.click(usersTab);
    expect(await screen.findByText("ana@example.test")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Sesiones activas" })).toBeInTheDocument();
  });
  it("shows the active brand selector in the sidebar when brands exist", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 2, account_count: 1 },
      { id: "brand-2", name: "Café Sur", description: "Canal secundario", color: "#a9c094", archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 0, account_count: 0 },
    ]);
    renderRoute("/");
    const sidebar = await screen.findByRole("complementary", { name: "Navegación principal" });
    const select = await within(sidebar).findByRole("combobox", { name: "Marca activa" });
    expect(within(select).getByRole("option", { name: "Centro de control" })).toBeInTheDocument();
    expect(within(select).getByRole("option", { name: "Estudio Norte" })).toBeInTheDocument();
    expect(within(select).getByRole("option", { name: "Café Sur" })).toBeInTheDocument();
  });
  it("renders 404 for unknown route", async () => {
    renderRoute("/no-existe");
    await waitFor(() => expect(screen.getByText(/esta vista no existe/i)).toBeInTheDocument());
  });
  it("filters library items by the Sin fecha chip", async () => {
    const base = {
      brand_id: null, description: null, script: null, type: "video", channels: null,
      asset_key: "key-1", asset_name: "clip.mp4", asset_content_type: "video/mp4", asset_size: 100,
      publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    };
    vi.mocked(listContentFn).mockResolvedValue([
      { ...base, id: "c-unscheduled", title: "Pieza sin fecha", state: "borrador", scheduled_at: null },
      { ...base, id: "c-scheduled", title: "Pieza programada", state: "programada", scheduled_at: "2026-12-12T15:00:00Z" },
      { ...base, id: "c-published", title: "Pieza publicada", state: "publicada", scheduled_at: null },
    ]);
    renderRoute("/biblioteca");
    expect(await screen.findByText("Pieza sin fecha")).toBeInTheDocument();
    expect(screen.getByText("Pieza programada")).toBeInTheDocument();
    expect(screen.getByText("Pieza publicada")).toBeInTheDocument();

    const filterGroup = screen.getByRole("group", { name: "Filtrar piezas" });
    const chip = within(filterGroup).getByRole("button", { name: /Sin fecha/i });
    fireEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByText("Pieza sin fecha")).toBeInTheDocument();
    expect(screen.queryByText("Pieza programada")).not.toBeInTheDocument();
    expect(screen.queryByText("Pieza publicada")).not.toBeInTheDocument();
  });
  it("filters library items by the active brand stored in localStorage", async () => {
    window.localStorage.setItem("nex-brand", "brand-1");
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 1, account_count: 0 },
      { id: "brand-2", name: "Café Sur", description: null, color: null, archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 1, account_count: 0 },
    ]);
    const base = {
      description: null, script: null, type: "video", state: "borrador", channels: null,
      asset_key: null, asset_name: null, asset_content_type: null, asset_size: null,
      scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    };
    const allItems = [
      { ...base, id: "c-b1", brand_id: "brand-1", title: "Video Norte" },
      { ...base, id: "c-b2", brand_id: "brand-2", title: "Video Sur" },
    ];
    vi.mocked(listContentFn).mockImplementation(async (arg?: { data?: { brandId?: string | null } }) => {
      const brandId = arg?.data?.brandId;
      return brandId ? allItems.filter((item) => item.brand_id === brandId) : allItems;
    });
    renderRoute("/biblioteca");
    expect(await screen.findByText("Video Norte")).toBeInTheDocument();
    expect(screen.queryByText("Video Sur")).not.toBeInTheDocument();
    expect(listContentFn).toHaveBeenCalledWith({ data: { brandId: "brand-1" } });
  });
  it("opens the Ficha de recurso in read mode when clicking a library card, switches to edit on Editar, and closes on Escape", async () => {
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "c-edit", brand_id: null, title: "Pieza editable", description: "Resumen inicial", script: "Guion inicial", type: "video",
      state: "borrador", channels: "Instagram", asset_key: null, asset_name: null, asset_content_type: null, asset_size: null,
      scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    }]);
    renderRoute("/biblioteca");
    expect(await screen.findByText("Pieza editable")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Abrir Pieza editable" }));
    const dialog = await screen.findByRole("dialog", { name: "Pieza editable" });
    expect(within(dialog).getByText("Resumen inicial")).toBeInTheDocument();
    expect(within(dialog).getByText("Guion inicial")).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Título" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Editar" }));
    expect(within(dialog).getByRole("textbox", { name: "Título" })).toHaveValue("Pieza editable");
    expect(within(dialog).getByRole("button", { name: "Guardar cambios" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cerrar" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("shows ready-without-date section and destination handle in calendar, and filtered links on home", async () => {
    const base = {
      brand_id: null, description: null, script: null, type: "video", channels: "Instagram",
      asset_key: "key-1", asset_name: "reel.mp4", asset_content_type: "video/mp4", asset_size: 100,
      schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    };
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: false },
      accounts: [{
        id: "ig-1", brand_id: null, platform: "Instagram", provider: "nex", handle: "@estudio_ig",
        status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
      }],
    });
    vi.mocked(listContentFn).mockResolvedValue([
      { ...base, id: "c-sched", title: "Reel en agenda", state: "programada", scheduled_at: "2026-12-20T15:00:00Z", publish_account_id: "ig-1" },
      { ...base, id: "c-ready", title: "Reel listo sin fecha", state: "aprobada", scheduled_at: null, publish_account_id: null },
    ]);
    renderRoute("/calendario");
    expect(await screen.findByText("Instagram · @estudio_ig")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Listas sin fecha" })).toBeInTheDocument();
    expect(screen.getByText("Reel listo sin fecha")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ver listas para publicar en biblioteca/i })).toHaveAttribute("href", "/biblioteca?filtro=listas");
  });
  it("shows filtered library links for Sin fecha, Por revisar, and Con error on home", async () => {
    renderRoute("/");
    expect(await screen.findByRole("link", { name: /Sin fecha/i })).toHaveAttribute("href", "/biblioteca?filtro=sin_fecha");
    expect(screen.getByRole("link", { name: /Por revisar/i })).toHaveAttribute("href", "/biblioteca?filtro=por_revisar");
    expect(screen.getByRole("link", { name: /Con error/i })).toHaveAttribute("href", "/biblioteca?filtro=con_error");
  });
  it("renders public privacy policy at /privacidad without requiring a session", async () => {
    vi.mocked(meFn).mockResolvedValue(null);
    renderRoute("/privacidad");
    expect(await screen.findByRole("heading", { level: 1, name: "Política de Privacidad" })).toBeInTheDocument();
    expect(meFn).not.toHaveBeenCalled();
  });
  it("renders public terms of service at /terminos without requiring a session", async () => {
    vi.mocked(meFn).mockResolvedValue(null);
    renderRoute("/terminos");
    expect(await screen.findByRole("heading", { level: 1, name: "Términos del Servicio" })).toBeInTheDocument();
    expect(meFn).not.toHaveBeenCalled();
  });
  it("shows app version v0.18.9 below the user profile and opens collapsed changelog items with tags", async () => {
    renderRoute("/");
    const versionButton = await screen.findByRole("button", { name: "Ver detalles de la versión v0.18.9" });
    expect(versionButton).toHaveTextContent("Nex");
    expect(versionButton).toHaveTextContent("v0.18.9");

    fireEvent.click(versionButton);
    const dialog = await screen.findByRole("dialog", { name: "Novedades de Nex" });
    expect(within(dialog).getAllByText("v0.18.9").length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getByText("Modal Nueva pieza con asistente Gemini, Cuentas en una línea con avatar, y limpieza visual de Calendario, Usuarios y Perfil.")).toBeInTheDocument();
    expect(within(dialog).getByText("v0.17.9")).toBeInTheDocument();
    expect(within(dialog).getByText("v0.1.0")).toBeInTheDocument();

    const detailsList = dialog.querySelectorAll("details.changelog-entry");
    expect(detailsList.length).toBeGreaterThan(0);
    for (const entry of detailsList) {
      expect(entry).not.toHaveAttribute("open");
    }
    expect(within(dialog).getAllByText("Feature").length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getAllByText("Media").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(within(dialog).getAllByRole("button", { name: "Cerrar" })[0]);
    expect(screen.queryByRole("dialog", { name: "Novedades de Nex" })).not.toBeInTheDocument();
  });
  it("restores focus when closing a dialog and keeps select elements in the focus trap", async () => {
    renderRoute("/");
    const mcpButton = await screen.findByRole("button", { name: "Administrar conexiones MCP" });
    mcpButton.focus();
    fireEvent.click(mcpButton);

    const dialog = await screen.findByRole("dialog", { name: "Conexiones MCP" });
    const select = within(dialog).getByLabelText("Cliente o harness");
    select.focus();
    expect(document.activeElement).toBe(select);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Conexiones MCP" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(mcpButton);
  });
  it("clears stale content errors when switching profiles on home", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 0, account_count: 0 },
    ]);
    vi.mocked(listContentFn)
      .mockRejectedValueOnce(new Error("Fallo temporal"))
      .mockResolvedValueOnce([]);

    renderRoute("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("Fallo temporal");

    fireEvent.change(screen.getByRole("combobox", { name: "Marca activa" }), { target: { value: "brand-1" } });
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
  it("filters out unsafe metric permalinks on home while preserving https links", async () => {
    vi.mocked(getPublishOverviewFn).mockResolvedValue({
      attention: [],
      awaiting: [],
      metrics: [
        { content_id: "m-bad", title: "Unsafe Reel", like_count: 1, comments_count: 0, permalink: "javascript:alert(1)", metrics_updated_at: "2026-12-10T00:00:00Z" },
        { content_id: "m-good", title: "Safe Reel", like_count: 5, comments_count: 2, permalink: "https://www.instagram.com/reel/abc/", metrics_updated_at: "2026-12-10T00:00:00Z" },
      ],
    });

    renderRoute("/");
    expect(await screen.findByText("Unsafe Reel")).toBeInTheDocument();
    expect(screen.getByText("Safe Reel")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: "Ver Reel" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://www.instagram.com/reel/abc/");
  });
  it("renders the 3D update screen with Nex branding and target version", () => {
    const { container } = render(<UpdateScreen nextVersion="0.2.4" />);
    const status = screen.getByRole("status", { name: "Actualizando Nex" });
    expect(status).toHaveTextContent("Nex");
    expect(status).toHaveTextContent("Actualizando…");
    expect(status).toHaveTextContent("Aplicando la versión v0.2.4");
    expect(container.querySelector(".update-3d-stage")).toBeInTheDocument();
    expect(container.querySelectorAll(".update-3d-ring")).toHaveLength(3);
  });
  it("hides + Añadir cuenta when active profile already has a platform account and shows error alert banner", async () => {
    window.localStorage.setItem("nex-brand", "brand-1");
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 0, account_count: 1 },
    ]);
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: true, Buffer: false },
      accounts: [{
        id: "ig-norte", brand_id: "brand-1", platform: "Instagram", provider: "nex", handle: "@norte_ig",
        status: "requiere_atencion", connected_at: null, token_expires_at: null, last_checked_at: null,
        last_error: "Token de validación inválido",
      }],
    });
    renderRoute("/cuentas");
    const instagram = within(await screen.findByRole("region", { name: "Cuentas de Instagram" }));
    const tiktok = within(screen.getByRole("region", { name: "Cuentas de TikTok" }));

    expect(instagram.queryByRole("link", { name: "Añadir cuenta de Instagram" })).not.toBeInTheDocument();
    expect(instagram.getByRole("alert")).toHaveTextContent("Token de validación inválido");
    const reconnectLink = instagram.getByRole("link", { name: "Volver a conectar @norte_ig en Instagram" });
    expect(reconnectLink).toBeInTheDocument();
    expect(reconnectLink).toHaveAttribute("href", "/api/social/instagram/connect?brand=brand-1&reconnect=1");
    expect(tiktok.getByRole("link", { name: "Conectar TikTok" })).toHaveAttribute("href", "/api/social/tiktok/connect?brand=brand-1");
  });
  it("switches theme presets in settings and syncs dataset.theme and dataset.palette", async () => {
    window.localStorage.removeItem("nex-theme");
    window.localStorage.removeItem("nex-palette");
    renderRoute("/ajustes");
    const appearanceTab = await screen.findByRole("tab", { name: "Apariencia" });
    fireEvent.click(appearanceTab);
    const themeGroup = await screen.findByRole("group", { name: "Tema de apariencia" });
    const lightBtn = within(themeGroup).getByRole("button", { name: /Claro Botánico/i });
    const darkBtn = within(themeGroup).getByRole("button", { name: /Stitch Botánico/i });
    expect(darkBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(lightBtn);
    expect(lightBtn).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.palette).toBe("botanical-light");
    expect(window.localStorage.getItem("nex-theme")).toBe("light");

    const tokyoBtn = within(themeGroup).getByRole("button", { name: /Tokyo Night/i });
    fireEvent.click(tokyoBtn);
    expect(tokyoBtn).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.palette).toBe("tokyo-night");
  });
  it("renders crisp Instagram outline SVG and TikTok SVG in SocialIcon", () => {
    const { container: igContainer } = render(<SocialIcon platform="Instagram" />);
    const igSvg = igContainer.querySelector("svg.instagram-icon");
    expect(igSvg).toBeInTheDocument();
    expect(igSvg).toHaveAttribute("fill", "none");
    expect(igSvg).toHaveAttribute("stroke", "currentColor");
    expect(igContainer.querySelectorAll("rect, circle")).toHaveLength(3);

    const { container: ttContainer } = render(<SocialIcon platform="TikTok" />);
    const ttSvg = ttContainer.querySelector("svg.tiktok-icon");
    expect(ttSvg).toBeInTheDocument();
    expect(ttSvg).toHaveAttribute("fill", "currentColor");
    expect(ttSvg).toHaveAttribute("stroke", "none");
    expect(ttContainer.querySelector("path")?.getAttribute("d")).toContain("M19.59 6.69");
  });
  it("renders UpdatePromptBanner with Actualizar and Más tarde actions", () => {
    const onUpdate = vi.fn();
    const onLater = vi.fn();
    render(<UpdatePromptBanner latestVersion="0.5.5" onUpdate={onUpdate} onLater={onLater} />);

    const banner = screen.getByRole("region", { name: "Actualización disponible" });
    expect(within(banner).getByText("Hay una actualización disponible")).toBeInTheDocument();
    expect(within(banner).getByText(/La versión v0\.5\.5 ya está lista/)).toBeInTheDocument();

    fireEvent.click(within(banner).getByRole("button", { name: "Actualizar" }));
    expect(onUpdate).toHaveBeenCalledTimes(1);

    fireEvent.click(within(banner).getByRole("button", { name: "Más tarde" }));
    expect(onLater).toHaveBeenCalledTimes(1);
  });
  it("opens Detalle de publicación drawer in calendar when selecting a scheduled item", async () => {
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "cal-1", brand_id: null, title: "Lanzamiento Stitch", description: "Detalle completo del reel", script: null, type: "video",
      state: "programada", channels: "Instagram", asset_key: "k1", asset_name: "stitch.mp4", asset_content_type: "video/mp4", asset_size: 2048,
      scheduled_at: new Date().toISOString(), publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-10T10:00:00Z",
    }]);

    renderRoute("/calendario");
    const eventItems = await screen.findAllByText("Lanzamiento Stitch");
    fireEvent.click(eventItems[0]);

    const drawer = await screen.findByRole("complementary", { name: "Detalle de publicación" });
    expect(within(drawer).getByText("Detalle completo del reel")).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Editar en Biblioteca" })).toBeInTheDocument();
  });
  it("hides Ajustes from primary nav and opens user menu with Ajustes, Cuenta, and Cerrar sesión", async () => {
    renderRoute("/");
    const nav = await screen.findByRole("navigation");
    expect(within(nav).queryByRole("link", { name: "Ajustes" })).not.toBeInTheDocument();

    const trigger = await screen.findByRole("button", { name: "Opciones de cuenta y sesión" });
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu", { name: "Opciones de perfil" });
    expect(within(menu).getByRole("menuitem", { name: "Ajustes" })).toHaveAttribute("href", "/ajustes");
    expect(within(menu).getByRole("menuitem", { name: "Cuenta" })).toHaveAttribute("href", "/cuenta");
    expect(within(menu).getByRole("menuitem", { name: "Cerrar sesión" })).toBeInTheDocument();
  });
  it("renders /cuenta with user identity, password change, and recovery codes, and navigates Settings tabs", async () => {
    renderRoute("/cuenta");
    expect(await screen.findByRole("heading", { level: 1, name: "Cuenta" })).toBeInTheDocument();
    expect(screen.getAllByText("pablo@example.test").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("test-user")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Seguridad y recuperación" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar contraseña" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar nuevos códigos de recuperación" })).toBeInTheDocument();

    renderRoute("/ajustes");
    expect(await screen.findByRole("tab", { name: "Ajustes de la aplicación" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Perfiles" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Conexiones de aplicaciones" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Apariencia" })).toBeInTheDocument();

    const actionsTab = screen.getByRole("tab", { name: "Acciones" });
    fireEvent.click(actionsTab);
    expect(await screen.findByRole("heading", { name: "Acciones" })).toBeInTheDocument();
  });
  it("shows 4-step delivery progress tracker and Reintentar envío button on failed pieces", async () => {
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: false },
      accounts: [{
        id: "ig-1", brand_id: "b-1", platform: "Instagram", provider: "nex", handle: "@estudio_ig",
        status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
      }],
    });
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "err-1", brand_id: "b-1", title: "Reel con error", description: null, script: null, type: "video",
      state: "aprobada", channels: "Instagram", asset_key: "k-err", asset_name: "reel.mp4",
      asset_content_type: "video/mp4", asset_size: 1024, scheduled_at: "2026-12-20T15:00:00Z",
      publish_account_id: "ig-1", schedule_status: "failed", schedule_error: "Token expirado en Meta",
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-12T10:00:00Z",
    }]);

    renderRoute("/biblioteca");
    fireEvent.click(await screen.findByRole("button", { name: "Abrir Reel con error" }));
    const dialog = await screen.findByRole("dialog", { name: "Reel con error" });
    const tracker = within(dialog).getByRole("region", { name: "Progreso de entrega" });

    expect(within(tracker).getByText("Archivo en R2")).toBeInTheDocument();
    expect(within(tracker).getByText("Aprobación y cuenta")).toBeInTheDocument();
    expect(within(tracker).getByText("Programación")).toBeInTheDocument();
    expect(within(tracker).getByText("Entrega en red")).toBeInTheDocument();
    expect(within(tracker).getByText("Error")).toBeInTheDocument();
    expect(within(tracker).getAllByText("Token expirado en Meta").length).toBeGreaterThanOrEqual(1);
    expect(within(tracker).getByRole("button", { name: "Reintentar envío" })).toBeInTheDocument();
  });

  it("loads social insights and reconnect prompt from Ver analíticas on /cuentas", async () => {
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: true, Buffer: false },
      accounts: [
        {
          id: "acc-ig-1", brand_id: null, platform: "Instagram", provider: "nex", handle: "@studio.nex",
          status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
        },
        {
          id: "acc-tt-1", brand_id: null, platform: "TikTok", provider: "nex", handle: "@studio.tt",
          status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
        },
      ],
    });
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/social/insights?accountId=acc-ig-1")) {
        return new Response(
          JSON.stringify({
            ok: true,
            platform: "Instagram",
            accountId: "acc-ig-1",
            handle: "@studio.nex",
            profile: { followers: 1240, following: 180, postsCount: 24, totalLikes: 420 },
            totals: { likes: 420, comments: 38, views: 0 },
            posts: [
              {
                id: "ig-post-1",
                title: "Lanzamiento de colección otoño",
                permalink: "https://instagram.com/p/abc123",
                type: "IMAGE",
                createdAt: "2026-12-10T10:00:00Z",
                likes: 210,
                comments: 19,
                views: null,
                shares: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/social/insights?accountId=acc-tt-1")) {
        return new Response(
          JSON.stringify({
            ok: false,
            needsReconnect: true,
            error: "Faltan permisos de analíticas.",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      renderRoute("/cuentas");
      const igButton = await screen.findByRole("button", { name: "Ver analíticas de @studio.nex" });
      const ttButton = await screen.findByRole("button", { name: "Ver analíticas de @studio.tt" });

      fireEvent.click(igButton);
      expect(await screen.findByText("Lanzamiento de colección otoño")).toBeInTheDocument();
      expect(screen.getByText((1240).toLocaleString("es-EC"))).toBeInTheDocument();

      fireEvent.click(ttButton);
      expect(await screen.findByText("Permisos adicionales requeridos")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Autorizar analíticas para @studio.tt" })).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows MCP origin badge on Biblioteca card and in Ficha de recurso", async () => {
    vi.mocked(listContentFn).mockResolvedValue([
      {
        id: "c-mcp-1",
        brand_id: null,
        title: "Reel generado desde MCP",
        description: "Resumen automático",
        script: "Escena 1",
        type: "video",
        state: "borrador",
        channels: "Instagram",
        asset_key: null,
        asset_name: null,
        asset_content_type: null,
        asset_size: null,
        scheduled_at: null,
        publish_account_id: null,
        schedule_status: null,
        schedule_error: null,
        source_kind: "mcp",
        source_client: "Hermes Agent",
        created_at: "2026-12-13T10:00:00Z",
        updated_at: "2026-12-13T10:00:00Z",
      },
    ]);

    renderRoute("/biblioteca");
    const cardButton = await screen.findByRole("button", { name: "Abrir Reel generado desde MCP" });
    expect(within(cardButton).getByText("MCP · Hermes Agent")).toBeInTheDocument();

    fireEvent.click(cardButton);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Origen")).toBeInTheDocument();
    expect(within(dialog).getByText("MCP · Hermes Agent")).toBeInTheDocument();
  });

  it("shows Publicar y programar panel with Aprobar pieza and Programar publicación in Ficha de recurso read mode", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: "#a9c094", archived_at: null, created_at: "2026-12-01T10:00:00Z", content_count: 1, account_count: 1 },
    ]);
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: false },
      accounts: [{
        id: "acc-ig-1", brand_id: "brand-1", platform: "Instagram", provider: "nex", handle: "@norte_ig",
        status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null,
      }],
    });
    vi.mocked(listContentFn).mockResolvedValue([
      {
        id: "c-video-1",
        brand_id: "brand-1",
        title: "Video listo para aprobar",
        description: "Desc",
        script: "Guion",
        type: "video",
        state: "borrador",
        channels: "Instagram",
        asset_key: "users/test/video.mp4",
        asset_name: "video.mp4",
        asset_content_type: "video/mp4",
        asset_size: 1024,
        scheduled_at: null,
        publish_account_id: null,
        schedule_status: null,
        schedule_error: null,
        created_at: "2026-12-13T10:00:00Z",
        updated_at: "2026-12-13T10:00:00Z",
      },
    ]);

    renderRoute("/biblioteca");
    const cardButton = await screen.findByRole("button", { name: "Abrir Video listo para aprobar" });
    expect(cardButton.querySelector("video.library-card-video")).not.toBeNull();
    fireEvent.click(cardButton);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("video.library-read-video")).toBeNull();
    const downloadLink = within(dialog).getByRole("link", { name: "Descargar video" });
    expect(downloadLink).toHaveAttribute("href", "/api/content/c-video-1/asset");
    expect(downloadLink).toHaveAttribute("download", "video.mp4");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reproducir en grande" }));
    const playerModal = await screen.findByRole("dialog", { name: "Reproductor de Video listo para aprobar" });
    expect(playerModal.querySelector("video.library-video-modal-player[controls]")).not.toBeNull();
    fireEvent.click(within(playerModal).getByRole("button", { name: "Cerrar reproductor" }));
    const panel = await screen.findByRole("region", { name: "Publicar y programar" });
    expect(within(panel).getByRole("button", { name: "Aprobar pieza" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Programar publicación" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Publicar Reel" })).toBeDisabled();
  });
  it("opens Añadir pieza modal next to Ordenar por in Biblioteca and generates copy with Gemini", async () => {
    vi.mocked(generateContentWithAiFn).mockResolvedValue({
      title: "Por qué el cielo de Marte cambia de color",
      description: "Dato rápido de astronomía listo para Reels. #ciencia #marte #curiosidades",
      script: "[Hook 0-3s] ¿Sabías esto de Marte?\n[Desarrollo] El polvo en suspensión...",
      channels: "Instagram · TikTok",
      model: "gemini-3.5-flash-lite",
    });

    const { container } = renderRoute("/biblioteca");
    const addButton = await screen.findByRole("button", { name: "Añadir pieza" });
    expect(container.querySelector(".library-toolbar")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Ordenar por" })).toBeInTheDocument();

    fireEvent.click(addButton);
    const modal = await screen.findByRole("dialog", { name: "Añadir pieza a Biblioteca" });
    fireEvent.change(within(modal).getByRole("textbox", { name: "Idea o enfoque para IA" }), { target: { value: "Cielo de Marte" } });
    fireEvent.click(within(modal).getByRole("button", { name: "Completar con IA" }));

    await waitFor(() => expect(within(modal).getByRole("textbox", { name: "Título de la nueva pieza" })).toHaveValue("Por qué el cielo de Marte cambia de color"));
    expect(within(modal).getByText(/Listo con gemini-3.5-flash-lite/)).toBeInTheDocument();

    fireEvent.click(within(modal).getByRole("button", { name: "Crear pieza" }));
    await waitFor(() => expect(createContentFn).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ title: "Por qué el cielo de Marte cambia de color" }),
    })));
  });
  it("renders single-line Cuentas row without brand select and shows styled Conexión correcta alert on verify", async () => {
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: false, TikTok: true, Buffer: false },
      accounts: [{
        id: "tt-1",
        brand_id: "brand-1",
        platform: "TikTok",
        provider: "nex",
        handle: "Sorprende Tu Mente",
        status: "conectada",
        connected_at: null,
        token_expires_at: null,
        last_checked_at: "2026-12-14T10:00:00Z",
        last_error: null,
      }],
    });
    vi.mocked(verifySocialAccountFn).mockResolvedValue({
      id: "tt-1",
      status: "conectada",
      handle: "Sorprende Tu Mente",
      last_checked_at: new Date().toISOString(),
      last_error: null,
    });

    const { container } = renderRoute("/cuentas");
    const tiktok = within(await screen.findByRole("region", { name: "Cuentas de TikTok" }));
    expect(tiktok.getByText("ST")).toBeInTheDocument();
    expect(tiktok.queryByRole("combobox")).not.toBeInTheDocument();
    expect(container.querySelector(".account-disconnect-row")).toBeNull();
    expect(tiktok.queryByText(/Verificada hace/)).not.toBeInTheDocument();

    fireEvent.click(tiktok.getByRole("button", { name: "Verificar" }));
    const verifyStatus = await screen.findByRole("status");
    expect(verifyStatus).toHaveTextContent("Conexión correcta");
    expect(verifyStatus).toHaveTextContent("Sorprende Tu Mente (TikTok)");
  });
  it("renders Google Gemini settings card in /ajustes with gemini-3.5-flash-lite default", async () => {
    renderRoute("/ajustes");
    expect(await screen.findByRole("heading", { name: "Inteligencia Artificial (Google Gemini)" })).toBeInTheDocument();
    const modelSelect = screen.getByRole("combobox", { name: /Modelo predeterminado/i });
    expect(modelSelect).toHaveValue("gemini-3.5-flash-lite");
  });
});
