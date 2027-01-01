"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { c } from "@/lib/theme";

export type Json = Record<string, unknown>;

/** GET a URL, again on reload() or when the URL changes. A stale answer never overwrites a newer one. */
export function useLoad<T = Json>(url: string | null) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: !!url });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (live) setState(r.ok ? { data: body as T, error: null, loading: false } : { data: null, error: body.error ?? "Could not load", loading: false });
      })
      .catch(() => { if (live) setState({ data: null, error: "Could not load", loading: false }); });
    return () => { live = false; };
  }, [url, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export async function send(url: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown): Promise<{ ok: boolean; data: Json; error: string }> {
  try {
    const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as Json;
    return { ok: r.ok, data, error: r.ok ? "" : String(data.error ?? "Could not save") };
  } catch {
    return { ok: false, data: {}, error: "Could not reach the server" };
  }
}

export const ErrorLine = ({ text }: { text?: string | null }) =>
  text ? <div role="alert" style={{ color: "var(--err-ink)", fontSize: 13, margin: "8px 0" }}>{text}</div> : null;

/** A document number, with a quiet "Return" after it when the document sends goods back. */
export const ReturnRef = ({ label, isReturn }: { label: string; isReturn: boolean }) => (
  <>{label}{isReturn && <span style={{ marginLeft: 6, fontSize: 11.5, fontWeight: 600, color: c.hint }}>Return</span>}</>
);

export const PendingNote = () => (
  <div role="alert" style={{ fontSize: 13, color: c.muted, padding: 12 }}>A database update is needed before Logistics can be used.</div>
);

export type Col<R> = { label: string; cell: (row: R) => React.ReactNode; right?: boolean };

/** A table on the desktop, one card per row on a phone. A row opens with `href` or `onOpen`. */
export function DataList<R>({ rows, cols, rowKey, href, onOpen, empty }: {
  rows: R[]; cols: Col<R>[]; rowKey: (r: R) => string; href?: (r: R) => string; onOpen?: (r: R) => void; empty?: React.ReactNode;
}) {
  if (rows.length === 0) return <>{empty ?? <div style={{ padding: 24, fontSize: 13, color: c.muted, textAlign: "center" }}>Nothing here yet</div>}</>;
  const th: React.CSSProperties = { padding: "8px 10px", fontSize: 11.5, color: c.hint, fontWeight: 700, textAlign: "left", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "9px 10px", fontSize: 13, borderBottom: "1px solid var(--line)", verticalAlign: "top" };
  const open = (r: R, content: React.ReactNode) =>
    href ? <Link href={href(r)} style={{ color: c.accent, textDecoration: "none" }}>{content}</Link>
    : onOpen ? <button type="button" onClick={() => onOpen(r)} style={{ all: "unset", cursor: "pointer", color: c.accent }}>{content}</button>
    : content;
  return (
    <>
      <div className="bpm-rows-table" style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr>{cols.map((col) => <th key={col.label} style={{ ...th, textAlign: col.right ? "right" : "left" }}>{col.label}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)}>
                {cols.map((col, i) => <td key={col.label} style={{ ...td, textAlign: col.right ? "right" : "left" }}>{i === 0 ? open(r, col.cell(r)) : col.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bpm-rows-cards bpm-tap" style={{ gap: 8 }}>
        {rows.map((r) => (
          <div key={rowKey(r)} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, fontSize: 13 }}>
            <div style={{ fontWeight: 700, marginBottom: 4, minHeight: 24 }}>{open(r, cols[0].cell(r))}</div>
            {cols.slice(1).map((col) => (
              <div key={col.label} style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 3 }}>
                <span style={{ color: c.hint }}>{col.label}</span><span style={{ textAlign: "right" }}>{col.cell(r)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null;
  return (
    <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", alignItems: "center", marginTop: 10, fontSize: 12.5 }}>
      <button type="button" className="bpm-btn bpm-btn-secondary bpm-btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span style={{ color: c.muted }}>{(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}</span>
      <button type="button" className="bpm-btn bpm-btn-secondary bpm-btn-sm" disabled={page * size >= total} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  );
}

export const qty = (v: unknown) => (v === null || v === undefined ? "—" : Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 }));
export const day = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—");
