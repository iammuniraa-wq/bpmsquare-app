"use client";

import { useCallback, useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboard, type PointerEvent as ReactPointer, type ReactNode } from "react";
import type { PlanBuilding } from "@/lib/productionPlan/planners";
import { buildFacade, pieceStates, type Facade, type FacadePanel, type PieceState } from "./facade";
import { hideLens, showLens } from "./Lens";
import { STATE_COLOR, usePlan } from "./planStore";
import { faceAtYaw, yawForFace, type BuildingRig } from "./three/buildingRig";
import { useEngine } from "./three/useEngine";
import css from "./BuildingView.module.css";

const TURN_MS = 800;
const calm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const colorOf = (s: PieceState) => (s === "cast" ? STATE_COLOR.cast : s === "released" ? STATE_COLOR.released : s === "planned" ? STATE_COLOR.planned : s === "suggested" ? STATE_COLOR.suggested : s === "repair" ? STATE_COLOR.repair : STATE_COLOR.none);
const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;

type Info = { state: PieceState; suggestionKey: string | null };

/**
 * The turning 3D building, made from the sides, levels and sizes of the items (a picture, not the architect's model). Cast pieces are concrete, planned and suggested
 * ones tinted glass, the rest clear. Turn to a side with the buttons or by dragging; hover is the lens, a press opens the piece. Children lie over the picture.
 * Without WebGL the chosen side is drawn flat.
 */
export default function BuildingView({ building, side, onSide, children }: { building: PlanBuilding | null; side: string | null; onSide: (side: string) => void; children?: ReactNode }) {
  const { data, suggestions, act } = usePlan();
  const { engine, version } = useEngine();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const rig = useRef<BuildingRig | null>(null);
  const yaw = useRef<number | null>(null);
  const anim = useRef(0);
  const frame = useRef(0);
  const drag = useRef<{ x: number; yaw: number; moved: boolean } | null>(null);
  const hover = useRef({ raf: 0, x: 0, y: 0 });

  const facade = useMemo<Facade | null>(() => (building ? buildFacade(building) : null), [building]);
  const info = useMemo(() => {
    const m = new Map<string, Info[]>();
    if (building) for (const i of building.items) m.set(i.id, pieceStates(i, suggestions));
    return m;
  }, [building, suggestions]);
  const entryOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of data.entries) m.set(`${e.element_item_id}|${e.piece_no}`, e.id);
    return m;
  }, [data.entries]);

  const stateOf = useCallback((p: FacadePanel): PieceState => info.get(p.itemId)?.[p.pieceNo - 1]?.state ?? "none", [info]);
  const target = useMemo(() => {
    if (!facade) return 0;
    const own = side !== null ? facade.sideFace[side] : undefined;
    return yawForFace(own ?? Math.max(0, facade.faces.findIndex((f) => f.panels.length > 0)));
  }, [facade, side]);

  const paint = useCallback(() => {
    frame.current = 0;
    const c = canvas.current, r = rig.current;
    if (c && r && yaw.current !== null) r.draw(c, yaw.current);
  }, []);
  const schedule = useCallback(() => { if (!frame.current) frame.current = requestAnimationFrame(paint); }, [paint]);

  // One rig for the engine at hand; a lost context or a late engine makes a new one.
  useEffect(() => {
    const r = engine ? engine.createBuildingRig() : null;
    rig.current = r;
    return () => { r?.dispose(); if (rig.current === r) rig.current = null; };
  }, [engine, version]);

  useEffect(() => {
    if (!facade || !rig.current) return;
    rig.current.set(facade, stateOf);
    if (yaw.current === null) yaw.current = target;
    schedule();
  }, [engine, version, facade, stateOf, target, schedule]);

  const animateTo = useCallback((to: number) => {
    cancelAnimationFrame(anim.current);
    if (yaw.current === null) return;
    const from = yaw.current, d = wrap(to - from);
    if (Math.abs(d) < 0.3 || calm()) { yaw.current = to; schedule(); return; }
    const t0 = performance.now();
    const go = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / TURN_MS)), e = 1 - (1 - k) ** 3;
      yaw.current = from + d * e;
      paint();
      if (k < 1) anim.current = requestAnimationFrame(go); else yaw.current = to;
    };
    anim.current = requestAnimationFrame(go);
  }, [paint, schedule]);

  // Turn to the chosen side, smoothly.
  useEffect(() => {
    animateTo(target);
    return () => cancelAnimationFrame(anim.current);
  }, [target, animateTo]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const h = hover.current;
    const ro = new ResizeObserver(() => schedule());
    ro.observe(el);
    return () => { ro.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0; cancelAnimationFrame(h.raf); h.raf = 0; };
  }, [schedule]);

  const targetOf = (p: { itemId: string; pieceNo: number }) => ({
    itemId: p.itemId, pieceNo: p.pieceNo, entryId: entryOf.get(`${p.itemId}|${p.pieceNo}`) ?? null, suggestionKey: info.get(p.itemId)?.[p.pieceNo - 1]?.suggestionKey ?? null,
  });

  const sideOfFace = (i: number) => facade?.faces[i]?.side ?? null;
  const down = (e: ReactPointer<HTMLCanvasElement>) => {
    if (yaw.current === null) return;
    cancelAnimationFrame(anim.current);
    drag.current = { x: e.clientX, yaw: yaw.current, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointer<HTMLCanvasElement>) => {
    const d = drag.current;
    if (d) {
      if (Math.abs(e.clientX - d.x) > 4) { d.moved = true; hideLens(); }
      if (d.moved) { yaw.current = d.yaw + (e.clientX - d.x) * 0.4; schedule(); }
      return;
    }
    if (e.pointerType === "touch") return;
    hover.current.x = e.clientX; hover.current.y = e.clientY;
    if (hover.current.raf) return;
    hover.current.raf = requestAnimationFrame(() => {
      hover.current.raf = 0;
      const c = canvas.current, hit = c && rig.current?.hit(c, hover.current.x, hover.current.y);
      if (hit) showLens(targetOf(hit), hover.current.x, hover.current.y); else hideLens();
    });
  };
  const up = (e: ReactPointer<HTMLCanvasElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || yaw.current === null) return;
    if (d.moved) {
      if (!facade?.faces.some((f) => f.side)) return;
      const s = sideOfFace(faceAtYaw(yaw.current));
      if (s && s !== side) onSide(s); else animateTo(target);
      return;
    }
    const c = canvas.current, hit = c && rig.current?.hit(c, e.clientX, e.clientY);
    if (hit) { hideLens(); act.open(targetOf(hit)); }
  };
  const key = (e: ReactKeyboard) => {
    if (!facade || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const have = facade.faces.filter((f) => f.side);
    if (have.length < 2) return;
    e.preventDefault();
    const at = Math.max(0, have.findIndex((f) => f.side === side)), n = have[(at + (e.key === "ArrowRight" ? 1 : have.length - 1)) % have.length];
    if (n.side) onSide(n.side);
  };

  const quiet: string[] = [];
  if (facade?.assumed) quiet.push("Sides not set. This is only a picture.");
  if (facade?.extra.length) quiet.push(`Sides not drawn: ${facade.extra.join(", ")}.`);
  if (facade && facade.hidden > 0) quiet.push(`Showing ${facade.shown.toLocaleString("en")} of ${(facade.shown + facade.hidden).toLocaleString("en")} pieces.`);

  return (
    <div ref={box} className={css.view} data-guide="plan.building.view">
      {engine && facade ? (
        <canvas
          ref={canvas} className={css.canvas} tabIndex={0} role="group" data-lens-manual=""
          aria-label="The building in 3D. Drag to turn it, or use the left and right arrow keys to go to another side."
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => { if (!drag.current) hideLens(); }} onKeyDown={key}
        />
      ) : facade ? (
        <Flat facade={facade} side={side} info={info} entryOf={entryOf} />
      ) : null}
      {quiet.length > 0 && <p className={css.quiet}>{quiet.join(" ")}</p>}
      {children}
    </div>
  );
}

