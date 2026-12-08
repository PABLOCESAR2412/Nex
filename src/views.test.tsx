/// <reference types="vitest/globals" />
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { beforeEach, vi } from "vitest";
import { routeTree } from "./routeTree.gen";
import { SessionShellSkeleton } from "./components/loading-skeletons";
import { resetBrandCache } from "./components/brand-context";
import { meFn } from "./lib/auth";
import { listBrandsFn } from "./lib/brands";
import { listContentFn } from "./lib/content";
import { getPublishOverviewFn } from "./lib/publish-overview";
import { listSocialAccountsFn } from "./lib/social";
import { listRegisteredUsersFn } from "./lib/user-admin-client";

vi.mock("./lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/auth")>();
  return {
    ...actual,
    meFn: vi.fn().mockResolvedValue({ id: "test-user", name: "Pablo", email: "pablo@example.test", password_change_required: false }),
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
vi.mock("./lib/publish-overview", () => ({ getPublishOverviewFn: vi.fn() }));
vi.mock("./lib/content", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/content")>(),
  listContentFn: vi.fn(),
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
    vi.mocked(listBrandsFn).mockReset().mockResolvedValue([]);
    vi.mocked(listRegisteredUsersFn).mockReset().mockResolvedValue({ status: "not_configured" });
    vi.mocked(listSocialAccountsFn).mockReset().mockResolvedValue({ configured: { Instagram: false, TikTok: false, Buffer: false }, accounts: [] });
    vi.mocked(getPublishOverviewFn).mockReset().mockResolvedValue({ attention: [], awaiting: [], metrics: [] });
    vi.mocked(listContentFn).mockReset().mockResolvedValue([]);
  });
  it("checks the session only once while navigating between studio views", async () => {
    renderRoute("/");
    await screen.findByRole("heading", { name: /tu estudio de contenido/i });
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
    await waitFor(() => expect(screen.getByRole("heading", { name: /tu estudio de contenido/i })).toBeInTheDocument());
    const nav = screen.getByRole("navigation");
    expect(within(nav).queryByRole("link", { name: "Despliegues" })).not.toBeInTheDocument();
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
  it("renders calendar", async () => {
    renderRoute("/calendario");
    await waitFor(() => expect(screen.getByRole("heading", { name: /calendario/i })).toBeInTheDocument());
  });
  it("renders library", async () => {
    renderRoute("/biblioteca");
    await waitFor(() => expect(screen.getByRole("heading", { name: /biblioteca/i })).toBeInTheDocument());
  });
  it("renders accounts", async () => {
    renderRoute("/cuentas");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Cuentas" })).toBeInTheDocument());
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
  it("imports Buffer channels on request and keeps them separate from direct accounts", async () => {
    const summary = { brand_id: null, status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null };
    const configured = { Instagram: true, TikTok: false, Buffer: true };
    const direct = { ...summary, platform: "Instagram", provider: "nex", id: "ig-direct", handle: "@estudio" } as const;
    vi.mocked(listSocialAccountsFn)
      .mockResolvedValueOnce({ configured, accounts: [direct] })
      .mockResolvedValueOnce({
        configured,
        accounts: [
          direct,
          { ...summary, platform: "Instagram", provider: "buffer", id: "ig-buffer", handle: "@estudio" },
          { ...summary, platform: "TikTok", provider: "buffer", id: "tt-buffer", handle: "@otra-cuenta", status: "requiere_atencion" },
        ],
      });
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true, synced: 2 }));
    vi.stubGlobal("fetch", fetch);
    try {
      renderRoute("/cuentas");
      const buffer = within(await screen.findByRole("region", { name: "Cuentas de Buffer" }));
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.click(buffer.getByRole("button", { name: "Sincronizar canales" }));
      expect(await buffer.findByText("Instagram · Buffer")).toBeInTheDocument();
      expect(buffer.getByText("TikTok · Buffer")).toBeInTheDocument();
      expect(buffer.getByText("Requiere atención")).toBeInTheDocument();
      const instagram = within(screen.getByRole("region", { name: "Cuentas de Instagram" }));
      expect(instagram.getByText("Instagram · Conexión directa")).toBeInTheDocument();
      expect(instagram.queryByText("Instagram · Buffer")).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledWith("/api/social/buffer/sync", { method: "POST" });
      expect(screen.getByText("Se sincronizaron 2 canales de Buffer.")).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("requires confirmation and checks the specific Buffer destination selected in the library", async () => {
    const account = { brand_id: null, status: "conectada", connected_at: null, token_expires_at: null, last_checked_at: null, last_error: null };
    vi.mocked(listSocialAccountsFn).mockResolvedValue({
      configured: { Instagram: true, TikTok: false, Buffer: true },
      accounts: [
        { ...account, id: "ig-direct", platform: "Instagram", handle: "@estudio", provider: "nex" },
        { ...account, id: "ig-buffer", platform: "Instagram", handle: "@estudio", provider: "buffer" },
        { ...account, id: "tt-buffer", platform: "TikTok", handle: "@otra-cuenta", provider: "buffer" },
      ],
    });
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "video-id", brand_id: null, title: "Video aprobado", description: "Texto guardado", script: null, type: "video",
      state: "aprobada", channels: null, asset_key: "private-key", asset_name: "video.mp4",
      asset_content_type: "video/mp4", asset_size: 100, scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-11-26T10:00:00Z", updated_at: "2026-11-26T10:00:00Z",
    }]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ jobId: "buffer-job", status: "awaiting_user", detail: "Aprueba esta publicación en Buffer." }))
      .mockResolvedValueOnce(Response.json({ jobId: "buffer-job", status: "published" }));
    vi.stubGlobal("fetch", fetch);
    try {
      renderRoute("/biblioteca");
      fireEvent.click(await screen.findByRole("button", { name: "Abrir" }));
      const destination = await screen.findByRole("combobox", { name: "Cuenta de destino" });
      expect(within(destination).getByRole("option", { name: "Instagram · @estudio · Conexión directa" })).toBeInTheDocument();
      expect(within(destination).getByRole("option", { name: "Instagram · @estudio · Buffer" })).toBeInTheDocument();
      expect(within(destination).getByRole("option", { name: "TikTok · @otra-cuenta · Buffer" })).toBeInTheDocument();

      fireEvent.change(destination, { target: { value: "ig-buffer" } });
      const send = screen.getByRole("button", { name: "Enviar a Buffer" });
      fireEvent.click(send);
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.click(send);
      expect(await screen.findByText("Aprueba esta publicación en Buffer.")).toBeInTheDocument();
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Video aprobado"));
      expect(fetch).toHaveBeenNthCalledWith(1, "/api/social/buffer/publish", expect.objectContaining({
        body: JSON.stringify({ action: "start", contentId: "video-id", accountId: "ig-buffer" }),
      }));

      fireEvent.click(screen.getByRole("button", { name: "Consultar estado" }));
      expect(await screen.findByText("Video publicado para @estudio en Instagram.")).toBeInTheDocument();
      expect(fetch).toHaveBeenNthCalledWith(2, "/api/social/buffer/publish", expect.objectContaining({
        body: JSON.stringify({ action: "check", jobId: "buffer-job" }),
      }));
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Duplicar" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Versiones" })).toBeInTheDocument();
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
  it("shows the registered-users section in settings", async () => {
    renderRoute("/ajustes");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Usuarios registrados" })).toBeInTheDocument());
  });
  it("shows registered-user details for an authorized administrator", async () => {
    vi.mocked(listRegisteredUsersFn).mockResolvedValue({
      status: "ready",
      total: 1,
      truncated: false,
      users: [{ name: "Ana", email: "ana@example.test", created_at: "2026-11-14 10:00:00", active_sessions: 1 }],
    });
    renderRoute("/ajustes");
    expect(await screen.findByText("ana@example.test")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Sesiones activas" })).toBeInTheDocument();
  });
  it("shows the active brand selector in the shell when brands exist", async () => {
    vi.mocked(listBrandsFn).mockResolvedValue([
      { id: "brand-1", name: "Estudio Norte", description: null, color: null, archived_at: null, created_at: "2026-12-01 10:00:00", content_count: 2, account_count: 1 },
      { id: "brand-2", name: "Café Sur", description: "Canal secundario", color: "#a9c094", archived_at: null, created_at: "2026-12-02 10:00:00", content_count: 0, account_count: 0 },
    ]);
    renderRoute("/");
    const select = await screen.findByRole("combobox", { name: "Marca activa" });
    expect(within(select).getByRole("option", { name: "Todas las marcas" })).toBeInTheDocument();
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

    const chip = screen.getByRole("button", { name: /Sin fecha/i });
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
  it("expands the editor when clicking Abrir and shows the Título field", async () => {
    vi.mocked(listContentFn).mockResolvedValue([{
      id: "c-edit", brand_id: null, title: "Pieza editable", description: null, script: null, type: "video",
      state: "borrador", channels: null, asset_key: null, asset_name: null, asset_content_type: null, asset_size: null,
      scheduled_at: null, publish_account_id: null, schedule_status: null, schedule_error: null,
      created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-06T10:00:00Z",
    }]);
    renderRoute("/biblioteca");
    expect(await screen.findByText("Pieza editable")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Título" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
    expect(screen.getByRole("textbox", { name: "Título" })).toHaveValue("Pieza editable");
    expect(screen.getByRole("button", { name: "Cerrar" })).toBeInTheDocument();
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
});
