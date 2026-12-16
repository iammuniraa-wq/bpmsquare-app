"use client";

import Link from "next/link";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import StepBar, { type StepDef } from "@/components/ui/StepBar";
import { useFeel } from "@/components/FeelProvider";
import { bomChip, routeChip, LOCK_TEXT, type FoStateRow } from "@/lib/drawings/foState";
import type { ProductAnswer } from "@/lib/cad/view";
import { tickedLines, type ProductProposal } from "@/lib/cad/proposal";
import { NOT_RECORDED, whereRead } from "@/lib/cad/whereRead";
import { FlowResults, type SendFlow } from "./sendFlow";
import { fmtDate } from "./view";
import "@/styles/rich-push.css";

// The Rich Push to D365 view (docs/design/pcbs-record-header-mockup.html, "Push to D365"): four steps on one line, three result boxes (Item,
// Bill of materials, Route) with their D365 numbers, one "Next:" line with its one button, and everything else folded away. It only changes
// the presentation of PushPanel: the flow, the calls and the rules are the ones PushPanel already runs.

export type PushNext = { text: string; button: React.ReactNode | null };

type Box = { id: string; label: string; value: string | null; status: string | null; tone: "ok" | "wait" | "none" };

function CopyBox({ label, value }: { label: string; value: string }) {
  const feel = useFeel();
  return (
    <button type="button" className="rich-push__copy" aria-label={`Copy ${label} ${value}`} data-guide="drawings.copy_id"
      onClick={async () => { try { await navigator.clipboard.writeText(value); feel.toast({ text: `${label} copied`, tone: "success" }); } catch { feel.toast({ text: "Copy was blocked by the browser", tone: "error" }); } }}>
      <code>{value}</code><span aria-hidden="true">Copy</span>
    </button>
  );
}

/** The four steps, from the booleans PushPanel already derives. */
export function pushSteps(done: [boolean, boolean, boolean, boolean]): StepDef[] {
  const firstOpen = done.findIndex((x) => !x);
  return ["Checked", "Sent", "Approval in D365", "Ready for production"].map((label, i) => ({ id: label, label, status: done[i] ? "done" : i === firstOpen ? "current" : "todo" }));
}

/** What happens next, in one line, for the stage the push is in. */
export function nextLine(o: { final: boolean; sent: boolean; approved: boolean; waitingApproval: boolean; canApproveHere: boolean }): string {
  if (o.final) return "Nothing left to do. D365 holds it as final.";
  if (!o.sent) return "Check the lines, then send the item, bill of materials and route to D365.";
  if (o.waitingApproval && o.canApproveHere) return "Approve the bill of materials and route here, or approve them in D365.";
  if (!o.approved) return "A D365 approver approves the bill of materials and route. Refresh to read the answer.";
  return "D365 is finishing the item requirement. Refresh to read the answer.";
}

