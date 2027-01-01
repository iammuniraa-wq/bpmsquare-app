"use client";

import { useState } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Tabs from "@/components/ui/Tabs";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, type CountStatus } from "@/lib/logistics/types";
import { LG_TIPS } from "@/lib/logistics/tips";
import { ROUTES } from "@/lib/constants";
import ItemPicker from "./ItemPicker";
import { DataList, ErrorLine, qty, send, useLoad } from "./kit";

type Line = { id: string; product_id: string; book_qty: number | null; counted_qty: number | null; recount: boolean; avg_cost: number | null; bin_code: string | null; batch: string | null; product: { name: string; sku: string | null; uom: string | null } | null };
type Count = { ref: string; status: CountStatus; freeze_stock: boolean; blind: boolean; lines: Line[]; controller: boolean };

const TABS = ["count", "differences"] as const;
const diff = (l: Line) => (l.counted_qty == null || l.book_qty == null ? null : Number(l.counted_qty) - Number(l.book_qty));

export default function CountDetail({ id }: { id: string }) {
  const doc = useLoad<Count>(`/api/logistics/counts/${id}`);
  const [tab, setTab] = useUrlTab(TABS);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const d = doc.data;
  if (!d) return <ErrorLine text={doc.error} />;

  const done = d.lines.filter((l) => l.counted_qty != null || (typed[l.id] ?? "") !== "").length;
  const differences = d.lines.filter((l) => diff(l) !== null && diff(l) !== 0);

  async function save(): Promise<boolean> {
    const counts = Object.entries(typed).map(([line_id, counted_qty]) => ({ line_id, counted_qty }));
    if (counts.length === 0) return true;
    const r = await send(`/api/logistics/counts/${id}/lines`, "PATCH", { counts });
    if (!r.ok) { setError(r.error); return false; }
    setTyped({});
    return true;
  }

  async function run(action: "save" | "start" | "review" | "post" | "cancel" | "recount", body: unknown = {}) {
    setBusy(action);
    setError("");
    if (action === "save" || action === "review") {
      if (!(await save())) return setBusy("");
    }
    if (action !== "save") {
      const r = await send(`/api/logistics/counts/${id}/${action}`, "POST", body);
      if (!r.ok) setError(r.error);
      else if (action === "review") setTab("differences");
      else if (action === "recount") setTab("count");
    }
    setBusy("");
    doc.reload();
  }

  async function addFound(productId: string) {
    const r = await send(`/api/logistics/counts/${id}/lines`, "PATCH", { found: { product_id: productId, counted_qty: null } });
    if (!r.ok) setError(r.error);
    doc.reload();
  }

  const counting = d.status === "counting";
  const shown = all ? d.lines : d.lines.slice(0, 50);
  return (
    <div>
      <TabTitle title={d.ref} />
      <PageHeader title={d.ref} badge={<StatusPill label={DOC_STATUS_LABEL[d.status]} tone={DOC_STATUS_TONE[d.status]} />}
        info={d.freeze_stock ? LG_TIPS.freeze : d.blind ? LG_TIPS.blind : undefined}
        action={<Button variant="quiet" href={ROUTES.logisticsCounts}>All counts</Button>} />
      <div style={{ height: 8, borderRadius: 4, background: "var(--line)", overflow: "hidden" }} role="progressbar" aria-valuenow={done} aria-valuemax={d.lines.length} aria-label="Lines counted">
        <div style={{ height: "100%", width: `${d.lines.length ? (done / d.lines.length) * 100 : 0}%`, background: "var(--accent)" }} />
      </div>
      <div style={{ fontSize: 12.5, margin: "6px 0 10px" }}>{done} of {d.lines.length} counted</div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "count", label: "Count" }, { id: "differences", label: "Differences", count: differences.length }]} />
      <Card style={{ marginTop: 12 }}>
        {tab === "count" ? (
          <>
            <DataList<Line>
              rows={shown}
              rowKey={(l) => l.id}
              empty={<div style={{ fontSize: 13, padding: 16 }}>{d.status === "draft" ? "Not started" : "No stock on record here. Add what you find."}</div>}
              cols={[
                { label: "Item", cell: (l) => <>{l.product?.name}{l.recount && <> <StatusPill label="Recount" tone="amber" /></>}</> },
                { label: "Where", cell: (l) => [l.bin_code, l.batch].filter(Boolean).join(" · ") || "—" },
                ...(d.lines.some((l) => l.book_qty != null) ? [{ label: "On record", right: true, cell: (l: Line) => qty(l.book_qty) }] : []),
                { label: "Counted", right: true, cell: (l) => counting ? (
                  <Input type="number" inputMode="decimal" min={0} step="any" style={{ width: 110 }} aria-label={`Counted ${l.product?.name ?? ""}`}
                    value={typed[l.id] ?? (l.counted_qty ?? "")} onChange={(e) => setTyped({ ...typed, [l.id]: e.target.value })} />
                ) : qty(l.counted_qty) },
              ]}
            />
            {d.lines.length > shown.length && <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-sm" onClick={() => setAll(true)}>Show all {d.lines.length}</button>}
            {counting && <ItemPicker onPick={(p) => addFound(p.id)} />}
          </>
        ) : d.status === "counting" && d.blind && !d.controller ? (
          <div style={{ fontSize: 13, padding: 16 }}>Differences show after the count is posted.</div>
        ) : (
          <DataList<Line>
            rows={differences}
            rowKey={(l) => l.id}
            empty={<div style={{ fontSize: 13, padding: 16 }}>No differences</div>}
            cols={[
              { label: "Item", cell: (l) => l.product?.name ?? "" },
              { label: "Where", cell: (l) => [l.bin_code, l.batch].filter(Boolean).join(" · ") || "—" },
              { label: "On record", right: true, cell: (l) => qty(l.book_qty) },
              { label: "Counted", right: true, cell: (l) => qty(l.counted_qty) },
              { label: "Difference", right: true, cell: (l) => `${(diff(l) ?? 0) > 0 ? "+" : ""}${qty(diff(l))}` },
              ...(d.controller ? [{ label: "Value", right: true, cell: (l: Line) => qty((diff(l) ?? 0) * (l.avg_cost ?? 0)) }] : []),
              ...(d.controller && d.status === "review" ? [{ label: "", cell: (l: Line) => <Button size="sm" variant="quiet" onClick={() => run("recount", { line_ids: [l.id] })}>Recount</Button> }] : []),
            ]}
          />
        )}
      </Card>
      <ErrorLine text={error} />
      <div className="bpm-tap" style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        {d.status !== "posted" && d.status !== "cancelled" && <Button variant="quiet" loading={busy === "cancel"} onClick={() => run("cancel")}>Cancel count</Button>}
        {d.lines.length > 0 && <Button href={`/api/logistics/counts/${id}/pdf`} target="_blank" data-guide="logistics.count_sheet">Count sheet</Button>}
        {d.status === "draft" && <Button variant="primary" loading={busy === "start"} onClick={() => run("start")} data-guide="logistics.start_count">Start count</Button>}
        {counting && <Button loading={busy === "save"} onClick={() => run("save")} data-guide="logistics.save">Save</Button>}
        {counting && <Button variant="primary" loading={busy === "review"} onClick={() => run("review")} data-guide="logistics.review">Review differences</Button>}
        {d.status === "review" && d.controller && <Button variant="primary" loading={busy === "post"} onClick={() => run("post")} data-guide="logistics.post">Post differences</Button>}
      </div>
    </div>
  );
}
