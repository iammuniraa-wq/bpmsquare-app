"use client";

import { Fragment, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { showLensFor } from "./lensBridge";
import { usePlan } from "./planStore";
import { dateShort, dayName } from "./planUi";
import { useNarrow } from "./useNarrow";
import WallCell from "./WallCell";
import { cellOf, wallRows, type Row } from "./wallModel";
import s from "./PlanScreen.module.css";
import v from "./PlanViews.module.css";

// The wall: one row per casting table, the days across, every mould of a table side by side. Clicks, drags and the arrow keys are handled once at the
// top of the wall by looking at the cell under them, so no cell carries a handler.

type Cursor = { r: number; c: number };

export default function WallView() {
  const { data, ui, setUi, entriesAt, suggestionsAt, suggestions, itemById, visible, act } = usePlan();
  const narrow = useNarrow();
  const box = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState<Cursor | null>(null);
  const days = data.weeks[ui.week] ?? [];
  const { rows, slots } = useMemo(() => wallRows(data.moulds), [data.moulds]);
  const closed = useMemo(() => new Set(data.settings.closedDays), [data.settings.closedDays]);
  const moving = useMemo(() => new Set(suggestions.map((x) => x.entry_id).filter((x): x is string => !!x)), [suggestions]);
  const names = ui.names;
  const two = !narrow && !names && rows.length > 12;
  const named = rows.some((r) => !r.numbered);

  const curCell = (c: Cursor | null): string | null => {
    if (!c) return null;
    const row = rows[c.r], day = days[Math.floor(c.c / slots)];
    const m = row && (row.numbered ? row.moulds[Math.min(c.c % slots, row.moulds.length - 1)] : row.moulds[0]);
    return m && day ? `${m.id}|${day}` : null;
  };
  const curKey = curCell(cur);
  const ctx = { entries: entriesAt, suggestions: suggestionsAt, moving, closed, today: data.today, itemById, visible, names };

  const block = (list: Row[]) => (
    <div className={v.blk} style={{ ["--cols" as string]: days.length * slots, ["--lab" as string]: named ? "64px" : list.some((r) => r.label.length > 3) ? "36px" : "26px" }}>
      <span />
      {days.map((d) => (
        <span key={d} className={`${v.d} ${d === data.today ? v.now : ""} ${closed.has(d) ? v.shut : ""}`} style={{ gridColumn: `span ${slots}` }}>
          {closed.has(d) ? "Closed" : d === data.today ? "Today" : <>{dayName(d, data.today)}<span className={v.lg}> {dateShort(d).split(" ")[1]}</span></>}
        </span>
      ))}
      {list.map((row, ri) => {
        const cells: ReactNode[] = [<span key={`l${row.key}`} className={`${v.n} ${row.numbered && ri % 2 ? v.alt : ""}`} title={row.label}>{row.label}</span>];
        for (const d of days) {
          row.moulds.forEach((m, si) => {
            const cell = cellOf(m, d, ctx, si === 0, row.numbered ? 1 : slots, curKey === `${m.id}|${d}`);
            cells.push(<WallCell key={cell.id} cell={cell} />);
          });
          if (row.numbered) for (let k = row.moulds.length; k < slots; k++) cells.push(<i key={`${row.key}|${d}|${k}`} className={v.t} aria-hidden="true" />);
        }
        return <Fragment key={row.key}>{cells}</Fragment>;
      })}
    </div>
  );

  if (!rows.length) {
    return (
      <div className={v.wall}>
        <div className={v.empty}>
          <h2>No casting tables are set up yet</h2>
          <button type="button" className={`${s.btn} ${s.pri}`} data-guide="plan.wall.plant" onClick={() => setUi({ drawer: "plant" })}>Open Plant</button>
        </div>
      </div>
    );
  }

  const open = (lens: string) => {
    const [itemId, pieceNo, entryId, key] = lens.split("|");
    act.open({ itemId, pieceNo: pieceNo ? Number(pieceNo) : null, entryId: entryId || null, suggestionKey: key || null });
  };
  const onClick = (e: MouseEvent) => {
    const t = e.target as Element, cell = t.closest<HTMLElement>("[data-cell]");
    if (!cell?.dataset.cell) return;
    const seg = t.closest<HTMLElement>("[data-lens]");
    if (seg && cell.contains(seg) && seg.dataset.lens) { open(seg.dataset.lens); return; }
    if (ui.pick) { const [m, d] = cell.dataset.cell.split("|"); void act.place(ui.pick, m, d); }
  };
  const onKey = (e: KeyboardEvent) => {
    const total = days.length * slots;
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      let { r, c } = cur ?? { r: 0, c: 0 };
      if (e.key === "ArrowUp") r--; else if (e.key === "ArrowDown") r++; else if (e.key === "ArrowLeft") c--; else c++;
      r = Math.max(0, Math.min(rows.length - 1, r)); c = Math.max(0, Math.min(total - 1, c));
      setCur({ r, c });
      const key = curCell({ r, c });
      requestAnimationFrame(() => {
        const el = key && box.current?.querySelector<HTMLElement>(`[data-cell="${key}"]`);
        if (!el) return;
        el.scrollIntoView({ block: "nearest" });
        const lens = (el.dataset.lens ? el : el.querySelector<HTMLElement>("[data-lens]"))?.dataset.lens;
        if (lens) { const b = el.getBoundingClientRect(), [itemId, pieceNo, entryId, sk] = lens.split("|"); showLensFor({ itemId, pieceNo: pieceNo ? Number(pieceNo) : null, entryId: entryId || null, suggestionKey: sk || null }, b.right, b.top); }
      });
    } else if (e.key === "Enter" && curKey) {
      const el = box.current?.querySelector<HTMLElement>(`[data-cell="${curKey}"]`);
      const lens = (el?.dataset.lens ? el : el?.querySelector<HTMLElement>("[data-lens]"))?.dataset.lens;
      if (lens) open(lens);
      else if (ui.pick) { const [m, d] = curKey.split("|"); void act.place(ui.pick, m, d); }
    }
  };

  const half = Math.ceil(rows.length / 2);
  return (
    <div className={v.wall}>
      <div ref={box} className={`${v.blocks} ${names ? v.names : ""} ${ui.pick ? v.picking : ""}`} tabIndex={0} role="group" data-guide="plan.wall"
        aria-label="Casting tables by day. Use the arrow keys to move and Enter to open." onClick={onClick} onKeyDown={onKey}>
        {two ? <>{block(rows.slice(0, half))}{block(rows.slice(half))}</> : block(rows)}
      </div>
    </div>
  );
}
