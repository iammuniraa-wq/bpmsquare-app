import { c, pillar, type PillarKey } from "@/lib/theme";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import { ESTIMATE_COMPONENTS, ESTIMATE_COMPONENT_LABEL, type EstimateComponent } from "@/lib/estimator/types";
import type { EstimateTotals } from "@/lib/types";
import { quotedPrice } from "@/lib/estimator/quoteLines";
import StatusPill from "@/components/ui/StatusPill";
import type { CostSourceGroup } from "@/lib/estimator/priceSource";
import { ESTIMATE_TIPS } from "@/lib/estimator/tips";
import AiReviewCard from "../AiReviewCard";

const TONE: Record<EstimateComponent, PillarKey> = {
  materials: "blue", moulds: "purple", labour: "teal", overhead: "amber", transport: "green", erection: "red", other: "blue",
};
// "other" repeats blue; a lighter fill keeps it apart from materials.
const OPACITY: Partial<Record<EstimateComponent, number>> = { other: 0.45 };

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderTop: `1px solid ${c.line}`, fontSize: strong ? 14 : 13 }}>
      <span style={{ color: strong ? c.ink : c.muted, fontWeight: strong ? 700 : 400 }}>{label}</span>
      <span style={{ color: c.ink, fontWeight: strong ? 700 : 500 }}>{value}</span>
    </div>
  );
}

const fmtQty = (n: number): string => n.toLocaleString("en-GB", { maximumFractionDigits: 3 });

/** One row per kind of price (supplier, product cost, template rate, by hand), each opening to its lines: quantity, unit cost and the price it was taken from. */
function CostSources({ groups, money }: { groups: readonly CostSourceGroup[]; money: (n: number) => string }) {
  const sum = groups.reduce((a, g) => a + g.amount, 0);
  if (groups.length === 0) return null;
  return (
    <Card title="Where the costs come from" info={ESTIMATE_TIPS.costSources} padding={18}>
      <div data-guide="estimates.cost_sources">
        {groups.map((g) => (
          <details key={g.id} style={{ borderTop: `1px solid ${c.line}` }}>
            <summary style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", minHeight: 44, fontSize: 13, cursor: "pointer" }}>
              <span aria-hidden="true" style={{ color: c.hint }}>{"\u25B8"}</span>
              <span style={{ flex: "1 1 160px", color: c.ink, fontWeight: 600 }}>
                {g.label} <span style={{ color: c.hint, fontWeight: 400 }}>{g.lines.length} {g.lines.length === 1 ? "line" : "lines"}</span>
              </span>
              {g.unconfirmed && <StatusPill label="Check these" tone="amber" />}
              <span style={{ color: c.hint }}>{sum > 0 ? Math.round((g.amount / sum) * 1000) / 10 : 0}%</span>
              <span style={{ minWidth: 90, textAlign: "right", fontWeight: 600, color: c.ink }}>{money(g.amount)}</span>
            </summary>
            <ul style={{ listStyle: "none", margin: 0, padding: "0 0 8px 18px" }}>
              {g.lines.map((l, i) => (
                <li key={i} style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "2px 12px", padding: "6px 0", borderTop: `1px solid ${c.line}`, fontSize: 13 }}>
                  <span style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <span style={{ color: c.ink }}>{l.description}</span>
                    <span style={{ display: "block", fontSize: 12, color: c.muted }}>{l.source.text}</span>
                  </span>
                  <span style={{ textAlign: "right", color: c.ink }}>
                    {money(l.cost_total ?? 0)}
                    {l.unit_cost !== null && <span style={{ display: "block", fontSize: 12, color: c.hint }}>{fmtQty(l.qty)} {l.uom ?? ""}{l.waste_pct > 0 ? ` + ${fmtQty(l.waste_pct)}% waste` : ""} at {l.unit_cost.toLocaleString("en-GB", { maximumFractionDigits: 4 })}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </Card>
  );
}

/** "How the price is built": what the Price card does not show. Cost by component (stacked bar), then cost, margin and the price before VAT, and the AI review. The price by section, VAT and the total are on the Price card only; the cost of each group is the heading of its bill-of-materials table. Internal: it shows costs. */
export default function PriceBuilt({ totals, sources = [], money, estimateId, canReview = false }: { totals: EstimateTotals | null; sources?: readonly CostSourceGroup[]; money: (n: number) => string; estimateId?: string; canReview?: boolean }) {
  if (!totals) {
    return <Card padding={0}><EmptyState title="Not priced yet" text="Fill in the details above to see how the price is built." /></Card>;
  }
  const parts = ESTIMATE_COMPONENTS
    .map((k) => ({ key: k, amount: totals.by_component[k] ?? 0 }))
    .filter((p) => p.amount > 0);
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  const pct = (n: number) => (sum > 0 ? Math.round((n / sum) * 1000) / 10 : 0);

  const problems: string[] = [];
  if (totals.unresolved?.length) problems.push(`No product matches the item number for: ${totals.unresolved.join(", ")}. Add the product, or change the rule's item number.`);
  if (totals.unpriced?.length) problems.push(`No cost yet for: ${totals.unpriced.join(", ")}. Give the product a cost or price book entry, or enter a unit cost in the bill of materials.`);
  const notes = totals.warnings ?? [];

  return (
    <>
      {problems.length > 0 && (
        <Card title="These block the quote" padding={16}>
          <ul role="alert" style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--err-ink)" }}>
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </Card>
      )}

      <Card title="Cost and margin" padding={18}>
        {parts.length === 0 ? (
          <div className="bpm-t-help">No cost lines yet.</div>
        ) : (
          <>
            <div role="img" aria-label={`Cost by component: ${parts.map((p) => `${ESTIMATE_COMPONENT_LABEL[p.key]} ${pct(p.amount)}%`).join(", ")}`}
              style={{ display: "flex", height: 16, borderRadius: 8, overflow: "hidden", background: c.panel2, marginBottom: 14 }}>
              {parts.map((p) => (
                <div key={p.key} title={`${ESTIMATE_COMPONENT_LABEL[p.key]} ${pct(p.amount)}%`}
                  style={{ width: `${(p.amount / sum) * 100}%`, background: pillar[TONE[p.key]].fg, opacity: OPACITY[p.key] ?? 1 }} />
              ))}
            </div>
            {parts.map((p) => (
              <div key={p.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0", borderTop: `1px solid ${c.line}`, fontSize: 13 }}>
                <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: pillar[TONE[p.key]].fg, opacity: OPACITY[p.key] ?? 1, flexShrink: 0 }} />
                <span style={{ flex: 1, color: c.ink }}>{ESTIMATE_COMPONENT_LABEL[p.key]}</span>
                <span style={{ color: c.hint }}>{pct(p.amount)}%</span>
                <span style={{ minWidth: 90, textAlign: "right", fontWeight: 600, color: c.ink }}>{money(p.amount)}</span>
              </div>
            ))}
          </>
        )}
        <div style={{ marginTop: parts.length > 0 ? 8 : 0 }}>
          <Row label="Cost" value={money(totals.cost_total)} />
          <Row label={`Margin (${totals.margin_pct}% on cost)`} value={money(totals.margin_amount)} />
          <Row label="Price before VAT" value={money(quotedPrice(totals.price))} strong />
        </div>
      </Card>

      <CostSources groups={sources} money={money} />

      {canReview && estimateId && <AiReviewCard estimateId={estimateId} />}

      {notes.length > 0 && (
        <Card title="Notes from the calculation" padding={16}>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: c.muted }}>{notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </Card>
      )}
    </>
  );
}
