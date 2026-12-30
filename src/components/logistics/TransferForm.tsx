"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import LineEditor, { lineBody, type EditLine } from "./LineEditor";
import { useBins, useWarehouses } from "./useWarehouse";
import { ErrorLine, send } from "./kit";

export default function TransferForm() {
  const router = useRouter();
  const setup = useWarehouses();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [twoStep, setTwoStep] = useState(false);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<EditLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = setup?.warehouses.filter((w) => w.status === "active") ?? [];
  const fromBins = useBins(active.find((w) => w.id === from));
  const toBins = useBins(active.find((w) => w.id === to));

  async function save() {
    setBusy(true);
    const r = await send("/api/logistics/transfers", "POST", { from_warehouse_id: from, to_warehouse_id: to, two_step: twoStep && from !== to, note, lines: lines.map(lineBody) });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    router.replace(ROUTES.logisticsTransfer(String(r.data.id)));
  }

  const options = active.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>);
  return (
    <div>
      <PageHeader title="New transfer" />
      <Card>
        <div className="bpm-tap" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
          <Field label="From" guide="logistics.transfer.from"><Select value={from} onChange={(e) => { setFrom(e.target.value); setLines(lines.map((l) => ({ ...l, bin_id: "" }))); }}><option value="">Choose</option>{options}</Select></Field>
          <Field label="To" guide="logistics.transfer.to"><Select value={to} onChange={(e) => { setTo(e.target.value); setLines(lines.map((l) => ({ ...l, to_bin_id: "" }))); }}><option value="">Choose</option>{options}</Select></Field>
          {from && to && from !== to && (
            <Field label="Two steps" info={LG_TIPS.twoStep} guide="logistics.transfer.two_step">
              <input type="checkbox" checked={twoStep} onChange={(e) => setTwoStep(e.target.checked)} style={{ width: 20, height: 20 }} />
            </Field>
          )}
          <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Items" style={{ marginTop: 12 }}>
        {/* A to-bin list is offered whenever either side uses bins. */}
        <LineEditor lines={lines} onChange={setLines} bins={fromBins} toBins={toBins} />
      </Card>
      <ErrorLine text={error} />
      <div className="bpm-tap" style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
        <Button variant="primary" loading={busy} disabled={!from || !to || lines.length === 0} onClick={save} data-guide="logistics.save">Save transfer</Button>
      </div>
    </div>
  );
}
