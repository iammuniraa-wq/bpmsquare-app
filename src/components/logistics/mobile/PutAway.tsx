"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { qty, useLoad } from "../kit";
import ScanField from "./ScanField";
import Shell, { act, cardStyle, lookup, useDeviceWarehouse } from "./Shell";

type Line = { id: string; description: string | null; qty_base: number; qty_putaway_base: number; qty_quality_open_base: number; qty_blocked_base: number; proposed_bin?: string | null; product: { name: string; uom: string | null } | null };
type Receipt = { ref: string; warehouse_id: string; lines: Line[] };

const left = (l: Line) => Math.max(0, l.qty_base - l.qty_putaway_base - l.qty_quality_open_base - l.qty_blocked_base);

export default function MobilePutAway() {
  const [warehouse] = useDeviceWarehouse();
  const [id, setId] = useState("");
  const [bin, setBin] = useState<{ id: string; label: string } | null>(null);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const list = useLoad<{ rows: { id: string; ref: string }[] }>(id ? null : `/api/logistics/receipts?putaway=open${warehouse ? `&warehouse_id=${warehouse}` : ""}`);
  const doc = useLoad<Receipt>(id ? `/api/logistics/receipts/${id}` : null);
  const d = id ? doc.data : null;
  const line = d?.lines.find((l) => l.product && left(l) > 0);

  async function scanBin(code: string) {
    setError("");
    const hit = await lookup(code, d?.warehouse_id ?? null, setError);
    if (!hit) return;
    if (hit.kind !== "bin") return setError("Scan a bin");
    setBin({ id: hit.id, label: hit.label });
    if (line) setAmount(String(left(line)));
  }
  async function confirm() {
    if (!line || !bin) return;
    if (await act(`/api/logistics/receipts/${id}/putaway`, "POST", { lines: [{ line_id: line.id, bin_id: bin.id, qty: Number(amount) }] }, setError)) {
      setOk(`${amount} put into ${bin.label}`);
      setBin(null);
      doc.reload();
    }
  }

  if (!id) {
    return (
      <Shell title="Put away" error={error} ok={ok}>
        {list.data?.rows.length === 0 && <div>Nothing to put away</div>}
        {list.data?.rows.map((r) => <button key={r.id} type="button" style={cardStyle} onClick={() => { setId(r.id); setOk(""); }}><strong>{r.ref}</strong></button>)}
      </Shell>
    );
  }
  return (
    <Shell title={d?.ref ?? "Put away"} error={error || doc.error} ok={ok}
      action={<>{line && bin && <Button variant="primary" onClick={confirm} data-guide="logistics.m.putaway.confirm">Confirm</Button>}<Button variant="quiet" onClick={() => { setId(""); setBin(null); }}>Another receipt</Button></>}>
      {d && !line && <div>Everything is put away</div>}
      {line && (
        <>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{line.product?.name}</div>
          <div>{qty(left(line))} {line.product?.uom}</div>
          {line.proposed_bin && <div style={{ fontSize: 30, fontWeight: 800 }}>{line.proposed_bin}</div>}
          <ScanField label="Scan the bin" onCode={scanBin} />
          {bin && (
            <Field label={`Into ${bin.label}`}><Input type="number" inputMode="decimal" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ fontSize: 22, minHeight: 52 }} /></Field>
          )}
        </>
      )}
    </Shell>
  );
}
