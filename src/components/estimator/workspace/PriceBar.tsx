"use client";

import Button from "@/components/ui/Button";
import { HeaderActions, saveStatusText, useUnsavedWarning } from "@/components/ui/HeaderActions";
import type { PriceBarState } from "./priceBarState";

/**
 * The running price with the customer total the Price card shows and how far it moved from the saved price. One component in
 * two places, never both on show: `summary` is a compact line above the inputs for the single-column and phone layouts; `head` is
 * the slim bar above the model on a wide screen. Save and Discard are not here: they sit in the page header (`EstimateSave`,
 * owner decision 2026-12-12: no Save at the bottom of a screen).
 */
export default function PriceBar({ state, money, variant = "summary", stage = false, label }: {
  state: PriceBarState;
  money: (n: number) => string;
  variant?: "summary" | "head";
  /** The page has the wide model layout, where the head carries the price: the summary line steps aside there. */
  stage?: boolean;
  /** A tender estimate: the figure is its cost for the BOQ, and is named so. Absent = the customer total. */
  label?: string;
}) {
  const delta = state.kind === "price" ? state.delta : null;
  const head = variant === "head";
  return (
    <div className={head ? "est-pricehead" : "est-pricesum"} data-stage={stage || undefined} role="region" aria-label="Price" data-guide={head ? "estimate.pricehead" : "estimate.pricebar"}>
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
    </div>
  );
}

/** A saved estimate's one Save, top right in the page header; shown only while there are unsaved changes. */
export function EstimateSave({ save }: { save: { saving: boolean; busy: boolean; blocked: boolean; onSave: () => void; onDiscard: () => void } }) {
  useUnsavedWarning(true);
  return (
    <HeaderActions>
      <span role="status" aria-live="polite" className="bpm-save-status" data-dirty={save.saving ? undefined : "true"}>{saveStatusText({ dirty: true, saving: save.saving })}</span>
      <Button variant="quiet" disabled={save.busy} data-guide="estimate.discard" onClick={save.onDiscard}>Discard</Button>
      <Button variant="primary" loading={save.saving} disabled={save.busy || save.blocked} data-guide="estimate.save" onClick={save.onSave}>Save changes</Button>
    </HeaderActions>
  );
}
