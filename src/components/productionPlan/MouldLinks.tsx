"use client";

import { useMemo, useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { rangeLinks, sharedTables, type RangeInput } from "@/lib/productionPlan/erpPlaces";
import { mouldLabel } from "@/lib/productionPlan/rules";
import { api } from "./planApi";
import { SCREEN_TIPS } from "./planTips";
import { plural } from "./planUi";
import { usePlan } from "./planStore";
import { usePlaces } from "./usePlaces";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// Says which D365 table each mould is, a run at a time: "tables 1 to 42 are T301 onwards". The list below shows every pair before anything is saved.

const SHOWN = 12;

export default function MouldLinks({ onBack }: { onBack: () => void }) {
  const { data, act, mouldById } = usePlan();
  const places = usePlaces(true);
  const [kind, setKind] = useState<RangeInput["kind"]>("tables");
  const [f, setF] = useState({ from: "", to: "", first: "" });
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (p: Partial<typeof f>) => { setErr(""); setF((x) => ({ ...x, ...p })); };

  const mine = data.moulds.filter((m) => (kind === "tables" ? m.board === "precast" && m.table_no !== null : m.board === "hollow_core"));
  const linked = mine.filter((m) => m.erp_id).length;
  const shared = sharedTables(data.moulds);
  const ready = !!(f.from && f.to && f.first.trim());
  const r = useMemo(() => (places && ready ? rangeLinks(data.moulds, { kind, from: Math.floor(Number(f.from)), to: Math.floor(Number(f.to)), first: f.first }, places) : null), [places, ready, data.moulds, kind, f]);

  const save = async () => {
    if (!r?.links.length) return;
    setBusy(true); setErr("");
    const got = await api<{ linked: number }>("POST", "/moulds/link", { links: r.links });
    if (!got.ok) { setErr(got.error); setBusy(false); return; }
    await act.refresh();
    setBusy(false);
    act.say(`${plural(r.links.length, "mould")} linked to D365.`);
    setF({ from: "", to: "", first: "" });
  };

  const [loaded, setLoaded] = useState<{ waiting: string[] } | null>(null);
  const [sure, setSure] = useState(false);
  const loadAll = async () => {
    if (!sure) { setSure(true); return; }
    setSure(false); setBusy(true); setErr("");
    const got = await api<{ added: number; updated: number; switched_off: number; waiting: string[] }>("POST", "/moulds/from-d365", {});
    setBusy(false);
    if (!got.ok) { setErr(got.error); return; }
    await act.refresh();
    setLoaded({ waiting: got.data.waiting });
    act.say(`Plant loaded from D365: ${got.data.added} added, ${got.data.updated} updated, ${got.data.switched_off} switched off.`);
  };

  const rows = r ? (all ? r.links : r.links.slice(0, SHOWN)) : [];
  return (
    <div className={v.plant}>
      <div className={v.headRow}>
        <button type="button" className={v.back} aria-label="Back to the list" data-guide="plan.link.back" onClick={onBack}>←</button>
        <h2>D365 tables <InfoTip label="D365 tables">{SCREEN_TIPS.link}</InfoTip></h2>
        <button type="button" className={`${s.btn} ${s.sm} ${s.pri}`} disabled={busy || !r?.links.length} data-guide="plan.link.save" onClick={() => void save()}>{r?.links.length ? `Link ${r.links.length}` : "Link"}</button>
      </div>
      {places && !places.tables.length ? <p className={v.err} role="alert">The D365 tables have not been read yet. Read Casting beds on the Integration middleware page, then come back.</p> : (
        <>
          <div className={s.chips} role="group" aria-label="What to link">
            {([["tables", "Casting tables"], ["lines", "Hollow-core lines"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} data-guide={`plan.link.${k}`} onClick={() => { setKind(k); setErr(""); }}>{l}</button>)}
          </div>
          <div className={v.headRow}>
            <span className={s.note}>Use D365's own tables and bays <InfoTip label="Load from D365">{SCREEN_TIPS.loadD365}</InfoTip></span>
            <button type="button" className={`${s.btn} ${s.sm}`} disabled={busy} data-guide="plan.link.load" onClick={() => void loadAll()}>{sure ? "Yes, load" : "Load from D365"}</button>
          </div>
          {sure && <p className={v.err} role="alert">Tables D365 does not have will be switched off (not deleted). Press Yes, load to go on.</p>}
          {loaded && loaded.waiting.length > 0 && <p className={v.err} role="alert">Planned on a switched-off mould, place again: {loaded.waiting.slice(0, 8).join("; ")}{loaded.waiting.length > 8 ? ` and ${loaded.waiting.length - 8} more` : ""}</p>}
          <p className={s.note}>{linked} of {mine.length} linked{shared.length ? <span className={v.err}>. Used twice: {shared.slice(0, 5).join(", ")}{shared.length > 5 ? " …" : ""}</span> : null}</p>
          {(err || r?.error) && <p className={v.err} role="alert">{err || r?.error}</p>}
          <div className={v.field}>
            <label><span>{kind === "tables" ? "Tables from" : "Lines from"}</span><input type="number" min={1} value={f.from} data-guide="plan.link.from" onChange={(e) => set({ from: e.target.value })} /></label>
            <label><span>to</span><input type="number" min={1} value={f.to} data-guide="plan.link.to" onChange={(e) => set({ to: e.target.value })} /></label>
            <label className={v.wide}><span>The first one in D365</span><input value={f.first} maxLength={40} placeholder={kind === "tables" ? "T301" : "BED-01"} data-guide="plan.link.first" onChange={(e) => set({ first: e.target.value })} /></label>
          </div>
          {r && !r.error && (
            <section>
              {rows.length > 0 && (
                <ul className={v.linkList} aria-label="What will be linked">
                  {rows.map((l) => { const m = mouldById.get(l.id); return <li key={l.id}><span>{m ? mouldLabel(m) : ""}</span><b>{l.erp_id}</b><span>{l.erp_bay ?? "no bay"}</span></li>; })}
                </ul>
              )}
              {r.links.length > SHOWN && <button type="button" className={v.more} data-guide="plan.link.all" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${r.links.length}`}</button>}
              {r.missing.length > 0 && <p className={v.err}>Not in D365: {r.missing.slice(0, 8).join(", ")}{r.missing.length > 8 ? ` and ${r.missing.length - 8} more` : ""}</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}
