"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { Input } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS } from "@/lib/cad/tips";
import { GROUP_LABEL, type Confidence, type ExtractGroup } from "@/lib/cad/types";
import { EDITABLE_SPEC, overallStatus, summaryOf, tickProblem, tickableKeys, type BomProposalLine, type CheckStatus, type LineStatus, type ProductProposal } from "@/lib/cad/proposal";
import { SPEC_LABEL, SPEC_UNIT } from "@/lib/cad/sheetTypes";
import type { ExtractionAnswer, ItemView, ProposalAnswer } from "@/lib/cad/view";
import { ROUTES } from "@/lib/constants";
import { call } from "./api";
import { fmtDate } from "./view";
import SendPanel from "./SendPanel";
import AutoReadLine from "./AutoReadLine";
import ConversionsBlock from "./ConversionsBlock";
import { LOCK_TEXT } from "@/lib/drawings/foState";
import s from "./Extraction.module.css";

// The Review view of a PDF sheet (docs/design/pcbs-cad-extraction.md section 5): one short row per product, a row opens to its bill of materials with
// where each value was read. A person can change a code, a quantity or a headline value and accept the product; every change is logged on the server and
// nothing is sent to the ERP from here. "Everything read" lists each value the reader found, with its page and quote.

const VIEWS = ["review", "send", "read"] as const;
const CHECK_TONE: Record<CheckStatus, "green" | "amber" | "red" | "blue"> = { pass: "green", warn: "amber", fail: "red", open: "blue" };
const CHECK_LABEL: Record<CheckStatus, string> = { pass: "Checks pass", warn: "Look at this", fail: "Fails a check", open: "Open" };
const LINE_TONE: Record<LineStatus, "green" | "amber" | "blue"> = { mapped: "green", code_needed: "amber", mix_needed: "amber", qty_needed: "amber" };
const LINE_LABEL: Record<LineStatus, string> = { mapped: "Mapped", code_needed: "Code needed", mix_needed: "Mix code needed", qty_needed: "Quantity needed" };
const NEED_TIP: Partial<Record<LineStatus, "codeNeeded" | "mixNeeded" | "qtyNeeded">> = { code_needed: "codeNeeded", mix_needed: "mixNeeded", qty_needed: "qtyNeeded" };
const CONF_TONE: Record<Confidence, "green" | "amber" | "red"> = { high: "green", medium: "amber", low: "red" };
const READ_GROUPS: ExtractGroup[] = ["title", "table", "not_read"];

const fmt = (n: number | null | undefined, dp = 2): string => (n == null ? "-" : n.toLocaleString("en-GB", { maximumFractionDigits: dp }));
const page = (e: { page: number; sheet?: string; quote: string }): string => `${e.sheet ?? `Page ${e.page}`}: "${e.quote}"`;
const FILE_LABEL = { pdf: "PDF", dxf: "DXF" } as const;

type Edit = { path: string; label: string; value: string };

