import { parseWatermark } from "./pure";

/** A staged first load carries on by itself, one chunk after another, until it is done or fails. This is the pure part: where a read stands, and whether to go on. */
export const MAX_CHAIN = 300;
export const STALLED_MESSAGE = "The first load stopped: the last part read nothing new. Press Try again.";
export const TOO_LONG_MESSAGE = "The first load stopped after many parts without finishing. Press Try again.";

/** A comparable position of a read: the request it is in and the rows already read in it. -1 for none or finished. */
export function positionOf(watermark: string | null): number {
  const m = parseWatermark(watermark);
  if (m.kind !== "progress") return -1;
  const skip = /^\d+$/.test(m.progress.last ?? "") ? Number(m.progress.last) : 0;
  return m.progress.req * 1e9 + skip;
}

export type ChainDecision = { go: true } | { go: false; stalled: string | null };

/** Go on only when the last chunk ended cleanly with the load still unfinished and moved forward; a chunk that did not move stops the chain with a message. */
export function decideNext(a: { error: string | null; before: string | null; after: string | null; n: number }): ChainDecision {
  if (a.error) return { go: false, stalled: null };
  if (parseWatermark(a.after).kind !== "progress") return { go: false, stalled: null };
  if (positionOf(a.after) <= positionOf(a.before)) return { go: false, stalled: STALLED_MESSAGE };
  if (a.n >= MAX_CHAIN) return { go: false, stalled: TOO_LONG_MESSAGE };
  return { go: true };
}
