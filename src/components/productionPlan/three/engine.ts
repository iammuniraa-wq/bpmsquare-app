// The 3D engine of the Production plan: ONE WebGLRenderer for every picture on the page (the lens, the piece panel, the thumbnails, the building). Each picture is
// rendered into the shared canvas and copied into its own 2D canvas, so a list of 1,000 items never holds more than one graphics context. Created once, kept across
// mounts and React strict mode, and told about a lost context. three.js is imported on demand and only in the browser; without WebGL the status is "none" and
// every view draws its SVG instead. Textures: the CC0 concrete set in /textures/concrete_precast only.

import type * as THREE from "three";
import { createRig, type BuildingRig } from "./buildingRig";
import { createMeshKit, type MeshKit, type Mats, type T3 } from "./meshes";
import { knownShape, LruCache, shapeKey, SLAB_THUMB_PIT, SLAB_THUMB_YAW, slabDrawLength, thumbSize, THUMB_PIT, THUMB_YAW, type Look3D } from "./shapes";

export type ViewOpts = { yaw: number; pit: number; zoom?: number };
export type PieceImage = { src: string; w: number; h: number };
export type Scale = { pxPerM: number } | { width: number };

export type Engine = {
  /** Draws the piece into `cv` (a 2D canvas laid out by CSS). False = nothing drawn (size not known, no layout yet, context lost). */
  drawPiece(cv: HTMLCanvasElement, look: Look3D, v: ViewOpts): boolean;
  /** A picture to scale, cached. Null = size not known or nothing could be drawn. */
  pieceImage(look: Look3D, scale: Scale): PieceImage | null;
  /** The cached picture if there is one; never renders. */
  peekImage(look: Look3D, scale: Scale): PieceImage | null;
  createBuildingRig(): BuildingRig;
};

/** What the rig and the engine share. */
export type EngineCtx = {
  T: T3;
  kit: MeshKit;
  mats: Mats;
  env: THREE.Texture;
  yardTex: THREE.Texture | null;
  slabTex: THREE.Texture | null;
  makeScene(o: { shadows: boolean; ext: number; env: number; ground: "floor" | "shadow" | "none"; map: number }): ScenePack;
  paint(cv: HTMLCanvasElement, sc: THREE.Scene, cam: THREE.Camera, w: number, h: number): boolean;
  px(): number;
  merge: (list: THREE.BufferGeometry[]) => THREE.BufferGeometry | null;
};
export type ScenePack = THREE.Scene & { hold: THREE.Group; key: THREE.DirectionalLight; ground: THREE.Mesh | null };

export type EngineStatus = "idle" | "loading" | "ready" | "none";
export type EngineSnapshot = { status: EngineStatus; engine: Engine | null; version: number };

const IDLE: EngineSnapshot = { status: "idle", engine: null, version: 0 };
let snap: EngineSnapshot = IDLE;
const subs = new Set<() => void>();
const publish = (next: EngineSnapshot) => { snap = next; subs.forEach((f) => f()); };

export const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const getSnapshot = (): EngineSnapshot => snap;
export const getServerSnapshot = (): EngineSnapshot => IDLE;

const TEX = "/textures/concrete_precast";
const IMAGE_CACHE = 300;
const MAX_SIDE = 4096;

let starting: Promise<void> | null = null;

/** Starts the engine once. Safe to call from every mount, and twice in strict mode. */
export function startEngine(): Promise<void> {
  if (starting) return starting;
  if (typeof window === "undefined") return Promise.resolve();
  publish({ status: "loading", engine: null, version: snap.version });
  starting = build().then(
    (engine) => { if (engine) publish({ status: "ready", engine, version: snap.version + 1 }); else publish({ status: "none", engine: null, version: snap.version }); },
    () => publish({ status: "none", engine: null, version: snap.version }),
  );
  return starting;
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch { return false; }
}

