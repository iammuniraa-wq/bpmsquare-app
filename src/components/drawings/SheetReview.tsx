"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Button from "@/components/ui/Button";
import { HeaderActions } from "@/components/ui/HeaderActions";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS } from "@/lib/cad/tips";
import { overallStatus, summaryOf, tickedLines, type CheckStatus } from "@/lib/cad/proposal";
import { tickedShort } from "@/lib/cad/reviewSteps";
import type { ProposalAnswer } from "@/lib/cad/view";
import { ROUTES } from "@/lib/constants";
import { LOCK_TEXT } from "@/lib/drawings/foState";
import { call } from "./api";
import ProofCard, { useProof } from "./ProofCard";
import ReviewBoard, { type ItemOpt, type NewLine } from "./ReviewBoard";
import { useSendFlow } from "./sendFlow";
import s from "./Extraction.module.css";
import r from "./ExtractionReview.module.css";

// The Validate step of a PDF sheet or a DXF with reading rules: the proof of the extraction, then the lines to check (code and quantity edited in
// the row, a line added by hand), then one action, "Looks right", which accepts and creates the product in BPMSquare and goes to Push to D365.
// Nothing is sent to the ERP from here. A change is logged on the server.

const CHECK_TONE: Record<CheckStatus, "green" | "amber" | "red" | "blue"> = { pass: "green", warn: "amber", fail: "red", open: "blue" };
const CHECK_LABEL: Record<CheckStatus, string> = { pass: "Checks pass", warn: "Look at this", fail: "Fails a check", open: "Open" };
const MAX_MATCHES = 8;

const fmt = (n: number | null | undefined, dp = 2): string => (n == null ? "-" : n.toLocaleString("en-GB", { maximumFractionDigits: dp }));

export default function SheetReview({ drawingId, revId, reloadKey, pushHref, onLoaded }: { drawingId: string; revId: string; reloadKey: number; pushHref: string; onLoaded?: (hasProposal: boolean) => void }) {
  const feel = useFeel();
  const router = useRouter();
  const base = `/api/drawings/${drawingId}/revisions/${revId}`;
  const [answer, setAnswer] = useState<ProposalAnswer | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "edit">("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const itemsRef = useRef<Promise<ItemOpt[]> | null>(null);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  const load = useCallback(async () => {
    const res = await call<ProposalAnswer>(`${base}/proposal`, "GET");
    if (!res.ok) { if (res.extra && (res.extra as { error?: string }).error === "Not found") setGone(true); else setError(res.error); return; }
    setError(""); setAnswer(res.data);
    onLoadedRef.current?.(!!res.data.proposal);
  }, [base]);
  useEffect(() => { setGone(false); itemsRef.current = null; void load(); }, [load, reloadKey]);

  const mine = answer?.proposal ?? null;
  const flow = useSendFlow({ base, proposal: mine, onChanged: load });
  const proof = useProof(base, `${reloadKey}:${mine?.reader ?? ""}:${mine?.lines.length ?? 0}`);

  // The workspace's items, fetched once when the first picker opens and filtered here: the item table is the workspace's own and has no search route.
  const findItems = useCallback(async (q: string): Promise<ItemOpt[]> => {
    itemsRef.current ??= call<Record<string, unknown>[]>("/api/products", "GET").then((res) => (res.ok && Array.isArray(res.data) ? res.data : []).filter((x) => typeof x.sku === "string" && x.sku).map((x) => ({ sku: String(x.sku), name: String(x.name ?? ""), uom: typeof x.uom === "string" ? x.uom : null })));
    const all = await itemsRef.current;
    const term = q.toLowerCase();
    return (term ? all.filter((x) => x.sku.toLowerCase().includes(term) || x.name.toLowerCase().includes(term)) : all).slice(0, MAX_MATCHES);
  }, []);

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
  const addLine = (l: NewLine) => patch({ addLine: l });
  async function withdraw() {
    if (await patch({ accept: false })) feel.toast({ text: "Acceptance withdrawn", tone: "success" });
  }

  if (gone) return <EmptyState title="Reading is not set up for this workspace" text="The reading rules for shop drawings have not been added to this workspace." />;
  if (!answer) return <div className={s.quiet}>{error ? <span role="alert" className={s.alert}>{error}</span> : "Loading"}</div>;
  if (!answer.available) return <EmptyState title="Not available yet" text="A database update is needed first. Ask your administrator to apply migration 0269." />;

  const others = answer.products.filter((x) => x.revision_id !== revId);
  const canWrite = answer.canRun && answer.draft && !answer.locked;
  const ticked = mine ? tickedLines(mine).length : 0;
  const readyLines = mine ? mine.lines.filter((l) => l.status === "mapped" && l.sku).length : 0;

  async function looksRight() {
    if (!mine) return;
    const done = mine.accepted && flow.inSync;
    if (!done) {
      if (ticked === 0 && readyLines > 0 && !(await patch({ tickAll: true }))) return;
      if (!(await flow.create())) return;
    }
    router.push(pushHref);
  }

  return (
    <div className={r.screen}>
      {error && <div role="alert" className={s.alert}>{error}</div>}
      {flow.error && <div role="alert" className={s.alert}>{flow.error}</div>}
      {answer.locked && <div className={s.approval}><span className={s.chips}><StatusPill label={LOCK_TEXT} tone="green" /><InfoTip label="Locked">{CAD_TIPS.lock}</InfoTip><span className={s.quiet}>Read-only. Make a new revision to change it.</span></span></div>}
      {!answer.draft && <div className={s.warn}>Only a draft revision can be changed. Open the draft revision of this drawing to edit it.</div>}
      {!answer.canRun && <div className={s.quiet}>You can view drawings but not change them.</div>}

      <ProofCard proof={proof} />

      {!mine ? (
        <EmptyState title="No lines yet" text={answer.canRun && answer.draft ? "Press Extract again to read the file." : "Nothing has been extracted from this file yet."} />
      ) : (
        <>
          <div className={s.chips}>
            <strong>{mine.base}</strong>
            <StatusPill label={CHECK_LABEL[overallStatus(mine.checks)]} tone={CHECK_TONE[overallStatus(mine.checks)]} />
          </div>
          {canWrite && ticked === 0 && readyLines === 0 && <div className={s.warn} role="status">No line is ready to use yet. Give each line a code and a quantity, or add a line.</div>}
          <ReviewBoard p={mine} editable={canWrite} busy={busy === "edit"} names={flow.names} findItems={findItems} onSave={save} onTick={tick} onTickAll={tickAll} onAccept={() => { void withdraw(); }} onAddLine={addLine} />
          {canWrite && !flow.locked && (
            // The review's one primary action sits in the page header, top right (owner decision 2026-12-12: no bar at the bottom).
            <HeaderActions>
              <span className="bpm-save-status" data-guide="drawings.review_bar">{tickedShort(ticked, mine.lines.length)}</span>
              <Button variant="primary" loading={flow.busy === "create"} disabled={flow.busy !== "" || busy !== "" || !flow.state} onClick={looksRight} data-guide="drawings.looks_right">Looks right</Button>
            </HeaderActions>
          )}
          {!canWrite && mine.accepted && <div><Link href={pushHref}>Go to Push to D365</Link></div>}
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
                  {isOpen && <div style={{ padding: 12 }}><ReviewBoard p={x.proposal} editable={false} busy={false} names={new Map()} findItems={findItems} onSave={save} onTick={tick} onTickAll={tickAll} onAccept={() => undefined} /></div>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

    </div>
  );
}