function LineRow({ line, editable, busy, ticked, why, onSave, onTick }: { line: BomProposalLine; editable: boolean; busy: boolean; ticked: boolean; why: string | null; onSave: (path: string, value: number | string | null) => Promise<boolean>; onTick: (on: boolean) => void }) {
  const [show, setShow] = useState(false);
  const [edit, setEdit] = useState<{ sku: string; qty: string } | null>(null);
  const tip = NEED_TIP[line.status];
  const save = async () => {
    if (!edit) return;
    if (edit.sku.trim() !== (line.sku ?? "")) { if (!(await onSave(`line.${line.id}.sku`, edit.sku.trim() || null))) return; }
    const q = Number(edit.qty);
    if (edit.qty.trim() && q !== line.qty) { if (!(await onSave(`line.${line.id}.qty`, q))) return; }
    setEdit(null);
  };
  return (
    <li className={s.line}>
      <span className={s.lineMain}>
        {editable && (
          <label className={s.tick} title={why ?? undefined}>
            <input type="checkbox" checked={ticked} disabled={busy || (!ticked && why !== null)} onChange={(e) => onTick(e.target.checked)} aria-label={`Send ${line.label} to the product`} data-guide="drawings.review_tick" />
          </label>
        )}{" "}
        <strong>{line.label}</strong>
        <span className={s.quiet}> {line.source}</span>
      </span>
      <span className={s.num}>{line.qty == null ? "-" : `${fmt(line.qty, 3)} ${line.unit}`}</span>
      <span className={s.mono}>{line.sku ?? "-"}{line.bom_qty != null && line.sku ? ` (${fmt(line.bom_qty, 4)} ${line.bom_uom ?? ""})` : ""}</span>
      <span className={s.chips}>
        <StatusPill label={LINE_LABEL[line.status]} tone={LINE_TONE[line.status]} />
        {tip && <InfoTip label={LINE_LABEL[line.status]}>{CAD_TIPS[tip]}</InfoTip>}
        <StatusPill label={line.confidence} tone={CONF_TONE[line.confidence]} />
        {line.origin === "ai" && <StatusPill label="via AI" tone="purple" />}
        {line.edited && <StatusPill label="edited" tone="blue" />}
      </span>
      <span><Button size="sm" variant="quiet" onClick={() => setShow((v) => !v)} aria-expanded={show} aria-label={`Show where ${line.label} was read`} data-guide="drawings.review_show">Show</Button></span>
      {show && (
        <div className={s.evid}>
          {line.evidence.length > 0 ? line.evidence.slice(0, 4).map((e, i) => <div key={i}>{page(e)}{e.origin === "ai" ? " (read by the model)" : ""}</div>) : <div>Entered by a person.</div>}
          {line.note && <div>{line.note}</div>}
          <InfoTip label="Evidence">{CAD_TIPS.evidence}</InfoTip>
        </div>
      )}
      {editable && (
        <div className={s.evid}>
          {edit ? (
            <div className={s.edit}>
              <Input value={edit.sku} onChange={(e) => setEdit({ ...edit, sku: e.target.value })} placeholder="Item code" aria-label={`Item code for ${line.label}`} style={{ maxWidth: 170 }} data-guide="drawings.review_sku" />
              <Input value={edit.qty} onChange={(e) => setEdit({ ...edit, qty: e.target.value })} placeholder="Quantity" inputMode="decimal" aria-label={`Quantity for ${line.label}`} style={{ maxWidth: 110 }} data-guide="drawings.review_qty" />
              <Button size="sm" variant="primary" loading={busy} onClick={save} data-guide="drawings.review_save">Save</Button>
              <Button size="sm" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button>
            </div>
          ) : <Button size="sm" variant="quiet" onClick={() => setEdit({ sku: line.sku ?? "", qty: line.qty == null ? "" : String(line.qty) })} data-guide="drawings.review_edit">Edit code or quantity</Button>}
        </div>
      )}
    </li>
  );
}

