"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import OrderVisual from "@/components/productionVisualize/OrderVisual";
import { useFeel } from "@/components/FeelProvider";
import { ROUTES } from "@/lib/constants";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import type { ProductionRow } from "@/lib/contractProjects/production";
import type { ProjectProduction } from "@/lib/contractProjects/productionServer";
import type { OrderDetail } from "@/lib/productionVisualize/data";
import { day } from "@/lib/contractProjects/format";
import s from "./Flow.module.css";

// Production as D365 holds it, for this project: how far each order is, drawn as steps. A row opens the order's own picture. Read only.

const SHOWN = 25;
const n = (v: number | null) => (v === null ? "—" : v.toLocaleString("en", { maximumFractionDigits: 2 }));
const ago = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function FlowProduction({ projectId, linked, visual }: { projectId: string; linked: boolean; visual: boolean }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [d, setD] = useState<ProjectProduction | null | "failed">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ProductionRow | null>(null);
  const url = `/api/contract-projects/${projectId}/production`;
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    setD(r?.ok ? ((await r.json()) as ProjectProduction) : "failed");
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  async function refresh() {
    setBusy(true); setError("");
    const r = await fetch(url, { method: "POST" }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as (ProjectProduction & { found?: number; error?: string }) | null;
    setBusy(false);
    if (!r?.ok || !j) { setError(j?.error ?? "D365 did not answer. Try again."); return; }
    setD(j);
    toast({ text: j.found ? `${j.found} production order${j.found === 1 ? "" : "s"} read from D365` : "No production order in D365 yet", tone: "success" });
    router.refresh();
  }

  if (d === null) return <span role="status" className={s.quiet}>Loading…</span>;
  if (d === "failed") return <EmptyState title="Production could not be read" action={<Button onClick={() => { setD(null); void load(); }}>Try again</Button>} />;
  if (d.pending) return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Production needs a database update (migration 0270). Ask your administrator to apply it.</p>;
  const { summary: sum, rows } = d;
  const pct = sum.pieces > 0 ? Math.round((sum.made / sum.pieces) * 100) : 0;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <div className={s.heads} style={{ display: "grid", gap: 14 }}>
      {rows.length > 0 && (
        <Card>
          <div className={s.prodTop}>
            <dl className={s.figures}>
              <div><dt>Production orders</dt><dd>{sum.orders}</dd></div>
              <div><dt>Pieces made</dt><dd>{n(sum.made)} of {n(sum.pieces)}</dd></div>
              <div><dt>Late</dt><dd style={sum.late ? { color: "var(--redink)" } : undefined}>{sum.late}</dd></div>
            </dl>
            <div className={s.prodBar} role="img" aria-label={`${pct}% of the pieces are made`}><i style={{ width: `${pct}%` }} /></div>
          </div>
          <ol className={s.track} aria-label="Orders per step in D365">
            {sum.stages.map((x) => <li key={x.label} data-on={x.count > 0}><b>{x.count}</b><span>{x.label}</span></li>)}
          </ol>
        </Card>
      )}
      <Card title="Production orders" info={FLOW_TIPS.production} action={(
        <span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}>
          {d.asOf && <span className={`${s.quiet} ${s.wide}`}>{ago(d.asOf)}</span>}
          <Button size="sm" loading={busy} onClick={() => void refresh()} data-guide="flow.production.refresh" style={{ minHeight: 40 }}>Refresh from D365</Button>
        </span>
      )}>
        {error && <p role="alert" className={s.error} style={{ margin: "0 0 10px" }}>{error}</p>}
        {rows.length === 0 ? <EmptyState title="No production order yet" text={linked ? "Orders made in D365 for this project's items show here." : "Send the project to D365 first."} /> : (
          <div className={s.scroll}>
            <table className={`${s.table} ${s.stack}`} data-guide="flow.production">
              <thead><tr><th>Order</th><th>Item</th><th className={s.num}>Pieces</th><th>Delivery</th><th>Step in D365</th></tr></thead>
              <tbody>
                {shown.map((o) => (
                  <tr key={o.id}>
                    <td data-label="Order">{visual ? <button type="button" className={s.linkBtn} style={{ minHeight: 44 }} onClick={() => setOpen(o)}>{o.order_ref}</button> : <b>{o.order_ref}</b>}</td>
                    <td data-full="true"><b className={s.code}>{o.item_ref ?? "—"}</b>{o.drawing ? <div><Link className={s.quiet} href={ROUTES.drawing(o.drawing.id)}>Drawing {o.drawing.no}</Link></div> : o.item_name ? <div className={s.quiet}>{o.item_name}</div> : null}</td>
                    <td data-label="Pieces" className={s.num}>{o.made === null ? n(o.qty) : `${n(o.made)} / ${n(o.qty)}`}</td>
                    <td data-label="Delivery">{day(o.due_date)}{o.late && <> <StatusPill label="Late" tone="red" /></>}</td>
                    <td data-label="Step in D365" data-full="true">
                      <span className={s.dots} role="img" aria-label={`${o.status ?? "No status"}${o.stage === null ? "" : `, step ${o.stage + 1} of ${sum.stages.length}`}`}>
                        {sum.stages.map((x, i) => <i key={x.label} data-at={o.stage === null ? "no" : i < o.stage ? "past" : i === o.stage ? "now" : "no"} />)}
                      </span>
                      <span className={s.dotWord}>{o.stage === null ? o.status ?? "—" : sum.stages[o.stage].label}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > SHOWN && <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44 }}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button>}
      </Card>
      {open && <OrderPanel order={open} projectId={projectId} onClose={() => setOpen(null)} />}
    </div>
  );
}

function OrderPanel({ order, projectId, onClose }: { order: ProductionRow; projectId: string; onClose: () => void }) {
  const [d, setD] = useState<OrderDetail | null | "failed">(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/production-orders/${order.id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j: OrderDetail | null) => { if (live) setD(j ?? "failed"); });
    return () => { live = false; };
  }, [order.id]);
  const read = d !== null && d !== "failed" ? d : null;
  return (
    <SidePanel title={`Production order ${order.order_ref}`} subtitle={order.item_name ?? order.item_ref ?? undefined} onClose={onClose}
      actions={<Button size="sm" href={`/production-orders?project=${projectId}&order=${order.id}`} style={{ minHeight: 40 }}>See the floor</Button>}>
      <OrderVisual order={order} late={order.late} ops={read?.ops ?? []} opsState={d === null ? "loading" : read?.opsRead ? "read" : "none"} bedLabel={read?.bedLabel ?? null} />
    </SidePanel>
  );
}
