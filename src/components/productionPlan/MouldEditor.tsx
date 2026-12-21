"use client";

import { cloneElement, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { useFeel } from "@/components/FeelProvider";
import { placeOf, suggestBay } from "@/lib/productionPlan/erpPlaces";
import { mouldLabel } from "@/lib/productionPlan/rules";
import type { PlanMould } from "@/lib/productionPlan/types";
import { api } from "./planApi";
import { SCREEN_TIPS } from "./planTips";
import { usePlan } from "./planStore";
import { usePlaces } from "./usePlaces";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// One mould: its name, the element types it takes, how many castings a day (or how long the line is), its D365 place, and the days it is down.
// Save is in the header of the panel, next to the fields it saves.

const toForm = (m: PlanMould) => ({ name: m.name, accepts: m.accepts.join(", "), casts: String(m.casts_per_day), length: m.length_m === null ? "" : String(m.length_m), erp: m.erp_id ?? "", erpBay: m.erp_bay ?? "", active: m.active, from: m.down_from ?? "", to: m.down_to ?? "", note: m.down_note ?? "" });

export default function MouldEditor({ mould, onBack }: { mould: PlanMould; onBack: () => void }) {
  const { data, act } = usePlan();
  const { confirm } = useFeel();
  const [start] = useState(() => toForm(mould));
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  const admin = data.isAdmin, hc = mould.board === "hollow_core";
  const places = usePlaces(admin);
  const setTable = (erp: string) => { const hit = placeOf(places?.tables ?? [], erp); set({ erp, ...(hit ? { erpBay: suggestBay(hit.id, places?.bays ?? [], mould.bay) ?? "" } : erp ? {} : { erpBay: "" }) }); };
  const planned = data.entries.some((e) => e.mould_id === mould.id);

  const save = async () => {
    const casts = Math.floor(Number(f.casts)), length = Number(f.length);
    if (admin && !f.name.trim()) { setErr("A mould needs a name"); return; }
    if (admin && !hc && !(casts >= 1 && casts <= 10)) { setErr("Castings a day must be between 1 and 10"); return; }
    if (admin && hc && !(length > 0 && length <= 400)) { setErr("The line length must be between 1 and 400 m"); return; }
    if (f.from && f.to && f.to < f.from) { setErr("The last day is before the first day"); return; }
    if (admin && f.erp !== start.erp && f.erp.trim() && places?.tables.length && !placeOf(places.tables, f.erp)) { setErr(`${f.erp.trim()} is not a table in D365`); return; }
    setErr(""); setBusy(true);
    if (f.from !== start.from || f.to !== start.to) { if (f.from) await act.mouldDown(mould.id, f.from, f.to || null); else await act.mouldUp(mould.id); }
    const body: Record<string, unknown> = {};
    if (admin) {
      if (f.name !== start.name) body.name = f.name.trim();
      if (f.accepts !== start.accepts) body.accepts = f.accepts.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
      if (!hc && f.casts !== start.casts) body.casts_per_day = casts;
      if (hc && f.length !== start.length) body.length_m = length;
      if (f.erp !== start.erp) body.erp_id = placeOf(places?.tables ?? [], f.erp)?.id ?? (f.erp.trim() || null);
      if (f.erpBay !== start.erpBay) body.erp_bay = f.erpBay.trim() || null;
      if (f.active !== start.active) body.active = f.active;
    }
    if (f.note !== start.note && data.canEdit) body.down_note = f.note.trim() || null;
    if (Object.keys(body).length) {
      const r = await api("PATCH", `/moulds/${mould.id}`, body);
      if (!r.ok) { setErr(r.error); setBusy(false); return; }
    }
    await act.refresh();
    setBusy(false);
    onBack();
  };

  const remove = async () => {
    if (!(await confirm({ title: `Delete ${mouldLabel(mould)}?`, body: "Nothing is planned on it. It cannot be brought back.", confirmLabel: "Delete", tone: "danger" }))) return;
    setBusy(true);
    const r = await api("DELETE", `/moulds/${mould.id}`);
    if (!r.ok) { setErr(r.error); setBusy(false); return; }
    await act.refresh();
    setBusy(false);
    onBack();
  };

  const label = (text: string, tip: string | null, control: React.ReactElement<{ "aria-label"?: string }>, wide = false) => (
    <div className={wide ? v.wide : undefined}><span>{text}{tip && <> <InfoTip label={text}>{tip}</InfoTip></>}</span>{cloneElement(control, { "aria-label": text })}</div>
  );
  return (
    <div className={v.plant}>
      <div className={v.headRow}>
        <button type="button" className={v.back} aria-label="Back to the list" data-guide="plan.plant.back" onClick={onBack}>←</button>
        <h2>{mouldLabel(mould)}</h2>
        <button type="button" className={`${s.btn} ${s.sm} ${s.pri}`} disabled={!dirty || busy} data-guide="plan.plant.save" onClick={() => void save()}>Save</button>
      </div>
      {err && <p className={v.err} role="alert">{err}</p>}
      <div className={v.field}>
        {admin && label("Name", null, <input value={f.name} maxLength={80} data-guide="plan.plant.name" onChange={(e) => set({ name: e.target.value })} />, true)}
        {admin && label("Types it takes", SCREEN_TIPS.accepts, <input value={f.accepts} placeholder="Any type" data-guide="plan.plant.accepts" onChange={(e) => set({ accepts: e.target.value })} />, true)}
        {admin && !hc && label("Castings a day", SCREEN_TIPS.castsPerDay, <input type="number" min={1} max={10} value={f.casts} data-guide="plan.plant.casts" onChange={(e) => set({ casts: e.target.value })} />)}
        {admin && hc && label("Line length, m", null, <input type="number" min={1} max={400} step="0.5" value={f.length} data-guide="plan.plant.length" onChange={(e) => set({ length: e.target.value })} />)}
        {admin && label("D365 table", SCREEN_TIPS.d365Table, <input value={f.erp} maxLength={60} list="plan-d365-tables" autoComplete="off" data-guide="plan.plant.erp" onChange={(e) => setTable(e.target.value)} />)}
        {admin && label("D365 bay", SCREEN_TIPS.d365Bay, places?.bays.length
          ? <select value={f.erpBay} data-guide="plan.plant.erpbay" onChange={(e) => set({ erpBay: e.target.value })}><option value="">Not set</option>{f.erpBay && !placeOf(places.bays, f.erpBay) && <option value={f.erpBay}>{f.erpBay}</option>}{places.bays.map((b) => <option key={b.id} value={b.id}>{b.id}</option>)}</select>
          : <input value={f.erpBay} maxLength={60} data-guide="plan.plant.erpbay" onChange={(e) => set({ erpBay: e.target.value })} />)}
        {data.canEdit && label("Down from", SCREEN_TIPS.down, <input type="date" value={f.from} data-guide="plan.plant.from" onChange={(e) => set({ from: e.target.value })} />)}
        {data.canEdit && label("Down to", null, <input type="date" value={f.to} min={f.from || undefined} data-guide="plan.plant.to" onChange={(e) => set({ to: e.target.value })} />)}
        {data.canEdit && label("Reason", null, <input value={f.note} maxLength={120} data-guide="plan.plant.note" onChange={(e) => set({ note: e.target.value })} />, true)}
        {admin && label("On the board", SCREEN_TIPS.active, <select value={f.active ? "yes" : "no"} data-guide="plan.plant.active" onChange={(e) => set({ active: e.target.value === "yes" })}><option value="yes">Yes</option><option value="no">No</option></select>)}
      </div>
      {admin && <datalist id="plan-d365-tables">{places?.tables.map((t) => <option key={t.id} value={t.id}>{t.name === t.id ? undefined : t.name}</option>)}</datalist>}
      {admin && !planned && <div><button type="button" className={`${s.btn} ${s.sm}`} disabled={busy} data-guide="plan.plant.delete" onClick={() => void remove()}>Delete mould</button></div>}
    </div>
  );
}
