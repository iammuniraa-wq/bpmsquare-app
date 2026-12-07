"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { c, pillar } from "@/lib/theme";
import { ROUTES } from "@/lib/constants";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { PV_TIPS } from "@/lib/productionVisualize/tips";
import { STAGES, stageOf, type VOrder } from "@/lib/productionVisualize/pure";
import type { FloorOrder, VisualizeData } from "@/lib/productionVisualize/data";
import { statusLabel } from "@/lib/erpInsights/pure";

const FloorScene = dynamic(() => import("./FloorScene"), { ssr: false, loading: () => <div style={{ height: 420, color: c.muted, fontSize: 13 }}>Loading the floor…</div> });

const TABS = ["floor", "list", "project"] as const;
const stageTone = (s: number | null) => (s === null ? "blue" : s >= 5 ? "green" : s === 4 ? "amber" : "blue") as "blue" | "amber" | "green";
const day = (d: string | null) => d ?? "—";
const qty = (n: number | null) => (n === null ? "—" : n.toLocaleString("en", { maximumFractionDigits: 3 }));
const asOfText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "not read yet");

function Pill({ text }: { text: string }) {
  return <span style={{ fontSize: 11, fontWeight: 600, padding: "1px 8px", borderRadius: 999, border: `1px dashed ${c.line}`, color: c.hint, whiteSpace: "nowrap" }}>{text}</span>;
}

