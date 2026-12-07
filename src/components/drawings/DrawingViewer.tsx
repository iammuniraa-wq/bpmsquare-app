"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { Select } from "@/components/ui/Input";
import { layerColor, readableOn } from "@/lib/cad/aci";
import { handleBoxes, handleShapes, layerPaths, pickAt, textMetrics, type Box, type DrawingModel, type TextPrim } from "@/lib/cad/drawingModel";
import { CAD_TIPS } from "@/lib/cad/tips";
import { boxesTouch, fitView, groupTransform, lerpView, panBy, scaleRange, toWorld, visibleBox, zoomAt, type Size, type View } from "@/lib/cad/viewport";
import { call } from "./api";
import s from "./DrawingViewer.module.css";

// The "Drawing" view of the Extraction tab (docs/design/pcbs-cad-extraction.md section 4, slice 2): the drawing drawn from the stored geometry as
// plain SVG. A layer is ONE path element however many shapes it holds, so a drawing of 100 000 shapes still pans smoothly; text under a few pixels
// high is not drawn. A click picks the shape's handle (the INSERT's handle for anything that came out of a block) and hands it to the Extraction
// tab, which shows the rows read from it; a row's "Show" hands a handle back and the view zooms to it.

const MAX_TEXTS = 2500;
const MIN_TEXT_PX = 5;
const PICK_PX = 8;
const DRAG_PX = 4;

export type Focus = { handles: string[]; n: number };
type Props = { base: string; fileHash: string | null; selected: string | null; onSelect: (handle: string | null) => void; focus: Focus | null };

