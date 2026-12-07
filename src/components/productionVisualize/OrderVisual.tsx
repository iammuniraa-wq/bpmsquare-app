"use client";

import { c, pillar } from "@/lib/theme";
import InfoTip from "@/components/ui/InfoTip";
import { PV_TIPS } from "@/lib/productionVisualize/tips";
import { STAGES, stageOf, type VOperation, type VOrder } from "@/lib/productionVisualize/pure";

// One production order drawn as a picture: its status exactly as Finance & Operations holds it, where that status sits on the
// D365 production flow, its route jobs as a chain of boxes, and quantity and dates as bars. No 3D: it opens instantly.

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z]/g, "");
const qty = (n: number | null) => (n === null ? "—" : n.toLocaleString("en", { maximumFractionDigits: 3 }));
type Tone = "done" | "active" | "waiting";
const toneOf = (status: string | null): Tone => {
  const s = norm(status);
  if (/ended|completed|finished|reported/.test(s)) return "done";
  if (/start/.test(s)) return "active";
  return "waiting";
};
const TONE: Record<Tone, { bg: string; fg: string; edge: string }> = {
  done: { bg: pillar.green.bg, fg: pillar.green.fg, edge: pillar.green.base },
  active: { bg: pillar.blue.bg, fg: pillar.blue.fg, edge: pillar.blue.base },
  waiting: { bg: c.panel, fg: c.muted, edge: "var(--line)" },
};
const opNo = (o: VOperation) => Number(o.operation_no ?? NaN);

export default function OrderVisual({ order, late, ops, opsState, bedLabel, onFloor }: {
  order: VOrder; late: boolean; ops: VOperation[]; opsState: "loading" | "read" | "none"; bedLabel: string | null; onFloor?: () => void;
}) {
  const stage = stageOf(order.status);
  const raw = order.status?.trim() || "No status";
  const sorted = [...ops].sort((a, b) => (opNo(a) || 0) - (opNo(b) || 0));
  const done = order.qty !== null && order.qty_remaining !== null ? Math.max(0, order.qty - order.qty_remaining) : null;
  const pct = done !== null && order.qty ? Math.min(100, Math.round((done / order.qty) * 100)) : null;
  const box: React.CSSProperties = { padding: 16, borderRadius: 16, background: c.panel, boxShadow: `inset 0 0 0 1px ${c.line}`, display: "flex", flexDirection: "column", gap: 12, minWidth: 0 };
  const head: React.CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: c.muted, textTransform: "uppercase", letterSpacing: ".06em" };

  return (
    <div className="pv-visual" data-guide="pv-visual" style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <section style={{ ...box, background: late ? pillar.red.bg : pillar.blue.bg, boxShadow: `inset 0 0 0 1px ${late ? pillar.red.base : pillar.blue.base}55` }}>
        <div style={head}>Status in D365</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <b style={{ fontSize: 28, lineHeight: 1.1, color: c.ink, wordBreak: "break-word" }} data-guide="pv-d365-status">{raw}</b>
          {late && <span style={{ fontSize: 14, fontWeight: 700, color: pillar.red.fg }}>Late · delivery {order.due_date}</span>}
        </div>
        <div role="img" aria-label={stage === null ? `D365 status ${raw}, not one of the standard steps` : `D365 status ${raw}, step ${stage + 1} of ${STAGES.length}`} className="pv-flow">
          {STAGES.map((s, i) => {
            const past = stage !== null && i < stage, now = stage === i;
            return (
              <div key={s} className="pv-step">
                <span className="pv-dot" style={{ background: now ? (late ? pillar.red.base : pillar.blue.base) : past ? pillar.green.base : "var(--panel)", boxShadow: `0 0 0 2px ${now ? (late ? pillar.red.base : pillar.blue.base) : past ? pillar.green.base : "var(--line)"}` }} />
                <span className="pv-step-label" style={{ color: now ? c.ink : c.muted, fontWeight: now ? 700 : 500 }}>{s}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section style={box}>
        <div style={head}>Route jobs <InfoTip label="Route jobs">{PV_TIPS.route}</InfoTip></div>
        {opsState === "loading" && <div style={{ fontSize: 14, color: c.muted }}>Loading…</div>}
        {opsState !== "loading" && sorted.length === 0 && <div style={{ fontSize: 14, color: c.muted }}>No route jobs read for this order.</div>}
        {sorted.length > 0 && (
          <ol className="pv-chain">
            {sorted.map((x) => {
              const t = TONE[toneOf(x.status)];
              return (
                <li key={x.external_id} style={{ background: t.bg, boxShadow: `inset 0 0 0 1.5px ${t.edge}` }}>
                  <small style={{ color: c.muted }}>Op {x.operation_no ?? "—"}</small>
                  <b style={{ color: c.ink }}>{x.resource_ref ?? x.operation_name ?? x.operation_id ?? "—"}</b>
                  <span style={{ color: t.fg, fontWeight: 700 }}>{x.status?.trim() || "No status"}</span>
                  {x.hours !== null && <span style={{ color: c.muted }}>{qty(x.hours)} h</span>}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section style={{ ...box, flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
        <div style={{ flex: "1 1 220px", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={head}>Quantity</div>
          <div style={{ fontSize: 14, color: c.ink }}><b style={{ fontSize: 20 }}>{qty(order.qty)}</b>{order.qty_remaining !== null && <span style={{ color: c.muted }}> · {qty(order.qty_remaining)} remaining</span>}</div>
          {pct !== null && <div aria-hidden style={{ height: 10, borderRadius: 99, background: "var(--line)", overflow: "hidden" }}><div style={{ width: `${pct}%`, height: "100%", background: pillar.green.base }} /></div>}
        </div>
        <div style={{ flex: "1 1 220px", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={head}>Dates</div>
          <div style={{ fontSize: 14, color: c.muted }}>Started <b style={{ color: c.ink }}>{order.started_at?.slice(0, 10) ?? "—"}</b></div>
          <div style={{ fontSize: 14, color: c.muted }}>Delivery <b style={{ color: late ? pillar.red.fg : c.ink }}>{order.due_date ?? "—"}</b></div>
        </div>
        <div style={{ flex: "1 1 160px", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={head}>Casting bed</div>
          <b style={{ fontSize: 16, color: c.ink }}>{bedLabel ?? "—"}</b>
          {onFloor && <button type="button" onClick={onFloor} style={{ alignSelf: "flex-start", minHeight: 44, padding: "0 14px", borderRadius: 12, border: 0, background: c.accentbg, color: c.ink, fontWeight: 600, fontSize: 14, cursor: "pointer" }}>Show on 3D floor</button>}
        </div>
      </section>

      <style>{`
        .pv-flow{display:grid;grid-template-columns:repeat(${STAGES.length},minmax(0,1fr));position:relative;padding-top:4px}
        .pv-flow::before{content:"";position:absolute;left:calc(100% / ${STAGES.length * 2});right:calc(100% / ${STAGES.length * 2});top:13px;height:2px;background:var(--line)}
        .pv-step{display:flex;flex-direction:column;align-items:center;gap:6px;position:relative;min-width:0}
        .pv-dot{width:16px;height:16px;border-radius:99px;border:3px solid var(--panel)}
        .pv-step-label{font-size:12px;text-align:center;line-height:1.2;overflow-wrap:anywhere}
        .pv-chain{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
        .pv-chain li{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:12px;min-width:120px;flex:1 1 120px;font-size:13px;position:relative}
        .pv-chain li b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        @media(max-width:520px){.pv-step-label{font-size:10px}}
      `}</style>
    </div>
  );
}
