"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import StepBar, { type StepDef } from "@/components/ui/StepBar";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS } from "@/lib/cad/tips";
import { GROUP_LABEL, type Confidence, type ExtractGroup } from "@/lib/cad/types";
import { overallStatus, summaryOf, tickedLines, type CheckStatus } from "@/lib/cad/proposal";
import { actionSummary, stepState, tickedShort } from "@/lib/cad/reviewSteps";
import type { ExtractionAnswer, ItemView, ProposalAnswer } from "@/lib/cad/view";
import { ROUTES } from "@/lib/constants";
import { bomChip, LOCK_TEXT, routeChip } from "@/lib/drawings/foState";
import { call } from "./api";
import AutoReadLine from "./AutoReadLine";
import ReviewBoard, { type ItemOpt } from "./ReviewBoard";
import { ApprovalStrip, FlowResults, useSendFlow } from "./sendFlow";
import s from "./Extraction.module.css";
import r from "./ExtractionReview.module.css";

// The Extraction review of a PDF sheet or a DXF (docs/design/pcbs-ux-redesign-mockup-2026-12-07.html section 3): three steps in one screen.
// 1. Review lines: one table, a source panel beside it. 2. Check against Dynamics 365. 3. Create item and BOM. Once sent, the approval in D365 and
// the lock sit at the top. A change is logged on the server and nothing is sent to the ERP before the last step. "Everything read" is a drawer.

const CHECK_TONE: Record<CheckStatus, "green" | "amber" | "red" | "blue"> = { pass: "green", warn: "amber", fail: "red", open: "blue" };
const CHECK_LABEL: Record<CheckStatus, string> = { pass: "Checks pass", warn: "Look at this", fail: "Fails a check", open: "Open" };
const CONF_TONE: Record<Confidence, "green" | "amber" | "red"> = { high: "green", medium: "amber", low: "red" };
const READ_GROUPS: ExtractGroup[] = ["title", "table", "not_read"];
const FILE_LABEL = { pdf: "PDF", dxf: "DXF" } as const;
const MAX_MATCHES = 8;

const fmt = (n: number | null | undefined, dp = 2): string => (n == null ? "-" : n.toLocaleString("en-GB", { maximumFractionDigits: dp }));

