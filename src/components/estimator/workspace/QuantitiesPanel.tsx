"use client";

import { useEffect, useId, useState } from "react";
import type { PriceBarState } from "./priceBarState";
import { quantityText, type QuantityGroup } from "./quantities";

const KEY = "est.quantities.open";
/** Wide enough that the open panel leaves the middle of the model clear. */
const OPEN_BY_DEFAULT = "(min-width: 1500px)";

/**
 * "Quantities", over the model on a wide screen: the grouped quantities with each group's cost, and under them the customer total,
 * pinned so quantities and price are read together while the rows scroll. Internal: the estimator's page only. The total is the price bar's own state (the same figure as the Price card), so it is
 * dimmed while it updates and gives the reason when there is no current price. Open by default where it fits; the choice is remembered.
 */
export default function QuantitiesPanel({ groups, state, money, initialOpen = false, totalLabel }: {
  groups: readonly QuantityGroup[];
  state: PriceBarState;
  money: (n: number) => string;
  /** Lets a server render (and its test) show the panel open. The screen never passes it. */
  initialOpen?: boolean;
  /** A tender estimate: the total is its cost for the BOQ, and is named so. Absent = the customer total. */
  totalLabel?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(initialOpen);
  useEffect(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(KEY); } catch { /* storage can be blocked */ }
    setOpen(stored === "1" || stored === "0" ? stored === "1" : window.matchMedia(OPEN_BY_DEFAULT).matches);
  }, []);
  const toggle = () => setOpen((o) => {
    try { window.localStorage.setItem(KEY, o ? "0" : "1"); } catch { /* storage can be blocked */ }
    return !o;
  });
  if (groups.length === 0) return null;
  // No current price (inputs that do not compute, the catalogue not answering): the groups' costs are not current either.
  const costs = state.kind === "price";
  return (
    <div className="est-qty" data-guide="estimate.quantities">
      <button type="button" className="est-qty-toggle" aria-expanded={open} aria-controls={id} onClick={toggle} data-guide="estimate.quantities.toggle">
        <span aria-hidden="true">≡</span> Quantities
      </button>
      {open && (
        <div id={id} className="est-qty-panel" role="region" aria-label="Quantities">
          <div className="est-qty-rows" tabIndex={0}>
            {groups.map((g) => (
              <section key={g.key}>
                <h4 className="est-qty-group">
                  <span>{g.name}</span>
                  {/* A cost, said as one. Shown only beside a current price, and re-drawn (a brief mark) when its figure changes. */}
                  {costs && g.cost !== null && (
                    <span key={g.cost} className="est-qty-cost" data-guide="estimate.quantities.cost">
                      Cost {money(g.cost)}
                      {g.change !== null && g.change !== 0 && <em aria-label={`${g.change > 0 ? "Up" : "Down"} ${money(Math.abs(g.change))} against the saved estimate`}>{g.change > 0 ? "▲ +" : "▼ −"}{money(Math.abs(g.change))}</em>}
                    </span>
                  )}
                </h4>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.key}><span>{r.name}</span><span className="est-qty-n">{quantityText(r.qty)} {r.uom}</span></li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <div className="est-qty-total" data-guide="estimate.quantities.total">
            <span>{totalLabel ?? "Total including VAT"}</span>
            <b aria-live="polite" data-updating={state.updating || undefined}>{state.kind === "price" ? money(state.total) : "—"}</b>
            {state.updating && <small role="status">Updating…</small>}
            {state.kind === "none" && !state.updating && <small role={state.warn ? "alert" : "status"} data-warn={state.warn || undefined}>{state.reason}</small>}
          </div>
        </div>
      )}
    </div>
  );
}
