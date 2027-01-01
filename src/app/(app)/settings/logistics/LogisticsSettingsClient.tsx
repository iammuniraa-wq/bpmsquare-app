"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Tabs from "@/components/ui/Tabs";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import CustomFieldsSection from "@/components/CustomFieldsSection";
import StatusPill from "@/components/ui/StatusPill";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { LG_TIPS } from "@/lib/logistics/tips";
import { REASON_KINDS, REASON_KIND_LABEL } from "@/lib/logistics/reasons";
import { DOC_KINDS_BY_OBJECT } from "@/lib/logistics/docTypes";
import type { LogisticsSettings } from "@/lib/logistics/settings";
import type { Carrier, Warehouse, WarehouseBin } from "@/lib/logistics/types";
import { DataList, ErrorLine, PendingNote, send, useLoad, type Json } from "@/components/logistics/kit";

const TABS = ["general", "warehouses", "types", "lists"] as const;
type Setup = { settings: LogisticsSettings; warehouses: Warehouse[]; members: { user_id: string; name: string | null; email: string | null }[]; needsDatabaseUpdate?: boolean };

const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", columnGap: 12 };
const box = { width: 20, height: 20 };

export default function LogisticsSettingsClient() {
  const [tab, setTab] = useUrlTab(TABS);
  const setup = useLoad<Setup>("/api/logistics/settings");
  if (setup.data?.needsDatabaseUpdate) return <PendingNote />;
  return (
    <div className="bpm-tap">
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "general", label: "General" }, { id: "warehouses", label: "Warehouses" }, { id: "types", label: "Document types" }, { id: "lists", label: "Carriers and reasons" }]} />
      <div style={{ marginTop: 12 }}>
        <ErrorLine text={setup.error} />
        {tab === "general" && setup.data && <General data={setup.data} />}
        {tab === "warehouses" && <Warehouses />}
        {tab === "types" && <DocumentTypes />}
        {tab === "lists" && <><Carriers /><Reasons /></>}
      </div>
    </div>
  );
}

function General({ data }: { data: Setup }) {
  const [s, setS] = useState(data.settings);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError("");
    const r = await send("/api/logistics/settings", "PUT", s);
    setBusy(false);
    if (r.ok) setMessage("Saved");
    else setError(r.error);
  }

  const toggle = (id: string) => setS({ ...s, controller_user_ids: s.controller_user_ids.includes(id) ? s.controller_user_ids.filter((x) => x !== id) : [...s.controller_user_ids, id] });
  return (
    <>
      <Card>
        <div style={grid}>
          <Field label="Stock is kept by" info={LG_TIPS.stockOwner} guide="logistics.settings.owner">
            <Select value={s.stock_owner} onChange={(e) => setS({ ...s, stock_owner: e.target.value as LogisticsSettings["stock_owner"] })}>
              <option value="bpmsquare">BPMSquare</option>
              <option value="erp">The ERP</option>
            </Select>
          </Field>
          <Field label="Default warehouse" guide="logistics.settings.warehouse">
            <Select value={s.default_warehouse_id ?? ""} onChange={(e) => setS({ ...s, default_warehouse_id: e.target.value || null })}>
              <option value="">—</option>
              {data.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </Select>
          </Field>
          <Field label="Scrap approval above" info={LG_TIPS.scrapApproval} guide="logistics.settings.scrap">
            <Input type="number" min={0} step="any" value={s.scrap_approval_value ?? ""} onChange={(e) => setS({ ...s, scrap_approval_value: e.target.value === "" ? null : Number(e.target.value) })} />
          </Field>
          <Field label="Go-live date" info={LG_TIPS.goLive} guide="logistics.settings.go_live">
            <Input type="date" value={s.go_live_date ?? ""} onChange={(e) => setS({ ...s, go_live_date: e.target.value || null })} />
          </Field>
        </div>
        <div className="bpm-label-row"><span className="bpm-t-label">Stock controllers</span><InfoTip label="Stock controllers">{LG_TIPS.controllers}</InfoTip></div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "6px 0 12px" }} data-guide="logistics.settings.controllers">
          {data.members.map((m) => (
            <label key={m.user_id} style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13, minHeight: 30 }}>
              <input type="checkbox" checked={s.controller_user_ids.includes(m.user_id)} onChange={() => toggle(m.user_id)} /> {m.name || m.email}
            </label>
          ))}
        </div>
        <ErrorLine text={error} />
        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end" }}>
          {message && <span role="status" style={{ fontSize: 12.5 }}>{message}</span>}
          <Button variant="primary" loading={busy} onClick={save} data-guide="logistics.settings.save">Save</Button>
        </div>
      </Card>
      {s.stock_owner === "bpmsquare" && <TakeOver warehouses={data.warehouses.filter((w) => !w.bins_enabled && w.status === "active")} preferred={s.default_warehouse_id} />}
    </>
  );
}

