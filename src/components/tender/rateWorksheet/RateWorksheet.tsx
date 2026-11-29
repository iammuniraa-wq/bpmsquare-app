"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { Input } from "@/components/ui/Input";
import { summarise, WORKSHEET_TIPS, WS_GROUPS, WS_GROUP_LABEL, type WsGroup, type WsRow } from "@/lib/tender/rateWorksheet/rules";
import type { LibraryItem, WorksheetListItem, WorksheetState } from "@/lib/tender/rateWorksheet/server";
import s from "./RateWorksheet.module.css";

// Rate worksheet (docs/design/rate-worksheet.md): one BOQ line's rate built from resources, per one BOQ unit. The figures on screen
// come from summarise(), the rule the server stores and applies with; nothing is priced until "Apply to BOQ line", which goes through
// the existing estimate link. Labels, values and actions only; explanations sit behind the "i".

type Draft = { key: string; group: WsGroup; description: string; uom: string; qty: string; waste: string; rate: string; product_id: string | null };

const GROUP_COLOUR: Record<WsGroup | "overhead", string> = { materials: "var(--blue)", labour: "var(--teal)", equipment: "var(--amberc)", subcontract: "var(--purple)", overhead: "var(--hint)" };
const OPEN_KEY = "bpm.rateWorksheet.groups";

let seq = 0;
const nextKey = () => `r${++seq}`;
const toDraft = (r: WsRow): Draft => ({ key: nextKey(), group: r.group, description: r.description, uom: r.uom ?? "", qty: String(r.qty_per_unit), waste: String(r.waste_pct), rate: String(r.rate), product_id: r.product_id });
const numberOf = (v: string): number | null => (/^\d+(\.\d+)?$/.test(v.trim()) ? Number(v.trim()) : v.trim() === "" ? 0 : null);
const toRow = (d: Draft): WsRow => ({ group: d.group, description: d.description.trim(), uom: d.uom.trim() || null, qty_per_unit: numberOf(d.qty) ?? 0, waste_pct: numberOf(d.waste) ?? 0, rate: numberOf(d.rate) ?? 0, product_id: d.product_id });
const fmt = (n: number, min = 2, max = 2) => n.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
const qtyText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const body = (drafts: readonly Draft[], overhead: string) => JSON.stringify({ rows: drafts.map((d) => [d.group, d.description, d.uom, d.qty, d.waste, d.rate, d.product_id]), overhead });