export default function ProductionClient({ data }: { data: VisualizeData }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [tab, setTab] = useUrlTab(TABS);
  const [noGl, setNoGl] = useState(false);

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null) q.delete(k); else q.set(k, v); }
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  };
  const stageNow = sp.get("stage");
  const lateOn = sp.get("late") === "1";
  const projectNow = sp.get("project") ?? "";
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  const chip = (on: boolean): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, padding: "0 14px", borderRadius: 999, fontSize: 14, fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap",
    background: on ? c.accentbg : c.panel, color: c.ink, boxShadow: `inset 0 0 0 1px ${on ? c.accent : c.line}`,
  });

  if (!data.ready) {
    return <EmptyState title="Not read yet" text="The production orders have not been read from Finance & Operations. Read them on the Integration middleware page, then come back." action={<Link href={`${ROUTES.settingsMiddleware}?tab=resync`} style={{ color: c.accent, fontWeight: 600 }}>Open Integration middleware</Link>} />;
  }

  const sel = data.selected;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 14, color: c.muted }}>
        <span><b style={{ color: c.ink }}>{data.open.toLocaleString("en")}</b> open</span>
        <Link href={href({ late: lateOn ? null : "1", page: null })} style={{ ...chip(lateOn), color: pillar.red.fg }} data-guide="pv-late">Late · {data.late.toLocaleString("en")}</Link>
        <InfoTip label="Late">{PV_TIPS.late}</InfoTip>
        <span style={{ flex: 1 }} />
        <span>D365 copy · as of {asOfText(data.asOf)} · read-only</span>
        <InfoTip label="D365 copy">{PV_TIPS.asOf}</InfoTip>
      </div>

      <div data-guide="pv-stages" style={{ display: "flex", gap: 6, overflowX: "auto", alignItems: "center" }}>
        <InfoTip label="Stages">{PV_TIPS.stages}</InfoTip>
        {data.stages.map((s, i) => (
          <Link key={s.label} href={href({ stage: stageNow === String(i) ? null : String(i), page: null })} aria-pressed={stageNow === String(i)} style={chip(stageNow === String(i))}>{s.label} <b>{s.count.toLocaleString("en")}</b></Link>
        ))}
        {data.other > 0 && <span style={{ fontSize: 13, color: c.hint, whiteSpace: "nowrap" }}>other {data.other}</span>}
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select aria-label="Project" value={projectNow} data-guide="pv-project" onChange={(e) => router.push(href({ project: e.target.value || null, page: null }))}
          style={{ minHeight: 44, padding: "0 12px", borderRadius: 999, border: `1px solid ${c.line}`, background: c.panel, color: c.ink, fontSize: 14 }}>
          <option value="">All projects</option>
          {data.projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {(stageNow || lateOn || projectNow) && <Link href={href({ stage: null, late: null, project: null, page: null })} style={{ fontSize: 14, color: c.accent, fontWeight: 600 }}>Clear filters</Link>}
      </div>

      <Tabs tabs={[{ id: "floor", label: "3D shop floor" }, { id: "list", label: "Orders list", count: undefined }, { id: "project", label: "By project" }]} value={tab} onChange={setTab} label="Views" />

      <div className="pv-layout">
        <div style={{ minWidth: 0 }}>
          {tab === "floor" && (
            <Card>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, fontSize: 14, fontWeight: 600 }}>
                Shop floor · {data.slots.length} beds <InfoTip label="Shop floor">{data.slots.length ? PV_TIPS.floor : PV_TIPS.noBeds}</InfoTip>
              </div>
              {data.slots.length > 0 && !noGl
                ? <FloorScene slots={data.slots} orders={data.floor} selectedId={sel?.order.id ?? null} onPick={(id) => router.push(href({ order: id }), { scroll: false })} onUnavailable={() => setNoGl(true)} label="3D shop floor: beds with the scheduled and started production orders on them" />
                : <FlatGrid orders={data.floor} onPick={(id) => href({ order: id })} />}
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12, color: c.muted, paddingTop: 10 }}>
                <span>Blue planned</span><span>Orange started</span><span>Red dot late</span>
                {data.floor.some((o) => !o.bed) && data.slots.length > 0 && <span>{data.floor.filter((o) => !o.bed).length} orders have no bed yet</span>}
              </div>
            </Card>
          )}

          {tab === "list" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-guide="pv-list">
              {data.rows.length === 0 && <EmptyState title="No orders match" text="Clear the filters to see every order." />}
              {data.rows.map((o) => (
                <Link key={o.id} href={href({ order: o.id })} scroll={false} style={{ display: "flex", gap: 12, padding: 14, minHeight: 44, borderRadius: 14, background: c.panel, boxShadow: `inset 0 0 0 1px ${o.id === sel?.order.id ? c.accent : c.line}`, color: c.ink, textDecoration: "none", fontSize: 14 }}>
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ fontVariantNumeric: "tabular-nums" }}>{o.order_ref}</b>{o.late && <StatusPill label="Late" tone="red" />}<span style={{ flex: 1 }} /><span style={{ color: o.late ? pillar.red.fg : c.muted }}>{day(o.due_date)}</span></span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.item_name ?? o.item_ref ?? "—"}</span>
                    <span style={{ color: c.muted }}><StatusPill label={statusLabel(o.status)} tone={stageTone(stageOf(o.status))} /> · qty {qty(o.qty)}</span>
                  </span>
                </Link>
              ))}
              {pages > 1 && (
                <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", fontSize: 14 }}>
                  {data.page > 1 ? <Link href={href({ page: String(data.page - 1) })} style={chip(false)}>Previous</Link> : <span />}
                  <span>Page {data.page} of {pages} · {data.total.toLocaleString("en")} orders</span>
                  {data.page < pages ? <Link href={href({ page: String(data.page + 1) })} style={chip(false)}>Next</Link> : <span />}
                </div>
              )}
            </div>
          )}

          {tab === "project" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-guide="pv-projects">
              {data.groups.map((g) => (
                <Link key={g.id ?? "none"} href={href({ project: g.id, tab: "list", page: null })} style={{ display: "flex", gap: 12, alignItems: "center", minHeight: 44, padding: 14, borderRadius: 14, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, color: c.ink, textDecoration: "none", fontSize: 14 }}>
                  <b style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{g.label}</b>
                  <span>{g.open} open</span><span style={{ color: g.late ? pillar.red.fg : c.muted }}>{g.late} late</span><span style={{ color: c.muted }}>{g.finished.toLocaleString("en")} finished</span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {sel && <OrderPanel sel={sel} close={href({ order: null })} />}
      </div>
      <style>{`.pv-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}@media(min-width:900px){.pv-layout:has(.pv-panel){grid-template-columns:minmax(0,1fr) 380px}}`}</style>
    </div>
  );
}

function FlatGrid({ orders, onPick }: { orders: FloorOrder[]; onPick: (id: string) => string }) {
  if (!orders.length) return <EmptyState title="Nothing on the floor" text="No scheduled or started production orders." />;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 8 }}>
      {STAGES.map((label, i) => {
        const here = orders.filter((o) => o.stage === i);
        if (!here.length) return null;
        return (
          <div key={label} style={{ gridColumn: "1 / -1" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: ".06em", padding: "6px 0" }}>{label} · {here.length}</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {here.slice(0, 80).map((o) => <Link key={o.id} href={onPick(o.id)} scroll={false} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 12px", borderRadius: 10, fontSize: 13, textDecoration: "none", color: c.ink, boxShadow: `inset 0 0 0 1px ${o.late ? pillar.red.base : c.line}`, background: c.panel }}>{o.order_ref}</Link>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const PTABS = ["overview", "bom", "route", "cost"] as const;

function OrderPanel({ sel, close }: { sel: NonNullable<VisualizeData["selected"]>; close: string }) {
  const [t, setT] = useUrlTab(PTABS, "ptab");
  const o: VOrder = sel.order;
  const stage = stageOf(o.status);
  const row = (k: string, v: React.ReactNode, tag?: string) => (
    <div style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, borderBottom: `1px solid ${c.line}`, fontSize: 14 }}>
      <span style={{ flex: 1, color: c.muted }}>{k}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{v}</span>{tag && <Pill text={tag} />}
    </div>
  );
  return (
    <aside className="pv-panel" data-guide="pv-panel" style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16, borderRadius: 16, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, alignSelf: "start" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Link href={close} scroll={false} style={{ color: c.accent, fontWeight: 600, fontSize: 14, minHeight: 44, display: "inline-flex", alignItems: "center" }}>Close</Link>
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 12, color: c.hint }}>D365 copy · read-only</span>
      </div>
      <div>
        <div style={{ fontSize: 13, color: c.muted }}>Production order {o.order_ref}</div>
        <h2 style={{ margin: "4px 0", fontSize: 18 }}>{o.item_name ?? o.item_ref ?? o.order_ref}</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}><StatusPill label={statusLabel(o.status)} tone={stageTone(stage)} />{sel.late && <StatusPill label="Late" tone="red" />}</div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {sel.drawing && <Link href={ROUTES.drawing(sel.drawing.id)} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 12, background: c.accentbg, color: c.ink, fontWeight: 600, fontSize: 14, textDecoration: "none" }}>Drawing {sel.drawing.drawing_no}</Link>}
        {o.project_id && <Link href={ROUTES.contractProject(o.project_id)} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 12, background: c.accentbg, color: c.ink, fontWeight: 600, fontSize: 14, textDecoration: "none" }}>Project {sel.projectLabel ?? o.project_ref}</Link>}
      </div>
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: ".06em" }}>Progress <InfoTip label="Progress">{PV_TIPS.progress}</InfoTip><span style={{ flex: 1 }} /><span style={{ textTransform: "none", fontWeight: 400 }}>{stage === null ? "other status" : `Stage ${stage + 1} of 7`}</span></div>
        <div role="img" aria-label={stage === null ? "Stage unknown" : `Stage ${stage + 1} of 7: ${STAGES[stage]}`} style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))", gap: 4, marginTop: 8 }}>
          {STAGES.map((s, i) => <span key={s} style={{ height: 10, borderRadius: 99, background: stage !== null && i <= stage ? (sel.late ? pillar.red.base : pillar.blue.base) : c.line }} />)}
        </div>
      </div>
      <Tabs tabs={[{ id: "overview", label: "Overview" }, { id: "bom", label: "BOM" }, { id: "route", label: "Route & job" }, { id: "cost", label: "Cost" }]} value={t} onChange={setT} label="Order details" />
      {t === "overview" && (
        <div>
          {row("Delivery", <span style={{ color: sel.late ? pillar.red.fg : undefined }}>{day(o.due_date)}</span>)}
          {row("Started", day(o.started_at))}
          {row("Quantity", qty(o.qty))}
          {row("Remaining", qty(o.qty_remaining))}
          {row("Item", o.item_ref ?? "—")}
          {row("Operation", sel.opsRead ? sel.ops.map((x) => x.operation_name ?? x.operation_id).filter(Boolean).slice(0, 2).join(", ") || "—" : "not read yet", sel.opsRead ? undefined : "new read")}
          {row("Item BOM lines", sel.bomRead ? sel.bom.length : "not read yet", sel.bomRead ? undefined : "new read")}
        </div>
      )}
      {t === "bom" && (sel.bomRead
        ? <div><div style={{ fontSize: 12, color: c.hint }}>Item BOM <InfoTip label="Item BOM">{PV_TIPS.bom}</InfoTip></div>{sel.bom.map((b) => row(`${b.line_no ?? ""} ${b.item_name ?? b.item_ref ?? ""}`.trim(), `${qty(b.qty)} ${b.unit ?? ""}`))}</div>
        : <NotRead text={PV_TIPS.notRead} />)}
      {t === "route" && (sel.ops.length
        ? <div>{sel.ops.map((x) => row(`${x.operation_no ?? ""} ${x.operation_name ?? x.operation_id ?? ""}`.trim(), `${x.resource_ref ?? "—"}${x.hours !== null ? ` · ${qty(x.hours)} h` : ""}`))}</div>
        : <NotRead text={PV_TIPS.notRead} />)}
      {t === "cost" && <NotRead text={PV_TIPS.cost} label="Estimated cost: not read yet" />}
    </aside>
  );
}

function NotRead({ text, label = "Not read yet" }: { text: string; label?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 14, borderRadius: 12, border: `1px dashed ${c.line}`, fontSize: 14, color: c.muted }}>
      <span style={{ flex: 1 }}>{label}</span><InfoTip label={label}>{text}</InfoTip>
    </div>
  );
}
