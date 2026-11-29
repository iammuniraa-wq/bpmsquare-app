"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { useCurrency } from "@/lib/tenant-context";
import { formatMoney } from "@/lib/currency";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { useFeel } from "@/components/FeelProvider";
import { ESTIMATE_TIPS } from "@/lib/tender/estimates/tips";
import { SEVERAL_PARTS_TEXT } from "@/lib/tender/estimates/rules";
import { COST_FOR_BOQ_LABEL } from "@/lib/estimator/tenderEstimate";
import type { EstimateTenderContext } from "@/lib/tender/estimates/context";
import MissingRfqButton from "./MissingRfqButton";
import { postReprice, unconfirmed } from "./quantityGuard";

// The strip at the top of an estimate that was made for a tender deal (GCC tender deals, slice 3c-1): "Tender: OPP-0011" with the way
// back, the BOQ lines this estimate prices (a build-up waiting to be used, an estimate that changed since, a line an award re-priced),
// and "Raise RFQ for missing costs". Drawn only for an estimate with a tender deal in a workspace with the edition; a standard
// estimate's page does not contain it. Costs are internal and stay on this screen.
//
// It is compact on purpose (owner, 2026-11-29: the old block of stat cards pushed the estimate off the screen): the tender and the way
// back on one row, then one row per thing that needs a person, each with its action. Nothing is drawn for a count of zero. A BOQ line
// that is linked but not yet priced from the estimate is "waiting", never "priced", and no cost figure is shown for it: until its part
// is picked or the estimate is applied, the estimate's total is not that line's cost.

