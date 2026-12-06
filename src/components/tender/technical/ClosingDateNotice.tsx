"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { useFeel } from "@/components/FeelProvider";
import { zonedToUtc } from "@/lib/marketing/events/rules";
import type { TechnicalWorkspace } from "@/lib/tender/technical/types";
import { closingMove } from "./view";
import { ErrorLine, Icon } from "./kit";
import s from "./technical.module.css";

export type TenderClosing = { at: string | null; timezone: string; addenda: number; live: boolean };

const dayIn = (at: Date, timeZone: string) => at.toLocaleDateString("en-CA", { timeZone });
const timeIn = (at: Date, timeZone: string) => at.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shown = (at: Date, timeZone: string) => at.toLocaleString("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** An addendum states another closing date than the tender holds: say so, and let a person move it. */
export default function ClosingDateNotice({ opportunityId, workspace: w, closing, onSaved }: {
  opportunityId: string;
  workspace: Pick<TechnicalWorkspace, "actions" | "files" | "can_edit">;
  closing: TenderClosing;
  onSaved: () => void;
}) {
  const { confirm } = useFeel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = closing.at ? new Date(closing.at) : null;
  const move = closing.live ? closingMove(w.actions, w.files, current ? dayIn(current, closing.timezone) : null) : null;
  // The addendum's time when it states one, else the time the tender already closes at.
  const next = move ? zonedToUtc(move.day, move.time ?? (current ? timeIn(current, closing.timezone) : "12:00"), closing.timezone) : null;
  if (!move || !next) return null;

  const source = move.addendumNo != null ? `Addendum ${move.addendumNo}` : "An addendum";

  async function update() {
    if (!move || !next) return;
    const ok = await confirm({
      title: "Update the closing date?",
      body: `${current ? `From ${shown(current, closing.timezone)} to` : "To"} ${shown(next, closing.timezone)} (${closing.timezone}). Reminders start again.`,
      confirmLabel: "Update",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    const res = await fetch(`/api/opportunities/${opportunityId}/tender`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closing_at: next.toISOString(), addenda_count: Math.max(closing.addenda, move.addendumNo ?? 0) }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) onSaved();
    else setError((await res?.json().catch(() => null))?.error ?? "The closing date could not be updated. Try again.");
  }

  return (
    <div className={s.tech}>
      <div role="status" className={`${s.banner} ${s.warn}`} data-guide="tender.bid.closing_moved">
        <Icon name="clock" size={16} />
        <span style={{ flex: "1 1 220px" }}>{source} moves the closing date to <strong>{shown(next, closing.timezone)}</strong>.</span>
        {w.can_edit && <Button variant="primary" loading={busy} data-guide="tender.bid.closing_update" style={{ minHeight: 44 }} onClick={() => void update()}>Update closing date</Button>}
      </div>
      <ErrorLine message={error} />
    </div>
  );
}
