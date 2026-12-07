"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { attachOrbit, cameraPosition, type OrbitState } from "@/components/estimator/viewer/orbit";
import { SCENE, stageColor } from "@/lib/productionVisualize/colors";
import type { BedSlot } from "@/lib/productionVisualize/pure";
import type { FloorOrder } from "@/lib/productionVisualize/data";

// The 3D shop floor: a dark factory hall (steel frame, roof trusses, a yellow gantry crane), casting beds as long low slabs and one coloured
// panel per production order lying on its bed. Rendered on demand (no animation loop), so reduced motion is respected by construction.
// The scene is rebuilt only when the data changes; selecting an order only recolours a panel, so the camera stays where the person put it.

const BED_LEN = 12.4, BED_WID = 2.6, PANEL_W = 2.7, PANEL_D = 2.0, HALL_H = 7.5;

function label(text: string, tone: "bed" | "order"): THREE.Sprite {
  const cv = document.createElement("canvas");
  cv.width = 320; cv.height = 80;
  const g = cv.getContext("2d");
  if (g) {
    g.fillStyle = tone === "bed" ? "rgba(11,21,48,0.88)" : "rgba(11,21,48,0.78)";
    g.strokeStyle = tone === "bed" ? "#5d7fc0" : "#35508a";
    g.lineWidth = 3;
    g.beginPath();
    g.roundRect(4, 8, 312, 64, 18);
    g.fill();
    g.stroke();
    g.fillStyle = "#e6eeff";
    g.font = `${tone === "bed" ? 600 : 500} ${tone === "bed" ? 34 : 32}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text.length > 18 ? `${text.slice(0, 17)}…` : text, 160, 41);
  }
  const tex = new THREE.CanvasTexture(cv);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(tone === "bed" ? 3.6 : 3, tone === "bed" ? 0.9 : 0.75, 1);
  return sp;
}

function bar(from: [number, number, number], to: [number, number, number], thick: number, color: number): THREE.Mesh {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(thick, thick, len), new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.4 }));
  m.position.copy(a.clone().add(b).multiplyScalar(0.5));
  m.lookAt(b);
  return m;
}

export default function FloorScene({ slots, hall, orders, selectedId, onPick, onUnavailable, label: aria }: {
  slots: BedSlot[]; hall: { width: number; depth: number }; orders: FloorOrder[]; selectedId: string | null; onPick: (id: string) => void; onUnavailable: () => void; label: string;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const gone = useRef(onUnavailable);
  gone.current = onUnavailable;
  const selNow = useRef(selectedId);
  selNow.current = selectedId;
  const recolour = useRef<((id: string | null) => void) | null>(null);
  const orbitRef = useRef<OrbitState | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { gone.current(); return; }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SCENE.background);
    scene.fog = new THREE.Fog(SCENE.background, 60, 170);
    scene.add(new THREE.AmbientLight(0xb8c8ff, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(14, 26, 12);
    scene.add(sun);

    const W = Math.max(30, hall.width), D = Math.max(18, hall.depth);
    const grid = new THREE.GridHelper(Math.max(W, D) * 1.8, Math.round(Math.max(W, D) * 0.9), SCENE.gridCentre, SCENE.grid);
    scene.add(grid);

    // Hall frame: columns every ~10 m on both long sides, a truss across each column pair, eave and ridge beams along the length.
    const zs: number[] = [];
    for (let z = -D / 2; z <= D / 2 + 0.01; z += Math.max(6, D / Math.max(1, Math.round(D / 10)))) zs.push(z);
    for (const z of zs) {
      for (const x of [-W / 2, W / 2]) scene.add(bar([x, 0, z], [x, HALL_H, z], 0.32, SCENE.steel));
      scene.add(bar([-W / 2, HALL_H, z], [0, HALL_H + 1.6, z], 0.2, SCENE.steelEdge));
      scene.add(bar([0, HALL_H + 1.6, z], [W / 2, HALL_H, z], 0.2, SCENE.steelEdge));
      scene.add(bar([-W / 2, HALL_H, z], [W / 2, HALL_H, z], 0.16, SCENE.steel));
      for (let i = 0; i < 4; i++) {
        const x1 = -W / 2 + (W / 4) * i, x2 = -W / 2 + (W / 4) * (i + 1);
        scene.add(bar([x1, HALL_H, z], [(x1 + x2) / 2, HALL_H - 1.3, z], 0.1, SCENE.steel));
        scene.add(bar([(x1 + x2) / 2, HALL_H - 1.3, z], [x2, HALL_H, z], 0.1, SCENE.steel));
      }
    }
    for (const x of [-W / 2, W / 2]) scene.add(bar([x, HALL_H, -D / 2], [x, HALL_H, D / 2], 0.2, SCENE.steelEdge));
    scene.add(bar([0, HALL_H + 1.6, -D / 2], [0, HALL_H + 1.6, D / 2], 0.2, SCENE.steelEdge));

    // Gantry crane: runway rails along both sides, a yellow beam across, a hook block hanging from it.
    const craneY = HALL_H - 1.8;
    for (const x of [-W / 2 + 0.3, W / 2 - 0.3]) scene.add(bar([x, craneY, -D / 2], [x, craneY, D / 2], 0.25, SCENE.steelEdge));
    const beam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 0.55, 0.8), new THREE.MeshStandardMaterial({ color: SCENE.crane, roughness: 0.5 }));
    beam.position.set(0, craneY + 0.3, 0);
    scene.add(beam);
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), new THREE.MeshStandardMaterial({ color: SCENE.crane }));
    block.position.set(2, craneY - 1.6, 0);
    scene.add(block);
    scene.add(bar([2, craneY, 0], [2, craneY - 1.3, 0], 0.06, SCENE.steelEdge));

    const pickables: THREE.Mesh[] = [];
    const owners = new Map<THREE.Object3D, string>();
    const byId = new Map<string, { mesh: THREE.Mesh; base: number }>();
    const bySlot = new Map(slots.map((s) => [s.id, s]));
    for (const s of slots) {
      const bed = new THREE.Mesh(new THREE.BoxGeometry(BED_LEN, 0.3, BED_WID), new THREE.MeshStandardMaterial({ color: SCENE.bed, roughness: 0.8 }));
      bed.position.set(s.x, 0.15, s.z);
      scene.add(bed);
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(bed.geometry), new THREE.LineBasicMaterial({ color: SCENE.bedEdge }));
      edge.position.copy(bed.position);
      scene.add(edge);
      const tag = label(/^[A-Za-z]?\d+$/.test(s.label) ? `Bed ${s.label}` : s.label, "bed");
      tag.position.set(s.x - BED_LEN / 2 + 1.8, 1.1, s.z + BED_WID / 2 + 0.7);
      scene.add(tag);
    }
    const perBed = new Map<string, number>();
    const showOrderLabels = orders.length <= 80;
    for (const o of orders) {
      const slot = o.bed ? bySlot.get(o.bed) : undefined;
      if (!slot) continue;
      const n = perBed.get(slot.id) ?? 0;
      perBed.set(slot.id, n + 1);
      const base = SCENE[stageColor(o.stage)];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(PANEL_W, 0.16, PANEL_D), new THREE.MeshStandardMaterial({ color: base, roughness: 0.55 }));
      mesh.position.set(slot.x + ((n % 4) - 1.5) * (PANEL_W + 0.12), 0.38 + Math.floor(n / 4) * 0.22, slot.z);
      scene.add(mesh);
      pickables.push(mesh);
      owners.set(mesh, o.id);
      byId.set(o.id, { mesh, base });
      if (o.late) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 12), new THREE.MeshStandardMaterial({ color: SCENE.late, emissive: SCENE.late, emissiveIntensity: 0.5 }));
        dot.position.set(mesh.position.x + PANEL_W / 2 - 0.25, mesh.position.y + 0.3, mesh.position.z - PANEL_D / 2 + 0.25);
        scene.add(dot);
      }
      if (showOrderLabels && n < 4) {
        const t = label(o.order_ref, "order");
        t.position.set(mesh.position.x, mesh.position.y + 0.85, mesh.position.z);
        scene.add(t);
      }
    }
    recolour.current = (id) => {
      for (const [oid, v] of byId) (v.mesh.material as THREE.MeshStandardMaterial).color.setHex(oid === id ? SCENE.selected : v.base);
      draw();
    };

    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
    const reach = Math.max(W, D);
    const orbit: { s: OrbitState } = { s: orbitRef.current ?? { yaw: 0.75, pitch: 0.62, dist: reach * 1.05, minDist: 8, maxDist: reach * 3 } };
    const target: [number, number, number] = [0, 1.5, 0];
    function draw() {
      const [x, y, z] = cameraPosition(target, orbit.s);
      camera.position.set(x, y, z);
      camera.lookAt(...target);
      renderer.render(scene, camera);
    }
    const resize = () => {
      const w = el.clientWidth || 600, h = el.clientHeight || 420;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    };
    renderer.domElement.style.cssText = "width:100%;height:100%;display:block;touch-action:none";
    el.appendChild(renderer.domElement);
    const ray = new THREE.Raycaster();
    const detach = attachOrbit(el, {
      get: () => orbit.s,
      set: (s) => { orbit.s = s; orbitRef.current = s; draw(); },
      plainWheelZoom: true,
      onTap: (cx, cy) => {
        const r = renderer.domElement.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
        const hit = ray.intersectObjects(pickables, false)[0];
        const id = hit ? owners.get(hit.object) : undefined;
        if (id) pick.current(id);
      },
    });
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    recolour.current(selNow.current);
    return () => {
      recolour.current = null;
      detach();
      ro.disconnect();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | undefined;
        if (mat) { (mat as THREE.SpriteMaterial).map?.dispose(); mat.dispose(); }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [slots, hall, orders]);

  useEffect(() => { recolour.current?.(selectedId); }, [selectedId]);

  return <div ref={host} role="img" aria-label={aria} tabIndex={0} data-guide="pv-floor" style={{ height: "100%", width: "100%", position: "absolute", inset: 0 }} />;
}
