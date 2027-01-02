"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { Input, Select } from "@/components/ui/Input";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, RECEIPT_KIND_LABEL, type ReceiptKind, type ReceiptStatus } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { useBins, useWarehouses } from "./useWarehouse";
import SerialInput from "./SerialInput";
import RecordFiles from "./RecordFiles";
import ReturnPanel from "./ReturnPanel";
import { DataList, ErrorLine, day, qty, send, useLoad } from "./kit";

type Line = {
  id: string; description: string | null; qty: number; qty_expected: number | null; uom: string | null; batch_no: string | null; expiry_date: string | null;
  to_quality: boolean; qty_base: number; qty_putaway_base: number; qty_quality_open_base: number; qty_blocked_base: number;
  serials: string[] | null; no_price?: boolean; product: { name: string; uom: string | null; track_batch: boolean; track_serial?: boolean } | null;
};
type Receipt = {
  ref: string; kind: ReceiptKind; status: ReceiptStatus; putaway_status: string; quality_status: string; warehouse_id: string; received_date: string | null;
  supplier_delivery_note: string | null; supplier_name: string | null; purchase_order: { id: string; ref: string } | null; controller: boolean; delivery_id: string | null;
  custom_data: Record<string, unknown> | null; lines: Line[];
};

const TABS = ["lines", "putaway", "quality"] as const;

