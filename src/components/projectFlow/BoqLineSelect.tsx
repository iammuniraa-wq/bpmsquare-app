"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Field from "@/components/ui/Field";
import { Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { call } from "@/components/drawings/api";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import type { FlowLine } from "@/lib/contractProjects/flowServer";

/** Which line of the sold BOQ the drawing is for. Saved as soon as it is chosen. */
export default function BoqLineSelect({ drawingId, lines, value }: { drawingId: string; lines: FlowLine[]; value: string | null }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [now, setNow] = useState(value ?? "");
  const [busy, setBusy] = useState(false);
  async function pick(id: string) {
    const before = now;
    setNow(id); setBusy(true);
    const r = await call(`/api/drawings/${drawingId}`, "PATCH", { boq_line_id: id || null });
    setBusy(false);
    if (!r.ok) { setNow(before); toast({ text: r.error, tone: "error" }); return; }
    toast({ text: "BOQ line saved", tone: "success" });
    router.refresh();
  }
  return (
    <Field label="BOQ line" info={FLOW_TIPS.boqLine} guide="flow.drawing.boq_line" style={{ marginBottom: 0, maxWidth: 560 }}>
      <Select value={now} disabled={busy} onChange={(e) => void pick(e.target.value)}>
        <option value="">None</option>
        {lines.map((l) => <option key={l.id} value={l.id}>{l.no}. {l.text.slice(0, 90)}</option>)}
      </Select>
    </Field>
  );
}
