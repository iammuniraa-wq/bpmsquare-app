import type { PlanItem } from "./types";

// The list of pieces still to plan: its order, and the slab groups of the hollow-core board. Pure, tested. A piece whose drawing is locked comes last in
// every order, because it cannot be planned yet.

export const TODO_SORTS = ["site_date", "volume", "project"] as const;
export type TodoSort = (typeof TODO_SORTS)[number];
export const TODO_SORT_LABEL: Record<TodoSort, string> = { site_date: "Site date", volume: "Volume, biggest first", project: "Project" };

const code = (a: PlanItem, b: PlanItem) => a.sku.localeCompare(b.sku, "en", { numeric: true });
const date = (a: PlanItem, b: PlanItem) => (a.need_by ?? "9999").localeCompare(b.need_by ?? "9999");
/** A volume nobody has said goes after every known one. */
const volume = (a: PlanItem, b: PlanItem) => (b.volume_m3 ?? -1) - (a.volume_m3 ?? -1);
const ORDER: Record<TodoSort, ((a: PlanItem, b: PlanItem) => number)[]> = {
  site_date: [date, code],
  volume: [volume, date, code],
  project: [(a, b) => a.project_name.localeCompare(b.project_name, "en", { numeric: true }), date, code],
};

export function sortTodo(items: readonly PlanItem[], sort: TodoSort): PlanItem[] {
  return [...items].sort((a, b) => {
    const lock = Number(!!a.lock) - Number(!!b.lock);
    if (lock) return lock;
    for (const by of ORDER[sort]) { const n = by(a, b); if (n) return n; }
    return 0;
  });
}

const round = (n: number) => Math.round(n * 10) / 10;
/** 3.2 m³, or null when nobody has said. A small slab keeps its hundredths. */
export const m3 = (n: number | null): string | null => (n === null || !(n > 0) ? null : `${n < 1 ? Math.round(n * 100) / 100 : round(n)} m³`);

export type SlabGroup = { key: string; thickness: number | null; strands: number | null; items: PlanItem[]; slabs: number; metres: number; volume_m3: number | null };

/** Slabs that can share a line: one thickness and one strand pattern. The rows keep the order they came in. The volume is null as soon as one is not known. */
export function slabGroups(items: readonly PlanItem[]): SlabGroup[] {
  const by = new Map<string, PlanItem[]>();
  for (const i of items) { const k = `${i.shape.thickness_mm ?? 0}|${i.shape.strands ?? 0}`; by.set(k, [...(by.get(k) ?? []), i]); }
  return [...by].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true })).map(([key, list]) => ({
    key, thickness: list[0].shape.thickness_mm || null, strands: list[0].shape.strands || null, items: list,
    slabs: list.reduce((n, i) => n + i.remaining, 0),
    metres: Math.round(list.reduce((n, i) => n + i.remaining * ((i.shape.width_mm ?? 0) / 1000), 0)),
    volume_m3: list.some((i) => i.volume_m3 === null) ? null : round(list.reduce((n, i) => n + i.remaining * (i.volume_m3 ?? 0), 0)),
  }));
}
