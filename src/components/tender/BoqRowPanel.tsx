"use client";

import { useEffect, useState } from "react";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input, Select, Textarea } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { BOQ_TABLE_TIPS } from "@/lib/tender/boq/tips";
import { PRICE_KIND_TIP, PRICE_SOURCE_LABEL, priceKind, rateFor, type PriceSource } from "@/lib/tender/boq/price";
import { costBreakdown, itemLabel, rfqRefOf, sourceView } from "@/lib/tender/boq/table";
import type { EstimatesState, LinkView } from "@/lib/tender/estimates/server";
import { RowChips, money, sourceHref, type BoqRow } from "./BoqRows";
import { call as wbsCall } from "./wbs/api";
import { leafItems, wbsCell } from "@/lib/wbs/screen";
import { WBS_PENDING } from "@/lib/wbs/tips";
import { LineEstimates, PanelLinkActions, SharedLineNote } from "./BoqEstimates";
import RateWorksheetEntry from "./rateWorksheet/RateWorksheetEntry";
import { isWorksheetName } from "@/lib/tender/rateWorksheet/rules";

// One row of the Bill of quantities, opened (GCC tender deals): a side panel on a desktop, a bottom sheet on a phone. Quantity, rate and
// description are edited here. Where the cost came from (the estimate line, the RFQ it was awarded under) is shown and cannot be changed
// here: the supplier is compared and awarded in Costing only, so the panel hands over to it through `onOpenCosting`.

type Cand = { source: Exclude<PriceSource, "manual" | "estimate">; ref: string; label: string; price: number; kind: "cost" | "sell"; as_of: string | null; stale: boolean; stale_text: string | null };

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "no date");
const numText = (n: number) => (Number.isFinite(n) ? String(n) : "");

const foldKey = (id: string) => `boq-panel-fold:${id}`;
function readFold(id: string): boolean {
  try { return window.localStorage.getItem(foldKey(id)) === "1"; } catch { return false; }
}

/** A section that opens and closes and remembers it. The header is one button; the "i" sits beside it, never inside. */
function Fold({ id, title, tip, count, guide, children }: { id: string; title: string; tip: string; count?: number; guide: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => (typeof window === "undefined" ? false : readFold(id)));
  function toggle() {
    const next = !open;
    setOpen(next);
    try { window.localStorage.setItem(foldKey(id), next ? "1" : "0"); } catch { /* remembering is a convenience */ }
  }
  return (
    <div data-guide={guide} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button type="button" onClick={toggle} aria-expanded={open} style={{ background: "transparent", border: 0, padding: 0, minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12.5, color: c.ink, cursor: "pointer" }}>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>{title}{count ? ` (${count})` : ""}
        </button>
        <InfoTip label={title}>{tip}</InfoTip>
      </div>
      {open && children}
    </div>
  );
}

