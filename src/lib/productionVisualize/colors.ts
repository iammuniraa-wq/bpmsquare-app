// Scene colours for the 3D shop floor (three.js needs numbers, not CSS variables). Light and dark each have a set.
export const SCENE = {
  light: { background: 0xf3f1f8, bed: 0xd3cfdd, bedEdge: 0xa6a0b6, planned: 0x2f73b3, started: 0xe08a1e, finished: 0x16855b, late: 0xc2281f, selected: 0x0091b3 },
  dark: { background: 0x130f18, bed: 0x4b4359, bedEdge: 0x2f293b, planned: 0x5fa3e0, started: 0xf0a04b, finished: 0x4fcf9f, late: 0xff6b61, selected: 0x4fd8f0 },
} as const;

/** Stage index (2 Scheduled, 3 Released, 4 Started ...) to the colour family of the legend. */
export const stageFamily = (stage: number): "planned" | "started" | "finished" => (stage >= 5 ? "finished" : stage === 4 ? "started" : "planned");
