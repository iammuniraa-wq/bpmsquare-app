"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import ConfidenceMeter from "@/components/ui/ConfidenceMeter";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { CAD_TIPS } from "@/lib/cad/tips";
import { EDITABLE_SPEC, tickProblem, tickableKeys, type BomProposalLine, type Check, type ProductProposal } from "@/lib/cad/proposal";
import { filterCounts, filterLines, uniqueNotes, visibleRows, type LineFilter } from "@/lib/cad/reviewSteps";
import { SPEC_LABEL, SPEC_UNIT, type Evidence } from "@/lib/cad/sheetTypes";
import { lineNotes, placeOf, whereRead, whereValueRead, type WhereRead } from "@/lib/cad/whereRead";
import ConversionsBlock from "./ConversionsBlock";
import r from "./ExtractionReview.module.css";

// The left panel ("Where it was read") and the one bill-of-materials table of the Extraction review screen. Every edit, tick and mapping goes
// through the same callbacks the old Review view used; only the layout changed. A line is a row: tick, the line as read from the sheet with its
// source, the quantity, the D365 item (picked in the row when it has none) and how sure the reading is.

export type ItemOpt = { sku: string; name: string; uom: string | null };
type Save = (path: string, value: number | string | null) => Promise<boolean>;

const fmt = (n: number | null | undefined, dp = 2): string => (n == null ? "-" : n.toLocaleString("en-GB", { maximumFractionDigits: dp }));
const FILTER_LABEL: Record<LineFilter, string> = { all: "All", ready: "Ready", code: "Needs code", qty: "Needs quantity" };
const MAX_QUOTES = 3;
const FILTERS: LineFilter[] = ["all", "ready", "code", "qty"];
const CHECK_NOTE: Record<Check["status"], string> = { pass: r.noteOk, warn: r.noteWarn, fail: r.noteBad, open: r.noteOpen };

function NoteIcon({ status }: { status: Check["status"] }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{status === "pass" ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : <><path d="M12 8v5" /><path d="M12 16.5v.01" /></>}</svg>;
}

// ── Where it was read ─────────────────────────────────────────────────────────────────────────────────────────────

