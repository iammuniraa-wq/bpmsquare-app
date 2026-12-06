"use client";

import { useState } from "react";
import SidePanel from "@/components/ui/SidePanel";
import { hasTechnical, suggestKind } from "@/lib/tender/technical/rules";
import { BID_ASK_LABEL, BID_SIZE_LABEL, type SetupInput } from "@/lib/tender/technical/types";
import { BID_PENDING_LINE } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { BidFocus } from "./view";
import Cockpit from "./Cockpit";
import ClosingDateNotice, { type TenderClosing } from "./ClosingDateNotice";
import KindChooser, { KindCard } from "./KindChooser";
import { ErrorLine } from "./kit";
import s from "./technical.module.css";

// The technical bid's block on the tender Overview: choose the kind of bid, or the compact line with "Change" and (for technical bids)
// the cockpit. The tender's own Overview stays below it, unchanged.

export default function BidOverview({ opportunityId, store, pending, availableTabs, today, closingDay, closing, onGo, onSaved, initialChanging = false }: {
  opportunityId: string;
  store: BidStore;
  /** The page already knows migration 0264 is not applied. */
  pending: boolean;
  availableTabs: readonly string[];
  today: string;
  closingDay: string | null;
  closing?: TenderClosing;
  onGo: (to: BidFocus) => void;
  onSaved?: () => void;
  /** Lets a server render show the Change panel. The page never passes it. */
  initialChanging?: boolean;
}) {
  const [changing, setChanging] = useState(initialChanging);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const w = store.data;

  if (pending || w?.pending) return <div className={s.tech} style={{ marginBottom: 14 }}><div role="alert" data-guide="tender.bid.pending" className={`${s.banner} ${s.warn}`}>{BID_PENDING_LINE}</div></div>;
  if (!w) {
    return (
      <div className={s.tech}>
        {store.loadError ? <ErrorLine message={store.loadError} /> : <div className={s.sub} role="status">Loading the technical bid...</div>}
      </div>
    );
  }

  async function save(input: SetupInput) {
    setBusy(true);
    setError("");
    const res = await bidFetch(opportunityId, "/setup", "PUT", input);
    if (res.ok) {
      await store.reload();
      setChanging(false);
      onSaved?.();
    } else setError(res.error);
    setBusy(false);
  }

  const suggestion = suggestKind(w.files, w.requirements, w.actions);
  const setup = w.setup;

  if (!setup) {
    return (
      <div className={s.tech} style={{ marginBottom: 14 }}>
        {w.can_edit
          ? <KindCard setup={null} suggestion={suggestion} availableTabs={availableTabs} busy={busy} error={error} onSave={(i) => void save(i)} />
          : <div className={s.sub}>The kind of bid has not been chosen.</div>}
      </div>
    );
  }

  return (
    <div className={s.tech} style={{ marginBottom: 14 }}>
      <div className={s.actions} data-guide="tender.bid.kind_line">
        <span className={s.title}>{BID_ASK_LABEL[setup.ask]} · {BID_SIZE_LABEL[setup.size]}</span>
        {w.can_edit && <button type="button" className={s.textButton} data-guide="tender.bid.kind_change" onClick={() => { setError(""); setChanging(true); }}>Change</button>}
      </div>
      {closing && <ClosingDateNotice opportunityId={opportunityId} workspace={w} closing={closing} onSaved={() => onSaved?.()} />}
      {hasTechnical(setup) && <Cockpit workspace={w} today={today} closingDay={closingDay} onGo={onGo} />}
      {changing && (
        <SidePanel title="Kind of bid" onClose={() => setChanging(false)}>
          <KindChooser setup={setup} suggestion={suggestion} availableTabs={availableTabs} busy={busy} error={error} onSave={(i) => void save(i)} onCancel={() => setChanging(false)} />
        </SidePanel>
      )}
    </div>
  );
}