type Preview = { items: number; linked: number; to_link: number; to_create: number; ambiguous: { id: string; name: string; sku: string | null }[] };

function TakeOver({ warehouses, preferred }: { warehouses: Warehouse[]; preferred: string | null }) {
  const preview = useLoad<Preview>("/api/logistics/setup/takeover");
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Json | null>(null);
  const warehouse = chosen || warehouses.find((w) => w.id === preferred)?.id || warehouses[0]?.id || "";
  const p = preview.data;
  if (!p || p.items === 0) return null;

  async function run() {
    setBusy(true);
    setError("");
    const r = await send("/api/logistics/setup/takeover", "POST", { warehouse_id: warehouse });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setResult(r.data);
    preview.reload();
  }

  return (
    <Card title="Take over stock from Inventory" info={LG_TIPS.takeover} style={{ marginTop: 12 }}>
      <div style={{ fontSize: 13, marginBottom: 10 }}>
        {p.items} Inventory items · {p.linked} already linked · {p.to_link} match a product · {p.to_create} need a new product
      </div>
      {p.ambiguous.length > 0 && (
        <div role="alert" style={{ fontSize: 13, color: "var(--err-ink)", marginBottom: 10 }}>
          Not linked, their SKU matches several products: {p.ambiguous.map((a) => a.name).join(", ")}
        </div>
      )}
      {result && <div role="status" style={{ fontSize: 13, marginBottom: 10 }}>{String(result.opened)} opening balances booked, {String(result.created)} products created, {String(result.linked)} linked.</div>}
      {warehouses.length === 0 ? (
        <div style={{ fontSize: 13 }}>Add a warehouse without bins first.</div>
      ) : (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Select value={warehouse} onChange={(e) => setChosen(e.target.value)} aria-label="Warehouse" style={{ flex: "0 1 260px" }}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
          </Select>
          <Button variant="primary" loading={busy} onClick={run} data-guide="logistics.takeover">Take over {p.items} items</Button>
        </div>
      )}
      <ErrorLine text={error} />
    </Card>
  );
}

function Warehouses() {
  const list = useLoad<{ rows: Warehouse[] }>("/api/logistics/warehouses");
  const [open, setOpen] = useState<Warehouse | "new" | null>(null);
  return (
    <Card title="Warehouses" action={<Button size="sm" onClick={() => setOpen("new")} data-guide="logistics.warehouse.new">Add</Button>}>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<Warehouse>
          rows={list.data.rows}
          rowKey={(w) => w.id}
          onOpen={setOpen}
          empty={<EmptyState title="Add your first warehouse" action={<Button variant="primary" onClick={() => setOpen("new")}>Add a warehouse</Button>} />}
          cols={[
            { label: "Code", cell: (w) => w.code },
            { label: "Name", cell: (w) => w.name },
            { label: "City", cell: (w) => w.city ?? "—" },
            { label: "Bins", cell: (w) => (w.bins_enabled ? "Yes" : "No") },
            { label: "Status", cell: (w) => <StatusPill label={w.is_default ? "Default" : w.status === "active" ? "Active" : "Inactive"} tone={w.status === "active" ? "green" : "red"} /> },
          ]}
        />
      )}
      {open && <WarehousePanel key={open === "new" ? "new" : open.id} warehouse={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={list.reload} />}
    </Card>
  );
}

