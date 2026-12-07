"use client";

import { useEffect, useState, useTransition, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import s from "./home.module.css";

// The home's project filter re-reads the whole page on the server, which takes a moment. Without this a click looked like nothing happened
// (the menu stayed open, the old figures stayed put) until the answer arrived. Now the menu closes at once, the pill names the chosen
// project and a bar runs along the top until the new figures are in.

const EVENT = "home:filter-pending";

export function HomeFilterLink({ href, className, title, label, guide, ariaLabel, children }: {
  href: string; className?: string; title?: string; label?: string; guide?: string; ariaLabel?: string; children: ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: pending ? { label: label ?? null } : null }));
  }, [pending, label]);
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const menu = e.currentTarget.closest("details");
    if (menu) menu.open = false;
    start(() => router.push(href, { scroll: false }));
  };
  return <a href={href} className={className} title={title} aria-label={ariaLabel} aria-busy={pending || undefined} data-guide={guide} onClick={go}>{children}</a>;
}

/** A thin bar along the top and a "Loading <project>…" pill while the filtered page is on its way. */
export function HomeFilterPending() {
  const [state, setState] = useState<{ label: string | null } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setState((e as CustomEvent<{ label: string | null } | null>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!state) return null;
  return (
    <>
      <div className={s.pendingBar} role="progressbar" aria-label="Loading" />
      <span className={`${s.pill} ${s.pillOn}`} role="status">Loading{state.label ? ` ${state.label}` : ""}…</span>
    </>
  );
}
