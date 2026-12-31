"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import StepBar, { type StepDef } from "@/components/ui/StepBar";
import { useFeel } from "@/components/FeelProvider";
import { tickedLines } from "@/lib/cad/proposal";
import type { ProductAnswer, ProposalAnswer } from "@/lib/cad/view";
import { bomChip, listStatus, LOCK_TEXT, routeChip, type FoStateRow } from "@/lib/drawings/foState";
import { useRichUi } from "@/lib/tenant-context";
import RichPushView, { pushSteps } from "./RichPushView";
import { call } from "./api";
import { ApprovalStrip, FlowResults, useSendFlow } from "./sendFlow";
import { fmtDate, pickRevision, type RevisionView } from "./view";
import s from "./Extraction.module.css";

// The Push to D365 tab: one button that checks and then sends, the four stages it passes (Checked, Sent, Approved, Final), and the "In D365" card
// with every number a person needs to find the records in D365 (item, BOM, route, company), each one copyable. Sending needs a workspace admin
// and the integration middleware; anyone else sees the same status and numbers beside a disabled button that says why.

function CopyId({ label, value }: { label: string; value: string }) {
  const feel = useFeel();
  return (
    <span className={s.chips}>
      <code className={s.mono} style={{ overflowWrap: "anywhere" }}>{value}</code>
      <Button size="sm" variant="quiet" aria-label={`Copy ${label} ${value}`} data-guide="drawings.copy_id"
        onClick={async () => { try { await navigator.clipboard.writeText(value); feel.toast({ text: `${label} copied`, tone: "success" }); } catch { feel.toast({ text: "Copy was blocked by the browser", tone: "error" }); } }}>Copy</Button>
    </span>
  );
}

type Part = { id: string; label: string; value: string | null; status: string | null };

