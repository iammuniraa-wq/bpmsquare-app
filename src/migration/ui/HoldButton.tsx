"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ARM_MS, IDLE, holdLabel, holdMs, holdStep, type HoldEvent, type HoldState } from "./holdLogic";
import s from "./building.module.css";

const reduced = (): boolean => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Press and hold to start. With a pointer the fill runs while you hold; with a keyboard or a screen reader there is nothing to time:
 * Enter or Space once arms it, again within five seconds starts it, Escape disarms it. The rules are in holdLogic.ts.
 */
export default function HoldButton({ company, floor, system, disabled, reason, busy, onComplete }: {
  company: string;
  /** Loads only this floor, named by its label. */
  floor?: string;
  system: "test" | "live";
  disabled: boolean;
  /** Said under the button while it is disabled. */
  reason: string | null;
  busy: boolean;
  onComplete: () => void;
}) {
  const duration = holdMs(system);
  const [state, setState] = useState<HoldState>(IDLE);
  const [calm, setCalm] = useState(false);
  const stateRef = useRef<HoldState>(IDLE);
  const timer = useRef<number | null>(null);
  const done = useRef(onComplete);
  done.current = onComplete;

  useEffect(() => { setCalm(reduced()); }, []);
  const clear = useCallback(() => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } }, []);
  useEffect(() => clear, [clear]);
  useEffect(() => { if (disabled) { clear(); stateRef.current = IDLE; setState(IDLE); } }, [disabled, clear]);

  const send = useCallback((ev: HoldEvent) => {
    const r = holdStep(stateRef.current, ev, duration);
    stateRef.current = r.state;
    setState(r.state);
    clear();
    if (r.state.mode === "holding") timer.current = window.setTimeout(() => send({ t: "tick", now: Date.now() }), duration);
    else if (r.state.mode === "armed") timer.current = window.setTimeout(() => send({ t: "tick", now: Date.now() }), ARM_MS + 20);
    if (r.fire) done.current();
  }, [clear, duration]);

  const what = floor ?? company;
  const verb = floor ? "load" : "build";
  const base = `Hold to ${verb} ${what}${system === "live" ? " in the live system" : ""}`;
  const label = state.mode === "armed" ? `Press again to ${verb} ${what}` : holdLabel(base, company, state, calm);
  const holding = state.mode === "holding";
  const onDown = (e: PointerEvent) => { if (!disabled && !busy && e.button === 0) send({ t: "down", now: Date.now() }); };
  const onUp = () => { if (stateRef.current.mode === "holding") send({ t: "up", now: Date.now() }); };
  const onKey = (e: KeyboardEvent) => {
    if (disabled || busy) return;
    if (e.key === "Escape") send({ t: "escape" });
    else if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); send({ t: "key", now: Date.now() }); }
  };
  return (
    <div className={s.holdWrap}>
      <button
        type="button"
        className={`${s.hold} ${holding && !calm ? s.holdGo : ""} ${state.mode === "armed" ? s.holdArmed : ""}`}
        style={{ ["--hold-ms" as string]: `${duration}ms` }}
        disabled={disabled || busy}
        aria-disabled={disabled || busy}
        aria-describedby={reason ? "hold-reason" : undefined}
        data-hold={state.mode}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={onUp}
        onKeyDown={onKey}
        onKeyUp={(e) => { if (e.key === "Enter" || e.key === " ") e.preventDefault(); }}
        onClick={(e) => e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
        onBlur={() => { if (stateRef.current.mode === "armed") send({ t: "escape" }); }}
      >
        <i aria-hidden="true" />
        <span>{label}</span>
      </button>
      <span className={s.srOnly} role="status">{state.mode === "armed" ? `Press again within five seconds to ${verb} ${what}.` : ""}</span>
      {reason ? <p id="hold-reason" className={s.holdReason}>{reason}</p> : null}
    </div>
  );
}
