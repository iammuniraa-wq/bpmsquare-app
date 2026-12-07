"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GeometryModel } from "@/lib/estimator/geometry";
import { getGeometry } from "@/lib/estimator/geometry";
import type { AllocLine } from "@/lib/estimator/pieceInfo";
import EmptyState from "@/components/ui/EmptyState";
import { ViewerScene } from "./viewer/ViewerScene";
import type { ColourMode } from "./viewer/ViewerScene";
import ViewerControls from "./viewer/ViewerControls";
import InfoTip from "@/components/ui/InfoTip";
import PieceInspector from "./viewer/PieceInspector";

const PLAY_INTERVAL_MS = 1200;

/** Reads the system "reduce motion" setting and follows changes. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/**
 * The estimate's pieces in 3D, exactly as stored on the estimate (the same
 * pieces the BOM was summed from). The generated model stands in for the
 * client's own BIM model. `highlightMarks` lights up the pieces of a BOM line.
 */
export default function BuildingViewer({
  model, lines, densityTm3, money, highlightMarks, visuals,
}: {
  model: GeometryModel | null;
  lines: readonly AllocLine[];
  densityTm3: number;
  money: (n: number) => string;
  highlightMarks?: readonly string[];
  /** Design slot -> material key or "#rrggbb" (resolveVisuals); absent = the module defaults. */
  visuals?: Readonly<Record<string, string>>;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ViewerScene | null>(null);
  const firstModel = useRef(true);
  const reduced = useReducedMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const visualsRef = useRef(visuals);
  visualsRef.current = visuals;

  const [webgl, setWebgl] = useState(true);
  const steps = model ? Math.max(1, model.step_names.length) : 1;
  const [step, setStepState] = useState(steps - 1);
  const [explode, setExplode] = useState(0);
  const [inside, setInside] = useState(false);
  const [closeUp, setCloseUp] = useState(false);
  const [canFrame, setCanFrame] = useState(false);
  const [mode, setMode] = useState<ColourMode>("family");
  /** Reduced motion: "Replay the build" steps through the build steps on a timer, without motion. */
  const [stepping, setStepping] = useState(false);
  /** The animated build-up is playing (the scene drives it and reports its caption). */
  const [building, setBuilding] = useState(false);
  const [caption, setCaption] = useState("");
  /** The build-up plays once by itself, the first time the model is on screen. */
  const autoPlay = useRef(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const highlight = useMemo(() => new Set(highlightMarks ?? []), [highlightMarks]);

  // The scene (renderer, lights, orbit) lives as long as there is something to
  // draw; a new model, as the page recomputes while the person types, is swapped
  // in without rebuilding the renderer and keeps the camera where it was.
  const hasModel = !!model && model.pieces.length > 0;
  useEffect(() => {
    const host = hostRef.current;
    if (!hasModel || !host) return;
    const scene = ViewerScene.create(host, {
      reducedMotion: reducedRef.current,
      onPick: setSelected,
      onBuild: (text, at) => {
        setCaption(text ?? "");
        setBuilding(text !== null);
        setStepState(at);
      },
    });
    if (!scene) { setWebgl(false); return; }
    setWebgl(true);
    sceneRef.current = scene;
    firstModel.current = true;

    // Played when the model first comes into view, not while it sits below the fold.
    const play = () => { if (autoPlay.current && !reducedRef.current) { autoPlay.current = false; scene.playBuild(); } };
    const seen = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) play(); }, { threshold: 0.4 })
      : null;
    if (seen) seen.observe(host); else requestAnimationFrame(play);

    const root = host.closest("[data-theme]") ?? document.documentElement;
    const obs = new MutationObserver(() => scene.refreshTheme());
    obs.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-theme", "class", "style"] });
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const onScheme = () => scene.refreshTheme();
    mq?.addEventListener("change", onScheme);
    return () => {
      seen?.disconnect();
      obs.disconnect();
      mq?.removeEventListener("change", onScheme);
      scene.dispose();
      sceneRef.current = null;
    };
  }, [hasModel]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !model) return;
    scene.setVisuals(visualsRef.current);
    scene.setModel(model, !firstModel.current);
    firstModel.current = false;
    setCanFrame(scene.closeUpAvailable);
    setStepState(Math.max(1, model.step_names.length) - 1);
    setSelected(null);
    scene.setExplode(explode);
    scene.setColourMode(mode);
    scene.setHighlight(highlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, hasModel]);

  // A design choice repaints the pieces in place: no rebuild, the camera stays where it is.
  const visualsKey = visuals ? JSON.stringify(visuals) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { sceneRef.current?.setVisuals(visualsRef.current); }, [visualsKey, hasModel]);
  useEffect(() => { sceneRef.current?.setExplode(explode); }, [explode]);
  useEffect(() => { sceneRef.current?.setCutaway(inside); }, [inside, hasModel]);
  const frameFirst = useRef(true);
  useEffect(() => { if (frameFirst.current) { frameFirst.current = false; return; } sceneRef.current?.setFraming(closeUp); }, [closeUp]);
  useEffect(() => { sceneRef.current?.setColourMode(mode); }, [mode]);
  useEffect(() => { sceneRef.current?.setSelected(selected); }, [selected]);
  useEffect(() => { sceneRef.current?.setHighlight(highlight); }, [highlight]);
  useEffect(() => { sceneRef.current?.setReducedMotion(reduced); if (reduced) setStepping(false); }, [reduced]);

  const goStep = useCallback((n: number, animate = true) => {
    const next = Math.max(0, Math.min(steps - 1, n));
    setBuilding(false);
    setCaption("");
    setStepState(next);
    sceneRef.current?.setStep(next, animate);
  }, [steps]);

  useEffect(() => {
    if (!stepping || !reduced) return;
    if (step >= steps - 1) { setStepping(false); return; }
    const t = setTimeout(() => goStep(step + 1, false), PLAY_INTERVAL_MS);
    return () => clearTimeout(t);
  }, [stepping, reduced, step, steps, goStep]);

  const onPlay = () => {
    autoPlay.current = false;
    const scene = sceneRef.current;
    if (!reduced) {
      if (scene?.building) scene.finishBuild();
      else scene?.playBuild();
      return;
    }
    if (stepping) { setStepping(false); return; }
    goStep(0, false);
    setStepping(true);
  };

  const submitMark = () => {
    const m = typed.trim().toUpperCase();
    if (model?.pieces.some((p) => p.id === m)) setSelected(m);
  };

  if (!model || model.pieces.length === 0) {
    return <EmptyState title="Fill in the details to see the model" text="The 3D model is built from the pieces the details work out to." />;
  }
  const families = (model.families ?? getGeometry(model.geometry)?.piece_codes ?? [])
    .map((p) => ({ label: p.label, n: model.pieces.filter((x) => x.code === p.code).length }))
    .filter((f) => f.n > 0);

  return (
    <div>
      <div className="bpm-t-help" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
        <span>
          <b style={{ color: "var(--ink)" }}>{model.pieces.length} pieces</b>
          {families.length > 0 ? `: ${families.map((f) => `${f.n} × ${f.label.toLowerCase()}`).join(", ")}` : ""}
        </span>
        <InfoTip label="the model">
          {model.illustrative
            ? "A sketch drawn to scale from the sizes you entered. It shows the shape of the job, not exact pieces."
            : "Each piece is a bill-of-materials item, generated from the inputs. Drag to turn it; Ctrl + scroll, pinch or the + and − buttons zoom."}
        </InfoTip>
      </div>
      {!webgl ? (
        <div role="alert" style={{ padding: 16, border: "1px dashed var(--line)", borderRadius: 10, color: "var(--muted)", fontSize: 13 }}>
          The 3D view needs WebGL, which this browser or device is not providing. The schedule, risk and cost sections below still work.
        </div>
      ) : (
        <div style={{ position: "relative" }}>
        <div
          ref={hostRef}
          tabIndex={0}
          role="group"
          aria-label={`3D model of the building, ${model.pieces.length} pieces. Drag or use the arrow keys to rotate, hold Ctrl and scroll, pinch, or press plus and minus to zoom, click a piece to inspect it.`}
          style={{ height: "clamp(300px, 52vw, 520px)", width: "100%", touchAction: "none", cursor: "grab", borderRadius: 10, border: "1px solid var(--line)", background: "var(--panel2)", overflow: "hidden", outlineOffset: 2 }}
        />
        {caption && (
          // The status line under the view says the same for a screen reader, once per step rather than once per piece.
          <div aria-hidden="true" style={{
            position: "absolute", left: 12, top: 12, padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600,
            color: "var(--ink)", background: "var(--panel)", border: "1px solid var(--line)", opacity: 0.92, pointerEvents: "none",
          }}>{caption}</div>
        )}
        </div>
      )}
      {webgl && (
        <ViewerControls
          step={step} steps={steps} stepName={model.step_names[step] ?? ""} playing={building || stepping} reducedMotion={reduced}
          explode={explode} mode={mode} onStep={(n) => { setStepping(false); goStep(n); }} onPlay={onPlay}
          onExplode={setExplode} onMode={setMode} onZoom={(f) => sceneRef.current?.zoomBy(f)}
          inside={model.geometry === "porta_cabin" ? inside : undefined} onInside={setInside}
          closeUp={canFrame ? closeUp : undefined} onCloseUp={setCloseUp}
        />
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end", margin: "12px 0 4px" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "var(--muted)" }}>
          Find a piece by mark
          <input className="bpm-input" list="est-marks" value={typed} placeholder="e.g. EW-07" style={{ width: 150 }}
            onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitMark(); }} onBlur={submitMark} />
        </label>
        <datalist id="est-marks">{model.pieces.slice(0, 600).map((p) => <option key={p.id} value={p.id} />)}</datalist>
      </div>
      <PieceInspector model={model} mark={selected} lines={lines} densityTm3={densityTm3} money={money} onClear={() => setSelected(null)} />
    </div>
  );
}