function InD365({ state, row, pending }: { state: ProductAnswer | null; row: FoStateRow | null; pending: { count: number; sku: string } }) {
  const sent = state?.sent ?? null;
  const d365 = state?.d365 ?? null;
  const item = sent?.item_number ?? row?.item_number ?? null;
  const bom = sent?.bom_id ?? row?.bom_id ?? null;
  const route = row?.route_id ?? null;
  if (!sent && !row) {
    return (
      <Card title="In D365" info="The numbers to look for in Dynamics 365 once the drawing is pushed." padding={14}>
        <div className={s.quiet} role="status">Not pushed yet. {pending.count} {pending.count === 1 ? "line" : "lines"} of {pending.sku} will be pushed.</div>
      </Card>
    );
  }
  const bc = bomChip(row);
  const rc = routeChip(row);
  const parts: Part[] = [
    { id: "item", label: "Item number", value: item, status: sent ? "Sent" : null },
    { id: "bom", label: "BOM", value: bom, status: bc?.text ?? null },
    { id: "route", label: "Route", value: route, status: rc?.text ?? null },
  ].filter((p) => p.value);
  const company = d365?.company ?? null;
  const url = d365?.url ?? null;
  const open = url ? `${url}/${company ? `?cmp=${encodeURIComponent(company)}` : ""}` : null;
  return (
    <Card title="In D365" info="Copy a number and search for it in Dynamics 365. The environment link opens the right company." padding={14}
      action={open ? <Button size="sm" variant="secondary" href={open} target="_blank" rel="noopener noreferrer" data-guide="drawings.open_d365">Open D365</Button> : undefined}>
      <div style={{ display: "grid", gap: 10 }} data-guide="drawings.in_d365">
        <ul className={s.checks} style={{ gap: 10 }}>
          {parts.map((p) => (
            <li key={p.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 2 }}>
              <span className={s.sub} style={{ margin: 0 }}>{p.label}</span>
              <CopyId label={p.label} value={p.value as string} />
              {p.status && <span className={s.quiet} style={{ fontSize: 12.5 }}>{p.status}</span>}
            </li>
          ))}
          {company && (
            <li style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 2 }}>
              <span className={s.sub} style={{ margin: 0 }}>Company</span>
              <CopyId label="Company" value={company} />
            </li>
          )}
        </ul>
        <dl className={s.chips} style={{ margin: 0, gap: "4px 18px", fontSize: 13 }}>
          {url && <div><dt className={s.quiet} style={{ display: "inline" }}>Environment </dt><dd style={{ display: "inline", margin: 0, overflowWrap: "anywhere" }}>{url.replace(/^https:\/\//, "")}</dd></div>}
          {sent?.at && <div><dt className={s.quiet} style={{ display: "inline" }}>Sent </dt><dd style={{ display: "inline", margin: 0 }}>{fmtDate(sent.at)}</dd></div>}
          {row?.bom_approved_by && <div><dt className={s.quiet} style={{ display: "inline" }}>Approved by </dt><dd style={{ display: "inline", margin: 0 }}>{row.bom_approved_by}</dd></div>}
          {row?.checked_at && <div><dt className={s.quiet} style={{ display: "inline" }}>Status read </dt><dd style={{ display: "inline", margin: 0 }}>{fmtDate(row.checked_at)}</dd></div>}
        </dl>
      </div>
    </Card>
  );
}

export default function PushPanel({ drawingId, revisions, extractHref, extractLabel = "Extract", blocked = null }: { drawingId: string; revisions: RevisionView[]; extractHref: string; /** What the tab with the read lines is called on this record. */ extractLabel?: string; /** An approval somebody was asked for holds the push: why. The server refuses it too. */ blocked?: string | null }) {
  const rich = useRichUi();
  const rev = pickRevision(revisions);
  const base = rev ? `/api/drawings/${drawingId}/revisions/${rev.id}` : "";
  const [answer, setAnswer] = useState<ProposalAnswer | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    if (!base) return;
    const res = await call<ProposalAnswer>(`${base}/proposal`, "GET");
    if (!res.ok) { if ((res.extra as { error?: string } | undefined)?.error === "Not found") setGone(true); else setError(res.error); return; }
    setError(""); setAnswer(res.data);
  }, [base]);
  useEffect(() => { void load(); }, [load]);

  const mine = answer?.proposal ?? null;
  const flow = useSendFlow({ base, proposal: mine, onChanged: load });

  if (!rev) return <EmptyState title="Nothing to push yet" text="Start a revision and extract its file first." action={<Button href={extractHref} variant="primary">Go to {extractLabel}</Button>} />;
  if (gone) return <EmptyState title="Push to D365 is not set up for this workspace" text="The reading rules for shop drawings have not been added to this workspace." />;
  if (!answer) return <div className={s.quiet}>{error ? <span role="alert" className={s.alert}>{error}</span> : "Loading"}</div>;
  if (!answer.available) return <EmptyState title="Not available yet" text="A database update is needed first. Ask your administrator to apply migration 0269." />;
  if (!mine) return <EmptyState title="Nothing to push yet" text="Read the drawing and check its lines first." action={<Button href={extractHref} variant="primary">Go to {extractLabel}</Button>} />;

  const row = flow.foRow;
  // A push that stopped after the item (its BOM failed) is half sent: it keeps Push to D365, which finishes it, instead of waiting for an approval of nothing.
  const sentRow = flow.sent ?? flow.state?.sent ?? null;
  const sentNow = !!sentRow && (!!(sentRow.bom_id ?? row?.bom_id) || tickedLines(mine).length === 0);
  const approved = row?.bom_approved === true && row.bom_active === true;
  const final = listStatus(row) === "final" || flow.locked || !!answer.locked;
  const stages = [!!flow.check || sentNow, sentNow, approved, final];
  const firstOpen = stages.findIndex((x) => !x);
  const steps: StepDef[] = ["Checked", "Sent", "Approved", "Final"].map((label, i) => ({ id: label, label, status: stages[i] ? "done" : i === firstOpen ? "current" : "todo" }));
  const ticked = tickedLines(mine).length;
  const canSend = flow.state?.canSend === true;
  const canWrite = answer.canRun && answer.draft && !answer.locked && !flow.locked && !blocked;
  const why = blocked && !final ? blocked : !canSend ? "Only a workspace admin can push to D365." : !answer.draft ? "Only a draft revision can be pushed." : final ? LOCK_TEXT : null;

  async function push() {
    setRunning(true);
    const ok = await flow.checkFlow();
    if (ok) await flow.send();
    setRunning(false);
  }

  if (rich) {
    // Until D365's answer is in, "Not sent" would be a guess: a drawing that was sent showed it for a second.
    if (!flow.state && !flow.error) return <div className={s.quiet} role="status">Loading</div>;
    return (
      <RichPushView
        flow={flow} row={row} state={flow.state} steps={pushSteps([stages[0], stages[1], stages[2], stages[3]])} rev={rev.rev_label} final={final} approved={approved}
        sentNow={sentNow} canSend={canSend} canWrite={!!canWrite} why={why} ticked={ticked} running={running} push={push} extractHref={extractHref} error={error} proposal={mine}
      />
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }} data-guide="drawings.push_tab">
      {error && <div role="alert" className={s.alert}>{error}</div>}
      {flow.error && <div role="alert" className={s.alert}>{flow.error}</div>}
      <div className={s.approval}>
        <div className={s.chips}>
          <strong>{mine.base}</strong>
          <StatusPill label={`${rev.rev_label}`} tone="blue" />
          {final && <><StatusPill label={LOCK_TEXT} tone="green" /></>}
        </div>
        <div className={s.chips}>
          {why && <span className={s.quiet} role="status">{why}</span>}
          <Button variant="primary" loading={running || flow.busy !== ""} disabled={!canSend || !canWrite || running || flow.busy !== "" || ticked === 0} onClick={push} data-guide="drawings.push">Push to D365</Button>
          <InfoTip label="Push to D365">Checks what D365 holds, then creates the item and its BOM there. Nothing is sent until the check passes.</InfoTip>
        </div>
      </div>
      {canSend && canWrite && ticked === 0 && <div className={s.warn} role="status">No line is ticked. Go back to {extractLabel}, check the lines and press Looks right. <Link href={extractHref}>Go to {extractLabel}</Link></div>}

      <div className={s.approval}><div style={{ flex: "1 1 auto", minWidth: 0 }}><StepBar steps={steps} label="Push stages" /></div></div>

      <ApprovalStrip flow={flow} />
      <InD365 state={flow.state} row={row} pending={{ count: ticked, sku: mine.base }} />
      <FlowResults flow={flow} />
    </div>
  );
}
