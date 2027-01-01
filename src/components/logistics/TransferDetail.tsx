"use client";

import { useState } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select } from "@/components/ui/Input";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, type TransferStatus } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { useBins, useWarehouses } from "./useWarehouse";
import { DataList, ErrorLine, day, qty, send, useLoad } from "./kit";

type Line = { id: string; qty: number; uom: string; qty_base: number; qty_received_base: number | null; bin_code: string | null; to_bin_code: string | null; to_bin_id: string | null; batch: string | null; product: { name: string; uom: string | null } | null };
type Transfer = { ref: string; status: TransferStatus; two_step: boolean; from_warehouse_id: string; to_warehouse_id: string; note: string | null; created_at: string; shipped_at: string | null; received_at: string | null; lines: Line[] };

export default function TransferDetail({ id }: { id: string }) {
  const doc = useLoad<Transfer>(`/api/logistics/transfers/${id}`);
  const setup = useWarehouses();
  const wh = (x?: string) => setup?.warehouses.find((w) => w.id === x);
  const toBins = useBins(wh(doc.data?.to_warehouse_id));
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [bins, setBins] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const d = doc.data;
  if (!d) return <ErrorLine text={doc.error} />;

  async function run(action: "ship" | "receive" | "cancel") {
    setBusy(action);
    setError("");
    const body = action === "receive"
      ? { bins, quantities: Object.fromEntries(Object.entries(quantities).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])) }
      : {};
    const r = await send(`/api/logistics/transfers/${id}/${action}`, "POST", body);
    setBusy("");
    if (!r.ok) return setError(r.error);
    doc.reload();
  }

  const steps: TransferStatus[] = d.two_step ? ["draft", "in_transit", "received"] : ["draft", "received"];
  const at = steps.indexOf(d.status);
  const receiving = d.status === "in_transit";
  return (
    <div>
      <TabTitle title={d.ref} />
      <PageHeader title={d.ref} badge={<StatusPill label={DOC_STATUS_LABEL[d.status]} tone={DOC_STATUS_TONE[d.status]} />}
        action={<Button variant="quiet" href={ROUTES.logisticsTransfers}>All transfers</Button>} />
      <Card>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{wh(d.from_warehouse_id)?.code} → {wh(d.to_warehouse_id)?.code}</div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${steps.length}, 1fr)`, gap: 4, marginTop: 10 }} aria-label="Progress">
          {steps.map((s, i) => (
            <div key={s}>
              <div style={{ height: 8, borderRadius: 4, background: d.status !== "cancelled" && i <= at ? "var(--accent)" : "var(--line)" }} />
              <div style={{ fontSize: 11.5, marginTop: 4 }}>{DOC_STATUS_LABEL[s]}{s === "draft" ? ` · ${day(d.created_at)}` : s === "in_transit" && d.shipped_at ? ` · ${day(d.shipped_at)}` : s === "received" && d.received_at ? ` · ${day(d.received_at)}` : ""}</div>
            </div>
          ))}
        </div>
        {d.note && <div style={{ fontSize: 13, marginTop: 10 }}>{d.note}</div>}
      </Card>
      <Card title="Items" style={{ marginTop: 12 }}>
        <DataList<Line>
          rows={d.lines}
          rowKey={(l) => l.id}
          cols={[
            { label: "Item", cell: (l) => l.product?.name ?? "" },
            { label: "Quantity", right: true, cell: (l) => `${qty(l.qty)} ${l.uom}` },
            { label: "From bin", cell: (l) => l.bin_code ?? "—" },
            ...(receiving ? [
              { label: `Received`, right: true, cell: (l: Line) => (
                <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Received ${l.product?.name ?? ""} in ${l.product?.uom ?? "base units"}`}
                  placeholder={`${qty(l.qty_base - (l.qty_received_base ?? 0))} ${l.product?.uom ?? ""}`} value={quantities[l.id] ?? ""} onChange={(e) => setQuantities({ ...quantities, [l.id]: e.target.value })} style={{ width: 120 }} />
              ) },
              ...(toBins ? [{ label: "To bin", cell: (l: Line) => (
                <Select aria-label="To bin" value={bins[l.id] ?? l.to_bin_id ?? ""} onChange={(e) => setBins({ ...bins, [l.id]: e.target.value })}>
                  <option value="">—</option>
                  {toBins.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </Select>
              ) }] : []),
            ] : [
              { label: "To bin", cell: (l: Line) => l.to_bin_code ?? "—" },
              ...(d.status === "received" && d.two_step ? [{ label: "Received", right: true, cell: (l: Line) => qty(l.qty_received_base) }] : []),
            ]),
          ]}
        />
      </Card>
      <ErrorLine text={error} />
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        <Button href={`/api/logistics/transfers/${id}/pdf`} target="_blank" data-guide="logistics.transfer_note">Transfer note</Button>
        {d.status === "draft" && <Button variant="quiet" loading={busy === "cancel"} onClick={() => run("cancel")}>Cancel transfer</Button>}
        {d.status === "draft" && <Button variant="primary" loading={busy === "ship"} onClick={() => run("ship")} data-guide="logistics.ship">{d.two_step ? "Ship" : "Move stock"}</Button>}
        {receiving && <Button variant="primary" loading={busy === "receive"} onClick={() => run("receive")} data-guide="logistics.receive">Receive</Button>}
      </div>
    </div>
  );
}