export default function ReceiptDetail({ id }: { id: string }) {
  const doc = useLoad<Receipt>(`/api/logistics/receipts/${id}`);
  const setup = useWarehouses();
  const [tab, setTab] = useUrlTab(TABS);
  const [edit, setEdit] = useState<Record<string, { qty: string; batch_no: string; expiry_date: string; to_quality: boolean; serials?: string }>>({});
  const [head, setHead] = useState({ received_date: "", supplier_delivery_note: "", warehouse_id: "" });
  const [moves, setMoves] = useState<Record<string, { bin_id: string; qty: string }>>({});
  const [decide, setDecide] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const d = doc.data;
  const warehouse = setup?.warehouses.find((w) => w.id === d?.warehouse_id);
  const bins = useBins(warehouse)?.filter((b) => b.id !== warehouse?.receiving_bin_id);

  useEffect(() => {
    if (!doc.data) return;
    const r = doc.data;
    setHead({ received_date: r.received_date ?? "", supplier_delivery_note: r.supplier_delivery_note ?? "", warehouse_id: r.warehouse_id });
    setEdit(Object.fromEntries(r.lines.map((l) => [l.id, { qty: String(l.qty), batch_no: l.batch_no ?? "", expiry_date: l.expiry_date ?? "", to_quality: l.to_quality, ...(l.product?.track_serial ? { serials: (l.serials ?? []).join("\n") } : {}) }])));
    setMoves({});
    setDecide({});
  }, [doc.data]);

  if (!d) return <ErrorLine text={doc.error} />;
  const open = d.status === "draft" || d.status === "expected";
  const name = (l: Line) => l.product?.name ?? l.description ?? "";
  const putable = (l: Line) => Math.max(0, l.qty_base - l.qty_putaway_base - l.qty_quality_open_base - l.qty_blocked_base);
  const toPutaway = d.lines.filter((l) => l.product && putable(l) > 0);
  const held = d.lines.filter((l) => l.qty_quality_open_base > 0);
  const unpriced = d.lines.filter((l) => l.no_price && l.qty > 0).length;

  async function run(key: string, url: string, method: "POST" | "PATCH", body: unknown) {
    setBusy(key);
    setError("");
    const r = await send(url, method, body);
    setBusy("");
    if (!r.ok) { setError(r.error); return false; }
    doc.reload();
    return true;
  }
  const save = () => run("save", `/api/logistics/receipts/${id}`, "PATCH", {
    ...head, lines: d.lines.map((l) => ({ id: l.id, ...edit[l.id], qty: Number(edit[l.id]?.qty ?? l.qty) })),
  });
  async function post(override = false) {
    if (await save()) await run("post", `/api/logistics/receipts/${id}/post`, "POST", { override });
  }
  const decision = (action: "accept" | "block") => run(action, `/api/logistics/receipts/${id}/quality`, "POST", {
    lines: held.map((l) => ({ line_id: l.id, action, qty: Number(decide[l.id] ?? l.qty_quality_open_base) })),
  });

  const steps = [
    { label: "Received", done: d.status === "posted" },
    ...(d.quality_status !== "none" ? [{ label: "Quality", done: d.quality_status === "decided" }] : []),
    ...(d.putaway_status !== "none" ? [{ label: "Put away", done: d.putaway_status === "done" }] : []),
  ];
  const tabs = [{ id: "lines" as const, label: "Lines" }, ...(d.putaway_status !== "none" ? [{ id: "putaway" as const, label: "Put away" }] : []), ...(d.quality_status !== "none" ? [{ id: "quality" as const, label: "Quality" }] : [])];
  const shown = tabs.some((t) => t.id === tab) ? tab : "lines";

  return (
    <div>
      <TabTitle title={d.ref} />
      <PageHeader title={d.ref} badge={<StatusPill label={DOC_STATUS_LABEL[d.status]} tone={DOC_STATUS_TONE[d.status]} />}
        action={<Button variant="quiet" href={ROUTES.logisticsReceipts}>All receipts</Button>} />
      <Card>
        <div style={{ fontSize: 14, fontWeight: 700 }}>
          {RECEIPT_KIND_LABEL[d.kind]}{d.supplier_name ? ` · ${d.supplier_name}` : ""} · {warehouse?.code}
          {d.purchase_order && <> · <Link href={ROUTES.purchaseOrder(d.purchase_order.id)} style={{ color: "var(--accent)" }}>{d.purchase_order.ref}</Link></>}
          {d.delivery_id && <> · <Link href={ROUTES.logisticsDelivery(d.delivery_id)} style={{ color: "var(--accent)" }}>Delivery returned</Link></>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${steps.length}, 1fr)`, gap: 4, marginTop: 10 }} aria-label="Progress">
          {steps.map((s) => (
            <div key={s.label}>
              <div style={{ height: 8, borderRadius: 4, background: s.done ? "var(--accent)" : "var(--line)" }} />
              <div style={{ fontSize: 11.5, marginTop: 4 }}>{s.label}</div>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 13, marginTop: 8 }}>
          {d.lines.filter((l) => l.qty > 0).length} of {d.lines.length} lines{d.received_date ? ` · ${day(d.received_date)}` : ""}
        </div>
      </Card>

      <div style={{ marginTop: 12 }}><Tabs label="Receipt" value={shown} onChange={setTab} tabs={tabs} /></div>

      {shown === "lines" && (
        <Card style={{ marginTop: 12 }}>
          {open && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Field label="Warehouse">
                <Select value={head.warehouse_id} onChange={(e) => setHead({ ...head, warehouse_id: e.target.value })}>
                  {(setup?.warehouses ?? []).filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
                </Select>
              </Field>
              <Field label="Received on"><Input type="date" value={head.received_date} onChange={(e) => setHead({ ...head, received_date: e.target.value })} /></Field>
              <Field label="Supplier note number"><Input value={head.supplier_delivery_note} onChange={(e) => setHead({ ...head, supplier_delivery_note: e.target.value })} maxLength={100} /></Field>
            </div>
          )}
          {unpriced > 0 && (
            <div role="alert" data-guide="logistics.receipt.no_price" style={{ margin: "4px 0 10px", padding: "8px 12px", borderRadius: 8, fontSize: 13, background: "var(--amberbg)", color: "var(--amberink)", border: "1px solid var(--amberink)" }}>
              {unpriced === 1 ? "1 line has" : `${unpriced} lines have`} no price on the order: valued at current average cost.
            </div>
          )}
          <DataList<Line>
            rows={d.lines}
            rowKey={(l) => l.id}
            cols={[
              { label: "Item", cell: (l) => <>{name(l)}{!l.product && <div style={{ fontSize: 11.5, opacity: 0.7 }}>Not a stock item</div>}{l.no_price && <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--amberink)" }}>No price on the order: valued at current average cost</div>}</> },
              { label: "Expected", right: true, cell: (l) => (l.qty_expected == null ? "—" : `${qty(l.qty_expected)} ${l.uom ?? ""}`) },
              { label: "Received", right: true, cell: (l) => open
                ? <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Received ${name(l)}`} value={edit[l.id]?.qty ?? ""} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], qty: e.target.value } })} style={{ width: 100 }} />
                : `${qty(l.qty)} ${l.uom ?? ""}` },
              { label: "Batch", cell: (l) => !l.product?.track_batch ? "—" : open ? (
                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                  <Input aria-label={`Batch ${name(l)}`} placeholder="Batch" value={edit[l.id]?.batch_no ?? ""} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], batch_no: e.target.value } })} style={{ width: 110 }} />
                  <Input type="date" aria-label={`Expiry ${name(l)}`} value={edit[l.id]?.expiry_date ?? ""} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], expiry_date: e.target.value } })} />
                </span>
              ) : l.batch_no ?? "—" },
              ...(d.lines.some((l) => l.product?.track_serial) ? [{ label: "Serials", cell: (l: Line) => !l.product?.track_serial ? "—" : open
                ? <SerialInput name={name(l)} value={edit[l.id]?.serials ?? ""} onChange={(serials) => setEdit({ ...edit, [l.id]: { ...edit[l.id], serials } })} />
                : (l.serials ?? []).join(", ") }] : []),
              ...(open ? [{ label: "Hold for quality", cell: (l: Line) => l.product ? (
                <input type="checkbox" style={{ width: 20, height: 20 }} aria-label={`Hold ${name(l)}`} checked={edit[l.id]?.to_quality ?? false} onChange={(e) => setEdit({ ...edit, [l.id]: { ...edit[l.id], to_quality: e.target.checked } })} />
              ) : "—" }] : []),
            ]}
          />
        </Card>
      )}

      {shown === "putaway" && (
        <Card style={{ marginTop: 12 }}>
          <DataList<Line>
            rows={toPutaway}
            rowKey={(l) => l.id}
            empty={<div style={{ fontSize: 13 }}>{d.putaway_status === "done" ? "Everything is put away." : "Nothing to put away yet."}</div>}
            cols={[
              { label: "Item", cell: (l) => name(l) },
              { label: "To put away", right: true, cell: (l) => `${qty(putable(l))} ${l.product?.uom ?? ""}` },
              { label: "Bin", cell: (l) => (
                <Select aria-label={`Bin for ${name(l)}`} value={moves[l.id]?.bin_id ?? ""} onChange={(e) => setMoves({ ...moves, [l.id]: { bin_id: e.target.value, qty: moves[l.id]?.qty ?? String(putable(l)) } })}>
                  <option value="">—</option>
                  {(bins ?? []).map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </Select>
              ) },
              { label: "Quantity", right: true, cell: (l) => (
                <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Quantity for ${name(l)}`} value={moves[l.id]?.qty ?? ""} onChange={(e) => setMoves({ ...moves, [l.id]: { bin_id: moves[l.id]?.bin_id ?? "", qty: e.target.value } })} style={{ width: 100 }} />
              ) },
            ]}
          />
          {toPutaway.length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <Button variant="primary" loading={busy === "putaway"} data-guide="logistics.putaway"
                onClick={() => run("putaway", `/api/logistics/receipts/${id}/putaway`, "POST", { lines: Object.entries(moves).filter(([, m]) => m.bin_id && Number(m.qty) > 0).map(([line_id, m]) => ({ line_id, bin_id: m.bin_id, qty: Number(m.qty) })) })}>
                Put away
              </Button>
            </div>
          )}
        </Card>
      )}

      {shown === "quality" && (
        <Card style={{ marginTop: 12 }}>
          <DataList<Line>
            rows={held}
            rowKey={(l) => l.id}
            empty={<div style={{ fontSize: 13 }}>Nothing is on hold.</div>}
            cols={[
              { label: "Item", cell: (l) => name(l) },
              { label: "On hold", right: true, cell: (l) => `${qty(l.qty_quality_open_base)} ${l.product?.uom ?? ""}` },
              { label: "Decide", right: true, cell: (l) => <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Quantity of ${name(l)}`} value={decide[l.id] ?? String(l.qty_quality_open_base)} onChange={(e) => setDecide({ ...decide, [l.id]: e.target.value })} style={{ width: 100 }} /> },
            ]}
          />
          {held.length > 0 && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
              <Button variant="quiet" loading={busy === "block"} onClick={() => decision("block")}>Block</Button>
              <Button variant="primary" loading={busy === "accept"} onClick={() => decision("accept")} data-guide="logistics.quality.accept">Accept</Button>
            </div>
          )}
        </Card>
      )}

      <CustomFieldsSection objectType="goods_receipt" recordId={id} customData={d.custom_data} patchUrl={`/api/logistics/receipts/${id}`} />
      <RecordFiles objectType="goods_receipt" objectId={id} />
      {d.status === "posted" && d.kind !== "customer_return" && (
        <ReturnPanel url={`/api/logistics/receipts/${id}/return`} label="Return to supplier" target={ROUTES.logisticsDelivery} names={Object.fromEntries(d.lines.map((l) => [l.id, name(l)]))} />
      )}
      <ErrorLine text={error} />
      {d.status === "posted" && d.controller && (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12, flexWrap: "wrap" }}>
          <Input aria-label="Reason for reversing" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} style={{ maxWidth: 260 }} />
          <Button variant="quiet" loading={busy === "reverse"} onClick={() => run("reverse", `/api/logistics/receipts/${id}/reverse`, "POST", { note: reason })}>Reverse</Button>
        </div>
      )}
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        <Button href={`/api/logistics/receipts/${id}/pdf`} target="_blank" data-guide="logistics.receipt.pdf">Receipt note</Button>
        {open && <Button variant="quiet" loading={busy === "cancel"} onClick={() => run("cancel", `/api/logistics/receipts/${id}/cancel`, "POST", {})}>Cancel receipt</Button>}
        {open && <Button loading={busy === "save"} onClick={save}>Save</Button>}
        {open && d.controller && <Button variant="quiet" loading={busy === "post"} onClick={() => post(true)}>Post above order quantity</Button>}
        {open && <Button variant="primary" loading={busy === "post"} onClick={() => post()} data-guide="logistics.receipt.post">Post receipt</Button>}
      </div>
    </div>
  );
}
