"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PLAN_STATUS_LABEL } from "@/lib/productionPlan/types";
import PieceDrawing, { UnknownPlate } from "./PieceDrawing";
import { lookOf, STATE_LABEL, usePlan, type PieceLook, type PlanStore } from "./planStore";
import { knownShape } from "./three/shapes";
import { useEngine } from "./three/useEngine";
import css from "./Lens.module.css";

// The magnifying glass: a steel ring that grows with a spring where a piece is under the pointer, follows with a little weight, and shows the piece slowly
// turning in real 3D with a caption under it. Mouse and pen only. One delegated listener on the screen's root finds any element that carries
// data-lens="itemId|pieceNo|entryId|suggestionKey"; showLens/hideLens are for the 3D building and for the keyboard.

export type LensTarget = { itemId: string; pieceNo?: number | null; entryId?: string | null; suggestionKey?: string | null };

const GLASS_W = 300, GLASS_H = 420, GAP = 26;
const calm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const mmText = (n: number) => Math.round(n).toLocaleString("en");

type Ctl = { show: (l: LensTarget, x: number, y: number) => void; hide: () => void };
let ctl: Ctl | null = null;
export const showLens = (l: LensTarget, x: number, y: number): void => ctl?.show(l, x, y);
export const hideLens = (): void => ctl?.hide();

type Shown = { key: string; look: PieceLook; kind: "panel" | "slab" | null; caption: ReactNode };

function captionOf(s: PlanStore, l: LensTarget): { look: PieceLook; caption: ReactNode } | null {
  const item = s.itemById.get(l.itemId);
  if (!item) return null;
  const entry = l.entryId ? s.entryById.get(l.entryId) : undefined;
  const sug = l.suggestionKey ? s.suggestions.find((x) => x.key === l.suggestionKey) : undefined;
  const look = lookOf(item), sh = item.shape, vol = entry?.volume_m3 ?? item.volume_m3;
  const known = knownShape(look);
  const size = !known ? "Size not known"
    : known.kind === "slab"
      ? `${mmText(known.length * 1000)} mm long, ${mmText(known.t * 1000)} mm thick${sh.strands ? `, ${sh.strands} strands` : ""}`
      : `${mmText(known.w * 1000)} × ${mmText(known.h * 1000)}${sh.thickness_mm ? ` × ${mmText(sh.thickness_mm)}` : ""} mm`;
  const letter = l.pieceNo ? item.states[l.pieceNo - 1] : undefined;
  const fromLetter = letter === "c" ? STATE_LABEL.cast : letter === "r" ? STATE_LABEL.released : letter === "p" ? STATE_LABEL.planned : letter === "x" ? STATE_LABEL.repair : null;
  let place: string;
  if (entry) {
    const m = s.mouldById.get(entry.mould_id);
    place = `${m?.name ?? "Mould"}, ${dayLabel(entry.plan_date)}: ${entry.status === "released" ? STATE_LABEL.released : PLAN_STATUS_LABEL[entry.status]}`;
  } else if (sug) {
    place = `${s.mouldById.get(sug.mould_id)?.name ?? "Mould"}, ${dayLabel(sug.plan_date)}: ${STATE_LABEL.suggested}`;
  } else if (fromLetter) place = `${fromLetter}, ${item.project_name}`;
  else place = item.project_name;
  return {
    look,
    caption: (
      <>
        <b>{item.sku}{l.pieceNo && item.pieces > 1 ? `, ${l.pieceNo} of ${item.pieces}` : ""}</b>
        {size}{vol ? `, ${vol} m³` : ""}
        <br />{place}
      </>
    ),
  };
}