export default function BoqRowPanel({ base, row, links, canEdit, priceLock, markup, validityDays, onClose, onChanged, onError, onNotice, onOpenCosting, initialCandidates, opportunityId, estimates, wbs, onSplit }: {
  /** /api/opportunities/[id]/boq */
  base: string;
  /** With `estimates`: the two row-level estimate actions ("Price from estimate", "Build up this rate") are offered under the cost block. */
  opportunityId?: string;
  /** The deal's estimate state (the estimator module is on and the caller may use it). Absent = those two actions are not drawn. */
  estimates?: EstimatesState | null;
  row: BoqRow;
  /** The deal's estimate links for this row. */
  links: readonly LinkView[];
  canEdit: boolean;
  /** Why quantity, rate, cost and price sources cannot be changed (a closed tender). The texts and the WBS stay editable. */
  priceLock?: string | null;
  /** The toolbar's markup, used when a cost source is chosen from the list. */
  markup: number;
  validityDays: number;
  onClose: () => void;
  /** After anything changed, so the table and the page reload. */
  onChanged: () => void;
  onError: (m: string) => void;
  onNotice: (m: string) => void;
  /** Opens the Costing tab for this row. Absent = the page has no Costing yet and the button is not drawn. */
  onOpenCosting?: (rowId: string) => void;
  /** Lets a server render (and its test) show the open list without a fetch. The page never passes it. */
  initialCandidates?: Cand[];
  /** The tender's WBS: its items and where its routes are. `pending` = migration 0243 is not applied. Absent = no WBS field. */
  wbs?: { base: string; pending: boolean; items: readonly { id: string; code: string; name: string; parent_id: string | null; sort_order: number; code_is_manual: boolean; owner_employee_id: string | null }[] };
  /** Opens the split panel for this row. */
  onSplit?: (rowId: string) => void;
}) {
  const { confirm } = useFeel();
  const priceEdit = canEdit && !priceLock;
  const [description, setDescription] = useState(row.description);
  const [details, setDetails] = useState(row.details ?? "");
  const [moreDetails, setMoreDetails] = useState(false);
  const [qty, setQty] = useState(numText(row.qty));
  const [rate, setRate] = useState(row.priced ? numText(row.rate) : "");
  const [cost, setCost] = useState(row.unit_cost != null ? numText(row.unit_cost) : "");
  // The panel stays open while the line is re-priced from an estimate (a part picked, an unlink): the fields follow what the server now holds.
  useEffect(() => { setCost(row.unit_cost != null ? numText(row.unit_cost) : ""); }, [row.unit_cost, row.price_source]);
  useEffect(() => { setRate(row.priced ? numText(row.rate) : ""); }, [row.rate, row.priced]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cands, setCands] = useState<Cand[] | null>(initialCandidates ?? null);
  const [listOpen, setListOpen] = useState(!!initialCandidates);
  const [pick, setPick] = useState<string | null>(null);

  const mine = links.filter((l) => l.boq_id === row.id);
  const src = sourceView(row);
  const rfq = rfqRefOf(row);
  const kind = priceKind(row.price_source, row.unit_cost);
  const srcHref = sourceHref(row, mine);
  const breakdown = costBreakdown(row);
  const qtyChanged = qty.trim() !== "" && Number(qty) !== row.qty;
  const descChanged = description.trim() !== row.description;
  const rateChanged = rate.trim() !== "" && Number(rate) !== (row.priced ? row.rate : NaN);
  const detailsChanged = details.trim() !== (row.details ?? "").trim();
  const clientEntries = Object.entries(row.client_data ?? {});
  const dirty = qtyChanged || descChanged || rateChanged || detailsChanged;
  const cell = wbs ? wbsCell({ wbs_item_id: row.wbs_item_id ?? null, wbs_parts: row.wbs_parts ?? [] }, wbs.items) : null;
  const isSplit = cell?.kind === "split";

  async function putWbs(itemId: string) {
    if (!wbs) return;
    setError(""); onError("");
    setBusy(true);
    const out = await wbsCall(`${wbs.base}/assign`, "PUT", { boq_ids: [row.id], wbs_item_id: itemId || null });
    setBusy(false);
    if (!out.ok) { setError(out.error); onError(out.error); return; }
    onNotice(itemId ? "WBS item set" : "Line is unassigned");
    onChanged();
  }

  async function unsplitHere() {
    if (!wbs) return;
    const first = row.wbs_parts?.[0] ? wbs.items.find((i) => i.id === row.wbs_parts![0].wbs_item_id) : undefined;
    if (!(await confirm({ title: `Unsplit ${itemLabel(row)}?`, body: first ? `The whole line goes to ${first.code} ${first.name}. You can change it after.` : "The whole line goes to its first WBS item. You can change it after.", confirmLabel: "Unsplit" }))) return;
    setBusy(true); setError(""); onError("");
    const out = await wbsCall(`${wbs.base}/split`, "DELETE", { boq_id: row.id });
    setBusy(false);
    if (!out.ok) { setError(out.error); onError(out.error); return; }
    onNotice("Line is no longer split");
    onChanged();
  }

  async function call(url: string, init: RequestInit): Promise<boolean> {
    const res = await fetch(url, init);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setError(j.error ?? "Could not save"); onError(j.error ?? "Could not save"); return false; }
    return true;
  }

  async function save() {
    setError(""); onError("");
    if (!description.trim()) { setError("A line needs a description"); return; }
    if (qty.trim() === "" || !(Number(qty) >= 0)) { setError("Enter a quantity of 0 or more"); return; }
    if (rate.trim() !== "" && !(Number(rate) >= 0)) { setError("Enter a rate of 0 or more"); return; }
    setBusy(true);
    try {
      // Quantity and description first: the rate's amount is then worked out on the new quantity.
      if (qtyChanged || descChanged || detailsChanged) {
        const ok = await call(`${base}/lines/${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(qtyChanged ? { qty: Number(qty) } : {}), ...(descChanged ? { description } : {}), ...(detailsChanged ? { details } : {}) }) });
        if (!ok) return;
      }
      if (rateChanged) {
        const ok = await call(`${base}/price`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line: row.id, source: "manual", rate: Number(rate) }) });
        if (!ok) { onChanged(); return; }
      }
      onNotice("Saved");
      onChanged();
      onClose();
    } catch { setError("Network error. Try again."); } finally { setBusy(false); }
  }

  const costValid = cost.trim() !== "" && Number(cost) >= 0;
  const costChanged = costValid && Number(cost) !== row.unit_cost;

  async function saveCost() {
    setError(""); onError("");
    if (!costValid) { setError("Enter a cost of 0 or more"); return; }
    setBusy(true);
    try {
      const ok = await call(`${base}/price`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line: row.id, source: "manual", cost: Number(cost), markup_pct: markup }) });
      if (ok) { onNotice("Cost saved"); onChanged(); onClose(); }
    } catch { setError("Network error. Try again."); } finally { setBusy(false); }
  }

  async function openList() {
    const next = !listOpen;
    setListOpen(next);
    if (!next || cands) return;
    const res = await fetch(`${base}/candidates?line=${row.id}`);
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { setError(j.error ?? "Could not load the prices"); return; }
    setCands(j.candidates as Cand[]);
  }

  async function choose(cd: Cand) {
    if (cd.stale && !(await confirm({ title: "Use a stale price?", body: `${cd.label} is ${cd.stale_text}. Your workspace treats prices older than ${validityDays} days as out of date. Use it anyway?`, confirmLabel: "Use it knowingly" }))) return;
    setBusy(true); setError(""); onError("");
    try {
      const ok = await call(`${base}/price`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line: row.id, source: cd.source, ref: cd.ref, markup_pct: markup, accept_stale: cd.stale }) });
      if (ok) { onNotice("Price set"); onChanged(); onClose(); }
    } catch { setError("Network error. Try again."); } finally { setBusy(false); }
  }

  const h = { fontWeight: 700, fontSize: 12.5, color: c.ink, display: "flex", alignItems: "center", gap: 6 } as const;
  const small = { fontSize: 12.5, color: c.muted, overflowWrap: "anywhere" } as const;

  return (
    <SidePanel
      title={`Item ${itemLabel(row)}`} label={`Bill of quantities item ${itemLabel(row)}`} onClose={onClose}
      subtitle={<RowChips row={row} links={mine} />}
      footer={canEdit ? <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()} style={{ minHeight: 44 }} data-guide="boq.row.save">Save</Button> : undefined}
    >
      <div className="bpm-tap" data-guide="boq.row" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {error && <div role="alert" style={{ background: "var(--err-bg)", border: "1px solid var(--err-line)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--err-ink)" }}>{error}</div>}

        <Field label="Description" guide="boq.row.description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} disabled={!canEdit} maxLength={1000} style={{ minHeight: 64 }} />
        </Field>
        {(row.details || (canEdit && detailsChanged)) && (
          <Field label="Details" info={BOQ_TABLE_TIPS.details} guide="boq.row.details">
            {canEdit ? (
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} rows={moreDetails ? 12 : 3} style={{ minHeight: 64, whiteSpace: "pre-wrap" }} />
            ) : (
              <div style={{ ...small, color: c.ink, whiteSpace: "pre-wrap", ...(moreDetails ? {} : { maxHeight: "4.5em", overflow: "hidden" }) }}>{row.details}</div>
            )}
            {(row.details ?? "").split("\n").length > 3 || (row.details ?? "").length > 240 ? (
              <Button variant="quiet" onClick={() => setMoreDetails(!moreDetails)} aria-expanded={moreDetails} style={{ minHeight: 44 }} data-guide="boq.row.details_more">{moreDetails ? "Show less" : "Show all"}</Button>
            ) : null}
          </Field>
        )}
        {wbs && (
          wbs.pending ? (
            <div role="note" data-guide="boq.row.wbs_pending" style={{ fontSize: 12.5, color: "var(--amberink)" }}>{WBS_PENDING}</div>
          ) : (
            <Field label="WBS" info={BOQ_TABLE_TIPS.wbs} guide="boq.row.wbs">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <Select aria-label="WBS item" value={isSplit ? "__split__" : row.wbs_item_id ?? ""} disabled={!canEdit || isSplit || busy} onChange={(e) => void putWbs(e.target.value)} style={{ minHeight: 44, flex: "1 1 180px", minWidth: 0 }} data-guide="boq.row.wbs_select">
                  {isSplit && <option value="__split__">{cell!.label}: {cell!.title}</option>}
                  <option value="">Unassigned</option>
                  {leafItems(wbs.items).map((i) => <option key={i.id} value={i.id}>{i.code} {i.name}</option>)}
                </Select>
                {canEdit && onSplit && <Button variant="secondary" onClick={() => onSplit(row.id)} style={{ minHeight: 44 }} data-guide="boq.row.split">{isSplit ? "Edit split" : "Split…"}</Button>}
                {canEdit && isSplit && <Button variant="quiet" onClick={() => void unsplitHere()} style={{ minHeight: 44 }} data-guide="boq.row.unsplit">Unsplit</Button>}
              </div>
            </Field>
          )
        )}
        {priceLock && <div role="note" data-guide="boq.row.locked" style={{ fontSize: 12.5, color: "var(--amberink)" }}>{priceLock}</div>}
        <div className="fg2">
          <Field label={`Quantity${row.uom ? ` (${row.uom})` : ""}`} guide="boq.row.qty">
            <Input type="number" min={0} step="any" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} disabled={!priceEdit} style={{ minHeight: 44 }} />
          </Field>
          <Field label="Rate" info={BOQ_TABLE_TIPS.rate} guide="boq.row.rate">
            <Input type="number" min={0} step="0.01" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!priceEdit} style={{ minHeight: 44 }} />
          </Field>
        </div>

        <div data-guide="boq.row.cost" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={h}>Where the cost came from <InfoTip label="Costing">{BOQ_TABLE_TIPS.costing}</InfoTip></div>
          <div style={small}>
            Source: <b style={{ color: c.ink }}>{src.label}</b>
            {src.detail ? <> · {srcHref ? <a href={srcHref} data-guide="boq.row.source_link" style={{ color: "inherit", textDecoration: "underline" }}>{src.detail}</a> : src.detail}</> : null}
            {row.price_source ? ` · ${fmtDate(row.price_as_of)}` : ""}
            {kind && (
              <div data-guide="boq.row.price_kind" style={{ display: "flex", alignItems: "center", gap: 4, color: kind === "sell" ? "var(--amberink)" : c.ink, fontWeight: 600 }}>
                {kind === "sell" ? "Selling price, not a cost" : "Cost"} <InfoTip label="Where this price came from">{PRICE_KIND_TIP[kind]}</InfoTip>
              </div>
            )}
            {src.was ? <div>Replaced: {src.was}</div> : null}
            {row.stale && <div style={{ color: "var(--amberink)", fontWeight: 600 }}>{row.stale_text}{row.stale_accepted ? ", accepted knowingly" : ""}</div>}
          </div>
          {breakdown && <div style={small}>Cost {money(breakdown.cost)} + {breakdown.markup}% markup = rate {money(breakdown.rate)}</div>}
          {priceEdit && (
            <div data-guide="boq.row.cost_edit" className="fg2" style={{ alignItems: "flex-end" }}>
              <Field label="Cost / unit" info={BOQ_TABLE_TIPS.editCost}>
                <Input type="number" min={0} step="0.01" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} style={{ minHeight: 44 }} />
              </Field>
              <Button variant="secondary" loading={busy} disabled={!costChanged} onClick={() => void saveCost()} style={{ minHeight: 44 }} data-guide="boq.row.save_cost">Save cost</Button>
            </div>
          )}
          {mine.map((l) => (
            <div key={l.id} data-guide="boq.row.estimate" style={small}>
              {isWorksheetName(l.estimate_name) ? "Rate worksheet" : "Estimate"} <b style={{ color: c.ink }}>{l.estimate_ref ?? l.estimate_name}</b> · {l.output_label}
              {l.broken && <div style={{ color: "var(--redink)", fontWeight: 600 }}>That part of the estimate is gone</div>}
              {l.waiting && !l.broken && <div style={{ color: "var(--amberink)", fontWeight: 600 }}>Build-up in progress</div>}
              {l.stale && !l.waiting && <div style={{ color: "var(--amberink)", fontWeight: 600 }}>The estimate changed, re-price it in Costing</div>}
              {l.quantity?.note && !l.broken && <div role="alert" data-guide="boq.row.quantity" style={{ color: "var(--amberink)", fontWeight: 600 }}>{l.quantity.note}</div>}
              {l.needs_review && <div style={{ color: "var(--amberink)", fontWeight: 600 }}>{l.review_note ?? "Re-priced from a supplier award, check it"}</div>}
              {priceEdit && opportunityId && estimates && (
                <PanelLinkActions
                  l={l} base={`/api/opportunities/${opportunityId}/tender/estimates`} canEdit bidLocked={estimates.bid_locked}
                  onPick={setPick} onChanged={onChanged} onError={onError} onNotice={onNotice}
                />
              )}
            </div>
          ))}
          <SharedLineNote links={mine} />
          {opportunityId && estimates && row.linked && <RateWorksheetEntry opportunityId={opportunityId} boqId={row.id} links={mine} canEdit={priceEdit} />}
          {rfq && <div data-guide="boq.row.rfq" style={small}>Awarded under <b style={{ color: c.ink }}>{rfq}</b></div>}
          {!row.price_source && mine.length === 0 && <div style={small}>No cost yet.</div>}
          {onOpenCosting && (
            <div>
              <Button variant="secondary" onClick={() => onOpenCosting(row.id)} style={{ minHeight: 44 }} data-guide="boq.row.costing">Open in Costing</Button>
            </div>
          )}
        </div>

        {clientEntries.length > 0 && (
          <Fold id="client-columns" title="Client columns" tip={BOQ_TABLE_TIPS.clientColumns} count={clientEntries.length} guide="boq.row.client_columns">
            <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(80px, 38%) 1fr", gap: "4px 10px", fontSize: 12.5 }}>
              {clientEntries.map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt style={{ color: c.muted, overflowWrap: "anywhere" }}>{k}</dt>
                  <dd style={{ margin: 0, color: c.ink, overflowWrap: "anywhere" }}>{v}</dd>
                </div>
              ))}
            </dl>
          </Fold>
        )}

        {priceEdit && estimates && opportunityId && row.linked && (
          <div data-guide="boq.row.estimate_actions">
            <LineEstimates
              key={pick ?? "none"} initialOpen={pick ? "price" : null} initialEstimateId={pick ?? undefined}
              actionsOnly opportunityId={opportunityId} base={`/api/opportunities/${opportunityId}/tender/estimates`}
              line={{ id: row.id, item_no: row.item_no, description: row.description, qty: row.qty, uom: row.uom, priced: row.priced }}
              state={estimates} canEdit markup={markup} onChanged={onChanged} onError={onError} onNotice={onNotice}
            />
          </div>
        )}

        {priceEdit && row.linked && (
          <div data-guide="boq.row.sources" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Button variant="quiet" onClick={() => void openList()} style={{ minHeight: 44 }} data-guide="boq.price_line" aria-expanded={listOpen}>{listOpen ? "Hide price sources" : "Choose a price source"}</Button>
              <InfoTip label="Price sources">{BOQ_TABLE_TIPS.sourcesList}</InfoTip>
            </div>
            {listOpen && (
              <div data-guide="boq.picker" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {cands === null && <div style={small}>Looking…</div>}
                {cands?.length === 0 && <div style={small}>No product cost, past-project or client price was found for this line.</div>}
                {cands?.map((cd) => {
                  const rfqCand = cd.source === "supplier" && /^RFQ-/i.test(cd.ref);
                  const body = (
                    <>
                      <b style={{ fontSize: 12 }}>{PRICE_SOURCE_LABEL[cd.source]}</b>
                      <span style={{ fontSize: 12.5, flex: "1 1 160px", overflowWrap: "anywhere" }}>{cd.label}</span>
                      <span style={{ fontVariantNumeric: "tabular-nums", fontSize: 13 }}>{money(rateFor(cd, markup))}{cd.kind === "cost" ? ` (cost ${money(cd.price)})` : ""}</span>
                      <span style={{ fontSize: 11.5, color: cd.stale ? "var(--amberink)" : c.hint }}>{fmtDate(cd.as_of)}{cd.stale ? ` · ${cd.stale_text}` : ""}</span>
                    </>
                  );
                  const style = { textAlign: "left", background: "transparent", border: `1px solid ${c.line}`, borderRadius: 8, padding: "8px 10px", minHeight: 44, color: c.ink, display: "flex", flexWrap: "wrap", gap: "2px 10px", alignItems: "baseline" } as const;
                  // A supplier's reply on an RFQ is awarded in Costing, never picked from this list.
                  return rfqCand
                    ? <div key={cd.source + cd.ref} data-guide="boq.candidate_rfq" style={{ ...style, opacity: 0.7 }}>{body}<span style={{ fontSize: 11.5, color: c.hint }}>Award in Costing</span></div>
                    : <button key={cd.source + cd.ref} type="button" onClick={() => void choose(cd)} disabled={busy} data-guide="boq.candidate" style={{ ...style, cursor: "pointer" }}>{body}</button>;
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </SidePanel>
  );
}
