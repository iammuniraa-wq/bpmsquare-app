"use client";

import Button from "@/components/ui/Button";
import type { PriceBarState } from "./priceBarState";

/**
 * The price, always in view while the inputs change: the shared sticky form footer (the same bar the tender Overview saves from),
 * with the customer total the Price card shows, how far it moved from the saved price, and the page's one Save for a saved estimate.
 * Its content sits on the left and the right end stays empty, because the assistant's launcher floats over the bottom right corner.
 */
export default function PriceBar({ state, money, save }: {
  state: PriceBarState;
  money: (n: number) => string;
  /** Present only for a saved, editable estimate with unsaved changes. */
  save?: { saving: boolean; busy: boolean; blocked: boolean; onSave: () => void; onDiscard: () => void };
}) {
  const delta = state.kind === "price" ? state.delta : null;
  return (
    <div className="bpm-form-footer" role="region" aria-label="Price" data-guide="estimate.pricebar" style={{ marginTop: 0, justifyContent: "flex-start", paddingRight: 84 }}>
      <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        <span className="bpm-t-help">Total including VAT</span>
        <b aria-live="polite" data-guide="estimate.pricebar.total" style={{ fontSize: 20, lineHeight: 1.2, fontVariantNumeric: "tabular-nums", opacity: state.updating ? 0.5 : 1 }}>
          {state.kind === "price" ? money(state.total) : "—"}
        </b>
      </div>
      {state.updating && <span role="status" className="bpm-save-status">Updating…</span>}
      {state.kind === "none" && !state.updating && (
        state.warn
          ? <span role="alert" className="bpm-save-error">{state.reason}</span>
          : <span role="status" className="bpm-save-status">{state.reason}</span>
      )}
      {delta !== null && (
        <span data-guide="estimate.pricebar.delta" className="bpm-save-status" data-dirty="true" style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
          aria-label={delta === 0 ? "Same as the saved price" : `${delta > 0 ? "Up" : "Down"} ${money(Math.abs(delta))} against the saved price`}>
          {delta === 0 ? "Same as saved" : `${delta > 0 ? "▲ +" : "▼ −"}${money(Math.abs(delta))} vs saved`}
        </span>
      )}
      {save && (
        <>
          <Button variant="primary" loading={save.saving} disabled={save.busy || save.blocked} data-guide="estimate.save" style={{ minHeight: 44 }} onClick={save.onSave}>Save changes</Button>
          <Button variant="quiet" disabled={save.busy} data-guide="estimate.discard" style={{ minHeight: 44 }} onClick={save.onDiscard}>Discard</Button>
        </>
      )}
    </div>
  );
}
