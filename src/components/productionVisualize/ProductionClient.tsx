"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { c, pillar } from "@/lib/theme";
import { ROUTES } from "@/lib/constants";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { LEGEND } from "@/lib/productionVisualize/colors";
import { PV_TIPS } from "@/lib/productionVisualize/tips";
import { STAGES, stageOf, type VOrder } from "@/lib/productionVisualize/pure";
import type { FloorOrder, OrderDetail, VisualizeData } from "@/lib/productionVisualize/data";
import type { BedSlot } from "@/lib/productionVisualize/pure";
import OrderVisual from "./OrderVisual";

const FloorScene = dynamic(() => import("./FloorScene"), { ssr: false, loading: () => <div style={{ padding: 16, color: "#9fb3d9", fontSize: 13 }}>Loading the floor…</div> });

// Projects first: pick a project, see its orders, pick an order (owner 2026-12-07). The 3D floor is last.
const TABS = ["project", "list", "floor"] as const;
const d365Status = (s: string | null | undefined) => s?.trim() || "No status";
const stageTone = (s: number | null) => (s === null ? "blue" : s >= 5 ? "green" : s === 4 ? "amber" : "blue") as "blue" | "amber" | "green";
const day = (d: string | null) => d ?? "—";
const qty = (n: number | null) => (n === null ? "—" : n.toLocaleString("en", { maximumFractionDigits: 3 }));
const asOfText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "not read yet");
const NOT_LOADED = "Not loaded yet";

type Loaded = { id: string; state: "loading" | "ok" | "error"; d: OrderDetail | null };

