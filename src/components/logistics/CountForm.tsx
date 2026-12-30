"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import { useWarehouses } from "./useWarehouse";
import { ErrorLine, send } from "./kit";

export default function CountForm() {
  const router = useRouter();
  const setup = useWarehouses();
  const [warehouse, setWarehouse] = useState("");
  const [zone, setZone] = useState("");
  const [category, setCategory] = useState("");
  const [freeze, setFreeze] = useState(false);
  const [blind, setBlind] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const first = setup?.settings.default_warehouse_id ?? setup?.warehouses[0]?.id;
    if (first) setWarehouse((w) => w || first);
  }, [setup]);
  const selected = setup?.warehouses.find((w) => w.id === warehouse);

  async function create() {
    setBusy(true);
    const r = await send("/api/logistics/counts", "POST", { warehouse_id: warehouse, freeze, blind, scope: { zone: selected?.bins_enabled ? zone : "", category } });
    if (!r.ok) { setBusy(false); return setError(r.error); }
    const id = String(r.data.id);
    // The list of items is taken from the balances right away; the count opens ready to type into.
    await send(`/api/logistics/counts/${id}/start`, "POST", {});
    router.replace(ROUTES.logisticsCount(id));
  }

  const box = { width: 20, height: 20 };
  return (
    <div>
      <PageHeader title="New count" />
      <Card>
        <div className="bpm-tap" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
          <Field label="Warehouse" guide="logistics.count.warehouse">
            <Select value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
              <option value="">Choose</option>
              {setup?.warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
          {selected?.bins_enabled && <Field label="Zone" hint="Empty = all"><Input value={zone} onChange={(e) => setZone(e.target.value)} /></Field>}
          <Field label="Category" hint="Empty = all"><Input value={category} onChange={(e) => setCategory(e.target.value)} /></Field>
          <Field label="Freeze" info={LG_TIPS.freeze} guide="logistics.count.freeze"><input type="checkbox" checked={freeze} onChange={(e) => setFreeze(e.target.checked)} style={box} /></Field>
          <Field label="Blind count" info={LG_TIPS.blind} guide="logistics.count.blind"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} style={box} /></Field>
        </div>
      </Card>
      <ErrorLine text={error} />
      <div className="bpm-tap" style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
        <Button variant="primary" loading={busy} disabled={!warehouse} onClick={create} data-guide="logistics.start_count">Start count</Button>
      </div>
    </div>
  );
}
