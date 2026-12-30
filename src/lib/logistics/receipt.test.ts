import { describe, expect, it } from "vitest";
import { baseUnitCost, poUnitFactor, proposeLine } from "./receipt";

const line = { id: "l1", description: "Bolt", uom: "Box", qty_ordered: 100, rate: 12, amount: 1200, product_id: "p1" };
const uoms = [{ uom: "box", factor: 10 }];

describe("goods receipt proposal", () => {
  it("converts the order unit and spreads the cost over base units", () => {
    expect(proposeLine(line, 0, "Nos", uoms)).toMatchObject({ qty: 100, uom: "Box", qty_base: 1000, unit_cost: 1.2 });
  });
  it("uses the amount after the line discount", () => {
    expect(baseUnitCost({ qty_ordered: 10, rate: 10, amount: 90 }, 1)).toBe(9);
  });
  it("proposes what is open, and nothing when all has arrived", () => {
    expect(proposeLine(line, 60, "Nos", uoms)).toMatchObject({ qty_expected: 40, qty_base: 400 });
    expect(proposeLine(line, 100, "Nos", uoms)).toBeNull();
  });
  it("counts an unknown unit as the base unit and says so", () => {
    expect(poUnitFactor("Pallet", "Nos", uoms)).toEqual({ factor: 1, known: false });
  });
  it("posts nothing for a line that is not a stock item", () => {
    expect(proposeLine({ ...line, product_id: null }, 0, null, [])).toMatchObject({ qty_base: 0, unit_cost: null });
  });
});
