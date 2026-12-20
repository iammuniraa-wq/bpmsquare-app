"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { KIND_SUGGESTIONS } from "@/lib/productionPlan/moulds";
import { PLAN_TIPS } from "@/lib/productionPlan/tips";
import type { PlanMould } from "@/lib/productionPlan/types";
import s from "./PlanBoard.module.css";

// The mould master, in one place: a small table and a side panel. Saving sits in the panel's header, never in a bar at the bottom.

type Draft = { id: string | null; name: string; kind: string; accepts: string; capacity_hours: string; erp_id: string; sort_order: string; active: boolean };

const blank = (n: number): Draft => ({ id: null, name: "", kind: "", accepts: "", capacity_hours: "8", erp_id: "", sort_order: String(n), active: true });
const fromMould = (m: PlanMould): Draft => ({ id: m.id, name: m.name, kind: m.kind, accepts: m.accepts.join(", "), capacity_hours: String(m.capacity_hours), erp_id: m.erp_id ?? "", sort_order: String(m.sort_order), active: m.active });

export default function MouldsPanel({ moulds, canEdit, onClose, onChanged }: { moulds: PlanMould[]; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const { toast, confirm } = useFeel();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  async function save() {
    if (!draft) return;
    setBusy(true); setError("");
    const body = { name: draft.name, kind: draft.kind, accepts: draft.accepts, capacity_hours: Number(draft.capacity_hours), erp_id: draft.erp_id, sort_order: Number(draft.sort_order), ...(draft.id ? { active: draft.active } : {}) };
    const r = await fetch(draft.id ? `/api/production-plan/moulds/${draft.id}` : "/api/production-plan/moulds", { method: draft.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) { setError(j?.error ?? "The mould could not be saved."); return; }
    toast({ text: draft.id ? "Mould saved" : "Mould added", tone: "success" });
    setDraft(null);
    onChanged();
  }

  async function remove() {
    if (!draft?.id) return;
    if (!(await confirm({ title: `Delete ${draft.name}?`, body: "A mould that pieces were planned on cannot be deleted; switch it off instead.", confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true); setError("");
    const r = await fetch(`/api/production-plan/moulds/${draft.id}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { const j = (await r?.json().catch(() => null)) as { error?: string } | null; setError(j?.error ?? "The mould could not be deleted."); return; }
    toast({ text: "Mould deleted", tone: "success" });
    setDraft(null);
    onChanged();
  }

  return (
    <SidePanel
      title={draft ? (draft.id ? draft.name || "Mould" : "New mould") : "Moulds"} onClose={onClose}
      actions={draft ? (
        <>
          <Button size="sm" variant="primary" loading={busy} onClick={() => void save()} data-guide="plan.mould.save">Save</Button>
          <Button size="sm" onClick={() => { setDraft(null); setError(""); }}>Back</Button>
        </>
      ) : canEdit ? <Button size="sm" variant="primary" onClick={() => setDraft(blank(moulds.length + 1))} data-guide="plan.mould.add">Add mould</Button> : undefined}
    >
      {draft ? (
        <div className={s.stack}>
          <Field label="Name" required keyField><Input value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} data-guide="plan.mould.name" /></Field>
          <Field label="Kind" info={PLAN_TIPS.kind}>
            <Input value={draft.kind} maxLength={60} list="plan-kinds" onChange={(e) => set({ kind: e.target.value })} data-guide="plan.mould.kind" />
            <datalist id="plan-kinds">{KIND_SUGGESTIONS.map((k) => <option key={k} value={k} />)}</datalist>
          </Field>
          <Field label="Takes element types" info={PLAN_TIPS.accepts}><Input value={draft.accepts} placeholder="All types" onChange={(e) => set({ accepts: e.target.value })} data-guide="plan.mould.accepts" /></Field>
          <Field label="Hours per day" info={PLAN_TIPS.capacity}><Input type="number" inputMode="decimal" min={0.5} max={48} step={0.5} value={draft.capacity_hours} onChange={(e) => set({ capacity_hours: e.target.value })} data-guide="plan.mould.hours" /></Field>
          <Field label="D365 Table or Bay" info={PLAN_TIPS.erpId}><Input value={draft.erp_id} maxLength={60} onChange={(e) => set({ erp_id: e.target.value })} data-guide="plan.mould.erp" /></Field>
          <Field label="Order on the board"><Input type="number" inputMode="numeric" min={0} value={draft.sort_order} onChange={(e) => set({ sort_order: e.target.value })} /></Field>
          {draft.id && <label className={s.row} style={{ minHeight: 44 }}><input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> On the board</label>}
          {error && <p role="alert" className={s.err}>{error}</p>}
          {draft.id && canEdit && <div><Button variant="danger" size="sm" onClick={() => void remove()}>Delete mould</Button></div>}
        </div>
      ) : moulds.length === 0 ? (
        <EmptyState title="No mould yet" text={canEdit ? "Add the first mould of your plant. Pieces are planned onto moulds." : "Ask someone who manages the plan to add the moulds."} />
      ) : (
        <table className={s.table} data-guide="plan.moulds">
          <thead><tr><th>Mould</th><th>Takes</th><th className={s.num}>h / day</th></tr></thead>
          <tbody>
            {moulds.map((m) => (
              <tr key={m.id}>
                <td>{canEdit ? <button type="button" className={s.linkBtn} onClick={() => setDraft(fromMould(m))}>{m.name}</button> : <b>{m.name}</b>}<div className={s.quiet}>{m.kind}{m.active ? "" : " · "}{m.active ? null : <StatusPill label="Off" tone="amber" />}</div></td>
                <td>{m.accepts.length ? m.accepts.join(", ") : "All"}</td>
                <td className={s.num}>{m.capacity_hours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </SidePanel>
  );
}
