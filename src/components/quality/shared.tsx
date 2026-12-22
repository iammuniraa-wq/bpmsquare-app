"use client";

import { useCallback, useEffect, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import css from "./Quality.module.css";

/** A call to a quality route: the data, or the message to show. Never throws. */
export async function send<T = Record<string, unknown>>(url: string, method = "GET", body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const init: RequestInit = { method };
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "Content-Type": "application/json" }; }
    const res = await fetch(url, init);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: (json as { error?: string }).error ?? "Something went wrong. Try again." };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: "No connection. Try again." };
  }
}

export function useLoad<T>(url: string | null): { data: T | null; error: string; loading: boolean; reload: () => Promise<void>; setData: (v: T) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!!url);
  const reload = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    const r = await send<T>(url);
    setLoading(false);
    if (r.ok) { setData(r.data); setError(""); } else setError(r.error);
  }, [url]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

/** A block that opens and closes and remembers it for this viewer. */
export function Fold({ id, title, count, alert, defaultOpen = false, open: forced, onToggle, info, action, guide, children }: {
  id: string; title: string; count?: React.ReactNode; alert?: boolean; defaultOpen?: boolean;
  /** Controlled mode (one section open at a time). */
  open?: boolean; onToggle?: () => void;
  info?: string; action?: React.ReactNode; guide?: string; children: React.ReactNode;
}) {
  const key = `bpm.quality.${id}`;
  const [own, setOwn] = useState(defaultOpen);
  const controlled = forced !== undefined;
  useEffect(() => {
    if (controlled) return;
    try {
      const stored = localStorage.getItem(key);
      if (stored !== null) setOwn(stored === "1");
    } catch { /* the default stands */ }
  }, [key, controlled]);
  const open = controlled ? forced : own;
  const toggle = () => {
    if (controlled) { onToggle?.(); return; }
    setOwn((v) => {
      try { localStorage.setItem(key, v ? "0" : "1"); } catch { /* see above */ }
      return !v;
    });
  };
  return (
    <section className={css.fold}>
      <div className={css.foldHead}>
        <button type="button" className={css.foldButton} aria-expanded={open} onClick={toggle} data-guide={guide ?? `quality.fold.${id}`}>
          <Chevron />
          <span>{title}</span>
          {count !== undefined && <span className={css.foldCount}>{count}</span>}
          {alert && <span className={css.dot} role="img" aria-label="Has a failure" />}
        </button>
        {info && <InfoTip label={title}>{info}</InfoTip>}
        {action}
      </div>
      {open && <div className={css.foldBody}>{children}</div>}
    </section>
  );
}

const Chevron = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
);

export const CameraIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
);
export const CrossIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);
export const ArrowIcon = ({ up }: { up?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={up ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} /></svg>
);

/** Pages of a long list: 20 rows and "Show all". */
export function useShowAll<T>(rows: readonly T[], first = 20): { shown: T[]; more: React.ReactNode } {
  const [all, setAll] = useState(false);
  return {
    shown: all ? [...rows] : rows.slice(0, first),
    more: !all && rows.length > first
      ? <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md" onClick={() => setAll(true)}>Show all {rows.length}</button>
      : null,
  };
}

export const day = (iso: string | null | undefined): string =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
export const when = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
