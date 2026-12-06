"use client";

import { useState } from "react";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select } from "@/components/ui/Input";
import { ITEM_TIPS } from "@/lib/elementItems/tips";
import { BASES, BASIS_LABEL, type Basis, type ComponentLine, type ComponentSet, type ElementItemConfig, type OperationRule } from "@/lib/elementItems/types";

// The rule set of the Items tab, as a form. Every line is one component: which item, per what, at what rate. Saved as data on the workspace
// (tenants.config.element_items); the server checks every field again. Lines show a few at a time per group, so a long group does not bury the page.

const SHOWN = 8;
const num = (v: string) => (v.trim() === "" ? 0 : Number(v));
const cell = (min: number): React.CSSProperties => ({ flex: `1 1 ${min}px`, minWidth: 0 });

function LineRow({ line, onChange, onRemove }: { line: ComponentLine; onChange: (l: ComponentLine) => void; onRemove: () => void }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", borderTop: `1px solid ${c.line}`, padding: "8px 0" }}>
      <div style={cell(150)}><Field label="Component"><Input value={line.label} onChange={(e) => onChange({ ...line, label: e.target.value })} /></Field></div>
      <div style={cell(110)}><Field label="Item number"><Input value={line.sku} placeholder="needs a code" onChange={(e) => onChange({ ...line, sku: e.target.value })} /></Field></div>
      <div style={cell(130)}>
        <Field label="Per" info={ITEM_TIPS.basis}>
          <Select value={line.basis} onChange={(e) => onChange({ ...line, basis: e.target.value as Basis })}>
            {BASES.map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
          </Select>
        </Field>
      </div>
      {line.basis === "attr" && <div style={cell(150)}><Field label="Column" info={ITEM_TIPS.scheduleColumn}><Input value={line.attr ?? ""} onChange={(e) => onChange({ ...line, attr: e.target.value })} /></Field></div>}
      <div style={cell(80)}><Field label="Rate"><Input inputMode="decimal" value={String(line.qty)} onChange={(e) => onChange({ ...line, qty: num(e.target.value) })} /></Field></div>
      <div style={cell(70)}><Field label="Unit"><Input value={line.uom} onChange={(e) => onChange({ ...line, uom: e.target.value })} /></Field></div>
      <Button variant="quiet" onClick={onRemove} style={{ minHeight: 44 }} aria-label={`Remove ${line.label || "line"}`}>Remove</Button>
    </div>
  );
}

