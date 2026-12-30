"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import LineEditor, { lineBody, type EditLine } from "./LineEditor";
import { useBins, useWarehouses } from "./useWarehouse";
import { ErrorLine, send, useLoad } from "./kit";

export default function DeliveryNew() {
  const router = useRouter();
  const accounts = useLoad<{ id: string; name: string }[]>("/api/accounts");
  const setup = useWarehouses();
  const [account, setAccount] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<EditLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = warehouse || setup?.settings.default_warehouse_id || setup?.warehouses[0]?.id || "";
  const bins = useBins(setup?.warehouses.find((w) => w.id === chosen));

  async function save() {
    setBusy(true);
    setError("");
    const r = await send("/api/logistics/deliveries", "POST", { account_id: account, warehouse_id: chosen, planned_date: date, note, lines: lines.map(lineBody) });
    if (!r.ok) { setBusy(false); return setError(r.error); }
    router.push(ROUTES.logisticsDelivery(String(r.data.id)));
  }

  return (
    <div>
      <PageHeader title="New delivery" action={<Button variant="quiet" href={ROUTES.logisticsDeliveries}>All deliveries</Button>} />
      <ErrorLine text={error} />
      <Card>
        <Field label="Customer">
          <Select value={account} onChange={(e) => setAccount(e.target.value)} data-guide="logistics.delivery.customer">
            <option value="">—</option>
            {(accounts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="Warehouse">
          <Select value={chosen} onChange={(e) => setWarehouse(e.target.value)} data-guide="logistics.delivery.warehouse">
            {(setup?.warehouses ?? []).filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
          </Select>
        </Field>
        <Field label="Planned date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Note"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        <LineEditor lines={lines} onChange={setLines} bins={bins} />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <Button variant="primary" loading={busy} onClick={save} data-guide="logistics.delivery.save">Save draft</Button>
        </div>
      </Card>
    </div>
  );
}
