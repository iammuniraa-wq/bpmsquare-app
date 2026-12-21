"use client";

import { useSyncExternalStore } from "react";

/** True on a phone-sized window (860 px and under); false on the server. */
export function useNarrow(max = 860): boolean {
  return useSyncExternalStore(
    (cb) => { const q = window.matchMedia(`(max-width: ${max}px)`); q.addEventListener("change", cb); return () => q.removeEventListener("change", cb); },
    () => window.matchMedia(`(max-width: ${max}px)`).matches,
    () => false,
  );
}
