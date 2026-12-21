"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import PieceThumb from "./PieceThumb";
import { lookOf, usePlan } from "./planStore";
import s from "./PlanScreen.module.css";

// The small picture that follows the pointer while a piece is dragged. It moves by style, never by state, so a drag stays smooth.

export type FlyHandle = { show: (itemId: string, x: number, y: number) => void; move: (x: number, y: number) => void; hide: () => void };

const PlanFly = forwardRef<FlyHandle>(function PlanFly(_, ref) {
  const { itemById } = usePlan();
  const box = useRef<HTMLDivElement>(null);
  const [id, setId] = useState<string | null>(null);
  useImperativeHandle(ref, () => {
    const at = (x: number, y: number) => { const b = box.current; if (b) { b.style.left = `${x}px`; b.style.top = `${y}px`; } };
    return {
      show: (itemId, x, y) => { setId(itemId); at(x, y); if (box.current) box.current.style.display = "block"; },
      move: at,
      hide: () => { if (box.current) box.current.style.display = "none"; setId(null); },
    };
  }, []);
  const item = id ? itemById.get(id) : undefined;
  return <div ref={box} className={s.fly} aria-hidden="true">{item && <PieceThumb look={lookOf(item)} pxPerM={13} />}</div>;
});
export default PlanFly;
