import { describe, expect, it } from "vitest";
import { leftToReturn, planReturn, type Returnable } from "./returns";

// Four boxes of ten were delivered.
const line: Returnable = { line_id: "a", product_id: "p", qty: 4, qty_base: 40, uom: "Box", done_base: 0 };

describe("returns", () => {
  it("takes part of what was delivered, in the line's unit", () => {
    expect(planReturn([line], [{ line_id: "a", qty: 2 }])).toEqual({ ok: true, lines: [{ line_id: "a", product_id: "p", qty: 2, qty_base: 20, uom: "Box" }] });
  });
  it("refuses more than is left after an earlier return", () => {
    const after = { ...line, done_base: 20 };
    expect(leftToReturn(after)).toBe(2);
    expect(planReturn([after], [{ line_id: "a", qty: 3 }])).toMatchObject({ ok: false });
  });
  it("refuses a foreign line, a repeated one and nothing at all", () => {
    expect(planReturn([line], [{ line_id: "x", qty: 1 }])).toMatchObject({ ok: false });
    expect(planReturn([line], [{ line_id: "a", qty: 1 }, { line_id: "a", qty: 1 }])).toMatchObject({ ok: false });
    expect(planReturn([line], [{ line_id: "a", qty: 0 }])).toMatchObject({ ok: false });
  });
});
