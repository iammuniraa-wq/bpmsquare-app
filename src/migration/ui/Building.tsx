"use client";

import { useState, type FocusEvent, type KeyboardEvent } from "react";
import type { FloorCard } from "../modules/buildingView";
import type { FloorId } from "../modules/floors";
import { VIEW, faces, fillHeights, floorLabel, hitFace, labelAt, layoutFloors, pinAt, solidLabel } from "./buildingGeometry";
import s from "./building.module.css";

/** The company as a building: one box per floor, three layers each (outline, ready, in D365). It is drawn, never the only carrier of meaning. */
export default function Building({ floors, pins, active, selected, skeleton, onOpen }: {
  floors: FloorCard[];
  /** Open questions per floor. */
  pins: Partial<Record<FloorId, number>>;
  /** The floor a load is on now. */
  active?: FloorId | null;
  selected?: FloorId | null;
  /** Outlines only, no counts: while the first reading is on its way, or without a connection. */
  skeleton?: boolean;
  onOpen: (id: FloorId) => void;
}) {
  const placed = layoutFloors(floors);
  // The drawing is one layer and the buttons another, on top: a button is the floor's front face, which nothing covers. A whole floor as the
  // button would have a box whose middle lies under the floor above, so a press aimed there opened that floor.
  const [hot, setHot] = useState<FloorId | null>(null);
  const focused = (id: FloorId) => (e: FocusEvent<SVGPolygonElement>) => {
    let keyboard = true;
    try { keyboard = e.currentTarget.matches(":focus-visible"); } catch { /* an older browser: show the focus */ }
    if (keyboard) setHot(id);
  };
  const key = (id: FloorId) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(id); }
  };
  return (
    <svg
      className={`${s.svg} ${skeleton ? s.skeleton : ""}`}
      viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`}
      role="group"
      aria-label="The company as a building, one floor per area"
    >
      {placed.map(({ floor, box }) => {
        const out = faces(box, box.h);
        const fill = fillHeights(floor, box.h);
        const ready = fill.ready > 0 && !skeleton ? faces(box, fill.ready) : null;
        const done = fill.loaded > 0 && !skeleton ? faces(box, fill.loaded) : null;
        const n = pins[floor.id] ?? 0;
        const pin = pinAt(box);
        const label = labelAt(box);
        const cls = [s.floor, !floor.available ? s.na : "", floor.state === "refused" ? s.refused : "", active === floor.id ? s.active : "", selected === floor.id ? s.selected : "", hot === floor.id ? s.hot : ""].join(" ");
        return (
          <g key={floor.id} className={cls} aria-hidden="true" onClick={() => onOpen(floor.id)}>
            <polygon className={`${s.o} ${s.ol} ${s.edge}`} points={out.left} />
            <polygon className={`${s.o} ${s.or} ${s.edge}`} points={out.right} />
            <polygon className={`${s.o} ${s.ot} ${s.edge}`} points={out.top} />
            {ready ? <><polygon className={`${s.r} ${s.rl}`} points={ready.left} /><polygon className={`${s.r} ${s.rr}`} points={ready.right} /><polygon className={`${s.r} ${s.rt}`} points={ready.top} /></> : null}
            {done ? <><polygon className={`${s.d} ${s.dl}`} points={done.left} /><polygon className={`${s.d} ${s.dr}`} points={done.right} /><polygon className={`${s.d} ${s.dt}`} points={done.top} /></> : null}
            <text className={`${s.name} ${!skeleton && floor.available && solidLabel(floor) ? s.onSolid : ""} ${box.w < 4 ? s.tiny : ""}`} transform={label.transform}>{floor.short}</text>
            {n > 0 && !skeleton ? (
              <g className={s.pin} aria-hidden="true">
                <circle cx={pin[0]} cy={pin[1]} r={13} />
                <text x={pin[0]} y={pin[1] + 5}>{n > 9 ? "9+" : n}</text>
              </g>
            ) : null}
          </g>
        );
      })}
      {placed.map(({ floor, box }) => (
        <polygon
          key={floor.id}
          className={s.hit}
          points={hitFace(box)}
          role="button"
          tabIndex={0}
          data-floor={floor.id}
          aria-label={skeleton ? floor.label : floorLabel(floor)}
          onClick={() => onOpen(floor.id)}
          onKeyDown={key(floor.id)}
          onFocus={focused(floor.id)}
          onBlur={() => setHot((h) => (h === floor.id ? null : h))}
          onPointerEnter={() => setHot(floor.id)}
          onPointerLeave={() => setHot((h) => (h === floor.id ? null : h))}
        />
      ))}
    </svg>
  );
}
