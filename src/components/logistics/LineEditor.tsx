"use client";

import { Input, Select } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import { LG_TIPS } from "@/lib/logistics/tips";
import { c } from "@/lib/theme";
import SerialInput from "./SerialInput";
import ItemPicker, { type PickedItem } from "./ItemPicker";

export type EditLine = {
  key: string; product_id: string; name: string; uom: string; units: string[]; track_batch: boolean; track_serial?: boolean; serials?: string;
  qty: string; bin_id: string; to_bin_id: string; batch_id: string; batch_no: string; expiry_date: string; unit_cost: string; reason_id: string;
};

export type Option = { id: string; label: string };

let n = 0;
export const lineFromItem = (p: PickedItem): EditLine => ({
  key: `new-${n++}`, product_id: p.id, name: p.name, uom: p.uom ?? "Nos", units: [p.uom ?? "Nos", ...p.units], track_batch: p.track_batch, track_serial: p.track_serial,
  qty: "", bin_id: "", to_bin_id: "", batch_id: "", batch_no: "", expiry_date: "", unit_cost: "", reason_id: "",
});

export const lineBody = (l: EditLine) => ({
  product_id: l.product_id, qty: Number(l.qty), uom: l.uom, bin_id: l.bin_id || null, to_bin_id: l.to_bin_id || null,
  batch_id: l.batch_id || null, batch_no: l.batch_no || null, expiry_date: l.expiry_date || null,
  unit_cost: l.unit_cost === "" ? null : Number(l.unit_cost), reason_id: l.reason_id || null, serials: l.serials ?? "",
});

/** The lines of a draft. Which columns appear depends on the document: bins only where the warehouse has them. */
export default function LineEditor({ lines, onChange, bins, toBins, reasons, receiving }: {
  lines: EditLine[]; onChange: (lines: EditLine[]) => void; bins?: Option[]; toBins?: Option[]; reasons?: Option[]; receiving?: boolean;
}) {
  const set = (key: string, patch: Partial<EditLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const select = (l: EditLine, field: "bin_id" | "to_bin_id" | "reason_id", label: string, options: Option[]) => (
    <label style={{ flex: "1 1 130px", fontSize: 11.5, color: c.hint }}>
      {label}
      <Select value={l[field]} onChange={(e) => set(l.key, { [field]: e.target.value })}>
        <option value="">—</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </Select>
    </label>
  );
  const input = (l: EditLine, field: "qty" | "batch_no" | "expiry_date" | "unit_cost", label: React.ReactNode, type: string) => (
    <label style={{ flex: "1 1 100px", fontSize: 11.5, color: c.hint }}>
      {label}
      <Input type={type} inputMode={type === "number" ? "decimal" : undefined} min={type === "number" ? 0 : undefined} step="any"
        value={l[field]} onChange={(e) => set(l.key, { [field]: e.target.value })} />
    </label>
  );
  return (
    <div className="bpm-tap">
      {lines.map((l) => (
        <div key={l.key} style={{ borderBottom: "1px solid var(--line)", padding: "10px 0" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
            <strong style={{ fontSize: 13 }}>{l.name}</strong>
            <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-sm" onClick={() => onChange(lines.filter((x) => x.key !== l.key))}>Remove</button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
            {input(l, "qty", "Quantity", "number")}
            <label style={{ flex: "0 1 100px", fontSize: 11.5, color: c.hint }}>
              Unit
              <Select value={l.uom} onChange={(e) => set(l.key, { uom: e.target.value })}>
                {[...new Set([l.uom, ...l.units])].map((u) => <option key={u} value={u}>{u}</option>)}
              </Select>
            </label>
            {bins && select(l, "bin_id", toBins ? "From bin" : "Bin", bins)}
            {toBins && select(l, "to_bin_id", "To bin", toBins)}
            {l.track_batch && input(l, "batch_no", <span>Batch <InfoTip label="Batch">{LG_TIPS.batch}</InfoTip></span>, "text")}
            {receiving && l.track_batch && input(l, "expiry_date", "Expiry", "date")}
            {receiving && input(l, "unit_cost", "Cost per unit", "number")}
            {reasons && select(l, "reason_id", "Reason", reasons)}
            {l.track_serial && <SerialInput name={l.name} value={l.serials ?? ""} onChange={(serials) => set(l.key, { serials })} />}
          </div>
        </div>
      ))}
      <ItemPicker onPick={(p) => onChange([...lines, lineFromItem(p)])} />
    </div>
  );
}