function WarehousePanel({ warehouse, onClose, onSaved }: { warehouse: Warehouse | null; onClose: () => void; onSaved: () => void }) {
  const [w, setW] = useState({
    code: warehouse?.code ?? "", name: warehouse?.name ?? "", address: warehouse?.address ?? "", city: warehouse?.city ?? "",
    bins_enabled: warehouse?.bins_enabled ?? false, allow_negative: warehouse?.allow_negative ?? false,
    is_default: warehouse?.is_default ?? false, status: warehouse?.status ?? "active",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const r = await send(warehouse ? `/api/logistics/warehouses/${warehouse.id}` : "/api/logistics/warehouses", warehouse ? "PATCH" : "POST", w);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved();
    onClose();
  }
  async function remove() {
    if (!window.confirm(`Delete warehouse ${warehouse!.code}? This cannot be undone.`)) return;
    const r = await send(`/api/logistics/warehouses/${warehouse!.id}`, "DELETE");
    if (!r.ok) return setError(r.error);
    onSaved();
    onClose();
  }

  return (
    <SidePanel title={warehouse ? warehouse.code : "New warehouse"} onClose={onClose}
      footer={<><Button variant="primary" loading={busy} onClick={save} data-guide="logistics.warehouse.save">Save</Button>{warehouse && <Button variant="quiet" onClick={remove}>Delete</Button>}</>}>
      <ErrorLine text={error} />
      <Field label="Code"><Input value={w.code} onChange={(e) => setW({ ...w, code: e.target.value })} maxLength={20} /></Field>
      <Field label="Name"><Input value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} /></Field>
      <Field label="Address"><Textarea value={w.address} onChange={(e) => setW({ ...w, address: e.target.value })} /></Field>
      <Field label="City"><Input value={w.city} onChange={(e) => setW({ ...w, city: e.target.value })} /></Field>
      <Field label="Bins" info={LG_TIPS.bins}><input type="checkbox" style={box} checked={w.bins_enabled} onChange={(e) => setW({ ...w, bins_enabled: e.target.checked })} /></Field>
      <Field label="Allow negative stock" info={LG_TIPS.negative}><input type="checkbox" style={box} checked={w.allow_negative} onChange={(e) => setW({ ...w, allow_negative: e.target.checked })} /></Field>
      {warehouse && (
        <>
          <Field label="Default"><input type="checkbox" style={box} checked={w.is_default} disabled={warehouse.is_default} onChange={(e) => setW({ ...w, is_default: e.target.checked })} /></Field>
          <Field label="Status">
            <Select value={w.status} onChange={(e) => setW({ ...w, status: e.target.value as "active" | "inactive" })}><option value="active">Active</option><option value="inactive">Inactive</option></Select>
          </Field>
        </>
      )}
      {warehouse && <CustomFieldsSection objectType="warehouse" recordId={warehouse.id} customData={warehouse.custom_data} patchUrl={`/api/logistics/warehouses/${warehouse.id}`} />}
      {warehouse?.bins_enabled && <Bins warehouseId={warehouse.id} />}
    </SidePanel>
  );
}

function Bins({ warehouseId }: { warehouseId: string }) {
  const list = useLoad<{ rows: WarehouseBin[] }>(`/api/logistics/warehouses/${warehouseId}/bins`);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [zone, setZone] = useState("");
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const rows = list.data?.rows ?? [];

  async function add() {
    setError("");
    const r = await send(`/api/logistics/warehouses/${warehouseId}/bins`, "POST", { from, to, zone });
    if (!r.ok) return setError(r.error);
    setFrom(""); setTo("");
    list.reload();
  }
  async function block(b: WarehouseBin) {
    const r = await send(`/api/logistics/bins/${b.id}`, "PATCH", { is_blocked: !b.is_blocked });
    if (!r.ok) return setError(r.error);
    list.reload();
  }

  return (
    <div data-guide="logistics.bins">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div className="bpm-t-label">Bins ({rows.length})</div>
        {rows.length > 0 && <Button size="sm" variant="quiet" href={`/api/logistics/labels?kind=bin&ids=${rows.slice(0, 200).map((b) => b.id).join(",")}`} target="_blank" data-guide="logistics.bins.labels">Print labels</Button>}
      </div>
      {(all ? rows : rows.slice(0, 8)).map((b) => (
        <div key={b.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 13, padding: "4px 0", borderBottom: "1px solid var(--line)" }}>
          <span>{b.code}{b.zone ? ` · ${b.zone}` : ""}{b.kind !== "storage" ? ` · ${b.kind}` : ""}</span>
          <Button size="sm" variant="quiet" onClick={() => block(b)}>{b.is_blocked ? "Unblock" : "Block"}</Button>
        </div>
      ))}
      {rows.length > 8 && !all && <Button size="sm" variant="quiet" onClick={() => setAll(true)}>Show all</Button>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
        <Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="From, e.g. A-01-01" aria-label="First bin" style={{ flex: "1 1 120px" }} />
        <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="To, e.g. A-01-12" aria-label="Last bin" style={{ flex: "1 1 120px" }} />
        <Input value={zone} onChange={(e) => setZone(e.target.value)} placeholder="Zone" aria-label="Zone" style={{ flex: "0 1 90px" }} />
        <Button size="sm" disabled={!from} onClick={add}>Add bins</Button>
      </div>
      <ErrorLine text={error} />
    </div>
  );
}

