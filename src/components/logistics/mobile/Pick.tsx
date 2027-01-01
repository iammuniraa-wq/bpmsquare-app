"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input, Select } from "@/components/ui/Input";
import { qty, useLoad } from "../kit";
import SerialInput from "../SerialInput";
import ScanField, { signal } from "./ScanField";
import Shell, { act, cardStyle, lookup, useDeviceWarehouse } from "./Shell";

type Pick = { id: string; delivery_line_id: string; product_id: string; qty_planned_base: number; status: string; warehouse_bins: { code: string } | null; stock_batches: { batch_no: string } | null };
type Delivery = { ref: string; status: string; warehouse_id: string; lines: { id: string; serials: string[] | null; products: { name: string; uom: string | null; track_serial?: boolean } | null }[]; picks: Pick[] };

export default function MobilePick() {
  const [warehouse] = useDeviceWarehouse();
  const [id, setId] = useState("");
  const [bin, setBin] = useState<{ id: string; label: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const [entry, setEntry] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [serials, setSerials] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const list = useLoad<{ rows: { id: string; ref: string; accounts: { name: string } | null }[] }>(id ? null : `/api/logistics/deliveries?status=released${warehouse ? `&warehouse_id=${warehouse}` : ""}`);
  const doc = useLoad<Delivery>(id ? `/api/logistics/deliveries/${id}` : null);
  const reasons = useLoad<{ lists: Record<string, { id: string | null; label: string }[]> }>("/api/logistics/reasons");
  const d = id ? doc.data : null;
  const row = d?.picks.find((p) => p.status === "open");
  const line = d?.lines.find((l) => l.id === row?.delivery_line_id);
  const item = line?.products;
  const typed = serials ?? (line?.serials ?? []).join("\n");
  const value = entry ?? String(row?.qty_planned_base ?? "");
  const shortReasons = (reasons.data?.lists.short_pick ?? []).filter((r) => r.id);

  const reset = () => { setBin(null); setChecked(false); setEntry(null); setReason(""); setSerials(null); };

  async function scan(code: string) {
    setError("");
    const hit = await lookup(code, d?.warehouse_id ?? null, setError);
    if (!hit || !row) return;
    // Another bin than proposed is allowed: the stock is then taken from there.
    if (hit.kind === "bin") return setBin({ id: hit.id, label: hit.label });
    if (hit.product_id !== row.product_id) { signal(false); return setError(`${hit.label} is not the item to pick`); }
    setChecked(true);
  }
  async function confirm() {
    if (!row) return;
    if (item?.track_serial && !(await act(`/api/logistics/deliveries/${id}`, "PATCH", { serials: { [row.delivery_line_id]: typed } }, setError))) return;
    const picks = [{ pick_id: row.id, qty: Number(value), reason_id: reason || null, ...(bin ? { bin_id: bin.id } : {}) }];
    if (await act(`/api/logistics/deliveries/${id}/pick`, "POST", { picks }, setError)) {
      setOk(`${value} of ${item?.name ?? ""} picked`);
      reset();
      doc.reload();
    }
  }

  if (!id) {
    return (
      <Shell title="Pick" error={error} ok={ok}>
        {list.data?.rows.length === 0 && <div>Nothing to pick</div>}
        {list.data?.rows.map((r) => <button key={r.id} type="button" style={cardStyle} onClick={() => { setId(r.id); setOk(""); }}><strong>{r.ref}</strong> {r.accounts?.name ?? ""}</button>)}
      </Shell>
    );
  }
  return (
    <Shell title={d?.ref ?? "Pick"} error={error || doc.error} ok={ok}
      action={<>{row && <Button variant="primary" onClick={confirm} data-guide="logistics.m.pick.confirm">{Number(value) < Number(row.qty_planned_base) ? "Deliver short" : "Confirm pick"}</Button>}<Button variant="quiet" onClick={() => { setId(""); reset(); }}>Another delivery</Button></>}>
      {d && !row && <div>Picking is finished</div>}
      {row && (
        <>
          <div style={{ fontSize: 34, fontWeight: 800 }}>{bin?.label ?? row.warehouse_bins?.code ?? ""}</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{item?.name}</div>
          <div>{qty(row.qty_planned_base)} {item?.uom}{row.stock_batches ? ` · batch ${row.stock_batches.batch_no}` : ""}{checked ? " · item checked" : ""}</div>
          <ScanField label="Scan bin or item" onCode={scan} />
          {item?.track_serial && <SerialInput name={item.name} value={typed} onChange={setSerials} />}
          <Field label="Picked"><Input type="number" inputMode="decimal" min={0} step="any" value={value} onChange={(e) => setEntry(e.target.value)} style={{ fontSize: 22, minHeight: 52 }} /></Field>
          {Number(value) < Number(row.qty_planned_base) && shortReasons.length > 0 && (
            <Select aria-label="Why short" value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 48 }}>
              <option value="">Why short?</option>
              {shortReasons.map((r) => <option key={r.id} value={r.id as string}>{r.label}</option>)}
            </Select>
          )}
        </>
      )}
    </Shell>
  );
}
