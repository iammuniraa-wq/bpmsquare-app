// The turning 3D building: the panels of a Facade merged into one mesh per state (cast = real concrete, planned / in D365 / suggested / repair = tinted glass, not
// planned = clear glass) so 1,500 panels are a dozen draw calls. Picking is done on the faces' planes with the panel rectangles, not by testing triangles, so a hover
// costs a few thousand comparisons. One rig per mounted building; the renderer, textures and panel geometry are the engine's.

import type * as THREE from "three";
import type { Facade, FacadePanel, PieceState } from "../facade";
import type { EngineCtx, ScenePack } from "./engine";

export type RigPick = { itemId: string; pieceNo: number };

export type BuildingRig = {
  /** Lays the facade out and colours it. Cheap to call again when only the states change. */
  set(f: Facade, stateOf: (p: FacadePanel) => PieceState): void;
  /** Draws with the building turned `yawDeg` about its vertical axis. False = nothing drawn. */
  draw(cv: HTMLCanvasElement, yawDeg: number): boolean;
  hit(cv: HTMLCanvasElement, clientX: number, clientY: number): RigPick | null;
  dispose(): void;
};

/** Face i faces the camera when the building is turned by -FACE_ANGLE[i]. Faces 0 and 2 are opposite. */
export const FACE_ANGLE = [0, -Math.PI / 2, Math.PI, Math.PI / 2] as const;
/** A little turn off square, so the neighbouring face shows too. */
export const VIEW_OFFSET_DEG = -28;
export const yawForFace = (i: number): number => (-FACE_ANGLE[i % 4] * 180) / Math.PI + VIEW_OFFSET_DEG;
/** The face most nearly facing the camera at this yaw. */
export function faceAtYaw(yawDeg: number): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < 4; i++) {
    const d = Math.abs((((yawDeg - yawForFace(i)) % 360) + 540) % 360 - 180);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

const STATES: PieceState[] = ["cast", "planned", "released", "suggested", "repair", "none"];
const GLASS: Record<Exclude<PieceState, "cast">, { color: string; opacity: number; edge: string; edgeOpacity: number }> = {
  planned: { color: "#3f8be0", opacity: 0.62, edge: "#1f5fa8", edgeOpacity: 0.9 },
  released: { color: "#7a5bdb", opacity: 0.66, edge: "#5236a8", edgeOpacity: 0.9 },
  suggested: { color: "#f07a1c", opacity: 0.72, edge: "#b34f06", edgeOpacity: 0.9 },
  repair: { color: "#d0402c", opacity: 0.7, edge: "#8e2314", edgeOpacity: 0.9 },
  none: { color: "#f4f7fb", opacity: 0.24, edge: "#7e8a99", edgeOpacity: 0.55 },
};
const GAP_X = 0.03, GAP_Y = 0.02;

type Plane = { theta: number; dist: number; length: number; panels: FacadePanel[]; both: boolean };

export function createRig(ctx: EngineCtx): BuildingRig {
  const { T, kit, mats } = ctx;
  const glass = (c: { color: string; opacity: number }) => new T.MeshStandardMaterial({ color: c.color, transparent: true, opacity: c.opacity, roughness: 0.35, depthWrite: c.opacity > 0.5 });
  const MB: Record<PieceState, THREE.Material> = {
    cast: mats.face, planned: glass(GLASS.planned), released: glass(GLASS.released), suggested: glass(GLASS.suggested), repair: glass(GLASS.repair), none: glass(GLASS.none),
  };
  const LM = Object.fromEntries((Object.keys(GLASS) as (keyof typeof GLASS)[]).map((k) => [k, new T.LineBasicMaterial({ color: GLASS[k].edge, transparent: true, opacity: GLASS[k].edgeOpacity })])) as Record<keyof typeof GLASS, THREE.LineBasicMaterial>;
  const slabM = new T.MeshStandardMaterial({ map: ctx.slabTex, color: ctx.slabTex ? new T.Color(1.6, 1.7, 1.95) : new T.Color(0.35, 0.35, 0.35), roughness: 0.9 });
  const fade = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 256;
    const x = c.getContext("2d");
    if (x) { const g = x.createRadialGradient(128, 128, 30, 128, 128, 127); g.addColorStop(0, "#fff"); g.addColorStop(0.55, "#999"); g.addColorStop(1, "#000"); x.fillStyle = g; x.fillRect(0, 0, 256, 256); }
    return new T.CanvasTexture(c);
  })();

  let scene: ScenePack | null = null, bg: THREE.Group | null = null;
  let owned: THREE.BufferGeometry[] = [];
  let planes: Plane[] = [];
  let size = { a: 12, b: 12, h: 3 };
  let yaw = 0;
  const cam = new T.PerspectiveCamera(24, 1, 1, 900);
  const ray = new T.Raycaster();

  function clearScene() {
    for (const g of owned) g.dispose();
    owned = [];
    scene = null; bg = null;
  }

  function set(f: Facade, stateOf: (p: FacadePanel) => PieceState) {
    clearScene();
    const A = f.lengthA, B = f.lengthB, Hh = f.height, ext = Math.max(A, B, Hh) * 0.95;
    size = { a: A, b: B, h: Hh };
    const sc = ctx.makeScene({ shadows: true, ext, env: 0.75, ground: "none", map: 2048 });
    sc.key.shadow.normalBias = 0.06;
    const g = new T.Group();
    sc.hold.add(g);
    const R = Math.hypot(A, B) / 2 + 2;
    const yard = new T.Mesh(new T.CircleGeometry(R * 3.4, 64), new T.MeshStandardMaterial({ map: ctx.yardTex, color: new T.Color(1.12, 0.99, 0.78), alphaMap: fade, transparent: true, roughness: 1 }));
    yard.rotation.x = -Math.PI / 2; yard.position.y = -0.12; yard.receiveShadow = true;
    sc.add(yard);
    owned.push(yard.geometry);

    planes = [];
    f.faces.forEach((fc, i) => { if (fc.panels.length) planes.push({ theta: FACE_ANGLE[i], dist: (i % 2 === 0 ? B : A) / 2, length: fc.length, panels: fc.panels, both: false }); });
    if (f.showInner) f.inner.lanes.forEach((lane, k) => { if (lane.length) planes.push({ theta: 0, dist: -B / 2 + ((k + 1) * B) / (f.inner.lanes.length + 1), length: A, panels: lane, both: true }); });

    const geos = new Map<PieceState, THREE.BufferGeometry[]>(), lines = new Map<PieceState, THREE.BufferGeometry[]>();
    const m4 = new T.Matrix4(), q = new T.Quaternion(), pos = new T.Vector3(), scl = new T.Vector3(), up = new T.Vector3(0, 1, 0);
    for (const pl of planes) {
      q.setFromAxisAngle(up, pl.theta);
      for (const p of pl.panels) {
        const wMm = p.wMm ?? 2400, hMm = p.hMm ?? 3000, tMm = p.tMm ?? 200;
        const geo = kit.wallGeometry(wMm, hMm, tMm, p.openings);
        const st = stateOf(p), local = new T.Vector3(-pl.length / 2 + p.x + p.w / 2, p.y + GAP_Y / 2, pl.dist).applyQuaternion(q);
        pos.copy(local); scl.set(Math.max(0.01, p.w - GAP_X) / (wMm / 1000), Math.max(0.01, p.h - GAP_Y) / (hMm / 1000), pl.both ? 0.4 : 1);
        m4.compose(pos, q, scl);
        const a = geos.get(st) ?? [], c = geo.clone().applyMatrix4(m4); a.push(c); geos.set(st, a);
        if (st !== "cast") { const l = lines.get(st) ?? [], e = kit.wallEdges(wMm, hMm, tMm, p.openings).clone().applyMatrix4(m4); l.push(e); lines.set(st, l); }
      }
    }
    for (const st of STATES) {
      const list = geos.get(st);
      if (list?.length) {
        const merged = ctx.merge(list);
        list.forEach((x) => x.dispose());
        if (merged) { owned.push(merged); const m = new T.Mesh(merged, MB[st]); m.castShadow = st !== "none"; m.receiveShadow = true; g.add(m); }
      }
      const ll = lines.get(st);
      if (ll?.length && st !== "cast") {
        const merged = ctx.merge(ll);
        ll.forEach((x) => x.dispose());
        if (merged) { owned.push(merged); g.add(new T.LineSegments(merged, LM[st])); }
      }
    }
    for (let k = 0; k <= f.rows.length; k++) {
      const y = k === f.rows.length ? f.height : f.rows[k].y, m = new T.Mesh(new T.BoxGeometry(A - 0.3, 0.2, B - 0.3), slabM);
      m.position.y = y - (k ? 0.12 : 0.1); m.castShadow = m.receiveShadow = true; g.add(m); owned.push(m.geometry);
    }
    scene = sc; bg = g;
  }

  function aim(w: number, h: number) {
    const R = Math.hypot(size.a, size.b) / 2, t = Math.tan((24 * Math.PI) / 360), aspect = w / h;
    const dv = (size.h / 2 + R * 0.25) / t, dh = R / (t * Math.min(aspect, 1.8));
    const d = Math.max(dv, dh) * 1.05 + R * 0.6;
    cam.aspect = aspect; cam.far = d * 6 + 200; cam.updateProjectionMatrix();
    const pit = 0.235, ty = size.h * 0.4;
    cam.position.set(0, ty + d * Math.sin(pit), d * Math.cos(pit));
    cam.lookAt(0, ty, 0);
    cam.updateMatrixWorld();
  }

  return {
    set,
    draw(cv, yawDeg) {
      const w = cv.clientWidth, h = cv.clientHeight;
      if (!scene || !bg || !w || !h) return false;
      yaw = (yawDeg * Math.PI) / 180;
      bg.rotation.y = yaw;
      aim(w, h);
      return ctx.paint(cv, scene, cam, w * ctx.px(), h * ctx.px());
    },
    hit(cv, cx, cy) {
      const b = cv.getBoundingClientRect();
      if (!scene || !b.width || !b.height) return null;
      aim(b.width, b.height);
      ray.setFromCamera(new T.Vector2(((cx - b.left) / b.width) * 2 - 1, 1 - ((cy - b.top) / b.height) * 2), cam);
      const o = ray.ray.origin, d = ray.ray.direction;
      let best: { t: number; p: FacadePanel } | null = null;
      for (const pl of planes) {
        const th = yaw + pl.theta, c = Math.cos(th), s = Math.sin(th);
        const ox = c * o.x - s * o.z, oz = s * o.x + c * o.z, dx = c * d.x - s * d.z, dz = s * d.x + c * d.z;
        if (Math.abs(dz) < 1e-9 || (!pl.both && dz >= 0)) continue;
        const t = (pl.dist - oz) / dz;
        if (t <= 0 || (best && t >= best.t)) continue;
        const x = ox + t * dx + pl.length / 2, y = o.y + t * d.y;
        const p = pl.panels.find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
        if (p) best = { t, p };
      }
      return best ? { itemId: best.p.itemId, pieceNo: best.p.pieceNo } : null;
    },
    dispose() {
      clearScene();
      planes = [];
      for (const st of STATES) if (st !== "cast") MB[st].dispose();
      for (const l of Object.values(LM)) l.dispose();
      slabM.dispose(); fade.dispose();
    },
  };
}