/** A small sheet with the selected line's region marked, only when the reader stored one. The extents come from every region read on that page. */
function Paper({ evidence, all }: { evidence: Evidence; all: Evidence[] }) {
  const reg = evidence.region;
  if (!reg || !reg.every(Number.isFinite) || reg[2] <= reg[0] || reg[3] <= reg[1]) return null;
  const same = all.filter((e) => e.page === evidence.page && e.region).map((e) => e.region as [number, number, number, number]);
  const minX = Math.min(0, ...same.map((x) => x[0])), minY = Math.min(0, ...same.map((x) => x[1]));
  const maxX = Math.max(...same.map((x) => x[2])) * 1.08, maxY = Math.max(...same.map((x) => x[3])) * 1.08;
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const x = reg[0] - minX, y = maxY - reg[3];
  return (
    <div className={r.paper}>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Where the line sits on ${placeOf(evidence)}`} preserveAspectRatio="xMidYMid meet" style={{ maxHeight: 220 }}>
        <rect className={r.paperBox} x="0" y="0" width={w} height={h} />
        <rect className={r.paperHit} x={x} y={y} width={Math.max(reg[2] - reg[0], w * 0.02)} height={Math.max(reg[3] - reg[1], h * 0.02)} rx={w * 0.004} />
      </svg>
    </div>
  );
}

function SourcePanel({ p, line, editable, busy, onSave, onTick }: { p: ProductProposal; line: BomProposalLine | null; editable: boolean; busy: boolean; onSave: Save; onTick: (path: string, on: boolean) => void }) {
  const [edit, setEdit] = useState<{ path: string; value: string } | null>(null);
  const ticks = new Set(p.ticks ?? []);
  const specs = EDITABLE_SPEC.map((f) => ({ f, v: p.spec[f] })).filter((x) => x.v);
  const all = p.lines.flatMap((l) => l.evidence);
  const from = line ? whereRead(p, line) : null;
  const quotes = (line?.evidence ?? []).filter((e) => e.origin !== "user");
  const weight = p.checks.find((c) => c.id === "weight");
  const others = p.checks.filter((c) => c.id !== "weight" && c.status !== "pass");
  return (
    <section className={r.card} aria-label="Where it was read" data-guide="drawings.review_source">
      <div className={r.cardHead}>Where it was read <InfoTip label="Where it was read">{CAD_TIPS.evidence}</InfoTip></div>
      <div className={r.cardBody}>
        {line ? (
          <>
            {line.evidence[0]?.region && <Paper evidence={line.evidence[0]} all={all} />}
            <p className={r.from}><strong>{line.label}</strong><br />{from!.text}</p>
            {from!.check && <div className={`${r.note} ${r.noteWarn}`} role="status"><NoteIcon status="warn" /><div>{from!.check}</div></div>}
            {quotes.slice(0, MAX_QUOTES).map((e, i) => <p key={i} className={r.quote}><span className={r.quoteMeta}>{placeOf(e)}{e.origin === "ai" ? ", read by AI" : ""}</span>{e.quote}</p>)}
            {quotes.length > MAX_QUOTES && <p className={r.from}>and {quotes.length - MAX_QUOTES} more rows</p>}
            {lineNotes(p, line).map((n) => <p key={n} className={r.from}>{n}</p>)}
            {line.note && <p className={r.quote}>{line.note}</p>}
          </>
        ) : <p className={r.quote}>Pick a line to see the words it was read from.</p>}

        <ul className={r.figures} aria-label="Key figures">
          {specs.map(({ f, v }) => (
            <li key={f} className={r.figure}>
              {editable && <label className={r.tickBox} style={{ margin: 0 }}><input type="checkbox" checked={ticks.has(`spec.${f}`)} disabled={busy} onChange={(e) => onTick(`spec.${f}`, e.target.checked)} aria-label={`Carry ${SPEC_LABEL[f]} to the product`} data-guide="drawings.review_tick_value" /></label>}
              <span className={r.fLabel}>{SPEC_LABEL[f]}<span className={r.src} title={whereValueRead(p, v!.evidence).check ?? undefined}>{whereValueRead(p, v!.evidence).text}</span></span>
              {edit?.path === `spec.${f}` ? (
                <span className={r.edit}>
                  <Input value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} inputMode="decimal" aria-label={SPEC_LABEL[f]} style={{ maxWidth: 110 }} data-guide="drawings.review_value" />
                  <Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await onSave(edit.path, Number(edit.value))) setEdit(null); }} data-guide="drawings.review_value_save">Save</Button>
                  <Button size="sm" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button>
                </span>
              ) : (
                <>
                  <strong>{fmt(v!.value, 4)}{SPEC_UNIT[f] ? ` ${SPEC_UNIT[f]}` : ""}</strong>
                  {editable && <Button size="sm" variant="quiet" onClick={() => setEdit({ path: `spec.${f}`, value: String(v!.value) })} aria-label={`Edit ${SPEC_LABEL[f]}`} data-guide="drawings.review_value_edit">Edit</Button>}
                </>
              )}
            </li>
          ))}
        </ul>

        {weight && <div className={`${r.note} ${CHECK_NOTE[weight.status]}`} role="status"><NoteIcon status={weight.status} /><div>{weight.status === "pass" ? weight.detail : `${weight.label}: ${weight.detail}`}</div></div>}
        {others.map((c) => <div key={c.id} className={`${r.note} ${CHECK_NOTE[c.status]}`}><NoteIcon status={c.status} /><div><strong>{c.label}.</strong> {c.detail}</div></div>)}
        {uniqueNotes(p.notes, p.checks).map((n, i) => <div key={i} className={`${r.note} ${r.noteWarn}`}><NoteIcon status="warn" /><div>{n}</div></div>)}
      </div>
    </section>
  );
}

// ── The table ─────────────────────────────────────────────────────────────────────────────────────────────────────

function ItemPicker({ line, busy, findItems, onPick }: { line: BomProposalLine; busy: boolean; findItems: (q: string) => Promise<ItemOpt[]>; onPick: (sku: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<ItemOpt[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => { void findItems(q.trim()).then((x) => { if (live) setRows(x); }); }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [open, q, findItems]);
  const prompt = line.status === "mix_needed" ? "Pick the mix code" : "Pick an item";
  if (!open) {
    return (
      <button type="button" className={r.pickTrigger} onClick={() => setOpen(true)} aria-haspopup="listbox" aria-label={`${prompt} for ${line.label}`} data-guide="drawings.review_pick">
        <span>{prompt}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
    );
  }
  const typed = q.trim();
  const exact = (rows ?? []).some((x) => x.sku.toLowerCase() === typed.toLowerCase());
  const pick = async (sku: string) => { if (await onPick(sku)) { setOpen(false); setQ(""); } };
  return (
    <div className={r.picker}>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by code or name" aria-label={`Search an item for ${line.label}`} autoFocus onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }} data-guide="drawings.review_sku" />
      <ul className={r.results} role="listbox" aria-label="Matching items">
        {rows === null && <li className={r.pickEmpty}>Searching</li>}
        {rows?.map((x) => <li key={x.sku} role="option" aria-selected={false}><button type="button" disabled={busy} onClick={() => pick(x.sku)}><span><span className={r.code}>{x.sku}</span> {x.name}</span></button></li>)}
        {rows && rows.length === 0 && !typed && <li className={r.pickEmpty}>No items yet.</li>}
        {typed && !exact && <li role="option" aria-selected={false}><button type="button" disabled={busy} onClick={() => pick(typed)}><span>Use the code <span className={r.code}>{typed}</span></span></button></li>}
      </ul>
      <div><Button size="sm" variant="quiet" onClick={() => setOpen(false)}>Cancel</Button></div>
    </div>
  );
}

function LineRow({ line, from, name, selected, editable, busy, ticked, why, findItems, onSelect, onSave, onTick }: { line: BomProposalLine; from: WhereRead; name: string | undefined; selected: boolean; editable: boolean; busy: boolean; ticked: boolean; why: string | null; findItems: (q: string) => Promise<ItemOpt[]>; onSelect: () => void; onSave: Save; onTick: (on: boolean) => void }) {
  const [qty, setQty] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const mapped = line.status === "mapped" && !!line.sku;
  const saveQty = async () => {
    const n = Number(qty);
    if (qty === null || !qty.trim() || !Number.isFinite(n)) return;
    if (await onSave(`line.${line.id}.qty`, n)) setQty(null);
  };
  const tags = [line.origin === "ai" ? "read by AI" : null, line.edited ? "edited" : null].filter(Boolean).join(", ");
  return (
    <tr data-selected={selected} data-guide="drawings.review_line">
      <td className={`${r.cTick}`}>
        {editable && (
          <label className={r.tickBox} title={why ?? undefined}>
            <input type="checkbox" checked={ticked} disabled={busy || (!ticked && why !== null)} onChange={(e) => onTick(e.target.checked)} aria-label={`Send ${line.label} to the product`} data-guide="drawings.review_tick" />
          </label>
        )}
      </td>
      <td className={r.cLine}>
        <button type="button" className={r.lineBtn} onClick={onSelect} aria-pressed={selected} aria-label={`Show where ${line.label} was read`} data-guide="drawings.review_show">
          <strong>{line.label}</strong>
          {line.evidence.length > 0 && <span className={r.src}>{line.source}{tags ? ` (${tags})` : ""}</span>}
          <span className={r.place} data-check={from.check ? true : undefined} data-guide="drawings.review_where">{from.text}{from.check ? ". Look at the page" : ""}</span>
        </button>
      </td>
      <td className={`${r.cQty} ${r.qty}`}>
        <span className={r.label}>Quantity</span>
        {qty !== null ? (
          <span className={r.edit}>
            <Input value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Quantity" inputMode="decimal" aria-label={`Quantity for ${line.label}`} style={{ maxWidth: 100 }} autoFocus onKeyDown={(e) => { if (e.key === "Enter") void saveQty(); if (e.key === "Escape") setQty(null); }} data-guide="drawings.review_qty" />
            <Button size="sm" variant="primary" loading={busy} onClick={saveQty} data-guide="drawings.review_save">Save</Button>
            <Button size="sm" variant="quiet" onClick={() => setQty(null)}>Cancel</Button>
          </span>
        ) : line.qty == null ? (
          editable ? <Button size="sm" variant="secondary" onClick={() => setQty("")} aria-label={`Enter the quantity for ${line.label}`} data-guide="drawings.review_edit">Enter quantity</Button> : "-"
        ) : (
          <>
            {fmt(line.qty, 3)} {line.unit}
            {editable && <> <Button size="sm" variant="quiet" onClick={() => setQty(String(line.qty))} aria-label={`Edit the quantity of ${line.label}`} data-guide="drawings.review_edit">Edit</Button></>}
          </>
        )}
      </td>
      <td className={r.cItem}>
        <span className={r.label}>D365 item</span>
        {mapped && !changing ? (
          <span>
            <span className={r.code}>{line.sku}</span>{name ? <> <span className={r.itemName}>{name}</span></> : null}
            {line.bom_qty != null && <span className={r.src}>{fmt(line.bom_qty, 4)} {line.bom_uom ?? ""} on the BOM</span>}
            {editable && <Button size="sm" variant="quiet" onClick={() => setChanging(true)} aria-label={`Change the item for ${line.label}`}>Change</Button>}
          </span>
        ) : editable ? (
          <ItemPicker line={line} busy={busy} findItems={findItems} onPick={async (sku) => { const ok = await onSave(`line.${line.id}.sku`, sku); if (ok) setChanging(false); return ok; }} />
        ) : <span className={r.quiet}>{line.status === "mapped" ? "-" : "No item yet"}</span>}
      </td>
      <td className={r.cMeter}>
        <ConfidenceMeter level={line.confidence} label={`Confidence: ${line.confidence}`} />
      </td>
    </tr>
  );
}

export type NewLine = { sku: string; label: string; qty: number; unit: string };

/** The form behind "+ Add line": an item code (suggested from the workspace's items), a description, a quantity and a unit. The server checks the code. */
function AddLine({ busy, findItems, onAdd, onClose }: { busy: boolean; findItems: (q: string) => Promise<ItemOpt[]>; onAdd: (l: NewLine) => Promise<boolean>; onClose: () => void }) {
  const [sku, setSku] = useState("");
  const [label, setLabel] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("");
  const [opts, setOpts] = useState<ItemOpt[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { void findItems(sku.trim()).then((x) => { if (live) setOpts(x); }); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [sku, findItems]);
  const n = Number(qty);
  const ok = Number.isFinite(n) && n > 0 && (sku.trim() !== "" || label.trim() !== "");
  const pick = (code: string) => { setSku(code); const hit = opts.find((o) => o.sku === code); if (hit) { if (!label.trim()) setLabel(hit.name); if (!unit.trim() && hit.uom) setUnit(hit.uom); } };
  return (
    <form className={r.edit} style={{ padding: 12, borderTop: "1px solid var(--line)", alignItems: "flex-end" }} onSubmit={async (e) => { e.preventDefault(); if (ok && (await onAdd({ sku: sku.trim(), label: label.trim(), qty: n, unit: unit.trim() }))) onClose(); }} data-guide="drawings.add_line_form">
      <label className="bpm-t-label" style={{ display: "grid", gap: 2 }}>Item code
        <Input value={sku} onChange={(e) => pick(e.target.value)} list="add-line-items" placeholder="Item code" autoFocus style={{ maxWidth: 160 }} data-guide="drawings.add_line_sku" />
        <datalist id="add-line-items">{opts.map((o) => <option key={o.sku} value={o.sku}>{o.name}</option>)}</datalist>
      </label>
      <label className="bpm-t-label" style={{ display: "grid", gap: 2, flex: "1 1 160px" }}>Description
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Description" data-guide="drawings.add_line_label" />
      </label>
      <label className="bpm-t-label" style={{ display: "grid", gap: 2 }}>Quantity
        <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="Quantity" style={{ maxWidth: 100 }} data-guide="drawings.add_line_qty" />
      </label>
      <label className="bpm-t-label" style={{ display: "grid", gap: 2 }}>Unit
        <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Unit" style={{ maxWidth: 80 }} data-guide="drawings.add_line_unit" />
      </label>
      <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!ok} data-guide="drawings.add_line_save">Add</Button>
      <Button size="sm" variant="quiet" onClick={onClose}>Cancel</Button>
    </form>
  );
}

export default function ReviewBoard({ p, editable, busy, names, findItems, onSave, onTick, onTickAll, onAccept, onAddLine, footer }: {
  p: ProductProposal; editable: boolean; busy: boolean; names: Map<string, string>; findItems: (q: string) => Promise<ItemOpt[]>;
  onSave: Save; onTick: (path: string, on: boolean) => void; onTickAll: (on: boolean) => void; onAccept: (v: boolean) => void; onAddLine?: (l: NewLine) => Promise<boolean>; footer?: ReactNode;
}) {
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<LineFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const [selId, setSelId] = useState<string | null>(null);
  const ticks = new Set(p.ticks ?? []);
  const counts = useMemo(() => filterCounts(p.lines), [p.lines]);
  const lines = filterLines(p.lines, filter);
  const shown = visibleRows(lines, showAll);
  const selected = p.lines.find((l) => l.id === selId) ?? p.lines.find((l) => l.evidence.length > 0) ?? p.lines[0] ?? null;
  const readyCount = tickableKeys(p).length;
  return (
    <div className={r.grid}>
      <SourcePanel p={p} line={selected} editable={editable} busy={busy} onSave={onSave} onTick={onTick} />
      <div className={r.stack}>
        <section className={r.card} aria-label="Lines" data-guide="drawings.review_table">
          <div className={r.cardHead}>
            Lines <InfoTip label="Bill of materials">{CAD_TIPS.review}</InfoTip>
            <div className={r.filters} role="group" aria-label="Show lines">
              {FILTERS.map((f) => <button key={f} type="button" className={r.chip} aria-pressed={filter === f} onClick={() => { setFilter(f); setShowAll(false); }} data-guide={`drawings.review_filter_${f}`}>{FILTER_LABEL[f]} <b>{counts[f]}</b></button>)}
            </div>
          </div>
          <div className={r.tableWrap}>
            <table className={r.table}>
              <thead>
                <tr>
                  <th scope="col" className={r.cTick}><span className="bpm-sr-only">Send to the product</span></th>
                  <th scope="col">Line read from the sheet</th>
                  <th scope="col" style={{ textAlign: "right" }}>Quantity</th>
                  <th scope="col">Dynamics 365 item</th>
                  <th scope="col">Sure? <InfoTip label="How sure">{CAD_TIPS.confidence}</InfoTip></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => (
                  <LineRow key={`${l.id}:${l.sku}:${l.qty}`} line={l} from={whereRead(p, l)} name={l.sku ? names.get(l.sku) : undefined} selected={selected?.id === l.id} editable={editable} busy={busy}
                    ticked={ticks.has(`line.${l.id}`)} why={tickProblem(p, `line.${l.id}`)} findItems={findItems} onSelect={() => setSelId(l.id)} onSave={onSave} onTick={(on) => onTick(`line.${l.id}`, on)} />
                ))}
                {lines.length === 0 && <tr><td colSpan={5} className={r.quiet}>No line here.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className={r.foot}>
            <span className={r.footGrow}>{shown.length < lines.length ? `${shown.length} of ${lines.length} lines shown` : `${lines.length} ${lines.length === 1 ? "line" : "lines"}`}</span>
            {lines.length > shown.length && <Button size="sm" variant="quiet" onClick={() => setShowAll(true)} data-guide="drawings.review_show_all">Show all</Button>}
            {showAll && lines.length > 11 && <Button size="sm" variant="quiet" onClick={() => setShowAll(false)}>Show fewer</Button>}
            {editable && onAddLine && <Button size="sm" variant="secondary" onClick={() => setAdding(true)} disabled={adding} data-guide="drawings.add_line">+ Add line</Button>}
            {editable && (
              <>
                <Button size="sm" variant="secondary" disabled={busy || readyCount === 0} onClick={() => onTickAll(true)} data-guide="drawings.review_tick_all">Tick all ready</Button>
                <Button size="sm" variant="quiet" disabled={busy || ticks.size === 0} onClick={() => onTickAll(false)} data-guide="drawings.review_untick_all">Untick all</Button>
                <InfoTip label="Ticks">{CAD_TIPS.ticks}</InfoTip>
              </>
            )}
          </div>
          {adding && onAddLine && <AddLine busy={busy} findItems={findItems} onAdd={onAddLine} onClose={() => setAdding(false)} />}
        </section>

        {(p.conversions ?? []).length > 0 && (
          <section className={r.card} aria-label="Unit conversions">
            <ConversionsBlock p={p} editable={editable} busy={busy} onSave={onSave} onTick={onTick} />
          </section>
        )}

        <div className={r.chips} style={{ fontSize: 13 }}>
          {p.accepted && <StatusPill label="Accepted" tone="green" />}
          {editable && p.accepted && <Button size="sm" variant="quiet" loading={busy} onClick={() => onAccept(false)} data-guide="drawings.review_accept">Withdraw acceptance</Button>}
          {p.accepted && <InfoTip label="Accept">{CAD_TIPS.accept}</InfoTip>}
          {footer}
        </div>
      </div>
    </div>
  );
}
