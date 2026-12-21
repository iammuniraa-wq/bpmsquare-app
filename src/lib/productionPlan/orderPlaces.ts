// Which place in the plan a D365 production order belongs to. PURE. D365's own route job names a work centre ("501", "PC Form"), never the casting
// table, so the table comes from the plan. Nothing is guessed: `sure` is true only when one place can be meant.

export type OrderKey = { id: string; order_ref: string; item_ref: string | null; due_date: string | null };
/** A planned piece as the orders see it. `item_ref` is the D365 item number; `order_ref` is set when the plan or its sent line already knows the order. */
export type PlacedPiece = { item_ref: string; plan_date: string; table: string | null; bay: string | null; mould: string; order_ref: string | null; entry_id: string };
export type OrderPlace = { table: string | null; bay: string | null; mould: string; date: string; pieces: number };
export type OrderPlaces = { sure: boolean; places: OrderPlace[]; entryIds: string[] };

const up = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

function gather(list: readonly PlacedPiece[]): OrderPlace[] {
  const by = new Map<string, OrderPlace>();
  for (const p of list) {
    const k = `${p.plan_date}|${p.mould}`;
    const have = by.get(k) ?? { table: p.table, bay: p.bay, mould: p.mould, date: p.plan_date, pieces: 0 };
    have.pieces++;
    by.set(k, have);
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date) || a.mould.localeCompare(b.mould, undefined, { numeric: true }));
}

/**
 * `orders` must hold every open order of the items asked about, or a lone order would look certain when it is not. In turn: the order the piece
 * already names; the only order of an item with one place; the only order due on a day with one place. Else all places of the item, not sure.
 */
export function placesOfOrders(orders: readonly OrderKey[], pieces: readonly PlacedPiece[]): Map<string, OrderPlaces> {
  const out = new Map<string, OrderPlaces>();
  const answer = (o: OrderKey, sure: boolean, list: readonly PlacedPiece[]) => out.set(o.id, { sure, places: gather(list), entryIds: list.map((p) => p.entry_id) });
  const refs = new Set(orders.map((o) => up(o.order_ref)));
  const named = new Map<string, PlacedPiece[]>(), open = new Map<string, PlacedPiece[]>();
  for (const p of pieces) {
    const known = p.order_ref && refs.has(up(p.order_ref));
    const map = known ? named : open, k = known ? up(p.order_ref) : up(p.item_ref);
    if (p.order_ref && !known) continue;
    map.set(k, [...(map.get(k) ?? []), p]);
  }
  const byItem = new Map<string, OrderKey[]>();
  for (const o of orders) {
    const mine = named.get(up(o.order_ref));
    if (mine) answer(o, gather(mine).length === 1, mine);
    else if (o.item_ref) byItem.set(up(o.item_ref), [...(byItem.get(up(o.item_ref)) ?? []), o]);
  }
  for (const [item, list] of byItem) {
    const free = open.get(item) ?? [];
    if (!free.length) continue;
    const places = gather(free);
    for (const o of list) {
      const onDay = o.due_date ? free.filter((p) => p.plan_date === o.due_date) : [];
      if (list.length === 1 && places.length === 1) answer(o, true, free);
      else if (onDay.length && gather(onDay).length === 1 && list.filter((x) => x.due_date === o.due_date).length === 1) answer(o, true, onDay);
      else answer(o, false, free);
    }
  }
  return out;
}

/** The D365 table an order stands on, only when it is certain. */
export const tableOf = (p: OrderPlaces | undefined): string | null => (p?.sure && p.places.length === 1 ? p.places[0].table : null);
/** The orders of one planned piece. */
export const ordersOfEntry = (all: ReadonlyMap<string, OrderPlaces>, entryId: string): { orderId: string; sure: boolean }[] =>
  [...all].filter(([, p]) => p.entryIds.includes(entryId)).map(([orderId, p]) => ({ orderId, sure: p.sure }));