/** The chosen side as a flat elevation: the picture when WebGL is missing. */
function Flat({ facade, side, info, entryOf }: { facade: Facade; side: string | null; info: Map<string, Info[]>; entryOf: Map<string, string> }) {
  const { act } = usePlan();
  const index = (side !== null ? facade.sideFace[side] : undefined) ?? Math.max(0, facade.faces.findIndex((f) => f.panels.length > 0));
  const f = facade.faces[index];
  const L = Math.max(1, f.length), H = Math.max(1, facade.height);
  const open = (e: { target: EventTarget }) => {
    const g = (e.target as Element).closest?.("[data-lens]") as HTMLElement | null;
    if (!g) return;
    const [itemId, pieceNo, entryId, suggestionKey] = (g.dataset.lens ?? "").split("|");
    act.open({ itemId, pieceNo: Number(pieceNo), entryId: entryId || null, suggestionKey: suggestionKey || null });
  };
  return (
    <svg className={css.flat} viewBox={`-0.5 -0.5 ${L + 1} ${H + 1}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`Elevation of ${f.side ?? "the building"}`} onClick={open}>
      <rect x="-0.5" y={H} width={L + 1} height="0.5" fill="var(--pp-soft)" />
      {f.panels.map((p) => {
        const inf = info.get(p.itemId)?.[p.pieceNo - 1];
        return (
          <g key={`${p.itemId}|${p.pieceNo}`} data-lens={`${p.itemId}|${p.pieceNo}|${entryOf.get(`${p.itemId}|${p.pieceNo}`) ?? ""}|${inf?.suggestionKey ?? ""}`} style={{ cursor: "pointer" }}>
            <rect x={p.x + 0.04} y={H - p.y - p.h + 0.04} width={Math.max(0.05, p.w - 0.08)} height={Math.max(0.05, p.h - 0.08)} fill={colorOf(inf?.state ?? "none")} stroke="var(--pp-ink2)" strokeWidth=".05" />
            {(p.openings ?? []).map((o, i) => <rect key={i} x={p.x + o.x / 1000} y={H - p.y - (o.y + o.h) / 1000} width={o.w / 1000} height={o.h / 1000} fill="var(--pp-ink)" opacity=".55" />)}
          </g>
        );
      })}
    </svg>
  );
}
