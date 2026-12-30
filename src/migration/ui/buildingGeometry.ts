import type { FloorCard } from "../modules/buildingView";

// The drawing of the building: pure geometry, no React. One isometric box per floor, standing on the one below.
// Units are "cells"; `project` turns a cell into a point of the SVG's own coordinate system.

export const VIEW = { x: 40, y: 36, w: 560, h: 568 } as const;

const C = 0.866;
const U = 25;
const ORIGIN = { x: 320, y: 322 } as const;

export type Pt = readonly [number, number];
export type Box = { x: number; y: number; w: number; d: number; z: number; h: number };
export type Placed = { floor: FloorCard; box: Box };

/** Where a point of the building stands on the drawing. */
export const project = (x: number, y: number, z: number): Pt => [ORIGIN.x + (x - y) * C * U, ORIGIN.y + (x + y) * 0.5 * U - z * U];

/** A floor's own height by level: the foundation is a slab, the sub-ledgers are the tall ones. */
export const LEVEL_HEIGHT: Record<number, number> = { 1: 1, 2: 1.9, 3: 1.3, 4: 2.7, 5: 1.1 };
const FALLBACK_HEIGHT = 1.6;
const GAP = 0.6;
const SPAN = 10;
const LANE_GAP = 0.2;
const SLAB_MARGIN = 0.8;

const heightOf = (level: number): number => LEVEL_HEIGHT[level] ?? FALLBACK_HEIGHT;

/** Every floor as a box. Floors of one level share a row, side by side by lane; the lowest level is a slab a little wider than the rest. */
export function layoutFloors(floors: readonly FloorCard[]): Placed[] {
  const levels = [...new Set(floors.map((f) => f.level))].sort((a, b) => a - b);
  const placed: Placed[] = [];
  let z = 0;
  levels.forEach((level, index) => {
    const row = floors.filter((f) => f.level === level).sort((a, b) => a.lane - b.lane);
    const h = heightOf(level);
    const n = row.length;
    const w = n === 1 ? SPAN : (SPAN - (n - 1) * LANE_GAP) / n;
    row.forEach((floor, i) => {
      const slab = index === 0 && n === 1;
      placed.push({
        floor,
        box: slab
          ? { x: -SLAB_MARGIN, y: -SLAB_MARGIN, w: SPAN + SLAB_MARGIN * 2, d: SPAN + SLAB_MARGIN * 2, z, h }
          : { x: i * (w + LANE_GAP), y: 0, w, d: SPAN, z, h },
      });
    });
    z += h + GAP;
  });
  return placed;
}

const fmt = (p: Pt): string => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;

/** The three visible faces of a box, filled to a height `h` from its foot (the whole box when `h` is its own height). */
export function faces(box: Box, h: number): { left: string; right: string; top: string } {
  const { x, y, w, d, z } = box;
  const X = x + w;
  const Y = y + d;
  const T = z + h;
  return {
    left: [project(x, Y, z), project(X, Y, z), project(X, Y, T), project(x, Y, T)].map(fmt).join(" "),
    right: [project(X, Y, z), project(X, y, z), project(X, y, T), project(X, Y, T)].map(fmt).join(" "),
    top: [project(x, y, T), project(X, y, T), project(X, Y, T), project(x, Y, T)].map(fmt).join(" "),
  };
}

/**
 * Where a floor is pressed: its front face. No other floor ever covers it (every other floor stands behind that plane or above it), so the
 * middle of the button is always this floor, also for a click that aims at the middle of the button's box. The top and right faces of a lower
 * floor are partly under the floor above.
 */
export const hitFace = (box: Box): string => faces(box, box.h).left;

/** Share of a floor that is filled: 0 to 1, never more, nothing when there is nothing to fill. */
export const fraction = (part: number, total: number): number => (total > 0 && part > 0 ? Math.min(1, part / total) : 0);

/** The fill heights of a floor: the ready layer and the loaded layer, in cells of height. Loaded never shows under ready. */
export function fillHeights(f: Pick<FloorCard, "ready" | "loaded" | "total">, h: number): { ready: number; loaded: number } {
  const loaded = fraction(f.loaded, f.total);
  const ready = Math.max(fraction(f.ready, f.total), loaded);
  return { ready: ready * h, loaded: loaded * h };
}

/** Where the floor's name goes: on the front-left face, as a matrix that follows the face. */
export function labelAt(box: Box): { transform: string } {
  const [a, b] = project(box.x + 0.35, box.y + box.d, box.z + box.h / 2);
  return { transform: `matrix(${C},0.5,0,1,${a.toFixed(1)},${(b + 6).toFixed(1)})` };
}

/** Where the pin of open questions sits: the top right corner of the front-left face. */
export function pinAt(box: Box): Pt {
  return project(box.x + box.w - (box.w > 5 ? 0.8 : 0.5), box.y + box.d, box.z + box.h - 0.1);
}

/** Dark text on a floor that is less than half loaded, light text over a solid one. */
export const solidLabel = (f: Pick<FloorCard, "loaded" | "total">): boolean => fraction(f.loaded, f.total) >= 0.5;

/** What a floor says in words: the same as the drawing, for a screen reader and for the eye that does not see colour. */
export function floorLabel(f: Pick<FloorCard, "label" | "available" | "total" | "ready" | "loaded" | "open" | "state">): string {
  if (!f.available) return `${f.label}: not available yet`;
  const head =
    f.state === "refused" ? `${f.label}: stopped, D365 refused something`
    : f.total > 0 && f.loaded >= f.total ? `${f.label}: in D365`
    : f.state === "loading" ? `${f.label}: loading, ${f.loaded} of ${f.total} in D365`
    : `${f.label}: ${f.ready} of ${f.total} ready`;
  return f.open > 0 ? `${head}, ${f.open} for you` : head;
}
