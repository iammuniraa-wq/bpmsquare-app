"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import Tabs from "@/components/ui/Tabs";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import LineEditor, { lineBody, type EditLine } from "./LineEditor";
import { useWarehouses } from "./useWarehouse";
import { DataList, ErrorLine, day, send, useLoad } from "./kit";

type Po = { id: string; ref: string; status: string; order_date: string | null; supplier_name?: string | null; suppliers?: { name: string } | null };

export default function ReceiptNew() {
  const router = useRouter();
  const [mode, setMode] = useState<"order" | "other">("order");
  const orders = useLoad<{ rows: Po[] }>(mode === "order" ? "/api/logistics/open-orders" : null);
  const setup = useWarehouses();
  const [warehouse, setWarehouse] = useState("");
  const [note, setNote] = useState("");
  const [supplierNote, setSupplierNote] = useState("");
  const [lines, setLines] = useState<EditLine[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const chosen = warehouse || setup?.settings.default_warehouse_id || setup?.warehouses[0]?.id || "";

  async function go(key: string, url: string, body: unknown) {
    setBusy(key);
    setError("");
    const r = await send(url, "POST", body);
    if (!r.ok) { setBusy(""); return setError(r.error); }
    router.push(ROUTES.logisticsReceipt(String(r.data.id)));
  }

  return (
    <div>
      <PageHeader title="New receipt" action={<Button variant="quiet" href={ROUTES.logisticsReceipts}>All receipts</Button>} />
      <Tabs label="Source" value={mode} onChange={(m) => setMode(m as "order" | "other")} tabs={[{ id: "order", label: "From a purchase order" }, { id: "other", label: "Without order" }]} />
      <ErrorLine text={error} />
      {mode === "order" ? (
        <Card style={{ marginTop: 12 }}>
          <DataList<Po>
            rows={orders.data?.rows ?? []}
            rowKey={(p) => p.id}
            onOpen={(p) => go(p.id, `/api/logistics/receipts/from-po/${p.id}`, {})}
            empty={<div style={{ fontSize: 13 }}>No open purchase orders.</div>}
            cols={[
              { label: "Order", cell: (p) => (busy === p.id ? "Opening…" : p.ref) },
              { label: "Supplier", cell: (p) => p.suppliers?.name ?? "—" },
              { label: "Date", cell: (p) => day(p.order_date) },
            ]}
          />
        </Card>
      ) : (
        <Card style={{ marginTop: 12 }}>
          <Field label="Warehouse">
            <Select value={chosen} onChange={(e) => setWarehouse(e.target.value)} data-guide="logistics.receipt.warehouse">
              {(setup?.warehouses ?? []).filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
          <Field label="Supplier note number"><Input value={supplierNote} onChange={(e) => setSupplierNote(e.target.value)} maxLength={100} /></Field>
          <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
          <LineEditor lines={lines} onChange={setLines} receiving />
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
            <Button variant="primary" loading={busy === "save"} onClick={() => go("save", "/api/logistics/receipts", { warehouse_id: chosen, note, supplier_delivery_note: supplierNote, lines: lines.map(lineBody) })} data-guide="logistics.receipt.save">Save draft</Button>
          </div>
        </Card>
      )}
    </div>
  );
}
