"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, JOURNAL_KINDS, JOURNAL_KIND_LABEL, type JournalKind, type JournalStatus } from "@/lib/logistics/types";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import LineEditor, { lineBody, type EditLine, type Option } from "./LineEditor";
import { useBins, useWarehouses } from "./useWarehouse";
import { DataList, ErrorLine, day, qty, send, useLoad } from "./kit";

type Line = {
  id: string; product_id: string; qty: number; uom: string; bin_id: string | null; bin_code: string | null; batch_id: string | null; batch: string | null;
  batch_no: string | null; expiry_date: string | null; unit_cost: number | null; reason_id: string | null; qty_base: number;
  serials?: string[] | null; product: { name: string; uom: string | null; track_serial?: boolean } | null;
};
type Journal = {
  id: string; ref: string; kind: JournalKind; status: JournalStatus; warehouse_id: string; posting_date: string; note: string | null;
  work_order_id: string | null; contract_project_id: string | null; lines: Line[]; controller: boolean;
};

export default function JournalForm({ id }: { id?: string }) {
  const router = useRouter();
  const doc = useLoad<Journal>(id ? `/api/logistics/journals/${id}` : null);
  const setup = useWarehouses();
  const [head, setHead] = useState({ kind: "scrap" as JournalKind, warehouse_id: "", posting_date: new Date().toISOString().slice(0, 10), note: "", work_order_id: "", contract_project_id: "" });
  const [lines, setLines] = useState<EditLine[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!doc.data) return;
    const d = doc.data;
    setHead({ kind: d.kind, warehouse_id: d.warehouse_id, posting_date: d.posting_date, note: d.note ?? "", work_order_id: d.work_order_id ?? "", contract_project_id: d.contract_project_id ?? "" });
    setLines(d.lines.map((l) => {
      const unit = l.product?.uom ?? "Nos";
      return {
        key: l.id, product_id: l.product_id, name: l.product?.name ?? "", uom: l.uom, units: [unit], track_batch: !!(l.batch_id || l.batch_no), track_serial: !!l.product?.track_serial, serials: (l.serials ?? []).join("\n"),
        qty: String(l.qty), bin_id: l.bin_id ?? "", to_bin_id: "", batch_id: "", batch_no: l.batch ?? "", expiry_date: l.expiry_date ?? "",
        // Stored per base unit; typed per entered unit.
        unit_cost: l.unit_cost == null ? "" : String(Math.round((Number(l.unit_cost) * Number(l.qty_base) / Number(l.qty)) * 1e6) / 1e6),
        reason_id: l.reason_id ?? "",
      };
    }));
  }, [doc.data]);

  // "Issue from stock" on a work order or project opens the form with the link filled in.
  useEffect(() => {
    if (id) return;
    const q = new URLSearchParams(window.location.search);
    const kind = q.get("kind") as JournalKind | null;
    if (kind && JOURNAL_KINDS.includes(kind)) setHead((h) => ({ ...h, kind, work_order_id: q.get("work_order_id") ?? "", contract_project_id: q.get("contract_project_id") ?? "" }));
  }, [id]);

  useEffect(() => {
    if (!id && setup && !head.warehouse_id) {
      const first = setup.settings.default_warehouse_id ?? setup.warehouses[0]?.id;
      if (first) setHead((h) => ({ ...h, warehouse_id: first }));
    }
  }, [id, setup, head.warehouse_id]);

  const warehouse = setup?.warehouses.find((w) => w.id === head.warehouse_id);
  const bins = useBins(warehouse);
  const reasons = useLoad<{ lists: Record<string, { id: string | null; label: string }[]> }>("/api/logistics/reasons");
  const reasonList = reasons.data?.lists?.[head.kind === "scrap" ? "scrap" : "adjustment"] ?? [];
  const reasonOptions: Option[] = reasonList.filter((r) => r.id).map((r) => ({ id: r.id as string, label: r.label }));
  const targetKind = head.kind === "work_order_issue" ? "work_order" : head.kind === "project_issue" ? "project" : null;
  const targets = useLoad<{ rows: Option[] }>(targetKind ? `/api/logistics/issue-targets?kind=${targetKind}` : null);
  const receiving = head.kind === "opening" || head.kind === "other_receipt";
  const status = doc.data?.status ?? "draft";
  const editable = status === "draft";

  async function save(): Promise<string | null> {
    const body = { ...head, lines: lines.map(lineBody) };
    const r = await send(id ? `/api/logistics/journals/${id}` : "/api/logistics/journals", id ? "PATCH" : "POST", body);
    if (!r.ok) { setError(r.error); return null; }
    return id ?? String(r.data.id);
  }

  async function run(action: "save" | "post" | "reverse" | "cancel") {
    setBusy(action);
    setError("");
    let target: string | null = id ?? null;
    if (action === "save" || action === "post") target = await save();
    if (target && action !== "save") {
      const r = await send(`/api/logistics/journals/${target}/${action}`, "POST", { note: reason });
      if (!r.ok) setError(r.error);
    }
    setBusy("");
    if (!target) return;
    if (!id) router.replace(ROUTES.logisticsJournal(target));
    else doc.reload();
  }

  if (id && !doc.data) return <ErrorLine text={doc.error} />;
  return (
    <div>
      <TabTitle title={doc.data?.ref ?? "New adjustment"} />
      <PageHeader title={doc.data?.ref ?? "New adjustment"} info={LG_TIPS.posting}
        badge={id ? <StatusPill label={DOC_STATUS_LABEL[status]} tone={DOC_STATUS_TONE[status]} /> : undefined}
        action={<Button variant="quiet" href={`${ROUTES.logisticsStock}?tab=adjustments`}>All adjustments</Button>} />
      <Card>
        {editable ? (
          <div className="bpm-tap" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", columnGap: 12 }}>
            <Field label="What" guide="logistics.journal.kind">
              <Select value={head.kind} onChange={(e) => setHead({ ...head, kind: e.target.value as JournalKind })}>
                {JOURNAL_KINDS.map((k) => <option key={k} value={k}>{JOURNAL_KIND_LABEL[k]}</option>)}
              </Select>
            </Field>
            <Field label="Warehouse" guide="logistics.journal.warehouse">
              <Select value={head.warehouse_id} onChange={(e) => { setHead({ ...head, warehouse_id: e.target.value }); setLines(lines.map((l) => ({ ...l, bin_id: "" }))); }}>
                <option value="">Choose</option>
                {setup?.warehouses.filter((w) => w.status === "active").map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
              </Select>
            </Field>
            <Field label="Date" guide="logistics.journal.date"><Input type="date" value={head.posting_date} onChange={(e) => setHead({ ...head, posting_date: e.target.value })} /></Field>
            {targetKind && (
              <Field label={targetKind === "project" ? "Project" : "Work order"} guide="logistics.journal.target">
                <Select value={targetKind === "project" ? head.contract_project_id : head.work_order_id}
                  onChange={(e) => setHead(targetKind === "project" ? { ...head, contract_project_id: e.target.value } : { ...head, work_order_id: e.target.value })}>
                  <option value="">Choose</option>
                  {targets.data?.rows.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </Select>
              </Field>
            )}
            <Field label="Note" style={{ gridColumn: "1 / -1" }}><Textarea value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} /></Field>
          </div>
        ) : (
          <div style={{ fontSize: 13 }}>{JOURNAL_KIND_LABEL[head.kind]} · {warehouse?.code} · {day(head.posting_date)}{head.note ? ` · ${head.note}` : ""}</div>
        )}
      </Card>
      <Card title="Items" style={{ marginTop: 12 }}>
        {editable ? (
          <LineEditor lines={lines} onChange={setLines} bins={bins} reasons={reasonOptions.length ? reasonOptions : undefined} receiving={receiving} />
        ) : (
          <DataList<Line>
            rows={doc.data?.lines ?? []}
            rowKey={(l) => l.id}
            cols={[
              { label: "Item", cell: (l) => l.product?.name ?? "" },
              { label: "Quantity", right: true, cell: (l) => `${qty(l.qty)} ${l.uom}` },
              { label: "Bin", cell: (l) => l.bin_code ?? "—" },
              { label: "Batch", cell: (l) => l.batch ?? "—" },
            ]}
          />
        )}
      </Card>
      <ErrorLine text={error} />
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        {editable && id && <Button variant="quiet" loading={busy === "cancel"} onClick={() => run("cancel")}>Cancel adjustment</Button>}
        {editable && <Button loading={busy === "save"} disabled={!head.warehouse_id || lines.length === 0} onClick={() => run("save")} data-guide="logistics.save">Save draft</Button>}
        {editable && <Button variant="primary" loading={busy === "post"} disabled={!head.warehouse_id || lines.length === 0} onClick={() => run("post")} data-guide="logistics.post">Post</Button>}
        {status === "posted" && doc.data?.controller && (
          <>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it reversed?" aria-label="Why is it reversed" style={{ flex: "1 1 200px" }} />
            <Button variant="danger" loading={busy === "reverse"} disabled={!reason.trim()} onClick={() => run("reverse")} data-guide="logistics.reverse">Reverse</Button>
          </>
        )}
      </div>
    </div>
  );
}