export default function ProductionClient({ data }: { data: VisualizeData }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [tab, setTab] = useUrlTab(TABS);
  const [noGl, setNoGl] = useState(false);
  const [pending, start] = useTransition();
  const [selId, setSelId] = useState<string | null>(data.initialOrder);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null) q.delete(k); else q.set(k, v); }
    const s = q.toString();
    return s ? `${path}?${s}` : path;
  };
  const go = (url: string) => start(() => router.push(url, { scroll: false }));
  const nav = (url: string) => (e: React.MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); go(url); };

  // Opening an order never re-runs the page: the panel fetches that one order and the URL is updated in place.
  const open = (id: string | null) => {
    setSelId(id);
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("order", id); else url.searchParams.delete("order");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch { /* the URL is a convenience */ }
  };
  useEffect(() => {
    if (!selId) { setLoaded(null); return; }
    const ctl = new AbortController();
    setLoaded({ id: selId, state: "loading", d: null });
    fetch(`/api/production-orders/${selId}`, { signal: ctl.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as OrderDetail) : null))
      .then((d) => setLoaded({ id: selId, state: d ? "ok" : "error", d }))
      .catch((e) => { if ((e as Error).name !== "AbortError") setLoaded({ id: selId, state: "error", d: null }); });
    return () => ctl.abort();
  }, [selId]);

  // Searching an order number that matches one order opens it straight away, inside its own project.
  const qNow = sp.get("q") ?? "";
  useEffect(() => {
    if (!qNow || selId || data.rows.length !== 1) return;
    const hit = data.rows[0];
    open(hit.id);
    if (hit.project_id) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("project", hit.project_id);
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      } catch { /* the URL is a convenience */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qNow, data.rows]);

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

  const base: (VOrder & { late: boolean }) | undefined = selId ? data.floor.find((o) => o.id === selId) ?? data.rows.find((o) => o.id === selId) : undefined;
  const floorSel = selId ? data.floor.find((o) => o.id === selId) : undefined;
  // An order opened in the page may not be among the orders the server drew; re-read with it so the floor puts it first.
  const pickTab = (t: string) => {
    setTab(t);
    if (t === "floor" && selId && !floorSel) go(href({ tab: "floor", order: selId }));
  };
  const asOfLine = <div style={{ fontSize: 12, color: c.hint, paddingTop: 10, display: "flex", gap: 6, alignItems: "center" }}>D365 copy · as of {asOfText(data.asOf)} · read-only <InfoTip label="D365 copy">{PV_TIPS.asOf}</InfoTip></div>;

  // Selecting an order (from the list or a project) opens it on its own: the order drawn on the left, its card on the right.
  if (selId && tab !== "floor") {
    const d = loaded?.state === "ok" && loaded.id === selId ? loaded.d : null;
    const o = d?.order ?? base;
    const late = d?.late ?? base?.late ?? false;
    const bed = d?.bedLabel ?? (floorSel?.bed && floorSel.bed !== "__unassigned" ? data.slots.find((s) => s.id === floorSel.bed)?.label ?? null : null);
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button type="button" onClick={() => { open(null); if (qNow) go(href({ q: null, order: null, page: null, tab: "list" })); }} style={{ color: c.accent, fontWeight: 600, fontSize: 14, minHeight: 44, background: "none", border: 0, cursor: "pointer", padding: 0 }}>{projectNow ? "← Orders of this project" : "← All orders"}</button>
          {o && <span style={{ fontSize: 14, color: c.muted }}>Production order <b style={{ color: c.ink }}>{o.order_ref}</b></span>}
        </div>
        <div className="pv-detail">
          {o ? <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
            {!noGl && (() => {
              const bedId = d?.bed ?? floorSel?.bed ?? null;
              const slot = bedId ? data.slots.find((s) => s.id === bedId) : undefined;
              if (!slot) return null;
              const sel: FloorOrder = floorSel ?? { ...o, stage: stageOf(o.status) ?? 0, late, bed: slot.id, hours: d?.hours ?? null, op: d?.op ?? null };
              return <OrderBed3D slot={slot} orders={data.floor} selected={sel} onPick={(id) => open(id)} onUnavailable={() => setNoGl(true)} />;
            })()}
            <OrderVisual order={o} late={late} ops={d?.ops ?? []} opsState={loaded?.state === "loading" ? "loading" : d?.opsRead ? "read" : "none"} bedLabel={bed}
            onFloor={data.slots.length > 0 ? () => pickTab("floor") : undefined} />
          </div>
            : <div style={{ color: c.muted, fontSize: 14 }}>{loaded?.state === "error" ? "This order could not be loaded." : "Loading…"}</div>}
          <OrderPanel base={base} loaded={loaded} showProgress={false} />
        </div>
        {asOfLine}
        <style>{`.pv-detail{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;align-items:start}@media(min-width:900px){.pv-detail{grid-template-columns:minmax(0,1fr) 420px}}
          .pv-stage{position:relative;border-radius:16px;overflow:hidden;background:#0b1530}
          .pv-legend{position:absolute;top:10px;right:10px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end;max-width:calc(100% - 20px)}
          .pv-chip{display:inline-flex;align-items:center;gap:6px;background:rgba(11,21,48,.86);border:1px solid #35508a;border-radius:999px;padding:4px 10px;font-size:12px;color:#e6eeff}
          .pv-chip i{width:10px;height:10px;border-radius:3px;display:inline-block}
          .pv-hint{position:absolute;left:12px;bottom:8px;font-size:12px;color:#8fa6d4;pointer-events:none;max-width:calc(100% - 24px)}`}</style>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, opacity: pending ? 0.6 : 1, transition: "opacity .15s" }} aria-busy={pending}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 14, color: c.muted }}>
        <span><b style={{ color: c.ink }}>{data.open.toLocaleString("en")}</b> open</span>
        <Link href={href({ late: lateOn ? null : "1", page: null })} onClick={nav(href({ late: lateOn ? null : "1", page: null }))} style={{ ...chip(lateOn), color: pillar.red.fg }} data-guide="pv-late">Late · {data.late.toLocaleString("en")}</Link>
        <InfoTip label="Late">{PV_TIPS.late}</InfoTip>
        {pending && <span role="status">Updating…</span>}
      </div>

      <div data-guide="pv-stages" style={{ display: "flex", gap: 6, overflowX: "auto", alignItems: "center" }}>
        <InfoTip label="Stages">{PV_TIPS.stages}</InfoTip>
        {data.stages.map((s, i) => {
          const u = href({ stage: stageNow === String(i) ? null : String(i), page: null });
          return <Link key={s.label} href={u} onClick={nav(u)} aria-pressed={stageNow === String(i)} style={chip(stageNow === String(i))}>{s.label} <b>{s.count.toLocaleString("en")}</b></Link>;
        })}
        {data.other > 0 && <span style={{ fontSize: 13, color: c.hint, whiteSpace: "nowrap" }}>other {data.other}</span>}
      </div>

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <select aria-label="Project" value={projectNow} data-guide="pv-project" onChange={(e) => go(href({ project: e.target.value || null, page: null }))}
          style={{ minHeight: 44, padding: "0 12px", borderRadius: 999, border: `1px solid ${c.line}`, background: c.panel, color: c.ink, fontSize: 14 }}>
          <option value="">All projects</option>
          {data.projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <form role="search" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("q") ?? "").trim(); go(href({ q: v || null, page: null, order: null, tab: "list", ...(v ? { project: null } : {}) })); }} style={{ display: "flex", gap: 6, flex: "1 1 220px", maxWidth: 420 }}>
          <input name="q" type="search" defaultValue={sp.get("q") ?? ""} placeholder="Order number, item or drawing" aria-label="Find a production order" data-guide="pv-search"
            style={{ flex: 1, minWidth: 0, minHeight: 44, padding: "0 14px", borderRadius: 999, border: `1px solid ${c.line}`, background: c.panel, color: c.ink, fontSize: 14 }} />
          <button type="submit" style={{ minHeight: 44, padding: "0 16px", borderRadius: 999, border: 0, background: c.accent, color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>Find</button>
        </form>
        {(stageNow || lateOn || projectNow || sp.get("q")) && <Link href={href({ stage: null, late: null, project: null, q: null, page: null })} onClick={nav(href({ stage: null, late: null, project: null, q: null, page: null }))} style={{ fontSize: 14, color: c.accent, fontWeight: 600 }}>Clear filters</Link>}
      </div>

      <Tabs tabs={[{ id: "project", label: "Projects" }, { id: "list", label: "Orders" }, { id: "floor", label: "3D shop floor" }]} value={tab} onChange={pickTab} label="Views" />

      <div className="pv-layout">
        <div style={{ minWidth: 0 }}>
          {tab === "floor" && (
            <div className="pv-stage" data-guide="pv-scene">
              {!noGl && data.slots.length > 0 && <FloorScene slots={data.slots} hall={data.hall} orders={data.floor} selectedId={selId} onPick={(id) => open(id)} onUnavailable={() => setNoGl(true)} label="3D shop floor: casting beds with the open production orders lying on them" />}
              {(noGl || data.slots.length === 0) && (
                <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#cfe0ff", textAlign: "center", padding: 24, fontSize: 14 }}>
                  <div>{noGl ? "The 3D view needs WebGL, which this browser does not offer." : "No open orders to draw on the floor."}<br /><button type="button" onClick={() => setTab("list")} style={{ marginTop: 10, minHeight: 44, padding: "0 16px", borderRadius: 999, border: "1px solid #5d7fc0", background: "transparent", color: "#cfe0ff", fontWeight: 600, cursor: "pointer" }}>Open the orders</button></div>
                </div>
              )}
              <div className="pv-tiles">
                {selId && (() => {
                  const d = loaded?.state === "ok" ? loaded.d : null;
                  const o = d?.order ?? base;
                  const bed = d?.bedLabel ?? (floorSel?.bed && floorSel.bed !== "__unassigned" ? data.slots.find((s) => s.id === floorSel.bed)?.label : null) ?? null;
                  const hours = d?.hours ?? floorSel?.hours ?? null;
                  const op = d?.op ?? floorSel?.op ?? null;
                  return (
                    <>
                      <Tile k="Order" v={o?.order_ref ?? "…"} />
                      <Tile k="Bed" v={bed ?? "—"} />
                      <Tile k="Planned hours" v={hours === null ? "—" : `${qty(hours)} h`} sub={op ?? undefined} />
                      <Tile k="Status in D365" v={o ? d365Status(o.status) : "…"} />
                    </>
                  );
                })()}
              </div>
              <div className="pv-legend">
                {LEGEND.map((l) => <span key={l.id} className="pv-chip"><i style={{ background: l.css }} />{l.label}</span>)}
                <InfoTip label="Shop floor">{data.resourcesRead ? PV_TIPS.floor : PV_TIPS.noBeds}</InfoTip>
              </div>
              <div className="pv-hint">Drag to rotate · scroll to zoom · click a panel for details{data.hidden + data.unassigned > 0 ? ` · ${data.unassigned.toLocaleString("en")} without a bed${data.hidden ? `, ${data.hidden.toLocaleString("en")} not drawn` : ""}` : ""}</div>
            </div>
          )}

          {tab === "list" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-guide="pv-list">
              {projectNow && (() => {
                const back = href({ project: null, tab: null, page: null, order: null });
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 14 }}>
                    <Link href={back} onClick={nav(back)} style={{ color: c.accent, fontWeight: 600, minHeight: 44, display: "inline-flex", alignItems: "center" }}>← All projects</Link>
                    <span style={{ color: c.muted }}>Orders of <b style={{ color: c.ink }}>{data.projects.find((p) => p.id === projectNow)?.label ?? "this project"}</b> · {data.total.toLocaleString("en")}</span>
                  </div>
                );
              })()}
              {data.rows.length === 0 && <EmptyState title="No orders match" text="Clear the filters to see every order." />}
              {data.rows.map((o) => (
                <button key={o.id} type="button" onClick={() => open(o.id)} style={{ display: "flex", gap: 12, padding: 14, minHeight: 44, borderRadius: 14, background: c.panel, boxShadow: `inset 0 0 0 1px ${o.id === selId ? c.accent : c.line}`, color: c.ink, textAlign: "left", border: 0, cursor: "pointer", fontSize: 14, font: "inherit" }}>
                  <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ display: "flex", gap: 8, alignItems: "center" }}><b style={{ fontVariantNumeric: "tabular-nums" }}>{o.order_ref}</b>{o.late && <StatusPill label="Late" tone="red" />}<span style={{ flex: 1 }} /><span style={{ color: o.late ? pillar.red.fg : c.muted }}>{day(o.due_date)}</span></span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{o.item_name ?? o.item_ref ?? "—"}</span>
                    <span style={{ color: c.muted }}><StatusPill label={d365Status(o.status)} tone={stageTone(stageOf(o.status))} /> · qty {qty(o.qty)}</span>
                  </span>
                </button>
              ))}
              {pages > 1 && (
                <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", fontSize: 14 }}>
                  {data.page > 1 ? <Link href={href({ page: String(data.page - 1) })} onClick={nav(href({ page: String(data.page - 1) }))} style={chip(false)}>Previous</Link> : <span />}
                  <span>Page {data.page} of {pages} · {data.total.toLocaleString("en")} orders</span>
                  {data.page < pages ? <Link href={href({ page: String(data.page + 1) })} onClick={nav(href({ page: String(data.page + 1) }))} style={chip(false)}>Next</Link> : <span />}
                </div>
              )}
            </div>
          )}

          {tab === "project" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-guide="pv-projects">
              {data.groups.map((g) => {
                const u = href({ project: g.id, tab: "list", page: null, order: null });
                return (
                  <Link key={g.id ?? "none"} href={u} onClick={nav(u)} style={{ display: "flex", gap: 12, alignItems: "center", minHeight: 44, padding: 14, borderRadius: 14, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, color: c.ink, textDecoration: "none", fontSize: 14 }}>
                    <b style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{g.label}</b>
                    <span>{g.open} open</span><span style={{ color: g.late ? pillar.red.fg : c.muted }}>{g.late} late</span>
                  </Link>
                );
              })}
            </div>
          )}
          {asOfLine}
        </div>

        {selId && <OrderPanel base={base} loaded={loaded} close={() => open(null)} />}
      </div>
      <style>{`
        .pv-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
        @media(min-width:900px){.pv-layout:has(.pv-panel){grid-template-columns:minmax(0,1fr) 420px}}
        .pv-stage{position:relative;height:min(62vh,640px);min-height:380px;border-radius:16px;overflow:hidden;background:#0b1530}
        .pv-tiles{position:absolute;top:10px;left:10px;display:flex;gap:8px;flex-wrap:wrap;max-width:calc(100% - 20px);pointer-events:none}
        .pv-tile{background:rgba(11,21,48,.86);border:1px solid #35508a;border-radius:12px;padding:8px 12px;min-width:92px;color:#e6eeff}
        .pv-tile small{display:block;font-size:11px;color:#8fa6d4;text-transform:uppercase;letter-spacing:.05em}
        .pv-tile b{font-size:16px}.pv-tile span{display:block;font-size:12px;color:#8fa6d4}
        .pv-legend{position:absolute;top:10px;right:10px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
        .pv-tiles:not(:empty)~.pv-legend{top:auto;bottom:34px}
        .pv-chip{display:inline-flex;align-items:center;gap:6px;background:rgba(11,21,48,.86);border:1px solid #35508a;border-radius:999px;padding:4px 10px;font-size:12px;color:#e6eeff}
        .pv-chip i{width:10px;height:10px;border-radius:3px;display:inline-block}
        .pv-hint{position:absolute;left:12px;bottom:8px;font-size:12px;color:#8fa6d4;pointer-events:none;max-width:calc(100% - 24px)}
        @media(max-width:899px){.pv-panel{position:static}}
      `}</style>
    </div>
  );
}

