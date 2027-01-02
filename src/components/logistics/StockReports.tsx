"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { useTenantFeature } from "@/lib/tenant-context";
import { DataList, ErrorLine, PendingNote, qty, send, useLoad } from "./kit";

type Low = { product_id: string; name: string; uom: string; available: number; reorder_level: number; supplier_id: string | null; supplier: string | null; price?: number | null };
type Value = { product_id: string; name: string; uom: string; category: string; qty: number; average: number; value: number };

export default function StockReports() {
  return (
    <>
      <Reorder />
      <Valuation />
    </>
  );
}

function Reorder() {
  const router = useRouter();
  const purchasing = useTenantFeature("purchasing" as Parameters<typeof useTenantFeature>[0]);
  const list = useLoad<{ rows: Low[]; needsDatabaseUpdate?: boolean }>("/api/logistics/stock/reorder");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (list.data?.needsDatabaseUpdate) return <PendingNote />;
  const rows = list.data?.rows ?? [];
  const suppliers = [...new Map(rows.filter((r) => r.supplier_id).map((r) => [r.supplier_id as string, r.supplier ?? ""])).entries()];

  async function order(supplierId: string) {
    setBusy(supplierId);
    setError("");
    const r = await send("/api/purchase-orders", "POST", {
      supplier_id: supplierId,
      order_date: new Date().toISOString().slice(0, 10),
      lines: rows.filter((x) => x.supplier_id === supplierId).map((x) => ({ product_id: x.product_id, description: x.name, uom: x.uom, qty_ordered: Math.max(1, x.reorder_level - x.available), rate: x.price ?? 0 })),
    });
    setBusy("");
    if (!r.ok) return setError(r.error);
    router.push(ROUTES.purchaseOrder(String(r.data.id)));
  }

  return (
    <Card title="Reorder">
      <ErrorLine text={list.error || error} />
      <DataList<Low>
        rows={rows}
        rowKey={(r) => r.product_id}
        empty={<div style={{ fontSize: 13 }}>Nothing is below its reorder level.</div>}
        cols={[
          { label: "Item", cell: (r) => r.name },
          { label: "Available", right: true, cell: (r) => `${qty(r.available)} ${r.uom}` },
          { label: "Reorder level", right: true, cell: (r) => qty(r.reorder_level) },
          { label: "Supplier", cell: (r) => r.supplier ?? "—" },
        ]}
      />
      {purchasing && suppliers.length > 0 && (
        <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
          {suppliers.map(([id, name]) => <Button key={id} loading={busy === id} onClick={() => order(id)} data-guide="logistics.reorder.po">Create order for {name}</Button>)}
        </div>
      )}
    </Card>
  );
}

function Valuation() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const report = useLoad<{ rows: Value[]; total: number; needsDatabaseUpdate?: boolean }>(`/api/logistics/stock/valuation?date=${date}`);
  // Only stock controllers may see values; others get no card.
  if (report.error && !report.data) return null;
  return (
    <Card title="Stock value" style={{ marginTop: 12 }} action={report.data?.rows.length ? <strong>{qty(report.data.total)}</strong> : undefined}>
      <Field label="At the end of"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: 200 }} /></Field>
      {report.data?.needsDatabaseUpdate ? <PendingNote /> : (
        <DataList<Value>
          rows={report.data?.rows ?? []}
          rowKey={(r) => r.product_id}
          empty={<div style={{ fontSize: 13 }}>Nothing on hand on that day.</div>}
          cols={[
            { label: "Item", cell: (r) => r.name },
            { label: "Category", cell: (r) => r.category || "—" },
            { label: "Quantity", right: true, cell: (r) => `${qty(r.qty)} ${r.uom}` },
            { label: "Average", right: true, cell: (r) => qty(r.average) },
            { label: "Value", right: true, cell: (r) => qty(r.value) },
          ]}
        />
      )}
    </Card>
  );
}
