"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Tabs from "@/components/ui/Tabs";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { LG_TIPS } from "@/lib/logistics/tips";
import { movementLabel, type MovementType } from "@/lib/logistics/movementTypes";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, JOURNAL_KIND_LABEL, type JournalKind, type Warehouse } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import type { OnHandRow } from "@/lib/logistics/stockServer";
import { c } from "@/lib/theme";
import Batches from "./Batches";
import StockReports from "./StockReports";
import { DataList, ErrorLine, Pager, PendingNote, day, qty, send, useLoad, type Json } from "./kit";

const TABS = ["on_hand", "movements", "adjustments", "batches", "reports"] as const;
type List<T> = { rows: T[]; total: number; page_size: number; needsDatabaseUpdate?: boolean };
type Move = { id: string; document_id: string; movement_type: MovementType; is_reversal: boolean; direction: number; qty: number; by: string | null; products: { name: string; uom: string | null } | null; warehouses: { code: string } | null; warehouse_bins: { code: string } | null; stock_documents: { ref: string; posting_date: string } | null };
type Journal = { id: string; ref: string; kind: JournalKind; status: string; posting_date: string; warehouses: { code: string } | null };

const signed = (m: { direction: number; qty: number }) => `${m.direction < 0 ? "−" : "+"}${qty(m.qty)}`;

export default function StockClient() {
  const [tab, setTab] = useUrlTab(TABS);
  const expiring = useSearchParams().get("expiring") === "true";
  return (
    <div>
      <TabTitle title="Stock" />
      <PageHeader title="Stock" action={<Button variant="primary" href={ROUTES.logisticsJournalNew} data-guide="logistics.new_adjustment">New adjustment</Button>} />
      <Tabs tabs={[{ id: "on_hand", label: "On hand" }, { id: "movements", label: "Movements" }, { id: "adjustments", label: "Adjustments" }, { id: "batches", label: "Batches" }, { id: "reports", label: "Reports" }]} value={tab} onChange={setTab} />
      <div style={{ marginTop: 12 }}>
        {tab === "on_hand" && <OnHand />}
        {tab === "movements" && <Movements />}
        {tab === "adjustments" && <Adjustments />}
        {tab === "batches" && <Batches startExpiring={expiring} />}
        {tab === "reports" && <StockReports />}
      </div>
    </div>
  );
}

function OnHand() {
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [low, setLow] = useState(params.get("low") === "true");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<OnHandRow | null>(null);
  const settings = useLoad<{ warehouses: Warehouse[] }>("/api/logistics/settings");
  const url = `/api/logistics/stock?page=${page}&q=${encodeURIComponent(q)}&warehouse_id=${warehouse}&low=${low}`;
  const list = useLoad<List<OnHandRow> & { show_value: boolean }>(url);

  if (list.data?.needsDatabaseUpdate) return <PendingNote />;
  const value = list.data?.show_value;
  return (
    <Card>
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10, alignItems: "center" }}>
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search items" aria-label="Search items" style={{ flex: "1 1 180px" }} />
        <Select value={warehouse} onChange={(e) => { setWarehouse(e.target.value); setPage(1); }} aria-label="Warehouse" style={{ flex: "0 1 180px" }}>
          <option value="">All warehouses</option>
          {settings.data?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
        </Select>
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={low} onChange={(e) => { setLow(e.target.checked); setPage(1); }} /> Low stock
        </label>
        <span className="bpm-label-row" style={{ fontSize: 12, color: c.hint }}>Available<InfoTip label="Available">{LG_TIPS.available}</InfoTip></span>
      </div>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<OnHandRow>
          rows={list.data.rows}
          rowKey={(r) => r.key}
          onOpen={setOpen}
          empty={<EmptyState title={q || low || warehouse ? "No item matches" : "No stock items yet"} text={q || low || warehouse ? undefined : "Switch on stock keeping on a product, or take over your Inventory in Settings."} />}
          cols={[
            { label: "Item", cell: (r) => <>{r.product_name}{r.low && <> <StatusPill label="Low" tone="amber" /></>}</> },
            { label: "Warehouse", cell: (r) => r.warehouse_code },
            { label: "On hand", right: true, cell: (r) => `${qty(r.on_hand)} ${r.uom ?? ""}` },
            { label: "Reserved", right: true, cell: (r) => qty(r.reserved + r.in_picking) },
            { label: "Available", right: true, cell: (r) => <strong>{qty(r.available)}</strong> },
            { label: "In transit", right: true, cell: (r) => qty(r.in_transit) },
            ...(value ? [{ label: "Value", right: true, cell: (r: OnHandRow) => qty(r.value) }] : []),
          ]}
        />
      )}
      {list.data && <Pager page={page} size={list.data.page_size} total={list.data.total} onPage={setPage} />}
      {open && <ItemPanel row={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

type Balance = { id: string; qty: number; stock_status: string; warehouses: { code: string } | null; warehouse_bins: { code: string } | null; stock_batches: { batch_no: string; expiry_date: string | null } | null };

function ItemPanel({ row, onClose }: { row: OnHandRow; onClose: () => void }) {
  const { data, error } = useLoad<{ rows: Balance[]; movements: (Json & { id: string; direction: number; qty: number; movement_type: MovementType; is_reversal: boolean; stock_documents: { ref: string; posting_date: string } | null })[] }>(`/api/logistics/stock?product_id=${row.product_id}`);
  const line: React.CSSProperties = { display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "6px 0", borderBottom: "1px solid var(--line)" };
  return (
    <SidePanel title={row.product_name} subtitle={row.sku ?? row.product_ref} onClose={onClose}
      footer={<Button variant="secondary" href={ROUTES.product(row.product_id)}>Open item</Button>}>
      <ErrorLine text={error} />
      <div className="bpm-t-label">Where it is</div>
      {data?.rows.map((b) => (
        <div key={b.id} style={line}>
          <span>{[b.warehouses?.code, b.warehouse_bins?.code, b.stock_batches?.batch_no].filter(Boolean).join(" · ")}{b.stock_status !== "available" ? ` (${b.stock_status.replaceAll("_", " ")})` : ""}</span>
          <span>{qty(b.qty)}</span>
        </div>
      ))}
      {data && data.rows.length === 0 && <div style={{ fontSize: 13, color: c.muted }}>Nothing on hand</div>}
      <div className="bpm-t-label" style={{ marginTop: 16 }}>Last movements</div>
      {data?.movements.map((m) => (
        <div key={m.id} style={line}>
          <span>{m.stock_documents?.ref} · {movementLabel(m.movement_type, m.is_reversal)} · {day(m.stock_documents?.posting_date)}</span>
          <span>{signed(m)}</span>
        </div>
      ))}
    </SidePanel>
  );
}

function Movements() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const list = useLoad<List<Move>>(`/api/logistics/stock/movements?page=${page}`);
  if (list.data?.needsDatabaseUpdate) return <PendingNote />;
  return (
    <Card title="Movements" info={LG_TIPS.posting}>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<Move>
          rows={list.data.rows}
          rowKey={(r) => r.id}
          onOpen={(r) => setOpen(r.document_id)}
          cols={[
            { label: "Document", cell: (r) => r.stock_documents?.ref ?? "" },
            { label: "Date", cell: (r) => day(r.stock_documents?.posting_date) },
            { label: "Item", cell: (r) => r.products?.name ?? "" },
            { label: "What", cell: (r) => movementLabel(r.movement_type, r.is_reversal) },
            { label: "Where", cell: (r) => [r.warehouses?.code, r.warehouse_bins?.code].filter(Boolean).join(" · ") },
            { label: "Quantity", right: true, cell: (r) => `${signed(r)} ${r.products?.uom ?? ""}` },
            { label: "By", cell: (r) => r.by ?? "—" },
          ]}
        />
      )}
      {list.data && <Pager page={page} size={list.data.page_size} total={list.data.total} onPage={setPage} />}
      {open && <DocumentPanel id={open} onClose={() => setOpen(null)} onDone={list.reload} />}
    </Card>
  );
}

