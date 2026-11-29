// What a live picture (the earthworks site) adds to the viewer: the in-between model of a tween, the captions that stand in the
// scene, the metric grid on the ground, and which part of the picture a changed input belongs to. Everything but the caption
// sprite is pure, so it is tested without a browser.

import * as THREE from "three";
import type { GeometryModel, Piece } from "@/lib/estimator/geometry";
import type { ScenePart, SceneSite } from "@/lib/estimator/geometry/types";

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** The model `k` of the way from one live model to the next: pieces both have are sized and placed in between, new ones grow in. */
export function blendModels(from: GeometryModel, to: GeometryModel, k: number): GeometryModel {
  if (k >= 1) return to;
  const old = new Map(from.pieces.map((p) => [p.id, p]));
  const grow = Math.max(0.02, k);
  const pieces: Piece[] = to.pieces.map((p) => {
    const o = old.get(p.id);
    if (!o || o.kind !== p.kind || o.item !== p.item) {
      const h = p.dims.h * grow;
      return { ...p, pos: [p.pos[0], p.pos[1] - p.dims.h / 2 + h / 2, p.pos[2]], dims: { ...p.dims, h } };
    }
    return {
      ...p,
      pos: [mix(o.pos[0], p.pos[0], k), mix(o.pos[1], p.pos[1], k), mix(o.pos[2], p.pos[2], k)],
      dims: { w: mix(o.dims.w, p.dims.w, k), h: mix(o.dims.h, p.dims.h, k), t: mix(o.dims.t, p.dims.t, k) },
    };
  });
  const a = from.site;
  const b = to.site;
  const site: SceneSite | undefined = a && b
    ? { ...b, hole: [mix(a.hole[0], b.hole[0], k), mix(a.hole[1], b.hole[1], k)], depth: mix(a.depth, b.depth, k) }
    : b;
  return { ...to, pieces, site };
}

/** The part whose inputs differ between two live models (the first such part), or null when none or the models have no parts. */
export function changedPart(from: GeometryModel, to: GeometryModel): string | null {
  const a = from.drawn_from ?? {};
  const b = to.drawn_from ?? {};
  for (const p of to.parts ?? []) if (p.inputs.some((key) => a[key] !== b[key])) return p.key;
  return null;
}

/**
 * Which captions show: on a site with several parts the whole view keeps only the main figure of each part, and a part in focus
 * shows all of its own and none of the others, so the captions never bury the picture.
 */
export function labelShown(l: { quiet: boolean; part: string | null; name?: boolean }, parts: number, focus: string | null): boolean {
  if (parts <= 1) return !l.name;
  return focus ? l.part === focus && !l.name : !!l.name;
}

export type Rect = { x: number; y: number; w: number; h: number };

/**
 * Captions never pile up: taken in order of importance, a caption shows only when its rectangle (screen pixels, with a small gap)
 * is clear of every caption already shown and lies inside the view.
 */
export function placeRects(rects: readonly (Rect | null)[], view: { w: number; h: number }, gap = 6): boolean[] {
  const shown: Rect[] = [];
  return rects.map((r) => {
    if (!r) return false;
    if (r.x < 0 || r.y < 0 || r.x + r.w > view.w || r.y + r.h > view.h) return false;
    const hit = shown.some((s) => r.x < s.x + s.w + gap && s.x < r.x + r.w + gap && r.y < s.y + s.h + gap && s.y < r.y + r.h + gap);
    if (!hit) shown.push(r);
    return !hit;
  });
}

/** How far back a camera stands to hold a sphere of radius `r` in view, for its vertical field of view and the shape of the view. */
export function fitDistance(r: number, fovDeg: number, aspect: number): number {
  const half = (fovDeg * Math.PI) / 360;
  const narrow = Math.min(half, Math.atan(Math.tan(half) * Math.max(0.2, aspect)));
  return (r / Math.sin(narrow)) * 1.08;
}

/** Where the camera looks to show one part. */
export function partView(p: ScenePart, minDist: number, fovDeg = 38, aspect = 1.6): { target: [number, number, number]; dist: number } {
  return { target: [p.center[0], p.center[1], p.center[2]], dist: Math.max(minDist, fitDistance(p.radius, fovDeg, aspect)) };
}

export type Slab = { sx: number; sz: number; x: number; z: number; th: number };