const LayerPath = memo(function LayerPath({ d, color }: { d: string; color: string }) {
  return <path d={d} stroke={color} fill="none" strokeWidth={1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />;
});

function useDark(ref: React.RefObject<HTMLElement | null>): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const el = ref.current?.closest("[data-mode]") as HTMLElement | null;
    const read = () => setDark(el?.getAttribute("data-mode") === "dark");
    read();
    if (!el) return;
    const mo = new MutationObserver(read);
    mo.observe(el, { attributes: true, attributeFilter: ["data-mode"] });
    return () => mo.disconnect();
  }, [ref]);
  return dark;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function DrawingViewer({ base, fileHash, selected, onSelect, focus }: Props) {
  const [model, setModel] = useState<DrawingModel | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "error" | "ok">("loading");
  const [error, setError] = useState("");
  const [layoutIdx, setLayoutIdx] = useState(0);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [layersOpen, setLayersOpen] = useState(false);
  const [view, setView] = useState<View>({ cx: 0, cy: 0, s: 1 });
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [announce, setAnnounce] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const viewRef = useRef(view);
  const sizeRef = useRef(size);
  const fitRef = useRef<View>({ cx: 0, cy: 0, s: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: 0, startDist: 0 });
  const anim = useRef<number | null>(null);
  const pendingZoom = useRef<string | null>(null);
  const [zoomTick, setZoomTick] = useState(0);
  const wantZoom = (h: string) => { pendingZoom.current = h; setZoomTick((n) => n + 1); };
  const dark = useDark(box);

  // ── Load ──────────────────────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    let live = true;
    setState("loading"); setModel(null);
    void (async () => {
      const r = await call<DrawingModel>(`${base}/drawing`, "GET");
      if (!live) return;
      if (!r.ok) { setError(r.error); setState(r.error === "Not found" ? "missing" : "error"); return; }
      const m = r.data;
      if (!m || m.v !== 1 || !Array.isArray(m.layouts)) { setState("missing"); return; }
      if (fileHash && m.fileHash && m.fileHash !== fileHash) { setState("missing"); return; }
      setModel(m);
      setHidden(new Set(m.layers.flatMap((l, i) => (l.off || l.frozen ? [i] : []))));
      setLayoutIdx(0);
      setState("ok");
    })();
    return () => { live = false; };
  }, [base, fileHash]);

  const layout = model?.layouts[Math.min(layoutIdx, (model?.layouts.length ?? 1) - 1)] ?? null;

  // ── Size and camera ───────────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { const z = { w: el.clientWidth, h: el.clientHeight }; sizeRef.current = z; setSize(z); });
    ro.observe(el);
    const z = { w: el.clientWidth, h: el.clientHeight }; sizeRef.current = z; setSize(z);
    return () => ro.disconnect();
  }, [state]);

  const apply = useCallback((v: View) => { viewRef.current = v; setView(v); }, []);
  const stopAnim = () => { if (anim.current !== null) { cancelAnimationFrame(anim.current); anim.current = null; } };
  const animateTo = useCallback((to: View) => {
    stopAnim();
    if (reducedMotion()) { apply(to); return; }
    const from = viewRef.current, t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 240);
      apply(lerpView(from, to, 1 - Math.pow(1 - t, 3)));
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  }, [apply]);
  useEffect(() => stopAnim, []);

  const extents = layout?.extents ?? null;
  const diag = extents ? Math.hypot(extents[2] - extents[0], extents[3] - extents[1]) : 1000;
  // A text whose height the file does not state is drawn at a size that reads at the fitted view.
  const fallbackH = Math.max(diag / 300, 1e-6);

  const fit = useCallback((animate = true) => {
    const f = fitView(extents, sizeRef.current);
    fitRef.current = f;
    if (animate) animateTo(f); else apply(f);
  }, [extents, apply, animateTo]);

  // Fit when the layout changes or the screen first has a size.
  const sized = size.w > 0 && size.h > 0;
  const fittedFor = useRef<unknown>(null);
  useEffect(() => { if (sized && layout && fittedFor.current !== layout) { fittedFor.current = layout; stopAnim(); fit(false); } }, [layout, sized]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Derived drawing data ──────────────────────────────────────────────────────────────────────────────────────
  const paths = useMemo(() => (layout ? layerPaths(layout) : new Map<number, string>()), [layout]);
  const boxes = useMemo(() => (layout ? handleBoxes(layout, fallbackH) : new Map<number, Box>()), [layout, fallbackH]);
  const handleIndex = useMemo(() => new Map((model?.handles ?? []).map((h, i) => [h.toUpperCase(), i])), [model]);
  const present = useMemo(() => {
    const counts = new Map<number, number>();
    if (layout) { for (const p of layout.geo) counts.set(p[1], (counts.get(p[1]) ?? 0) + 1); for (const t of layout.text) counts.set(t[0], (counts.get(t[0]) ?? 0) + 1); }
    return counts;
  }, [layout]);
  const colors = useMemo(() => (model?.layers ?? []).map((l) => readableOn(layerColor(l), dark) ?? "var(--ink)"), [model, dark]);
  const order = useMemo(() => [...boxes.entries()].sort((a, b) => (b[1][3] - a[1][3]) || (a[1][0] - b[1][0])).map(([h]) => h), [boxes]);
  const selIdx = selected ? handleIndex.get(selected.toUpperCase()) ?? -1 : -1;
  const selBox = selIdx >= 0 ? boxes.get(selIdx) ?? null : null;
  const selShapes = useMemo(() => (layout && selIdx >= 0 ? handleShapes(layout, selIdx) : null), [layout, selIdx]);

  const zoomToBox = useCallback((b: Box) => {
    const padW = Math.max(b[2] - b[0], b[3] - b[1], diag * 0.02) * 0.9;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const [min, max] = scaleRange(fitRef.current.s);
    const f = fitView([cx - padW, cy - padW, cx + padW, cy + padW], sizeRef.current, 0.04);
    animateTo({ ...f, s: Math.min(max, Math.max(min, f.s)) });
  }, [diag, animateTo]);

  // A handle asked for from outside (a row's "Show", or ?h= on the first load): find the layout that holds it, select it, zoom to it.
  const resolve = useCallback((handles: string[]): { handle: string; layout: number } | null => {
    if (!model) return null;
    for (const h of handles) {
      const idx = handleIndex.get(h.toUpperCase());
      if (idx === undefined) continue;
      const order2 = [layoutIdx, ...model.layouts.map((_, i) => i).filter((i) => i !== layoutIdx)];
      for (const li of order2) {
        const l = model.layouts[li];
        if (l.geo.some((p) => p[2] === idx) || l.text.some((t) => t[1] === idx)) return { handle: model.handles[idx], layout: li };
      }
    }
    return null;
  }, [model, handleIndex, layoutIdx]);

  const lastFocus = useRef(0);
  useEffect(() => {
    if (!focus || focus.n === lastFocus.current || !model) return;
    lastFocus.current = focus.n;
    const hit = resolve(focus.handles);
    if (!hit) { setAnnounce("That item is not drawn on this drawing."); return; }
    wantZoom(hit.handle);
    if (hit.layout !== layoutIdx) setLayoutIdx(hit.layout);
    onSelect(hit.handle);
    setAnnounce(`Showing handle ${hit.handle}`);
  }, [focus, model, resolve, layoutIdx, onSelect]);
  // The first load with ?h= in the address.
  useEffect(() => { if (model && selected && lastFocus.current === 0) { lastFocus.current = -1; const hit = resolve([selected]); if (hit) { wantZoom(hit.handle); if (hit.layout !== layoutIdx) setLayoutIdx(hit.layout); } } }, [model]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pendingZoom.current || !sized) return;
    const idx = handleIndex.get(pendingZoom.current.toUpperCase());
    const b = idx === undefined ? null : boxes.get(idx);
    if (b && layout) { pendingZoom.current = null; stopAnim(); fitRef.current = fitView(extents, sizeRef.current); zoomToBox(b); }
  }, [boxes, layout, sized, handleIndex, zoomToBox, extents, zoomTick]);

  // ── Pointer, wheel, keys ──────────────────────────────────────────────────────────────────────────────────────
  const point = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const zoomBy = useCallback((factor: number, px?: number, py?: number) => {
    const z = sizeRef.current;
    const [min, max] = scaleRange(fitRef.current.s);
    apply(zoomAt(viewRef.current, z, factor, px ?? z.w / 2, py ?? z.h / 2, min, max));
  }, [apply]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      stopAnim();
      const p = { x: e.clientX - el.getBoundingClientRect().left, y: e.clientY - el.getBoundingClientRect().top };
      zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025)), p.x, p.y);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy, state]);

  const onPointerDown = (e: React.PointerEvent) => {
    stopAnim();
    box.current?.focus({ preventScroll: true });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, point(e));
    gesture.current.moved = 0;
    if (pointers.current.size === 2) { const [a, b] = [...pointers.current.values()]; gesture.current.startDist = Math.hypot(a.x - b.x, a.y - b.y); gesture.current.moved = 99; }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = point(e);
    if (pointers.current.size === 1) {
      gesture.current.moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      if (gesture.current.moved > DRAG_PX) apply(panBy(viewRef.current, cur.x - prev.x, cur.y - prev.y));
    } else if (pointers.current.size === 2) {
      const others = [...pointers.current.entries()].filter(([id]) => id !== e.pointerId).map(([, v]) => v)[0];
      const d0 = Math.hypot(prev.x - others.x, prev.y - others.y), d1 = Math.hypot(cur.x - others.x, cur.y - others.y);
      if (d0 > 0 && d1 > 0) zoomBy(d1 / d0, (cur.x + others.x) / 2, (cur.y + others.y) / 2);
      apply(panBy(viewRef.current, (cur.x - prev.x) / 2, (cur.y - prev.y) / 2));
    }
    pointers.current.set(e.pointerId, cur);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const had = pointers.current.has(e.pointerId);
    const tap = had && pointers.current.size === 1 && gesture.current.moved <= DRAG_PX;
    pointers.current.delete(e.pointerId);
    if (!tap || !layout || !model) return;
    const p = point(e);
    const [x, y] = toWorld(viewRef.current, sizeRef.current, p.x, p.y);
    const hit = pickAt(layout, x, y, PICK_PX / viewRef.current.s, (l) => !hidden.has(l), fallbackH);
    if (hit) { const h = model.handles[hit.handle]; onSelect(h); setAnnounce(`Selected handle ${h}`); } else if (selected) onSelect(null);
  };

  const step = (dir: 1 | -1) => {
    if (order.length === 0 || !model) return;
    const at = selIdx >= 0 ? order.indexOf(selIdx) : -1;
    const next = order[(at + dir + order.length) % order.length];
    const h = model.handles[next];
    wantZoom(h);
    onSelect(h);
    setAnnounce(`Selected handle ${h}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key;
    const move = 60;
    if (k === "ArrowLeft") apply(panBy(viewRef.current, move, 0));
    else if (k === "ArrowRight") apply(panBy(viewRef.current, -move, 0));
    else if (k === "ArrowUp") apply(panBy(viewRef.current, 0, move));
    else if (k === "ArrowDown") apply(panBy(viewRef.current, 0, -move));
    else if (k === "+" || k === "=") zoomBy(1.4);
    else if (k === "-" || k === "_") zoomBy(1 / 1.4);
    else if (k === "0") fit();
    else if (k === "]") step(1);
    else if (k === "[") step(-1);
    else if (k === "Escape") { if (selected) onSelect(null); }
    else return;
    e.preventDefault();
  };

  const toggleLayer = (i: number) => setHidden((h) => { const n = new Set(h); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  // ── Render ────────────────────────────────────────────────────────────────────────────────────────────────────
  if (state === "loading") return <div className={s.quiet} role="status">Loading the drawing</div>;
  if (state === "missing" || (state === "error" && error === "Not found")) return <EmptyState title="No drawing stored for this reading" text="Read the file again to draw it here. Everything read still lists every row." />;
  if (state === "error" || !model || !layout) return <div role="alert" className={s.alert}>{error || "The drawing could not be loaded."}</div>;

  const vis = visibleBox(view, size);
  const texts: { t: TextPrim; i: number }[] = [];
  if (sized) {
    for (let i = 0; i < layout.text.length && texts.length < MAX_TEXTS; i++) {
      const t = layout.text[i];
      if (hidden.has(t[0])) continue;
      const m = textMetrics(t, fallbackH);
      if (m.h * view.s < MIN_TEXT_PX) continue;
      if (!boxesTouch([t[2] - m.w, t[3] - m.w, t[2] + m.w, t[3] + m.w], vis)) continue;
      texts.push({ t, i });
    }
  }
  const selTexts = selShapes?.texts ?? [];
  const accent = "var(--accentink, var(--accent, currentColor))";
  const renderText = (t: TextPrim, key: string, color: string, bold = false) => {
    const m = textMetrics(t, fallbackH);
    const lines = t[6].split("\n");
    return (
      <text key={key} transform={`translate(${t[2]} ${t[3]}) rotate(${t[5]}) scale(1 -1)`} fontSize={m.h} fill={color} textAnchor={t[7] === 1 ? "middle" : t[7] === 2 ? "end" : "start"} fontWeight={bold ? 700 : 400} className={s.text}>
        {lines.map((ln, k) => <tspan key={k} x={0} dy={k === 0 ? 0 : m.h * 1.4}>{ln}</tspan>)}
      </text>
    );
  };
  const shapeCount = layout.geo.length + layout.text.length;
  const hiddenCount = [...present.keys()].filter((i) => hidden.has(i)).length;
  const selLayers = selShapes ? [...new Set([...(layout.geo.filter((p) => p[2] === selIdx).map((p) => p[1])), ...selTexts.map((t) => t[0])])].map((i) => model.layers[i]?.name).filter(Boolean) : [];

  return (
    <div className={s.root}>
      <div className={s.toolbar}>
        <label className="bpm-t-label" htmlFor="cad-sheet">Sheet</label>
        <Select id="cad-sheet" value={String(layoutIdx)} onChange={(e) => setLayoutIdx(Number(e.target.value))} style={{ maxWidth: 220 }} data-guide="drawings.viewer_sheet">
          {model.layouts.map((l, i) => <option key={l.name + i} value={i}>{l.name}</option>)}
        </Select>
        <InfoTip label="Sheet">{CAD_TIPS.sheetPick}</InfoTip>
        <span className={s.sep} aria-hidden="true" />
        <Button size="sm" onClick={() => zoomBy(1.5)} aria-label="Zoom in" data-guide="drawings.viewer_zoom_in">+</Button>
        <Button size="sm" onClick={() => zoomBy(1 / 1.5)} aria-label="Zoom out" data-guide="drawings.viewer_zoom_out">&minus;</Button>
        <Button size="sm" onClick={() => fit()} data-guide="drawings.viewer_fit">Fit</Button>
        {selBox && <Button size="sm" onClick={() => zoomToBox(selBox)} data-guide="drawings.viewer_zoom_selection">Zoom to selection</Button>}
        <InfoTip label="Moving around">{CAD_TIPS.viewerKeys}</InfoTip>
        <span className={s.grow} />
        <Button size="sm" aria-expanded={layersOpen} aria-controls="cad-layers" onClick={() => setLayersOpen((o) => !o)} data-guide="drawings.viewer_layers">Layers {present.size}{hiddenCount ? ` (${hiddenCount} hidden)` : ""}</Button>
      </div>

      <div className={s.body}>
        <div
          ref={box} className={s.canvas} tabIndex={0} role="application" aria-label={`Drawing, ${layout.name}, ${shapeCount} shapes. ${CAD_TIPS.viewerKeys}`}
          onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} data-guide="drawings.viewer_canvas"
        >
          {sized && (
            <svg width={size.w} height={size.h} className={s.svg} aria-hidden="true">
              <g transform={groupTransform(view, size)}>
                {[...paths.entries()].map(([li, d]) => (hidden.has(li) ? null : <LayerPath key={li} d={d} color={colors[li] ?? "var(--ink)"} />))}
                {texts.map(({ t, i }) => renderText(t, `t${i}`, colors[t[0]] ?? "var(--ink)"))}
                {selShapes && selShapes.path && <path d={selShapes.path} fill="none" stroke={accent} strokeWidth={3.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />}
                {selTexts.map((t, k) => renderText(t, `s${k}`, accent, true))}
                {selBox && <rect x={selBox[0]} y={selBox[1]} width={Math.max(selBox[2] - selBox[0], 0)} height={Math.max(selBox[3] - selBox[1], 0)} fill="none" stroke={accent} strokeWidth={1.5} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
              </g>
            </svg>
          )}
          {shapeCount === 0 && <div className={s.emptyNote}>Nothing is drawn on this sheet.</div>}
        </div>

        {layersOpen && (
          <div id="cad-layers" className={s.layers} role="group" aria-label="Layers">
            <div className={s.layersHead}>
              <span className="bpm-t-label">Layers <InfoTip label="Layers">{CAD_TIPS.layerList}</InfoTip></span>
              <Button size="sm" variant="quiet" onClick={() => setHidden(new Set())} data-guide="drawings.viewer_layers_all">Show all</Button>
              <Button size="sm" variant="quiet" onClick={() => setHidden(new Set(model.layers.flatMap((l, i) => (l.off || l.frozen ? [i] : []))))} data-guide="drawings.viewer_layers_reset">As in the file</Button>
            </div>
            <ul className={s.layerList}>
              {[...present.entries()].sort((a, b) => model.layers[a[0]].name.localeCompare(model.layers[b[0]].name)).map(([i, n]) => {
                const l = model.layers[i];
                return (
                  <li key={i}>
                    <label className={s.layerRow}>
                      <input type="checkbox" checked={!hidden.has(i)} onChange={() => toggleLayer(i)} />
                      <span className={s.swatch} style={{ background: colors[i] }} aria-hidden="true" />
                      <span className={s.layerName}>{l.name}</span>
                      {(l.off || l.frozen) && <span className={s.quiet}>{l.frozen ? "frozen" : "off"}</span>}
                      <span className={s.count}>{n}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className={s.status}>
        <span>{shapeCount} shapes</span>
        {(model.simplified || layout.dropped > 0) && <span className={s.warn} role="status">Simplified: {model.primitives} of the drawing drawn <InfoTip label="Simplified">{CAD_TIPS.simplified}</InfoTip></span>}
        {selected && selIdx >= 0 && (
          <span className={s.selection} data-guide="drawings.viewer_selection">
            Selected <strong className={s.mono}>{selected}</strong>{selLayers.length ? `, layer ${selLayers.join(", ")}` : ""}
            <Button size="sm" variant="quiet" onClick={() => onSelect(null)} data-guide="drawings.viewer_clear">Clear</Button>
            <InfoTip label="Selection">{CAD_TIPS.selection}</InfoTip>
          </span>
        )}
        {selected && selIdx < 0 && <span className={s.quiet}>Handle {selected} is not drawn on this sheet.</span>}
      </div>
      <div className="bpm-sr-only" role="status" aria-live="polite">{announce}</div>
    </div>
  );
}
