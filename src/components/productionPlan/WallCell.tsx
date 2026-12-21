"use client";

import { memo } from "react";
import type { CellModel, Seg } from "./wallModel";
import v from "./PlanViews.module.css";

const cls = (tok: string) => tok.split(" ").map((t) => v[t] ?? "").join(" ");
const text = (s: Seg) => s.label && <>{s.label}{s.sub && <small>{s.sub}</small>}</>;

/** One cell of the wall. Drawn again only when its signature changes, so a wall of a thousand cells stays quick. */
const WallCell = memo(function WallCell({ cell }: { cell: CellModel }) {
  const { segs, flags } = cell;
  const outer = `${v.t} ${cell.first ? v.a : ""} ${flags.split(" ").map(cls).join(" ")}`;
  const style = cell.span > 1 ? { gridColumn: `span ${cell.span}` } : undefined;
  const data = { "data-cell": `${cell.mould}|${cell.day}` };
  if (segs.length === 1) {
    const s = segs[0];
    return <i className={`${outer} ${cls(s.tok)}`} style={style} {...data} {...(s.lens ? { "data-lens": s.lens } : {})} {...(s.drag ? { "data-drag": s.drag } : {})}>{text(s)}</i>;
  }
  return (
    <i className={`${outer} ${v.multi}`} style={style} {...data}>
      {segs.map((s, i) => <b key={i} className={cls(s.tok)} {...(s.lens ? { "data-lens": s.lens } : {})} {...(s.drag ? { "data-drag": s.drag } : {})}>{text(s)}</b>)}
    </i>
  );
}, (a, b) => a.cell.sig === b.cell.sig);
export default WallCell;
