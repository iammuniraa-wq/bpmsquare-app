"use client";

import { useEffect, useState } from "react";
import { c } from "@/lib/theme";
import InfoTip from "@/components/ui/InfoTip";
import { useCurrency } from "@/lib/tenant-context";
import { moneyFormatter } from "@/lib/currency";
import { orderEstimatePicks } from "@/lib/estimator/pickOrder";

// "Price with estimate": pick one of this workspace's estimates to price a single quote line (the line takes the estimate's selling
// price, see lib/estimator/lineEstimate.ts). Reads the tenant-scoped GET /api/estimates; nothing is written here.

/** `cost` is the estimate's cost before margin (totals.cost_total), so a line priced from it can carry its internal cost too. */
export type PickedEstimate = { id: string; ref: string | null; name: string; price: number; cost?: number | null };
type Row = { id: string; ref: string | null; name: string; status: string; account_id: string | null; opportunity_id?: string | null; account_name: string | null; totals: { price?: number; cost_total?: number } | null };

export default function PriceWithEstimateDialog({ onClose, onPick, accountId, opportunityId, newEstimateHref }: {
  onClose: () => void;
  onPick: (e: PickedEstimate) => void;
  accountId?: string;
  /** The deal the line belongs to: its own estimates are listed first. */
  opportunityId?: string;
  newEstimateHref: string;
}) {
  const cur = useCurrency();
  const money = moneyFormatter(cur, { maximumFractionDigits: 0 });
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let off = false;
    const t = setTimeout(() => {
      const p = new URLSearchParams({ page_size: "100", sort: "created_at", dir: "desc" });
      if (q.trim()) p.set("q", q.trim());
      fetch(`/api/estimates?${p}`).then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (off) return;
        if (!r.ok) { setError(j.error ?? "Could not load estimates."); setRows([]); return; }
        setError("");
        const list = (j.estimates ?? []) as Row[];
        setRows(list);
      }).catch(() => { if (!off) { setError("Could not load estimates."); setRows([]); } });
    }, q ? 250 : 0);
    return () => { off = true; clearTimeout(t); };
  }, [q]);

  // This deal's estimates, then this customer's; the rest only when searching or on "Show all".
  const ordered = rows ? orderEstimatePicks(rows, { opportunityId, accountId }) : null;
  const searching = q.trim().length > 0;
  const narrowed = !!ordered && !searching && !showAll && ordered.related.length > 0;
  const visible = ordered ? (narrowed ? ordered.related : [...ordered.related, ...ordered.others]) : null;

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.35)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div role="dialog" aria-modal="true" aria-label="Price with estimate" data-guide="price-with-estimate-dialog" onClick={(e) => e.stopPropagation()}
        style={{ background: c.panel, borderRadius: 12, width: 560, maxWidth: "100%", maxHeight: "90vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,.35)" }}>
        <div style={{ padding: "14px 18px", borderBottom: `1px solid ${c.line}`, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: c.ink, display: "flex", alignItems: "center", gap: 6 }}>
            Price with estimate
            <InfoTip label="Price with estimate">The line takes the estimate&apos;s selling price (before tax). With a quantity on the line, the price is shared across it as a unit price.</InfoTip>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: "none", border: "none", fontSize: 18, color: c.hint, cursor: "pointer", minWidth: 44, minHeight: 44 }}>✕</button>
        </div>
        <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
          <input data-guide="price-with-estimate-search" style={{ border: `1px solid ${c.line}`, background: c.panel, color: c.ink, borderRadius: 8, padding: "8px 10px", fontSize: 13, minHeight: 44, width: "100%", boxSizing: "border-box" }} placeholder="Search by reference or name" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {error && <div role="alert" style={{ fontSize: 12.5, color: "var(--err-ink)" }}>{error}</div>}
          {visible === null ? <div style={{ fontSize: 12.5, color: c.hint }}>Loading…</div>
            : visible.length === 0 && !error ? <div style={{ fontSize: 12.5, color: c.muted }}>No estimates yet. Use New estimate, then come back and pick it.</div>
            : (
              <div style={{ display: "flex", flexDirection: "column", border: `1px solid ${c.line}`, borderRadius: 8, overflow: "hidden" }}>
                {visible.map((e) => {
                  const price = Number(e.totals?.price ?? 0);
                  const usable = price > 0;
                  return (
                    <button key={e.id} type="button" disabled={!usable} onClick={() => onPick({ id: e.id, ref: e.ref, name: e.name, price, cost: e.totals?.cost_total ?? null })}
                      title={usable ? "Use this estimate's price on the line" : "This estimate has no price yet"}
                      style={{ textAlign: "left", background: "none", border: "none", borderBottom: `1px solid ${c.line}`, padding: "10px 12px", minHeight: 44, cursor: usable ? "pointer" : "not-allowed", opacity: usable ? 1 : 0.55, display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: c.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.ref ?? "Estimate"} · {e.name}</span>
                        <span style={{ display: "block", fontSize: 11.5, color: c.muted }}>{e.account_name ?? "No customer"} · {e.status}</span>
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: c.ink, whiteSpace: "nowrap" }}>{usable ? money(price) : "—"}</span>
                    </button>
                  );
                })}
              </div>
            )}
          {narrowed && ordered && ordered.others.length > 0 && (
            <button type="button" onClick={() => setShowAll(true)} data-guide="price-with-estimate-all" style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, fontSize: 12.5, fontWeight: 600, color: c.accent, cursor: "pointer", minHeight: 44 }}>
              Show all estimates ({ordered.others.length} more)
            </button>
          )}
          <a href={newEstimateHref} target="_blank" rel="noopener" data-guide="price-with-estimate-new" style={{ fontSize: 12.5, fontWeight: 600, color: c.accent, minHeight: 44, display: "inline-flex", alignItems: "center" }}>
            New estimate ↗
          </a>
        </div>
      </div>
    </div>
  );
}
