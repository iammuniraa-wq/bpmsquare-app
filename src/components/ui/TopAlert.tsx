"use client";

import { useEffect, useRef } from "react";

// A message shown at the top of the screen and scrolled into view the moment it appears, so it is never left below the fold where
// nobody sees it (owner, 2026-12-13). The text says why something failed and what to do next.

export default function TopAlert({ message, tone = "error", guide = "top_alert" }: { message: string | null | undefined; tone?: "error" | "warn"; guide?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!message || !ref.current) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // Scroll the page to its top rather than scrollIntoView, which parks the alert behind the sticky headers.
    let el: HTMLElement | null = ref.current.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    (el ?? window).scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    ref.current.focus({ preventScroll: true });
  }, [message]);
  if (!message) return null;
  const err = tone === "error";
  return (
    <div ref={ref} role="alert" tabIndex={-1} data-guide={guide}
      style={{
        margin: "0 0 12px", padding: "10px 14px", borderRadius: 8, fontSize: 13, lineHeight: 1.45, outline: "none",
        background: err ? "var(--err-bg, var(--redbg))" : "var(--amberbg)", border: `1px solid ${err ? "var(--err-line, var(--redink))" : "var(--amberink)"}`,
        color: err ? "var(--err-ink, var(--redink))" : "var(--amberink)",
      }}>
      {message}
    </div>
  );
}
