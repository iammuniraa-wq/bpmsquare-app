"use client";

import { useMemo } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { moneyFormatter } from "@/lib/currency";
import { useCurrency } from "@/lib/tenant-context";
import { headlineOf } from "@/lib/estimator/scenarioView";
import { SCENARIO_TIPS } from "@/lib/estimator/scenarioTips";
import type { ShownData } from "@/components/estimator/workspace/types";

/** The record's opening summary for a precast estimate: price, what it works out to per m2 and m3, margin, the line that weighs most, and any warning. */
export default function HeadlineStrip({ shown }: { shown: ShownData }) {
  const cur = useCurrency();
  const money = useMemo(() => moneyFormatter(cur, { maximumFractionDigits: 0 }), [cur]);
  const h = useMemo(() => headlineOf(shown.totals, shown.lines.map((l) => ({
    group_key: l.group_key, description: l.description, qty: l.qty, uom: l.uom, cost_total: l.cost_total,
  }))), [shown.totals, shown.lines]);
  if (!h) return null;
  const per = (n: number | null) => (n === null ? "" : money(n));
  return (
    <section className="scn-head" aria-label="Headline" data-guide="estimate.headline">
      <div className="scn-kpi">
        <small>Price before VAT <InfoTip label="the headline">{SCENARIO_TIPS.headline}</InfoTip></small>
        <b>{money(h.price)}</b><span>cost {money(h.cost)}</span>
      </div>
      {h.per_m2 !== null && <div className="scn-kpi"><small>Per m²</small><b>{per(h.per_m2)}</b>{h.per_m3 !== null && <span>{per(h.per_m3)} per m³</span>}</div>}
      {h.per_m2 === null && h.per_m3 !== null && <div className="scn-kpi"><small>Per m³</small><b>{per(h.per_m3)}</b></div>}
      <div className="scn-kpi"><small>Margin</small><b>{h.margin_pct.toFixed(1)}%</b><span>{money(h.margin_amount)}</span></div>
      {h.driver && <div className="scn-kpi"><small>Biggest cost</small><b className="scn-drv">{h.driver.name}</b><span>{(h.driver.share * 100).toFixed(0)}% of cost</span></div>}
      {h.checks.length > 0 && <div className="est-warn scn-checks" role="alert">{h.checks.join(" · ")}</div>}
    </section>
  );
}
