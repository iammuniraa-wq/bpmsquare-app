import { describe, expect, it } from "vitest";
import { billLines, openQty, suggestDeliveryWarehouse } from "./delivery";

const shipped = { id: "d1", sales_order_line_id: "s1", product_id: "p1", description: null, uom: "Box", qty: 4, qty_base: 40, qty_shipped_base: 40 };
const order = [{ id: "s1", description: "Bolt", unit_price: 12, discount_pct: 25 }];

describe("deliveries", () => {
  it("leaves what is neither planned nor shipped", () => {
    expect(openQty(10, 3, 4)).toBe(3);
    expect(openQty(10, 8, 4)).toBe(0);
  });
  it("bills the shipped quantity at the order price after discount", () => {
    expect(billLines([shipped], order, new Set())).toEqual([expect.objectContaining({ qty: 4, rate: 9, amount: 36, description: "Bolt" })]);
    expect(billLines([{ ...shipped, qty_shipped_base: 20 }], order, new Set())[0].qty).toBe(2);
  });
  it("never bills a line twice or one that did not leave", () => {
    expect(billLines([shipped], order, new Set(["d1"]))).toEqual([]);
    expect(billLines([{ ...shipped, qty_shipped_base: 0 }], order, new Set())).toEqual([]);
  });
});

describe("delivery warehouse", () => {
  const stock = [
    { product_id: "p1", warehouse_id: "main", available: 5 },
    { product_id: "p1", warehouse_id: "store", available: 2 },
    { product_id: "p2", warehouse_id: "store", available: 1 },
    { product_id: "p2", warehouse_id: "main", available: 0 },
  ];
  it("keeps the preferred warehouse when it holds every item", () => {
    expect(suggestDeliveryWarehouse(["p1"], stock, ["main", "store"], ["main"])).toBe("main");
  });
  it("moves to the warehouse holding the most items", () => {
    expect(suggestDeliveryWarehouse(["p1", "p2"], stock, ["main", "store"], [null, "main"])).toBe("store");
  });
  it("falls back to the preferred one, and never to an inactive or foreign warehouse", () => {
    expect(suggestDeliveryWarehouse(["p9"], stock, ["main", "store"], ["store"])).toBe("store");
    expect(suggestDeliveryWarehouse(["p1"], stock, ["store"], ["main", "other-tenant"])).toBe("store");
    expect(suggestDeliveryWarehouse(["p1"], stock, [], ["main"])).toBeNull();
  });
});