function ProductBody({ p, editable, busy, onSave, onAccept, onTick, onTickAll }: { p: ProductProposal; editable: boolean; busy: boolean; onSave: (path: string, value: number | string | null) => Promise<boolean>; onAccept: (v: boolean) => void; onTick: (path: string, on: boolean) => void; onTickAll: (on: boolean) => void }) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const specs = EDITABLE_SPEC.map((f) => ({ f, v: p.spec[f] })).filter((x) => x.v);
  const ticks = new Set(p.ticks ?? []);
  const readyCount = tickableKeys(p).length;
  return (
    <div className={s.pBody}>
      <div>
        <p className={s.sub}>Values</p>
        <ul className={s.checks}>
          {specs.map(({ f, v }) => (
            <li key={f}>
              {editable && <label className={s.tick}><input type="checkbox" checked={ticks.has(`spec.${f}`)} disabled={busy} onChange={(e) => onTick(`spec.${f}`, e.target.checked)} aria-label={`Carry ${SPEC_LABEL[f]} to the product`} data-guide="drawings.review_tick_value" /></label>}
              <span>{SPEC_LABEL[f]}: <strong>{fmt(v!.value, 4)}{SPEC_UNIT[f] ? ` ${SPEC_UNIT[f]}` : ""}</strong></span>
              {v!.evidence.origin === "user" ? <StatusPill label="edited" tone="blue" /> : <span className={s.quiet}>{page(v!.evidence)}</span>}
              {editable && (edit?.path === `spec.${f}` ? (
                <span className={s.edit}>
                  <Input value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} inputMode="decimal" aria-label={SPEC_LABEL[f]} style={{ maxWidth: 110 }} data-guide="drawings.review_value" />
                  <Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await onSave(edit.path, Number(edit.value))) setEdit(null); }} data-guide="drawings.review_value_save">Save</Button>
                  <Button size="sm" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button>
                </span>
              ) : <Button size="sm" variant="quiet" onClick={() => setEdit({ path: `spec.${f}`, label: SPEC_LABEL[f], value: String(v!.value) })} data-guide="drawings.review_value_edit">Edit</Button>)}
            </li>
          ))}
        </ul>
      </div>
      <ConversionsBlock p={p} editable={editable} busy={busy} onSave={onSave} onTick={onTick} />
      <div>
        <p className={s.sub}>Bill of materials <InfoTip label="Bill of materials">{CAD_TIPS.review}</InfoTip></p>
        {editable && (
          <div className={s.chips} style={{ marginBottom: 6 }}>
            <span>{ticks.size} ticked</span>
            <Button size="sm" variant="quiet" disabled={busy || readyCount === 0} onClick={() => onTickAll(true)} data-guide="drawings.review_tick_all">Tick all ready</Button>
            <Button size="sm" variant="quiet" disabled={busy || ticks.size === 0} onClick={() => onTickAll(false)} data-guide="drawings.review_untick_all">Untick all</Button>
            <InfoTip label="Ticks">{CAD_TIPS.ticks}</InfoTip>
          </div>
        )}
        <ul className={s.lines}>
          {p.lines.map((l) => <LineRow key={`${l.id}:${l.sku}:${l.qty}`} line={l} editable={editable} busy={busy} ticked={ticks.has(`line.${l.id}`)} why={tickProblem(p, `line.${l.id}`)} onSave={onSave} onTick={(on) => onTick(`line.${l.id}`, on)} />)}
        </ul>
      </div>
      <div>
        <p className={s.sub}>Checks <InfoTip label="Checks">{CAD_TIPS.checks}</InfoTip></p>
        <ul className={s.checks}>
          {p.checks.map((c) => <li key={c.id}><StatusPill label={c.status} tone={CHECK_TONE[c.status]} /><strong>{c.label}</strong><span className={s.quiet}>{c.detail}</span></li>)}
        </ul>
        {p.notes.length > 0 && <ul className={s.checks} style={{ marginTop: 6 }}>{p.notes.map((n, i) => <li key={i} className={s.quiet}>{n}</li>)}</ul>}
      </div>
      <div className={s.chips}>
        <span className={s.quiet}>
          Sheets: {p.sources.main.drawing_no} {p.sources.main.rev_label} ({FILE_LABEL[p.files?.main ?? "pdf"]}){p.sources.rebar ? `, rebar ${p.sources.rebar.drawing_no} ${p.sources.rebar.rev_label} (${FILE_LABEL[p.files?.rebar ?? "pdf"]})` : ", no rebar drawing found"}{p.sources.sheets.length ? `, also ${p.sources.sheets.map((x) => x.drawing_no).join(", ")}` : ""}
        </span>
        {p.accepted ? <StatusPill label={`Accepted ${fmtDate(p.accepted.at)}`} tone="green" /> : null}
        {editable && <Button size="sm" variant={p.accepted ? "quiet" : "primary"} loading={busy} onClick={() => onAccept(!p.accepted)} data-guide="drawings.review_accept">{p.accepted ? "Withdraw acceptance" : "Accept"}</Button>}
        <InfoTip label="Accept">{CAD_TIPS.accept}</InfoTip>
      </div>
    </div>
  );
}

