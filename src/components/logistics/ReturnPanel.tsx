"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ErrorLine, qty, send, useLoad } from "./kit";

type Row = { line_id: string; left: number; uom: string | null };

/** "Return" on a shipped delivery or a posted receipt: how much of each line goes back, then a draft to post. */
export default function ReturnPanel({ url, label, names, target }: { url: string; label: string; names: Record<string, string>; target: (id: string) => string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = useLoad<{ rows: Row[] }>(open ? url : null);
  const rows = (data.data?.rows ?? []).filter((r) => r.left > 0);

  async function create() {
    setBusy(true);
    setError("");
    const r = await send(url, "POST", { lines: rows.map((x) => ({ line_id: x.line_id, qty: Number(amounts[x.line_id] ?? 0) })) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.push(target(String(r.data.id)));
  }

  if (!open) return <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><Button onClick={() => setOpen(true)} data-guide="logistics.return">{label}</Button></div>;
  return (
    <Card title={label} style={{ marginTop: 12 }}>
      <div className="bpm-tap">
        {data.data && rows.length === 0 && <div style={{ fontSize: 13 }}>Nothing is left to return.</div>}
        {rows.map((r) => (
          <label key={r.line_id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13, padding: "4px 0" }}>
            <span>{names[r.line_id]} · up to {qty(r.left)} {r.uom}</span>
            <Input type="number" inputMode="decimal" min={0} max={r.left} step="any" value={amounts[r.line_id] ?? ""} onChange={(e) => setAmounts({ ...amounts, [r.line_id]: e.target.value })} style={{ width: 110 }} />
          </label>
        ))}
        <ErrorLine text={error || data.error} />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
          <Button variant="quiet" onClick={() => setOpen(false)}>Close</Button>
          {rows.length > 0 && <Button variant="primary" loading={busy} onClick={create}>Create return</Button>}
        </div>
      </div>
    </Card>
  );
}
