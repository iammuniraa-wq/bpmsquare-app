"use client";

import Button from "@/components/ui/Button";
import type { ApprovalView } from "@/lib/recordApprovals/rules";
import { useApprovalPanels, type ApprovalRecord } from "./useApprovalPanels";
import s from "@/components/projectFlow/Flow.module.css";

// What the approval of this record says right now, above the work, with the one or two things a person can do about it. Nothing is drawn when
// nobody was asked.

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function ApprovalBanner({ record, view, canEdit, change }: {
  record: ApprovalRecord; view: ApprovalView | null; canEdit: boolean;
  /** What to do after a rejection or a change: the button the page brings (a new revision), or "ask" to ask again. */
  change?: React.ReactNode | "ask";
}) {
  const { open, withdraw, node } = useApprovalPanels(record);
  if (!view) return null;
  const when = day(view.at);
  const said = view.comment ?? (view.status === "pending" ? view.note : null);
  const quote = said ? <> “{said}”</> : null;
  const again = change === "ask" ? <Button size="sm" onClick={() => open("ask")} style={{ minHeight: 40 }}>Ask again</Button> : change;
  const how = view.recordedBy ? `${view.via ? `${view.via}, ` : ""}recorded by ${view.recordedBy}` : null;
  const proof = view.proof ? <> (<a href={`/api/approvals/${view.id}/file?what=proof`} target="_blank" rel="noopener noreferrer">see the proof</a>)</> : null;
  const tone = view.status === "pending" || view.stale ? "amber" : view.status === "approved" ? "green" : "red";
  return (
    <>
      <div className={s.note} data-tone={tone} role="status" data-guide="approval.banner">
        <span className={s.noteText}>
          {view.status === "pending" ? <><b>Waiting for {view.who}.</b> Asked{view.requestedBy ? ` by ${view.requestedBy}` : ""}, {when}.{quote}</>
            : <><b>{view.status === "approved" ? "Approved" : "Rejected"} by {view.who}</b>, {when}.{how ? <> {how}{proof}.</> : null}{quote}{view.stale ? " The price changed after that." : ""}</>}
        </span>
        <span className={s.noteActs}>
          {view.mine && <Button size="sm" variant="primary" href={`/approvals/${view.id}`} style={{ minHeight: 40 }}>Answer</Button>}
          {canEdit && view.status === "pending" && <>
            <Button size="sm" onClick={() => open("record")} data-guide="approval.record" style={{ minHeight: 40 }}>Record the answer</Button>
            <Button size="sm" variant="quiet" onClick={() => void withdraw()} style={{ minHeight: 40 }}>Withdraw</Button>
          </>}
          {canEdit && (view.stale || view.status === "rejected") && again}
        </span>
      </div>
      {node}
    </>
  );
}
