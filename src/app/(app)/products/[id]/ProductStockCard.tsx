"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { LG_TIPS } from "@/lib/logistics/tips";
import type { Product } from "@/lib/types";
import { DataList, ErrorLine, day, qty, send, useLoad } from "@/components/logistics/kit";
import { useWarehouses } from "@/components/logistics/useWarehouse";
import { movementLabel } from "@/lib/logistics/movementTypes";

const SWITCHES = [
  ["stock_managed", "Kept in stock", undefined],
  ["track_batch", "Batch tracked", LG_TIPS.batch],
  ["track_expiry", "Expiry tracked", undefined],
  ["track_serial", "Serial numbers", LG_TIPS.serials],
] as const;

type Level = { warehouse_id: string; warehouse_code: string; on_hand: number; reserved: number; in_picking: number; available: number };
type Move = { id: string; movement_type: string; is_reversal: boolean; direction: number; qty: number; stock_documents: { ref: string; posting_date: string } | null };
type Unit = { uom: string; factor: number | string; barcode: string | null };

export default function ProductStockCard({ product, canEdit }: { product: Product; canEdit: boolean }) {
  const [v, setV] = useState({
    stock_managed: product.stock_managed === true, track_batch: product.track_batch === true, track_expiry: product.track_expiry === true, track_serial: product.track_serial === true,
    barcode: product.barcode ?? "", reorder_level: product.reorder_level ?? "", default_warehouse_id: product.default_warehouse_id ?? "",
    weight_kg: product.weight_kg ?? "",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const setup = useWarehouses();
  const stock = useLoad<{ levels: Level[]; movements: Move[]; avg_cost: number | null }>(product.stock_managed ? `/api/logistics/stock?product_id=${product.id}` : null);
  const units = useLoad<{ rows: Unit[] }>(`/api/logistics/products/${product.id}/uoms`);
  const [edited, setEdited] = useState<Unit[] | null>(null);
  const rows = edited ?? units.data?.rows ?? [];

  async function save() {
    setError(""); setMessage("");
    const r = await send(`/api/products/${product.id}`, "PATCH", v);
    if (!r.ok) return setError(r.error);
    if (edited) {
      const u = await send(`/api/logistics/products/${product.id}/uoms`, "PUT", { rows: edited.filter((x) => x.uom.trim()) });
      if (!u.ok) return setError(u.error);
    }
    setMessage("Saved");
  }
  const unit = (i: number, patch: Partial<Unit>) => setEdited(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div className="bpm-tap">
      {product.stock_managed && (
        <Card title="Stock" info={LG_TIPS.available} action={stock.data?.avg_cost != null ? <span style={{ fontSize: 12.5 }}>Average cost {qty(stock.data.avg_cost)}</span> : undefined}>
          <DataList<Level>
            rows={stock.data?.levels ?? []}
            rowKey={(r) => r.warehouse_id}
            empty={<div style={{ fontSize: 13 }}>Nothing on hand</div>}
            cols={[
              { label: "Warehouse", cell: (r) => r.warehouse_code },
              { label: "On hand", right: true, cell: (r) => `${qty(r.on_hand)} ${product.uom ?? ""}` },
              { label: "Reserved", right: true, cell: (r) => qty(r.reserved + r.in_picking) },
              { label: "Available", right: true, cell: (r) => qty(r.available) },
            ]}
          />
          {(stock.data?.movements.length ?? 0) > 0 && (
            <div style={{ marginTop: 12 }}>
              <div className="bpm-t-label">Last movements</div>
              {stock.data!.movements.map((m) => (
                <div key={m.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "4px 0" }}>
                  <span>{m.stock_documents?.ref} · {movementLabel(m.movement_type, m.is_reversal)} · {day(m.stock_documents?.posting_date)}</span>
                  <span>{m.direction < 0 ? "−" : "+"}{qty(m.qty)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
      <Card title="Stock keeping" style={{ marginTop: 12 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>
          {SWITCHES.map(([key, label, tip]) => (
            <Field key={key} label={label} info={tip} guide={`product.stock.${key}`}>
              <input type="checkbox" style={{ width: 20, height: 20 }} disabled={!canEdit} checked={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.checked })} />
            </Field>
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", columnGap: 12 }}>
          <Field label="Barcode" info={LG_TIPS.barcode}><Input disabled={!canEdit} value={v.barcode} onChange={(e) => setV({ ...v, barcode: e.target.value })} /></Field>
          <Field label="Reorder level"><Input disabled={!canEdit} type="number" min={0} step="any" value={v.reorder_level} onChange={(e) => setV({ ...v, reorder_level: e.target.value })} /></Field>
          <Field label="Weight (kg)"><Input disabled={!canEdit} type="number" min={0} step="any" value={v.weight_kg} onChange={(e) => setV({ ...v, weight_kg: e.target.value })} /></Field>
          <Field label="Default warehouse">
            <Select disabled={!canEdit} value={v.default_warehouse_id} onChange={(e) => setV({ ...v, default_warehouse_id: e.target.value })}>
              <option value="">—</option>
              {setup?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
        </div>
        <div className="bpm-t-label">Other units (in {product.uom || "base units"})</div>
        {rows.map((u, i) => (
          <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <Input disabled={!canEdit} aria-label="Unit" placeholder="Unit, e.g. box" value={u.uom} onChange={(e) => unit(i, { uom: e.target.value })} style={{ flex: "1 1 100px" }} />
            <Input disabled={!canEdit} aria-label="Holds how many base units" title={LG_TIPS.factor} placeholder="Holds" type="number" min={0} step="any" value={u.factor} onChange={(e) => unit(i, { factor: e.target.value })} style={{ flex: "0 1 100px" }} />
            <Input disabled={!canEdit} aria-label="Barcode of this unit" placeholder="Barcode" value={u.barcode ?? ""} onChange={(e) => unit(i, { barcode: e.target.value })} style={{ flex: "1 1 120px" }} />
            {canEdit && <Button size="sm" variant="quiet" onClick={() => setEdited(rows.filter((_, j) => j !== i))}>Remove</Button>}
          </div>
        ))}
        {canEdit && <Button size="sm" variant="quiet" onClick={() => setEdited([...rows, { uom: "", factor: "", barcode: "" }])}>Add unit</Button>}
        <ErrorLine text={error} />
        {canEdit && (
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, alignItems: "center", marginTop: 10 }}>
            {message && <span role="status" style={{ fontSize: 12.5 }}>{message}</span>}
            {product.stock_managed && <Button variant="quiet" href={`/api/logistics/labels?kind=item&ids=${product.id}`} target="_blank" data-guide="product.stock.label">Print label</Button>}
            <Button variant="primary" onClick={save} data-guide="product.stock.save">Save</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
