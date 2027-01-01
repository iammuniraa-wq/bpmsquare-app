"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { useLoad } from "../kit";
import ScanField from "./ScanField";
import Shell, { act, cardStyle, lookup, useDeviceWarehouse } from "./Shell";

type Pkg = { kind: string; gross_weight_kg: string };
type Delivery = { ref: string; status: string; packages: unknown[]; steps: { pack: boolean } };

export default function MobilePack() {
  const [warehouse] = useDeviceWarehouse();
  const [id, setId] = useState("");
  const [packages, setPackages] = useState<Pkg[]>([{ kind: "carton", gross_weight_kg: "" }]);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const list = useLoad<{ rows: { id: string; ref: string; accounts: { name: string } | null }[] }>(id ? null : `/api/logistics/deliveries?status=picked${warehouse ? `&warehouse_id=${warehouse}` : ""}`);
  const doc = useLoad<Delivery>(id ? `/api/logistics/deliveries/${id}` : null);
  const d = id ? doc.data : null;

  async function open(code: string) {
    setError("");
    const hit = await lookup(code, null, setError);
    if (!hit) return;
    if (hit.kind !== "delivery") return setError("Scan a delivery");
    setId(hit.id);
  }
  const run = async (action: string, body: unknown, done: string) => {
    if (await act(`/api/logistics/deliveries/${id}/${action}`, "POST", body, setError)) { setOk(done); doc.reload(); }
  };

  if (!id) {
    return (
      <Shell title="Pack" error={error} ok={ok}>
        <ScanField label="Scan a delivery" onCode={open} />
        {list.data?.rows.map((r) => <button key={r.id} type="button" style={cardStyle} onClick={() => { setId(r.id); setOk(""); setPackages([{ kind: "carton", gross_weight_kg: "" }]); }}><strong>{r.ref}</strong> {r.accounts?.name ?? ""}</button>)}
      </Shell>
    );
  }
  const canPack = d?.status === "picked" || d?.status === "packed";
  return (
    <Shell title={d?.ref ?? "Pack"} error={error || doc.error} ok={ok}
      action={<>
        {canPack && <Button variant={d?.status === "picked" ? "primary" : "secondary"} onClick={() => run("pack", { packages }, "Packed")} data-guide="logistics.m.pack.save">Save packing</Button>}
        {d?.status === "packed" && <Button variant="primary" onClick={() => run("ship", {}, "Shipped")}>Ship</Button>}
        <Button variant="quiet" onClick={() => setId("")}>Another delivery</Button>
      </>}>
      {canPack && packages.map((p, i) => (
        <div key={i} style={{ display: "flex", gap: 8 }}>
          <Select aria-label={`Package ${i + 1}`} value={p.kind} onChange={(e) => setPackages(packages.map((x, n) => (n === i ? { ...x, kind: e.target.value } : x)))} style={{ minHeight: 48 }}>
            <option value="carton">Carton</option><option value="pallet">Pallet</option><option value="crate">Crate</option><option value="loose">Loose</option>
          </Select>
          <Input type="number" inputMode="decimal" min={0} step="any" placeholder="Weight kg" aria-label={`Weight of package ${i + 1}`} value={p.gross_weight_kg} onChange={(e) => setPackages(packages.map((x, n) => (n === i ? { ...x, gross_weight_kg: e.target.value } : x)))} style={{ fontSize: 16, minHeight: 48 }} />
        </div>
      ))}
      {canPack && <Button variant="quiet" onClick={() => setPackages([...packages, { kind: "carton", gross_weight_kg: "" }])}>New package</Button>}
      {(d?.packages.length ?? 0) > 0 && <Button href={`/api/logistics/labels?kind=package&ids=${id}`} target="_blank" data-guide="logistics.m.pack.label">Print labels</Button>}
    </Shell>
  );
}
