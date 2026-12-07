// The animated build-up ("Replay the build"): an erection sequence planned from the model's own build steps, so every template
// gets it. Pieces go up step by step, and inside a step one after another in the model's order (slabs land in order across the
// bay). Columns rise from the ground, a thin wide layer (a topping, a floor) is poured across, everything else is lowered from
// above as if by crane, with a short ease-out and a small settle. Pure numbers: no three.js, no clock.

import type { Piece } from "@/lib/estimator/geometry";

export type BuildMotion = "rise" | "drop" | "pour";

export type BuildItem = { index: number; step: number; start: number; dur: number; motion: BuildMotion };
export type BuildPlan = { items: BuildItem[]; total: number };

/** Milliseconds one piece takes, by motion. */
export const MOTION_MS: Readonly<Record<BuildMotion, number>> = { rise: 650, drop: 900, pour: 1500 };
/** The longest wait between two pieces of one step; shortened for every piece when the whole build would run long. */
const MAX_STAGGER_MS: Readonly<Record<BuildMotion, number>> = { rise: 120, drop: 300, pour: 250 };
const STEP_GAP_MS = 250;
/** The whole build never runs longer than this, however many pieces there are. */
export const BUILD_CAP_MS = 9000;
export const DROP_FROM_M = 5;
const SETTLE_M = 0.02;

type PlanPiece = Pick<Piece, "kind" | "step" | "dims">;

export function motionFor(p: PlanPiece): BuildMotion {
  if (p.kind === "col") return "rise";
  if (p.kind === "box" && p.dims.h <= 0.15 && p.dims.w * p.dims.t >= 10) return "pour";
  return "drop";
}

/** Steps in order, each with its pieces in model order; the stagger is cut by one factor so the total fits the cap. */
export function planBuild(pieces: readonly PlanPiece[]): BuildPlan {
  const bySteps = new Map<number, number[]>();
  pieces.forEach((p, i) => { const l = bySteps.get(p.step); if (l) l.push(i); else bySteps.set(p.step, [i]); });
  const steps = [...bySteps.keys()].sort((a, b) => a - b);
  const motions = pieces.map(motionFor);

  const longest = (ids: number[]) => Math.max(...ids.map((i) => MOTION_MS[motions[i]]));
  const stagger = (ids: number[]) => Math.max(...ids.map((i) => MAX_STAGGER_MS[motions[i]]));
  const fixed = steps.reduce((s, k) => s + longest(bySteps.get(k)!), 0) + STEP_GAP_MS * Math.max(0, steps.length - 1);
  const spread = steps.reduce((s, k) => s + (bySteps.get(k)!.length - 1) * stagger(bySteps.get(k)!), 0);
  // So many steps that even one piece each would overrun: every motion and gap is quickened alike, and the steps go all at once.
  const quick = fixed > BUILD_CAP_MS ? BUILD_CAP_MS / fixed : 1;
  const f = spread > 0 ? Math.max(0, Math.min(1, (BUILD_CAP_MS - fixed * quick) / spread)) : 1;

  const items: BuildItem[] = [];
  let t = 0;
  for (const k of steps) {
    const ids = bySteps.get(k)!;
    const gap = stagger(ids) * f;
    let end = t;
    ids.forEach((i, n) => {
      const it: BuildItem = { index: i, step: k, start: Math.round(t + n * gap), dur: Math.round(MOTION_MS[motions[i]] * quick), motion: motions[i] };
      items.push(it);
      end = Math.max(end, it.start + it.dur);
    });
    t = end + STEP_GAP_MS * quick;
  }
  return { items, total: Math.max(0, Math.round(t - STEP_GAP_MS * quick)) };
}

const easeOut = (u: number): number => 1 - (1 - u) ** 3;
const easeInOut = (u: number): number => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);

/**
 * Where a piece is `u` (0..1) into its motion: `lift` metres above its place, and `grow` (0..1) the share of its height (rise) or
 * of its run across (pour) that is there yet. u >= 1 is the piece at rest.
 */
export function motionAt(motion: BuildMotion, u: number): { lift: number; grow: number } {
  const v = Math.max(0, Math.min(1, u));
  if (motion === "rise") return { lift: 0, grow: Math.max(0.001, easeOut(v)) };
  if (motion === "pour") return { lift: 0, grow: Math.max(0.001, easeInOut(v)) };
  // Lowered on to its bearing in the first 80 %, then a small settle.
  if (v < 0.8) return { lift: DROP_FROM_M * (1 - easeOut(v / 0.8)), grow: 1 };
  return { lift: SETTLE_M * Math.sin((Math.PI * (v - 0.8)) / 0.2), grow: 1 };
}

/** The line shown while it plays: the step's name, and "k of N" when the step has more than three pieces. */
export function buildCaption(plan: BuildPlan, t: number, stepNames: readonly string[]): { step: number; text: string } | null {
  let step = -1;
  for (const it of plan.items) if (it.start <= t) step = Math.max(step, it.step);
  if (step < 0) return null;
  const mine = plan.items.filter((it) => it.step === step);
  const done = mine.filter((it) => it.start <= t).length;
  const name = stepNames[step] ?? `Step ${step + 1}`;
  return { step, text: mine.length > 3 ? `${name}: ${done} of ${mine.length}` : name };
}