type DocType = { id: string; object: "delivery" | "receipt"; kind: string; name: string; prefix: string; is_default: boolean; active: boolean };
const OBJECT_LABEL = { delivery: "Delivery", receipt: "Goods receipt" } as const;

function DocumentTypes() {
  const list = useLoad<{ rows: DocType[] }>("/api/logistics/document-types");
  const [open, setOpen] = useState<Partial<DocType> | null>(null);
  const [error, setError] = useState("");

  async function save() {
    const r = await send(open!.id ? `/api/logistics/document-types/${open!.id}` : "/api/logistics/document-types", open!.id ? "PATCH" : "POST", open);
    if (!r.ok) return setError(r.error);
    setOpen(null);
    list.reload();
  }
  async function remove() {
    const r = await send(`/api/logistics/document-types/${open!.id}`, "DELETE");
    if (!r.ok) return setError(r.error);
    setOpen(null);
    list.reload();
  }
  const kinds = DOC_KINDS_BY_OBJECT[open?.object ?? "delivery"];

  return (
    <Card title="Document types" action={<Button size="sm" onClick={() => { setError(""); setOpen({ object: "delivery", kind: DOC_KINDS_BY_OBJECT.delivery[0].kind, name: "", prefix: "DN", active: true, is_default: false }); }}>Add</Button>}>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<DocType>
          rows={list.data.rows}
          rowKey={(t) => t.id}
          onOpen={(t) => { setError(""); setOpen(t); }}
          empty={<EmptyState title="Standard types are used" text="Add a type to give some documents their own numbering." />}
          cols={[
            { label: "Name", cell: (t) => t.name },
            { label: "Document", cell: (t) => OBJECT_LABEL[t.object] },
            { label: "Kind", cell: (t) => DOC_KINDS_BY_OBJECT[t.object].find((k) => k.kind === t.kind)?.label ?? t.kind },
            { label: "Prefix", cell: (t) => t.prefix },
            { label: "Status", cell: (t) => <StatusPill label={!t.active ? "Inactive" : t.is_default ? "Default" : "Active"} tone={t.active ? "green" : "red"} /> },
          ]}
        />
      )}
      {open && (
        <SidePanel title={open.id ? open.name ?? "Type" : "New type"} onClose={() => setOpen(null)}
          footer={<><Button variant="primary" onClick={save}>Save</Button>{open.id && <Button variant="quiet" onClick={remove}>Delete</Button>}</>}>
          <ErrorLine text={error} />
          <Field label="Name"><Input value={open.name ?? ""} onChange={(e) => setOpen({ ...open, name: e.target.value })} /></Field>
          <Field label="Document">
            <Select value={open.object} onChange={(e) => { const object = e.target.value as DocType["object"]; setOpen({ ...open, object, kind: DOC_KINDS_BY_OBJECT[object][0].kind }); }}>
              <option value="delivery">{OBJECT_LABEL.delivery}</option><option value="receipt">{OBJECT_LABEL.receipt}</option>
            </Select>
          </Field>
          <Field label="Kind"><Select value={open.kind} onChange={(e) => setOpen({ ...open, kind: e.target.value })}>{kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}</Select></Field>
          <Field label="Number prefix" info={LG_TIPS.prefix}><Input value={open.prefix ?? ""} onChange={(e) => setOpen({ ...open, prefix: e.target.value })} maxLength={6} /></Field>
          <Field label="Default for its kind"><input type="checkbox" style={box} checked={open.is_default ?? false} onChange={(e) => setOpen({ ...open, is_default: e.target.checked })} /></Field>
          <Field label="Active"><input type="checkbox" style={box} checked={open.active !== false} onChange={(e) => setOpen({ ...open, active: e.target.checked })} /></Field>
        </SidePanel>
      )}
    </Card>
  );
}

