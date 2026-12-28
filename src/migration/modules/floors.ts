import type { ModuleDef, ModuleId, StepDef } from "./types";

// The building: one floor per area, bottom up. Pure data; the screen draws it and the load follows its order.

export const FLOOR_IDS = ["fnd", "gl", "tax", "inv", "hr", "ar", "ap", "fa", "cash", "pma", "wf", "budget"] as const;
export type FloorId = (typeof FLOOR_IDS)[number];
export type FloorDef = {
  id: FloorId; label: string; short: string;
  /** Load order, bottom up: 1 foundation, 2 general ledger, 3 tax, products and people, 4 sub-ledgers, 5 projects, approvals and budgeting. */
  level: 1 | 2 | 3 | 4 | 5;
  /** Place among the floors of the same level, left to right (level 4 has four). */
  lane: number;
  /** The module whose definition holds this floor's items. */
  module: ModuleId;
};

export const FLOORS: readonly FloorDef[] = [
  { id: "fnd", label: "Foundation", short: "Foundation", level: 1, lane: 0, module: "gl" },
  { id: "gl", label: "General ledger", short: "General ledger", level: 2, lane: 0, module: "gl" },
  { id: "tax", label: "Tax", short: "Tax", level: 3, lane: 0, module: "gl" },
  { id: "inv", label: "Products and warehouses", short: "Inventory", level: 3, lane: 1, module: "inv" },
  { id: "hr", label: "Human resources", short: "People", level: 3, lane: 2, module: "hr" },
  { id: "ar", label: "Accounts receivable", short: "AR", level: 4, lane: 0, module: "ar" },
  { id: "ap", label: "Accounts payable", short: "AP", level: 4, lane: 1, module: "ap" },
  { id: "fa", label: "Fixed assets", short: "Assets", level: 4, lane: 2, module: "fa" },
  { id: "cash", label: "Cash and bank", short: "Cash", level: 4, lane: 3, module: "cash" },
  { id: "pma", label: "Project management and accounting", short: "Projects", level: 5, lane: 0, module: "pma" },
  { id: "wf", label: "Workflows and approvals", short: "Approvals", level: 5, lane: 1, module: "wf" },
  { id: "budget", label: "Budgeting", short: "Budgeting", level: 5, lane: 2, module: "budget" },
];
export const FLOOR_BY_ID: Record<FloorId, FloorDef> = Object.fromEntries(FLOORS.map((f) => [f.id, f])) as Record<FloorId, FloorDef>;
export const isFloorId = (v: unknown): v is FloorId => typeof v === "string" && (FLOOR_IDS as readonly string[]).includes(v);

/** The floor an item stands on: its own `floor`, else the floor named like its module. */
export const floorOf = (step: Pick<StepDef, "floor">, module: ModuleId): FloorId => step.floor ?? (module as string as FloorId);

/** A floor is available when its module is available and has at least one step on that floor. */
export function floorAvailable(floor: FloorDef, defs: readonly ModuleDef[]): boolean {
  const def = defs.find((d) => d.id === floor.module);
  return !!def?.available && def.steps.some((s) => floorOf(s, def.id) === floor.id && s.kind !== "questions");
}

/** Position in the load order: level, then lane. */
export const floorRank = (id: FloorId): number => FLOOR_BY_ID[id].level * 10 + FLOOR_BY_ID[id].lane;
