"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { useLoad } from "../kit";
import ScanField from "./ScanField";
import Shell, { act, cardStyle, lookup, useDeviceWarehouse } from "./Shell";

type Line = { id: string; product_id: string; bin_id: string | null; bin_code: string | null; batch: string | null; counted_qty: number | null; product: { name: string; uom: string | null } | null };
type Count = { ref: string; status: string; warehouse_id: string; lines: Line[] };

// The book quantity is never shown here, blind count or not.
export default function MobileCount() {
  const [warehouse] = useDeviceWarehouse();
  const [id, setId] = useState("");
  const [bin, setBin] = useState<{ id: string; label: string } | null>(null);
  const [target, setTarget] = useState<{ line?: Line; product_id: string; name: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const list = useLoad<{ rows: { id: string; ref: string }[] }>(id ? null : `/api/logistics/counts?status=counting${warehouse ? `&warehouse_id=${warehouse}` : ""}`);
  const doc = useLoad<Count>(id ? `/api/logistics/counts/${id}` : null);
  const d = id ? doc.data : null;
  const counted = d?.lines.filter((l) => l.counted_qty !== null).length ?? 0;

  async function scan(code: string) {
    setError("");
    const hit = await lookup(code, d?.warehouse_id ?? null, setError);
    if (!hit) return;
    if (hit.kind === "bin") { setTarget(null); return setBin({ id: hit.id, label: hit.label }); }
    if (!hit.product_id) return setError("Scan a bin or an item");
    const line = d?.lines.find((l) => l.product_id === hit.product_id && (!bin || l.bin_id === bin.id));
    setTarget({ line, product_id: hit.product_id, name: hit.label });
    setAmount(line?.counted_qty != null ? String(line.counted_qty) : "");
  }
  async function save() {
    if (!target || amount === "") return;
    const body = target.line
      ? { counts: [{ line_id: target.line.id, counted_qty: Number(amount) }] }
      : { found: { product_id: target.product_id, bin_id: bin?.id ?? null, counted_qty: Number(amount) } };
    if (await act(`/api/logistics/counts/${id}/lines`, "PATCH", body, setError)) {
      setOk(`${target.name}: ${amount} counted`);
      setTarget(null);
      doc.reload();
    }
  }

  if (!id) {
    return (
      <Shell title="Count" error={error} ok={ok}>
        {list.data?.rows.length === 0 && <div>No count is running</div>}
        {list.data?.rows.map((r) => <button key={r.id} type="button" style={cardStyle} onClick={() => { setId(r.id); setOk(""); }}><strong>{r.ref}</strong></button>)}
      </Shell>
    );
  }
  return (
    <Shell title={d?.ref ?? "Count"} error={error || doc.error} ok={ok}
      action={<>{target && <Button variant="primary" onClick={save} data-guide="logistics.m.count.save">{target.line ? "Save" : "Add item not on the list"}</Button>}<Button variant="quiet" onClick={() => { setId(""); setBin(null); setTarget(null); }}>Another count</Button></>}>
      <div>{counted} of {d?.lines.length ?? 0} lines counted</div>
      {bin && <div style={{ fontSize: 30, fontWeight: 800 }}>{bin.label}</div>}
      <ScanField label="Scan bin or item" onCode={scan} />
      {target ? (
        <>
          <div style={{ fontSize: 22, fontWeight: 700 }}>{target.name}</div>
          <Field label="Counted"><Input type="number" inputMode="decimal" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ fontSize: 22, minHeight: 52 }} /></Field>
        </>
      ) : d?.lines.filter((l) => !bin || l.bin_id === bin.id).map((l) => (
        <button key={l.id} type="button" style={cardStyle} onClick={() => { setTarget({ line: l, product_id: l.product_id, name: l.product?.name ?? "" }); setAmount(l.counted_qty != null ? String(l.counted_qty) : ""); }}>
          <strong>{l.product?.name}</strong> {l.bin_code ?? ""} {l.batch ?? ""}<br />{l.counted_qty == null ? "Not counted" : `${l.counted_qty} ${l.product?.uom ?? ""}`}
        </button>
      ))}
    </Shell>
  );
}
