"use client";

import { useCallback, useEffect, useState } from "react";
import { c } from "@/lib/theme";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { editable, stateText, TABLE_BAY_NOT_SENT, type RequirementLine } from "@/lib/contractProjects/itemRequirements";

// "Item requirements" under the Items and BOM tab: one line per made item (quantity, plan date, Table, Bay), pushed to D365 as the project's item
// requirement. Table and Bay are typed here and kept here; D365 receives them only when the connection names fields for them. A few rows, then "show all".

type Loaded = { pending: boolean; lines: RequirementLine[]; canEdit: boolean; canSend: boolean; linked: { id: string } | null; table_bay: { table: boolean; bay: boolean } };
const SHOWN = 6;
const TONE = { draft: "blue", sent: "green", failed: "red" } as const;
const LABEL = { draft: "Not sent", sent: "Sent", failed: "Failed" } as const;

function Line({ l, can, onSave, onRemove, tb }: { l: RequirementLine; can: boolean; onSave: (id: string, patch: Record<string, unknown>) => Promise<string | null>; onRemove: (id: string) => void; tb: Loaded["table_bay"] }) {
  const [f, setF] = useState({ qty: String(l.qty), plan_date: l.plan_date ?? "", table_ref: l.table_ref ?? "", bay_ref: l.bay_ref ?? "" });
  const [err, setErr] = useState("");
  const open = can && editable(l);
  const dirty = f.qty !== String(l.qty) || f.plan_date !== (l.plan_date ?? "") || f.table_ref !== (l.table_ref ?? "") || f.bay_ref !== (l.bay_ref ?? "");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <li style={{ borderTop: `1px solid ${c.line}`, padding: "8px 0", display: "grid", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <strong style={{ fontFamily: "ui-monospace, monospace", fontSize: 13 }}>{l.sku}</strong>
        <StatusPill label={LABEL[l.status]} tone={TONE[l.status]} />
        <span style={{ fontSize: 12.5, color: l.status === "failed" ? "var(--err-ink)" : c.hint }} role={l.status === "failed" ? "alert" : undefined}>{stateText(l)}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 }}>
        <label style={{ fontSize: 12 }}>Quantity{l.unit ? ` (${l.unit})` : ""}<Input value={f.qty} onChange={set("qty")} inputMode="decimal" disabled={!open} aria-label={`Quantity of ${l.sku}`} /></label>
        <label style={{ fontSize: 12 }}>Plan date<Input type="date" value={f.plan_date} onChange={set("plan_date")} disabled={!open} aria-label={`Plan date of ${l.sku}`} /></label>
        <label style={{ fontSize: 12 }}>Table<Input value={f.table_ref} onChange={set("table_ref")} disabled={!open} aria-label={`Table of ${l.sku}`} /></label>
        <label style={{ fontSize: 12 }}>Bay<Input value={f.bay_ref} onChange={set("bay_ref")} disabled={!open} aria-label={`Bay of ${l.sku}`} /></label>
      </div>
      {(f.table_ref || f.bay_ref || l.table_ref || l.bay_ref) && !(tb.table && tb.bay) && <span style={{ fontSize: 12, color: "var(--amberink)" }}>{TABLE_BAY_NOT_SENT}</span>}
      {open && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Button size="sm" variant="primary" disabled={!dirty} style={{ minHeight: 44 }} onClick={async () => { const e = await onSave(l.id, { qty: Number(f.qty), plan_date: f.plan_date || null, table_ref: f.table_ref || null, bay_ref: f.bay_ref || null }); setErr(e ?? ""); }}>Save line</Button>
          <Button size="sm" variant="quiet" style={{ minHeight: 44 }} onClick={() => onRemove(l.id)}>Remove</Button>
          {err && <span role="alert" style={{ fontSize: 12.5, color: "var(--err-ink)" }}>{err}</span>}
        </div>
      )}
    </li>
  );
}

export default function ItemRequirementsPanel({ projectId }: { projectId: string }) {
  const [d, setD] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [all, setAll] = useState(false);
  const url = `/api/contract-projects/${projectId}/item-requirements`;

  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) { setD(null); return; }
    setD((await r.json()) as Loaded);
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  async function post(action: string, extra: Record<string, unknown> = {}): Promise<{ ok: boolean; json: Record<string, unknown> }> {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok, json };
  }
  async function run(action: string) {
    setBusy(action); setMsg(null);
    const r = await post(action);
    setBusy("");
    if (!r.ok) setMsg({ ok: false, text: String(r.json.error ?? "That did not work.") });
    else if (action === "send") {
      const o = (r.json.outcomes as { status: string }[]) ?? [];
      const bad = o.filter((x) => x.status === "failed").length;
      setMsg({ ok: bad === 0, text: `${o.filter((x) => x.status !== "failed").length} sent${bad ? `, ${bad} failed (named on the lines)` : ""}.` });
    } else if (action === "refresh") setMsg({ ok: true, text: "Read back from D365." });
    await load();
  }
  async function save(id: string, patch: Record<string, unknown>): Promise<string | null> {
    const r = await post("update", { id, ...patch });
    if (!r.ok) return String(r.json.error ?? "Could not save");
    await load();
    return null;
  }
  async function remove(id: string) { await post("remove", { id }); await load(); }

  if (!d) return null;
  if (d.pending) return <Card title="Item requirements" padding={14}><span role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Item requirements need a database update (migration 0273). Ask your administrator to apply it.</span></Card>;
  const shown = all ? d.lines : d.lines.slice(0, SHOWN);
  const todo = d.lines.filter((l) => l.status !== "sent").length;
  const sentCount = d.lines.length - todo;
  return (
    <Card title="Item requirements" info="The demand for each made item: D365 turns it into a production order. Table and Bay are kept here; D365 receives them once its partner offers those fields." padding={14}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        {d.canEdit && <Button size="sm" loading={busy === "add_items"} onClick={() => run("add_items")} style={{ minHeight: 44 }}>Add the project's items</Button>}
        {d.canSend && <Button size="sm" variant="primary" loading={busy === "send"} disabled={!d.linked || todo === 0} onClick={() => run("send")} style={{ minHeight: 44 }}>Send to D365{todo ? ` (${todo})` : ""}</Button>}
        {d.canSend && <Button size="sm" variant="quiet" loading={busy === "refresh"} disabled={sentCount === 0} onClick={() => run("refresh")} style={{ minHeight: 44 }}>Refresh from D365</Button>}
        {d.canSend && !d.linked && <span style={{ fontSize: 12.5, color: "var(--amberink)" }}>Link the D365 project on the Overview tab first.</span>}
        {!(d.table_bay.table && d.table_bay.bay) && <InfoTip label="Table and Bay">{TABLE_BAY_NOT_SENT}</InfoTip>}
      </div>
      {msg && <div role={msg.ok ? "status" : "alert"} style={{ fontSize: 13, marginBottom: 8, color: msg.ok ? "var(--tealink)" : "var(--err-ink)" }}>{msg.text}</div>}
      {d.lines.length === 0 ? <span style={{ fontSize: 13, color: c.hint }}>No lines yet. Add the items made from this project's drawings.</span> : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {shown.map((l) => <Line key={`${l.id}:${l.status}:${l.qty}:${l.plan_date}:${l.table_ref}:${l.bay_ref}`} l={l} can={d.canEdit} onSave={save} onRemove={remove} tb={d.table_bay} />)}
        </ul>
      )}
      {d.lines.length > SHOWN && <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44 }}>{all ? "Show fewer" : `Show all ${d.lines.length}`}</Button>}
    </Card>
  );
}