export default function RateWorksheet({ opportunityId, initial, backHref }: { opportunityId: string; initial: WorksheetState; backHref: string }) {
  const base = `/api/opportunities/${opportunityId}/tender/rate-worksheet`;
  const [state, setState] = useState(initial);
  const [drafts, setDrafts] = useState<Draft[]>(() => (initial.worksheet?.rows ?? []).map(toDraft));
  const [overhead, setOverhead] = useState(String(initial.worksheet?.overhead_pct ?? initial.default_overhead_pct));
  const [saved, setSaved] = useState(() => body((initial.worksheet?.rows ?? []).map(toDraft).map((d, i) => ({ ...d, key: String(i) })), String(initial.worksheet?.overhead_pct ?? initial.default_overhead_pct)));
  const [open, setOpen] = useState<Record<WsGroup, boolean>>({ materials: true, labour: true, equipment: true, subcontract: true });
  const [busy, setBusy] = useState<"save" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [libraryFor, setLibraryFor] = useState<WsGroup | null>(null);
  const [copyOpen, setCopyOpen] = useState(false);

  // Which groups are open is remembered on this device; the screen works the same without it.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(OPEN_KEY);
      const v = raw ? (JSON.parse(raw) as Partial<Record<WsGroup, boolean>>) : null;
      if (v && typeof v === "object") setOpen((o) => ({ ...o, ...Object.fromEntries(WS_GROUPS.filter((g) => typeof v[g] === "boolean").map((g) => [g, v[g]])) }));
    } catch { /* private window: keep the default */ }
  }, []);
  const toggle = (g: WsGroup) => setOpen((o) => {
    const n = { ...o, [g]: !o[g] };
    try { window.localStorage.setItem(OPEN_KEY, JSON.stringify(n)); } catch { /* not remembered */ }
    return n;
  });

  const { line } = state;
  const unit = line.uom ?? "unit";
  const cur = state.currency ? `${state.currency} ` : "";
  const canEdit = state.can_edit;
  const overheadPct = numberOf(overhead);
  const rows = useMemo(() => drafts.map(toRow), [drafts]);
  const sum = useMemo(() => summarise({ rows, overheadPct: overheadPct != null && overheadPct <= 100 ? overheadPct : 0, boqQty: line.qty, markupPct: line.markup_pct, discountPct: line.discount_pct }), [rows, overheadPct, line.qty, line.markup_pct, line.discount_pct]);
  const perUnit = (n: number) => (line.qty > 0 ? n / line.qty : 0);
  const dirty = body(drafts.map((d, i) => ({ ...d, key: String(i) })), overhead) !== saved;
  const invalid = drafts.some((d) => numberOf(d.qty) === null || numberOf(d.waste) === null || numberOf(d.rate) === null) || overheadPct === null || overheadPct > 100;
  const qtyMoved = !!state.worksheet && Math.abs(state.worksheet.saved_for_qty - line.qty) > 0.0005;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const adopt = useCallback((next: WorksheetState) => {
    setState(next);
    const d = (next.worksheet?.rows ?? []).map(toDraft);
    const o = String(next.worksheet?.overhead_pct ?? next.default_overhead_pct);
    setDrafts(d); setOverhead(o);
    setSaved(body(d.map((x, i) => ({ ...x, key: String(i) })), o));
  }, []);

  const edit = (key: string, patch: Partial<Draft>) => setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const addRow = (group: WsGroup, from?: LibraryItem) => {
    setDrafts((list) => [...list, { key: nextKey(), group, description: from?.name ?? "", uom: from?.uom ?? "", qty: from ? "1" : "", waste: "0", rate: from?.rate != null ? String(from.rate) : "", product_id: from?.id ?? null }]);
    setOpen((o) => ({ ...o, [group]: true }));
  };
  const discard = () => { setDrafts((state.worksheet?.rows ?? []).map(toDraft)); setOverhead(String(state.worksheet?.overhead_pct ?? state.default_overhead_pct)); setError(null); setNotice(null); };

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || !canEdit) return;
    setBusy("save"); setError(null); setNotice(null);
    try {
      const res = await fetch(`${base}/${line.boq_id}`, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ rows: drafts.map((d) => ({ group: d.group, description: d.description, uom: d.uom, qty_per_unit: d.qty.trim() === "" ? 0 : d.qty.trim(), waste_pct: d.waste.trim() === "" ? 0 : d.waste.trim(), rate: d.rate.trim() === "" ? 0 : d.rate.trim(), product_id: d.product_id })), overhead_pct: overhead.trim() === "" ? 0 : overhead.trim(), updated_at: state.worksheet?.updated_at }),
      });
      const j = (await res.json().catch(() => ({}))) as WorksheetState & { error?: string };
      if (!res.ok) { setError(j.error ?? "The worksheet could not be saved"); return; }
      adopt(j);
      setNotice(j.link?.applied ? "Saved. The BOQ line keeps its rate until you apply the worksheet again." : "Saved.");
    } catch { setError("The worksheet could not be saved. Check the connection and try again."); }
    finally { setBusy(null); }
  }

  async function apply() {
    if (busy || !canEdit || dirty) return;
    setBusy("apply"); setError(null); setNotice(null);
    try {
      const res = await fetch(`${base}/${line.boq_id}/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const j = (await res.json().catch(() => ({}))) as { error?: string; cost?: number; rate?: number; state?: WorksheetState };
      if (!res.ok || !j.state) { setError(j.error ?? "The line could not be priced"); return; }
      adopt(j.state);
      setNotice(`BOQ line priced: cost ${fmt(j.cost ?? 0, 2, 4)} + ${fmt(j.state.line.markup_pct, 0, 2)}% markup = rate ${cur}${fmt(j.rate ?? 0)}.`);
    } catch { setError("The line could not be priced. Check the connection and try again."); }
    finally { setBusy(null); }
  }

  const status = !state.worksheet ? { cls: s.chipNone, text: "Not saved yet" }
    : !state.link?.applied ? { cls: s.chipInfo, text: "Saved, not applied" }
    : state.link.stale ? { cls: s.chipWarn, text: "Changed since it priced the line" }
    : { cls: s.chipGood, text: "Prices the BOQ line" };
  const parts: [WsGroup | "overhead", string, number][] = [...WS_GROUPS.map((g): [WsGroup, string, number] => [g, WS_GROUP_LABEL[g], sum.byGroup[g]]), ["overhead", "Overhead", sum.overhead]];
  const canApply = canEdit && !!state.worksheet && !dirty && state.other_estimates.length === 0 && !qtyMoved;

  return (
    <form onSubmit={save} data-guide="rate_worksheet" noValidate>
      <div style={{ marginBottom: 8 }}>
        <Link href={backHref} style={{ fontSize: 12.5, color: "var(--muted)", textDecoration: "none" }} data-guide="rate_worksheet.back">← Back to the BOQ</Link>
      </div>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1 className="bpm-t-page" style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "var(--ink)", overflowWrap: "anywhere" }}>{[line.item_no, line.description].filter(Boolean).join(" · ")}</h1>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 2 }}>
            {qtyText(line.qty)} {unit} · {[state.deal.ref, state.deal.title].filter(Boolean).join(" ")} · Rate worksheet per 1 {unit}{state.worksheet?.ref ? ` · ${state.worksheet.ref}` : ""}
          </div>
        </div>
        <span className={`${s.chip} ${status.cls}`} data-guide="rate_worksheet.status">{status.text}</span>
      </div>

      {state.locked && <div role="alert" className={`${s.alert} ${s.alertWarn}`}>{state.locked}</div>}
      {!state.locked && !canEdit && <div role="status" className={`${s.alert} ${s.alertWarn}`}>You can view this worksheet but not change it.</div>}
      {state.other_estimates.length > 0 && <div role="alert" className={`${s.alert} ${s.alertWarn}`}>This line is priced from {state.other_estimates.join(", ")}. Unlink it in the BOQ row before applying a worksheet.</div>}
      {qtyMoved && <div role="alert" className={`${s.alert} ${s.alertWarn}`}>The BOQ quantity changed from {qtyText(state.worksheet!.saved_for_qty)} to {qtyText(line.qty)} {unit}. Save to rebuild the quantities, then apply.</div>}
      {error && <div role="alert" className={`${s.alert} ${s.alertBad}`} data-guide="rate_worksheet.error">{error}</div>}
      {notice && !error && <div role="status" className={`${s.alert} ${s.alertGood}`}>{notice}</div>}

      <div className={s.grid}>
        <div>
          {canEdit && (
            <div className={s.tools}>
              <Button type="button" variant="secondary" onClick={() => setCopyOpen(true)} data-guide="rate_worksheet.copy">Copy from another worksheet</Button>
              <InfoTip label="Copy from another worksheet">{WORKSHEET_TIPS.copy}</InfoTip>
            </div>
          )}
          {WS_GROUPS.map((g) => {
            const mine = drafts.map((d, i) => ({ d, i })).filter((x) => x.d.group === g);
            return (
              <div className={s.card} key={g} data-guide={`rate_worksheet.group.${g}`}>
                <button type="button" className={s.ghead} aria-expanded={open[g]} onClick={() => toggle(g)}>
                  <span className={s.chev} aria-hidden="true">{open[g] ? "▾" : "▸"}</span>
                  <i className={s.dot} style={{ background: GROUP_COLOUR[g] }} aria-hidden="true" />
                  <span className={s.gname}>{WS_GROUP_LABEL[g]}</span>
                  <span className={s.gcount}>{mine.length}</span>
                  <span className={s.gtot}>{fmt(perUnit(sum.byGroup[g]), 2, 4)}</span>
                </button>
                {open[g] && (
                  <div className={s.rows}>
                    {mine.length > 0 && (
                      <div className={`${s.row} ${s.rowHead}`}>
                        <span>Resource</span>
                        <span>Unit</span>
                        <span className={s.num}>Qty per {unit}<InfoTip label={`Quantity per ${unit}`}>{WORKSHEET_TIPS.qtyPerUnit}</InfoTip></span>
                        <span className={s.num}>Waste %<InfoTip label="Waste percent">{WORKSHEET_TIPS.waste}</InfoTip></span>
                        <span className={s.num}>Rate<InfoTip label="Resource rate">{WORKSHEET_TIPS.rate}</InfoTip></span>
                        <span className={s.num}>Cost per {unit}</span>
                        <span />
                      </div>
                    )}
                    {mine.length === 0 && <div className={s.none}>No {WS_GROUP_LABEL[g].toLowerCase()} yet.</div>}
                    {mine.map(({ d, i }) => (
                      <div className={s.row} key={d.key}>
                        <div className={s.cName}>
                          <label className={s.cellLabel} htmlFor={`${d.key}-n`}>Resource</label>
                          <Input id={`${d.key}-n`} aria-label="Resource" value={d.description} maxLength={200} disabled={!canEdit} onChange={(e) => edit(d.key, { description: e.target.value })} placeholder="Name of the resource" />
                          {d.product_id && <div className={s.lib}>From the library</div>}
                        </div>
                        <div>
                          <label className={s.cellLabel} htmlFor={`${d.key}-u`}>Unit</label>
                          <Input id={`${d.key}-u`} aria-label="Unit" value={d.uom} maxLength={20} disabled={!canEdit} onChange={(e) => edit(d.key, { uom: e.target.value })} />
                        </div>
                        <div>
                          <label className={s.cellLabel} htmlFor={`${d.key}-q`}>Qty per {unit}</label>
                          <Input id={`${d.key}-q`} aria-label={`Quantity per ${unit}`} inputMode="decimal" value={d.qty} invalid={numberOf(d.qty) === null} disabled={!canEdit} onChange={(e) => edit(d.key, { qty: e.target.value })} />
                        </div>
                        <div>
                          <label className={s.cellLabel} htmlFor={`${d.key}-w`}>Waste %</label>
                          <Input id={`${d.key}-w`} aria-label="Waste percent" inputMode="decimal" value={d.waste} invalid={numberOf(d.waste) === null} disabled={!canEdit} onChange={(e) => edit(d.key, { waste: e.target.value })} />
                        </div>
                        <div>
                          <label className={s.cellLabel} htmlFor={`${d.key}-r`}>Rate</label>
                          <Input id={`${d.key}-r`} aria-label="Resource rate" inputMode="decimal" value={d.rate} invalid={numberOf(d.rate) === null} disabled={!canEdit} onChange={(e) => edit(d.key, { rate: e.target.value })} />
                        </div>
                        <div className={`${s.amount} ${s.cAmount}`}>
                          <span className={s.cellLabel}>Cost per {unit}</span>
                          {fmt(perUnit(sum.rowCosts[i] ?? 0), 2, 4)}
                        </div>
                        <div className={s.cDel}>
                          {canEdit && <button type="button" className={s.del} aria-label={`Remove ${d.description || "row"}`} onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}>×</button>}
                        </div>
                      </div>
                    ))}
                    {canEdit && (
                      <div className={s.gfoot}>
                        <Button type="button" variant="quiet" onClick={() => addRow(g)} data-guide={`rate_worksheet.add.${g}`}>+ Add row</Button>
                        <Button type="button" variant="quiet" onClick={() => setLibraryFor(g)} data-guide={`rate_worksheet.library.${g}`}>+ From the library</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <aside className={s.side} data-guide="rate_worksheet.summary">
          <div className={s.sideCard}>
            <div className={s.lbl}>Cost per {unit}, excl. VAT</div>
            <div className={s.big}>{cur}{fmt(sum.cost_per_unit ?? perUnit(sum.total), 2, 4)}</div>
            <div className={s.lbl}>Cost for {qtyText(line.qty)} {unit} <b style={{ color: "var(--ink)" }}>{cur}{fmt(sum.total)}</b><InfoTip label="Cost for the whole line">{WORKSHEET_TIPS.wholeLine}</InfoTip></div>
            <div className={s.bar} aria-hidden="true">
              {parts.map(([k, , v]) => <i key={k} style={{ width: `${sum.total > 0 ? (v / sum.total) * 100 : 0}%`, background: GROUP_COLOUR[k] }} />)}
            </div>
            <div className={s.leg}>
              {parts.map(([k, name, v]) => (
                <div key={k}><i className={s.dot} style={{ background: GROUP_COLOUR[k] }} aria-hidden="true" />{name}<span>{fmt(perUnit(v), 2, 4)} · {sum.total > 0 ? Math.round((v / sum.total) * 100) : 0}%</span></div>
              ))}
            </div>
            <div className={s.ladder}>
              <div><span>Direct cost</span><b>{fmt(perUnit(sum.direct), 2, 4)}</b></div>
              <div>
                <span>
                  <label htmlFor="rw-ovh">Overhead</label>
                  <Input id="rw-ovh" className={s.ovh} inputMode="decimal" value={overhead} invalid={overheadPct === null || overheadPct > 100} disabled={!canEdit} onChange={(e) => setOverhead(e.target.value)} aria-label="Overhead percent" data-guide="rate_worksheet.overhead" /> %
                  <InfoTip label="Overhead">{WORKSHEET_TIPS.overhead}</InfoTip>
                </span>
                <span className={s.v}>{fmt(perUnit(sum.overhead), 2, 4)}</span>
              </div>
              <div><span className={s.strong}>Cost per {unit}</span><b className={s.strong}>{fmt(sum.cost_per_unit ?? perUnit(sum.total), 2, 4)}</b></div>
            </div>
            <div className={s.sub}>On the BOQ line</div>
            <div className={s.ladder} style={{ marginTop: 6 }}>
              <div><span>Markup {fmt(line.markup_pct, 0, 2)}%<InfoTip label="Markup">{WORKSHEET_TIPS.markup}</InfoTip></span><span className={s.v}>{sum.rate != null && sum.cost_per_unit != null ? fmt(sum.rate - sum.cost_per_unit, 2, 4) : "–"}</span></div>
              <div><span>Rate per {unit}</span><b data-guide="rate_worksheet.rate">{sum.rate != null ? `${cur}${fmt(sum.rate)}` : "–"}</b></div>
              <div><span>Line amount</span><b>{sum.amount != null ? `${cur}${fmt(sum.amount)}` : "–"}</b></div>
            </div>
            {canEdit && (
              <div className={s.applyRow}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ flex: 1 }}>
                    <Button type="button" variant="secondary" loading={busy === "apply"} disabled={!canApply || busy !== null} onClick={() => void apply()} style={{ width: "100%" }} data-guide="rate_worksheet.apply">Apply to BOQ line</Button>
                  </div>
                  <InfoTip label="Apply to BOQ line">{WORKSHEET_TIPS.apply}</InfoTip>
                </div>
                {dirty && <div className={s.hintline}>Save first, then apply.</div>}
              </div>
            )}
            {state.link?.applied && (
              <div className={s.hintline} style={{ marginTop: 10 }}>
                On the BOQ now: cost {fmt(line.unit_cost ?? 0, 2, 4)}, rate {cur}{fmt(line.rate)}, amount {cur}{fmt(line.amount)}
              </div>
            )}
          </div>
        </aside>
      </div>

      {canEdit && (
        <div className="bpm-form-footer" data-guide="rate_worksheet.footer">
          <div className="bpm-form-footer-left">
            <span className={`${s.savemsg} ${dirty ? s.savemsgDirty : ""}`} role="status">{invalid ? "A figure is not a number" : dirty ? "Unsaved changes" : state.worksheet ? "All changes saved" : "Nothing to save yet"}</span>
          </div>
          <Button type="button" variant="secondary" disabled={!dirty || busy !== null} onClick={discard} data-guide="rate_worksheet.discard">Discard</Button>
          <Button type="submit" variant="primary" loading={busy === "save"} disabled={!dirty || invalid || busy !== null} data-guide="rate_worksheet.save">{busy === "save" ? "Saving…" : "Save"}</Button>
        </div>
      )}

      {libraryFor && <LibraryPanel base={base} group={libraryFor} onClose={() => setLibraryFor(null)} onAdd={(item) => addRow(libraryFor, item)} cur={cur} />}
      {copyOpen && (
        <CopyPanel
          base={base} except={state.worksheet?.estimate_id ?? null} hasRows={drafts.length > 0} onClose={() => setCopyOpen(false)}
          onUse={(copied, o) => { setDrafts(copied.map(toDraft)); setOverhead(String(o)); setCopyOpen(false); setNotice(null); setError(null); }}
        />
      )}
    </form>
  );
}

function LibraryPanel({ base, group, onClose, onAdd, cur }: { base: string; group: WsGroup; onClose: () => void; onAdd: (item: LibraryItem) => void; cur: string }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [available, setAvailable] = useState(true);
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${base}/library?q=${encodeURIComponent(q)}`);
        const j = (await res.json().catch(() => ({}))) as { available?: boolean; items?: LibraryItem[] };
        if (!live) return;
        setFailed(!res.ok); setAvailable(j.available !== false); setItems(j.items ?? []);
      } catch { if (live) { setFailed(true); setItems([]); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [base, q]);

  return (
    <SidePanel title={`Add ${WS_GROUP_LABEL[group].toLowerCase()} from the library`} subtitle="The library is your Products catalogue." onClose={onClose}>
      <Input autoFocus aria-label="Search the library" placeholder="Search by name, SKU or reference" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%", minHeight: 44 }} />
      {items === null && <div className={s.none}>Loading…</div>}
      {failed && <div role="alert" className={`${s.alert} ${s.alertBad}`} style={{ marginTop: 10 }}>The library could not be read.</div>}
      {!failed && items !== null && !available && <div className={s.none}>This workspace has no Products catalogue. Type the resource with “Add row”.</div>}
      {!failed && items !== null && available && items.length === 0 && <div className={s.none}>Nothing found. Type the resource with “Add row”.</div>}
      {(items ?? []).map((it) => (
        <div className={s.pick} key={it.id}>
          <div>
            {it.name}
            <small>{[it.ref ?? it.sku, it.rate != null ? `${cur}${fmt(it.rate, 2, 4)}${it.uom ? ` / ${it.uom}` : ""}` : "No cost in Products yet"].filter(Boolean).join(" · ")}</small>
          </div>
          <Button type="button" variant="secondary" onClick={() => { onAdd(it); setAdded((a) => new Set(a).add(it.id)); }}>{added.has(it.id) ? "Added" : "Add"}</Button>
        </div>
      ))}
    </SidePanel>
  );
}

function CopyPanel({ base, except, hasRows, onClose, onUse }: { base: string; except: string | null; hasRows: boolean; onClose: () => void; onUse: (rows: WsRow[], overheadPct: number) => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<WorksheetListItem[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`${base}?q=${encodeURIComponent(q)}${except ? `&except=${except}` : ""}`);
        const j = (await res.json().catch(() => ({}))) as { items?: WorksheetListItem[] };
        if (live) { setFailed(res.ok ? null : "The worksheets could not be read."); setItems(j.items ?? []); }
      } catch { if (live) { setFailed("The worksheets could not be read."); setItems([]); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [base, q, except]);

  async function use(id: string) {
    setBusy(id); setFailed(null);
    try {
      const res = await fetch(`${base}?from=${id}`);
      const j = (await res.json().catch(() => ({}))) as { rows?: WsRow[]; overhead_pct?: number; error?: string };
      if (!res.ok || !j.rows) { setFailed(j.error ?? "That worksheet could not be read."); return; }
      onUse(j.rows, j.overhead_pct ?? 0);
    } catch { setFailed("That worksheet could not be read."); }
    finally { setBusy(null); }
  }

  return (
    <SidePanel title="Copy from another worksheet" onClose={onClose}>
      {hasRows && <div role="alert" className={`${s.alert} ${s.alertWarn}`}>The rows on this worksheet are replaced. Nothing is stored until you save.</div>}
      <Input autoFocus aria-label="Search worksheets" placeholder="Search by BOQ item or reference" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%", minHeight: 44 }} />
      {failed && <div role="alert" className={`${s.alert} ${s.alertBad}`} style={{ marginTop: 10 }}>{failed}</div>}
      {items === null && <div className={s.none}>Loading…</div>}
      {items !== null && items.length === 0 && !failed && <div className={s.none}>No other saved worksheet yet. Save this one and it can be copied to the next line.</div>}
      {(items ?? []).map((it) => (
        <div className={s.pick} key={it.estimate_id}>
          <div>
            {it.name.replace(/^Rate worksheet\s*/, "") || it.name}
            <small>{[it.ref, it.this_deal ? "This tender" : it.deal].filter(Boolean).join(" · ")}</small>
          </div>
          <Button type="button" variant="secondary" loading={busy === it.estimate_id} disabled={busy !== null} onClick={() => void use(it.estimate_id)}>Use these rows</Button>
        </div>
      ))}
    </SidePanel>
  );
}
