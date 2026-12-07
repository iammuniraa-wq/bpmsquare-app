// Scene colours for the 3D shop floor (three.js needs numbers, not CSS variables). The hall is always drawn dark navy, in both colour modes.
export const SCENE = {
  background: 0x0b1530, grid: 0x1e3a6b, gridCentre: 0x2b4f8f, steel: 0x1b2a4a, steelEdge: 0x35508a, crane: 0xf2b705, bed: 0x8d96a6, bedEdge: 0x5d6678,
  created: 0x8b94a3, scheduled: 0x3b82f6, started: 0xf59e0b, ended: 0x22c55e, late: 0xef4444, selected: 0x22d3ee,
} as const;

export type StageColor = "created" | "scheduled" | "started" | "ended";

/** Stage index (0 Created ... 6 Ended) to the colour family of the legend. */
export const stageColor = (stage: number): StageColor => (stage >= 5 ? "ended" : stage === 4 ? "started" : stage >= 2 ? "scheduled" : "created");

/** The same families as CSS colours, for the legend chips and stat tiles over the scene. */
export const LEGEND: { id: StageColor; label: string; css: string }[] = [
  { id: "created", label: "Created", css: "#8b94a3" }, { id: "scheduled", label: "Scheduled", css: "#3b82f6" },
  { id: "started", label: "Started", css: "#f59e0b" }, { id: "ended", label: "Ended", css: "#22c55e" },
];
