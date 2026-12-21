"use client";

import { memo, useCallback, useMemo, type CSSProperties } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { dayCapacity, dayStat } from "@/lib/productionPlan/planners";
import { isDown, lineState, LINE_LENGTH_M, mouldLabel } from "@/lib/productionPlan/rules";
import type { PlanEntry, PlanMould, Suggestion } from "@/lib/productionPlan/types";
import BuildingStage, { StageEmpty } from "./BuildingStage";
import { bandColumns, dayFull, dayShort, needsYou, noun, type BandColumn, type NeedAct } from "./dashboardFacts";
import { at, STATE_COLOR, STATE_LABEL, usePlan } from "./planStore";
import { VIEW_TIPS } from "./viewTips";
import css from "./DashboardView.module.css";

const STACK = ["suggested", "planned", "repair", "released", "cast"] as const;
const round1 = (n: number) => Math.round(n * 10) / 10;
const lensOf = (e: PlanEntry | undefined, s: Suggestion | undefined): string | undefined =>
  e ? `${e.element_item_id}|${e.piece_no}|${e.id}|` : s ? `${s.element_item_id}||${s.entry_id ?? ""}|${s.key}` : undefined;

type BandProps = {
  cols: BandColumn[]; week: readonly string[]; day: string; today: string;
  entriesAt: ReadonlyMap<string, PlanEntry[]>; suggestionsAt: ReadonlyMap<string, Suggestion[]>; shown: ReadonlySet<string>;
  onOpen: (lens: string) => void; onDay: (day: string) => void;
};

const Band = memo(function Band({ cols, week, day, today, entriesAt, suggestionsAt, shown, onOpen, onDay }: BandProps) {
  const style = { "--n": cols.length, "--r": week.length * 2 } as CSSProperties;
  const cell = (m: PlanMould | null, d: string, z: number, key: string) => {
    if (!m) return <i key={key} className={css.nil} />;
    const e = entriesAt.get(at(m.id, d))?.[0], s = e ? undefined : suggestionsAt.get(at(m.id, d))?.[0];
    const state = e ? e.status : s ? "suggested" : (!m.active || isDown(m, d)) && d > today ? "down" : "free";
    const dim = (e && !shown.has(e.element_item_id)) || (s && !shown.has(s.element_item_id));
    return <i key={key} className={`${css.t} ${css[state]} ${z === 0 ? css.z0 : ""} ${dim ? css.dim : ""} ${!e && d <= today ? css.past : ""}`} data-lens={lensOf(e, s)} />;
  };
  return (
    <div
      className={css.grid86}
      style={style}
      role="group"
      aria-label="Every casting table by day"
      onClick={(ev) => {
        const t = ev.target instanceof Element ? ev.target : null;
        const dayBtn = t?.closest<HTMLElement>("[data-day]"), lens = t?.closest<HTMLElement>("[data-lens]");
        if (dayBtn?.dataset.day) onDay(dayBtn.dataset.day);
        else if (lens?.dataset.lens) onOpen(lens.dataset.lens);
      }}
    >
      <span />
      {cols.map((c, i) => <span key={c.key} className={css.tn}>{c.a?.table_no != null && (i === 0 || (i + 1) % 5 === 0) ? c.label : ""}</span>)}
      {week.flatMap((d) => [0, 1].flatMap((z) => [
        ...(z === 0 ? [<button key={`${d}|l`} type="button" data-day={d} data-guide="plan.dash.band.day" aria-pressed={d === day} className={`${css.dl} ${d === day ? css.on : ""} ${d === today ? css.now : ""}`}>{dayShort(d, today)}</button>] : []),
        ...cols.map((c) => cell(z ? c.b : c.a, d, z, `${d}|${z}|${c.key}`)),
      ]))}
    </div>
  );
});