/** The ground of a site as four slabs round the hole, reaching `far` metres out: two across the whole width, two beside the hole. */
export function groundSlabs(site: Pick<SceneSite, "hole" | "depth">, far: number): Slab[] {
  const [l, w] = site.hole;
  const th = site.depth + 1;
  const a = Math.max(0.01, far - w / 2);
  const b = Math.max(0.01, far - l / 2);
  return [
    { sx: 2 * far, sz: a, x: 0, z: -(far + w / 2) / 2, th },
    { sx: 2 * far, sz: a, x: 0, z: (far + w / 2) / 2, th },
    { sx: b, sz: Math.max(0.01, w), x: -(far + l / 2) / 2, z: 0, th },
    { sx: b, sz: Math.max(0.01, w), x: (far + l / 2) / 2, z: 0, th },
  ];
}

export type Pose = { pos: [number, number, number]; scale: [number, number, number] };

/**
 * Where a piece stands `k` of the way through a tween, as a position and a scale of the mesh built for its final size: nothing is
 * rebuilt while it moves. A piece the last model did not have grows up from its own base.
 */
export function tweenPose(old: Piece | undefined, p: Piece, k: number): Pose {
  if (!old || old.kind !== p.kind || old.item !== p.item) {
    const s = Math.max(0.02, Math.min(1, k));
    return { pos: [p.pos[0], p.pos[1] - (p.dims.h / 2) * (1 - s), p.pos[2]], scale: [1, s, 1] };
  }
  const r = (a: number, b: number): number => (b > 1e-6 ? mix(a / b, 1, k) : 1);
  return {
    pos: [mix(old.pos[0], p.pos[0], k), mix(old.pos[1], p.pos[1], k), mix(old.pos[2], p.pos[2], k)],
    scale: [r(old.dims.w, p.dims.w), r(old.dims.h, p.dims.h), r(old.dims.t, p.dims.t)],
  };
}

export type LabelSprite = { sprite: THREE.Sprite; aspect: number; quiet: boolean; step: number; part: string | null; name: boolean };

const LABEL_PX = 26;
const QUIET_PX = 19;

/** A caption on a dark pill with light text: it reads on a pale sand ground and on a night sky alike. */
export function createLabelSprite(text: string, quiet: boolean): LabelSprite {
  const scale = 2;
  const font = (quiet ? 12 : 14) * scale;
  const padX = 10 * scale;
  const h = (quiet ? QUIET_PX : LABEL_PX) * scale;
  const canvas = document.createElement("canvas");
  const probe = canvas.getContext("2d");
  const family = `600 ${font}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  if (probe) probe.font = family;
  const w = Math.ceil((probe?.measureText(text).width ?? text.length * font * 0.6) + padX * 2);
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d");
  if (c) {
    const r = h / 2;
    c.beginPath();
    c.moveTo(r, 0); c.lineTo(w - r, 0); c.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2); c.lineTo(r, h); c.arc(r, r, r, Math.PI / 2, -Math.PI / 2);
    c.closePath();
    c.fillStyle = quiet ? "rgba(15, 26, 40, 0.62)" : "rgba(15, 26, 40, 0.9)";
    c.fill();
    c.lineWidth = scale;
    c.strokeStyle = "rgba(255, 255, 255, 0.55)";
    c.stroke();
    c.font = family;
    c.fillStyle = "#ffffff";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, w / 2, h / 2 + scale * 0.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.center.set(0.5, 0);
  sprite.renderOrder = 20;
  sprite.raycast = () => {};
  return { sprite, aspect: w / h, quiet, step: 0, part: null, name: false };
}

export function disposeLabel(l: LabelSprite): void {
  l.sprite.material.map?.dispose();
  l.sprite.material.dispose();
}

/** The sprite scale that keeps a caption the same pixel height whatever the zoom (sizeAttenuation is off). */
export const labelPx = (l: Pick<LabelSprite, "aspect" | "quiet">): [number, number] => { const h = l.quiet ? QUIET_PX : LABEL_PX; return [h * l.aspect, h]; };

export function labelScale(l: Pick<LabelSprite, "aspect" | "quiet">, hostHeightPx: number, fovDeg: number): [number, number] {
  const px = l.quiet ? QUIET_PX : LABEL_PX;
  const s = (2 * Math.tan((fovDeg * Math.PI) / 360) * px) / Math.max(120, hostHeightPx);
  return [s * l.aspect, s];
}
