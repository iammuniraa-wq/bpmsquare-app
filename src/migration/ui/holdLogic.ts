// The hold button's rules, without a clock or a screen: a press that is held, or a key pressed twice. Pure, so it can be tested.

export const HOLD_TEST_MS = 1000;
export const HOLD_LIVE_MS = 2000;
export const ARM_MS = 5000;

export type HoldState = { mode: "idle" } | { mode: "holding"; since: number } | { mode: "armed"; until: number };
export type HoldEvent =
  | { t: "down"; now: number }
  | { t: "up"; now: number }
  | { t: "key"; now: number }
  | { t: "escape" }
  | { t: "tick"; now: number };
export type HoldStep = { state: HoldState; fire: boolean };

export const IDLE: HoldState = { mode: "idle" };
export const holdMs = (system: "test" | "live"): number => (system === "live" ? HOLD_LIVE_MS : HOLD_TEST_MS);

/**
 * Pointer: press and keep holding for `duration`, a `tick` after that fires it; letting go early cancels.
 * Keyboard and assistive technology: no timing to hold. One key press arms the button; a second one within ARM_MS fires; Escape or the time disarms.
 */
export function holdStep(state: HoldState, ev: HoldEvent, duration: number): HoldStep {
  switch (ev.t) {
    case "down":
      return { state: state.mode === "idle" ? { mode: "holding", since: ev.now } : state, fire: false };
    case "up":
      return { state: state.mode === "holding" ? IDLE : state, fire: false };
    case "tick":
      if (state.mode === "holding" && ev.now - state.since >= duration) return { state: IDLE, fire: true };
      if (state.mode === "armed" && ev.now > state.until) return { state: IDLE, fire: false };
      return { state, fire: false };
    case "key":
      if (state.mode === "armed" && ev.now <= state.until) return { state: IDLE, fire: true };
      if (state.mode === "holding") return { state, fire: false };
      return { state: { mode: "armed", until: ev.now + ARM_MS }, fire: false };
    case "escape":
      return { state: state.mode === "armed" ? IDLE : state, fire: false };
  }
}

/** What the button says. Armed: press again. Holding with the moving fill switched off: keep holding. */
export function holdLabel(base: string, company: string, state: HoldState, reducedMotion: boolean): string {
  if (state.mode === "armed") return `Press again to build ${company}`;
  if (state.mode === "holding" && reducedMotion) return "Keep holding";
  return base;
}
