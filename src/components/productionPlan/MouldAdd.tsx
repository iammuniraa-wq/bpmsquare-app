"use client";

import { useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { api, chunks } from "./planApi";
import { SCREEN_TIPS } from "./planTips";
import { plural } from "./planUi";
import { usePlan } from "./planStore";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// Add moulds, one or a whole range at once: "tables from 1 to 86, moulds A and B". Moulds that exist already are skipped.

type Kind = "tables" | "lines" | "other";
const MAX = 400;

export default function MouldAdd({ onBack }: { onBack: () => void }) {
  const { data, act } = usePlan();
  const [kind, setKind] = useState<Kind>("tables");
  const [f, setF] = useState({ from: "1", to: "86", letters: "A, B", casts: "1", bay: "Bay 1", length: "125", name: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const plan = (): { bodies: Record<string, unknown>[]; error?: string } => {
    const a = Math.floor(Number(f.from)), b = Math.floor(Number(f.to)), casts = Math.floor(Number(f.casts));
    if (kind === "other") return f.name.trim() ? { bodies: [{ name: f.name.trim(), kind: "Mould", board: "precast", casts_per_day: Math.max(1, casts || 1), capacity_hours: 8, sort_order: 900 + data.moulds.length }] } : { bodies: [], error: "Give the mould a name" };
    if (!(a >= 1 && b >= a)) return { bodies: [], error: "Say the first and the last number, the last not before the first" };
    if (kind === "tables") {
      const letters = [...new Set(f.letters.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))];
      if (!letters.length) return { bodies: [], error: "List at least one mould letter, for example A, B" };
      if (!(casts >= 1 && casts <= 10)) return { bodies: [], error: "Castings a day must be between 1 and 10" };
      const have = new Set(data.moulds.filter((m) => m.table_no !== null).map((m) => `${m.table_no}${m.slot ?? ""}`));
      const bodies: Record<string, unknown>[] = [];
      for (let t = a; t <= b; t++) letters.forEach((l, i) => { if (!have.has(`${t}${l}`)) bodies.push({ name: `Table ${t} mould ${l}`, kind: "Casting table", board: "precast", table_no: t, slot: l, casts_per_day: casts, capacity_hours: 8, sort_order: t * 10 + i }); });
      return { bodies };
    }
    const length = Number(f.length), bay = f.bay.trim();
    if (!(length > 0 && length <= 400)) return { bodies: [], error: "The line length must be between 1 and 400 m" };
    const have = new Set(data.moulds.map((m) => m.name));
    const bodies: Record<string, unknown>[] = [];
    for (let n = a; n <= b; n++) { const name = `${bay || "Bay"} line ${n}`; if (!have.has(name)) bodies.push({ name, kind: "Hollow-core line", board: "hollow_core", bay: bay || null, length_m: length, capacity_hours: 16, sort_order: 500 + n }); }
    return { bodies };
  };

  const add = async () => {
    const { bodies, error } = plan();
    if (error) { setErr(error); return; }
    if (!bodies.length) { setErr("Those moulds exist already"); return; }
    if (bodies.length > MAX) { setErr(`Add at most ${MAX} moulds at once`); return; }
    setErr(""); setBusy(true);
    let made = 0, fail = "";
    for (const group of chunks(bodies, 6)) {
      const rs = await Promise.all(group.map((b) => api("POST", "/moulds", b)));
      for (const r of rs) { if (r.ok) made++; else fail ||= r.error; }
      if (fail) break;
    }
    await act.refresh();
    setBusy(false);
    if (fail) { setErr(`${plural(made, "mould")} added. ${fail}`); return; }
    act.say(`${plural(made, "mould")} added.`);
    onBack();
  };

  const num = (k: keyof typeof f, label: string) => <label><span>{label}</span><input type="number" min={1} value={f[k]} data-guide={`plan.add.${k}`} onChange={(e) => set({ [k]: e.target.value })} /></label>;
  return (
    <div className={v.plant}>
      <div className={v.headRow}>
        <button type="button" className={v.back} aria-label="Back to the list" data-guide="plan.add.back" onClick={onBack}>←</button>
        <h2>Add moulds <InfoTip label="Add moulds">{SCREEN_TIPS.range}</InfoTip></h2>
        <button type="button" className={`${s.btn} ${s.sm} ${s.pri}`} disabled={busy} data-guide="plan.add.save" onClick={() => void add()}>Add</button>
      </div>
      <div className={s.chips} role="group" aria-label="What to add">
        {([["tables", "Casting tables"], ["lines", "Hollow-core lines"], ["other", "One mould"]] as [Kind, string][]).map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} data-guide={`plan.add.${k}`} onClick={() => { setKind(k); setErr(""); }}>{l}</button>)}
      </div>
      {err && <p className={v.err} role="alert">{err}</p>}
      <div className={v.field}>
        {kind === "other" ? <label className={v.wide}><span>Name</span><input value={f.name} maxLength={80} data-guide="plan.add.name" onChange={(e) => set({ name: e.target.value })} /></label> : <>{num("from", kind === "tables" ? "Tables from" : "Lines from")}{num("to", "to")}</>}
        {kind === "tables" && <><label><span>Moulds</span><input value={f.letters} data-guide="plan.add.letters" onChange={(e) => set({ letters: e.target.value })} /></label>{num("casts", "Castings a day")}</>}
        {kind === "lines" && <><label><span>Bay</span><input value={f.bay} maxLength={40} data-guide="plan.add.bay" onChange={(e) => set({ bay: e.target.value })} /></label>{num("length", "Length, m")}</>}
        {kind === "other" && num("casts", "Castings a day")}
      </div>
    </div>
  );
}
