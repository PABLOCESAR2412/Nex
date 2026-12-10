import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { listBrandsFn, type Brand } from "../lib/brands";
import { useStudioSession } from "./studio-session";

export type BrandContextValue = {
  brands: Brand[];
  loading: boolean;
  activeBrandId: string | null;
  activeBrand: Brand | null;
  setActiveBrandId: (brandId: string | null) => void;
  refreshBrands: () => Promise<void>;
};

const STORAGE_KEY = "nex-brand";
const BrandContext = createContext<BrandContextValue | null>(null);

let cachedUserId: string | null = null;
let cachedBrands: Brand[] | null = null;
let cachedRequest: Promise<Brand[]> | null = null;

export function resetBrandCache() {
  cachedUserId = null;
  cachedBrands = null;
  cachedRequest = null;
}

function readStoredBrandId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return !value || value === "all" ? null : value;
  } catch {
    return null;
  }
}

function writeStoredBrandId(brandId: string | null) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, brandId ?? "all");
  } catch {}
}

function resolveValidBrandId(current: string | null, brands: Brand[]): string | null {
  if (!current) return null;
  return brands.some((brand) => brand.id === current) ? current : null;
}

export function BrandProvider({ children }: { children: ReactNode }) {
  const { user } = useStudioSession();
  const userId = user?.id ?? null;

  if (cachedUserId !== userId) {
    cachedUserId = userId;
    cachedBrands = null;
    cachedRequest = null;
  }

  const [brands, setBrands] = useState<Brand[]>(() => cachedBrands ?? []);
  const [loading, setLoading] = useState<boolean>(() => Boolean(userId) && cachedBrands === null);
  const [activeBrandId, setActiveBrandIdState] = useState<string | null>(() => readStoredBrandId());

  useEffect(() => {
    if (!userId) {
      setBrands([]);
      setLoading(false);
      return;
    }
    if (cachedBrands !== null) {
      const valid = resolveValidBrandId(readStoredBrandId(), cachedBrands);
      setBrands(cachedBrands);
      setLoading(false);
      setActiveBrandIdState(valid);
      if (readStoredBrandId() !== valid) writeStoredBrandId(valid);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const request = (cachedRequest ??= listBrandsFn().then((list) => {
      if (cachedUserId === userId) cachedBrands = list;
      return list;
    }).catch((error) => {
      if (cachedRequest === request) cachedRequest = null;
      throw error;
    }));

    request
      .then((list) => {
        if (cancelled) return;
        setBrands(list);
        setLoading(false);
        const stored = readStoredBrandId();
        const valid = resolveValidBrandId(stored, list);
        setActiveBrandIdState(valid);
        if (stored !== valid) writeStoredBrandId(valid);
      })
      .catch(() => {
        if (cancelled) return;
        setBrands([]);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [userId]);

  const setActiveBrandId = useCallback((brandId: string | null) => {
    const nextId = brandId || null;
    setActiveBrandIdState(nextId);
    writeStoredBrandId(nextId);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("nex-brand-change"));
    }
  }, []);

  const refreshBrands = useCallback(async () => {
    const requestUserId = userId;
    if (!requestUserId) return;
    const request = listBrandsFn()
      .then((list) => {
        if (cachedUserId === requestUserId) cachedBrands = list;
        return list;
      })
      .catch((error) => {
        if (cachedRequest === request) cachedRequest = null;
        throw error;
      });
    cachedRequest = request;
    const list = await request;
    if (cachedUserId !== requestUserId) return;
    setBrands(list);
    setLoading(false);
    setActiveBrandIdState((current) => {
      const valid = resolveValidBrandId(current, list);
      if (valid !== current) {
        writeStoredBrandId(valid);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("nex-brand-change"));
        }
      }
      return valid;
    });
  }, [userId]);

  const activeBrand = useMemo(
    () => brands.find((brand) => brand.id === activeBrandId) ?? null,
    [brands, activeBrandId],
  );

  const value = useMemo<BrandContextValue>(
    () => ({ brands, loading, activeBrandId, activeBrand, setActiveBrandId, refreshBrands }),
    [brands, loading, activeBrandId, activeBrand, setActiveBrandId, refreshBrands],
  );

  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

export function useBrands(): BrandContextValue {
  const context = useContext(BrandContext);
  if (!context) throw new Error("useBrands must be used inside BrandProvider");
  return context;
}
