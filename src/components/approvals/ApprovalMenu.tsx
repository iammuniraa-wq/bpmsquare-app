"use client";

import { useState } from "react";
import RecordMoreMenu from "@/components/page/RecordMoreMenu";
import NewRevisionPanel from "@/components/projectFlow/NewRevisionPanel";
import type { MenuItem } from "@/components/ui/menuItems";
import type { ApprovalView } from "@/lib/recordApprovals/rules";
import { useApprovalPanels, type ApprovalRecord } from "./useApprovalPanels";

// The record's "..." menu with the approval in it: ask for one or write one down, and while one waits, record the answer or withdraw. A drawing
// also starts its new revision here. Everything else is the ordinary record menu.

export default function ApprovalMenu({ record, view, ready, newRevision, extraItems = [], ...rest }: React.ComponentProps<typeof RecordMoreMenu> & {
  record: ApprovalRecord; view: Pick<ApprovalView, "status"> | null;
  /** There is something to approve: the drawing has a file, the estimate has a price. */
  ready: boolean;
  /** Set for a drawing: its current revision label, or null before the first one. */
  newRevision?: { current: string | null } | null;
}) {
  const { open, withdraw, node } = useApprovalPanels(record);
  const [rev, setRev] = useState(false);
  const pending = view?.status === "pending";
  const items: MenuItem[] = [
    { label: "Ask for approval", hidden: pending || !ready, onSelect: () => open("ask") },
    { label: "Record approval", hidden: pending || !ready, onSelect: () => open("record") },
    { label: "Record the answer", hidden: !pending, onSelect: () => open("record") },
    { label: "Withdraw the request", hidden: !pending, onSelect: () => { void withdraw(); } },
    { label: "", divider: true, hidden: !newRevision && extraItems.length === 0 },
    { label: "New revision", hidden: !newRevision, onSelect: () => setRev(true) },
    ...extraItems,
  ];
  return (
    <>
      <RecordMoreMenu {...rest} extraItems={items} />
      {node}
      {rev && newRevision && <NewRevisionPanel drawingId={record.id} current={newRevision.current} onClose={() => setRev(false)} />}
    </>
  );
}
