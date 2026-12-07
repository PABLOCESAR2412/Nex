export const LIBRARY_FILTERS = [
  "todas",
  "sin_fecha",
  "por_revisar",
  "listas",
  "programadas",
  "publicadas",
  "con_error",
  "sin_archivo",
] as const;

export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];

export const LIBRARY_FILTER_LABELS: Record<LibraryFilter, string> = {
  todas: "Todas",
  sin_fecha: "Sin fecha",
  por_revisar: "Por revisar",
  listas: "Listas para publicar",
  programadas: "Programadas",
  publicadas: "Publicadas",
  con_error: "Con error",
  sin_archivo: "Sin archivo",
};

export type LibraryFilterItem = {
  state: string;
  scheduled_at: string | null;
  schedule_error: string | null;
  schedule_status: string | null;
  asset_key: string | null;
};

export function matchesLibraryFilter(item: LibraryFilterItem, filter: LibraryFilter): boolean {
  switch (filter) {
    case "todas":
      return true;
    case "sin_fecha":
      return !item.scheduled_at && item.state !== "publicada";
    case "por_revisar":
      return item.state === "borrador" || item.state === "en_revision";
    case "listas":
      return item.state === "aprobada" && !item.scheduled_at;
    case "programadas":
      return item.state === "programada" || (!!item.scheduled_at && item.state !== "publicada");
    case "publicadas":
      return item.state === "publicada";
    case "con_error":
      return !!item.schedule_error || item.schedule_status === "failed";
    case "sin_archivo":
      return !item.asset_key && item.state !== "publicada";
  }
}

export function countLibraryFilters(items: readonly LibraryFilterItem[]): Record<LibraryFilter, number> {
  const counts = {
    todas: 0,
    sin_fecha: 0,
    por_revisar: 0,
    listas: 0,
    programadas: 0,
    publicadas: 0,
    con_error: 0,
    sin_archivo: 0,
  } satisfies Record<LibraryFilter, number>;

  for (const item of items) {
    for (const filter of LIBRARY_FILTERS) {
      if (matchesLibraryFilter(item, filter)) counts[filter] += 1;
    }
  }
  return counts;
}