export default function RichPushView({
  flow, row, state, steps, rev, final, approved, sentNow, canSend, canWrite, why, ticked, running, push, extractHref, error, proposal,
}: {
  flow: SendFlow;
  row: FoStateRow | null;
  state: ProductAnswer | null;
  steps: StepDef[];
  rev: string;
  final: boolean;
  approved: boolean;
  sentNow: boolean;
  canSend: boolean;
  canWrite: boolean;
  why: string | null;
  ticked: number;
  running: boolean;
  push: () => void;
  extractHref: string;
  error: string;
  proposal: ProductProposal;
}) {
  // One item can be built from several lines of the drawing (a bar diameter on two pages): every place is named once.
  const readFrom = (sku: string): string => [...new Set(tickedLines(proposal).filter((l) => l.sku === sku).map((l) => whereRead(proposal, l).text))].join("; ") || NOT_RECORDED;
  const sent = state?.sent ?? null;
  const item = sent?.item_number ?? row?.item_number ?? null;
  const bom = sent?.bom_id ?? row?.bom_id ?? null;
  const route = row?.route_id ?? null;
  const bc = bomChip(row);
  const rc = routeChip(row);
  const boxes: Box[] = [
    { id: "item", label: "Item", value: item, status: item ? "Created" : "Not sent", tone: item ? "ok" : "none" },
    { id: "bom", label: "Bill of materials", value: bom, status: bom ? bc?.text ?? "Sent" : "Not sent", tone: bom ? (bc?.waiting ? "wait" : "ok") : "none" },
    { id: "route", label: "Route", value: route, status: route ? rc?.text ?? "Sent" : "Not sent", tone: route ? (rc?.waiting ? "wait" : "ok") : "none" },
  ];
  const fo = state?.fo ?? null;
  const waiting = !!(bc?.waiting || rc?.waiting);
  const canApproveHere = waiting && !!fo?.canApprove && !!fo?.approver;
  const company = state?.d365?.company ?? null;
  const url = state?.d365?.url ?? null;
  const open = url ? `${url}/${company ? `?cmp=${encodeURIComponent(company)}` : ""}` : null;

  let button: React.ReactNode = null;
  if (!final) {
    if (!sentNow) {
      button = <Button variant="primary" loading={running || flow.busy !== ""} disabled={!canSend || !canWrite || running || flow.busy !== "" || ticked === 0} onClick={push} data-guide="drawings.push">Push to D365</Button>;
    } else if (canApproveHere) {
      button = <Button variant="primary" loading={flow.foBusy === "approve"} disabled={flow.foBusy !== ""} onClick={() => flow.foAction("approve")} data-guide="drawings.fo_approve">Approve in D365</Button>;
    } else {
      button = <Button variant="primary" loading={flow.foBusy === "refresh"} disabled={flow.foBusy !== "" || !!fo?.pending} onClick={() => flow.foAction("refresh")} data-guide="drawings.fo_refresh">Refresh from D365</Button>;
    }
  } else if (open) {
    button = <Button variant="secondary" href={open} target="_blank" rel="noopener noreferrer" data-guide="drawings.open_d365">Open D365</Button>;
  }
  const check = flow.check?.rows[0] ?? null;
  const trouble = (check?.blockers.length ?? 0) > 0 || (flow.sent && !flow.sent.result.ok) || !!flow.error;
  const lines = state?.product?.lines ?? [];

  return (
    <div className="rich-push" data-guide="drawings.push_tab">
      {error && <div role="alert" className="rich-push__alert">{error}</div>}
      {flow.error && <div role="alert" className="rich-push__alert">{flow.error}</div>}
      {check && check.blockers.length > 0 && <div role="alert" className="rich-push__alert"><ul>{check.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
      {flow.sent && !flow.sent.result.ok && <div role="alert" className="rich-push__alert"><strong>{flow.sent.result.headline}</strong>{flow.sent.result.fix ? ` ${flow.sent.result.fix}` : ""}</div>}
      {canSend && canWrite && ticked === 0 && <div className="rich-push__alert" role="status">No line is ticked. Check the lines on the Lines tab and press Looks right. <Link href={extractHref}>Go to Lines</Link></div>}

      <StepBar steps={steps} label="Push stages" />

      <div className="rich-push__boxes" data-guide="drawings.in_d365">
        {boxes.map((b) => (
          <div key={b.id} className="rich-push__box">
            <span className="rich-push__label">{b.label}</span>
            {b.value ? <CopyBox label={b.label} value={b.value} /> : <b className="rich-push__none">—</b>}
            <span className="rich-push__status" data-tone={b.tone}><i aria-hidden="true" />{b.status}</span>
          </div>
        ))}
      </div>

      <div className="rich-push__next" role="status">
        <span><b>Next:</b> {nextLine({ final, sent: sentNow, approved, waitingApproval: waiting, canApproveHere })}{why && !final ? <span className="rich-push__why"> {why}</span> : null}</span>
        <InfoTip label="Push to D365">Checks what D365 holds, then creates the item and its bill of materials there. Nothing is sent until the check passes.</InfoTip>
        {button}
      </div>
      {final && <div className="rich-push__final">{LOCK_TEXT}</div>}

      <details className="rich-push__more" open={trouble || undefined}>
        <summary>{`Bill of materials lines (${lines.length})`}</summary>
        {lines.length === 0 ? <p>No lines yet.</p> : (
          <table className="rich-push__table">
            <thead><tr><th>Item</th><th>Line</th><th>Read from</th><th className="n">Qty</th></tr></thead>
            <tbody>{lines.map((l) => <tr key={l.sku}><td><code>{l.sku}</code></td><td>{l.name}</td><td>{readFrom(l.sku)}</td><td className="n">{l.qty.toLocaleString("en-GB", { maximumFractionDigits: 4 })} {l.uom ?? ""}</td></tr>)}</tbody>
          </table>
        )}
      </details>
      <details className="rich-push__more" open={trouble || undefined}>
        <summary>Checks, unit conversions and notes</summary>
        <FlowResults flow={flow} />
      </details>
      <details className="rich-push__more">
        <summary>Where to find it in D365</summary>
        <dl className="rich-push__dl">
          {company && <div><dt>Company</dt><dd>{company}</dd></div>}
          {url && <div><dt>Environment</dt><dd>{url.replace(/^https:\/\//, "")}</dd></div>}
          {sent?.at && <div><dt>Sent</dt><dd>{fmtDate(sent.at)}</dd></div>}
          {row?.bom_approved_by && <div><dt>Approved by</dt><dd>{row.bom_approved_by}</dd></div>}
          {row?.checked_at && <div><dt>Status read</dt><dd>{fmtDate(row.checked_at)}</dd></div>}
          <div><dt>Revision</dt><dd>{rev}</dd></div>
        </dl>
        {open && <Button size="sm" variant="secondary" href={open} target="_blank" rel="noopener noreferrer">Open D365</Button>}
      </details>
    </div>
  );
}