function SetBlock({ set, onChange }: { set: ComponentSet; onChange: (s: ComponentSet) => void }) {
  const [all, setAll] = useState(false);
  const lines = all ? set.lines : set.lines.slice(0, SHOWN);
  return (
    <div style={{ border: `1px solid ${c.line}`, borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={cell(200)}><Field label="Rule group"><Input value={set.label} onChange={(e) => onChange({ ...set, label: e.target.value })} /></Field></div>
        <div style={cell(140)}><Field label="Element types" hint="* = all"><Input value={set.types.join(", ")} onChange={(e) => onChange({ ...set, types: e.target.value.split(/[,\s]+/).filter(Boolean) })} /></Field></div>
      </div>
      {lines.map((l) => (
        <LineRow key={l.id} line={l} onChange={(nl) => onChange({ ...set, lines: set.lines.map((x) => (x.id === l.id ? nl : x)) })} onRemove={() => onChange({ ...set, lines: set.lines.filter((x) => x.id !== l.id) })} />
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {set.lines.length > SHOWN && <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44 }}>{all ? "Show fewer" : `Show all ${set.lines.length}`}</Button>}
        <Button variant="secondary" style={{ minHeight: 44 }} onClick={() => { onChange({ ...set, lines: [...set.lines, { id: `l${Date.now().toString(36)}`, label: "", sku: "", basis: "per_m3", qty: 0, uom: "t" }] }); setAll(true); }}>Add a component</Button>
      </div>
    </div>
  );
}

function OpRow({ op, onChange, onRemove }: { op: OperationRule; onChange: (o: OperationRule) => void; onRemove: () => void }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", borderTop: `1px solid ${c.line}`, padding: "8px 0" }}>
      <div style={cell(130)}><Field label="Operation"><Input value={op.name} onChange={(e) => onChange({ ...op, name: e.target.value })} /></Field></div>
      <div style={cell(110)}><Field label="Element types"><Input value={op.types.join(", ")} onChange={(e) => onChange({ ...op, types: e.target.value.split(/[,\s]+/).filter(Boolean) })} /></Field></div>
      <div style={cell(130)}>
        <Field label="Per">
          <Select value={op.basis} onChange={(e) => onChange({ ...op, basis: e.target.value as Basis })}>
            {BASES.map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
          </Select>
        </Field>
      </div>
      {op.basis === "attr" && <div style={cell(150)}><Field label="Column"><Input value={op.attr ?? ""} onChange={(e) => onChange({ ...op, attr: e.target.value })} /></Field></div>}
      <div style={cell(80)}><Field label="Hours"><Input inputMode="decimal" value={String(op.hours)} onChange={(e) => onChange({ ...op, hours: num(e.target.value) })} /></Field></div>
      <Button variant="quiet" onClick={onRemove} style={{ minHeight: 44 }} aria-label={`Remove ${op.name || "operation"}`}>Remove</Button>
    </div>
  );
}

export default function ElementRulesEditor({ initial, source, onSaved }: { initial: ElementItemConfig; source: "workspace" | "default"; onSaved: () => void }) {
  const [cfg, setCfg] = useState<ElementItemConfig>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(body: unknown, done: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/settings/element-items", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setMsg({ ok: false, text: json.error ?? "Could not save the rules" });
      else { if (json.config) setCfg(json.config); setMsg({ ok: true, text: done }); onSaved(); }
    } catch {
      setMsg({ ok: false, text: "Network error. Try again." });
    }
    setBusy(false);
  }

  return (
    <div data-guide="cp.items.rules" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={cell(140)}><Field label="Item group" info={ITEM_TIPS.itemGroup}><Input value={cfg.item_group} onChange={(e) => setCfg({ ...cfg, item_group: e.target.value })} /></Field></div>
        <div style={cell(90)}><Field label="Item unit"><Input value={cfg.uom} onChange={(e) => setCfg({ ...cfg, uom: e.target.value })} /></Field></div>
        <div style={cell(200)}><Field label="Type in the element number" info={ITEM_TIPS.typePattern}><Input value={cfg.type_code_pattern} onChange={(e) => setCfg({ ...cfg, type_code_pattern: e.target.value })} /></Field></div>
      </div>

      {cfg.sets.map((s) => <SetBlock key={s.id} set={s} onChange={(ns) => setCfg({ ...cfg, sets: cfg.sets.map((x) => (x.id === s.id ? ns : x)) })} />)}

      <div style={{ border: `1px solid ${c.line}`, borderRadius: 10, padding: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 700, color: c.ink }}>Route operations<InfoTip label="Route operations">{ITEM_TIPS.route}</InfoTip></div>
        {cfg.operations.map((o) => (
          <OpRow key={o.id} op={o} onChange={(no) => setCfg({ ...cfg, operations: cfg.operations.map((x) => (x.id === o.id ? no : x)) })} onRemove={() => setCfg({ ...cfg, operations: cfg.operations.filter((x) => x.id !== o.id) })} />
        ))}
        <Button variant="secondary" style={{ minHeight: 44, marginTop: 8 }} onClick={() => setCfg({ ...cfg, operations: [...cfg.operations, { id: `o${Date.now().toString(36)}`, name: "", types: ["*"], basis: "per_m3", hours: 0 }] })}>Add an operation</Button>
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <Button variant="primary" loading={busy} disabled={busy} onClick={() => void send({ config: cfg }, "Rules saved.")} style={{ minHeight: 44 }} data-guide="cp.items.rules.save">Save rules</Button>
        {source === "workspace" && (
          <>
            <Button variant="quiet" disabled={busy} onClick={() => void send({ reset: true }, "Back to the starting set.")} style={{ minHeight: 44 }}>Restore the starting set</Button>
            <InfoTip label="Restore the starting set">{ITEM_TIPS.restore}</InfoTip>
          </>
        )}
        {msg && <span role={msg.ok ? "status" : "alert"} style={{ fontSize: 13, color: msg.ok ? "var(--greenink)" : "var(--redink)" }}>{msg.text}</span>}
      </div>
    </div>
  );
}
