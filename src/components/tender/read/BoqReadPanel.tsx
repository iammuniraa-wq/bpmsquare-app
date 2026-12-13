"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import type { LineLanguage } from "@/lib/tender/read/proposal";
import TenderPackageReader, { type ReadResult } from "./TenderPackageReader";
import TenderReadReview from "./TenderReadReview";

/**
 * "Read from documents" on a tender deal's Bill of quantities: the same reader as New tender, in a side panel (a bottom sheet on phones).
 * Only the lines are saved here; the deal's own fields are not touched.
 */
export default function BoqReadPanel({ opportunityId, onClose, onSaved }: {
  opportunityId: string; onClose: () => void; onSaved: (r: { added: number; respread_ids: string[] }) => void;
}) {
  const [read, setRead] = useState<ReadResult | null>(null);
  const [kept, setKept] = useState<Set<number>>(new Set());
  const [language, setLanguage] = useState<LineLanguage>("original");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!read || kept.size === 0) { setError("Keep at least one line, or close the panel."); return; }
    setSaving(true); setError("");
    const lines = read.proposal.boq.lines.filter((_, i) => kept.has(i));
    const res = await fetch(`/api/opportunities/${opportunityId}/boq/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines, language, source_name: read.packageName }) });
    const j = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setError(`The lines were not saved: ${j.error ?? "the request failed"}. Press Save lines again.`); return; }
    onSaved({ added: j.added ?? lines.length, respread_ids: j.respread_ids ?? [] });
  }

  const count = kept.size;
  return (
    <SidePanel title="Read from documents" label="Read BOQ from documents" onClose={onClose}
      footer={read && read.proposal.boq.lines.length > 0
        ? <Button variant="primary" loading={saving} disabled={count === 0} onClick={() => void save()} style={{ minHeight: 44 }} data-guide="boq.read.save">Save {count} line{count === 1 ? "" : "s"}</Button>
        : undefined}>
      <TopAlert message={error} guide="boq.read.alert" />
      {read
        ? <TenderReadReview result={read} kept={kept} language={language} onLanguage={setLanguage} showTerms={false}
            onToggle={(i) => setKept((cur) => { const n = new Set(cur); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
        : <TenderPackageReader guide="boq.read" onError={setError} onRead={(r) => { setRead(r); setKept(new Set(r.proposal.boq.lines.map((_, i) => i))); }} />}
    </SidePanel>
  );
}