type Doc = { ref: string; posting_date: string; source_type: string | null; source_id: string | null; reverses_document_id: string | null; by: string | null; lines: (Move & { id: string; products: { name: string; uom: string | null } | null })[] };

function DocumentPanel({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { data, error } = useLoad<Doc>(`/api/logistics/stock-documents/${id}`);
  const settings = useLoad<{ controller: boolean }>("/api/logistics/settings");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // Only adjustments are reversed from here; a transfer or a count is corrected by a new document.
  const reversible = data?.source_type === "journal" && data.source_id && !data.reverses_document_id && settings.data?.controller;

  async function reverse() {
    setBusy(true);
    const r = await send(`/api/logistics/journals/${data!.source_id}/reverse`, "POST", { note });
    setBusy(false);
    if (!r.ok) return setFailed(r.error);
    onDone();
    onClose();
  }

  return (
    <SidePanel title={data?.ref ?? "Document"} subtitle={data ? `${day(data.posting_date)}${data.by ? ` · ${data.by}` : ""}` : undefined} onClose={onClose}
      footer={reversible ? <Button variant="danger" loading={busy} disabled={!note.trim()} onClick={reverse} data-guide="logistics.reverse">Reverse</Button> : undefined}>
      <ErrorLine text={error ?? failed} />
      {data?.lines.map((l) => (
        <div key={l.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
          <span>{l.products?.name} · {movementLabel(l.movement_type, l.is_reversal)} · {[l.warehouses?.code, l.warehouse_bins?.code].filter(Boolean).join(" · ")}</span>
          <span>{signed(l)}</span>
        </div>
      ))}
      {reversible && <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is it reversed?" aria-label="Why is it reversed" style={{ marginTop: 12 }} />}
    </SidePanel>
  );
}

function Adjustments() {
  const [page, setPage] = useState(1);
  const list = useLoad<List<Journal>>(`/api/logistics/journals?page=${page}`);
  if (list.data?.needsDatabaseUpdate) return <PendingNote />;
  return (
    <Card>
      <ErrorLine text={list.error} />
      {list.data && (
        <DataList<Journal>
          rows={list.data.rows}
          rowKey={(r) => r.id}
          href={(r) => ROUTES.logisticsJournal(r.id)}
          empty={<EmptyState title="No adjustments yet" action={<Button variant="primary" href={ROUTES.logisticsJournalNew}>New adjustment</Button>} />}
          cols={[
            { label: "Number", cell: (r) => r.ref },
            { label: "What", cell: (r) => JOURNAL_KIND_LABEL[r.kind] },
            { label: "Warehouse", cell: (r) => r.warehouses?.code ?? "" },
            { label: "Date", cell: (r) => day(r.posting_date) },
            { label: "Status", cell: (r) => <StatusPill label={DOC_STATUS_LABEL[r.status]} tone={DOC_STATUS_TONE[r.status]} /> },
          ]}
        />
      )}
      {list.data && <Pager page={page} size={list.data.page_size} total={list.data.total} onPage={setPage} />}
    </Card>
  );
}
