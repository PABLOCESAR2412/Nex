import { describe, expect, it } from "vitest";
import {
  countLibraryFilters,
  LIBRARY_FILTER_LABELS,
  LIBRARY_FILTERS,
  matchesLibraryFilter,
  type LibraryFilterItem,
} from "./library-filters";

const base: LibraryFilterItem = {
  state: "borrador",
  scheduled_at: null,
  schedule_error: null,
  schedule_status: null,
  asset_key: "users/u1/content/c1/video.mp4",
};

describe("library filters", () => {
  it("defines labels for every filter", () => {
    expect(Object.keys(LIBRARY_FILTER_LABELS)).toEqual([...LIBRARY_FILTERS]);
  });

  it("matches todas for every item", () => {
    expect(matchesLibraryFilter(base, "todas")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "publicada", asset_key: null }, "todas")).toBe(true);
  });

  it("matches sin_fecha only when unscheduled and not published", () => {
    expect(matchesLibraryFilter(base, "sin_fecha")).toBe(true);
    expect(matchesLibraryFilter({ ...base, scheduled_at: "2026-12-10T10:00:00Z" }, "sin_fecha")).toBe(false);
    expect(matchesLibraryFilter({ ...base, state: "publicada" }, "sin_fecha")).toBe(false);
  });

  it("matches por_revisar for borrador and en_revision", () => {
    expect(matchesLibraryFilter({ ...base, state: "borrador" }, "por_revisar")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "en_revision" }, "por_revisar")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "aprobada" }, "por_revisar")).toBe(false);
  });

  it("matches listas for approved pieces without scheduled_at", () => {
    expect(matchesLibraryFilter({ ...base, state: "aprobada", scheduled_at: null }, "listas")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "aprobada", scheduled_at: "2026-12-10T10:00:00Z" }, "listas")).toBe(false);
    expect(matchesLibraryFilter({ ...base, state: "borrador", scheduled_at: null }, "listas")).toBe(false);
  });

  it("matches programadas for programada state or scheduled non-published items", () => {
    expect(matchesLibraryFilter({ ...base, state: "programada" }, "programadas")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "aprobada", scheduled_at: "2026-12-10T10:00:00Z" }, "programadas")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "publicada", scheduled_at: "2026-12-10T10:00:00Z" }, "programadas")).toBe(false);
  });

  it("matches publicadas only for publicada state", () => {
    expect(matchesLibraryFilter({ ...base, state: "publicada" }, "publicadas")).toBe(true);
    expect(matchesLibraryFilter({ ...base, state: "aprobada" }, "publicadas")).toBe(false);
  });

  it("matches con_error when schedule_error is set or schedule_status is failed", () => {
    expect(matchesLibraryFilter({ ...base, schedule_error: "Token expirado" }, "con_error")).toBe(true);
    expect(matchesLibraryFilter({ ...base, schedule_status: "failed" }, "con_error")).toBe(true);
    expect(matchesLibraryFilter({ ...base, schedule_status: "pending" }, "con_error")).toBe(false);
  });

  it("matches sin_archivo when asset_key is missing and not published", () => {
    expect(matchesLibraryFilter({ ...base, asset_key: null, state: "borrador" }, "sin_archivo")).toBe(true);
    expect(matchesLibraryFilter({ ...base, asset_key: null, state: "publicada" }, "sin_archivo")).toBe(false);
    expect(matchesLibraryFilter(base, "sin_archivo")).toBe(false);
  });

  it("counts all filters across items", () => {
    const items: LibraryFilterItem[] = [
      { state: "borrador", scheduled_at: null, schedule_error: null, schedule_status: null, asset_key: null },
      { state: "aprobada", scheduled_at: null, schedule_error: null, schedule_status: null, asset_key: "k1" },
      { state: "programada", scheduled_at: "2026-12-10T10:00:00Z", schedule_error: "Fallo", schedule_status: "failed", asset_key: "k2" },
      { state: "publicada", scheduled_at: "2026-12-01T10:00:00Z", schedule_error: null, schedule_status: "done", asset_key: null },
    ];
    expect(countLibraryFilters(items)).toEqual({
      todas: 4,
      sin_fecha: 2,
      por_revisar: 1,
      listas: 1,
      programadas: 1,
      publicadas: 1,
      con_error: 1,
      sin_archivo: 1,
    });
  });
});
