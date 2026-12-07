"use client";

import { useState } from "react";
import ComparePanel from "./ComparePanel";
import type { RevisionView } from "./view";
import s from "./Extraction.module.css";

// "Compare revisions" under the revision list: closed until asked for, so the Revisions tab stays short.

export default function CompareSection({ drawingId, revisions }: { drawingId: string; revisions: RevisionView[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={s.group} data-guide="drawings.compare_section">
      <div className={s.groupHead}>
        <button type="button" className={s.toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={s.chev} aria-hidden="true">&#9656;</span><span>Compare revisions</span>
        </button>
      </div>
      {open && <div style={{ padding: 12 }}><ComparePanel drawingId={drawingId} revisions={revisions} /></div>}
    </section>
  );
}
