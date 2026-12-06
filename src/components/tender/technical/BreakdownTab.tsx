"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { CARD_SURFACE } from "@/components/ui/Card";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { useCards } from "@/components/tender/useCards";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import Gate, { type ReadyWorkspace } from "./Gate";
import DocumentsSection from "./DocumentsSection";
import ClosingDateNotice, { type TenderClosing } from "./ClosingDateNotice";
import SuggestionsSection from "./SuggestionsSection";
import { Addenda, AllActions, KeyFacts } from "./ActionsSection";
import { personName, shortDate, type BidFocus, type BreakdownSection } from "./view";
import { ErrorLine, Icon } from "./kit";
import s from "./technical.module.css";

// The Bid breakdown tab of a complex bid: documents, key facts, suggestions, all actions and addenda, with the permission for AI reading.

const SECTIONS: readonly BreakdownSection[] = ["documents", "facts", "suggestions", "actions", "addenda"];

export default function BreakdownTab({ opportunityId, store, pending = false, today, mayAllowAi, focus, onNotice, closing, onSaved, layout }: {
  opportunityId: string;
  store: BidStore;
  pending?: boolean;
  today: string;
  /** The deal owner or a workspace admin; the server decides again. */
  mayAllowAi: boolean;
  /** Where another screen sent the person; `n` changes with every press. */
  focus?: (BidFocus & { n: number }) | null;
  onNotice: (message: string) => void;
  closing?: TenderClosing;
  onSaved?: () => void;
  layout?: "table" | "cards";
}) {
  const [section, setSection] = useUrlTab(SECTIONS, "section", focus?.section ?? "documents");
  const cards = useCards(layout);
  useEffect(() => {
    if (focus?.section) setSection(focus.section);
    // Only a new press moves the person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  return (
    <Gate store={store} pending={pending}>
      {(w) => {
        const rail: { id: BreakdownSection; label: string; count: number }[] = [
          { id: "documents", label: "Documents", count: w.files.filter((f) => f.kind === "client").length },
          { id: "facts", label: "Key facts", count: w.actions.filter((a) => a.kind === "fact" && a.status !== "dismissed").length },
          { id: "suggestions", label: "Suggestions", count: w.actions.filter((a) => a.status === "suggested").length },
          { id: "actions", label: "All actions", count: w.actions.filter((a) => a.status === "open").length },
          { id: "addenda", label: "Addenda", count: new Set(w.files.filter((f) => f.kind === "client" && f.addendum_no != null).map((f) => f.addendum_no)).size },
        ];
        const common = { opportunityId, store, workspace: w, today };
        return (
          <div className={s.tech}>
            {closing && <ClosingDateNotice opportunityId={opportunityId} workspace={w} closing={closing} onSaved={() => onSaved?.()} />}
            <div className={s.railed}>
              <div className={s.col}>
                <nav className="bpm-card" aria-label="Bid breakdown" style={{ ...CARD_SURFACE, padding: 8 }}>
                  <div className={s.railList}>
                    {rail.map((r) => (
                      <button key={r.id} type="button" className={s.railItem} aria-pressed={section === r.id} data-guide={`tender.bid.section_${r.id}`} onClick={() => setSection(r.id)}>
                        <span>{r.label}</span><span className={s.railCount}>{r.count}</span>
                      </button>
                    ))}
                  </div>
                </nav>
                <AiCard opportunityId={opportunityId} store={store} workspace={w} mayAllow={mayAllowAi && w.can_edit} today={today} />
              </div>
              <div className={s.col}>
                {section === "documents" && <DocumentsSection opportunityId={opportunityId} store={store} workspace={w} cards={cards} onNotice={onNotice} />}
                {section === "facts" && <KeyFacts {...common} />}
                {section === "suggestions" && <SuggestionsSection opportunityId={opportunityId} store={store} workspace={w} onNotice={onNotice} />}
                {section === "actions" && <AllActions {...common} />}
                {section === "addenda" && <Addenda {...common} />}
              </div>
            </div>
          </div>
        );
      }}
    </Gate>
  );
}

function AiCard({ opportunityId, store, workspace: w, mayAllow, today }: { opportunityId: string; store: BidStore; workspace: ReadyWorkspace; mayAllow: boolean; today: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const on = w.setup.ai_reading;

  async function allow(next: boolean) {
    setBusy(true);
    setError("");
    const res = await bidFetch(opportunityId, "/setup/ai-reading", "PUT", { allow: next });
    if (res.ok) await store.reload();
    else setError(res.error);
    setBusy(false);
  }

  const who = on && w.setup.ai_allowed_by ? `Allowed by ${personName(w.people, w.setup.ai_allowed_by)}${w.setup.ai_allowed_at ? ` on ${shortDate(w.setup.ai_allowed_at, today)}` : ""}, for this tender only.` : "";

  return (
    <div className="bpm-card" data-guide="tender.bid.ai" style={{ ...CARD_SURFACE, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 13 }}>
        <span style={{ display: "inline-flex", color: on && w.ai_available ? "var(--teal)" : "var(--hint)" }}><Icon name="lock" size={15} /></span>
        {!w.ai_available ? "AI reading is not available" : on ? "AI reading allowed" : "AI reading is off"}
        <InfoTip label="AI reading">{BID_TIPS.aiReading}</InfoTip>
      </div>
      {who && w.ai_available && <div className={s.sub}>{who}</div>}
      {w.ai_available && !on && !(mayAllow && w.can_edit) && <div className={s.sub}>Only the deal owner or an admin can allow it.</div>}
      <ErrorLine message={error} />
      {w.ai_available && w.can_edit && (on || mayAllow) && (
        <Button variant={on ? "secondary" : "primary"} loading={busy} data-guide="tender.bid.allow_ai" onClick={() => void allow(!on)}>{on ? "Turn off" : "Allow AI reading"}</Button>
      )}
    </div>
  );
}
