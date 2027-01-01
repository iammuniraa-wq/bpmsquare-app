"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { movementLabel, type MovementType } from "@/lib/logistics/movementTypes";
import { DataList, ErrorLine, Pager, PendingNote, day, qty, send, useLoad } from "./kit";

type Batch = { id: string; batch_no: string; name: string; uom: string; qty: number; expiry_date: string | null; status: string };
type Trace = { batch: { batch_no: string; status: string }; rows: { id: string; movement_type: MovementType; is_reversal: boolean; direction: number; qty: number; date: string | null; ref: string; party: string }[] };

export default function Batches({ startExpiring }: { startExpiring?: boolean }) {
  const [q, setQ] = useState("");
  const [expiring, setExpiring] = useState(!!startExpiring);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Batch | null>(null);
  const list = useLoad<{ rows: Batch[]; total: number; page_size: number; controller: boolean; needsDatabaseUpdate?: boolean }>(`/api/logistics/batches?page=${page}&q=${encodeURIComponent(q)}&expiring=${expiring}`);
  if (list.data?.needsDatabaseUpdate) return <PendingNote />;
  return (
    <Card>
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10, alignItems: "center" }}>
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Batch number" aria-label="Batch number" style={{ flex: "1 1 180px" }} />
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={expiring} onChange={(e) => { setExpiring(e.target.checked); setPage(1); }} /> Expiring in 30 days
        </label>
      </div>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<Batch>
          rows={list.data.rows}
          rowKey={(r) => r.id}
          onOpen={setOpen}
          empty={<div style={{ fontSize: 13 }}>{expiring ? "Nothing expires in the next 30 days." : "No batches yet."}</div>}
          cols={[
            { label: "Batch", cell: (r) => <>{r.batch_no}{r.status === "blocked" && <> <StatusPill label="Blocked" tone="red" /></>}</> },
            { label: "Item", cell: (r) => r.name },
            { label: "Expiry", cell: (r) => (r.expiry_date ? day(r.expiry_date) : "—") },
            { label: "On hand", right: true, cell: (r) => `${qty(r.qty)} ${r.uom}` },
          ]}
        />
      )}
      {list.data && <Pager page={page} size={list.data.page_size} total={list.data.total} onPage={setPage} />}
      {open && <BatchPanel batch={open} controller={!!list.data?.controller} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); list.reload(); }} />}
    </Card>
  );
}

function BatchPanel({ batch, controller, onClose, onChanged }: { batch: Batch; controller: boolean; onClose: () => void; onChanged: () => void }) {
  const trace = useLoad<Trace>(`/api/logistics/batches/${batch.id}`);
  const [error, setError] = useState("");
  async function toggle() {
    const r = await send(`/api/logistics/batches/${batch.id}`, "PATCH", { status: batch.status === "blocked" ? "ok" : "blocked" });
    if (!r.ok) return setError(r.error);
    onChanged();
  }
  return (
    <SidePanel title={`Batch ${batch.batch_no}`} onClose={onClose}
      footer={controller ? <Button onClick={toggle} data-guide="logistics.batch.block">{batch.status === "blocked" ? "Unblock" : "Block"}</Button> : undefined}>
      <div style={{ fontSize: 13, marginBottom: 8 }}>{batch.name}</div>
      <ErrorLine text={error || trace.error} />
      {(trace.data?.rows ?? []).map((m) => (
        <div key={m.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "5px 0", borderBottom: "1px solid var(--line)" }}>
          <span>{day(m.date)} · {movementLabel(m.movement_type, m.is_reversal)} · {m.ref}{m.party ? ` · ${m.party}` : ""}</span>
          <span>{m.direction < 0 ? "−" : "+"}{qty(m.qty)}</span>
        </div>
      ))}
    </SidePanel>
  );
}
