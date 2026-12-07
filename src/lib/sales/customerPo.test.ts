import { describe, expect, it } from "vitest";
import { isoDateOrNull, numberFromText, parsePoInput, poLine } from "./customerPo";

describe("parsePoInput", () => {
  it("needs a number and checks the rest", () => {
    expect(parsePoInput({}).ok).toBe(false);
    expect(parsePoInput({ po_number: "  " }).ok).toBe(false);
    expect(parsePoInput({ po_number: "x".repeat(81) }).ok).toBe(false);
    expect(parsePoInput({ po_number: "P1", po_date: "2026-02-30" }).ok).toBe(false);
    expect(parsePoInput({ po_number: "P1", po_value: "abc" }).ok).toBe(false);
    expect(parsePoInput({ po_number: "P1", po_value: -5 }).ok).toBe(false);
  });
  it("accepts a number alone and cleans the optional fields", () => {
    expect(parsePoInput({ po_number: " 4500123 " })).toEqual({ ok: true, value: { po_number: "4500123", po_date: null, po_value: null, note: null } });
    expect(parsePoInput({ po_number: "P", po_date: "2026-12-03", po_value: "1,250,000.555", note: " ok " })).toEqual({
      ok: true, value: { po_number: "P", po_date: "2026-12-03", po_value: 1250000.56, note: "ok" },
    });
  });
});

describe("helpers", () => {
  it("reads the number the AI found", () => {
    expect(numberFromText("SAR 1,250,000.50")).toBe(1250000.5);
    expect(numberFromText("n/a")).toBeNull();
    expect(numberFromText(null)).toBeNull();
  });
  it("only takes a real ISO date", () => {
    expect(isoDateOrNull("2026-12-03")).toBe("2026-12-03");
    expect(isoDateOrNull("3 Dec 2026")).toBeNull();
  });
  it("writes the one line", () => {
    expect(poLine({ po_number: "4500", po_date: "2026-12-03", po_value: 1200000, currency: "SAR" })).toBe("PO 4500 · 3 Dec 2026 · SAR 1,200,000");
    expect(poLine({ po_number: "4500", po_date: null, po_value: null, currency: null })).toBe("PO 4500");
  });
});