async function build(): Promise<Engine | null> {
  if (!hasWebGL()) return null;
  const T = (await import("three")) as T3;
  const { mergeGeometries } = await import("three/examples/jsm/utils/BufferGeometryUtils.js");
  let R: THREE.WebGLRenderer;
  try {
    R = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch { return null; }
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.toneMapping = T.ACESFilmicToneMapping;
  R.setPixelRatio(1);
  R.setSize(64, 64, false);

  const loader = new T.TextureLoader();
  const aniso = Math.min(8, R.capabilities.getMaxAnisotropy());
  const load = (file: string, srgb: boolean) => new Promise<THREE.Texture | null>((ok) => loader.load(`${TEX}/${file}`, (t) => {
    t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    ok(t);
  }, undefined, () => ok(null)));
  const [diffuse, normal, rough] = await Promise.all([load("diffuse.jpg", true), load("normal.jpg", false), load("rough.jpg", false)]);
  const scaled = (t: THREE.Texture | null, k: number) => { if (!t) return null; const c = t.clone(); c.repeat.set(k, k); return c; };

  // Light: a hall with three soft boxes, the same as the mock-up.
  const es = new T.Scene();
  const box = (v: number, x: number, y: number, z: number, w: number, h: number, d: number, side?: THREE.Side) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial({ color: new T.Color(v, v, v * 1.03), side: side ?? T.FrontSide }));
    m.position.set(x, y, z); es.add(m);
  };
  box(0.42, 0, 4, 0, 24, 16, 24, T.BackSide); box(7, -4, 11, 2, 7, 0.2, 3); box(5, 5, 11, -3, 6, 0.2, 3); box(4, -11, 5, 5, 0.2, 6, 7);
  const pm = new T.PMREMGenerator(R);
  const env = pm.fromScene(es, 0.04).texture;
  pm.dispose();
  es.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });

  const std = (o: THREE.MeshStandardMaterialParameters) => new T.MeshStandardMaterial(o);
  // The concrete map averages 133,130,125, which is only 0.23,0.22,0.20 in linear light. The tints below lift it to a light, neutral concrete grey and take out
  // its slight warmth. Without the map (it did not load) the same tint times that average gives the same grey, flat. The three cut faces differ in colour,
  // roughness and the scale of their grain.
  const tint = (r: number, g: number, b: number) => (diffuse ? new T.Color(r, g, b) : new T.Color(r * 0.235, g * 0.223, b * 0.205));
  const faceMap = scaled(diffuse, 0.42), faceNormal = scaled(normal, 0.42), faceRough = scaled(rough, 0.42);
  const face = std({ map: faceMap, normalMap: faceNormal, roughnessMap: faceRough, normalScale: new T.Vector2(1.5, 1.5), color: tint(1.78, 1.86, 2.2), roughness: 1 });
  const cutSpec: { k: number; color: [number, number, number]; rough: number; n: number }[] = [
    { k: 1.6, color: [1.4, 1.48, 1.74], rough: 1, n: 1.4 },
    { k: 2.2, color: [1.55, 1.6, 1.8], rough: 0.94, n: 1.7 },
    { k: 3.2, color: [1.28, 1.38, 1.66], rough: 0.88, n: 1.2 },
  ];
  const cuts = cutSpec.map((c) => std({
    map: scaled(diffuse, c.k), normalMap: scaled(normal, c.k), roughnessMap: scaled(rough, c.k),
    normalScale: new T.Vector2(c.n, c.n), color: tint(...c.color), roughness: c.rough,
  }));
  const steel = std({ color: "#8d9399", metalness: 1, roughness: 0.38 });
  const wood = std({ color: "#8a7257", roughness: 0.95 });

  const grad = (() => {
    const c = document.createElement("canvas"); c.width = 4; c.height = 128;
    const x = c.getContext("2d");
    if (!x) return null;
    const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "#77746e"); g.addColorStop(0.12, "#4a4845"); g.addColorStop(0.45, "#1d1c1b"); g.addColorStop(1, "#0a0a0a");
    x.fillStyle = g; x.fillRect(0, 0, 4, 128);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
  })();
  const mats: Mats = { face, cuts, steel, wood, coreWall: grad };
  const kit = createMeshKit(T, mats);
  const yardTex = scaled(diffuse, 20), slabTex = scaled(diffuse, 4);
  const floorMat = std({ map: scaled(diffuse, 9), color: diffuse ? new T.Color(1.5, 1.6, 1.86) : new T.Color(0.8, 0.82, 0.86), roughness: 0.62 });

  const makeScene: EngineCtx["makeScene"] = (o) => {
    const s = new T.Scene() as ScenePack;
    s.environment = env; s.environmentIntensity = o.env;
    const k = new T.DirectionalLight("#fff4e4", 3.3);
    k.position.set(-o.ext * 0.55, o.ext * 1.05, o.ext * 0.85);
    k.castShadow = o.shadows;
    if (o.shadows) {
      k.shadow.mapSize.set(o.map, o.map);
      const c = k.shadow.camera; c.left = c.bottom = -o.ext; c.right = c.top = o.ext; c.near = 0.1; c.far = o.ext * 4;
      k.shadow.radius = 6; k.shadow.normalBias = (0.02 * o.ext) / 8; k.shadow.bias = -0.0004;
    }
    s.add(k, k.target);
    let ground: THREE.Mesh | null = null;
    if (o.ground !== "none") {
      ground = new T.Mesh(new T.PlaneGeometry(o.ext * 9, o.ext * 9), o.ground === "shadow" ? new T.ShadowMaterial({ opacity: 0.28 }) : floorMat);
      ground.rotation.x = -Math.PI / 2; ground.position.y = -0.1; ground.receiveShadow = true; s.add(ground);
    }
    const h = new T.Group(); s.add(h);
    s.hold = h; s.key = k; s.ground = ground;
    return s;
  };

  const SL = makeScene({ shadows: true, ext: 8, env: 0.44, ground: "floor", map: 1024 });
  const fog = new T.Fog("#c3c9cf", 16, 46);
  SL.background = new T.Color("#c3c9cf"); SL.fog = fog;
  const ST = makeScene({ shadows: true, ext: 8, env: 0.44, ground: "shadow", map: 512 });

  let W = 0, H = 0;
  const px = () => Math.min(2, window.devicePixelRatio || 1);
  const paint: EngineCtx["paint"] = (cv, sc, cam, w0, h0) => {
    if (R.getContext().isContextLost()) return false;
    const w = Math.min(MAX_SIDE, Math.max(1, Math.round(w0))), h = Math.min(MAX_SIDE, Math.max(1, Math.round(h0)));
    if (w > W || h > H) { W = Math.max(W, w); H = Math.max(H, h); R.setSize(W, H, false); }
    R.setViewport(0, 0, w, h); R.setScissor(0, 0, w, h); R.setScissorTest(true);
    R.setClearColor(0x000000, 0); R.clear();
    R.render(sc, cam);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext("2d");
    if (!c) return false;
    c.clearRect(0, 0, w, h);
    c.drawImage(R.domElement, 0, H - h, w, h, 0, 0, w, h);
    return true;
  };

  const orb = (c: THREE.Camera, tx: number, ty: number, tz: number, d: number, yaw: number, pit: number) => {
    c.position.set(tx + d * Math.sin(yaw) * Math.cos(pit), ty + d * Math.sin(pit), tz + d * Math.cos(yaw) * Math.cos(pit));
    c.lookAt(tx, ty, tz);
  };

  const pc = new T.PerspectiveCamera(27, 1, 0.05, 400);
  let held: { key: string; group: THREE.Group } | null = null;
  const images = new LruCache<PieceImage>(IMAGE_CACHE);

  const engine: Engine = {
    drawPiece(cv, look, v) {
      const w = cv.clientWidth, h = cv.clientHeight, zoom = v.zoom ?? 1;
      if (!w || !h) return false;
      const key = shapeKey(look);
      if (held?.key !== key) {
        const o = kit.pieceObject(look);
        if (!o) return false;
        SL.hold.clear(); SL.hold.add(o.group);
        held = { key, group: o.group };
        o.group.userData = { w: o.w, h: o.h, kind: o.kind };
      }
      const u = held.group.userData as { w: number; h: number; kind: "panel" | "slab" };
      pc.aspect = w / h; pc.fov = 27; pc.updateProjectionMatrix();
      if (u.kind === "panel") {
        const d = (Math.max((u.w * Math.abs(Math.cos(v.yaw)) + 0.9) / Math.min(1.25, w / h), u.h * 1.35) / (2 * Math.tan((27 * Math.PI) / 360))) * 1.2 / zoom;
        fog.near = d + 4; fog.far = d + 30;
        orb(pc, 0, u.h * 0.47, 0, d, v.yaw, v.pit);
      } else {
        fog.near = 6; fog.far = 26;
        orb(pc, -0.02, u.h / 2.2, -0.28, 3.05 / zoom / Math.min(1.15, w / h), v.yaw * 0.95, v.pit + 0.1);
      }
      return paint(cv, SL, pc, w * px(), h * px());
    },

    peekImage(look, scale) {
      const k = knownShape(look);
      if (!k) return null;
      const sz = thumbSize(k, scale);
      return images.get(`${shapeKey(look)}|${sz.w}x${sz.h}`) ?? null;
    },

    pieceImage(look, scale) {
      const k = knownShape(look);
      if (!k) return null;
      const sz = thumbSize(k, scale), ck = `${shapeKey(look)}|${sz.w}x${sz.h}`;
      const hit = images.get(ck);
      if (hit) return hit;
      const o = kit.pieceObject(look);
      if (!o) return null;
      ST.hold.clear(); ST.hold.add(o.group);
      const a = sz.ext.w, b = sz.ext.h, cam = new T.OrthographicCamera(-a / 2, a / 2, b / 2, -b / 2, 0.1, 80);
      if (k.kind === "panel") orb(cam, 0, k.h / 2 + 0.02, 0, 30, THUMB_YAW, THUMB_PIT);
      else orb(cam, 0, k.t / 2, -slabDrawLength(k.length) / 2, 30, SLAB_THUMB_YAW, SLAB_THUMB_PIT);
      const cv = document.createElement("canvas"), r = Math.min(2, 512 / Math.max(sz.w, sz.h));
      if (!paint(cv, ST, cam, sz.w * Math.max(1, r), sz.h * Math.max(1, r))) { ST.hold.clear(); return null; }
      ST.hold.clear();
      return images.set(ck, { src: cv.toDataURL("image/png"), w: sz.w, h: sz.h });
    },

    createBuildingRig() { return createRig(ctx); },
  };

  const ctx: EngineCtx = { T, kit, mats, env, yardTex, slabTex, makeScene, paint, px, merge: (list) => mergeGeometries(list, false) };

  R.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); publish({ status: "none", engine: null, version: snap.version }); });
  R.domElement.addEventListener("webglcontextrestored", () => { held = null; images.clear(); publish({ status: "ready", engine, version: snap.version + 1 }); });
  return engine;
}
