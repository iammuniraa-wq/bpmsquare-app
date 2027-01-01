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
import { Input, Select, Textarea } from "@/components/ui/Input";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import ProofOfDelivery from "./ProofOfDelivery";
import SerialInput from "./SerialInput";
import RecordFiles from "./RecordFiles";
import ReturnPanel from "./ReturnPanel";
import { DataList, ErrorLine, day, qty, send, useLoad } from "./kit";

type Line = { id: string; description: string | null; qty: number; uom: string | null; qty_base: number; serials: string[] | null; products: { name: string; sku: string | null; uom: string | null; track_serial?: boolean } | null };
type Pick = { id: string; delivery_line_id: string; qty_planned_base: number; qty_picked_base: number | null; status: string; warehouse_bins: { code: string } | null; stock_batches: { batch_no: string } | null };
type Package = { id: string; package_no: number; kind: string; gross_weight_kg: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null };
type Delivery = {
  ref: string; kind: string; status: string; supplier_name: string | null; tracking_link: string | null; controller: boolean; planned_date: string | null; shipped_at: string | null; note: string | null;
  carrier_id: string | null; tracking_no: string | null; vehicle_no: string | null; driver_name: string | null; driver_phone: string | null; pod_name: string | null;
  account: { id: string; name: string } | null; sales_order: { id: string; ref: string } | null; invoices: { id: string; ref: string }[];
  carriers: { id: string; name: string }[]; lines: Line[]; picks: Pick[]; packages: Package[]; custom_data: Record<string, unknown> | null;
  steps: { pick: boolean; pack: boolean; invoice: boolean };
};

const TABS = ["items", "pick", "pack", "transport"] as const;
const KINDS = ["carton", "pallet", "crate", "loose"];
type Pkg = { kind: string; gross_weight_kg: string; length_cm: string; width_cm: string; height_cm: string };
const emptyPkg: Pkg = { kind: "carton", gross_weight_kg: "", length_cm: "", width_cm: "", height_cm: "" };