/** Everything the reader found, group by group, with its page and quote. Opens from a link beside the title, not as a tab. */
function ReadEverything({ base, refresh, onClose }: { base: string; refresh: unknown; onClose: () => void }) {
  const [rows, setRows] = useState<Record<string, ItemView[]> | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const head = await call<ExtractionAnswer>(`${base}/extraction`, "GET");
      if (!live || !head.ok) return;
      setCounts((head.data.extraction?.coverage.groups as Record<string, number> | undefined) ?? {});
      const out: Record<string, ItemView[]> = {};
      for (const g of READ_GROUPS) {
        const res = await call<ExtractionAnswer>(`${base}/extraction?group=${g}&limit=100`, "GET");
        out[g] = res.ok ? res.data.items ?? [] : [];
      }
      if (live) setRows(out);
    })();
    return () => { live = false; };
  }, [base, refresh]);
  return (
    <SidePanel title="Everything read" subtitle="Each value the reader found, with its page and quote." onClose={onClose}>
      <div className={s.groups}>
        {!rows && <div className={s.quiet}>Loading</div>}
        {rows && READ_GROUPS.map((g) => {
          const list = rows[g] ?? [];
          if (list.length === 0) return null;
          const isOpen = open[g] ?? g !== "not_read";
          return (
            <section key={g} className={s.group}>
              <div className={s.groupHead}>
                <button type="button" className={s.toggle} aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [g]: !isOpen }))}>
                  <span className={s.chev} aria-hidden="true">&#9656;</span><span>{GROUP_LABEL[g]}</span><span className={s.count}>{counts[g] ?? list.length}</span>
                </button>
              </div>
              {isOpen && (
                <ul className={s.rows}>
                  {list.map((it) => (
                    <li key={it.id} className={s.row} style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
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
        {rows && READ_GROUPS.every((g) => (rows[g] ?? []).length === 0) && <EmptyState title="Nothing has been read yet" text="Read the sheet first." />}
      </div>
    </SidePanel>
  );
}

export default function SheetReview({ drawingId, revId, select, fileName }: { drawingId: string; revId: string; select: ReactNode; fileName: string | null }) {
  const feel = useFeel();
  const base = `/api/drawings/${drawingId}/revisions/${revId}`;
  const [answer, setAnswer] = useState<ProposalAnswer | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "read" | "ai" | "edit">("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [readOpen, setReadOpen] = useState(false);
  const [stepView, setStepView] = useState<"lines" | "results">("lines");
  const itemsRef = useRef<Promise<ItemOpt[]> | null>(null);

  const load = useCallback(async () => {
    const res = await call<ProposalAnswer>(`${base}/proposal`, "GET");
    if (!res.ok) { if (res.extra && (res.extra as { error?: string }).error === "Not found") setGone(true); else setError(res.error); return; }
    setError(""); setAnswer(res.data);
  }, [base]);
  useEffect(() => { setAnswer(null); setGone(false); itemsRef.current = null; setStepView("lines"); void load(); }, [load]);

  const mine = answer?.proposal ?? null;
  const flow = useSendFlow({ base, proposal: mine, onChanged: load });

  // The workspace's items, fetched once when the first picker opens and filtered here: the item table is the workspace's own and has no search route.
  const findItems = useCallback(async (q: string): Promise<ItemOpt[]> => {
    itemsRef.current ??= call<Record<string, unknown>[]>("/api/products", "GET").then((res) => (res.ok && Array.isArray(res.data) ? res.data : []).filter((x) => typeof x.sku === "string" && x.sku).map((x) => ({ sku: String(x.sku), name: String(x.name ?? ""), uom: typeof x.uom === "string" ? x.uom : null })));
    const all = await itemsRef.current;
    const term = q.toLowerCase();
    return (term ? all.filter((x) => x.sku.toLowerCase().includes(term) || x.name.toLowerCase().includes(term)) : all).slice(0, MAX_MATCHES);
  }, []);

  async function read(ai: boolean) {
    setBusy(ai ? "ai" : "read"); setError("");
    const res = await call(`${base}/proposal`, "POST", ai ? { ai: true } : {});
    setBusy("");
    if (!res.ok) { setError(res.error); return; }
    feel.toast({ text: ai ? "Read with AI" : "The sheet was read", tone: "success" });
    await load();
  }
  async function patch(body: unknown): Promise<boolean> {
    setBusy("edit"); setError("");
    const res = await call(`${base}/proposal`, "PATCH", body);
    setBusy("");
    if (!res.ok) { setError(res.error); return false; }
    await load();
    return true;
  }
  const save = (path: string, value: number | string | null) => patch({ path, value });
  const tick = (path: string, on: boolean) => { void patch({ tick: { path, on } }); };
  const tickAll = (on: boolean) => { void patch({ tickAll: on }); };
  async function accept(v: boolean) {
    if (await patch({ accept: v })) feel.toast({ text: v ? "Accepted" : "Acceptance withdrawn", tone: "success" });
  }

  const frame = (body: ReactNode) => <div className={r.screen}>{select}{error && <div role="alert" className={s.alert}>{error}</div>}{body}</div>;
  if (gone) return frame(<EmptyState title="Review is not set up for this workspace" text="The reading rules for shop drawings have not been added to this workspace." />);
  if (!answer) return frame(<div className={s.quiet}>Loading</div>);
  if (!answer.available) return frame(<EmptyState title="Review not available yet" text="A database update is needed first. Ask your administrator to apply migration 0269." />);

  const products = answer.products;
  const others = products.filter((x) => x.revision_id !== revId);
  const canWrite = answer.canRun && answer.draft && !answer.locked;
  const row = flow.foRow;
  const chips = [bomChip(row), routeChip(row)].filter((c): c is NonNullable<typeof c> => c !== null);
  const sentNow = !!flow.sent || (!!flow.state?.sent && flow.inSync);
  const steps = stepState({
    checked: !!flow.check, blocked: !!flow.check && !flow.clean, sent: sentNow, locked: !!answer.locked || flow.locked,
    waiting: chips.some((c) => c.waiting), approved: row?.bom_approved === true && row.bom_active === true,
  });
  const stepDefs: StepDef[] = [
    { id: "lines", label: "Review lines", status: steps.steps[0], guide: "drawings.step_review" },
    { id: "check", label: "Check against Dynamics 365", status: steps.steps[1], guide: "drawings.step_check" },
    { id: "send", label: "Create item and BOM", status: steps.steps[2], guide: "drawings.step_send" },
  ];
  const ticked = mine ? tickedLines(mine).length : 0;
  const summary = mine ? actionSummary({ ticked, total: mine.lines.length, item: flow.check?.rows[0]?.item_number ?? mine.base, company: flow.check?.company ?? null }) : null;

  const afterCheck = async () => { await flow.checkFlow(); setStepView("results"); };
  const afterCreate = async () => { if (await flow.create()) setStepView("results"); };
  const afterSend = async () => { await flow.send(); setStepView("results"); };
  const canSend = flow.state?.canSend === true;
  const sendWhy = !mine?.accepted || !flow.state?.product ? "Check first: that makes the product" : !flow.inSync ? "The ticks changed: check again" : !canSend ? "Only a workspace admin can send to D365" : null;
  const primary: { label: string; short: string; run: () => void; busy: boolean; disabled: boolean; guide: string } | null = !mine || !canWrite || sentNow || flow.locked ? null
    : steps.current === 3 ? { label: "Create item and BOM", short: "Create in D365", run: afterSend, busy: flow.busy === "send", disabled: !canSend || !flow.clean || flow.busy !== "" || !!sendWhy && !flow.clean, guide: "drawings.send_send" }
    : canSend ? { label: steps.current === 2 ? "Check again" : "Check against Dynamics 365", short: steps.current === 2 ? "Check again" : "Check in D365", run: afterCheck, busy: flow.busy === "create" || flow.busy === "check", disabled: flow.busy !== "" || !flow.state, guide: "drawings.send_check" }
    : { label: "Accept and create in BPMSquare", short: "Accept", run: afterCreate, busy: flow.busy === "create", disabled: flow.busy !== "" || !flow.state, guide: "drawings.send_create" };
  const err = flow.error;

  return frame(
    <>
      <div className={r.head}>
        <div className={r.headGrow}>
          <strong>{mine ? `${mine.base}: review what was read` : fileName}</strong>
          <div className={s.chips} style={{ marginTop: 4 }}>
            {fileName && <span className={r.quiet}>{fileName}</span>}
            {answer.file && <StatusPill label={FILE_LABEL[answer.file]} tone="blue" />}
            {answer.file === "dxf" && <InfoTip label="DXF">{CAD_TIPS.fromDxf}</InfoTip>}
            {mine && <StatusPill label={CHECK_LABEL[overallStatus(mine.checks)]} tone={CHECK_TONE[overallStatus(mine.checks)]} />}
            {answer.draft && <AutoReadLine drawingId={drawingId} revId={revId} fileKey={fileName} canRun={answer.canRun} onSettled={load} />}
          </div>
        </div>
        <div className={s.toolbar}>
          {mine && <Button size="sm" variant="quiet" onClick={() => setReadOpen(true)} data-guide="drawings.extraction_view_read">Show everything read</Button>}
          {answer.canRun && <Button size="sm" variant={mine ? "secondary" : "primary"} loading={busy === "read"} disabled={!answer.draft || answer.locked} onClick={() => read(false)} data-guide="drawings.review_read">{mine ? "Read again" : "Read the sheet"}</Button>}
          <InfoTip label="Read the sheet">{CAD_TIPS.readSheet}</InfoTip>
          {answer.canRun && answer.file !== "dxf" && <Button size="sm" loading={busy === "ai"} disabled={!answer.draft || answer.locked} onClick={() => read(true)} data-guide="drawings.review_ai">Read with AI</Button>}
          {answer.file !== "dxf" && <InfoTip label="Read with AI">{CAD_TIPS.readAi}</InfoTip>}
        </div>
      </div>

      {answer.locked && <div className={s.approval}><span className={s.chips}><StatusPill label={LOCK_TEXT} tone="green" /><InfoTip label="Locked">{CAD_TIPS.lock}</InfoTip><span className={s.quiet}>Read-only. Make a new revision to change it.</span></span></div>}
      <ApprovalStrip flow={flow} />
      {!answer.draft && <div className={s.warn}>Only a draft revision takes a proposal. Open the draft revision of this drawing to read it.</div>}
      {!answer.canRun && <div className={s.quiet}>You can view drawings but not read files.</div>}
      {err && <div role="alert" className={s.alert}>{err}</div>}

      {!mine ? (
        <EmptyState title="No product proposed yet" text={answer.canRun && answer.draft ? "Read the sheet to propose its product, its bill of materials and the checks." : "Nothing has been read from this sheet yet."} />
      ) : (
        <>
          <div className={r.stepsCard} data-guide="drawings.steps">
            <StepBar steps={stepDefs} label="Review steps" onSelect={(id) => setStepView(id === "lines" ? "lines" : "results")} />
          </div>

          {stepView === "lines" && summary && canWrite && !flow.locked && (summary.leftOut || ticked === 0) && (
            <div className={r.phoneWarn} role="status">
              {summary.leftOut && <span>{summary.leftOut}</span>}
              {ticked === 0 && <span>No line is ticked. The product would be made without a bill of materials.</span>}
            </div>
          )}

          {stepView === "lines" ? (
            <ReviewBoard p={mine} editable={canWrite} busy={busy === "edit"} names={flow.names} findItems={findItems} onSave={save} onTick={tick} onTickAll={tickAll} onAccept={accept} />
          ) : (
            <FlowResults flow={flow} ticked={ticked} />
          )}

          {summary && canWrite && !flow.locked && (
            <div className={`bpm-form-footer ${r.bar}`} data-guide="drawings.review_bar">
              <div className={`bpm-form-footer-left ${r.barText}`}>
                <span className={r.barFull}>{summary.text}</span>
                <span className={r.barShort}>{tickedShort(ticked, mine.lines.length)}</span>
                {summary.leftOut && <span className={`${r.barWarn} ${r.barFull}`}>{summary.leftOut}</span>}
                {ticked === 0 && <span className={`${r.barWarn} ${r.barFull}`}>No line is ticked. The product would be made without a bill of materials.</span>}
              </div>
              <Button className={r.barSave} variant="secondary" onClick={async () => { await load(); await flow.reload(); feel.toast({ text: "Progress saved", tone: "success" }); }} data-guide="drawings.review_save_progress">Save progress</Button>
              {primary && <Button variant="primary" loading={primary.busy} disabled={primary.disabled} onClick={primary.run} data-guide={primary.guide} aria-label={primary.label}><span className={r.barFull}>{primary.label}</span><span className={r.barShort}>{primary.short}</span></Button>}
            </div>
          )}
          {summary && canWrite && steps.current === 3 && sendWhy && !flow.clean && <div className={s.quiet}>{sendWhy}</div>}
        </>
      )}

      {others.length > 0 && (
        <section className={r.card} aria-label="Other products of this project">
          <div className={r.cardHead}>Other products in this project <InfoTip label="Other products">{CAD_TIPS.review}</InfoTip></div>
          <ul className={s.pTable} data-guide="drawings.review_table_others" style={{ border: 0, borderTop: "1px solid var(--line)", borderRadius: 0 }}>
            <li className={`${s.pRow} ${s.pHead}`} aria-hidden="true"><span>Product</span><span className={s.num}>Qty</span><span className={s.num}>Volume m3</span><span className={s.num}>Weight t</span><span>Lines to finish</span><span>Checks</span><span /></li>
            {others.map((x) => {
              const key = `${x.drawing_id}:${x.revision_id}`;
              const isOpen = open[key] ?? false;
              const sum = summaryOf(x.proposal);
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
                    <span><Link href={ROUTES.drawing(x.drawing_id)} aria-label={`Open ${x.drawing_no}`}>Open</Link></span>
                  </div>
                  {isOpen && <div style={{ padding: 12 }}><ReviewBoard p={x.proposal} editable={false} busy={false} names={new Map()} findItems={findItems} onSave={save} onTick={tick} onTickAll={tickAll} onAccept={accept} /></div>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {readOpen && <ReadEverything base={base} refresh={mine} onClose={() => setReadOpen(false)} />}
    </>,
  );
}
