import { FLOOR_BY_ID, floorRank, type FloorId } from "./floors";
import type { ItemState } from "./state";
import type { How } from "./how";

// The order a load takes (section 8.1 of docs/design/migration-2050.md): floor by floor, bottom up, inside a floor the order of the definition with `after` respected.
// Pure: items in, steps out.

export type LoadItem = {
  /** "module:step" */
  id: string;
  floor: FloorId;
  state: ItemState;
  how: How;
  /** Position in the definition's `steps`. */
  order: number;
  after: string[];
  reconcile: boolean;
};
export type LoadStep = { id: string; floor: FloorId; how: How };

const LOADABLE: ReadonlySet<ItemState> = new Set<ItemState>(["ready", "loaded", "refused"]);

/** Items to send, in order. Off, shared, by hand, checked and na items are not in it. */
export function loadPlan(items: readonly LoadItem[]): LoadStep[] {
  const mine = items.filter((i) => LOADABLE.has(i.state));
  const ids = new Set(mine.map((i) => i.id));
  const sorted = [...mine].sort((a, b) => floorRank(a.floor) - floorRank(b.floor) || Number(a.reconcile) - Number(b.reconcile) || a.order - b.order);
  const out: LoadItem[] = [];
  const done = new Set<string>();
  // A topological pass inside the sorted list: an item waits for the items it names that are also in the plan. A tie keeps the definition's order.
  let rest = sorted;
  while (rest.length) {
    const next = rest.find((i) => i.after.every((a) => !ids.has(a) || done.has(a)) );
    const pick = next ?? rest[0];
    out.push(pick);
    done.add(pick.id);
    rest = rest.filter((i) => i !== pick);
  }
  return out.map((i) => ({ id: i.id, floor: i.floor, how: i.how }));
}

/** The load may start only when every item that counts is ready or loaded: nothing above an item that is not ready is loaded (owner decision D1). */
export function mayLoad(items: readonly { state: ItemState; kind?: string }[]): boolean {
  // A sign-off comparison is never loaded, so it neither holds the load back nor starts one.
  const count = items.filter((i) => i.kind !== "reconcile").filter((i) => i.state !== "na" && i.state !== "off" && i.state !== "hand" && i.state !== "shared" && i.state !== "checked");
  return count.length > 0 && count.every((i) => i.state === "ready" || i.state === "loaded") && count.some((i) => i.state === "ready");
}

/** Whether an open card holds back a load of these floors: a card of one of them, or a card of the whole building that settles items on one of them. */
export function holdsFloors(card: { floor: FloorId | null; counts: Partial<Record<FloorId, number>> }, floors: readonly FloorId[]): boolean {
  if (card.floor !== null) return floors.includes(card.floor);
  return floors.some((f) => (card.counts[f] ?? 0) > 0);
}

export const floorLevel = (f: FloorId): number => FLOOR_BY_ID[f].level;
