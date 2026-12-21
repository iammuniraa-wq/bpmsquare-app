"use client";

import { Button, SidePanel } from "../host/ui";
import { paths } from "./api";
import s from "./migration.module.css";

export const START_WAYS = [
  { id: "fresh", title: "Fresh set-up", note: "Set up a new company from your requirements document and files." },
  { id: "copy", title: "Copy or split a company", note: "Start from a company already in D365, into one or more new companies." },
  { id: "move", title: "Move from old Dynamics", note: "Bring a company over from AX, NAV, Business Central or GP." },
] as const;

/** The three ways to begin. Each leads to the one screen that does it; nothing is asked here. */
export default function StartPanel({ onClose, onCopy }: { onClose: () => void; onCopy: () => void }) {
  return (
    <SidePanel title="Start" onClose={onClose}>
      <div className={s.panel}>
        {START_WAYS.map((w) => (
          <div key={w.id} className={s.tiles} style={{ gridTemplateColumns: "1fr", padding: 0 }}>
            <div className={s.tile}>
              <b>{w.title}</b><small>{w.note}</small>
              <div style={{ marginTop: 8 }}>
                {w.id === "copy" ? <Button variant="primary" onClick={onCopy}>Choose</Button> : <Button variant="primary" href={w.id === "fresh" ? `${paths.create}?way=fresh` : paths.create}>Choose</Button>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </SidePanel>
  );
}