// The chosen order on its own casting bed in 3D: only that bed and the orders lying on it, the chosen one highlighted.
function OrderBed3D({ slot, orders, selected, onPick, onUnavailable }: { slot: BedSlot; orders: FloorOrder[]; selected: FloorOrder; onPick: (id: string) => void; onUnavailable: () => void }) {
  const slots = useMemo(() => [{ ...slot, x: 0, z: 0 }], [slot]);
  const onBed = useMemo(() => {
    const list = orders.filter((f) => f.bed === slot.id && f.id !== selected.id);
    return [{ ...selected, bed: slot.id }, ...list].slice(0, 12);
  }, [orders, slot.id, selected]);
  const hall = useMemo(() => ({ width: 16, depth: 8 }), []);
  return (
    <div className="pv-stage" style={{ height: 300, minHeight: 260 }} data-guide="pv-order-3d">
      <FloorScene slots={slots} hall={hall} orders={onBed} selectedId={selected.id} onPick={onPick} onUnavailable={onUnavailable} label={`Production order ${selected.order_ref} on casting bed ${slot.label}`} />
      <div className="pv-legend">
        <span className="pv-chip"><i style={{ background: "#22d3ee" }} />This order</span>
        {LEGEND.map((l) => <span key={l.id} className="pv-chip"><i style={{ background: l.css }} />{l.label}</span>)}
      </div>
      <div className="pv-hint">Bed {slot.label} · {onBed.length} order{onBed.length === 1 ? "" : "s"} on it · click a panel to open it · drag to rotate</div>
    </div>
  );
}