function Carriers() {
  const list = useLoad<{ rows: Carrier[] }>("/api/logistics/carriers");
  const [open, setOpen] = useState<Partial<Carrier> | null>(null);
  const [error, setError] = useState("");
  async function save() {
    const r = await send(open!.id ? `/api/logistics/carriers/${open!.id}` : "/api/logistics/carriers", open!.id ? "PATCH" : "POST", open);
    if (!r.ok) return setError(r.error);
    setOpen(null);
    list.reload();
  }
  async function remove() {
    const r = await send(`/api/logistics/carriers/${open!.id}`, "DELETE");
    if (!r.ok) return setError(r.error);
    setOpen(null);
    list.reload();
  }
  return (
    <Card title="Carriers" action={<Button size="sm" onClick={() => { setError(""); setOpen({ name: "", status: "active" }); }}>Add</Button>}>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<Carrier>
          rows={list.data.rows}
          rowKey={(x) => x.id}
          onOpen={(x) => { setError(""); setOpen(x); }}
          cols={[{ label: "Name", cell: (x) => x.name }, { label: "Phone", cell: (x) => x.phone ?? "—" }, { label: "Status", cell: (x) => (x.status === "active" ? "Active" : "Inactive") }]}
        />
      )}
      {open && (
        <SidePanel title={open.id ? open.name ?? "Carrier" : "New carrier"} onClose={() => setOpen(null)}
          footer={<><Button variant="primary" onClick={save}>Save</Button>{open.id && <Button variant="quiet" onClick={remove}>Delete</Button>}</>}>
          <ErrorLine text={error} />
          <Field label="Name"><Input value={open.name ?? ""} onChange={(e) => setOpen({ ...open, name: e.target.value })} /></Field>
          <Field label="Phone"><Input value={open.phone ?? ""} onChange={(e) => setOpen({ ...open, phone: e.target.value })} /></Field>
          <Field label="Tracking address" info={LG_TIPS.tracking}><Input value={open.tracking_url ?? ""} onChange={(e) => setOpen({ ...open, tracking_url: e.target.value })} /></Field>
          <Field label="Status"><Select value={open.status ?? "active"} onChange={(e) => setOpen({ ...open, status: e.target.value as Carrier["status"] })}><option value="active">Active</option><option value="inactive">Inactive</option></Select></Field>
        </SidePanel>
      )}
    </Card>
  );
}

function Reasons() {
  const data = useLoad<{ lists: Record<string, { id: string | null; label: string }[]> }>("/api/logistics/reasons");
  const [kind, setKind] = useState<(typeof REASON_KINDS)[number]>(REASON_KINDS[0]);
  const [text, setText] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const value = text[kind] ?? (data.data?.lists?.[kind] ?? []).map((r) => r.label).join("\n");
  async function save() {
    setError("");
    const r = await send("/api/logistics/reasons", "PUT", { kind, labels: value.split("\n") });
    if (!r.ok) return setError(r.error);
    setMessage("Saved");
    data.reload();
  }
  return (
    <Card title="Reasons" style={{ marginTop: 12 }}>
      <Field label="List">
        <Select value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); setMessage(""); }}>
          {REASON_KINDS.map((k) => <option key={k} value={k}>{REASON_KIND_LABEL[k]}</option>)}
        </Select>
      </Field>
      <Field label="Reasons" hint="One per line"><Textarea rows={6} value={value} onChange={(e) => { setText({ ...text, [kind]: e.target.value }); setMessage(""); }} /></Field>
      <ErrorLine text={error ?? data.error} />
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, alignItems: "center" }}>
        {message && <span role="status" style={{ fontSize: 12.5 }}>{message}</span>}
        <Button variant="primary" onClick={save}>Save list</Button>
      </div>
    </Card>
  );
}
