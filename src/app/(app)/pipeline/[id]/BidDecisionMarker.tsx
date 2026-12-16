"use client";

import { useState } from "react";
import { useRichUi } from "@/lib/tenant-context";
import SidePanel from "@/components/ui/SidePanel";
import InfoTip from "@/components/ui/InfoTip";
import { toneTokens } from "@/lib/ui/tone";
import { decisionMarker } from "@/lib/tender/decisionMarker";
import { TENDER_TIPS } from "@/lib/tender/tips";
import type { ApprovalView } from "@/lib/tender/approval";
import type { TenderView } from "@/lib/tender/views";
import BidDecision from "./BidDecision";

/**
 * The bid decision in the deal header: one chip that says where the go / no-go stands (Pending, Awaiting approval, Go, No-go) and opens
 * the approval actions (propose with a reason, approve, reject with a comment, withdraw, history) in the shared side panel, which is a
 * bottom sheet on a phone. The words carry the meaning; the tone only agrees with them.
 */
type PanelProps = {
  opportunityId: string;
  tender: TenderView;
  /** null while migration 0221 is pending. */
  approval: ApprovalView | null;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  /** After a proposal, approval, rejection or withdrawal was saved: the page re-reads the decision so the marker and the header button change at once. */
  onSaved?: () => void;
};

/** The approval actions in the shared side panel. The deal header mounts this itself when the primary button "Propose bid decision" opens it. */
export function BidDecisionPanel({ opportunityId, tender, approval, onError, onNotice, onSaved, onClose }: PanelProps & { onClose: () => void }) {
  const m = decisionMarker(approval, tender.decision);
  return (
    <SidePanel title="Bid decision" subtitle={`${m.label} · ${m.sub}`} label="Bid decision" onClose={onClose}>
      <BidDecision opportunityId={opportunityId} tender={tender} approval={approval} onError={onError} onNotice={onNotice} onDone={onClose} onSaved={onSaved} />
    </SidePanel>
  );
}

export default function BidDecisionMarker({ opportunityId, tender, approval, onError, onNotice, onSaved, initialOpen = false, controlled }: PanelProps & {
  /** Lets a server render (and its test) show the panel without a click. The page never passes it. */
  initialOpen?: boolean;
  /** The page keeps the open state and draws the panel itself (so the header button can open it while this chip is folded away on a phone). */
  controlled?: { open: boolean; setOpen: (open: boolean) => void };
}) {
  const rich = useRichUi(); // the Rich header labels the field "Bid decision" already
  const [ownOpen, setOwnOpen] = useState(initialOpen);
  const open = controlled ? controlled.open : ownOpen;
  const setOpen = controlled ? controlled.setOpen : setOwnOpen;
  const m = decisionMarker(approval, tender.decision);
  const t = toneTokens(m.tone);
  return (
    <>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%", minWidth: 0 }}>
        <button
          type="button" data-guide="tender.decision.marker" data-tone={m.tone} data-state={m.key} aria-haspopup="dialog" aria-expanded={open}
          onClick={() => setOpen(true)}
          style={{
            display: "inline-flex", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, padding: "4px 12px", borderRadius: 10, whiteSpace: "nowrap",
            background: t.bg, color: t.ink, border: `1px solid ${t.edge}`, cursor: "pointer", font: "inherit", textAlign: "left", maxWidth: "100%", minWidth: 150, overflow: "hidden",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 700, flex: "0 1 auto", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{rich ? m.label : `Bid decision: ${m.label}`}</span>
          <span style={{ fontSize: 11, fontWeight: 500, color: t.quiet, opacity: 0.9, flex: "0 1 auto", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.sub}</span>
        </button>
        <InfoTip label="Bid decision">{TENDER_TIPS.decisionMarker}</InfoTip>
      </span>
      {open && !controlled && <BidDecisionPanel opportunityId={opportunityId} tender={tender} approval={approval} onError={onError} onNotice={onNotice} onSaved={onSaved} onClose={() => setOpen(false)} />}
    </>
  );
}