export default function TenderEstimateStrip({ ctx, estimateId, canEdit }: { ctx: EstimateTenderContext; estimateId: string; canEdit: boolean }) {
  const router = useRouter();
  const cur = useCurrency();
  const money = (n: number) => formatMoney(n, cur, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const { toast, confirm } = useFeel();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const base = `/api/opportunities/${ctx.deal.id}/tender/estimates`;
  const dealHref = `/pipeline/${ctx.deal.id}`;
  const itemNo = (l: EstimateTenderContext["links"][number]) => l.item_no ?? l.item.split(" ")[0];
  // Back goes to where the person came from: the one BOQ line this estimate prices (its panel opens), else the BOQ, else Costing.
  const only = ctx.links.length === 1 ? ctx.links[0] : null;
  const backHref = only ? `${dealHref}?tab=boq&row=${only.boq_id}` : ctx.links.length > 1 ? `${dealHref}?tab=boq` : `${dealHref}?tab=costing`;
  // The one waiting line is named on its own row, so the way back does not repeat its number.
  const backLabel = only ? (only.waiting ? "← Back to the BOQ line" : `← Back to BOQ line ${itemNo(only)}`) : ctx.links.length > 1 ? "← Back to the BOQ" : "← Back to Costing";

  async function price(linkIds: string[], label: string) {
    if (ctx.bid_locked && !(await confirm({ title: "The bid is already in", body: "Re-pricing changes the rate on the deal's lines. The submitted bid version is kept as it was.", confirmLabel: "Re-price" }))) return;
    setBusy(label); setError("");
    try {
      const known = unconfirmed(ctx.links.filter((l) => linkIds.includes(l.link_id)).map((l) => l.quantity));
      const out = await postReprice(base + "/reprice", { link_ids: linkIds }, known, confirm);
      if (!out) return;
      const j = out.json;
      if (!out.ok) { setError(j.error ?? "Could not price the line"); return; }
      const failed = j.failed ?? [];
      if (failed.length > 0) { setError(`${failed[0].item}: ${failed[0].reason}`); return; }
      const n = j.repriced?.length ?? linkIds.length;
      toast({ text: `${n} BOQ line${n === 1 ? "" : "s"} priced from this estimate`, tone: "success" });
      router.refresh();
    } catch { setError("Network error. Try again."); } finally { setBusy(null); }
  }

  const waiting = ctx.links.filter((l) => l.waiting);
  const applied = ctx.links.filter((l) => !l.waiting);
  const stale = ctx.links.filter((l) => l.stale && !l.waiting);
  const review = ctx.links.filter((l) => l.needs_review);
  const warn: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: "var(--amberink)", background: "var(--amberbg)", borderRadius: 6, padding: "4px 8px", overflowWrap: "anywhere" };
  return (
    <div data-guide="tender.estimate.strip" style={{ display: "flex", flexDirection: "column", gap: 4, background: "var(--panel2)", border: `1px solid ${c.line}`, borderRadius: 8, padding: "6px 12px", marginBottom: 12 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0 12px", alignItems: "center" }}>
        <span style={{ fontSize: 13, color: c.ink, display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, flex: "1 1 200px" }}>
          <b style={{ whiteSpace: "nowrap" }}>Tender: {ctx.deal.ref ?? ctx.deal.title}</b>
          <span style={{ color: c.muted, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ctx.deal.ref ? ctx.deal.title : ""}</span>
          <InfoTip label="Tender estimate">{ESTIMATE_TIPS.tenderStrip}</InfoTip>
        </span>
        {ctx.links.length > 1 && (
          <span data-guide="tender.estimate.linked" style={{ fontSize: 12.5, color: c.muted, whiteSpace: "nowrap" }}>{applied.length} of {ctx.links.length} linked BOQ lines priced</span>
        )}
        <Link href={backHref} data-guide="tender.estimate.back" style={{ fontSize: 12.5, color: c.ink, minHeight: 44, display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}>{backLabel}</Link>
      </div>

      {typeof ctx.cost === "number" && applied.length > 0 && (
        <div data-guide="tender.estimate.cost_for_boq" style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", alignItems: "baseline", fontSize: 13, color: c.ink }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{COST_FOR_BOQ_LABEL} <InfoTip label={COST_FOR_BOQ_LABEL}>{ESTIMATE_TIPS.costForBoq}</InfoTip></span>
          <b data-guide="tender.estimate.cost_value">{money(ctx.cost)}</b>
          {applied.filter((l) => typeof l.unit_cost === "number").map((l) => (
            <span key={l.link_id} style={{ fontSize: 12.5, color: c.muted, overflowWrap: "anywhere" }}>{l.item.split(" ")[0]}: {money(l.unit_cost as number)} per {l.uom ?? "unit"} ({l.qty} {l.uom ?? ""})</span>
          ))}
        </div>
      )}

      {waiting.map((l) => {
        // One waiting line: its row already names it, so the button does not say the number again.
        const which = waiting.length > 1 || ctx.links.length > 1 ? ` ${itemNo(l)}` : "";
        return (
          <div key={l.link_id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div data-guide="tender.estimate.waiting" style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", alignItems: "center", fontSize: 12.5, color: c.ink }}>
              <span style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>Built for BOQ item {l.item} · {l.qty} {l.uom ?? ""}</span>
              {l.several_parts && <span role="alert" data-guide="tender.estimate.several" style={warn}>{SEVERAL_PARTS_TEXT}{l.suggested_part ? ` Suggested: ${l.suggested_part}.` : ""}</span>}
              {canEdit && !l.several_parts && <Button size="sm" variant="primary" loading={busy === l.link_id} onClick={() => void price([l.link_id], l.link_id)} style={{ minHeight: 44 }} data-guide="tender.estimate.use_total">Apply to BOQ line{which}</Button>}
              {canEdit && l.several_parts && <Button size="sm" variant="primary" href={`${dealHref}?tab=boq&row=${l.boq_id}`} style={{ minHeight: 44 }} data-guide="tender.estimate.pick_part">Pick the part{which ? ` for line${which}` : ""}</Button>}
            </div>
            {!l.several_parts && l.quantity?.note && <div role="alert" data-guide="tender.estimate.quantity" style={warn}>{l.quantity.note}</div>}
            {l.several_parts && l.filled && <div role="status" data-guide="tender.estimate.filled" style={{ fontSize: 12.5, color: c.ink, overflowWrap: "anywhere" }}>{l.filled} Check it, then save.</div>}
            {l.several_parts && !l.filled && <div role="alert" data-guide="tender.estimate.not_filled" style={warn}>Check that the part you pick is measured for {l.qty} {l.uom ?? ""}: its quantity is not filled from the BOQ line.</div>}
          </div>
        );
      })}
      {ctx.links.filter((l) => !l.waiting && l.quantity?.status === "mismatch" && l.quantity.note).map((l) => (
        <div key={l.link_id} data-guide="tender.estimate.quantity_mismatch" style={{ fontSize: 12.5, color: "var(--amberink)", overflowWrap: "anywhere" }}>{l.item}: {l.quantity?.note}</div>
      ))}
      {stale.length > 0 && (
        <div data-guide="tender.estimate.stale" style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", alignItems: "center", fontSize: 12.5, color: "var(--amberink)" }}>
          <b>Estimate changed, re-price {stale.length} BOQ line{stale.length === 1 ? "" : "s"}</b> <InfoTip label="Estimate changed">{ESTIMATE_TIPS.stale}</InfoTip>
          {canEdit && <Button size="sm" variant="secondary" loading={busy === "stale"} onClick={() => void price(stale.map((l) => l.link_id), "stale")} style={{ minHeight: 44 }} data-guide="tender.estimate.reprice">Apply again to BOQ</Button>}
        </div>
      )}
      {review.map((l) => (
        <div key={l.link_id} data-guide="tender.estimate.review" style={{ fontSize: 12.5, color: "var(--amberink)" }}>{l.item}: {l.review_note ?? "Re-priced from a supplier award, check it"}</div>
      ))}
      {ctx.missing.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 10px", alignItems: "center", fontSize: 12.5 }}>
          <span data-guide="tender.estimate.missing" style={{ color: "var(--amberink)", display: "inline-flex", alignItems: "center", gap: 4 }}>
            {ctx.missing.length} cost{ctx.missing.length === 1 ? "" : "s"} missing or older than {ctx.valid_days} days <InfoTip label="Missing costs">{ESTIMATE_TIPS.missing}</InfoTip>
          </span>
          {ctx.rfq_enabled && canEdit && !ctx.locked && <MissingRfqButton opportunityId={ctx.deal.id} estimateId={estimateId} lines={ctx.missing} originLabel={ctx.origin_label} showTip={false} />}
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: 12.5, color: "var(--redink)" }}>{error}</div>}
    </div>
  );
}