function Tile({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return <div className="pv-tile"><small>{k}</small><b>{v}</b>{sub && <span>{sub}</span>}</div>;
}

const PTABS = ["overview", "bom", "route", "cost"] as const;

function OrderPanel({ base, loaded, close, showProgress = true }: { base: (VOrder & { late: boolean }) | undefined; loaded: Loaded | null; close?: () => void; showProgress?: boolean }) {
  const [t, setT] = useUrlTab(PTABS, "ptab");
  const d = loaded?.state === "ok" ? loaded.d : null;
  const o: VOrder | undefined = d?.order ?? base;
  const late = d?.late ?? base?.late ?? false;
  const stage = o ? stageOf(o.status) : null;
  const row = (k: React.ReactNode, v: React.ReactNode) => (
    <div style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, borderBottom: `1px solid ${c.line}`, fontSize: 14 }}>
      <span style={{ flex: 1, color: c.muted }}>{k}</span><span style={{ fontWeight: 600, textAlign: "right" }}>{v}</span>
    </div>
  );
  const wait = loaded?.state === "loading";
  const part = (v: React.ReactNode) => (wait ? "Loading…" : v);
  return (
    <aside className="pv-panel" data-guide="pv-panel" style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16, borderRadius: 16, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, alignSelf: "start", minWidth: 0 }}>
      {close && <button type="button" onClick={close} style={{ alignSelf: "flex-start", color: c.accent, fontWeight: 600, fontSize: 14, minHeight: 44, background: "none", border: 0, cursor: "pointer", padding: 0 }}>← All orders</button>}
      {!o && <div style={{ color: c.muted, fontSize: 14 }}>{loaded?.state === "error" ? "This order could not be loaded." : "Loading…"}</div>}
      {o && (
        <>
          <div>
            <div style={{ fontSize: 13, color: c.muted }}>Production order {o.order_ref}</div>
            <h2 style={{ margin: "4px 0", fontSize: 20 }}>{o.item_name ?? o.item_ref ?? o.order_ref}</h2>
            <div style={{ fontSize: 13, color: c.muted }}>{[o.item_ref, o.qty !== null ? `qty ${qty(o.qty)}` : null].filter(Boolean).join(" · ")}</div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}><StatusPill label={d365Status(o.status)} tone={stageTone(stage)} />{late && <StatusPill label="Late" tone="red" />}</div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {d?.drawing && <Link href={ROUTES.drawing(d.drawing.id)} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 12, background: c.accentbg, color: c.ink, fontWeight: 600, fontSize: 14, textDecoration: "none" }}>Drawing {d.drawing.drawing_no}</Link>}
            {o.project_id && <Link href={ROUTES.contractProject(o.project_id)} style={{ minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 12, background: c.accentbg, color: c.ink, fontWeight: 600, fontSize: 14, textDecoration: "none" }}>Project {d?.projectLabel ?? o.project_ref}</Link>}
          </div>
          <Tabs tabs={[{ id: "overview", label: "Overview" }, { id: "bom", label: "BOM" }, { id: "route", label: "Route & job" }, { id: "cost", label: "Cost" }]} value={t} onChange={setT} label="Order details" />
          {t === "overview" && (
            <>
              {showProgress && <div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: ".06em" }}>Progress <InfoTip label="Progress">{PV_TIPS.progress}</InfoTip></div>
                <div role="img" aria-label={stage === null ? "Stage unknown" : `Stage: ${STAGES[stage]}`} style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))", gap: 4, marginTop: 8 }}>
                  {STAGES.map((s, i) => <span key={s} style={{ height: 10, borderRadius: 99, background: stage !== null && i <= stage ? (late ? pillar.red.base : pillar.blue.base) : c.line }} />)}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: c.hint, marginTop: 4 }}><span>Created</span><span>Scheduled</span><span>Started</span><span>Ended</span></div>
              </div>}
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: ".06em" }}>Details</div>
                {row("Casting bed", part(d?.bedLabel ?? "—"))}
                {d?.plan && row(<>In the plan <InfoTip label="In the plan">{PV_TIPS.plan}</InfoTip></>, <PlanPlaces plan={d.plan} />)}
                {row("Operation", part(d?.op ?? NOT_LOADED))}
                {row("Planned time", part(d?.hours != null ? `${qty(d.hours)} h` : NOT_LOADED))}
                {row("Status in D365", d365Status(o.status))}
                {row("Delivery", <span style={{ color: late ? pillar.red.fg : undefined }}>{day(o.due_date)}</span>)}
                {row("BOM lines", part(d?.bomRead ? d.bom.length : NOT_LOADED))}
                {row("Estimated cost", "not read")}
              </div>
            </>
          )}
          {t === "bom" && (wait ? <Note text="Loading…" /> : d?.bomRead
            ? <div><div style={{ fontSize: 12, color: c.hint }}>Item BOM <InfoTip label="Item BOM">{PV_TIPS.bom}</InfoTip></div>{d.bom.map((b) => row(`${b.line_no ?? ""} ${b.item_name ?? b.item_ref ?? ""}`.trim(), `${qty(b.qty)} ${b.unit ?? ""}`))}</div>
            : <Note text="BOM not linked yet" tip={PV_TIPS.bomNotLinked} />)}
          {t === "route" && (wait ? <Note text="Loading…" /> : d?.ops.length
            ? <div>{d.ops.map((x) => row(`${x.operation_no ?? ""} ${x.resource_ref ?? x.operation_name ?? ""}`.trim(), `${x.status ?? "—"}${x.hours !== null ? ` · ${qty(x.hours)} h` : ""}`))}</div>
            : <Note text={NOT_LOADED} tip={PV_TIPS.notRead} />)}
          {t === "cost" && <Note text="Estimated cost: not read yet" tip={PV_TIPS.cost} />}
        </>
      )}
      <div style={{ fontSize: 12, color: c.hint }}>D365 copy · read-only</div>
    </aside>
  );
}

/** The places the production plan gives an order: "T301A, BAY-3, 22 Dec". */
function PlanPlaces({ plan }: { plan: NonNullable<OrderDetail["plan"]> }) {
  const text = (p: (typeof plan.places)[number]) => [p.table ?? `mould ${p.mould}`, p.bay, new Date(`${p.date}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }), p.pieces > 1 ? `${p.pieces} pieces` : null].filter(Boolean).join(", ");
  return <Link href={ROUTES.productionPlan} data-guide="pv-plan" style={{ color: c.accent, fontWeight: 600, textDecoration: "none" }}>
    {plan.places.slice(0, 3).map((p) => <span key={`${p.date}|${p.mould}`} style={{ display: "block" }}>{text(p)}</span>)}
    {plan.places.length > 3 && <span style={{ display: "block" }}>and {plan.places.length - 3} more</span>}
  </Link>;
}

function Note({ text, tip }: { text: string; tip?: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 14, borderRadius: 12, border: `1px dashed ${c.line}`, fontSize: 14, color: c.muted }}>
      <span style={{ flex: 1 }}>{text}</span>{tip && <InfoTip label={text}>{tip}</InfoTip>}
    </div>
  );
}
