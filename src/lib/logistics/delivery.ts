// What a delivery takes from a sales order and what its invoice bills. Pure.

export type OrderLineIn = {
  id: string; line_no: number; description: string; product_id: string | null; qty: number; uom: string | null;
};

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** What is still to be delivered on an order line, in the order line's unit. */
export function openQty(ordered: number, inDelivery: number, shipped: number): number {
  return Math.max(0, r4(ordered - inDelivery - shipped));
}

export type BillLine = { delivery_line_id: string; sales_order_line_id: string | null; product_id: string; description: string; uom: string | null; qty: number; rate: number; amount: number };

export type ShippedLine = {
  id: string; sales_order_line_id: string | null; product_id: string; description: string | null; uom: string | null;
  qty: number; qty_base: number; qty_shipped_base: number;
};

export type PricedLine = { id: string; description: string; unit_price: number; discount_pct: number };

/** One invoice line per shipped delivery line that is not billed yet; price and discount come from the order line. */
export function billLines(shipped: ShippedLine[], order: PricedLine[], billed: ReadonlySet<string>): BillLine[] {
  const byId = new Map(order.map((l) => [l.id, l]));
  return shipped.flatMap((l) => {
    if (billed.has(l.id) || l.qty_shipped_base <= 0 || l.qty_base <= 0) return [];
    const src = l.sales_order_line_id ? byId.get(l.sales_order_line_id) : undefined;
    const qty = r4((l.qty * l.qty_shipped_base) / l.qty_base);
    const rate = src ? Math.round(src.unit_price * (1 - src.discount_pct / 100) * 100) / 100 : 0;
    return [{
      delivery_line_id: l.id, sales_order_line_id: l.sales_order_line_id, product_id: l.product_id,
      description: src?.description ?? l.description ?? "", uom: l.uom, qty, rate, amount: Math.round(qty * rate * 100) / 100,
    }];
  });
}

export type WarehouseStock = { product_id: string; warehouse_id: string; available: number };

/**
 * The warehouse a delivery of an order starts from: the preferred one (the order's, then the workspace default) when it has
 * free stock of every item still open; otherwise the active warehouse holding stock of the most of them; with stock nowhere,
 * the preferred one again.
 */
export function suggestDeliveryWarehouse(
  products: string[], stock: WarehouseStock[], active: string[], preferred: unknown[],
): string | null {
  const order = [...new Set([...preferred.filter((id): id is string => typeof id === "string" && active.includes(id)), ...active])];
  if (order.length === 0) return null;
  const want = new Set(products);
  const covered = (wh: string) => new Set(stock.filter((s) => s.warehouse_id === wh && want.has(s.product_id) && Number(s.available) > 0).map((s) => s.product_id)).size;
  let best = order[0];
  let bestCount = covered(best);
  if (bestCount >= want.size) return best;
  for (const wh of order.slice(1)) {
    const n = covered(wh);
    if (n > bestCount) { best = wh; bestCount = n; }
  }
  return best;
}
