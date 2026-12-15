"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** True when enough time has passed since the last refresh for another one to be worth it. */
export function shouldRefreshOnReturn(lastAt: number, now: number, minGapMs = 5000): boolean {
  return now - lastAt >= minGapMs;
}

// A deal's header (amount, estimation chip, buttons) is server-rendered. Something done on another page (the estimator marking a
// request ready) or in another tab does not reach it, so when the person comes back to this screen it re-reads the server render.
// router.refresh() keeps what is typed into the page, so an unsaved edit is not lost.
export function useRefreshOnReturn(minGapMs = 5000) {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const go = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (!shouldRefreshOnReturn(last, now, minGapMs)) return;
      last = now;
      router.refresh();
    };
    document.addEventListener("visibilitychange", go);
    window.addEventListener("focus", go);
    return () => { document.removeEventListener("visibilitychange", go); window.removeEventListener("focus", go); };
  }, [router, minGapMs]);
}