export default function Lens() {
  const store = usePlan();
  const { engine, version } = useEngine();
  const [shown, setShown] = useState<Shown | null>(null);
  const [on, setOn] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const latest = useRef(store);
  const eng = useRef(engine);
  const q = useRef({ on: false, key: "", x: 0, y: 0, tx: 0, ty: 0, t0: 0, raf: 0, look: null as PieceLook | null, kind: null as "panel" | "slab" | null, tick: null as ((t: number) => void) | null });

  useEffect(() => { latest.current = store; eng.current = engine; });

  const stop = useCallback(() => {
    const s = q.current;
    s.on = false; s.key = "";
    if (s.raf) cancelAnimationFrame(s.raf);
    s.raf = 0;
    setOn(false);
  }, []);

  const paint = useCallback((t: number) => {
    const s = q.current, c = cv.current, g = eng.current;
    if (!c || !g || !s.look) return;
    const a = (t - s.t0) / 1000, still = calm(), e = still ? 0 : Math.exp(-a * 3.2), w = still ? 0 : Math.sin(a * 0.5) * 0.13;
    if (s.kind === "panel") g.drawPiece(c, s.look, { yaw: -0.5 - e * 0.75 + w, pit: 0.13 + e * 0.1, zoom: 1 - e * 0.35 });
    else g.drawPiece(c, s.look, { yaw: 0.4 + e * 0.6 + w, pit: 0.17 + e * 0.12, zoom: 1 - e * 0.3 });
  }, []);

  const place = useCallback(() => {
    const s = q.current, el = root.current;
    if (!el) return;
    s.x += (s.tx - s.x) * (calm() ? 1 : 0.24); s.y += (s.ty - s.y) * (calm() ? 1 : 0.24);
    el.style.transform = `translate(${s.x}px,${s.y}px)`;
  }, []);

  useEffect(() => {
    q.current.tick = (t) => {
      const s = q.current;
      if (!s.on) { s.raf = 0; return; }
      place(); paint(t);
      if (s.tick) s.raf = requestAnimationFrame(s.tick);
    };
  }, [paint, place]);

  const show = useCallback((l: LensTarget, x: number, y: number) => {
    const s = q.current, st = latest.current;
    if (st.opened) { if (s.on) stop(); return; }
    const key = `${l.itemId}|${l.pieceNo ?? ""}|${l.entryId ?? ""}|${l.suggestionKey ?? ""}`;
    const right = x + GLASS_W + GAP + 24 < window.innerWidth;
    s.tx = right ? x + GAP : Math.max(4, x - GLASS_W - GAP);
    s.ty = Math.max(8, Math.min(window.innerHeight - GLASS_H, y - 150));
    const el = root.current;
    if (key !== s.key) {
      const c = captionOf(st, l);
      if (!c) { if (s.on) stop(); return; }
      s.key = key; s.t0 = performance.now(); s.look = c.look;
      const k = knownShape(c.look);
      s.kind = k?.kind ?? null;
      if (!s.on) {
        s.x = s.tx; s.y = s.ty;
        if (el) { el.style.setProperty("--ox", right ? "-20px" : "320px"); el.style.transform = `translate(${s.x}px,${s.y}px)`; }
      }
      setShown({ key, look: c.look, kind: s.kind, caption: c.caption });
    }
    s.on = true;
    setOn(true);
    if (calm()) { place(); requestAnimationFrame(() => paint(performance.now())); return; }
    if (!s.raf && s.tick) s.raf = requestAnimationFrame(s.tick);
  }, [paint, place, stop]);

  useEffect(() => {
    ctl = { show, hide: stop };
    return () => { if (ctl?.hide === stop) ctl = null; stop(); };
  }, [show, stop]);

  // A new piece mounted a new canvas; draw it once at once (the loop takes over). Also when the engine arrives or returns.
  useEffect(() => {
    if (!on || !shown || !engine) return;
    requestAnimationFrame(() => paint(performance.now()));
  }, [on, shown, engine, version, paint]);

  useEffect(() => {
    const host = root.current?.parentElement;
    if (!host) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" || e.buttons) { if (q.current.on) stop(); return; }
      if ((e.target as Element | null)?.closest?.("[data-lens-manual]")) return;
      const el = (e.target as Element | null)?.closest?.("[data-lens]") as HTMLElement | null;
      if (!el || !host.contains(el)) { if (q.current.on) stop(); return; }
      const [itemId, pieceNo, entryId, suggestionKey] = (el.dataset.lens ?? "").split("|");
      if (!itemId) { if (q.current.on) stop(); return; }
      show({ itemId, pieceNo: pieceNo ? Number(pieceNo) : null, entryId: entryId || null, suggestionKey: suggestionKey || null }, e.clientX, e.clientY);
    };
    const away = () => { if (q.current.on) stop(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") away(); };
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", away);
    host.addEventListener("pointerdown", away);
    host.addEventListener("wheel", away, { passive: true });
    window.addEventListener("keydown", key);
    return () => {
      host.removeEventListener("pointermove", move); host.removeEventListener("pointerleave", away); host.removeEventListener("pointerdown", away);
      host.removeEventListener("wheel", away); window.removeEventListener("keydown", key);
    };
  }, [show, stop]);

  // The glass is gone while the panel is open.
  useEffect(() => { if (store.opened && q.current.on) stop(); }, [store.opened, stop]);

  const flat = !engine || !shown?.kind;
  return (
    <div ref={root} className={`${css.lens} ${on ? css.on : ""}`} aria-hidden="true" data-guide="plan.lens">
      {shown && (
        <div className={css.in}>
          <div className={css.gl}>
            {flat ? (
              <div className={css.flat}>
                {shown.kind ? <PieceDrawing look={shown.look} size={{ width: 200 }} dim /> : <UnknownPlate width={170} />}
              </div>
            ) : (
              <canvas ref={cv} key={shown.key} />
            )}
          </div>
          <div className={css.cp}>{shown.caption}</div>
        </div>
      )}
    </div>
  );
}
