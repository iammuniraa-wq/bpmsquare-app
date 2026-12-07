"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { attachOrbit, cameraPosition, type OrbitState } from "@/components/estimator/viewer/orbit";
import { SCENE, stageFamily } from "@/lib/productionVisualize/colors";
import type { BedSlot } from "@/lib/productionVisualize/pure";
import type { FloorOrder } from "@/lib/productionVisualize/data";

// The 3D shop floor: simple boxes on a grid of beds. Rendered on demand (no animation loop), so reduced motion is respected by construction.

export default function FloorScene({ slots, orders, selectedId, onPick, onUnavailable, label }: {
  slots: BedSlot[]; orders: FloorOrder[]; selectedId: string | null; onPick: (id: string) => void; onUnavailable: () => void; label: string;
}) {
  const host = useRef<HTMLDivElement | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const gone = useRef(onUnavailable);
  gone.current = onUnavailable;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { gone.current(); return; }
    const dark = !!el.closest("[data-mode='dark'], .dark") || window.matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.mode === "dark";
    const col = dark ? SCENE.dark : SCENE.light;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(col.background);
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(8, 14, 6);
    scene.add(sun);

    const span = Math.max(1, ...slots.map((s) => Math.max(Math.abs(s.x), Math.abs(s.z)))) + 5;
    const pickables: THREE.Mesh[] = [];
    const owners = new Map<THREE.Object3D, string>();
    const perBed = new Map<string, number>();
    for (const s of slots) {
      const bed = new THREE.Mesh(new THREE.BoxGeometry(5, 0.3, 5), new THREE.MeshStandardMaterial({ color: col.bed }));
      bed.position.set(s.x, 0.15, s.z);
      scene.add(bed);
    }
    const bySlot = new Map(slots.map((s) => [s.id, s]));
    for (const o of orders) {
      const slot = o.bed ? bySlot.get(o.bed) : undefined;
      if (!slot) continue;
      const n = perBed.get(slot.id) ?? 0;
      perBed.set(slot.id, n + 1);
      const family = stageFamily(o.stage);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 4), new THREE.MeshStandardMaterial({ color: o.id === selectedId ? col.selected : col[family] }));
      mesh.position.set(slot.x - 1.6 + (n % 3) * 1.6, 0.75, slot.z);
      if (n >= 3) mesh.position.y += 1;
      scene.add(mesh);
      pickables.push(mesh);
      owners.set(mesh, o.id);
      if (o.late) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 12), new THREE.MeshStandardMaterial({ color: col.late }));
        dot.position.set(mesh.position.x, mesh.position.y + 0.9, mesh.position.z);
        scene.add(dot);
      }
    }

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
    let orbit: OrbitState = { yaw: 0.6, pitch: 0.8, dist: span * 1.9, minDist: 8, maxDist: span * 4 };
    const draw = () => {
      const [x, y, z] = cameraPosition([0, 0, 0], orbit);
      camera.position.set(x, y, z);
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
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
      get: () => orbit,
      set: (s) => { orbit = s; draw(); },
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
    return () => {
      detach();
      ro.disconnect();
      scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material | undefined; mat?.dispose(); });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [slots, orders, selectedId]);

  return <div ref={host} role="img" aria-label={label} tabIndex={0} data-guide="pv-floor" style={{ height: 420, width: "100%", borderRadius: 14, overflow: "hidden", position: "relative" }} />;
}
