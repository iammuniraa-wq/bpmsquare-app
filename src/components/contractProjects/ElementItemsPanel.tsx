"use client";

import { useCallback, useEffect, useState } from "react";
import { c } from "@/lib/theme";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import { ROUTES } from "@/lib/constants";
import { ITEM_TIPS } from "@/lib/elementItems/tips";
import type { ElementItemConfig } from "@/lib/elementItems/types";
import type { Preview, Unavailable } from "@/lib/elementItems/view";
import ElementRulesEditor from "./ElementRulesEditor";
import { useQualitySummaries } from "@/components/quality/QualityPieceChip";

// The "Items and BOM" tab of a contract project: what the released drawing elements would become (a preview, nothing written), one button that
// writes it, and a result line. Rules are edited at the bottom by an admin. Lists show a few rows plus "show all" (bpmsquarecore 3c rule 4).

type Loaded = Preview & { canEdit: boolean; isAdmin: boolean; config?: ElementItemConfig };
type State = { kind: "loading" } | { kind: "off"; message: string; reason?: Unavailable["reason"] } | { kind: "ready"; data: Loaded };
type Applied = { created: number; updated: number; unchanged: number; locked: number; bom_lines_added: number; bom_lines_changed: number; bom_lines_removed: number; lines_left_out: number; failed: { sku: string; error: string }[]; stopped_early: boolean };

const SHOWN = 6;
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
const n = (v: number) => v.toLocaleString("en-GB");
const ACTION_LABEL = { create: "New", update: "Changes", unchanged: "Up to date", locked: "In the ERP" } as const;
const ACTION_TONE = { create: "green", update: "amber", unchanged: "blue", locked: "purple" } as const;

function Tile({ label, value, info }: { label: string; value: string; info: string }) {
  return (
    <div style={{ border: `1px solid ${c.line}`, borderRadius: 10, padding: "10px 14px", minWidth: 0 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.5, display: "flex", alignItems: "center", gap: 4 }}>{label}<InfoTip label={label}>{info}</InfoTip></div>
      <div style={{ fontSize: 20, fontWeight: 700, color: c.ink, marginTop: 3, fontVariantNumeric: "tabular-nums" }}>{value}</div>
    </div>
  );
}

function Row({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", borderTop: `1px solid ${c.line}`, padding: "8px 0", minWidth: wide ? 0 : undefined }}>{children}</div>;
}

function Show({ total, all, setAll }: { total: number; all: boolean; setAll: (v: boolean) => void }) {
  if (total <= SHOWN) return null;
  return <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44, alignSelf: "flex-start" }}>{all ? "Show fewer" : `Show all ${n(total)}`}</Button>;
}