/** `embedded`: only the Review view, without its own tab strip (the DXF panel owns the tabs). */
export default function SheetReview({ drawingId, revId, select, fileName, embedded = false, embeddedView = "review" }: { drawingId: string; revId: string; select: ReactNode; fileName: string | null; embedded?: boolean; embeddedView?: "review" | "send" }) {
  const feel = useFeel();
  const [tab, setView] = useUrlTab(VIEWS, "view");
  const view = embedded ? embeddedView : tab;
  const base = `/api/drawings/${drawingId}/revisions/${revId}`;
  const [answer, setAnswer] = useState<ProposalAnswer | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "read" | "ai" | "edit">("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<Record<string, ItemView[]> | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    const r = await call<ProposalAnswer>(`${base}/proposal`, "GET");
    if (!r.ok) { if (r.extra && (r.extra as { error?: string }).error === "Not found") setGone(true); else setError(r.error); return; }
    setError(""); setAnswer(r.data);
  }, [base]);
  useEffect(() => { setAnswer(null); setGone(false); setRows(null); void load(); }, [load]);

  useEffect(() => {
    if (view !== "read") return;
    let live = true;
    void (async () => {
      const head = await call<ExtractionAnswer>(`${base}/extraction`, "GET");
      if (!live || !head.ok) return;
      setCounts((head.data.extraction?.coverage.groups as Record<string, number> | undefined) ?? {});
      const out: Record<string, ItemView[]> = {};
      for (const g of READ_GROUPS) {
        const r = await call<ExtractionAnswer>(`${base}/extraction?group=${g}&limit=100`, "GET");
        out[g] = r.ok ? r.data.items ?? [] : [];
      }
      if (live) setRows(out);
    })();
    return () => { live = false; };
  }, [view, base, answer?.proposal]);

  async function read(ai: boolean) {
    setBusy(ai ? "ai" : "read"); setError("");
    const r = await call(`${base}/proposal`, "POST", ai ? { ai: true } : {});
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    feel.toast({ text: ai ? "Read with AI" : "The sheet was read", tone: "success" });
    await load();
  }
  async function save(path: string, value: number | string | null): Promise<boolean> {
    setBusy("edit"); setError("");
    const r = await call(`${base}/proposal`, "PATCH", { path, value });
    setBusy("");
    if (!r.ok) { setError(r.error); return false; }
    await load();
    return true;
  }
  async function tick(path: string, on: boolean) {
    setBusy("edit"); setError("");
    const r = await call(`${base}/proposal`, "PATCH", { tick: { path, on } });
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    await load();
  }
  async function tickAll(on: boolean) {
    setBusy("edit"); setError("");
    const r = await call(`${base}/proposal`, "PATCH", { tickAll: on });
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    await load();
  }
  async function accept(v: boolean) {
    setBusy("edit"); setError("");
    const r = await call(`${base}/proposal`, "PATCH", { accept: v });
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    feel.toast({ text: v ? "Accepted" : "Acceptance withdrawn", tone: "success" });
    await load();
  }

  const frame = (body: ReactNode) => <div style={{ display: "grid", gap: 12 }}>{select}{error && <div role="alert" className={s.alert}>{error}</div>}{body}</div>;
  if (gone) return frame(<EmptyState title="Review is not set up for this workspace" text="The reading rules for shop drawings have not been added to this workspace." />);
  if (!answer) return frame(<div className={s.quiet}>Loading</div>);
  if (!answer.available) return frame(<EmptyState title="Review not available yet" text="A database update is needed first. Ask your administrator to apply migration 0269." />);

  const mine = answer.proposal;
  const products = answer.products;
  const listed = mine && !products.some((x) => x.revision_id === revId) ? [{ drawing_id: answer.thisDrawing, revision_id: revId, drawing_no: mine.sources.main.drawing_no, title: "", proposal: mine, summary: summaryOf(mine) }, ...products] : products;
  const canWrite = answer.canRun && answer.draft && !answer.locked;

  return frame(
    <>
      {!embedded && <Tabs tabs={[{ id: "review", label: "Review", info: <InfoTip label="Review">{CAD_TIPS.review}</InfoTip>, guide: "drawings.review_view" }, { id: "send", label: "Send", info: <InfoTip label="Send">{CAD_TIPS.send}</InfoTip>, guide: "drawings.send_view" }, { id: "read", label: "Everything read", guide: "drawings.extraction_view_read" }]} value={view} onChange={setView} label="Sheet views" />}

      {view === "review" && (
        <>
          <div className={s.toolbar}>
            <span>{fileName}</span>
            {answer.file && <StatusPill label={FILE_LABEL[answer.file]} tone="blue" />}
            {answer.file === "dxf" && <InfoTip label="DXF">{CAD_TIPS.fromDxf}</InfoTip>}
            {answer.canRun && <Button size="sm" variant={mine ? "secondary" : "primary"} loading={busy === "read"} disabled={!answer.draft} onClick={() => read(false)} data-guide="drawings.review_read">{mine ? "Read again" : "Read the sheet"}</Button>}
            <InfoTip label="Read the sheet">{CAD_TIPS.readSheet}</InfoTip>
            {answer.draft && <AutoReadLine drawingId={drawingId} revId={revId} fileKey={fileName} canRun={answer.canRun} onSettled={load} />}
            {answer.canRun && answer.file !== "dxf" && <Button size="sm" loading={busy === "ai"} disabled={!answer.draft} onClick={() => read(true)} data-guide="drawings.review_ai">Read with AI</Button>}
            {answer.file !== "dxf" && <InfoTip label="Read with AI">{CAD_TIPS.readAi}</InfoTip>}
          </div>
          {answer.locked && <div className={s.toolbar}><StatusPill label={LOCK_TEXT} tone="green" /><InfoTip label="Locked">{CAD_TIPS.lock}</InfoTip><span className={s.quiet}>Read-only. Make a new revision to change it.</span></div>}
          {!answer.draft && <div className={s.warn}>Only a draft revision takes a proposal. Open the draft revision of this drawing to read it.</div>}
          {!answer.canRun && <div className={s.quiet}>You can view drawings but not read files.</div>}

          {listed.length === 0 ? (
            <EmptyState title="No product proposed yet" text={answer.canRun && answer.draft ? "Read the sheet to propose its product, its bill of materials and the checks." : "Nothing has been read from this sheet yet."} />
          ) : (
            <ul className={s.pTable} data-guide="drawings.review_table">
              <li className={`${s.pRow} ${s.pHead}`} aria-hidden="true"><span>Product</span><span className={s.num}>Qty</span><span className={s.num}>Volume m3</span><span className={s.num}>Weight t</span><span>Lines to finish</span><span>Checks</span><span /></li>
              {listed.map((x) => {
                const key = `${x.drawing_id}:${x.revision_id}`;
                const isOpen = open[key] ?? (listed.length === 1);
                const sum = x.summary;
                const mineRow = x.revision_id === revId;
                return (
                  <li key={key} style={{ display: "contents" }}>
                    <div className={s.pRow}>
                      <button type="button" className={s.pOpen} aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))} data-guide="drawings.review_row">
                        <span aria-hidden="true">{isOpen ? "\u25BE" : "\u25B8"} </span>{x.proposal.base}{x.proposal.type ? <span className={s.quiet}> {x.proposal.type}</span> : null}
                      </button>
                      <span className={s.num}><span className={s.label}>Qty </span>{fmt(sum.required_qty, 0)}</span>
                      <span className={s.num}><span className={s.label}>Volume </span>{fmt(sum.volume_m3)}</span>
                      <span className={s.num}><span className={s.label}>Weight </span>{fmt(sum.weight_t)}</span>
                      <span>{sum.needs === 0 ? "None" : `${sum.needs} of ${x.proposal.lines.length}`}</span>
                      <span><StatusPill label={CHECK_LABEL[overallStatus(x.proposal.checks)]} tone={CHECK_TONE[overallStatus(x.proposal.checks)]} /></span>
                      <span>{!mineRow && <Link href={ROUTES.drawing(x.drawing_id)} aria-label={`Open ${x.drawing_no}`}>Open</Link>}</span>
                    </div>
                    {isOpen && <ProductBody p={x.proposal} editable={canWrite && mineRow} busy={busy === "edit"} onSave={save} onAccept={accept} onTick={tick} onTickAll={tickAll} />}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {view === "send" && (
        <SendPanel base={base} proposal={mine} canRun={answer.canRun} draft={answer.draft} onChanged={load} />
      )}

      {view === "read" && (
        <div className={s.groups}>
          {!rows && <div className={s.quiet}>Loading</div>}
          {rows && READ_GROUPS.map((g) => {
            const list = rows[g] ?? [];
            if (list.length === 0) return null;
            const isOpen = open[`g:${g}`] ?? g !== "not_read";
            return (
              <section key={g} className={s.group}>
                <div className={s.groupHead}>
                  <button type="button" className={s.toggle} aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [`g:${g}`]: !isOpen }))}>
                    <span className={s.chev} aria-hidden="true">&#9656;</span><span>{GROUP_LABEL[g]}</span><span className={s.count}>{counts[g] ?? list.length}</span>
                  </button>
                </div>
                {isOpen && (
                  <ul className={s.rows}>
                    {list.map((it) => (
                      <li key={it.id} className={s.row} style={{ gridTemplateColumns: "minmax(120px, 0.7fr) minmax(0, 2fr) minmax(0, 1.5fr) 92px" }}>
                        <span className={s.key}>{it.key}</span>
                        <span className={s.val}>{it.text_value}</span>
                        <span className={s.src}>{it.source.page ? `page ${it.source.page}` : ""}{it.source.quote ? `: "${it.source.quote}"` : ""}</span>
                        <span title={it.confidence_reason}><StatusPill label={it.confidence} tone={CONF_TONE[it.confidence]} /><span className="bpm-sr-only"> {it.confidence_reason}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {rows && READ_GROUPS.every((g) => (rows[g] ?? []).length === 0) && <EmptyState title="Nothing has been read yet" text="Read the sheet in the Review view first." />}
        </div>
      )}
    </>,
  );
}
