"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import TabTitle from "@/components/TabTitle";
import { send } from "../kit";
import { signal } from "./ScanField";
import type { ScanHit } from "@/lib/logistics/scanServer";

/** One task, full width, the next action fixed at the bottom. */
export default function Shell({ title, error, ok, children, action }: { title: string; error?: string | null; ok?: string | null; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="bpm-tap" style={{ maxWidth: 560, margin: "0 auto", fontSize: 16 }}>
      <TabTitle title={title} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h1 style={{ fontSize: 20, margin: 0 }}>{title}</h1>
        <Link href={ROUTES.logisticsMobile} style={{ color: "var(--accent)", minHeight: 44, display: "inline-flex", alignItems: "center" }}>All tasks</Link>
      </div>
      {error && <div role="alert" style={{ background: "var(--err-ink)", color: "var(--surface)", borderRadius: 10, padding: 12, marginBottom: 10 }}>{error}</div>}
      {ok && !error && <div role="status" style={{ border: "2px solid var(--accent)", borderRadius: 10, padding: 12, marginBottom: 10 }}>{ok}</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>{children}</div>
      {action && <div style={{ position: "sticky", bottom: 0, padding: "10px 0", background: "var(--surface)", display: "flex", gap: 8, justifyContent: "stretch", flexDirection: "column" }}>{action}</div>}
    </div>
  );
}

export const cardStyle: React.CSSProperties = { border: "1px solid var(--line)", borderRadius: 12, padding: 14, textAlign: "left", width: "100%", background: "var(--surface)", color: "inherit", fontSize: 16, minHeight: 48, cursor: "pointer", display: "block", textDecoration: "none" };

/** Resolves a code; beeps and reports when nothing matches. */
export async function lookup(code: string, warehouseId: string | null, fail: (m: string) => void): Promise<ScanHit | null> {
  const r = await fetch(`/api/logistics/scan?code=${encodeURIComponent(code)}${warehouseId ? `&warehouse_id=${warehouseId}` : ""}`, { cache: "no-store" });
  const body = await r.json().catch(() => ({}));
  signal(r.ok);
  if (!r.ok) { fail(body.error ?? "Nothing matches that code"); return null; }
  return body as ScanHit;
}

/** POST or PATCH with the beep, returning whether it worked. */
export async function act(url: string, method: "POST" | "PATCH", body: unknown, fail: (m: string) => void) {
  fail("");
  const r = await send(url, method, body);
  signal(r.ok);
  if (!r.ok) fail(r.error);
  return r.ok ? r.data : null;
}

/** The warehouse this device works in, remembered on the device. */
export function useDeviceWarehouse(): [string, (id: string) => void] {
  const [id, setId] = useState("");
  useEffect(() => { try { setId(localStorage.getItem("bpm.lg.warehouse") ?? ""); } catch { /* storage off */ } }, []);
  return [id, (next: string) => { setId(next); try { localStorage.setItem("bpm.lg.warehouse", next); } catch { /* storage off */ } }];
}