export default function ElementItemsPanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [showTypes, setShowTypes] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [showExample, setShowExample] = useState(false);
  const [showRules, setShowRules] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/contract-projects/${projectId}/element-items`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setState({ kind: "off", message: json.error ?? "Could not load the preview" }); return; }
      if (json.available === false) { setState({ kind: "off", message: json.message, reason: json.reason }); return; }
      setState({ kind: "ready", data: json as Loaded });
    } catch {
      setState({ kind: "off", message: "Network error. Try again." });
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null); setApplied(null);
    try {
      const res = await fetch(`/api/contract-projects/${projectId}/element-items`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? "Could not create the items");
      else setApplied(json.result as Applied);
    } catch {
      setError("Network error. Try again.");
    }
    setBusy(false);
    await load();
  }

  const quality = useQualitySummaries(state.kind === "ready" ? state.data.rows.map((r) => r.sku) : []);

  if (state.kind === "loading") return <div role="status" style={{ fontSize: 13, color: c.hint }}>Reading the released drawings…</div>;
  if (state.kind === "off") {
    const noDrawings = state.reason === "no_drawings";
    return (
      <EmptyState
        title={noDrawings ? "No released elements yet" : "Items and BOM is not available"}
        text={noDrawings ? `${state.message} Release a drawing that carries an element schedule, then come back here.` : state.message}
        action={noDrawings ? <Button variant="primary" href={ROUTES.drawings} style={{ minHeight: 44 }}>Open Drawings</Button> : undefined}
      />
    );
  }
  const d = state.data;
  const todo = d.counts.create + d.counts.update;
  const items = showItems ? d.rows : d.rows.slice(0, SHOWN);
  const types = showTypes ? d.types : d.types.slice(0, SHOWN);
  const missing = showMissing ? d.missing : d.missing.slice(0, SHOWN);

  return (
    <div data-guide="cp.items" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, color: c.hint }}>
        Item group {d.rules.item_group}<InfoTip label="Items and BOM">{ITEM_TIPS.tab}</InfoTip>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Tile label="Elements" value={n(d.counts.elements)} info={ITEM_TIPS.elements} />
        <Tile label="To create" value={n(d.counts.create)} info={ITEM_TIPS.toCreate} />
        <Tile label="To update" value={n(d.counts.update)} info={ITEM_TIPS.toUpdate} />
        <Tile label="In the ERP" value={n(d.counts.locked)} info={ITEM_TIPS.locked} />
        <Tile label="BOM lines" value={n(d.counts.bom_lines)} info={ITEM_TIPS.bomLines} />
      </div>

      {d.counts.duplicates > 0 && <div style={{ fontSize: 12.5, color: "var(--amberink)" }}>{d.counts.duplicates} element row{d.counts.duplicates === 1 ? " repeats" : "s repeat"} an element number already listed and {d.counts.duplicates === 1 ? "is" : "are"} counted once.</div>}
      {d.counts.no_code > 0 && <div style={{ fontSize: 12.5, color: "var(--amberink)" }}>{d.counts.no_code} element{d.counts.no_code === 1 ? " has" : "s have"} no element number and cannot become an item.</div>}
      {d.no_schedule_columns && <div role="alert" style={{ fontSize: 12.5, color: "var(--amberink)" }}>The schedules loaded carry no extra columns, so rebar, anchors and accessories cannot be read. Load the schedule again once the database update 0267 is applied.</div>}
      {d.link_table_pending && <div role="alert" style={{ fontSize: 12.5, color: "var(--amberink)" }}>The route proposal cannot be kept yet: it needs the database update 0267. Items and bills of materials are written as usual.</div>}

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {d.canEdit ? (
          <Button variant="primary" loading={busy} disabled={busy || todo === 0} onClick={create} data-guide="cp.items.create" style={{ minHeight: 44 }}>Create items and BOM</Button>
        ) : null}
        <InfoTip label="Create items and BOM">{ITEM_TIPS.create}</InfoTip>
        <Button variant="quiet" disabled={busy} onClick={() => void load()} data-guide="cp.items.check" style={{ minHeight: 44 }}>Check again</Button>
        {todo === 0 && d.counts.elements > 0 && <span style={{ fontSize: 12.5, color: c.hint }}>Everything is up to date.</span>}
      </div>

      {error && <div role="alert" style={{ fontSize: 13, color: "var(--redink)" }}>{error}</div>}
      {applied && (
        <div role="status" data-guide="cp.items.result" style={{ fontSize: 13, color: c.ink, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <span>
            Created {n(applied.created)} item{applied.created === 1 ? "" : "s"}, updated {n(applied.updated)}, {n(applied.bom_lines_added + applied.bom_lines_changed)} BOM line{applied.bom_lines_added + applied.bom_lines_changed === 1 ? "" : "s"} written{applied.bom_lines_removed ? `, ${n(applied.bom_lines_removed)} removed` : ""}.
            {applied.lines_left_out > 0 ? ` ${n(applied.lines_left_out)} component line${applied.lines_left_out === 1 ? "" : "s"} left out.` : ""}
            {applied.locked > 0 ? ` ${n(applied.locked)} already in the ERP, not changed.` : ""}
            {applied.stopped_early ? " Stopped early to stay within the time limit: press the button again to continue." : ""}
            {applied.failed.length > 0 ? ` ${applied.failed.length} failed: ${applied.failed.slice(0, 3).map((f) => `${f.sku} (${f.error})`).join("; ")}.` : ""}
          </span>
          <Button variant="quiet" href={ROUTES.products} style={{ minHeight: 44 }}>Open Products</Button>
        </div>
      )}

      {d.missing.length > 0 && (
        <Card title="Components that cannot be written" info={ITEM_TIPS.needsCode} padding={16}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {missing.map((m) => (
              <Row key={m.key}>
                <span style={{ flex: "1 1 180px", minWidth: 0, fontSize: 13.5, fontWeight: 600, color: c.ink, overflowWrap: "anywhere" }}>{m.label}{m.sku ? <span style={{ fontFamily: MONO, fontWeight: 400, color: c.hint }}> {m.sku}</span> : null}</span>
                <StatusPill label={m.kind === "needs_code" ? "Needs an item code" : "Not in BPMSquare"} tone={m.kind === "needs_code" ? "amber" : "red"} />
                <span style={{ fontSize: 12.5, color: c.muted }}>{n(m.elements)} element{m.elements === 1 ? "" : "s"}</span>
              </Row>
            ))}
            <Show total={d.missing.length} all={showMissing} setAll={setShowMissing} />
          </div>
        </Card>
      )}

      <Card title="By type" padding={16}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {types.map((t) => (
            <Row key={t.type_code}>
              <span style={{ flex: "1 1 120px", fontSize: 13.5, fontWeight: 700, color: c.ink }}>{t.type_code}</span>
              <span style={{ fontSize: 12.5, color: c.muted }}>{n(t.elements)} elements · {n(t.pieces)} pieces</span>
              <span style={{ fontSize: 12.5, color: c.muted }}>{t.components} components</span>
              <span style={{ fontSize: 12.5, color: c.muted }}>{t.hours_per_piece} h per piece</span>
            </Row>
          ))}
          <Show total={d.types.length} all={showTypes} setAll={setShowTypes} />
        </div>
      </Card>

      {d.sample && (
        <Card title={`Example: ${d.sample.sku}`} padding={16} action={<Button variant="quiet" aria-expanded={showExample} onClick={() => setShowExample(!showExample)} style={{ minHeight: 44 }}>{showExample ? "Hide" : "Show"}</Button>}>
          {showExample ? (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {d.sample.lines.map((l) => (
                <Row key={l.sku}>
                  <span style={{ flex: "1 1 180px", minWidth: 0, fontSize: 13.5, color: c.ink, overflowWrap: "anywhere" }}>{l.label}</span>
                  <span style={{ fontFamily: MONO, fontSize: 12, color: c.hint }}>{l.sku}</span>
                  <span style={{ fontSize: 13, fontVariantNumeric: "tabular-nums", color: c.ink }}>{l.qty} {l.uom}</span>
                  {l.confidence !== "high" && <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><StatusPill label="Confirm" tone="amber" /><InfoTip label="Confirm">{ITEM_TIPS.confidence}</InfoTip></span>}
                </Row>
              ))}
              {d.sample.left_out.map((l) => (
                <Row key={`lo-${l.label}`}><span style={{ flex: "1 1 180px", fontSize: 13, color: c.muted }}>{l.label}{l.qty !== null ? ` · ${l.qty} ${l.uom}` : ""}</span><span style={{ fontSize: 12.5, color: "var(--amberink)" }}>{l.reason}</span></Row>
              ))}
              {d.sample.route.map((r) => (
                <Row key={`rt-${r.name}`}><span style={{ flex: "1 1 180px", fontSize: 13.5, color: c.ink }}>Route: {r.name}</span><span style={{ fontSize: 13, color: c.ink }}>{r.hours} h</span></Row>
              ))}
            </div>
          ) : <div style={{ fontSize: 13, color: c.hint }}>{d.sample.lines.length} components, {d.sample.route.length} route step{d.sample.route.length === 1 ? "" : "s"}.</div>}
        </Card>
      )}

      {d.routes.length > 0 && (
        <Card title="Route proposal" info={ITEM_TIPS.route} padding={16}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {d.routes.slice(0, SHOWN).map((r) => (
              <Row key={`${r.type_code}-${r.operation}`}>
                <span style={{ flex: "1 1 120px", fontSize: 13.5, fontWeight: 700, color: c.ink }}>{r.type_code}</span>
                <span style={{ fontSize: 13, color: c.ink }}>{r.operation}</span>
                <span style={{ fontSize: 12.5, color: c.muted }}>{r.hours_per_piece} h per piece · {n(r.elements)} elements</span>
              </Row>
            ))}
          </div>
        </Card>
      )}

      <Card title="Items" padding={16}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {items.map((r) => (
            <Row key={r.sku}>
              <span style={{ flex: "1 1 220px", minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 13.5, fontWeight: 600, color: c.ink, overflowWrap: "anywhere" }}>{r.name}</span>
                <span style={{ display: "block", fontSize: 12, color: c.hint }}>{[r.type_code, `${n(r.pieces)} pieces`, `${r.components} components`, r.left_out ? `${r.left_out} left out` : null, `${r.drawing_no} rev ${r.rev_label}`].filter(Boolean).join(" · ")}</span>
                {quality[r.sku] && <span style={{ display: "block", fontSize: 12, color: c.muted }}>Quality: {quality[r.sku]}</span>}
              </span>
              <StatusPill label={ACTION_LABEL[r.action]} tone={ACTION_TONE[r.action]} />
            </Row>
          ))}
          <Show total={d.rows.length} all={showItems} setAll={setShowItems} />
          {d.truncated && <div style={{ fontSize: 12.5, color: c.hint }}>Only the first {n(d.rows.length)} items are listed. All of them are written.</div>}
        </div>
      </Card>

      {d.isAdmin && d.config && (
        <Card title="Rules" info={ITEM_TIPS.rules} padding={16} action={<Button variant="quiet" aria-expanded={showRules} onClick={() => setShowRules(!showRules)} style={{ minHeight: 44 }}>{showRules ? "Hide" : "Edit"}</Button>}>
          {showRules
            ? <ElementRulesEditor initial={d.config} source={d.rules.source} onSaved={() => { setApplied(null); void load(); }} />
            : <div style={{ fontSize: 13, color: c.hint }}>{d.rules.source === "workspace" ? "Edited for this workspace." : "Starting set."} {d.config.sets.reduce((t, s) => t + s.lines.length, 0)} component rules, {d.config.operations.length} operation{d.config.operations.length === 1 ? "" : "s"}.</div>}
        </Card>
      )}
    </div>
  );
}
