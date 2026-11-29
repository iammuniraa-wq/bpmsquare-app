"use client";

import Button from "@/components/ui/Button";
import type { PriceBarState } from "./priceBarState";

/**
 * The price, always in view while the inputs change, with the customer total the Price card shows, how far it moved from the saved
 * price, and the page's one Save for a saved estimate. One component in two places, never both on show: `bar` is the shared sticky
 * form footer (the same bar the tender Overview saves from) for the single-column and phone layouts, its content on the left because
 * the assistant's launcher floats over the bottom right corner; `head` is the slim bar above the model on a wide screen.
 */
export default function PriceBar({ state, money, save, variant = "bar", stage = false, label }: {
  state: PriceBarState;
  money: (n: number) => string;
  /** Present only for a saved, editable estimate with unsaved changes. */
  save?: { saving: boolean; busy: boolean; blocked: boolean; onSave: () => void; onDiscard: () => void };
  variant?: "bar" | "head";
  /** The page has the wide model layout, where the head carries the price: the bottom bar steps aside there. */
  stage?: boolean;
  /** A tender estimate: the figure is its cost for the BOQ, and is named so. Absent = the customer total. */
  label?: string;
}) {
  const delta = state.kind === "price" ? state.delta : null;
  const head = variant === "head";
  return (
    <div className={head ? "est-pricehead" : "bpm-form-footer est-pricebar"} data-stage={stage || undefined} role="region" aria-label="Price" data-guide={head ? "estimate.pricehead" : "estimate.pricebar"}
      style={head ? undefined : { marginTop: 0, justifyContent: "flex-start", paddingRight: 84 }}>
      <div className="est-price-fig">
        <span>{label ?? "Total including VAT"}</span>
        <b aria-live="polite" data-guide="estimate.pricebar.total" data-updating={state.updating || undefined}>
          {state.kind === "price" ? money(state.total) : "—"}
        </b>
      </div>
      {state.updating && <span role="status" className="est-price-note">Updating…</span>}
      {state.kind === "none" && !state.updating && (
        state.warn
          ? <span role="alert" className="bpm-save-error">{state.reason}</span>
          : <span role="status" className="est-price-note">{state.reason}</span>
      )}
      {delta !== null && (
        <span data-guide="estimate.pricebar.delta" className="est-price-delta"
          aria-label={delta === 0 ? `Same as the saved ${label ? "cost" : "price"}` : `${delta > 0 ? "Up" : "Down"} ${money(Math.abs(delta))} against the saved ${label ? "cost" : "price"}`}>
          {delta === 0 ? "Same as saved" : `${delta > 0 ? "▲ +" : "▼ −"}${money(Math.abs(delta))} vs saved`}
        </span>
      )}
      {save && (
        <span className="est-price-acts">
          <Button variant="primary" loading={save.saving} disabled={save.busy || save.blocked} data-guide="estimate.save" style={{ minHeight: 44 }} onClick={save.onSave}>Save changes</Button>
          <Button variant="secondary" disabled={save.busy} data-guide="estimate.discard" style={{ minHeight: 44 }} onClick={save.onDiscard}>Discard</Button>
        </span>
      )}
    </div>
  );
}
