"use client";

import { Fragment, useMemo, type MouseEvent } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { isDown, lineState } from "@/lib/productionPlan/rules";
import type { PlanMould } from "@/lib/productionPlan/types";
import { usePlan } from "./planStore";
import { dayLong } from "./planUi";
import { SCREEN_TIPS } from "./planTips";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// The hollow-core lines of one day, by bay. A slab is a segment as long as it is, coloured by its project; a suggested one is outlined. A line is
// filled up to its length; the metres used and the area are on the right.

const r1 = (n: number) => Math.round(n * 10) / 10;

export default function LinesView() {
  const { data, ui, setUi, entriesAt, suggestionsAt, itemById, visible, act } = usePlan();
  const day = ui.day;
  const lines = useMemo(() => data.moulds.filter((m) => m.board === "hollow_core" && m.active).sort((a, b) => a.sort_order - b.sort_order), [data.moulds]);
  const bays = useMemo(() => {
    const by = new Map<string, PlanMould[]>();
    for (const m of lines) by.set(m.bay ?? "Lines", [...(by.get(m.bay ?? "Lines") ?? []), m]);
    return [...by];
  }, [lines]);
  const tint = useMemo(() => new Map(data.projects.map((p, i) => [p.id, i % 6])), [data.projects]);

  if (!lines.length) {
    return (
      <div className={v.hc}>
        <h3>No hollow-core lines are set up yet</h3>
        <div><button type="button" className={`${s.btn} ${s.pri}`} data-guide="plan.lines.plant" onClick={() => setUi({ drawer: "plant" })}>Open Plant</button></div>
      </div>
    );
  }

  const onClick = (e: MouseEvent) => {
    const t = e.target as Element, seg = t.closest<HTMLElement>("[data-lens]"), line = t.closest<HTMLElement>("[data-line]");
    if (seg?.dataset.lens && line?.contains(seg)) {
      const [itemId, pieceNo, entryId, key] = seg.dataset.lens.split("|");
      act.open({ itemId, pieceNo: pieceNo ? Number(pieceNo) : null, entryId: entryId || null, suggestionKey: key || null });
    } else if (line?.dataset.line && ui.pick) void act.place(ui.pick, line.dataset.line, day);
  };

  const row = (m: PlanMould) => {
    const key = `${m.id}|${day}`, entries = entriesAt.get(key) ?? [], sugs = suggestionsAt.get(key) ?? [], down = isDown(m, day);
    const st = lineState(m, day, entries);
    const segs = [
      ...entries.map((e) => ({ k: e.id, len: e.length_m ?? 0, item: itemById.get(e.element_item_id), lens: `${e.element_item_id}|${e.piece_no}|${e.id}|`, drag: e.status === "planned" ? `entry:${e.id}` : "", g: false })),
      ...sugs.map((x) => { const i = itemById.get(x.element_item_id); return { k: x.key, len: (i?.shape.width_mm ?? 0) / 1000, item: i, lens: `${x.element_item_id}||${x.entry_id ?? ""}|${x.key}`, drag: "", g: true }; }),
    ];
    const used = r1(segs.reduce((n, x) => n + x.len, 0)), area = r1(segs.reduce((n, x) => n + x.len * ((x.item?.shape.height_mm ?? 1200) / 1000), 0));
    const thick = st.thickness_mm ?? sugs.map((x) => itemById.get(x.element_item_id)?.shape).find(Boolean)?.thickness_mm ?? null;
    const strands = st.count ? st.strands : sugs.map((x) => itemById.get(x.element_item_id)?.shape).find(Boolean)?.strands ?? null;
    return (
      <div key={m.id} data-guide="plan.line" className={`${v.line} ${down ? v.lineDown : ""}`} data-line={m.id}>
        <div>
          <b>{m.name}</b>
          <small>{down ? `Down${m.down_note ? `: ${m.down_note}` : ""}` : thick ? `${thick} mm, ${strands === null ? "strands not known" : `${strands} strands`}` : "Free"}</small>
        </div>
        <div className={v.bed}>
          {segs.map((x) => <i key={x.k} className={`${v[`pj${tint.get(x.item?.project_id ?? "") ?? 0}`]} ${x.g ? v.g : ""} ${visible(x.item) ? "" : v.dim}`} style={{ width: `calc(${(x.len / st.length) * 100}% - 1px)` }}
            data-lens={x.lens} {...(x.drag ? { "data-drag": x.drag } : {})}>{x.len ? x.len.toFixed(1) : ""}</i>)}
        </div>
        <div className={v.m}>{used} of {st.length} m<small>{segs.length ? `${segs.length} slab${segs.length === 1 ? "" : "s"}, ${area} m²` : "Free"}</small></div>
      </div>
    );
  };

  const past = day <= data.today;
  return (
    <div className={`${v.hc} ${ui.pick ? v.hcPicking : ""}`} data-guide="plan.lines" onClick={onClick}>
      <div className={s.row} style={{ justifyContent: "flex-start" }}>
        <h3 style={{ margin: 0 }}>{dayLong(day)}</h3>
        <InfoTip label="Hollow-core lines">{SCREEN_TIPS.line}</InfoTip>
        {past && <span className={s.note}>This day has passed or is running.</span>}
        {data.settings.closedDays.includes(day) && <span className={s.note}>The plant is closed this day.</span>}
      </div>
      {bays.map(([bay, list]) => <Fragment key={bay}><h3>{bay}</h3>{list.map(row)}</Fragment>)}
    </div>
  );
}
