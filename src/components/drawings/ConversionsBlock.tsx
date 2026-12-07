"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { Input } from "@/components/ui/Input";
import { CAD_TIPS } from "@/lib/cad/tips";
import type { ProductProposal } from "@/lib/cad/proposal";
import r from "./ExtractionReview.module.css";

// The product's unit conversions under the bill of materials: "1 piece = 3.33 m2", each with a tick and an editable factor, in the same row style
// as the table. What is ticked is written to the product; the workspace's connection decides which kinds D365 receives.

export default function ConversionsBlock({ p, editable, busy, onSave, onTick }: { p: ProductProposal; editable: boolean; busy: boolean; onSave: (path: string, value: number | string | null) => Promise<boolean>; onTick: (path: string, on: boolean) => void }) {
  const [edit, setEdit] = useState<{ id: string; value: string } | null>(null);
  const list = p.conversions ?? [];
  if (list.length === 0) return null;
  const ticks = new Set(p.ticks ?? []);
  return (
    <>
      <div className={r.cardHead}>Unit conversions <InfoTip label="Unit conversions">{CAD_TIPS.conversions}</InfoTip></div>
      <ul className={r.convList} style={{ padding: "0 14px 8px" }}>
        {list.map((c) => (
          <li key={c.id} className={r.conv}>
            {editable && <label className={r.tickBox} style={{ margin: 0 }}><input type="checkbox" checked={ticks.has(`conv.${c.id}`)} disabled={busy} onChange={(e) => onTick(`conv.${c.id}`, e.target.checked)} aria-label={`Send ${c.label} as a unit conversion`} data-guide="drawings.review_tick_conversion" /></label>}
            <span className={r.grow}>1 piece = <strong>{c.factor.toLocaleString("en-GB", { maximumFractionDigits: 6 })} {c.unit}</strong> <span className={r.quiet}>{c.edited ? "edited" : c.source}</span></span>
            {editable && (edit?.id === c.id ? (
              <span className={r.edit}>
                <Input value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} inputMode="decimal" aria-label={`${c.label} factor`} style={{ maxWidth: 110 }} data-guide="drawings.review_conversion" />
                <Button size="sm" variant="primary" loading={busy} onClick={async () => { if (await onSave(`conv.${c.id}.factor`, Number(edit.value))) setEdit(null); }} data-guide="drawings.review_conversion_save">Save</Button>
                <Button size="sm" variant="quiet" onClick={() => setEdit(null)}>Cancel</Button>
              </span>
            ) : <Button size="sm" variant="quiet" onClick={() => setEdit({ id: c.id, value: String(c.factor) })} aria-label={`Edit ${c.label}`} data-guide="drawings.review_conversion_edit">Edit</Button>)}
          </li>
        ))}
      </ul>
    </>
  );
}
