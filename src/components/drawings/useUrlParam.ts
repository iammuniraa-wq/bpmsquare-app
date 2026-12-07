"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

/** One query parameter kept in the address (history.replaceState, no round trip), like useUrlTab does for the tab: a refresh or a shared link lands on the same selection. */
export function useUrlParam(key: string): [string | null, (value: string | null) => void] {
  const params = useSearchParams();
  const fromUrl = params.get(key);
  const [value, setValue] = useState<string | null>(fromUrl);
  useEffect(() => { setValue(fromUrl); }, [fromUrl]);
  const set = useCallback((v: string | null) => {
    setValue(v);
    try {
      const url = new URL(window.location.href);
      if (v) url.searchParams.set(key, v); else url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch { /* the address is a convenience; the selection still works */ }
  }, [key]);
  return [value, set];
}
