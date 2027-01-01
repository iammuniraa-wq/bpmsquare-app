"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { qty, useLoad } from "../kit";
import SerialInput from "../SerialInput";
import ScanField, { signal } from "./ScanField";
import Shell, { act, cardStyle, lookup, useDeviceWarehouse } from "./Shell";

type Row = { id: string; ref: string; suppliers?: { name: string } | null; purchase_orders?: { ref: string } | null };
type Line = { id: string; description: string | null; qty: number; qty_expected: number | null; uom: string | null; batch_no: string | null; expiry_date: string | null; to_quality: boolean; serials: string[] | null; product: { id: string; name: string; track_batch: boolean; track_serial?: boolean } | null };
type Receipt = { ref: string; status: string; warehouse_id: string; lines: Line[] };

export default function MobileReceive() {
  const [warehouse] = useDeviceWarehouse();
  const [id, setId] = useState("");
  const [lineId, setLineId] = useState("");
  const [entry, setEntry] = useState({ qty: "", batch_no: "", expiry_date: "", serials: "" });
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const w = warehouse ? `&warehouse_id=${warehouse}` : "";
  const drafts = useLoad<{ rows: Row[] }>(id ? null : `/api/logistics/receipts?status=draft${w}`);
  const expected = useLoad<{ rows: Row[] }>(id ? null : `/api/logistics/receipts?status=expected${w}`);
  const doc = useLoad<Receipt>(id ? `/api/logistics/receipts/${id}` : null);
  const d = id ? doc.data : null;
  const line = d?.lines.find((l) => l.id === lineId);
  const name = (l: Line) => l.product?.name ?? l.description ?? "";

  const select = (l: Line) => { setLineId(l.id); setEntry({ qty: String(l.qty), batch_no: l.batch_no ?? "", expiry_date: l.expiry_date ?? "", serials: (l.serials ?? []).join("\n") }); setOk(""); };

  async function open(code: string) {
    setError("");
    const hit = await lookup(code, null, setError);
    if (!hit) return;
    if (hit.kind === "receipt") return setId(hit.id);
    if (hit.kind !== "purchase_order") return setError("Scan a purchase order or a receipt");
    const made = await act(`/api/logistics/receipts/from-po/${hit.id}`, "POST", { warehouse_id: warehouse || null }, setError);
    if (made) setId(String(made.id));
  }
  async function item(code: string) {
    setError("");
    const hit = await lookup(code, d?.warehouse_id ?? null, setError);
    if (!hit) return;
    const found = d?.lines.find((l) => l.product?.id === hit.product_id);
    if (!found) { signal(false); return setError(`${hit.label} is not on this receipt`); }
    select(found);
  }
  async function saveLine() {
    if (!line) return;
    const body = { lines: [{ id: line.id, qty: Number(entry.qty), to_quality: line.to_quality, ...(line.product?.track_batch ? { batch_no: entry.batch_no, expiry_date: entry.expiry_date } : {}), ...(line.product?.track_serial ? { serials: entry.serials } : {}) }] };
    if (await act(`/api/logistics/receipts/${id}`, "PATCH", body, setError)) { setLineId(""); setOk(`${name(line)}: ${entry.qty} saved`); doc.reload(); }
  }
  async function photo(file: File) {
    const form = new FormData();
    form.set("object_type", "goods_receipt");
    form.set("object_id", id);
    form.set("kind", "damage_photo");
    form.set("file", file);
    const r = await fetch("/api/logistics/files", { method: "POST", body: form });
    signal(r.ok);
    if (r.ok) setOk("Photo added");
    else setError((await r.json().catch(() => ({}))).error ?? "Could not add the photo");
  }
  async function post() {
    if (await act(`/api/logistics/receipts/${id}/post`, "POST", {}, setError)) { setOk(`${d?.ref} posted`); setId(""); setLineId(""); }
  }

  if (!id) {
    return (
      <Shell title="Receive" error={error} ok={ok}>
        <ScanField label="Scan the order or receipt" onCode={open} />
        {[...(expected.data?.rows ?? []), ...(drafts.data?.rows ?? [])].map((r) => (
          <button key={r.id} type="button" style={cardStyle} onClick={() => { setId(r.id); setOk(""); }}>
            <strong>{r.ref}</strong> {r.purchase_orders?.ref ?? ""} {r.suppliers?.name ?? ""}
          </button>
        ))}
      </Shell>
    );
  }
  const open_ = d?.status === "draft" || d?.status === "expected";
  return (
    <Shell title={d?.ref ?? "Receive"} error={error || doc.error} ok={ok}
      action={line
        ? <><Button variant="primary" onClick={saveLine}>Save line</Button><Button variant="quiet" onClick={() => setLineId("")}>Back to lines</Button></>
        : <>{open_ && <Button variant="primary" onClick={post} data-guide="logistics.m.receive.post">Post receipt</Button>}<Button variant="quiet" onClick={() => setId("")}>Another receipt</Button></>}>
      {line ? (
        <>
          <div style={{ fontSize: 22, fontWeight: 800 }}>{name(line)}</div>
          <div>Expected {qty(line.qty_expected)} {line.uom}</div>
          <Field label={`Received (${line.uom ?? ""})`}><Input type="number" inputMode="decimal" min={0} step="any" value={entry.qty} onChange={(e) => setEntry({ ...entry, qty: e.target.value })} style={{ fontSize: 22, minHeight: 52 }} /></Field>
          {line.product?.track_batch && (
            <>
              <Field label="Batch"><Input value={entry.batch_no} onChange={(e) => setEntry({ ...entry, batch_no: e.target.value })} /></Field>
              <Field label="Expiry"><Input type="date" value={entry.expiry_date} onChange={(e) => setEntry({ ...entry, expiry_date: e.target.value })} /></Field>
            </>
          )}
          {line.product?.track_serial && <SerialInput name={name(line)} value={entry.serials} onChange={(serials) => setEntry({ ...entry, serials })} />}
          <Field label="Damage photo"><input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" onChange={(e) => e.target.files?.[0] && photo(e.target.files[0])} /></Field>
        </>
      ) : (
        <>
          {open_ && <ScanField label="Scan an item" onCode={item} />}
          {d?.lines.map((l) => (
            <button key={l.id} type="button" style={cardStyle} disabled={!open_} onClick={() => select(l)}>
              <strong>{name(l)}</strong><br />{qty(l.qty)} of {qty(l.qty_expected)} {l.uom}
            </button>
          ))}
        </>
      )}
    </Shell>
  );
}