export default function DashboardView() {
  const { data, ui, setUi, suggestions, itemById, mouldById, entriesAt, suggestionsAt, visible, act } = usePlan();
  const today = data.today;
  const week = data.weeks[ui.week] ?? data.weeks[0] ?? [];
  const day = week.includes(ui.day) ? ui.day : week.includes(today) ? today : week[0] ?? today;
  const filtered = ui.projectId !== null || ui.thickness !== null;

  const items = useMemo(() => data.items.filter((i) => visible(i)), [data.items, visible]);
  const shown = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const precast = useMemo(() => data.moulds.filter((m) => m.board === "precast"), [data.moulds]);
  const castE = useMemo(() => data.entries.filter((e) => mouldById.get(e.mould_id)?.board === "precast"), [data.entries, mouldById]);
  const castS = useMemo(() => suggestions.filter((s) => !s.entry_id && mouldById.get(s.mould_id)?.board === "precast"), [suggestions, mouldById]);
  const stats = useMemo(() => week.map((d) => dayStat(d, castE.filter((e) => shown.has(e.element_item_id)), castS.filter((s) => shown.has(s.element_item_id)), itemById)), [week, castE, castS, shown, itemById]);
  const all = useMemo(() => week.map((d) => dayStat(d, castE, castS, itemById)), [week, castE, castS, itemById]);
  const caps = useMemo(() => week.map((d) => dayCapacity(data.moulds, d)), [week, data.moulds]);
  const cols = useMemo(() => bandColumns(data.moulds), [data.moulds]);
  const rows = useMemo(() => needsYou({ items, entries: data.entries, suggestions, moulds: data.moulds, needs: data.needs, today, settings: data.settings, ordersWired: data.ordersWired }), [items, data, suggestions, today]);

  const cur = stats[Math.max(0, week.indexOf(day))] ?? dayStat(day, [], [], itemById);
  const mx = Math.max(1, ...caps, ...stats.map((s) => s.total)) * 1.1;
  const uniform = caps.every((c) => c === caps[0]);
  const perOne = precast.every((m) => m.casts_per_day === 1);
  const unit = perOne ? "moulds" : "castings";
  const capSum = caps.reduce((s, c) => s + c, 0), usedSum = stats.reduce((s, c) => s + c.total, 0);
  const free = week.reduce((s, d, i) => (d > today ? s + Math.max(0, caps[i] - all[i].total) : s), 0);

  const lines = useMemo(() => data.moulds.filter((m) => m.board === "hollow_core" && m.active), [data.moulds]);
  const beds = lines.map((m, i) => {
    const on = entriesAt.get(at(m.id, day)) ?? [], sug = (suggestionsAt.get(at(m.id, day)) ?? []).filter((s) => !s.entry_id);
    const st = lineState(m, day, on), len = (s: Suggestion) => (itemById.get(s.element_item_id)?.shape.width_mm ?? 0) / 1000;
    const hit = (id: string) => shown.has(id);
    const used = st.used + sug.reduce((t, s) => t + len(s), 0);
    const mine = on.filter((e) => hit(e.element_item_id)).reduce((t, e) => t + (e.length_m ?? 0), 0) + sug.filter((s) => hit(s.element_item_id)).reduce((t, s) => t + len(s), 0);
    return { m, i, on, sug, st, used, mine, len };
  });
  const lineTotal = beds.reduce((s, b) => s + b.st.length, 0), lineUsed = beds.reduce((s, b) => s + b.used, 0), lineMine = beds.reduce((s, b) => s + b.mine, 0);

  const go = (a: NeedAct) => {
    if (a.kind === "need") {
      const clash = new Set(items.filter((i) => (i.building ?? "") === a.building).map((i) => i.project_id)).size > 1;
      setUi({ view: "need", building: a.building, side: a.side || null, drawer: "need", ...(clash ? { projectId: a.projectId } : {}) });
    } else if (a.kind === "drawer") setUi({ view: "plan", drawer: a.drawer });
    else if (a.kind === "lines") setUi({ view: "plan", board: "hollow_core", day: a.day });
    else act.open({ itemId: a.itemId, entryId: a.entryId ?? null });
  };
  const openLens = useCallback((l: string) => { const [itemId, no, entryId, key] = l.split("|"); act.open({ itemId, pieceNo: no ? Number(no) : null, entryId: entryId || null, suggestionKey: key || null }); }, [act]);
  const pickDay = useCallback((d: string) => setUi({ day: d }), [setUi]);

  const nothingAtAll = data.items.length === 0;
  const dayName = day === today ? "today" : dayShort(day, today);
  const words = day <= today ? "cast" : "planned";
  const fillPct = capSum ? Math.round((usedSum / capSum) * 100) : 0;

  return (
    <div className={css.dash} data-plan-view="dashboard">
      <BuildingStage empty={<StageEmpty />} />

      <section className={css.tile} aria-labelledby="pp-dash-cast">
        <div className={css.row}>
          <div>
            <div className={css.head}><h2 id="pp-dash-cast">Castings, {dayName}</h2><InfoTip label="Castings">{VIEW_TIPS.castings}</InfoTip></div>
            <div className={css.num}>{day <= today ? `${cur.cast} of ${cur.total}` : cur.total}<small>{words}, {Math.round(cur.volume_m3)} m³</small></div>
          </div>
          <button type="button" className={css.go} data-guide="plan.dash.castings.open" onClick={() => setUi({ view: "plan", board: "precast" })}>Open</button>
        </div>
        {precast.length === 0 ? (
          <div className={css.next}><span>No moulds yet.</span><button type="button" className={css.go} data-guide="plan.dash.moulds.add" onClick={() => setUi({ drawer: "plant" })}>Add them in Plant</button></div>
        ) : (
          <>
            <div className={css.cols} role="group" aria-label="Castings per day">
              {uniform && <div className={css.cap} style={{ bottom: `${(caps[0] / mx) * 100}%` }}><span>{caps[0]} {unit}</span></div>}
              {week.map((d, i) => {
                const c = stats[i];
                return (
                  <button key={d} type="button" data-guide="plan.dash.castings.day" aria-pressed={d === day} aria-label={`${dayFull(d)}: ${c.total} ${noun(c.total, "casting")}, ${caps[i]} ${unit} in use`} data-tip={[dayFull(d), ...STACK.filter((k) => c[k]).map((k) => `${STATE_LABEL[k]} ${c[k]}`), `${Math.round(c.volume_m3)} m³ of concrete`, `${caps[i]} ${unit} in use`].join("<br>").replace("<br>", "|")} onClick={() => setUi({ day: d })}>
                    {!uniform && <span className={css.capDay} style={{ bottom: `${(caps[i] / mx) * 100}%` }} />}
                    <b>{c.total || ""}</b>
                    {STACK.filter((k) => c[k]).map((k) => <i key={k} style={{ height: `calc(${(c[k] / mx) * 100}% - 2px)`, background: STATE_COLOR[k] }} />)}
                  </button>
                );
              })}
            </div>
            <div className={css.xl}>{week.map((d) => <span key={d} className={`${d === day ? css.on : ""} ${d === today ? css.now : ""}`}>{dayShort(d, today)}</span>)}</div>
            <div className={css.leg}>
              {(["cast", "released", "planned"] as const).map((k) => <span key={k}><i style={{ background: STATE_COLOR[k] }} />{STATE_LABEL[k]}</span>)}
              {stats.some((s) => s.suggested) && <span><i style={{ background: STATE_COLOR.suggested }} />{STATE_LABEL.suggested}</span>}
              {stats.some((s) => s.repair) && <span><i style={{ background: STATE_COLOR.repair }} />{STATE_LABEL.repair}</span>}
              <span><i className={css.dashKey} />{uniform ? `${caps[0]} ${unit} in use` : `${unit} in use that day`}</span>
            </div>
          </>
        )}
      </section>

      <div className={css.duo}>
        <section className={css.tile} aria-labelledby="pp-dash-needs">
          <div className={css.head}><h2 id="pp-dash-needs">Needs you</h2><InfoTip label="Needs you">{VIEW_TIPS.needs}</InfoTip></div>
          {rows.map((r) => (
            <button key={r.id} type="button" className={css.need} data-guide="plan.dash.need" onClick={() => go(r.act)}>
              <span className={`${css.n} ${r.bad ? css.bad : ""}`}>{r.n}</span>
              <span><b>{r.title}</b><small>{r.detail}</small></span>
            </button>
          ))}
          {rows.length === 0 && (nothingAtAll
            ? <span className={css.note}>Nothing to plan yet. Make items from a released drawing.</span>
            : items.length === 0
              ? <div className={css.next}><span>The filters hide every item.</span><button type="button" className={css.go} data-guide="plan.dash.filters" onClick={() => setUi({ drawer: "filters" })}>Open Filters</button></div>
              : <span className={css.note}>Nothing needs you today.</span>)}
        </section>

        <section className={css.tile} aria-labelledby="pp-dash-hc">
          <div className={css.row}>
            <div>
              <div className={css.head}><h2 id="pp-dash-hc">Hollow core, {dayName}</h2><InfoTip label="Hollow core">{VIEW_TIPS.hollowCore}</InfoTip></div>
              <div className={`${css.num} ${css.numS}`}>{Math.round(filtered ? lineMine : lineUsed).toLocaleString("en")} m<small>of {Math.round(filtered ? lineUsed : lineTotal).toLocaleString("en")} m{filtered ? " in use" : ""}</small></div>
            </div>
            <button type="button" className={css.go} data-guide="plan.dash.lines.open" onClick={() => setUi({ view: "plan", board: "hollow_core", day })}>Open</button>
          </div>
          {lines.length === 0 ? (
            <div className={css.next}><span>No hollow-core lines yet.</span><button type="button" className={css.go} data-guide="plan.dash.lines.add" onClick={() => setUi({ drawer: "plant" })}>Add them in Plant</button></div>
          ) : (
            <div className={css.beds}>
              {beds.map(({ m, i, on, sug, st, used, len }) => {
                const count = on.length + sug.length, over = st.length || LINE_LENGTH_M;
                return (
                  <button key={m.id} type="button" data-guide="plan.dash.line" aria-label={`${mouldLabel(m)}: ${count ? `${count} ${noun(count, "slab")}, ${round1(used)} of ${round1(over)} m` : "free"}`} data-tip={`${mouldLabel(m)}|${count ? `${st.thickness_mm ?? ""} mm, ${st.strands ?? "no"} strands<br>${count} ${noun(count, "slab")}, ${round1(used)} of ${round1(over)} m` : "Free"}`} onClick={() => setUi({ view: "plan", board: "hollow_core", day })}>
                    <span>{i + 1}</span>
                    <span className={css.bed}>
                      {on.map((e) => <i key={e.id} data-lens={lensOf(e, undefined)} className={shown.has(e.element_item_id) ? "" : css.dim} style={{ width: `calc(${((e.length_m ?? 0) / over) * 100}% - 1px)`, background: STATE_COLOR[e.status] }} />)}
                      {sug.map((s) => <i key={s.key} data-lens={lensOf(undefined, s)} className={`${css.ghost} ${shown.has(s.element_item_id) ? "" : css.dim}`} style={{ width: `calc(${(len(s) / over) * 100}% - 1px)` }} />)}
                    </span>
                    <span>{count ? `${Math.round(used)} m` : "Free"}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className={`${css.tile} ${css.band}`} aria-labelledby="pp-dash-band">
        <div className={`${css.row} ${css.mid}`}>
          <div className={css.head}><h2 id="pp-dash-band">{cols.length} {cols.length === 1 ? "table" : "tables"}</h2><InfoTip label="All tables">{VIEW_TIPS.band}</InfoTip></div>
          <span className={css.note}>{capSum ? `${fillPct}% ${filtered ? "of the week matches the filter" : "filled"}${free ? `, ${free} free ${noun(free, "place")} left` : ""}` : ""}</span>
          <button type="button" className={css.go} data-guide="plan.dash.band.open" onClick={() => setUi({ view: "plan", board: "precast" })}>Open</button>
        </div>
        {cols.length === 0
          ? <div className={css.next}><span>No moulds yet.</span><button type="button" className={css.go} data-guide="plan.dash.band.add" onClick={() => setUi({ drawer: "plant" })}>Add them in Plant</button></div>
          : (
            <>
              <Band cols={cols} week={week} day={day} today={today} entriesAt={entriesAt} suggestionsAt={suggestionsAt} shown={shown} onOpen={openLens} onDay={pickDay} />
              <div className={css.leg}>
                {(["cast", "released", "planned", "suggested"] as const).map((k) => <span key={k}><i style={{ background: STATE_COLOR[k] }} />{STATE_LABEL[k]}</span>)}
                <span><i className={css.freeKey} />Free</span><span><i style={{ background: STATE_COLOR.repair }} />Mould down or repair</span>
              </div>
            </>
          )}
      </section>
    </div>
  );
}