export default function DeliveryDetail({ id }: { id: string }) {
  const base = `/api/logistics/deliveries/${id}`;
  const doc = useLoad<Delivery>(base);
  const reasons = useLoad<{ lists: Record<string, { id: string | null; label: string }[]> }>("/api/logistics/reasons");
  const [tab, setTab] = useUrlTab(TABS);
  const [wanted, setWanted] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Record<string, { qty: string; reason_id: string }>>({});
  const [packages, setPackages] = useState<Pkg[]>([emptyPkg]);
  const [transport, setTransport] = useState({ carrier_id: "", tracking_no: "", vehicle_no: "", driver_name: "", driver_phone: "", planned_date: "", note: "" });
  const [serials, setSerials] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [short, setShort] = useState<{ line_id: string; name: string; short: number }[]>([]);
  const d = doc.data;

  useEffect(() => {
    if (!doc.data) return;
    const r = doc.data;
    setWanted(Object.fromEntries(r.lines.map((l) => [l.id, String(l.qty)])));
    setPicked({});
    setSerials(Object.fromEntries(r.lines.filter((l) => l.products?.track_serial).map((l) => [l.id, (l.serials ?? []).join("\n")])));
    setPackages(r.packages.length ? r.packages.map((p) => ({ kind: p.kind, gross_weight_kg: String(p.gross_weight_kg ?? ""), length_cm: String(p.length_cm ?? ""), width_cm: String(p.width_cm ?? ""), height_cm: String(p.height_cm ?? "") })) : [emptyPkg]);
    setTransport({ carrier_id: r.carrier_id ?? "", tracking_no: r.tracking_no ?? "", vehicle_no: r.vehicle_no ?? "", driver_name: r.driver_name ?? "", driver_phone: r.driver_phone ?? "", planned_date: r.planned_date ?? "", note: r.note ?? "" });
  }, [doc.data]);

  if (!d) return <ErrorLine text={doc.error} />;
  const draft = d.status === "draft";
  const gone = d.status === "shipped" || d.status === "delivered";
  const open = !gone && d.status !== "cancelled";
  const shortReasons = (reasons.data?.lists.short_pick ?? []).filter((r) => r.id);
  const lineName = (lineId: string) => d.lines.find((l) => l.id === lineId)?.products?.name ?? "";
  const unit = (lineId: string) => d.lines.find((l) => l.id === lineId)?.products?.uom ?? "";
  const openPicks = d.picks.filter((p) => p.status === "open");

  async function run(key: string, url: string, method: "POST" | "PATCH", body: unknown) {
    setBusy(key);
    setError("");
    setSent("");
    const r = await send(url, method, body);
    setBusy("");
    if (!r.ok) {
      setError(r.error);
      setShort((r.data?.shortfalls as typeof short | undefined) ?? []);
      return null;
    }
    setShort([]);
    doc.reload();
    return r.data;
  }
  async function whatsapp() {
    setBusy("share");
    setError("");
    const r = await fetch(`${base}/share`).then((x) => x.json()).catch(() => null);
    setBusy("");
    if (!r?.whatsapp_url) return setError(r?.error ?? "This customer has no phone number");
    window.open(r.whatsapp_url, "_blank", "noopener");
  }
  const act = (action: string, body: unknown = {}) => run(action, `${base}/${action}`, "POST", body);
  const save = () => run("save", base, "PATCH", { ...transport, ...(Object.keys(serials).length ? { serials } : {}), ...(draft ? { lines: d.lines.map((l) => ({ id: l.id, qty: Number(wanted[l.id] ?? l.qty) })) } : {}) });
  async function release(partial = false) {
    if (await save()) await act("release", { allow_partial: partial });
  }
  const canShip = open && (d.status === "packed" || (!d.steps.pack && (d.status === "picked" || (!d.steps.pick && (d.status === "draft" || d.status === "released")))));

  const steps = [
    ...(d.steps.pick ? [{ label: "Released", done: !draft && d.status !== "cancelled" }, { label: "Picked", done: ["picked", "packed", "shipped", "delivered"].includes(d.status) }] : []),
    ...(d.steps.pack ? [{ label: "Packed", done: ["packed", "shipped", "delivered"].includes(d.status) }] : []),
    { label: "Shipped", done: gone },
    ...(d.steps.invoice ? [{ label: "Invoiced", done: d.invoices.length > 0 }] : []),
  ];
  const tabs = [
    { id: "items" as const, label: "Items" },
    ...(d.picks.length ? [{ id: "pick" as const, label: "Pick" }] : []),
    ...(d.steps.pack && ["picked", "packed", "shipped", "delivered"].includes(d.status) ? [{ id: "pack" as const, label: "Pack" }] : []),
    { id: "transport" as const, label: "Transport" },
  ];
  const shown = tabs.some((t) => t.id === tab) ? tab : "items";

  return (
    <div>
      <TabTitle title={d.ref} />
      <PageHeader title={d.ref} badge={<StatusPill label={DOC_STATUS_LABEL[d.status]} tone={DOC_STATUS_TONE[d.status]} />}
        action={<Button variant="quiet" href={ROUTES.logisticsDeliveries}>All deliveries</Button>} />
      <Card>
        <div style={{ fontSize: 14, fontWeight: 700 }}>
          {d.account && <Link href={ROUTES.account(d.account.id)} style={{ color: "var(--accent)" }}>{d.account.name}</Link>}
          {d.supplier_name && <>Return to {d.supplier_name}</>}
          {d.sales_order && <> · <Link href={ROUTES.salesOrder(d.sales_order.id)} style={{ color: "var(--accent)" }}>{d.sales_order.ref}</Link></>}
          {d.invoices.map((i) => <span key={i.id}> · <Link href={ROUTES.invoice(i.id)} style={{ color: "var(--accent)" }}>{i.ref}</Link></span>)}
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
          {d.tracking_link && <><a href={d.tracking_link} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>Track shipment</a> · </>}
          {d.lines.length} {d.lines.length === 1 ? "line" : "lines"}{d.shipped_at ? ` · shipped ${day(d.shipped_at)}` : d.planned_date ? ` · planned ${day(d.planned_date)}` : ""}{d.pod_name ? ` · received by ${d.pod_name}` : ""}
        </div>
      </Card>

      <div style={{ marginTop: 12 }}><Tabs label="Delivery" value={shown} onChange={setTab} tabs={tabs} /></div>

      {shown === "items" && (
        <Card style={{ marginTop: 12 }}>
          <DataList<Line>
            rows={d.lines}
            rowKey={(l) => l.id}
            cols={[
              { label: "Item", cell: (l) => l.products?.name ?? l.description ?? "" },
              { label: "SKU", cell: (l) => l.products?.sku ?? "—" },
              { label: "Quantity", right: true, cell: (l) => draft
                ? <><Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Quantity of ${l.products?.name ?? ""}`} value={wanted[l.id] ?? ""} onChange={(e) => setWanted({ ...wanted, [l.id]: e.target.value })} style={{ width: 100 }} /> {l.uom}</>
                : `${qty(l.qty)} ${l.uom ?? ""}` },
              ...(d.lines.some((x) => x.products?.track_serial) ? [{ label: "Serials", cell: (l: Line) => !l.products?.track_serial ? "—" : open
                ? <SerialInput name={l.products.name} value={serials[l.id] ?? ""} onChange={(v) => setSerials({ ...serials, [l.id]: v })} />
                : (l.serials ?? []).join(", ") }] : []),
            ]}
          />
          {open && Object.keys(serials).length > 0 && <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}><Button loading={busy === "save"} onClick={save}>Save</Button></div>}
        </Card>
      )}

      {shown === "pick" && (
        <Card style={{ marginTop: 12 }}>
          <DataList<Pick>
            rows={d.picks}
            rowKey={(p) => p.id}
            cols={[
              { label: "Bin", cell: (p) => p.warehouse_bins?.code ?? "—" },
              { label: "Item", cell: (p) => lineName(p.delivery_line_id) },
              { label: "Batch", cell: (p) => p.stock_batches?.batch_no ?? "—" },
              { label: "To pick", right: true, cell: (p) => `${qty(p.qty_planned_base)} ${unit(p.delivery_line_id)}` },
              { label: "Picked", right: true, cell: (p) => {
                if (p.status !== "open" || d.status !== "released") return p.qty_picked_base == null ? "—" : qty(p.qty_picked_base);
                const value = picked[p.id]?.qty ?? String(p.qty_planned_base);
                return (
                  <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <Input type="number" inputMode="decimal" min={0} step="any" aria-label={`Picked ${lineName(p.delivery_line_id)}`} value={value} onChange={(e) => setPicked({ ...picked, [p.id]: { qty: e.target.value, reason_id: picked[p.id]?.reason_id ?? "" } })} style={{ width: 90 }} />
                    {Number(value) < Number(p.qty_planned_base) && shortReasons.length > 0 && (
                      <Select aria-label="Why short" value={picked[p.id]?.reason_id ?? ""} onChange={(e) => setPicked({ ...picked, [p.id]: { qty: value, reason_id: e.target.value } })}>
                        <option value="">Reason</option>
                        {shortReasons.map((r) => <option key={r.id} value={r.id as string}>{r.label}</option>)}
                      </Select>
                    )}
                  </span>
                );
              } },
            ]}
          />
          {d.status === "released" && openPicks.length > 0 && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <Button variant="primary" loading={busy === "pick"} data-guide="logistics.pick.confirm"
                onClick={() => act("pick", { picks: openPicks.map((p) => ({ pick_id: p.id, qty: Number(picked[p.id]?.qty ?? p.qty_planned_base), reason_id: picked[p.id]?.reason_id || null })) })}>
                Confirm pick
              </Button>
            </div>
          )}
        </Card>
      )}

      {shown === "pack" && (
        <Card style={{ marginTop: 12 }}>
          {packages.map((p, i) => (
            <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 8 }}>
              <Field label={`Package ${i + 1}`}>
                <Select value={p.kind} disabled={gone} onChange={(e) => setPackages(packages.map((x, n) => (n === i ? { ...x, kind: e.target.value } : x)))}>
                  {KINDS.map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
                </Select>
              </Field>
              {([["gross_weight_kg", "Weight kg"], ["length_cm", "Length cm"], ["width_cm", "Width cm"], ["height_cm", "Height cm"]] as const).map(([key, label]) => (
                <Field key={key} label={label}>
                  <Input type="number" inputMode="decimal" min={0} step="any" disabled={gone} value={p[key]} onChange={(e) => setPackages(packages.map((x, n) => (n === i ? { ...x, [key]: e.target.value } : x)))} style={{ width: 100 }} />
                </Field>
              ))}
              {!gone && packages.length > 1 && <Button variant="quiet" onClick={() => setPackages(packages.filter((_, n) => n !== i))}>Remove</Button>}
            </div>
          ))}
          {!gone && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <Button variant="quiet" onClick={() => setPackages([...packages, emptyPkg])}>Add package</Button>
              <Button variant="primary" loading={busy === "pack"} onClick={() => act("pack", { packages })} data-guide="logistics.pack">Save packing</Button>
            </div>
          )}
        </Card>
      )}

      {shown === "transport" && (
        <Card style={{ marginTop: 12 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Field label="Carrier">
              <Select value={transport.carrier_id} onChange={(e) => setTransport({ ...transport, carrier_id: e.target.value })}>
                <option value="">—</option>
                {d.carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            {([["tracking_no", "Tracking number"], ["vehicle_no", "Vehicle"], ["driver_name", "Driver"], ["driver_phone", "Driver phone"]] as const).map(([key, label]) => (
              <Field key={key} label={label}><Input value={transport[key]} maxLength={100} onChange={(e) => setTransport({ ...transport, [key]: e.target.value })} /></Field>
            ))}
            <Field label="Planned date"><Input type="date" value={transport.planned_date} onChange={(e) => setTransport({ ...transport, planned_date: e.target.value })} /></Field>
          </div>
          <Field label="Note"><Textarea rows={2} maxLength={500} value={transport.note} onChange={(e) => setTransport({ ...transport, note: e.target.value })} /></Field>
          {d.status !== "cancelled" && d.status !== "delivered" && (
            <div style={{ display: "flex", justifyContent: "flex-end" }}><Button loading={busy === "save"} onClick={save}>Save</Button></div>
          )}
          {d.status !== "cancelled" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
              <Input type="email" aria-label="Email address" placeholder="Customer's address" value={email} onChange={(e) => setEmail(e.target.value)} style={{ maxWidth: 260 }} />
              <Button variant="quiet" loading={busy === "email"} data-guide="logistics.delivery.email"
                onClick={async () => { const r = await run("email", `${base}/email`, "POST", { email }); if (r) setSent(`Sent to ${String(r.sentTo)}`); }}>
                Email delivery note
              </Button>
              <Button variant="quiet" loading={busy === "share"} onClick={whatsapp} data-guide="logistics.delivery.whatsapp">WhatsApp</Button>
            </div>
          )}
        </Card>
      )}

      <CustomFieldsSection objectType="delivery" recordId={id} customData={d.custom_data} patchUrl={base} />
      <RecordFiles objectType="delivery" objectId={id} version={d.status} />
      <ErrorLine text={error} />
      {short.length > 0 && (
        <Card style={{ marginTop: 12 }}>
          {short.map((s) => <div key={s.line_id} style={{ fontSize: 13 }}>{s.name}: {qty(s.short)} short</div>)}
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}><Button loading={busy === "release"} onClick={() => act("release", { allow_partial: true })}>Release what is there</Button></div>
        </Card>
      )}
      {sent && <div role="status" style={{ fontSize: 13, marginTop: 8 }}>{sent}</div>}

      {d.status === "shipped" && <ProofOfDelivery deliveryId={id} onSaved={doc.reload} />}
      {gone && d.kind !== "supplier_return" && (
        <ReturnPanel url={`${base}/return`} label="Customer return" target={ROUTES.logisticsReceipt} names={Object.fromEntries(d.lines.map((l) => [l.id, l.products?.name ?? l.description ?? ""]))} />
      )}
      {gone && (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12, flexWrap: "wrap" }}>
          {d.status === "shipped" && (
            <>
              {d.controller && d.invoices.length === 0 && (
                <>
                  <Input aria-label="Reason for reversing" placeholder="Reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} style={{ maxWidth: 220 }} />
                  <Button variant="quiet" loading={busy === "reverse"} onClick={() => act("reverse", { note: reason })}>Reverse</Button>
                </>
              )}
            </>
          )}
        </div>
      )}
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        {d.picks.length > 0 && <Button href={`${base}/pdf?doc=pick`} target="_blank">Pick list</Button>}
        {d.packages.length > 0 && <Button href={`${base}/pdf?doc=packing`} target="_blank">Packing list</Button>}
        {d.packages.length > 0 && <Button href={`/api/logistics/labels?kind=package&ids=${id}`} target="_blank" data-guide="logistics.delivery.labels">Package labels</Button>}
        <Button href={`${base}/pdf`} target="_blank" data-guide="logistics.delivery.pdf">Delivery note</Button>
        {open && <Button variant="quiet" loading={busy === "cancel"} onClick={() => act("cancel")}>Cancel delivery</Button>}
        {draft && (d.steps.pick || d.steps.pack) && <Button variant="primary" loading={busy === "release" || busy === "save"} onClick={() => release()} data-guide="logistics.delivery.release">Release</Button>}
        {canShip && <Button variant="primary" loading={busy === "ship"} onClick={() => act("ship")} data-guide="logistics.delivery.ship">Ship</Button>}
        {gone && d.steps.invoice && d.invoices.length === 0 && d.kind !== "supplier_return" && (
          <Button variant="primary" loading={busy === "invoice"} data-guide="logistics.delivery.invoice"
            onClick={async () => { const r = await act("invoice"); if (r?.invoice_id) window.location.assign(ROUTES.invoice(String(r.invoice_id))); }}>
            Create invoice
          </Button>
        )}
      </div>
    </div>
  );
}
